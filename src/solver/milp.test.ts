import { beforeAll, describe, expect, it } from "vitest";
import highsLoader from "highs";
import { createSeedState } from "../data/seed";
import { HighsInstance, solveWithHighs } from "./milp";
import { validateSchedule } from "../validator/validateSchedule";
import { ALL_SLOTS } from "../types";

let highs: HighsInstance;

beforeAll(async () => {
  highs = await (highsLoader as unknown as () => Promise<HighsInstance>)();
});

describe("MILP Solver (HiGHS)", () => {
  it("solves the full 8-resident PGY-3 seed dataset optimally with 0 validation errors and exact objective parity", () => {
    const seed = createSeedState();
    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents: seed.residents,
      settings: seed.settings,
      existingGrid: seed.grid,
    });

    expect(result.status).toBe("Optimal");
    expect(result.grid).toBeDefined();

    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents: seed.residents,
      settings: seed.settings,
      grid: result.grid!,
    });

    expect(report.isValid).toBe(true);
    expect(report.errorCount).toBe(0);

    // Exact mathematical parity between HiGHS LP objective and validator objective!
    expect(result.objectiveValue).toBeCloseTo(report.totalObjectiveScore, 3);

    // Verify PGY-4 schedules were preserved untouched
    for (const r4 of seed.residents.filter((r) => r.pgyLevel === 4)) {
      expect(result.grid![r4.id]).toEqual(seed.grid[r4.id]);
    }

    // Verify every PGY-3 resident got all 10 slots assigned
    for (const r3 of seed.residents.filter((r) => r.pgyLevel === 3)) {
      for (const slot of ALL_SLOTS) {
        expect(result.grid![r3.id]?.[slot]).toBeTruthy();
      }
      // Verify Dr. Jordan Chen's blocked Fri_PM is not a clinical assignment
      if (r3.id === "r3-2") {
        expect(result.grid![r3.id].Fri_PM).toBe("ADMIN");
      }
      // Verify Dr. Hannah Kim's blocked Mon_AM is not a clinical assignment
      if (r3.id === "r3-7") {
        expect(result.grid![r3.id].Mon_AM).toBe("ADMIN");
      }
    }
  });

  it("enforces manual locks during Re-solve Unlocked", () => {
    const seed = createSeedState();
    const residents = seed.residents.map((r) => {
      if (r.id === "r3-1") {
        return {
          ...r,
          locks: {
            ...r.locks,
            Mon_AM: "c-adult-main",
            Tue_PM: "ADMIN",
            Thu_AM: "c-spec-geri-am", // Forces same-day pair Thu_PM = c-spec-geri-pm!
          },
        };
      }
      return r;
    });

    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
      existingGrid: seed.grid,
    });

    expect(result.status).toBe("Optimal");
    expect(result.grid!["r3-1"].Mon_AM).toBe("c-adult-main");
    expect(result.grid!["r3-1"].Tue_PM).toBe("ADMIN");
    expect(result.grid!["r3-1"].Thu_AM).toBe("c-spec-geri-am");
    // Same-day pair automatically triggered!
    expect(result.grid!["r3-1"].Thu_PM).toBe("c-spec-geri-pm");

    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
      grid: result.grid!,
    });
    expect(report.isValid).toBe(true);
    expect(result.objectiveValue).toBeCloseTo(report.totalObjectiveScore, 3);
  });

  it("respects excluded locations and excluded clinics", () => {
    const seed = createSeedState();
    const residents = seed.residents.map((r) => {
      if (r.id === "r3-3") {
        // Already excludes loc-va; also exclude c-spec-addiction
        return {
          ...r,
          excludedClinicIds: ["c-spec-addiction"],
        };
      }
      return r;
    });

    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
      existingGrid: seed.grid,
    });

    expect(result.status).toBe("Optimal");
    const r3Row = result.grid!["r3-3"];
    const clinicMap = new Map(seed.clinics.map((c) => [c.id, c]));
    for (const slot of ALL_SLOTS) {
      const val = r3Row[slot];
      expect(val).not.toBe("c-spec-addiction");
      if (val && clinicMap.has(val)) {
        expect(clinicMap.get(val)!.locationId).not.toBe("loc-va");
      }
    }
  });

  it("avoids midday travel when travelPenalty is high", () => {
    const seed = createSeedState();
    // Single resident with zero rank weights and huge travel penalty -> should achieve 0 travel days
    const residents = [seed.residents[0]];
    const settings = {
      ...seed.settings,
      weights: {
        ...seed.settings.weights,
        rankScores: [0, 0, 0, 0, 0, 0, 0],
        fairnessFloorPenalty: 0,
        travelPenalty: 1000,
      },
    };

    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents,
      settings,
    });

    expect(result.status).toBe("Optimal");
    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents,
      settings,
      grid: result.grid!,
    });
    expect(report.isValid).toBe(true);
    expect(report.residentMetrics[residents[0].id].travelDays.length).toBe(0);
    expect(result.objectiveValue).toBeCloseTo(report.totalObjectiveScore, 3);
  });

  it("avoids non-adult repeats when nonAdultRepeatPenalty is active", () => {
    const seed = createSeedState();
    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents: seed.residents,
      settings: seed.settings,
    });

    expect(result.status).toBe("Optimal");
    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents: seed.residents,
      settings: seed.settings,
      grid: result.grid!,
    });
    const repeats = report.issues.filter((i) => i.code === "NON_ADULT_REPEAT");
    expect(repeats.length).toBe(0);
  });

  it("returns Infeasible when constraints cannot be satisfied (e.g., impossible quota or overbooked lock)", () => {
    const seed = createSeedState();
    // Make child quota require min 6 (impossible with adult min 3 + specialty min 1 + therapy min 1 > 8)
    const badSettings = {
      ...seed.settings,
      quotas: {
        ...seed.settings.quotas,
        child: { min: 6, max: 6 },
      },
    };

    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents: [seed.residents[0]],
      settings: badSettings,
    });

    expect(result.status).toBe("Infeasible");
    expect(result.message).toBeTruthy();
  });

  it("handles per-resident quota overrides", () => {
    const seed = createSeedState();
    const residents = [
      {
        ...seed.residents[0],
        quotaOverride: {
          adult: { min: 2, max: 2 },
          child: { min: 2, max: 2 },
          specialty: { min: 2, max: 2 },
          therapy: { min: 2, max: 2 },
        },
      },
    ];

    const result = solveWithHighs(highs, {
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
    });

    expect(result.status).toBe("Optimal");
    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
      grid: result.grid!,
    });
    expect(report.isValid).toBe(true);
    expect(report.residentMetrics[residents[0].id].categoryCounts).toEqual({
      adult: 2,
      child: 2,
      specialty: 2,
      therapy: 2,
    });
  });

  it("assigns exactly 2 ADMIN half-days for designated residents (adminSlots: 2) and 1 for standard residents", () => {
    const seed = createSeedState();
    const r0Blocked = {
      ...seed.residents[0],
      blockedSlots: ["Mon_AM" as const, "Fri_PM" as const],
    };
    const r1Standard = { ...seed.residents[1] };

    // Without adminSlots: 2 -> Infeasible (2 blocked slots exceed 1 ADMIN)
    const infeasibleResult = solveWithHighs(highs, {
      locations: seed.locations,
      clinics: seed.clinics,
      residents: [r0Blocked, r1Standard],
      settings: seed.settings,
    });
    expect(infeasibleResult.status).toBe("Infeasible");
    expect(infeasibleResult.diagnostics?.some((d) => d.category === "blocked_slot")).toBe(true);

    // Designate r0 with adminSlots: 2 (even with 0 blocked slots!) -> gets exactly 2 ADMIN (7 clinical), r1 stays at 1 ADMIN (8 clinical)
    const r0Designated = { ...seed.residents[0], blockedSlots: [], adminSlots: 2 as const };
    const feasibleResult = solveWithHighs(highs, {
      locations: seed.locations,
      clinics: seed.clinics,
      residents: [r0Designated, r1Standard],
      settings: seed.settings,
    });
    expect(feasibleResult.status).toBe("Optimal");

    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents: [r0Designated, r1Standard],
      settings: seed.settings,
      grid: feasibleResult.grid!,
    });
    expect(report.isValid).toBe(true);
    expect(report.residentMetrics[r0Designated.id].adminSlots).toBe(2);
    expect(report.residentMetrics[r0Designated.id].clinicalSlots).toBe(7);
    expect(report.residentMetrics[r1Standard.id].adminSlots).toBe(1);
    expect(report.residentMetrics[r1Standard.id].clinicalSlots).toBe(8);
    expect(feasibleResult.objectiveValue).toBeCloseTo(report.totalObjectiveScore, 3);
  });

  it("allows clinics to be left completely unfilled while filling every resident schedule", () => {
    const seed = createSeedState();
    // Single PGY-3 resident with full seed clinics -> most clinics/seats remain unfilled
    const singleResident = [seed.residents[0]];
    const result = solveWithHighs(highs, {
      locations: seed.locations,
      clinics: seed.clinics,
      residents: singleResident,
      settings: seed.settings,
    });

    expect(result.status).toBe("Optimal");
    const report = validateSchedule({
      locations: seed.locations,
      clinics: seed.clinics,
      residents: singleResident,
      settings: seed.settings,
      grid: result.grid!,
    });
    expect(report.isValid).toBe(true);
    expect(report.residentMetrics[singleResident[0].id].clinicalSlots).toBe(8);
  });
});
