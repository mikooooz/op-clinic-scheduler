import { beforeAll, describe, expect, it } from "vitest";
import highsLoader from "highs";
import { createEmptyState, createSeedState } from "../data/seed";
import { HighsInstance, solveWithHighs } from "./milp";
import { Clinic, Resident } from "../types";

let highs: HighsInstance;

beforeAll(async () => {
  highs = await (highsLoader as unknown as () => Promise<HighsInstance>)();
});

describe("Infeasibility Diagnostics (Structural + Elastic MILP)", () => {
  it("reports missing PGY-3 clinics when none are configured", () => {
    const empty = createEmptyState();
    const res: Resident = {
      id: "r3-1",
      name: "Dr. Sample",
      pgyLevel: 3,
      rankings: [],
      excludedLocationIds: [],
      excludedClinicIds: [],
      blockedSlots: [],
      locks: { Wed_AM: "DIDACTICS" },
    };

    const result = solveWithHighs(highs, {
      locations: empty.locations,
      clinics: [],
      residents: [res],
      settings: empty.settings,
    });

    expect(result.status).toBe("Infeasible");
    expect(result.diagnostics).toBeDefined();
    expect(result.diagnostics!.some((d) => d.title.includes("No PGY-3 clinics"))).toBe(true);
  });

  it("reports category seat shortage when sample clinics lack a required category", () => {
    const empty = createEmptyState();
    // Only add an adult clinic; default quotas still require child/specialty/therapy >= 1
    const adultOnly: Clinic = {
      id: "c-adult",
      name: "Adult Continuity",
      targetClass: "pgy3",
      category: "adult",
      locationId: null,
      color: "#2563eb",
      isElective: false,
      capacity: {
        Mon_AM: 2,
        Mon_PM: 2,
        Tue_AM: 2,
        Tue_PM: 2,
        Wed_PM: 2,
        Thu_AM: 2,
        Thu_PM: 2,
        Fri_AM: 2,
        Fri_PM: 2,
      },
    };
    const res: Resident = {
      id: "r3-1",
      name: "Dr. Sample",
      pgyLevel: 3,
      rankings: [],
      excludedLocationIds: [],
      excludedClinicIds: [],
      blockedSlots: [],
      locks: { Wed_AM: "DIDACTICS" },
    };

    const result = solveWithHighs(highs, {
      locations: [],
      clinics: [adultOnly],
      residents: [res],
      settings: empty.settings,
    });

    expect(result.status).toBe("Infeasible");
    const blockers = (result.diagnostics ?? []).filter((d) => d.severity === "blocker");
    expect(blockers.some((d) => d.title.includes("Child"))).toBe(true);
    expect(blockers.some((d) => d.title.includes("Specialty"))).toBe(true);
    expect(blockers.some((d) => d.title.includes("Therapy"))).toBe(true);
  });

  it("reports half-day seat shortage when too few seats exist across multiple half-days", () => {
    const empty = createEmptyState();
    // 2 residents (max 2 ADMIN total), but clinics have 0 seats on Mon_AM, Tue_AM, and Fri_PM (forces 6 ADMIN > 2)
    const clinics: Clinic[] = [
      {
        id: "c-adult",
        name: "Adult Clinic",
        targetClass: "pgy3",
        category: "adult",
        locationId: null,
        color: "#2563eb",
        isElective: false,
        capacity: { Mon_PM: 2, Tue_PM: 2, Wed_PM: 2, Thu_AM: 2, Thu_PM: 2, Fri_AM: 2 },
      },
      {
        id: "c-child",
        name: "Child Clinic",
        targetClass: "pgy3",
        category: "child",
        locationId: null,
        color: "#16a34a",
        isElective: true,
        capacity: { Mon_PM: 2, Tue_PM: 2 },
      },
      {
        id: "c-spec",
        name: "Specialty Clinic",
        targetClass: "pgy3",
        category: "specialty",
        locationId: null,
        color: "#9333ea",
        isElective: true,
        capacity: { Thu_AM: 2, Thu_PM: 2 },
      },
      {
        id: "c-ther",
        name: "Therapy Clinic",
        targetClass: "pgy3",
        category: "therapy",
        locationId: null,
        color: "#ea580c",
        isElective: true,
        capacity: { Wed_PM: 2, Fri_AM: 2 },
      },
    ];
    const residents: Resident[] = [
      {
        id: "r1",
        name: "Dr. One",
        pgyLevel: 3,
        rankings: [],
        excludedLocationIds: [],
        excludedClinicIds: [],
        blockedSlots: [],
        locks: { Wed_AM: "DIDACTICS" },
      },
      {
        id: "r2",
        name: "Dr. Two",
        pgyLevel: 3,
        rankings: [],
        excludedLocationIds: [],
        excludedClinicIds: [],
        blockedSlots: [],
        locks: { Wed_AM: "DIDACTICS" },
      },
    ];

    const result = solveWithHighs(highs, {
      locations: [],
      clinics,
      residents,
      settings: empty.settings,
    });

    expect(result.status).toBe("Infeasible");
    const blockers = (result.diagnostics ?? []).filter((d) => d.severity === "blocker");
    expect(blockers.some((d) => d.category === "capacity" && d.title.includes("Half-day clinic seat shortage"))).toBe(true);
  });

  it("reports over-locked clinic capacity and conflicting excluded locks", () => {
    const seed = createSeedState();
    // Lock 3 residents into c-spec-perinatal on Mon_PM (capacity is 2)
    const residents = seed.residents.slice(0, 3).map((r) => ({
      ...r,
      locks: { ...r.locks, Mon_PM: "c-spec-perinatal" },
    }));

    const result = solveWithHighs(highs, {
      locations: seed.locations,
      clinics: seed.clinics,
      residents,
      settings: seed.settings,
    });

    expect(result.status).toBe("Infeasible");
    const blockers = (result.diagnostics ?? []).filter((d) => d.severity === "blocker");
    expect(blockers.some((d) => d.category === "lock" && d.title.includes("Over-locked clinic"))).toBe(true);
  });

  it("uses Elastic MILP fallback to diagnose subtle multi-resident combinatorial conflicts", () => {
    const empty = createEmptyState();
    // Construct a subtle conflict where all naive structural checks pass:
    // 2 residents, quotas: adult 5-5, child 1-1, specialty 1-1, therapy 1-1 (sum = 8)
    // Both child, specialty, and therapy ONLY run on Mon_AM (each has cap 2 -> raw weekly seats = 2 >= 2 for each cat!).
    // Each resident individually has 1 reachable slot for child, 1 for specialty, 1 for therapy (passes individual reachability),
    // AND Mon_AM has 6 total seats for 2 residents (passes per-slot check) — YET a single resident cannot take
    // child, specialty, AND therapy all at Mon_AM simultaneously!
    const clinics: Clinic[] = [
      {
        id: "c-adult",
        name: "Adult Continuity",
        targetClass: "pgy3",
        category: "adult",
        locationId: null,
        color: "#2563eb",
        isElective: false,
        capacity: {
          Mon_AM: 2,
          Mon_PM: 2,
          Tue_AM: 2,
          Tue_PM: 2,
          Wed_PM: 2,
          Thu_AM: 2,
          Thu_PM: 2,
          Fri_AM: 2,
          Fri_PM: 2,
        },
      },
      {
        id: "c-child",
        name: "Child Mon AM",
        targetClass: "pgy3",
        category: "child",
        locationId: null,
        color: "#16a34a",
        isElective: true,
        capacity: { Mon_AM: 2 },
      },
      {
        id: "c-spec",
        name: "Specialty Mon AM",
        targetClass: "pgy3",
        category: "specialty",
        locationId: null,
        color: "#9333ea",
        isElective: true,
        capacity: { Mon_AM: 2 },
      },
      {
        id: "c-ther",
        name: "Therapy Mon AM",
        targetClass: "pgy3",
        category: "therapy",
        locationId: null,
        color: "#ea580c",
        isElective: true,
        capacity: { Mon_AM: 2 },
      },
    ];
    const residents: Resident[] = [
      {
        id: "r1",
        name: "Dr. Alpha",
        pgyLevel: 3,
        rankings: [],
        excludedLocationIds: [],
        excludedClinicIds: [],
        blockedSlots: [],
        locks: { Wed_AM: "DIDACTICS" },
      },
    ];
    const settings = {
      ...empty.settings,
      quotas: {
        adult: { min: 5, max: 7 },
        child: { min: 1, max: 1 },
        specialty: { min: 1, max: 1 },
        therapy: { min: 1, max: 1 },
      },
    };

    const result = solveWithHighs(highs, {
      locations: [],
      clinics,
      residents,
      settings,
    });

    expect(result.status).toBe("Infeasible");
    const suggestions = (result.diagnostics ?? []).filter((d) => d.severity === "suggestion");
    // Elastic MILP pinpoints lowering two of the conflicting Mon_AM category minimums
    expect(suggestions.length).toBeGreaterThanOrEqual(2);
    expect(suggestions.some((s) => s.category === "quota")).toBe(true);
  });
});
