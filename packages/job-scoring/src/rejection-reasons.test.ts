import { describe, expect, it } from "vitest";
import { prescreenRejectionReason, triageRejectionReason } from "./rejection-reasons.js";

describe("rejection reasons", () => {
  it("takes the prescreen's first entry, which is always a rejection", () => {
    expect(prescreenRejectionReason(["level/scope excluded for software_engineering (\"senior\")", "category software_engineering (matched \"software\")", "location us remote"])).toBe("seniority");
    expect(prescreenRejectionReason(["outside the US", "category it_support (matched \"cloud\")"])).toBe("location");
    expect(prescreenRejectionReason(["Title outside every enabled category"])).toBe("outside_category");
    expect(prescreenRejectionReason(["non-technical role scope (\"sales\")"])).toBe("outside_category");
    expect(prescreenRejectionReason(["class-year or season gate in title (graduated May 2026)"])).toBe("class_year");
    expect(prescreenRejectionReason(["stale: posted 45 days ago"])).toBe("stale");
    expect(prescreenRejectionReason(["pay $15.00/hr is under the $18/hr floor even with medical"])).toBe("pay");
    expect(prescreenRejectionReason(["out-of-state at $60k is under the $70k presence floor"])).toBe("pay");
    expect(prescreenRejectionReason(["employer: Acme is on the skip list"])).toBe("skip_list");
    expect(prescreenRejectionReason(["internship"])).toBe("internship");
    expect(prescreenRejectionReason([])).toBe("other");
  });

  it("classifies a triage reason by its most fundamental cause", () => {
    expect(triageRejectionReason("Mechanical engineering design role (3D modeling), not a software role, requires 5+ years.")).toBe("outside_category");
    expect(triageRejectionReason("This is a business systems role rather than IT support, onsite in SF.")).toBe("outside_category");
    expect(triageRejectionReason("Graduate program requires a bachelor's completed between Fall 2026 and Spring 2027 (2027 class-year gate).")).toBe("class_year");
    expect(triageRejectionReason("Senior role requiring 7-9 years of SWE experience and an active TS/SCI clearance with polygraph.")).toBe("seniority");
    expect(triageRejectionReason("Requires 18 months of professional SWE experience, onsite in Sunnyvale.")).toBe("seniority");
    expect(triageRejectionReason("Requires an active Secret clearance and a DoD 8140 IAT certification before hire.")).toBe("clearance");
    expect(triageRejectionReason("Primary function is a continuous Zendesk ticket queue with daily volume targets.")).toBe("support_queue");
    expect(triageRejectionReason("The role is based in San Jose, Costa Rica, so it is outside the US.")).toBe("location");
    expect(triageRejectionReason("Posting is vague.")).toBe("other");
  });
});
