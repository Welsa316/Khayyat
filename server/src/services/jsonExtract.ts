// Pure helpers for coaxing valid JSON out of LLM output. Unit-tested.

/** Strip ```json ... ``` fences a model may wrap around its output. */
export function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return fenced?.[1] !== undefined ? fenced[1].trim() : trimmed;
}

/**
 * Best-effort extraction of the first complete JSON value from text.
 * Handles models that add prose before/after the JSON despite instructions.
 */
export function extractJson(text: string): string {
  const cleaned = stripCodeFences(text);
  const firstBrace = cleaned.search(/[{[]/);
  if (firstBrace === -1) return cleaned;

  const open = cleaned[firstBrace];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = firstBrace; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return cleaned.slice(firstBrace, i + 1);
    }
  }
  return cleaned.slice(firstBrace);
}

/** Parse JSON from raw LLM output, tolerating fences and surrounding prose. */
export function parseLlmJson(text: string): unknown {
  return JSON.parse(extractJson(text));
}
