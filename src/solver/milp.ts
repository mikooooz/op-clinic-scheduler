import {
  ALL_SLOTS,
  AppSettings,
  CATEGORIES,
  Clinic,
  DAYS,
  DIDACTICS_SLOT,
  getResidentAdminTarget,
  Location,
  Resident,
  ScheduleGrid,
  SlotId,
  SolveResult,
  SPECIAL_ASSIGNMENTS,
} from "../types";
import { diagnoseInfeasibility } from "./diagnoseInfeasibility";

export interface SolveInput {
  locations?: Location[];
  clinics: Clinic[];
  residents: Resident[];
  settings: AppSettings;
  existingGrid?: ScheduleGrid;
}

export interface HighsSolutionColumn {
  Primal: number;
}

export interface HighsSolveOutput {
  Status: string;
  ObjectiveValue: number;
  Columns: Record<string, HighsSolutionColumn>;
}

export interface HighsInstance {
  solve(problem: string): HighsSolveOutput;
}

interface BuiltLp {
  lp: string;
  varToAssignment: Map<string, { residentId: string; slot: SlotId; value: string }>;
  pgy3Residents: Resident[];
}

function formatTerm(coeff: number, varName: string, isFirst: boolean): string {
  const abs = Math.abs(coeff);
  const sign = coeff >= 0 ? (isFirst ? "" : " + ") : isFirst ? "-" : " - ";
  if (abs === 1) return `${sign}${varName}`;
  return `${sign}${abs} ${varName}`;
}

function formatLinearExpr(terms: Array<{ coeff: number; varName: string }>): string {
  if (terms.length === 0) return "0";
  return terms.map((t, i) => formatTerm(t.coeff, t.varName, i === 0)).join("");
}

/**
 * Builds a CPLEX LP format string representing the PGY-3 clinic scheduling MILP.
 */
