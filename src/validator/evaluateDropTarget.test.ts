import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { evaluateDropTarget } from "./evaluateDropTarget";
import { ScheduleGrid } from "../types";

function makeDropFixture() {
  const seed = createSeedState();
  const r1 = { ...seed.residents[0] }; // Maya Patel (PGY-3)
  const r2 = { ...seed.residents[2] }; // Sofia Morales (PGY-3, excludes loc-va)
  const r3 = { ...seed.residents[6] }; // Hannah Kim (PGY-3, blocked Mon_AM)

  const grid: ScheduleGrid = {
    [r1.id]: {
      Mon_AM: "c-adult-main", // Main
      Mon_PM: "c-spec-perinatal", // Main (capacity Mon_PM: 2, Tue_AM: 2, Wed_PM: 2, Fri_PM: 2)
      Tue_AM: "c-ther-cbt", // Main
      Tue_PM: "ADMIN",
      Wed_AM: "DIDACTICS",
      Wed_PM: "c-adult-main",
      Thu_AM: "c-adult-main",
      Thu_PM: "c-adult-main",
      Fri_AM: "c-adult-main",
      Fri_PM: "c-ther-tele",
    },
    [r2.id]: {
      Mon_AM: "c-adult-main",
      Mon_PM: "c-child-gen", // Child (capacity Mon_PM: 2, Tue_AM: 2, ...)
      Tue_AM: "c-adult-main",
      Tue_PM: "ADMIN",
      Wed_AM: "DIDACTICS",
      Wed_PM: "c-adult-main",
      Thu_AM: "c-adult-main",
      Thu_PM: "c-adult-main",
      Fri_AM: "c-adult-main",
      Fri_PM: "c-ther-tele",
    },
    [r3.id]: {
      Mon_AM: "ADMIN",
      Mon_PM: "c-adult-main",
      Tue_AM: "c-spec-perinatal",
      Tue_PM: "c-spec-consult",
      Wed_AM: "DIDACTICS",
      Wed_PM: "c-adult-main",
      Thu_AM: "c-adult-main",
      Thu_PM: "c-adult-main",
      Fri_AM: "c-adult-main",
      Fri_PM: "c-ther-tele",
    },
  };

  return {
    residents: [r1, r2, r3],
    clinics: seed.clinics,
    settings: seed.settings,
    grid,
    r1,
    r2,
    r3,
  };
}

