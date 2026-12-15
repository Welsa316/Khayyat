import type { Db } from "@ra/database";
import { freshTestDb } from "@ra/database/testing";
import { prescreen } from "@ra/job-scoring";
import type { CanonicalPosting } from "@ra/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadPrescreenConfig } from "./context.js";

// The metro comes from the candidate profile, which a fresh database lacks.
const config = async () => ({ ...(await loadPrescreenConfig(db, 30)), metroPlaces: ["Kenner", "Metairie", "New Orleans"] });

let db: Db;
beforeAll(async () => {
  db = await freshTestDb();
});
afterAll(() => db?.end());

const local = (title: string): CanonicalPosting => ({
  adapter: "jsonld", sourceJobId: title, sourceUrl: "https://careers.employer.test/job/1", applyUrl: null, employerName: "Employer Health",
  title, department: null, locationText: "New Orleans, Louisiana, United States", city: "New Orleans", region: "LA", country: "US",
  workplaceType: "onsite", remoteScope: "not_remote", remoteRestrictions: null, employmentType: "full_time", salary: null,
  descriptionText: "", postedAt: new Date().toISOString(), sourceUpdatedAt: null, contentHash: "a".repeat(64),
});

describe("local technical category after migration 008", () => {
  it("leaves out clinical technician roles from a hospital careers site", async () => {
    const cfg = await config();
    // Real titles from careers.ochsner.org that passed before the change.
    for (const title of [
      "Surgical Technician - Full-time - Jeff. Hwy. - New Orleans",
      "Sterile Processing Technician-Certified- Full Time- Jeff  Hwy New Orleans",
      "Hyperbaric Technician - Wound Care Clinic - Full Time",
      "Supply Chain Technician - Full Time - Jeff Hwy",
      "Rehab Technician - Full Time - OLG St Martin Hospital",
      // Narrowed in 009: the pharmacy and lab roles are still stopped by name.
      "Pharmacy Technician - Certified - Baptist",
      "Specialized Pharmacy Technician - Chemotherapy",
      "Clinical/Medical Laboratory Scientist/Technician",
      "Clinical Support Technician - Emergency Department",
      "Patient Care Technician/CNA - OMC- Cardia Stepdown Unit -full time- DAYS",
    ]) {
      const r = prescreen(local(title), cfg);
      expect(r.categoryKey, title).toBe("local_employment");
      expect(r.passed, title).toBe(false);
      expect(r.reasons[0], title).toMatch(/^level\/scope excluded for local_employment/);
    }
  });

  it("still takes IT and facilities technician roles", async () => {
    const cfg = await config();
    for (const title of [
      "Help Desk Technician", "Desktop Support Technician", "IT Field Technician", "Network Technician", "Plant Operations Technician - Days- Full Time",
      // Hospital IT roles the old "clinical" and "pharmacy" exclusions blocked.
      "Clinical Applications Analyst", "Clinical Systems Analyst - Epic", "Pharmacy Systems Analyst", "Pharmacy Informatics Analyst",
    ]) {
      const r = prescreen(local(title), cfg);
      expect(r.passed, `${title}: ${r.reasons.join("; ")}`).toBe(true);
    }
  });

  it("records the change in the audit log", async () => {
    const { rows } = await db.query(`SELECT actor_id, details->>'via' AS via FROM audit_log WHERE action = 'category.updated' AND entity_id = 'local_employment' ORDER BY id`);
    expect(rows).toEqual([{ actor_id: "walid", via: "migration 008" }, { actor_id: "walid", via: "migration 009" }]);
    const terms = (await db.query(`SELECT title_exclude_patterns AS t FROM job_categories WHERE key = 'local_employment'`)).rows[0].t as string[];
    expect(terms).not.toContain("clinical");
    expect(terms).not.toContain("pharmacy");
    expect(terms).toContain("pharmacist");
    expect(new Set(terms).size).toBe(terms.length);
  });
});
