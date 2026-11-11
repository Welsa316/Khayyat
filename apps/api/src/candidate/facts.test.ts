import { freshTestDb } from "@ra/database/testing";
import type { Db } from "@ra/database";
import { SYNTHETIC_PREFS, SYNTHETIC_TRUTH } from "@ra/document-engine/fixtures";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { editFact } from "./facts.js";
import { importCandidateDocuments } from "./import.js";

let db: Db;

const docs = (truth = SYNTHETIC_TRUTH) => [
  { kind: "career_truth" as const, label: "CAREER-TRUTH", path: "/tmp/truth.md", content: truth },
  { kind: "application_preferences" as const, label: "APPLICATION-PREFERENCES", path: "/tmp/prefs.md", content: SYNTHETIC_PREFS },
];
const candidateId = async () => (await db.query(`SELECT id FROM candidates WHERE is_primary`)).rows[0].id as string;
const fact = async (key: string) => (await db.query(`SELECT statement, status, human_edited, prohibited, resume_safe FROM candidate_facts WHERE fact_key = $1`, [key])).rows[0];
const versions = async () => (await db.query(`SELECT version FROM candidate_profile_versions ORDER BY version`)).rows.map((r) => r.version);

beforeEach(async () => {
  db?.end();
  db = await freshTestDb();
});
afterAll(() => db?.end());

describe("candidate truth system", () => {
  it("derives keyed, citable facts and keeps prohibited claims flagged", async () => {
    const result = await importCandidateDocuments(db, docs());
    expect(result.facts.created).toBeGreaterThan(10);
    expect(await fact("contact.email")).toMatchObject({ statement: "jane@example.test", status: "confirmed" });
    expect(await fact("project.widget_tracker.claim.1")).toMatchObject({ statement: "Built a widget tracker.", prohibited: false });
    expect(await fact("project.widget_tracker.prohibited.1")).toMatchObject({ prohibited: true, resume_safe: false });
    // The file itself marks this answer as open: it is recorded, never usable.
    expect(await fact("preference.valid_driver_s_license")).toMatchObject({ status: "unverified" });
    expect(await versions()).toEqual([1]);
  });

  it("a re-import of unchanged documents changes nothing and adds no version", async () => {
    await importCandidateDocuments(db, docs());
    const changes = (await db.query(`SELECT count(*)::int AS n FROM candidate_fact_changes`)).rows[0].n;
    const again = await importCandidateDocuments(db, docs());
    expect(again.facts).toMatchObject({ created: 0, updated: 0, removed: 0 });
    expect((await db.query(`SELECT count(*)::int AS n FROM candidate_fact_changes`)).rows[0].n).toBe(changes);
    expect(await versions()).toEqual([1]);
  });

  it("never overwrites a fact Walid edited, and logs every change", async () => {
    await importCandidateDocuments(db, docs());
    const id = await candidateId();
    await editFact(db, id, "project.widget_tracker.claim.1", { statement: "Built and deployed a widget tracker for a paying client." }, "walid");
    const changedTruth = SYNTHETIC_TRUTH.replace("- Built a widget tracker.", "- Built a widget tracker (rewritten in the file).");
    const result = await importCandidateDocuments(db, docs(changedTruth));
    expect(result.facts.keptHumanEdits).toBeGreaterThanOrEqual(1);
    expect(await fact("project.widget_tracker.claim.1")).toMatchObject({
      statement: "Built and deployed a widget tracker for a paying client.",
      human_edited: true,
    });
    const log = (await db.query(`SELECT change_type, actor FROM candidate_fact_changes WHERE fact_key = 'project.widget_tracker.claim.1' ORDER BY id`)).rows;
    expect(log).toEqual([
      { change_type: "imported", actor: "import" },
      { change_type: "updated", actor: "walid" },
    ]);
    expect(await versions()).toEqual([1, 2]);
  });

  it("verifying an unverified fact records it and bumps the profile version", async () => {
    await importCandidateDocuments(db, docs());
    await editFact(db, await candidateId(), "preference.valid_driver_s_license", { status: "confirmed", statement: "Yes, valid Louisiana license" }, "walid");
    expect(await fact("preference.valid_driver_s_license")).toMatchObject({ status: "confirmed" });
    const last = (await db.query(`SELECT change_type FROM candidate_fact_changes ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(last.change_type).toBe("verified");
    expect(await versions()).toEqual([1, 2]);
  });

  it("removes facts the documents no longer state, unless Walid wrote them", async () => {
    await importCandidateDocuments(db, docs());
    const withoutClaim = SYNTHETIC_TRUTH.replace("- Built a widget tracker.\n", "");
    const result = await importCandidateDocuments(db, docs(withoutClaim));
    expect(result.facts.removed).toBeGreaterThanOrEqual(1);
    expect(await fact("project.widget_tracker.claim.1")).toBeUndefined();
  });
});
