// Deterministic parser for WALID-CAREER-SOURCE-OF-TRUTH.md and
// APPLICATION-PREFERENCES.md. It only structures what the documents say:
// anything it cannot find stays null/unknown rather than being inferred.

export interface ParsedProfile {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  streetAddress: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
  citizenship: string | null;
  education: { institution: string; degree: string; fieldOfStudy: string | null; endText: string | null; gpa: number | null } | null;
  languages: string | null;
}

export interface ParsedProject {
  slug: string;
  name: string;
  section: string;
  classification: string | null;
  ownership: string | null;
  status: string | null;
  resumePriority: string | null;
  evidenceLabels: string[];
  summary: string | null;
  stack: { layer: string | null; name: string }[];
  safeClaims: string[];
  prohibitedClaims: string[];
}

export interface ParsedSkill {
  name: string;
  group: string;
  supportLevel: "strong_recent" | "platform_exposure";
}

export interface ParsedTruthFile {
  lastUpdated: string | null;
  profile: ParsedProfile;
  projects: ParsedProject[];
  skills: ParsedSkill[];
  sections: { number: string; title: string; body: string }[];
}

interface Heading {
  level: number;
  title: string;
  start: number;
  end: number;
}

function headings(lines: string[]): Heading[] {
  const found: Heading[] = [];
  lines.forEach((line, index) => {
    const m = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (m) found.push({ level: m[1]!.length, title: m[2]!, start: index, end: lines.length });
  });
  for (let i = 0; i < found.length; i++) {
    const h = found[i]!;
    const next = found.slice(i + 1).find((n) => n.level <= h.level);
    h.end = next ? next.start : lines.length;
  }
  return found;
}

function field(text: string, label: string): string | null {
  const re = new RegExp(`\\*\\*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^*]*:\\*\\*\\s*(.+)`, "i");
  const m = re.exec(text);
  return m ? m[1]!.replace(/\s{2,}$/, "").trim() : null;
}

function bullets(lines: string[]): string[] {
  return lines.map((l) => /^\s*[-*]\s+(.+)$/.exec(l)?.[1]?.trim()).filter((b): b is string => Boolean(b));
}

/** Bullets that follow a label line (e.g. "Safe:") until the next non-bullet text. */
function bulletsAfter(lines: string[], labelPattern: RegExp): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!labelPattern.test(lines[i]!.trim())) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j]!.trim();
      if (!line) {
        if (out.length && !/^\s*[-*]\s/.test(lines[j + 1] ?? "")) break;
        continue;
      }
      const b = /^[-*]\s+(.+)$/.exec(line);
      if (!b) break;
      out.push(b[1]!.trim());
    }
  }
  return out;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const EVIDENCE_LABELS = [
  "CODE-VERIFIED", "USER-CONFIRMED", "PRODUCTION / LIVE", "DEPLOYING", "BUILT-NOT-DEPLOYED",
  "IN-DEVELOPMENT", "PERSONAL-ACTIVE", "COLLABORATIVE", "DO-NOT-OVERSTATE",
];

function hasProjectMeta(text: string): boolean {
  return /\*\*(Classification|Ownership|Resume priority)[^*]*:\*\*|^Repository:\s/im.test(text);
}

