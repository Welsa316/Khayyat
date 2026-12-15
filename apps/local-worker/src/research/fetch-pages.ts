import { htmlToText, truncate } from "../discovery/text.js";

// Deterministic page fetching for employer research: the employer's own site,
// careers page, job board and the posting. Public pages only, one request
// each, identified, size- and time-limited; robots.txt disallows are honored.

const USER_AGENT = "recruitment-agency-research/1.0 (personal job search; contact via the employer's posting)";
const MAX_BYTES = 1_500_000;
const PAGE_TEXT_MAX = 7_000;

export async function robotsAllows(url: URL, signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(`${url.origin}/robots.txt`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.any([AbortSignal.timeout(8_000), ...(signal ? [signal] : [])]) });
    if (!res.ok) return true;
    const body = await res.text();
    // Minimal parser: rules in the "*" group only.
    let applies = false;
    const disallows: string[] = [];
    for (const raw of body.split("\n")) {
      const line = raw.replace(/#.*/, "").trim();
      const [k, ...rest] = line.split(":");
      const key = k?.trim().toLowerCase();
      const value = rest.join(":").trim();
      if (key === "user-agent") applies = value === "*";
      else if (applies && key === "disallow" && value) disallows.push(value);
    }
    return !disallows.some((rule) => url.pathname.startsWith(rule));
  } catch {
    return true;
  }
}

export interface FetchedPage {
  url: string;
  title: string | null;
  text: string;
}

export async function fetchPages(
  urls: string[],
  signal?: AbortSignal,
): Promise<{ pages: FetchedPage[]; log: { url: string; ok: boolean; note: string | null }[] }> {
  const pages: FetchedPage[] = [];
  const log: { url: string; ok: boolean; note: string | null }[] = [];
  for (const raw of urls) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      log.push({ url: raw, ok: false, note: "invalid URL" });
      continue;
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
      log.push({ url: raw, ok: false, note: "only https pages are fetched" });
      continue;
    }
    if (!(await robotsAllows(url, signal))) {
      log.push({ url: raw, ok: false, note: "disallowed by robots.txt" });
      continue;
    }
    try {
      const res = await fetch(url, {
        headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
        redirect: "follow",
        signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
      });
      if (!res.ok) {
        log.push({ url: raw, ok: false, note: `HTTP ${res.status}` });
        continue;
      }
      const type = res.headers.get("content-type") ?? "";
      if (!/html|text\/plain/.test(type)) {
        log.push({ url: raw, ok: false, note: `not a web page (${type || "unknown type"})` });
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      const html = buf.subarray(0, MAX_BYTES).toString("utf8");
      const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim().slice(0, 200) ?? null;
      const text = truncate(htmlToText(html).replace(/\n{3,}/g, "\n\n").trim(), PAGE_TEXT_MAX);
      if (text.length < 80) {
        log.push({ url: raw, ok: false, note: "page has almost no readable text (likely rendered by script)" });
        continue;
      }
      pages.push({ url: raw, title, text });
      log.push({ url: raw, ok: true, note: null });
    } catch (err) {
      log.push({ url: raw, ok: false, note: (err as Error).message.slice(0, 200) });
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return { pages, log };
}
