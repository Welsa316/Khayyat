import os from "node:os";
import path from "node:path";
import type { BrowserResult, BrowserTaskInput } from "@ra/shared";
import { evaluate, launchChrome, navigate, type CdpSession } from "../chrome/cdp.js";

// Lane B. Opens the application in a visible Chrome window that uses the
// agency's own profile (one per application, never Walid's browser profile),
// fills the verified answers, attaches the QA-passed PDFs, and STOPS: it
// locates the Submit button but never clicks it. CAPTCHAs, sign-ins, MFA and
// account creation are detected and handed to Walid; nothing is bypassed.

const PROFILE_ROOT = process.env.RA_BROWSER_PROFILES ?? path.join(os.homedir(), "Library/Application Support/recruitment-agency/browser-profiles");

const DETECT_BLOCKERS = `(() => {
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
    return r.width > 20 && r.height > 20 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('.grecaptcha-badge'); };
  const frames = [...document.querySelectorAll('iframe')].filter(visible);
  const challenge = frames.find((f) => /recaptcha\\/(api2|enterprise)\\/(anchor|bframe)|hcaptcha\\.com|challenges\\.cloudflare\\.com/i.test(f.src || '') || /captcha/i.test(f.title || ''))
    || [...document.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, [data-captcha-challenge]')].find(visible);
  if (challenge) return { kind: 'captcha', detail: 'A CAPTCHA challenge is shown on the application page.' };
  const text = (document.body?.innerText || '').slice(0, 20000);
  const password = [...document.querySelectorAll('input[type=password]')].find(visible);
  if (password && /create (an |your )?account|sign up|register/i.test(text)) return { kind: 'account_creation', detail: 'The employer requires creating an account before applying.' };
  if (password) return { kind: 'sign_in_required', detail: 'The application page asks for a sign-in.' };
  if (/verification code|one-time (pass)?code|two-factor|2fa|authenticator app/i.test(text) && document.querySelector('input')) return { kind: 'mfa', detail: 'The page asks for a verification code.' };
  return null;
})()`;

/** Locate a form control for a plan field: id, name, Lever-style name, then label text. */
function locator(fieldId: string, label: string): string {
  return `((id, label) => {
    const esc = (s) => (window.CSS && CSS.escape) ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&');
    let el = document.getElementById(id)
      || document.querySelector('[name="' + id.replace(/"/g, '\\\\"') + '"]')
      || document.querySelector('[name$="[' + esc(id) + ']"]');
    if (!el && label) {
      const norm = (s) => (s || '').toLowerCase().replace(/[*:\\s]+/g, ' ').trim();
      const want = norm(label);
      const lab = [...document.querySelectorAll('label')].find((l) => norm(l.innerText) === want || norm(l.innerText).startsWith(want));
      if (lab) el = lab.control || (lab.htmlFor ? document.getElementById(lab.htmlFor) : null) || lab.querySelector('input,textarea,select');
    }
    return el;
  })(${JSON.stringify(fieldId)}, ${JSON.stringify(label)})`;
}

async function fillText(page: CdpSession, fieldId: string, label: string, value: string): Promise<string | null> {
  return evaluate<string | null>(
    page,
    `(() => {
      const el = ${locator(fieldId, label)};
      if (!el) return 'field not found on the page';
      if (el.tagName === 'SELECT') {
        const opt = [...el.options].find((o) => o.text.trim() === ${JSON.stringify(value)} || o.value === ${JSON.stringify(value)});
        if (!opt) return 'option not available';
        el.value = opt.value;
      } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        if (el.type === 'file' || el.type === 'checkbox' || el.type === 'radio') return 'not a text field';
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      } else {
        return 'custom control; choose it by hand';
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return null;
    })()`,
  );
}

async function upload(page: CdpSession, fieldId: string, label: string, file: string): Promise<string | null> {
  const { root } = await page.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
  // Mark the element so DOM.querySelector can find it whatever its selector.
  const marked = await evaluate<boolean>(page, `(() => { const el = ${locator(fieldId, label)}; if (!el || el.type !== 'file') return false; el.setAttribute('data-ra-upload', '1'); return true; })()`);
  if (!marked) return "file input not found on the page";
  const { nodeId } = await page.send<{ nodeId: number }>("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-ra-upload='1']" });
  if (!nodeId) return "file input not found on the page";
  await page.send("DOM.setFileInputFiles", { files: [file], nodeId });
  await evaluate(page, `(() => { const el = document.querySelector("[data-ra-upload='1']"); el.dispatchEvent(new Event('change', { bubbles: true })); el.removeAttribute('data-ra-upload'); })()`);
  return null;
}

export interface BrowserPrepOptions {
  /** Local paths of the downloaded PDFs, by document id. */
  files: Map<string, string>;
  headless?: boolean;
  signal?: AbortSignal;
  /** Runs only when the form is fully prepared with no blocker (the submission lane). */
  afterFill?: (page: CdpSession) => Promise<unknown>;
}