export function buildScheduleLp(input: SolveInput): BuiltLp {
  const { clinics, residents, settings } = input;
  const pgy3Residents = residents.filter((r) => r.pgyLevel === 3);
  const pgy3Clinics = clinics.filter((c) => c.targetClass === "pgy3");
  const clinicIndexMap = new Map<string, number>(pgy3Clinics.map((c, i) => [c.id, i]));
  const clinicById = new Map<string, Clinic>(pgy3Clinics.map((c) => [c.id, c]));

  const objectiveTerms: Array<{ coeff: number; varName: string }> = [];
  const constraints: string[] = [];
  const binaryVars: string[] = [];
  const bounds: string[] = [];

  const varToAssignment = new Map<string, { residentId: string; slot: SlotId; value: string }>();

  // Helper lookup: xVars[rIdx][slot][value] = varName
  const xVars: Array<Record<SlotId, Map<string, string>>> = [];

  let cSeq = 0;
  const addConstraint = (
    lhs: Array<{ coeff: number; varName: string }>,
    sense: "<=" | ">=" | "=",
    rhs: number
  ) => {
    if (lhs.length === 0) {
      // Degenerate constraint: check satisfaction using a dummy zero variable
      constraints.push(` c${++cSeq}: 0 z_dummy ${sense} ${rhs}`);
      return;
    }
    constraints.push(` c${++cSeq}: ${formatLinearExpr(lhs)} ${sense} ${rhs}`);
  };

  // Always include z_dummy fixed to 0 in case of empty objective or degenerate constraints
  bounds.push(" 0 <= z_dummy <= 0");

  // 1. Create assignment binary variables x_{r}_{s}_{choice}
  for (let rIdx = 0; rIdx < pgy3Residents.length; rIdx++) {
    const resident = pgy3Residents[rIdx];
    const slotMap = {} as Record<SlotId, Map<string, string>>;
    xVars.push(slotMap);

    for (let sIdx = 0; sIdx < ALL_SLOTS.length; sIdx++) {
      const slot = ALL_SLOTS[sIdx];
      const map = new Map<string, string>();
      slotMap[slot] = map;

      const lockedVal = resident.locks?.[slot];
      const isBlocked = resident.blockedSlots.includes(slot);

      // DIDACTICS variable: always allowed on Wed_AM, or if explicitly locked to DIDACTICS
      if (slot === DIDACTICS_SLOT || lockedVal === SPECIAL_ASSIGNMENTS.DIDACTICS) {
        const vName = `x_${rIdx}_${sIdx}_DID`;
        map.set(SPECIAL_ASSIGNMENTS.DIDACTICS, vName);
        binaryVars.push(vName);
        varToAssignment.set(vName, {
          residentId: resident.id,
          slot,
          value: SPECIAL_ASSIGNMENTS.DIDACTICS,
        });
      }

      // ADMIN variable: allowed on any non-Wed_AM slot, or if explicitly locked to ADMIN
      if (slot !== DIDACTICS_SLOT || lockedVal === SPECIAL_ASSIGNMENTS.ADMIN) {
        const vName = `x_${rIdx}_${sIdx}_ADM`;
        map.set(SPECIAL_ASSIGNMENTS.ADMIN, vName);
        binaryVars.push(vName);
        varToAssignment.set(vName, {
          residentId: resident.id,
          slot,
          value: SPECIAL_ASSIGNMENTS.ADMIN,
        });
      }

      // Clinical variables: allowed on non-Wed_AM slots (unless locked to a clinic on Wed_AM)
      if (!isBlocked && (slot !== DIDACTICS_SLOT || (lockedVal && lockedVal !== SPECIAL_ASSIGNMENTS.DIDACTICS && lockedVal !== SPECIAL_ASSIGNMENTS.ADMIN))) {
        for (let cIdx = 0; cIdx < pgy3Clinics.length; cIdx++) {
          const clinic = pgy3Clinics[cIdx];
          const cap = clinic.capacity[slot] ?? 0;
          if (cap <= 0) continue;
          if (resident.excludedClinicIds.includes(clinic.id)) continue;
          if (clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)) continue;

          const vName = `x_${rIdx}_${sIdx}_c${cIdx}`;
          map.set(clinic.id, vName);
          binaryVars.push(vName);
          varToAssignment.set(vName, {
            residentId: resident.id,
            slot,
            value: clinic.id,
          });
        }
      }

      // Hard constraint: exactly 1 assignment per slot
      const allSlotVars = Array.from(map.values()).map((varName) => ({ coeff: 1, varName }));
      addConstraint(allSlotVars, "=", 1);

      // Hard constraint: Wed_AM must be DIDACTICS unless locked to something else
      if (slot === DIDACTICS_SLOT && !lockedVal) {
        const didVar = map.get(SPECIAL_ASSIGNMENTS.DIDACTICS);
        if (didVar) {
          addConstraint([{ coeff: 1, varName: didVar }], "=", 1);
        }
      }

      // Hard constraint: honor manual lock
      if (lockedVal !== undefined) {
        const lockedVar = map.get(lockedVal);
        if (lockedVar) {
          addConstraint([{ coeff: 1, varName: lockedVar }], "=", 1);
        } else {
          // Lock points to an ineligible/unavailable option -> explicitly infeasible
          addConstraint([], "=", 1);
        }
      }
    }

    // Hard constraint: exact ADMIN count (1 for standard, 2 for designated residents)
    const targetAdmin = getResidentAdminTarget(resident);
    const adminVars: Array<{ coeff: number; varName: string }> = [];
    for (const slot of ALL_SLOTS) {
      const v = slotMap[slot].get(SPECIAL_ASSIGNMENTS.ADMIN);
      if (v) adminVars.push({ coeff: 1, varName: v });
    }
    addConstraint(adminVars, "=", targetAdmin);

    // Hard constraint: Category quotas
    for (const cat of CATEGORIES) {
      const range = resident.quotaOverride?.[cat] ?? settings.quotas[cat];
      const catVars: Array<{ coeff: number; varName: string }> = [];
      for (const slot of ALL_SLOTS) {
        for (const [val, varName] of slotMap[slot].entries()) {
          const clinic = clinicById.get(val);
          if (clinic?.category === cat) {
            catVars.push({ coeff: 1, varName });
          }
        }
      }
      if (range.min > 0) {
        addConstraint(catVars, ">=", range.min);
      }
      addConstraint(catVars, "<=", range.max);
    }

    // Hard constraint: Same-day pairs
    for (const pair of settings.sameDayPairs) {
      const amSlot = `${pair.day}_AM` as SlotId;
      const pmSlot = `${pair.day}_PM` as SlotId;
      const amVar = slotMap[amSlot].get(pair.amClinicId);
      const pmVar = slotMap[pmSlot].get(pair.pmClinicId);
      if (amVar && pmVar) {
        addConstraint(
          [
            { coeff: 1, varName: amVar },
            { coeff: -1, varName: pmVar },
          ],
          "=",
          0
        );
      } else if (amVar && !pmVar) {
        addConstraint([{ coeff: 1, varName: amVar }], "=", 0);
      } else if (!amVar && pmVar) {
        addConstraint([{ coeff: 1, varName: pmVar }], "=", 0);
      }
    }

    // Soft objective 1 & 2: Elective rankings + Fairness floor (0 top-3 picks penalty)
    const validRankedClinics: string[] = [];
    for (const cid of resident.rankings) {
      const clinic = clinicById.get(cid);
      if (clinic && clinic.isElective && !validRankedClinics.includes(cid)) {
        validRankedClinics.push(cid);
      }
    }

    const yVarsForResident: Array<{ clinicId: string; varName: string; rankIdx: number }> = [];
    validRankedClinics.forEach((cid, rankIdx) => {
      const cIdx = clinicIndexMap.get(cid)!;
      const yName = `y_${rIdx}_c${cIdx}`;
      binaryVars.push(yName);
      yVarsForResident.push({ clinicId: cid, varName: yName, rankIdx });

      const clinicSlotVars: Array<{ coeff: number; varName: string }> = [];
      for (const slot of ALL_SLOTS) {
        const v = slotMap[slot].get(cid);
        if (v) clinicSlotVars.push({ coeff: -1, varName: v });
      }
      // y - sum(x) <= 0
      addConstraint([{ coeff: 1, varName: yName }, ...clinicSlotVars], "<=", 0);

      const score = settings.weights.rankScores[rankIdx] ?? 0;
      if (score !== 0) {
        objectiveTerms.push({ coeff: score, varName: yName });
      }
    });

    const top3Vars = yVarsForResident.filter((item) => item.rankIdx < 3);
    if (top3Vars.length > 0 && settings.weights.fairnessFloorPenalty !== 0) {
      const noTop3Var = `noTop3_${rIdx}`;
      binaryVars.push(noTop3Var);
      addConstraint(
        [
          ...top3Vars.map((item) => ({ coeff: 1, varName: item.varName })),
          { coeff: 1, varName: noTop3Var },
        ],
        ">=",
        1
      );
      objectiveTerms.push({
        coeff: -settings.weights.fairnessFloorPenalty,
        varName: noTop3Var,
      });
    }

    // Soft objective 3: Non-adult repeat penalty
    if (settings.weights.nonAdultRepeatPenalty !== 0) {
      for (let cIdx = 0; cIdx < pgy3Clinics.length; cIdx++) {
        const clinic = pgy3Clinics[cIdx];
        if (clinic.category === "adult") continue;
        const slotVars: Array<{ coeff: number; varName: string }> = [];
        for (const slot of ALL_SLOTS) {
          const v = slotMap[slot].get(clinic.id);
          if (v) slotVars.push({ coeff: 1, varName: v });
        }
        if (slotVars.length > 1) {
          const repVar = `rep_${rIdx}_c${cIdx}`;
          bounds.push(` 0 <= ${repVar}`);
          // sum(x) - rep <= 1
          addConstraint([...slotVars, { coeff: -1, varName: repVar }], "<=", 1);
          objectiveTerms.push({
            coeff: -settings.weights.nonAdultRepeatPenalty,
            varName: repVar,
          });
        }
      }
    }

    // Soft objective 4: Midday travel penalty
    if (settings.weights.travelPenalty !== 0) {
      for (let dIdx = 0; dIdx < DAYS.length; dIdx++) {
        const day = DAYS[dIdx];
        const amSlot = `${day}_AM` as SlotId;
        const pmSlot = `${day}_PM` as SlotId;

        const amByLoc = new Map<string, string[]>();
        const pmByLoc = new Map<string, string[]>();

        for (const [val, varName] of slotMap[amSlot].entries()) {
          const loc =
            val === SPECIAL_ASSIGNMENTS.DIDACTICS
              ? settings.didacticsLocationId
              : val === SPECIAL_ASSIGNMENTS.ADMIN
                ? null
                : (clinicById.get(val)?.locationId ?? null);
          if (loc) {
            const arr = amByLoc.get(loc) ?? [];
            arr.push(varName);
            amByLoc.set(loc, arr);
          }
        }

        for (const [val, varName] of slotMap[pmSlot].entries()) {
          const loc =
            val === SPECIAL_ASSIGNMENTS.DIDACTICS
              ? settings.didacticsLocationId
              : val === SPECIAL_ASSIGNMENTS.ADMIN
                ? null
                : (clinicById.get(val)?.locationId ?? null);
          if (loc) {
            const arr = pmByLoc.get(loc) ?? [];
            arr.push(varName);
            pmByLoc.set(loc, arr);
          }
        }

        const allAmPhys = Array.from(amByLoc.values()).flat();
        const allPmPhys = Array.from(pmByLoc.values()).flat();
        if (allAmPhys.length === 0 || allPmPhys.length === 0) continue;

        // Check if travel is even possible (at least 2 distinct locations across AM & PM)
        const unionLocs = new Set<string>([...amByLoc.keys(), ...pmByLoc.keys()]);
        if (unionLocs.size <= 1) continue;

        const sameLocVars: string[] = [];
        let lSeq = 0;
        for (const [loc, amVars] of amByLoc.entries()) {
          const pmVars = pmByLoc.get(loc);
          if (!pmVars || pmVars.length === 0) continue;
          const sameVar = `same_${rIdx}_${dIdx}_${lSeq++}`;
          bounds.push(` 0 <= ${sameVar} <= 1`);
          sameLocVars.push(sameVar);

          // sameVar - sum(amVars) <= 0
          addConstraint(
            [{ coeff: 1, varName: sameVar }, ...amVars.map((v) => ({ coeff: -1, varName: v }))],
            "<=",
            0
          );
          // sameVar - sum(pmVars) <= 0
          addConstraint(
            [{ coeff: 1, varName: sameVar }, ...pmVars.map((v) => ({ coeff: -1, varName: v }))],
            "<=",
            0
          );
        }

        const travelVar = `trv_${rIdx}_${dIdx}`;
        bounds.push(` 0 <= ${travelVar} <= 1`);
        // sum(allAmPhys) + sum(allPmPhys) - sum(sameLocVars) - travelVar <= 1
        addConstraint(
          [
            ...allAmPhys.map((v) => ({ coeff: 1, varName: v })),
            ...allPmPhys.map((v) => ({ coeff: 1, varName: v })),
            ...sameLocVars.map((v) => ({ coeff: -1, varName: v })),
            { coeff: -1, varName: travelVar },
          ],
          "<=",
          1
        );
        objectiveTerms.push({
          coeff: -settings.weights.travelPenalty,
          varName: travelVar,
        });
      }
    }
  }

  // 2. Global Clinic Capacity Constraints across PGY-3 residents
  for (let cIdx = 0; cIdx < pgy3Clinics.length; cIdx++) {
    const clinic = pgy3Clinics[cIdx];
    for (const slot of ALL_SLOTS) {
      const cap = clinic.capacity[slot] ?? 0;
      if (cap <= 0) continue;
      const vars: Array<{ coeff: number; varName: string }> = [];
      for (let rIdx = 0; rIdx < pgy3Residents.length; rIdx++) {
        const v = xVars[rIdx][slot].get(clinic.id);
        if (v) vars.push({ coeff: 1, varName: v });
      }
      if (vars.length > cap) {
        addConstraint(vars, "<=", cap);
      }
    }
  }

  const objLine =
    objectiveTerms.length > 0
      ? ` obj: ${formatLinearExpr(objectiveTerms)}`
      : " obj: 0 z_dummy";

  const lines: string[] = [
    "Maximize",
    objLine,
    "Subject To",
    ...constraints,
    "Bounds",
    ...bounds,
  ];

  if (binaryVars.length > 0) {
    lines.push("Binary");
    // Wrap binary variable names in chunks of 10 per line for readability and LP parser safety
    for (let i = 0; i < binaryVars.length; i += 10) {
      lines.push(" " + binaryVars.slice(i, i + 10).join(" "));
    }
  }

  lines.push("End");

  return {
    lp: lines.join("\n") + "\n",
    varToAssignment,
    pgy3Residents,
  };
}

