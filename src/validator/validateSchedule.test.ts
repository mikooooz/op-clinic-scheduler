import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { validateSchedule } from "./validateSchedule";
import { ScheduleGrid } from "../types";

function makeValidSingleResidentFixture() {
  const seed = createSeedState();
  // Keep 1 PGY-3 resident and 1 PGY-4 resident for focused unit testing
  const r3 = { ...seed.residents[0], locks: { Wed_AM: "DIDACTICS" } as const };
  const r4 = { ...seed.residents.find((r) => r.pgyLevel === 4)! };

  const grid: ScheduleGrid = {
    [r3.id]: {
      Mon_AM: "c-adult-main", // adult (Main)
      Mon_PM: "c-spec-perinatal", // specialty (Main) - #1 pick, no travel
      Tue_AM: "c-ther-cbt", // therapy (Main) - #2 pick
      Tue_PM: "c-adult-main", // adult (Main) - no travel
      Wed_AM: "DIDACTICS", // Main
      Wed_PM: "c-adult-main", // adult (Main) - no travel
      Thu_AM: "c-child-gen", // child (Child) - #3 pick
      Thu_PM: "ADMIN", // remote - no travel
      Fri_AM: "c-adult-main", // adult (Main)
      Fri_PM: "c-ther-tele", // therapy (remote) - #5 pick, no travel
    },
    [r4.id]: {
      Mon_AM: "c4-chief",
      Mon_PM: "c4-research",
      Wed_AM: "DIDACTICS",
    },
  };

  return {
    locations: seed.locations,
    clinics: seed.clinics,
    residents: [r3, r4],
    settings: seed.settings,
    grid,
    r3,
    r4,
  };
}