describe("evaluateDropTarget", () => {
  it("returns valid for a compatible swap with no hard or soft conflicts", () => {
    const f = makeDropFixture();
    // Move r1's Mon_PM (c-spec-perinatal, Main) to r1's Tue_PM (ADMIN), where Tue_AM is c-ther-cbt (Main) -> wait: c-spec-perinatal doesn't run Tue_PM.
    // Move r1's Mon_PM (c-spec-perinatal, Main) to r2's Tue_AM (c-adult-main, Main) -> c-adult-main runs Mon_PM, c-spec-perinatal runs Tue_AM, both Main -> valid!
    const res = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Mon_PM",
        assignmentId: "c-spec-perinatal",
        pgyLevel: 3,
      },
      targetResidentId: f.r2.id,
      targetSlotId: "Tue_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(res.status).toBe("valid");
    expect(res.reasons).toEqual(["Valid swap"]);
  });

  it("returns violation when dragged clinic does not run in target slot", () => {
    const f = makeDropFixture();
    // c-spec-perinatal does not run on Thu_AM
    const res = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Mon_PM",
        assignmentId: "c-spec-perinatal",
        pgyLevel: 3,
      },
      targetResidentId: f.r1.id,
      targetSlotId: "Thu_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(res.status).toBe("violation");
    expect(res.reasons).toContain("Does not run in this slot");
  });

  it("returns violation when target slot would exceed clinic capacity after swap", () => {
    const f = makeDropFixture();
    // Put another resident in c-spec-perinatal on Tue_AM so Tue_AM has 2/2 (capacity is 2)
    f.grid[f.r2.id].Tue_AM = "c-spec-perinatal";

    // Now drag r1's Mon_PM (c-spec-perinatal) onto r1's Tue_AM (c-ther-cbt) -> post-swap Tue_AM has 3/2!
    const res = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Mon_PM",
        assignmentId: "c-spec-perinatal",
        pgyLevel: 3,
      },
      targetResidentId: f.r1.id,
      targetSlotId: "Tue_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(res.status).toBe("violation");
    expect(res.reasons.some((r) => r.startsWith("Over capacity (3/2)"))).toBe(true);
  });

  it("returns violation for excluded location and blocked slot", () => {
    const f = makeDropFixture();
    // Drag c-adult-va (loc-va) onto r2 (excludes loc-va) at Tue_AM
    const resLoc = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Mon_AM",
        assignmentId: "c-adult-va",
        pgyLevel: 3,
      },
      targetResidentId: f.r2.id,
      targetSlotId: "Tue_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });
    expect(resLoc.status).toBe("violation");
    expect(resLoc.reasons).toContain("Excluded location");

    // Drag c-adult-main onto r3 at Mon_AM (blocked slot for r3)
    const resBlocked = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Tue_AM",
        assignmentId: "c-adult-main",
        pgyLevel: 3,
      },
      targetResidentId: f.r3.id,
      targetSlotId: "Mon_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });
    expect(resBlocked.status).toBe("violation");
    expect(resBlocked.reasons).toContain("Blocked slot");
  });

  it("detects reverse-swap conflict when target clinic cannot move back to source slot", () => {
    const f = makeDropFixture();
    // Drag r1's ADMIN (Tue_PM) onto r1's Tue_AM (c-ther-cbt).
    // c-ther-cbt does NOT run on Tue_PM! So reverse swap fails.
    const res = evaluateDropTarget({
      dragSource: {
        residentId: f.r1.id,
        slotId: "Tue_PM",
        assignmentId: "ADMIN",
        pgyLevel: 3,
      },
      targetResidentId: f.r1.id,
      targetSlotId: "Tue_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(res.status).toBe("violation");
    expect(res.reasons.some((r) => r.includes("Swap target [CBT / Psychodynamic] conflict"))).toBe(
      true
    );
  });

  it("returns warning when swap creates midday cross-site commute or splits a same-day pair", () => {
    const f = makeDropFixture();
    // Drag r2's Mon_PM (c-child-gen at loc-child) onto r1's Mon_PM (c-spec-perinatal at loc-main)
    // r1 has Mon_AM = c-adult-main (loc-main), so r1 gets Mon_PM = loc-child -> midday commute warning!
    // (r2 has Mon_AM = c-adult-main (loc-main) and gets Mon_PM = loc-main, so no commute for r2)
    const resTravel = evaluateDropTarget({
      dragSource: {
        residentId: f.r2.id,
        slotId: "Mon_PM",
        assignmentId: "c-child-gen",
        pgyLevel: 3,
      },
      targetResidentId: f.r1.id,
      targetSlotId: "Mon_PM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(resTravel.status).toBe("warning");
    expect(resTravel.reasons).toContain("Creates midday cross-site commute");

    // Same-day pair split check: put c-spec-geri-am on Thu_AM and c-spec-geri-pm on Thu_PM for r1,
    // then swap r1's Thu_AM with r3's Thu_AM (c-adult-main) -> c-spec-geri-am runs on Thu_AM and r3 has no VA exclusion,
    // so there are no hard conflicts, only the same-day pair split warning!
    f.grid[f.r1.id].Thu_AM = "c-spec-geri-am";
    f.grid[f.r1.id].Thu_PM = "c-spec-geri-pm";
    const resPair = evaluateDropTarget({
      dragSource: {
        residentId: f.r3.id,
        slotId: "Thu_AM",
        assignmentId: "c-adult-main",
        pgyLevel: 3,
      },
      targetResidentId: f.r1.id,
      targetSlotId: "Thu_AM",
      residents: f.residents,
      clinics: f.clinics,
      settings: f.settings,
      grid: f.grid,
    });

    expect(resPair.status).toBe("warning");
    expect(resPair.reasons).toContain("Splits same-day paired clinic");
  });
});