function parseProject(lines: string[], heading: Heading, section: string): ParsedProject | null {
  const body = lines.slice(heading.start + 1, heading.end);
  const text = body.join("\n");
  if (!hasProjectMeta(text)) return null;

  const name = heading.title.replace(/^[A-Z]\.\s+/, "").replace(/^\d+\.\s+/, "").trim();
  const stack: ParsedProject["stack"] = [];
  const collaborative = /collaborative/i.test(field(text, "Ownership") ?? "");
  const stackHeading = /stack|^frontend$|^backend$|^database|^auth|^infrastructure$/i;
  for (const sub of headings(body).filter((h) => h.level === 3 && stackHeading.test(h.title))) {
    let layer: string | null = /stack/i.test(sub.title) ? (/frontend|backend/i.exec(sub.title)?.[0] ?? null) : sub.title;
    for (const raw of body.slice(sub.start + 1, sub.end)) {
      const label = /^(?:\*\*(.+?)\*\*|([A-Z][A-Za-z /]+):)\s*$/.exec(raw.trim());
      if (label) layer = (label[1] ?? label[2])!;
      const item = /^\s*[-*]\s+(.+)$/.exec(raw);
      // A collaborative codebase's stack is platform context, not a personal claim.
      if (item) stack.push({ layer: collaborative ? `platform: ${layer ?? "stack"}` : layer, name: item[1]!.replace(/`/g, "").trim() });
    }
  }
  if (stack.length === 0) {
    for (const item of bulletsAfter(body, /^Stack:$/i)) stack.push({ layer: null, name: item.replace(/`/g, "") });
  }
  // Research projects list their technology as "Current resume record:" bullets.
  if (stack.length === 0) {
    for (const item of bulletsAfter(body, /^(Current resume record|Current career record includes)/i)) {
      stack.push({ layer: null, name: item });
    }
  }

  const evidence = field(text, "Evidence") ?? "";
  const status = field(text, "Status");
  const labels = EVIDENCE_LABELS.filter((l) => (evidence + " " + (status ?? "") + " " + text).includes(l));
  const purpose = headings(body).find((h) => h.level === 3 && /purpose/i.test(h.title));
  const purposeText = purpose
    ? body
        .slice(purpose.start + 1, purpose.end)
        .filter((l) => l.trim() && !/^\s*[-*\d]/.test(l))
        .join(" ")
        .trim()
    : null;

  return {
    slug: slugify(name),
    name,
    section,
    classification: field(text, "Classification"),
    ownership: field(text, "Ownership") ?? field(text, "Ownership of storefront implementation"),
    status,
    resumePriority: field(text, "Resume priority"),
    evidenceLabels: labels,
    summary: purposeText || null,
    stack,
    safeClaims: bulletsAfter(body, /^(Safe|Best framing|Resume-safe framing|Resume-safe):/i),
    prohibitedClaims: [
      ...bulletsAfter(body, /^(Do not (say|mention|automatically claim)|Avoid|Do not):?$/i),
      ...bulletsAfter(body, /^DO-NOT-OVERSTATE:/i),
    ],
  };
}

export function parseCareerTruthFile(markdown: string): ParsedTruthFile {
  const lines = markdown.split(/\r?\n/);
  const all = headings(lines);
  const sections = all
    .filter((h) => h.level === 1 && /^\d+\./.test(h.title))
    .map((h) => ({
      number: /^(\d+)\./.exec(h.title)![1]!,
      title: h.title.replace(/^\d+\.\s*/, ""),
      body: lines.slice(h.start + 1, h.end).join("\n"),
      heading: h,
    }));

  // Core profile.
  const core = sections.find((s) => /core profile/i.test(s.title))?.body ?? "";
  const address = field(core, "Address");
  const addressMatch = address ? /^(.+?),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5})/.exec(address) : null;
  const emailLine = core.split("\n").find((l) => /\*\*Email[^*]*canonical/i.test(l)) ?? "";
  const linksLine = core.split("\n").find((l) => /\*\*GitHub:\*\*/i.test(l)) ?? "";
  const link = (label: string) => new RegExp(`\\*\\*${label}:\\*\\*\\s*([^\\s·]+)`, "i").exec(linksLine)?.[1] ?? null;
  const educationText = field(core, "Education");
  const educationMatch = educationText ? /^(.+?),\s*(.+?),\s*(.+)$/.exec(educationText) : null;
  const degreeMatch = educationMatch ? /^(B\.?S\.?|B\.?A\.?|M\.?S\.?|Bachelor[^ ]*|Master[^ ]*)\s+(.+)$/i.exec(educationMatch[1]!) : null;
  const gpa = field(core, "GPA");

  const profile: ParsedProfile = {
    fullName: field(core, "Name"),
    email: /[\w.+-]+@[\w-]+\.[\w.]+/.exec(emailLine)?.[0] ?? null,
    phone: field(core, "Phone"),
    streetAddress: addressMatch?.[1] ?? null,
    city: addressMatch?.[2] ?? null,
    region: addressMatch?.[3] ?? null,
    postalCode: addressMatch?.[4] ?? null,
    portfolioUrl: link("Portfolio"),
    githubUrl: link("GitHub"),
    linkedinUrl: link("LinkedIn"),
    citizenship: field(core, "Citizenship"),
    education: educationMatch
      ? {
          institution: educationMatch[2]!.trim(),
          degree: degreeMatch ? degreeMatch[1]! : educationMatch[1]!.trim(),
          fieldOfStudy: degreeMatch ? degreeMatch[2]!.trim() : null,
          endText: educationMatch[3]!.trim(),
          gpa: gpa && !Number.isNaN(Number(gpa)) ? Number(gpa) : null,
        }
      : null,
    languages: field(core, "Languages"),
  };

  // Projects: H2 blocks with metadata, plus H1 sections that are themselves a project.
  const projects: ParsedProject[] = [];
  for (const section of sections) {
    const h1 = section.heading;
    const firstChild = all.find((h) => h.start > h1.start && h.level === 2 && h.start < h1.end);
    const preface = lines.slice(h1.start + 1, firstChild?.start ?? h1.end).join("\n");
    // A top-level section that is itself one project (e.g. Venasity) is parsed
    // whole: its H2s are aspects of that project, not separate projects.
    if (hasProjectMeta(preface)) {
      const whole = parseProject(lines, h1, section.title);
      if (whole) projects.push(whole);
      continue;
    }
    for (const h2 of all.filter((h) => h.level === 2 && h.start > h1.start && h.start < h1.end)) {
      const project = parseProject(lines, h2, section.title);
      if (project) projects.push(project);
    }
  }

  // Skill inventory.
  const skills: ParsedSkill[] = [];
  const inventory = sections.find((s) => /skill inventory/i.test(s.title));
  if (inventory) {
    const inv = inventory.body.split("\n");
    const subs = headings(inv).filter((h) => h.level === 2);
    for (const sub of subs) {
      const supportLevel = /platform exposure/i.test(sub.title) ? "platform_exposure" : "strong_recent";
      let group = sub.title;
      for (const line of inv.slice(sub.start + 1, sub.end)) {
        const label = /^([A-Za-z][A-Za-z /&-]+):\s*$/.exec(line.trim());
        if (label) group = label[1]!;
        const item = /^\s*[-*]\s+(.+)$/.exec(line);
        if (item) skills.push({ name: item[1]!.trim(), group, supportLevel });
      }
    }
  }

  return {
    lastUpdated: /Last updated:\s*(\d{4}-\d{2}-\d{2})/.exec(markdown)?.[1] ?? null,
    profile,
    projects,
    skills,
    sections: sections.map(({ number, title, body }) => ({ number, title, body })),
  };
}