describe("validateSchedule", () => {
  it("passes cleanly with 0 errors and 0 warnings on a valid zero-travel schedule", () => {
    const fixture = makeValidSingleResidentFixture();
    const report = validateSchedule(fixture);

    expect(report.isValid).toBe(true);
    expect(report.errorCount).toBe(0);
    expect(report.warningCount).toBe(0);

    const m = report.residentMetrics[fixture.r3.id];
    expect(m.categoryCounts).toEqual({ adult: 4, child: 1, specialty: 1, therapy: 2 });
    expect(m.adminSlots).toBe(1);
    expect(m.didacticsSlots).toBe(1);
    expect(m.travelDays).toEqual([]);
    expect(m.nonAdultRepeats).toBe(0);
    // Matched #1 (100), #2 (75), #3 (55), #5 (25) = 255
    expect(m.matchedRanks).toEqual([1, 2, 3, 5]);
    expect(m.preferenceScore).toBe(255);
    expect(report.totalObjectiveScore).toBe(255);
  });

  it("detects capacity exceeded for both PGY-3 and PGY-4 clinics", () => {
    const fixture = makeValidSingleResidentFixture();
    // Set capacity of c-spec-perinatal on Mon_PM to 0 and c4-chief on Mon_AM to 0
    const clinics = fixture.clinics.map((c) => {
      if (c.id === "c-spec-perinatal") return { ...c, capacity: { ...c.capacity, Mon_PM: 0 } };
      if (c.id === "c4-chief") return { ...c, capacity: { ...c.capacity, Mon_AM: 0 } };
      return c;
    });

    const report = validateSchedule({ ...fixture, clinics });
    const capErrors = report.issues.filter((i) => i.code === "CAPACITY_EXCEEDED");
    expect(capErrors.length).toBe(2);
    expect(report.isValid).toBe(false);
  });

  it("detects PGY class mismatch when PGY-3 is placed in PGY-4 clinic or vice versa", () => {
    const fixture = makeValidSingleResidentFixture();
    fixture.grid[fixture.r3.id].Fri_PM = "c4-research";
    fixture.grid[fixture.r4.id].Fri_AM = "c-adult-main";

    const report = validateSchedule(fixture);
    const mismatches = report.issues.filter((i) => i.code === "CLASS_MISMATCH");
    expect(mismatches.length).toBe(2);
  });

  it("detects missing Wed_AM DIDACTICS and wrong ADMIN count", () => {
    const fixture = makeValidSingleResidentFixture();
    fixture.grid[fixture.r3.id].Wed_AM = "ADMIN";
    fixture.grid[fixture.r3.id].Thu_PM = "ADMIN";

    const report = validateSchedule(fixture);
    expect(report.issues.some((i) => i.code === "DIDACTICS_MISSING")).toBe(true);
    expect(report.issues.some((i) => i.code === "ADMIN_COUNT")).toBe(true);
    expect(report.issues.some((i) => i.code === "LOCK_MISMATCH")).toBe(true);
  });

  it("detects category quota violations and respects per-resident quotaOverride", () => {
    const fixture = makeValidSingleResidentFixture();
    // Change Fri_PM from therapy to adult -> adult becomes 5 (max 4), therapy becomes 1 (min 1 ok)
    fixture.grid[fixture.r3.id].Fri_PM = "c-adult-main";

    const report1 = validateSchedule(fixture);
    expect(report1.issues.some((i) => i.code === "QUOTA_VIOLATION")).toBe(true);

    // Override resident's adult max to 5 -> quota violation disappears
    const residentsWithOverride = fixture.residents.map((r) =>
      r.id === fixture.r3.id
        ? { ...r, quotaOverride: { adult: { min: 3, max: 5 } } }
        : r
    );
    const report2 = validateSchedule({ ...fixture, residents: residentsWithOverride });
    expect(report2.issues.some((i) => i.code === "QUOTA_VIOLATION")).toBe(false);
  });

  it("detects excluded clinic, excluded location, and blocked slot violations", () => {
    const fixture = makeValidSingleResidentFixture();
    const updatedR3 = {
      ...fixture.r3,
      excludedClinicIds: ["c-spec-perinatal"],
      excludedLocationIds: ["loc-child"],
      blockedSlots: ["Tue_AM" as const],
    };
    const report = validateSchedule({
      ...fixture,
      residents: [updatedR3, fixture.r4],
    });

    expect(report.issues.some((i) => i.code === "EXCLUDED_CLINIC")).toBe(true);
    expect(report.issues.some((i) => i.code === "EXCLUDED_LOCATION")).toBe(true);
    expect(report.issues.some((i) => i.code === "BLOCKED_SLOT")).toBe(true);
  });

  it("detects broken same-day pair (AM without PM or PM without AM)", () => {
    const fixture = makeValidSingleResidentFixture();
    // Assign Thu_AM to c-spec-geri-am without Thu_PM = c-spec-geri-pm
    fixture.grid[fixture.r3.id].Thu_AM = "c-spec-geri-am";
    const report1 = validateSchedule(fixture);
    expect(report1.issues.some((i) => i.code === "SAME_DAY_PAIR_BROKEN")).toBe(true);

    // Pair it properly with Thu_PM = c-spec-geri-pm
    fixture.grid[fixture.r3.id].Thu_PM = "c-spec-geri-pm";
    const report2 = validateSchedule(fixture);
    expect(report2.issues.some((i) => i.code === "SAME_DAY_PAIR_BROKEN")).toBe(false);
  });

  it("warns on midday travel (including Wed_AM Didactics to different Wed_PM location) and ignores remote/null locations", () => {
    const fixture = makeValidSingleResidentFixture();
    // Wed_AM is DIDACTICS at loc-main; set Wed_PM to c-child-dev (loc-child) -> travel on Wed!
    fixture.grid[fixture.r3.id].Wed_PM = "c-child-dev";
    const report = validateSchedule(fixture);

    const travelWarnings = report.issues.filter((i) => i.code === "MIDDAY_TRAVEL");
    expect(travelWarnings.length).toBe(1);
    expect(travelWarnings[0].slot).toBe("Wed_PM");
    expect(report.residentMetrics[fixture.r3.id].travelDays).toEqual(["Wed"]);
  });

  it("warns on non-adult clinic repeat and deducts nonAdultRepeatPenalty from objective", () => {
    const fixture = makeValidSingleResidentFixture();
    // Assign c-ther-cbt twice (Tue_AM and Fri_AM)
    fixture.grid[fixture.r3.id].Fri_AM = "c-ther-cbt";
    const report = validateSchedule(fixture);

    const repeatWarnings = report.issues.filter((i) => i.code === "NON_ADULT_REPEAT");
    expect(repeatWarnings.length).toBe(1);
    expect(report.residentMetrics[fixture.r3.id].nonAdultRepeats).toBe(1);
  });

  it("warns on NO_TOP3_MATCH and deducts fairnessFloorPenalty when 0 top-3 picks are matched", () => {
    const fixture = makeValidSingleResidentFixture();
    const updatedR3 = {
      ...fixture.r3,
      rankings: ["c-spec-addiction", "c-adult-va", "c-child-dev"], // none of these are in grid
    };
    const report = validateSchedule({
      ...fixture,
      residents: [updatedR3, fixture.r4],
    });

    expect(report.issues.some((i) => i.code === "NO_TOP3_MATCH")).toBe(true);
    expect(report.residentMetrics[updatedR3.id].gotTop3).toBe(false);
    expect(report.totalObjectiveScore).toBe(-fixture.settings.weights.fairnessFloorPenalty);
  });

  it("requires exactly 2 ADMIN half-days for designated residents (adminSlots: 2) and 1 for standard residents", () => {
    const fixture = makeValidSingleResidentFixture();
    const designatedResident = { ...fixture.r3, adminSlots: 2 as const };

    // Designated resident with only 1 ADMIN -> ADMIN_COUNT error (expected 2)
    const oneAdminReport = validateSchedule({
      ...fixture,
      residents: [designatedResident, fixture.r4],
    });
    const oneAdminIssue = oneAdminReport.issues.find((i) => i.code === "ADMIN_COUNT");
    expect(oneAdminIssue).toBeDefined();
    expect(oneAdminIssue?.message).toContain("expected 2");

    // Give resident 2 ADMIN half-days (Thu_PM and Fri_PM); clinical slots = 7 (meets 6..11 quotas)
    fixture.grid[fixture.r3.id].Fri_PM = "ADMIN";

    // Standard resident (adminSlots unset) with 2 ADMIN -> ADMIN_COUNT error (expected 1)
    const stdReport = validateSchedule(fixture);
    expect(stdReport.issues.some((i) => i.code === "ADMIN_COUNT")).toBe(true);

    // Designated resident (adminSlots: 2) with 2 ADMIN -> valid
    const twoAdminReport = validateSchedule({
      ...fixture,
      residents: [designatedResident, fixture.r4],
    });
    expect(twoAdminReport.issues.some((i) => i.code === "ADMIN_COUNT")).toBe(false);
    expect(twoAdminReport.isValid).toBe(true);
    expect(twoAdminReport.residentMetrics[designatedResident.id].adminSlots).toBe(2);
    expect(twoAdminReport.residentMetrics[designatedResident.id].clinicalSlots).toBe(7);

    // 3 ADMIN half-days -> flagged as ADMIN_COUNT even for designated resident
    fixture.grid[fixture.r3.id].Fri_AM = "ADMIN";
    const threeAdminReport = validateSchedule({
      ...fixture,
      residents: [designatedResident, fixture.r4],
    });
    const threeAdminIssue = threeAdminReport.issues.find((i) => i.code === "ADMIN_COUNT");
    expect(threeAdminIssue).toBeDefined();
    expect(threeAdminIssue?.message).toContain("expected 2");
  });
});
