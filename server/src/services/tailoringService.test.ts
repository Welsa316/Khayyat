import { describe, expect, it } from "vitest";
import type { JsonResume } from "@khayyat/shared";
import { sanitizeTailoredResume } from "./tailoringService";

const profile: JsonResume = {
  basics: { name: "Walid", summary: "Full-stack dev." },
  work: [
    {
      name: "TechCo",
      position: "Senior Developer",
      startDate: "2021-03",
      highlights: ["Migrated jQuery admin to Vue 3, cutting load from 4s to 800ms"],
    },
    {
      name: "StartupX",
      position: "Web Developer",
      startDate: "2018-06",
      endDate: "2021-02",
      highlights: ["Built booking flow used by 50k monthly users"],
    },
  ],
  skills: [{ name: "Backend", keywords: ["Node.js", "PostgreSQL"] }],
  education: [{ institution: "University of Jordan", studyType: "B.Sc." }],
};

describe("sanitizeTailoredResume", () => {
  it("keeps rewritten bullets but restores all structural fields", () => {
    const generated: JsonResume = {
      work: [
        {
          name: "TechCo",
          position: "Principal Engineer", // model inflated the title
          startDate: "2019-01", // and the dates
          highlights: ["Led Vue 3 migration cutting page load from 4s to 800ms"],
        },
      ],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.work?.[0]).toMatchObject({
      name: "TechCo",
      position: "Senior Developer",
      startDate: "2021-03",
      highlights: ["Led Vue 3 migration cutting page load from 4s to 800ms"],
    });
  });

  it("reorders entries by model relevance and appends unmatched originals", () => {
    const generated: JsonResume = {
      work: [{ name: "StartupX", position: "Web Developer", highlights: ["Built booking flow used by 50k monthly users"] }],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.work?.map((w) => w.name)).toEqual(["StartupX", "TechCo"]);
    expect(result.work?.[1]?.highlights).toEqual(profile.work?.[0]?.highlights);
  });

  it("drops fabricated employers entirely", () => {
    const generated: JsonResume = {
      work: [
        { name: "Google", position: "Staff Engineer", highlights: ["Invented things"] },
        { name: "TechCo", position: "Senior Developer", highlights: ["Migrated jQuery admin to Vue 3, cutting load from 4s to 800ms"] },
      ],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.work?.map((w) => w.name)).toEqual(["TechCo", "StartupX"]);
  });

  it("drops bullets that introduce metrics absent from the profile", () => {
    const generated: JsonResume = {
      work: [
        {
          name: "TechCo",
          position: "Senior Developer",
          highlights: [
            "Cut page load from 4s to 800ms in the Vue 3 migration", // real numbers
            "Improved conversion by 37% across 12 product lines", // invented numbers
          ],
        },
      ],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.work?.[0]?.highlights).toEqual([
      "Cut page load from 4s to 800ms in the Vue 3 migration",
    ]);
  });

  it("falls back to original bullets when every rewritten bullet is rejected", () => {
    const generated: JsonResume = {
      work: [
        {
          name: "TechCo",
          position: "Senior Developer",
          highlights: ["Boosted revenue 250% with 99.999% uptime"],
        },
      ],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.work?.[0]?.highlights).toEqual(profile.work?.[0]?.highlights);
  });

  it("never lets the model touch skills, education, or basics", () => {
    const generated: JsonResume = {
      basics: { name: "Walid", summary: "World-renowned 10x engineer" },
      work: [],
      skills: [{ name: "Backend", keywords: ["Node.js", "PostgreSQL", "Kubernetes"] }],
      education: [{ institution: "MIT" }],
    };
    const result = sanitizeTailoredResume(profile, generated);
    expect(result.basics).toEqual(profile.basics);
    expect(result.skills).toEqual(profile.skills);
    expect(result.education).toEqual(profile.education);
    expect(result.work?.map((w) => w.name)).toEqual(["TechCo", "StartupX"]);
  });
});
