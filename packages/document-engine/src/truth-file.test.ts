import { describe, expect, it } from "vitest";
import { describeCompensationRules } from "./context.js";
import { parseApplicationPreferences, parseCareerTruthFile } from "./truth-file.js";

// Synthetic fixture with the same structure as a real truth file (no real data).
const TRUTH = `# CAREER-SOURCE-OF-TRUTH.md

Last updated: 2026-01-02

# 1. Core profile

**Name:** Jane Example
**Address:** 1 Main Street, Springfield, IL 62701
**Phone:** (555) 000-0000
**Email (canonical, use everywhere):** **jane@example.test** — USER-CONFIRMED
**Portfolio:** jane.example · **GitHub:** github.com/jane · **LinkedIn:** linkedin.com/in/jane
**Citizenship:** U.S. citizen
**Education:** B.S. Computer Science, Example University, May 2026
**GPA:** 3.50

# 3. Paid client work

## A. Widget Tracker

**Classification:** Paid client project
**Ownership:** Sole developer
**Status:** DEPLOYING
**Resume priority:** HIGH
**Evidence:** CODE-VERIFIED + USER-CONFIRMED

### Stack

**Frontend**
- Vue 3

**Backend**
- Express
- PostgreSQL

### Resume-safe claims

Safe:
- Built a widget tracker.

Do not mention:
- the client dispute

# 4. Shared Startup

**Classification:** Co-founded venture
**Ownership:** COLLABORATIVE with a partner
**Status:** Active

## Platform architecture

### Backend
- Kotlin

## Attribution rule

Safe:
- Contributed frontend work.

Do not automatically claim:
- "I built the backend"

# 12. Technical skill inventory

## Strongly supported by recent real projects

Languages:
- TypeScript
- SQL

## Platform exposure / collaborative codebase experience

Through the startup:
- Kotlin
`;

describe("parseCareerTruthFile", () => {
  const parsed = parseCareerTruthFile(TRUTH);

  it("reads the core profile", () => {
    expect(parsed.profile).toMatchObject({
      fullName: "Jane Example", email: "jane@example.test", city: "Springfield", region: "IL", postalCode: "62701",
      githubUrl: "github.com/jane", citizenship: "U.S. citizen",
    });
    expect(parsed.profile.education).toMatchObject({ institution: "Example University", degree: "B.S.", fieldOfStudy: "Computer Science", gpa: 3.5 });
    expect(parsed.lastUpdated).toBe("2026-01-02");
  });

  it("keeps ownership, status labels and claim rules per project", () => {
    const widget = parsed.projects.find((p) => p.name === "Widget Tracker")!;
    expect(widget).toMatchObject({ ownership: "Sole developer", status: "DEPLOYING", resumePriority: "HIGH" });
    expect(widget.evidenceLabels).toEqual(expect.arrayContaining(["CODE-VERIFIED", "USER-CONFIRMED", "DEPLOYING"]));
    expect(widget.stack.map((s) => `${s.layer}:${s.name}`)).toEqual(["Frontend:Vue 3", "Backend:Express", "Backend:PostgreSQL"]);
    expect(widget.safeClaims).toEqual(["Built a widget tracker."]);
    expect(widget.prohibitedClaims).toEqual(["the client dispute"]);
  });

  it("parses a whole-section collaborative project and labels its stack as platform context", () => {
    const startup = parsed.projects.find((p) => p.name === "Shared Startup")!;
    expect(startup.ownership).toMatch(/COLLABORATIVE/);
    expect(startup.stack).toEqual([{ layer: "platform: Backend", name: "Kotlin" }]);
    expect(startup.safeClaims).toEqual(["Contributed frontend work."]);
    expect(startup.prohibitedClaims).toEqual(['"I built the backend"']);
  });

  it("separates strongly supported skills from platform exposure", () => {
    expect(parsed.skills).toEqual([
      { name: "TypeScript", group: "Languages", supportLevel: "strong_recent" },
      { name: "SQL", group: "Languages", supportLevel: "strong_recent" },
      { name: "Kotlin", group: "Through the startup", supportLevel: "platform_exposure" },
    ]);
  });
});

describe("parseApplicationPreferences", () => {
  it("extracts standing answers and confirmed dates", () => {
    const prefs = parseApplicationPreferences(`## Standing answers (never pause)
- **Background check:** Yes
- **Valid driver's license:** ❓ STILL UNANSWERED
## Resume
- Freelance heading must read: **"Freelance Developer (paid work since 2025)"**
## Education dates
**started August 17, 2023**; graduated May 2026 (May 7, 2026)
`);
    expect(prefs.standingAnswers["Valid driver's license"]).toMatch(/UNANSWERED/);
    expect(prefs.freelanceHeading).toBe("Freelance Developer (paid work since 2025)");
    expect(prefs.educationStart).toBe("August 17, 2023");
    expect(prefs.graduationDate).toBe("May 7, 2026");
  });
});

describe("describeCompensationRules", () => {
  it("states the medical-gated floor explicitly", () => {
    const text = describeCompensationRules({
      minHourlyRate: 20, minHourlyRateWithMedical: 18, minAnnualSalaryFullTime: 42000, partTimeMinHourlyWithMedical: 25,
      lightPresenceRelocationFloor: 50000, fullRelocationFloor: 60000, requireMedicalForPartTime: true,
    });
    expect(text).toMatch(/\$18\/hr ONLY when employer health insurance is CONFIRMED/);
    expect(text).toMatch(/Unlisted pay is NOT a rejection/);
  });
});
