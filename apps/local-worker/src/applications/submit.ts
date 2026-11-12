import type { SubmissionResult, SubmissionTaskInput } from "@ra/shared";
import { evaluate, type CdpSession } from "../chrome/cdp.js";
import { prepareInBrowser } from "./browser-prep.js";

// The submission lane. Runs only when the API's policy engine allowed it (a
// per-application approval, or a pre-authorized policy at rollout stage C/D)
// and the API has already claimed the submission key. The form is re-filled
// from the plan, Submit is clicked exactly once, and the result page is read
// for a confirmation. Anything short of a recognized confirmation is
// "unverified" and is reconciled, never retried.

const CONFIRMATION = /thank you for (applying|your application|your interest)|application (has been |was )?(received|submitted)|we('ve| have) received your application|successfully (submitted|applied)/i;
const REFERENCE = /(?:reference|confirmation|application)\s*(?:number|no\.?|id|#)?\s*[:#]\s*([A-Z0-9][A-Z0-9-]{3,})/i;

interface AfterClick {
  clicked: boolean;
  finalUrl: string;
  text: string;
  validationErrors: string[];
}

async function clickSubmitAndRead(page: CdpSession): Promise<AfterClick> {
  const before = await evaluate<string>(page, "location.href");
  const clicked = await evaluate<boolean>(
    page,
    `(() => { const b = [...document.querySelectorAll('button, input[type=submit]')].find((x) => x.type === 'submit' || /submit/i.test(x.innerText || x.value || ''));
      if (!b) return false; b.click(); return true; })()`,
  );
  if (!clicked) return { clicked: false, finalUrl: before, text: "", validationErrors: ["No Submit button was found."] };
  // Wait for a navigation or a visible change, up to 25 seconds.
  const deadline = Date.now() + 25_000;
  let text = "";
  let url = before;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    url = await evaluate<string>(page, "location.href").catch(() => url);
    text = await evaluate<string>(page, "(document.body?.innerText || '').slice(0, 20000)").catch(() => text);
    if (url !== before || CONFIRMATION.test(text)) break;
  }
  const validationErrors = await evaluate<string[]>(
    page,
    `[...document.querySelectorAll('[aria-invalid="true"], .error, .field-error, [role=alert]')].map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim()).filter(Boolean).slice(0, 6)`,
  ).catch(() => []);
  return { clicked: true, finalUrl: url, text, validationErrors };
}

export async function submitInBrowser(input: SubmissionTaskInput, files: Map<string, string>, signal?: AbortSignal, headless = false): Promise<SubmissionResult> {
  const prepared = await prepareInBrowser(input, { files, signal, headless, afterFill: clickSubmitAndRead });
  const base = {
    filled: prepared.filled.length,
    uploaded: prepared.uploaded.length,
    screenshotPngBase64: prepared.screenshotPngBase64,
  };
  const after = prepared.afterFillResult as AfterClick | undefined;
  if (prepared.outcome === "blocked" || !after || !after.clicked) {
    return {
      ...base,
      outcome: "blocked_before_submit",
      finalUrl: prepared.finalUrl,
      confirmationText: null,
      referenceCode: null,
      validationErrors: after?.validationErrors ?? [],
      blocker: prepared.blocker ?? { kind: "unsupported_form", detail: after?.validationErrors[0] ?? "Submit could not be clicked." },
    };
  }
  const confirmation = CONFIRMATION.exec(after.text);
  const reference = REFERENCE.exec(after.text)?.[1] ?? null;
  return {
    ...base,
    outcome: confirmation ? "clicked_confirmed" : after.validationErrors.length ? "clicked_rejected" : "clicked_unverified",
    finalUrl: after.finalUrl,
    confirmationText: confirmation ? after.text.slice(Math.max(0, confirmation.index - 80), confirmation.index + 240).trim() : null,
    referenceCode: reference,
    validationErrors: after.validationErrors,
    blocker: null,
  };
}