export async function prepareInBrowser(input: BrowserTaskInput, opts: BrowserPrepOptions): Promise<BrowserResult & { afterFillResult?: unknown }> {
  const headless = opts.headless ?? process.env.RA_BROWSER_HEADLESS === "1";
  let chrome: Awaited<ReturnType<typeof launchChrome>>;
  try {
    chrome = await launchChrome({ headless, profileDir: path.join(PROFILE_ROOT, input.applicationId) });
  } catch (err) {
    return {
      outcome: "blocked", finalUrl: input.applicationUrl, filled: [], skipped: [], uploaded: [],
      blocker: { kind: "page_error", detail: `Could not open the agency's Chrome window: ${(err as Error).message}` },
      lastCompletedStep: "not started", submitButtonFound: false, screenshotPngBase64: null,
    };
  }
  const filled: BrowserResult["filled"] = [];
  const skipped: BrowserResult["skipped"] = [];
  const uploaded: BrowserResult["uploaded"] = [];
  let lastStep = "opened the browser";
  let keepOpen = !headless;
  try {
    const page = await chrome.connection.newPage();
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1600, deviceScaleFactor: 1, mobile: false }).catch(() => undefined);
    await navigate(page, input.applicationUrl);
    lastStep = "opened the application page";
    await new Promise((r) => setTimeout(r, 1500));
    const screenshot = async () => (await page.send<{ data: string }>("Page.captureScreenshot", { format: "png" }).catch(() => ({ data: "" }))).data || null;
    const finalUrl = async () => evaluate<string>(page, "location.href");

    const early = await evaluate<{ kind: NonNullable<BrowserResult["blocker"]>["kind"]; detail: string } | null>(page, DETECT_BLOCKERS);
    if (early) {
      return { outcome: "blocked", finalUrl: await finalUrl(), filled, skipped, uploaded, blocker: early, lastCompletedStep: lastStep, submitButtonFound: false, screenshotPngBase64: await screenshot() };
    }

    for (const field of input.plan.fields) {
      if (opts.signal?.aborted) throw new Error("aborted");
      if (field.type === "file") {
        const doc = input.documents.find((d) => d.fileName === field.value);
        const file = doc ? opts.files.get(doc.documentId) : undefined;
        if (!file) {
          if (field.required) skipped.push({ fieldId: field.id, label: field.label, reason: "no document to attach" });
          continue;
        }
        const problem = await upload(page, field.id, field.label, file);
        if (problem) skipped.push({ fieldId: field.id, label: field.label, reason: problem });
        else uploaded.push({ fieldId: field.id, file: path.basename(file) });
        continue;
      }
      if (!field.value || (field.status !== "ready" && field.status !== "drafted")) {
        if (field.required) skipped.push({ fieldId: field.id, label: field.label, reason: field.status === "sensitive" ? "left for Walid (sensitive)" : "no verified answer" });
        continue;
      }
      const problem = await fillText(page, field.id, field.label, field.value);
      if (problem) skipped.push({ fieldId: field.id, label: field.label, reason: problem });
      else filled.push({ fieldId: field.id, label: field.label });
    }
    lastStep = `filled ${filled.length} field(s) and attached ${uploaded.length} document(s)`;

    // Some challenges appear only after interaction.
    const late = await evaluate<{ kind: NonNullable<BrowserResult["blocker"]>["kind"]; detail: string } | null>(page, DETECT_BLOCKERS);
    const submitButtonFound = await evaluate<boolean>(
      page,
      `!![...document.querySelectorAll('button, input[type=submit]')].find((b) => b.type === 'submit' || /submit/i.test(b.innerText || b.value || ''))`,
    );
    const requiredFields = input.plan.fields.filter((f) => f.required).length;
    const requiredSkipped = skipped.filter((s) => input.plan.fields.find((f) => f.id === s.fieldId)?.required).length;
    const blocker =
      late ??
      (requiredFields > 0 && requiredSkipped / requiredFields > 0.5
        ? { kind: "unsupported_form" as const, detail: `Could not locate ${requiredSkipped} of ${requiredFields} required fields on this page.` }
        : null);
    const afterFillResult = !blocker && opts.afterFill ? await opts.afterFill(page) : undefined;
    return {
      afterFillResult,
      outcome: blocker ? "blocked" : "prepared",
      finalUrl: await finalUrl(),
      filled,
      skipped,
      uploaded,
      blocker,
      lastCompletedStep: blocker ? lastStep : `${lastStep}; stopped before Submit`,
      submitButtonFound,
      screenshotPngBase64: await screenshot(),
    };
  } catch (err) {
    keepOpen = false;
    return {
      outcome: "blocked",
      finalUrl: input.applicationUrl,
      filled,
      skipped,
      uploaded,
      blocker: { kind: "page_error", detail: (err as Error).message.slice(0, 500) },
      lastCompletedStep: lastStep,
      submitButtonFound: false,
      screenshotPngBase64: null,
    };
  } finally {
    // A visible window stays open for Walid to review and submit himself.
    await chrome.dispose({ keepOpen });
  }
}