// ---------------------------------------------------------------------------

export interface ParsedPreferences {
  standingAnswers: Record<string, string>;
  freelanceHeading: string | null;
  educationStart: string | null;
  graduationDate: string | null;
}

/** Pull standing answers ("- **Label:** value") and dated facts from APPLICATION-PREFERENCES.md. */
export function parseApplicationPreferences(markdown: string): ParsedPreferences {
  const standingAnswers: Record<string, string> = {};
  const section = /## Standing answers[^\n]*\n([\s\S]*?)(?=\n## )/.exec(markdown)?.[1] ?? "";
  for (const line of section.split("\n")) {
    const m = /^-\s+\*\*(.+?):\*\*\s*(.+)$/.exec(line.trim());
    if (m) standingAnswers[m[1]!.trim()] = m[2]!.trim();
  }
  return {
    standingAnswers,
    freelanceHeading: /Freelance heading must read:\s*\*\*"(.+?)"\*\*/.exec(markdown)?.[1] ?? null,
    educationStart: /\*\*started ([A-Z][a-z]+ \d{1,2}, \d{4})\*\*/.exec(markdown)?.[1] ?? null,
    graduationDate: /graduated [A-Z][a-z]+ \d{4} \(([A-Z][a-z]+ \d{1,2}, \d{4})\)/.exec(markdown)?.[1] ?? null,
  };
}
