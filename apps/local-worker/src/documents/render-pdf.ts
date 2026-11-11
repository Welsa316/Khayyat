import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { RenderedDocument } from "@ra/shared";
import { launchChrome, navigate } from "../chrome/cdp.js";

const exec = promisify(execFile);
const POPPLER = process.env.POPPLER_BIN ?? "/opt/homebrew/bin";

/**
 * Print HTML to a PDF with headless Chrome, then read it back the way an ATS
 * would: pdftotext for the text and pdfinfo for the page count. QA checks the
 * extracted text, not the HTML, so an unreadable PDF cannot pass.
 */
export async function renderPdf(html: string): Promise<RenderedDocument> {
  for (const tool of ["pdftotext", "pdfinfo"]) {
    if (!existsSync(path.join(POPPLER, tool))) throw new Error(`${tool} is required for document QA (brew install poppler).`);
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "ra-doc-"));
  const chrome = await launchChrome({ headless: true });
  try {
    const htmlPath = path.join(dir, "document.html");
    await writeFile(htmlPath, html, "utf8");
    const page = await chrome.connection.newPage();
    await navigate(page, `file://${htmlPath}`);
    const { data } = await page.send<{ data: string }>(
      "Page.printToPDF",
      { preferCSSPageSize: true, printBackground: false, displayHeaderFooter: false, generateTaggedPDF: true },
      60_000,
    );
    const pdfPath = path.join(dir, "document.pdf");
    await writeFile(pdfPath, Buffer.from(data, "base64"));
    const [{ stdout: text }, { stdout: info }] = await Promise.all([
      exec(path.join(POPPLER, "pdftotext"), ["-layout", "-enc", "UTF-8", pdfPath, "-"], { maxBuffer: 10_000_000 }),
      exec(path.join(POPPLER, "pdfinfo"), [pdfPath]),
    ]);
    const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? "0");
    return { html, pdfBase64: data, extractedText: text, pageCount: pages };
  } finally {
    await chrome.dispose();
    await rm(dir, { recursive: true, force: true });
  }
}