/**
 * Solves the PGY-3 schedule using a provided HiGHS instance (works in both Node/Vitest and Web Worker).
 */
export function solveWithHighs(highs: HighsInstance, input: SolveInput): SolveResult {
  const start = performance.now();
  try {
    const pgy3Residents = input.residents.filter((r) => r.pgyLevel === 3);
    // Preserve PGY-4 assignments from existingGrid
    const nextGrid: ScheduleGrid = {};
    for (const resident of input.residents) {
      if (resident.pgyLevel === 4) {
        nextGrid[resident.id] = { ...(input.existingGrid?.[resident.id] ?? {}) };
      } else {
        nextGrid[resident.id] = {};
      }
    }

    if (pgy3Residents.length === 0) {
      return {
        status: "Optimal",
        grid: nextGrid,
        objectiveValue: 0,
        solveTimeMs: Math.round(performance.now() - start),
      };
    }

    const built = buildScheduleLp(input);
    const solution = highs.solve(built.lp);
    const solveTimeMs = Math.round(performance.now() - start);

    if (solution.Status !== "Optimal") {
      if (solution.Status === "Infeasible") {
        const diagnostics = diagnoseInfeasibility(highs, input);
        return {
          status: "Infeasible",
          solveTimeMs: Math.round(performance.now() - start),
          message:
            "No feasible PGY-3 schedule exists under the current capacities, quotas, locks, exclusions, and same-day pairs.",
          diagnostics,
        };
      }
      return {
        status: "Error",
        solveTimeMs,
        message: `Solver exited with status: ${solution.Status}`,
      };
    }

    for (const [varName, assignment] of built.varToAssignment.entries()) {
      const col = solution.Columns[varName];
      if (col && col.Primal > 0.5) {
        if (!nextGrid[assignment.residentId]) {
          nextGrid[assignment.residentId] = {};
        }
        nextGrid[assignment.residentId][assignment.slot] = assignment.value;
      }
    }

    return {
      status: "Optimal",
      grid: nextGrid,
      objectiveValue: Math.round(solution.ObjectiveValue * 1000) / 1000,
      solveTimeMs,
    };
  } catch (err) {
    return {
      status: "Error",
      solveTimeMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
