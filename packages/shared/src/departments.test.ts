import { describe, expect, it } from "vitest";
import { TASK_KINDS } from "./constants.js";
import { assertTaskKindRunnable, DEPARTMENT_KEYS, DEPARTMENTS, departmentOf, type Department } from "./departments.js";

describe("departments", () => {
  it("gives every task kind exactly one department, and only recruitment is active", () => {
    for (const kind of TASK_KINDS) {
      expect(DEPARTMENTS.filter((d) => (d.taskKinds as readonly string[]).includes(kind)), kind).toHaveLength(1);
      expect(departmentOf(kind)?.key).toBe("recruitment");
      expect(() => assertTaskKindRunnable(kind)).not.toThrow();
    }
    expect(DEPARTMENTS.map((d) => d.key)).toEqual([...DEPARTMENT_KEYS]);
    expect(DEPARTMENTS.filter((d) => d.status === "active").map((d) => d.key)).toEqual(["recruitment"]);
  });

  it("lets a planned department own nothing and request nothing", () => {
    for (const d of DEPARTMENTS.filter((x) => x.status === "planned")) {
      expect(d.taskKinds, d.key).toEqual([]);
      expect(d.externalActions, d.key).toEqual([]);
    }
  });

  it("keeps every submission behind per-action approval", () => {
    const submit = DEPARTMENTS.flatMap((d) => d.externalActions).filter((a) => a.key === "submit_application");
    expect(submit).toEqual([expect.objectContaining({ gate: "per_action_approval" })]);
  });

  it("refuses work from a planned department, from no department, or from two", () => {
    const planned: Department = { key: "communications", label: "Communications", status: "planned", purpose: "", taskKinds: ["email_sync"], externalActions: [], never: [] };
    const active: Department = { key: "recruitment", label: "Recruitment", status: "active", purpose: "", taskKinds: ["recruiter_triage"], externalActions: [], never: [] };
    expect(() => assertTaskKindRunnable("email_sync", [active, planned])).toThrow(/Communications department, which is not active/);
    expect(() => assertTaskKindRunnable("weekly_review", [active, planned])).toThrow(/exactly one department \(found 0\)/);
    expect(() => assertTaskKindRunnable("recruiter_triage", [active, { ...planned, taskKinds: ["recruiter_triage"] }])).toThrow(/found 2/);
    expect(() => assertTaskKindRunnable("recruiter_triage", [active, planned])).not.toThrow();
  });
});
