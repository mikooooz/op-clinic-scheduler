import {
  ALL_SLOTS,
  CATEGORIES,
  CATEGORY_LABELS,
  Category,
  Clinic,
  DIDACTICS_SLOT,
  getResidentAdminTarget,
  Location,
  Resident,
  SlotId,
  SolverDiagnostic,
  SPECIAL_ASSIGNMENTS,
} from "../types";
import type { HighsInstance, SolveInput } from "./milp";

function formatSlot(slot: SlotId): string {
  return slot.replace("_", " ");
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

function getLocationName(locationId: string | null, locationMap: Map<string, Location>): string {
  if (!locationId) return "Remote";
  return locationMap.get(locationId)?.name ?? locationId;
}

function isResidentEligibleForClinicInSlot(
  resident: Resident,
  clinic: Clinic,
  slot: SlotId
): boolean {
  const lockedVal = resident.locks?.[slot];
  if (slot === DIDACTICS_SLOT && lockedVal !== clinic.id) return false;
  if (resident.blockedSlots.includes(slot)) return false;
  if ((clinic.capacity[slot] ?? 0) <= 0) return false;
  if (resident.excludedClinicIds.includes(clinic.id)) return false;
  if (clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)) return false;
  return true;
}

/**
 * Layer 1: Fast deterministic checks that detect mathematically guaranteed blockers
 * (respecting that clinics may be left unfilled, while every PGY-3 resident must
 * have a complete 10-slot schedule meeting quotas, admin bounds, locks, exclusions, and pairs).
 */
export function runStructuralDiagnostics(input: SolveInput): SolverDiagnostic[] {
  const { clinics, residents, settings, locations = [] } = input;
  const pgy3Residents = residents.filter((r) => r.pgyLevel === 3);
  if (pgy3Residents.length === 0) return [];

  const pgy3Clinics = clinics.filter((c) => c.targetClass === "pgy3");
  const allClinicMap = new Map<string, Clinic>(clinics.map((c) => [c.id, c]));
  const pgy3ClinicMap = new Map<string, Clinic>(pgy3Clinics.map((c) => [c.id, c]));
  const locationMap = new Map<string, Location>(locations.map((l) => [l.id, l]));

  const diagnostics: SolverDiagnostic[] = [];
  let seq = 0;
  const push = (d: Omit<SolverDiagnostic, "id">) => {
    diagnostics.push({ ...d, id: `diag-struct-${++seq}` });
  };

  // 1. No PGY-3 clinics at all
  if (pgy3Clinics.length === 0) {
    push({
      category: "capacity",
      severity: "blocker",
      title: "No PGY-3 clinics configured",
      detail: `There ${pgy3Residents.length === 1 ? "is 1 PGY-3 resident" : `are ${pgy3Residents.length} PGY-3 residents`} to schedule, but no PGY-3 clinics exist. Add PGY-3 clinics with half-day capacities before solving.`,
      actionTab: "clinics",
      actionLabel: "Open Clinics & Locations",
    });
    return diagnostics;
  }

  // 2. Global category quota range sanity (min > max)
  for (const cat of CATEGORIES) {
    const q = settings.quotas[cat];
    if (q.min > q.max) {
      push({
        category: "quota",
        severity: "blocker",
        title: `Invalid global ${CATEGORY_LABELS[cat]} quota (${q.min}–${q.max})`,
        detail: `Global ${CATEGORY_LABELS[cat]} minimum (${q.min}) is greater than its maximum (${q.max}).`,
        actionTab: "settings",
        actionLabel: "Edit Rules & Weights",
      });
    }
  }

  // Track global quota sum failures so we don't repeat identical messages for every resident
  const globalMinTooHighResidents: Resident[] = [];
  const globalMaxTooLowResidents: Resident[] = [];

  // 3. Invalid or contradictory manual locks + over-locked clinic slots
  const lockedByClinicSlot = new Map<string, Resident[]>();
  for (const resident of pgy3Residents) {
    for (const slot of ALL_SLOTS) {
      const lockedVal = resident.locks?.[slot];
      if (!lockedVal) continue;
      if (lockedVal === SPECIAL_ASSIGNMENTS.DIDACTICS || lockedVal === SPECIAL_ASSIGNMENTS.ADMIN) {
        continue;
      }

      const clinic = allClinicMap.get(lockedVal);
      if (!clinic) {
        push({
          category: "lock",
          severity: "blocker",
          title: `Invalid lock for ${resident.name} on ${formatSlot(slot)}`,
          detail: `${resident.name} is locked to a clinic that no longer exists. Unlock or reassign that cell on the grid.`,
          actionTab: "grid",
          actionLabel: "View Schedule Grid",
          residentId: resident.id,
          slot,
        });
        continue;
      }

      if (clinic.targetClass !== "pgy3") {
        push({
          category: "lock",
          severity: "blocker",
          title: `PGY-4 clinic locked for ${resident.name} on ${formatSlot(slot)}`,
          detail: `${resident.name} is locked to "${clinic.name}", which is configured as a PGY-4 clinic.`,
          actionTab: "grid",
          actionLabel: "View Schedule Grid",
          residentId: resident.id,
          clinicId: clinic.id,
          slot,
        });
        continue;
      }

      const cap = clinic.capacity[slot] ?? 0;
      if (cap <= 0) {
        push({
          category: "lock",
          severity: "blocker",
          title: `Lock conflicts with 0 clinic capacity (${resident.name}, ${formatSlot(slot)})`,
          detail: `${resident.name} is locked to "${clinic.name}" on ${formatSlot(slot)}, but "${clinic.name}" has 0 capacity in that half-day.`,
          actionTab: "clinics",
          actionLabel: "Edit Clinics",
          residentId: resident.id,
          clinicId: clinic.id,
          slot,
        });
      } else {
        const key = `${clinic.id}::${slot}`;
        const list = lockedByClinicSlot.get(key) ?? [];
        list.push(resident);
        lockedByClinicSlot.set(key, list);
      }

      if (resident.excludedClinicIds.includes(clinic.id)) {
        push({
          category: "lock",
          severity: "blocker",
          title: `Lock conflicts with excluded clinic (${resident.name})`,
          detail: `${resident.name} is locked to "${clinic.name}" on ${formatSlot(slot)}, which is also in their Excluded Clinics list.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: resident.id,
          clinicId: clinic.id,
          slot,
        });
      }

      if (clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)) {
        const locName = getLocationName(clinic.locationId, locationMap);
        push({
          category: "lock",
          severity: "blocker",
          title: `Lock conflicts with excluded location (${resident.name})`,
          detail: `${resident.name} is locked to "${clinic.name}" (${locName}) on ${formatSlot(slot)}, but ${locName} is in their Excluded Locations list.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: resident.id,
          clinicId: clinic.id,
          slot,
        });
      }

      if (resident.blockedSlots.includes(slot)) {
        push({
          category: "lock",
          severity: "blocker",
          title: `Lock conflicts with blocked slot (${resident.name}, ${formatSlot(slot)})`,
          detail: `${resident.name} is locked to "${clinic.name}" on ${formatSlot(slot)}, which is marked as a Blocked Slot.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: resident.id,
          clinicId: clinic.id,
          slot,
        });
      }
    }
  }

  for (const [key, lockedResidents] of lockedByClinicSlot.entries()) {
    const [clinicId, slot] = key.split("::") as [string, SlotId];
    const clinic = pgy3ClinicMap.get(clinicId);
    if (!clinic) continue;
    const cap = clinic.capacity[slot] ?? 0;
    if (lockedResidents.length > cap) {
      push({
        category: "lock",
        severity: "blocker",
        title: `Over-locked clinic: ${clinic.name} on ${formatSlot(slot)}`,
        detail: `${lockedResidents.length} residents (${lockedResidents.map((r) => r.name).join(", ")}) are locked to "${clinic.name}" on ${formatSlot(slot)}, exceeding its capacity of ${cap}.`,
        actionTab: "grid",
        actionLabel: "View Schedule Grid",
        clinicId: clinic.id,
        slot,
      });
    }
  }

  // 4. Same-day pair conflicts with locks
  for (const resident of pgy3Residents) {
    for (const pair of settings.sameDayPairs) {
      const amSlot = `${pair.day}_AM` as SlotId;
      const pmSlot = `${pair.day}_PM` as SlotId;
      const amClinic = pgy3ClinicMap.get(pair.amClinicId);
      const pmClinic = pgy3ClinicMap.get(pair.pmClinicId);
      const amName = amClinic?.name ?? pair.amClinicId;
      const pmName = pmClinic?.name ?? pair.pmClinicId;

      const amLocked = resident.locks?.[amSlot];
      const pmLocked = resident.locks?.[pmSlot];

      if (amLocked === pair.amClinicId) {
        if (pmLocked !== undefined && pmLocked !== pair.pmClinicId) {
          push({
            category: "same_day_pair",
            severity: "blocker",
            title: `Locked cells break same-day pair (${resident.name}, ${pair.day})`,
            detail: `${resident.name} is locked to "${amName}" on ${formatSlot(amSlot)}, which requires "${pmName}" on ${formatSlot(pmSlot)}, but ${formatSlot(pmSlot)} is locked to another assignment.`,
            actionTab: "grid",
            actionLabel: "View Schedule Grid",
            residentId: resident.id,
            slot: pmSlot,
          });
        } else if (!pmClinic || !isResidentEligibleForClinicInSlot(resident, pmClinic, pmSlot)) {
          push({
            category: "same_day_pair",
            severity: "blocker",
            title: `Same-day pair partner unavailable (${resident.name}, ${pair.day})`,
            detail: `${resident.name} is locked to "${amName}" on ${formatSlot(amSlot)}, requiring "${pmName}" on ${formatSlot(pmSlot)}, which is unavailable for them (0 capacity, excluded, or blocked).`,
            actionTab: "settings",
            actionLabel: "Edit Rules & Weights",
            residentId: resident.id,
            slot: pmSlot,
          });
        }
      } else if (pmLocked === pair.pmClinicId) {
        if (amLocked !== undefined && amLocked !== pair.amClinicId) {
          push({
            category: "same_day_pair",
            severity: "blocker",
            title: `Locked cells break same-day pair (${resident.name}, ${pair.day})`,
            detail: `${resident.name} is locked to "${pmName}" on ${formatSlot(pmSlot)}, which requires "${amName}" on ${formatSlot(amSlot)}, but ${formatSlot(amSlot)} is locked to another assignment.`,
            actionTab: "grid",
            actionLabel: "View Schedule Grid",
            residentId: resident.id,
            slot: amSlot,
          });
        } else if (!amClinic || !isResidentEligibleForClinicInSlot(resident, amClinic, amSlot)) {
          push({
            category: "same_day_pair",
            severity: "blocker",
            title: `Same-day pair partner unavailable (${resident.name}, ${pair.day})`,
            detail: `${resident.name} is locked to "${pmName}" on ${formatSlot(pmSlot)}, requiring "${amName}" on ${formatSlot(amSlot)}, which is unavailable for them (0 capacity, excluded, or blocked).`,
            actionTab: "settings",
            actionLabel: "Edit Rules & Weights",
            residentId: resident.id,
            slot: amSlot,
          });
        }
      }
    }
  }

  // Helper: eligible clinics for resident in slot (excluding clinics eliminated by impossible same-day pairs)
  const eligibleClinicsByResSlot = new Map<string, Clinic[]>();
  for (const resident of pgy3Residents) {
    // Identify clinics disabled by one-sided same-day pairs for this resident
    const disabledByPair = new Set<string>(); // `${clinicId}::${slot}`
    for (const pair of settings.sameDayPairs) {
      const amSlot = `${pair.day}_AM` as SlotId;
      const pmSlot = `${pair.day}_PM` as SlotId;
      const amClinic = pgy3ClinicMap.get(pair.amClinicId);
      const pmClinic = pgy3ClinicMap.get(pair.pmClinicId);
      const amOk = Boolean(amClinic && isResidentEligibleForClinicInSlot(resident, amClinic, amSlot));
      const pmOk = Boolean(pmClinic && isResidentEligibleForClinicInSlot(resident, pmClinic, pmSlot));
      if (amOk && !pmOk) disabledByPair.add(`${pair.amClinicId}::${amSlot}`);
      if (!amOk && pmOk) disabledByPair.add(`${pair.pmClinicId}::${pmSlot}`);
    }

    for (const slot of ALL_SLOTS) {
      const list = pgy3Clinics.filter(
        (c) =>
          isResidentEligibleForClinicInSlot(resident, c, slot) &&
          !disabledByPair.has(`${c.id}::${slot}`)
      );
      eligibleClinicsByResSlot.set(`${resident.id}::${slot}`, list);
    }
  }

  // 5. Global category weekly capacity vs total required min
  const globalCategoryShortages = new Set<Category>();
  for (const cat of CATEGORIES) {
    let totalMinRequired = 0;
    for (const r of pgy3Residents) {
      const range = r.quotaOverride?.[cat] ?? settings.quotas[cat];
      totalMinRequired += range.min;
    }
    if (totalMinRequired <= 0) continue;

    let rawWeeklySeats = 0;
    let eligibleWeeklySeats = 0;
    for (const c of pgy3Clinics) {
      if (c.category !== cat) continue;
      for (const slot of ALL_SLOTS) {
        const cap = c.capacity[slot] ?? 0;
        if (cap <= 0) continue;

        let eligResCount = 0;
        for (const r of pgy3Residents) {
          const lockedVal = r.locks?.[slot];
          if (lockedVal !== undefined && lockedVal !== c.id) continue;
          const eligList = eligibleClinicsByResSlot.get(`${r.id}::${slot}`) ?? [];
          if (eligList.some((ec) => ec.id === c.id)) eligResCount++;
        }

        if (slot !== DIDACTICS_SLOT) {
          rawWeeklySeats += Math.min(cap, pgy3Residents.length);
        } else {
          rawWeeklySeats += Math.min(cap, eligResCount);
        }
        eligibleWeeklySeats += Math.min(cap, eligResCount);
      }
    }

    if (eligibleWeeklySeats < totalMinRequired) {
      globalCategoryShortages.add(cat);
      const label = CATEGORY_LABELS[cat];
      const detail =
        rawWeeklySeats < totalMinRequired
          ? `PGY-3 ${label} minimum quotas require ${totalMinRequired} half-day(s) across ${pgy3Residents.length} resident(s), but ${label} clinics only provide ${rawWeeklySeats} usable seat(s) per week. Add ${label} clinic capacity or lower the ${label} minimum quota.`
          : `${label} clinics have ${rawWeeklySeats} raw seat(s)/week, but after resident exclusions, blocked slots, and locks only ${eligibleWeeklySeats} eligible seat(s) are available vs. ${totalMinRequired} required.`;
      push({
        category: "capacity",
        severity: "blocker",
        title: `Not enough ${label} clinic seats (${eligibleWeeklySeats} available vs. ${totalMinRequired} required)`,
        detail,
        actionTab: rawWeeklySeats < totalMinRequired ? "clinics" : "residents",
        actionLabel: rawWeeklySeats < totalMinRequired ? "Edit Clinics" : "Review Residents",
      });
    }
  }

  // 6. Global per-slot seat shortage vs cohort ADMIN budget
  const totalAdminBudget = pgy3Residents.reduce((acc, r) => acc + getResidentAdminTarget(r), 0);
  const slotDeficits: Array<{ slot: SlotId; usableSeats: number; residentsNeeding: number; deficit: number }> = [];
  for (const slot of ALL_SLOTS) {
    if (slot === DIDACTICS_SLOT) continue;
    const residentsNeeding = pgy3Residents.filter(
      (r) => r.locks?.[slot] !== SPECIAL_ASSIGNMENTS.DIDACTICS
    );
    if (residentsNeeding.length === 0) continue;

    // Count residents who have at least 1 eligible clinic in this slot (and aren't locked to ADMIN)
    let residentsWithClinicalOption = 0;
    for (const r of residentsNeeding) {
      if (r.locks?.[slot] === SPECIAL_ASSIGNMENTS.ADMIN) continue;
      const elig = eligibleClinicsByResSlot.get(`${r.id}::${slot}`) ?? [];
      if (elig.length > 0) residentsWithClinicalOption++;
    }

    // Sum per-clinic usable seats in this slot
    let sumClinicSeats = 0;
    for (const c of pgy3Clinics) {
      const cap = c.capacity[slot] ?? 0;
      if (cap <= 0) continue;
      let eligCount = 0;
      for (const r of residentsNeeding) {
        const lockedVal = r.locks?.[slot];
        if (lockedVal !== undefined && lockedVal !== c.id) continue;
        const elig = eligibleClinicsByResSlot.get(`${r.id}::${slot}`) ?? [];
        if (elig.some((ec) => ec.id === c.id)) eligCount++;
      }
      sumClinicSeats += Math.min(cap, eligCount);
    }

    const usableSeats = Math.min(residentsWithClinicalOption, sumClinicSeats);
    const deficit = Math.max(0, residentsNeeding.length - usableSeats);
    if (deficit > 0) {
      slotDeficits.push({
        slot,
        usableSeats,
        residentsNeeding: residentsNeeding.length,
        deficit,
      });
    }
  }

  const totalForcedAdmin = slotDeficits.reduce((acc, d) => acc + d.deficit, 0);
  if (totalForcedAdmin > totalAdminBudget) {
    const slotList = slotDeficits
      .slice(0, 5)
      .map((d) => `${formatSlot(d.slot)} (${d.usableSeats} seat${d.usableSeats === 1 ? "" : "s"} / ${d.residentsNeeding} residents)`)
      .join(", ");
    const suffix = slotDeficits.length > 5 ? `, +${slotDeficits.length - 5} more` : "";
    push({
      category: "capacity",
      severity: "blocker",
      title: `Half-day clinic seat shortage across ${slotDeficits.length} slot(s)`,
      detail: `${slotList}${suffix} together force at least ${totalForcedAdmin} ADMIN half-day(s) across the week, exceeding the PGY-3 cohort's total of ${totalAdminBudget} ADMIN half-day(s). Add clinic capacity in those half-days or designate eligible resident(s) for 2 ADMIN half-days.`,
      actionTab: "clinics",
      actionLabel: "Open Clinics & Locations",
    });
  }

  // 7. Per-resident quota math, blocked slots, forced ADMIN slots, and category reachability
  for (const resident of pgy3Residents) {
    const targetAdmin = getResidentAdminTarget(resident);
    const didacticsCount = ALL_SLOTS.filter(
      (s) =>
        (s === DIDACTICS_SLOT && resident.locks?.[s] === undefined) ||
        resident.locks?.[s] === SPECIAL_ASSIGNMENTS.DIDACTICS
    ).length;

    const requiredClinical = Math.max(0, ALL_SLOTS.length - didacticsCount - targetAdmin);

    let sumMin = 0;
    let sumMax = 0;
    const hasQuotaOverride = Boolean(
      resident.quotaOverride && Object.keys(resident.quotaOverride).length > 0
    );

    for (const cat of CATEGORIES) {
      const override = resident.quotaOverride?.[cat];
      const range = override ?? settings.quotas[cat];
      if (override && range.min > range.max) {
        push({
          category: "quota",
          severity: "blocker",
          title: `Invalid ${CATEGORY_LABELS[cat]} quota override for ${resident.name}`,
          detail: `${resident.name}'s ${CATEGORY_LABELS[cat]} override has min (${range.min}) > max (${range.max}).`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: resident.id,
        });
      }
      sumMin += range.min;
      sumMax += range.max;
    }

    if (sumMin > requiredClinical) {
      if (!hasQuotaOverride && didacticsCount === 1 && targetAdmin === 1) {
        globalMinTooHighResidents.push(resident);
      } else {
        push({
          category: "quota",
          severity: "blocker",
          title: `Category minimums exceed clinical slots for ${resident.name}`,
          detail: `${resident.name}'s category minimums sum to ${sumMin}, which exceeds their ${requiredClinical} clinical half-days (${targetAdmin} ADMIN + ${didacticsCount} Didactics).`,
          actionTab: hasQuotaOverride ? "residents" : "settings",
          actionLabel: hasQuotaOverride ? "Edit Resident" : "Edit Rules & Weights",
          residentId: resident.id,
        });
      }
    }

    if (sumMax < requiredClinical) {
      if (!hasQuotaOverride && didacticsCount === 1 && targetAdmin === 1) {
        globalMaxTooLowResidents.push(resident);
      } else {
        push({
          category: "quota",
          severity: "blocker",
          title: `Category maximums are below clinical slots for ${resident.name}`,
          detail: `${resident.name}'s category maximums sum to ${sumMax}, which is less than their ${requiredClinical} required clinical half-days.`,
          actionTab: hasQuotaOverride ? "residents" : "settings",
          actionLabel: hasQuotaOverride ? "Edit Resident" : "Edit Rules & Weights",
          residentId: resident.id,
        });
      }
    }

    // Blocked slots vs targetAdmin
    const nonDidacticsBlocked = resident.blockedSlots.filter(
      (s) =>
        !(
          (s === DIDACTICS_SLOT && resident.locks?.[s] === undefined) ||
          resident.locks?.[s] === SPECIAL_ASSIGNMENTS.DIDACTICS
        )
    );

    if (nonDidacticsBlocked.length > targetAdmin) {
      push({
        category: "blocked_slot",
        severity: "blocker",
        title: `${resident.name} has ${nonDidacticsBlocked.length} blocked slots (${targetAdmin} ADMIN allowed)`,
        detail: `Blocked slots (${nonDidacticsBlocked.map(formatSlot).join(", ")}) require ADMIN, but ${resident.name} is set to ${targetAdmin} ADMIN half-day(s). Remove blocked slot(s)${targetAdmin < 2 ? " or designate this resident for 2 ADMIN half-days" : ""}.`,
        actionTab: "residents",
        actionLabel: "Edit Resident",
        residentId: resident.id,
      });
    }

    // Slots where resident has 0 eligible clinics (after capacities, exclusions, blocked slots, pairs)
    const forcedAdminSlots = ALL_SLOTS.filter((slot) => {
      const lockedVal = resident.locks?.[slot];
      if (slot === DIDACTICS_SLOT && lockedVal === undefined) return false;
      if (lockedVal === SPECIAL_ASSIGNMENTS.DIDACTICS) return false;
      if (lockedVal && lockedVal !== SPECIAL_ASSIGNMENTS.ADMIN) return false;
      if (lockedVal === SPECIAL_ASSIGNMENTS.ADMIN) return true;
      const elig = eligibleClinicsByResSlot.get(`${resident.id}::${slot}`) ?? [];
      return elig.length === 0;
    });

    if (
      forcedAdminSlots.length > targetAdmin &&
      forcedAdminSlots.length > nonDidacticsBlocked.length &&
      totalForcedAdmin <= totalAdminBudget
    ) {
      push({
        category: "exclusion",
        severity: "blocker",
        title: `${resident.name} has no eligible clinics in ${forcedAdminSlots.length} half-days`,
        detail: `After clinic capacities, exclusions, and blocked slots, ${resident.name} has no clinical options in ${forcedAdminSlots.map(formatSlot).join(", ")} — requiring ${forcedAdminSlots.length} ADMIN half-days (configured: ${targetAdmin}).`,
        actionTab: "residents",
        actionLabel: "Edit Resident",
        residentId: resident.id,
      });
    }

    // Per-resident category lock overflow & reachability
    for (const cat of CATEGORIES) {
      const range = resident.quotaOverride?.[cat] ?? settings.quotas[cat];
      let lockedInCat = 0;
      let reachableInCat = 0;

      for (const slot of ALL_SLOTS) {
        const lockedVal = resident.locks?.[slot];
        if (lockedVal !== undefined) {
          const lockedClinic = pgy3ClinicMap.get(lockedVal);
          if (lockedClinic?.category === cat) {
            lockedInCat++;
            reachableInCat++;
          }
          continue;
        }
        if (slot === DIDACTICS_SLOT) continue;
        const elig = eligibleClinicsByResSlot.get(`${resident.id}::${slot}`) ?? [];
        if (elig.some((c) => c.category === cat)) {
          reachableInCat++;
        }
      }

      if (lockedInCat > range.max) {
        push({
          category: "lock",
          severity: "blocker",
          title: `Locked ${CATEGORY_LABELS[cat]} slots exceed max for ${resident.name}`,
          detail: `${resident.name} has ${lockedInCat} locked ${CATEGORY_LABELS[cat]} half-day(s), exceeding their max quota of ${range.max}.`,
          actionTab: "grid",
          actionLabel: "View Schedule Grid",
          residentId: resident.id,
        });
      }

      if (reachableInCat < range.min && !globalCategoryShortages.has(cat)) {
        push({
          category: "exclusion",
          severity: "blocker",
          title: `${resident.name} cannot reach ${CATEGORY_LABELS[cat]} minimum (${reachableInCat} < ${range.min})`,
          detail: `${resident.name} requires at least ${range.min} ${CATEGORY_LABELS[cat]} half-day(s), but only ${reachableInCat} slot(s) have an eligible ${CATEGORY_LABELS[cat]} clinic for them after exclusions, blocked slots, and locks.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: resident.id,
        });
      }
    }
  }

  if (globalMinTooHighResidents.length > 0) {
    const sumMin = CATEGORIES.reduce((acc, c) => acc + settings.quotas[c].min, 0);
    push({
      category: "quota",
      severity: "blocker",
      title: `Global category minimums sum to ${sumMin} (max 8 clinical slots)`,
      detail: `The global PGY-3 category minimums sum to ${sumMin}, which exceeds the 8 clinical half-days available for standard residents (10 slots minus 1 Didactics and 1 Admin). Lower category minimums in Rules & Weights.`,
      actionTab: "settings",
      actionLabel: "Edit Rules & Weights",
    });
  }

  if (globalMaxTooLowResidents.length > 0) {
    const sumMax = CATEGORIES.reduce((acc, c) => acc + settings.quotas[c].max, 0);
    push({
      category: "quota",
      severity: "blocker",
      title: `Global category maximums sum to ${sumMax} (need 8 clinical slots)`,
      detail: `The global PGY-3 category maximums sum to ${sumMax}, which is too low to fill 8 clinical half-days for standard residents. Raise category maximums in Rules & Weights.`,
      actionTab: "settings",
      actionLabel: "Edit Rules & Weights",
    });
  }

  return diagnostics;
}

interface ElasticSlackMeta {
  kind:
    | "capacity"
    | "cat_min"
    | "cat_max"
    | "admin_over"
    | "admin_under"
    | "lock"
    | "pair"
    | "unfilled"
    | "blocked_clinic"
    | "excluded_clinic"
    | "excluded_location";
  resident?: Resident;
  clinic?: Clinic;
  slot?: SlotId;
  category?: Category;
  currentLimit?: number;
  lockLabel?: string;
  pairLabel?: string;
  locationName?: string;
}

/**
 * Layer 2: Elastic (relaxed) MILP fallback.
 * Relaxes hard constraints with high-penalty slack variables so HiGHS always finds
 * a minimum-violation solution, pinpointing the exact minimal changes needed to make
 * a schedule feasible (including subtle multi-resident combinatorial conflicts).
 */
export function runElasticDiagnosis(
  highs: HighsInstance,
  input: SolveInput
): SolverDiagnostic[] {
  const { clinics, residents, settings, locations = [] } = input;
  const pgy3Residents = residents.filter((r) => r.pgyLevel === 3);
  const pgy3Clinics = clinics.filter((c) => c.targetClass === "pgy3");
  if (pgy3Residents.length === 0 || pgy3Clinics.length === 0) return [];

  const clinicById = new Map<string, Clinic>(pgy3Clinics.map((c) => [c.id, c]));
  const allClinicById = new Map<string, Clinic>(clinics.map((c) => [c.id, c]));
  const locationMap = new Map<string, Location>(locations.map((l) => [l.id, l]));

  const objectiveTerms: Array<{ coeff: number; varName: string }> = [];
  const constraints: string[] = [];
  const binaryVars: string[] = [];
  const bounds: string[] = [" 0 <= z_dummy <= 0"];
  const slackMeta = new Map<string, ElasticSlackMeta>();

  let cSeq = 0;
  const addConstraint = (
    lhs: Array<{ coeff: number; varName: string }>,
    sense: "<=" | ">=" | "=",
    rhs: number
  ) => {
    if (lhs.length === 0) {
      constraints.push(` c${++cSeq}: 0 z_dummy ${sense} ${rhs}`);
      return;
    }
    constraints.push(` c${++cSeq}: ${formatLinearExpr(lhs)} ${sense} ${rhs}`);
  };

  // Violation weights (smaller = preferred relaxation when multiple exist)
  const W_CAP = 1000;
  const W_QUOTA = 1100;
  const W_ADMIN = 1400;
  const W_PAIR = 1800;
  const W_EXCL = 2000;
  const W_BLOCKED = 2200;
  const W_LOCK = 2500;
  const W_UNFILLED = 5000;

  const xVars: Array<Record<SlotId, Map<string, string>>> = [];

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

      if (slot === DIDACTICS_SLOT || lockedVal === SPECIAL_ASSIGNMENTS.DIDACTICS) {
        const vName = `x_${rIdx}_${sIdx}_DID`;
        map.set(SPECIAL_ASSIGNMENTS.DIDACTICS, vName);
        binaryVars.push(vName);
      }

      if (slot !== DIDACTICS_SLOT || lockedVal === SPECIAL_ASSIGNMENTS.ADMIN) {
        const vName = `x_${rIdx}_${sIdx}_ADM`;
        map.set(SPECIAL_ASSIGNMENTS.ADMIN, vName);
        binaryVars.push(vName);
      }

      // Include all running clinics in non-Wed_AM slots (or locked clinic on Wed_AM);
      // if blocked or excluded, penalize selecting it so the solver reports it as a relaxation
      if (
        slot !== DIDACTICS_SLOT ||
        (lockedVal &&
          lockedVal !== SPECIAL_ASSIGNMENTS.DIDACTICS &&
          lockedVal !== SPECIAL_ASSIGNMENTS.ADMIN)
      ) {
        for (let cIdx = 0; cIdx < pgy3Clinics.length; cIdx++) {
          const clinic = pgy3Clinics[cIdx];
          const cap = clinic.capacity[slot] ?? 0;
          if (cap <= 0) continue;

          const vName = `x_${rIdx}_${sIdx}_c${cIdx}`;
          map.set(clinic.id, vName);
          binaryVars.push(vName);

          const isExclClinic = resident.excludedClinicIds.includes(clinic.id);
          const isExclLoc = Boolean(
            clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)
          );

          if (isBlocked) {
            objectiveTerms.push({ coeff: W_BLOCKED, varName: vName });
            slackMeta.set(vName, { kind: "blocked_clinic", resident, clinic, slot });
          } else if (isExclClinic) {
            objectiveTerms.push({ coeff: W_EXCL, varName: vName });
            slackMeta.set(vName, { kind: "excluded_clinic", resident, clinic, slot });
          } else if (isExclLoc) {
            objectiveTerms.push({ coeff: W_EXCL, varName: vName });
            slackMeta.set(vName, {
              kind: "excluded_location",
              resident,
              clinic,
              slot,
              locationName: getLocationName(clinic.locationId, locationMap),
            });
          }
        }
      }

      // Always include an unfilled-slot binary slack so the elastic LP is guaranteed feasible
      const unfilledVar = `su_${rIdx}_${sIdx}`;
      binaryVars.push(unfilledVar);
      objectiveTerms.push({ coeff: W_UNFILLED, varName: unfilledVar });
      slackMeta.set(unfilledVar, { kind: "unfilled", resident, slot });

      const allSlotVars = Array.from(map.values()).map((varName) => ({ coeff: 1, varName }));
      addConstraint([...allSlotVars, { coeff: 1, varName: unfilledVar }], "=", 1);

      // Keep Wed_AM Didactics fixed when not explicitly locked elsewhere
      if (slot === DIDACTICS_SLOT && !lockedVal) {
        const didVar = map.get(SPECIAL_ASSIGNMENTS.DIDACTICS);
        if (didVar) {
          addConstraint([{ coeff: 1, varName: didVar }], "=", 1);
        }
      }

      // Relaxable manual lock
      if (lockedVal !== undefined) {
        const lockedVar = map.get(lockedVal);
        const lockLabel =
          lockedVal === SPECIAL_ASSIGNMENTS.ADMIN || lockedVal === SPECIAL_ASSIGNMENTS.DIDACTICS
            ? lockedVal
            : allClinicById.get(lockedVal)?.name ?? lockedVal;
        if (lockedVar) {
          const sLock = `sl_${rIdx}_${sIdx}`;
          bounds.push(` 0 <= ${sLock} <= 1`);
          addConstraint(
            [
              { coeff: 1, varName: lockedVar },
              { coeff: 1, varName: sLock },
            ],
            "=",
            1
          );
          objectiveTerms.push({ coeff: W_LOCK, varName: sLock });
          slackMeta.set(sLock, { kind: "lock", resident, slot, lockLabel });
        }
      }
    }

    // Relaxable exact ADMIN count
    const targetAdmin = getResidentAdminTarget(resident);
    const adminVars: Array<{ coeff: number; varName: string }> = [];
    for (const slot of ALL_SLOTS) {
      const v = slotMap[slot].get(SPECIAL_ASSIGNMENTS.ADMIN);
      if (v) adminVars.push({ coeff: 1, varName: v });
    }

    const sAdmUnder = `sau_${rIdx}`;
    bounds.push(` 0 <= ${sAdmUnder}`);
    addConstraint([...adminVars, { coeff: 1, varName: sAdmUnder }], ">=", targetAdmin);
    objectiveTerms.push({ coeff: W_ADMIN, varName: sAdmUnder });
    slackMeta.set(sAdmUnder, {
      kind: "admin_under",
      resident,
      currentLimit: targetAdmin,
    });

    const sAdmOver = `sao_${rIdx}`;
    bounds.push(` 0 <= ${sAdmOver}`);
    addConstraint([...adminVars, { coeff: -1, varName: sAdmOver }], "<=", targetAdmin);
    objectiveTerms.push({ coeff: W_ADMIN, varName: sAdmOver });
    slackMeta.set(sAdmOver, {
      kind: "admin_over",
      resident,
      currentLimit: targetAdmin,
    });

    // Relaxable category quotas
    for (let catIdx = 0; catIdx < CATEGORIES.length; catIdx++) {
      const cat = CATEGORIES[catIdx];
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
        const sMin = `sqmin_${rIdx}_${catIdx}`;
        bounds.push(` 0 <= ${sMin}`);
        addConstraint([...catVars, { coeff: 1, varName: sMin }], ">=", range.min);
        objectiveTerms.push({ coeff: W_QUOTA, varName: sMin });
        slackMeta.set(sMin, {
          kind: "cat_min",
          resident,
          category: cat,
          currentLimit: range.min,
        });
      }

      const sMax = `sqmax_${rIdx}_${catIdx}`;
      bounds.push(` 0 <= ${sMax}`);
      addConstraint([...catVars, { coeff: -1, varName: sMax }], "<=", range.max);
      objectiveTerms.push({ coeff: W_QUOTA, varName: sMax });
      slackMeta.set(sMax, {
        kind: "cat_max",
        resident,
        category: cat,
        currentLimit: range.max,
      });
    }

    // Relaxable same-day pairs
    for (let pIdx = 0; pIdx < settings.sameDayPairs.length; pIdx++) {
      const pair = settings.sameDayPairs[pIdx];
      const amSlot = `${pair.day}_AM` as SlotId;
      const pmSlot = `${pair.day}_PM` as SlotId;
      const amVar = slotMap[amSlot].get(pair.amClinicId);
      const pmVar = slotMap[pmSlot].get(pair.pmClinicId);
      const amName = clinicById.get(pair.amClinicId)?.name ?? pair.amClinicId;
      const pmName = clinicById.get(pair.pmClinicId)?.name ?? pair.pmClinicId;
      const pairLabel = `${pair.day} (${amName} AM ↔ ${pmName} PM)`;

      if (amVar && pmVar) {
        const sPos = `spp_${rIdx}_${pIdx}`;
        const sNeg = `spn_${rIdx}_${pIdx}`;
        bounds.push(` 0 <= ${sPos} <= 1`, ` 0 <= ${sNeg} <= 1`);
        addConstraint(
          [
            { coeff: 1, varName: amVar },
            { coeff: -1, varName: pmVar },
            { coeff: 1, varName: sPos },
            { coeff: -1, varName: sNeg },
          ],
          "=",
          0
        );
        objectiveTerms.push({ coeff: W_PAIR, varName: sPos }, { coeff: W_PAIR, varName: sNeg });
        slackMeta.set(sPos, { kind: "pair", resident, pairLabel });
        slackMeta.set(sNeg, { kind: "pair", resident, pairLabel });
      } else if (amVar && !pmVar) {
        const sOne = `spo_${rIdx}_${pIdx}`;
        bounds.push(` 0 <= ${sOne} <= 1`);
        addConstraint(
          [
            { coeff: 1, varName: amVar },
            { coeff: -1, varName: sOne },
          ],
          "<=",
          0
        );
        objectiveTerms.push({ coeff: W_PAIR, varName: sOne });
        slackMeta.set(sOne, { kind: "pair", resident, pairLabel });
      } else if (!amVar && pmVar) {
        const sOne = `spo_${rIdx}_${pIdx}`;
        bounds.push(` 0 <= ${sOne} <= 1`);
        addConstraint(
          [
            { coeff: 1, varName: pmVar },
            { coeff: -1, varName: sOne },
          ],
          "<=",
          0
        );
        objectiveTerms.push({ coeff: W_PAIR, varName: sOne });
        slackMeta.set(sOne, { kind: "pair", resident, pairLabel });
      }
    }
  }

  // Relaxable global clinic capacity constraints
  for (let cIdx = 0; cIdx < pgy3Clinics.length; cIdx++) {
    const clinic = pgy3Clinics[cIdx];
    for (let sIdx = 0; sIdx < ALL_SLOTS.length; sIdx++) {
      const slot = ALL_SLOTS[sIdx];
      const cap = clinic.capacity[slot] ?? 0;
      if (cap <= 0) continue;
      const vars: Array<{ coeff: number; varName: string }> = [];
      for (let rIdx = 0; rIdx < pgy3Residents.length; rIdx++) {
        const v = xVars[rIdx][slot].get(clinic.id);
        if (v) vars.push({ coeff: 1, varName: v });
      }
      if (vars.length > cap) {
        const sCap = `scap_${cIdx}_${sIdx}`;
        bounds.push(` 0 <= ${sCap}`);
        addConstraint([...vars, { coeff: -1, varName: sCap }], "<=", cap);
        objectiveTerms.push({ coeff: W_CAP, varName: sCap });
        slackMeta.set(sCap, {
          kind: "capacity",
          clinic,
          slot,
          currentLimit: cap,
        });
      }
    }
  }

  const objLine =
    objectiveTerms.length > 0
      ? ` obj: ${formatLinearExpr(objectiveTerms)}`
      : " obj: 0 z_dummy";

  const lines: string[] = [
    "Minimize",
    objLine,
    "Subject To",
    ...constraints,
    "Bounds",
    ...bounds,
  ];
  if (binaryVars.length > 0) {
    lines.push("Binary");
    for (let i = 0; i < binaryVars.length; i += 10) {
      lines.push(" " + binaryVars.slice(i, i + 10).join(" "));
    }
  }
  lines.push("End");

  const lp = lines.join("\n") + "\n";

  let solution;
  try {
    solution = highs.solve(lp);
  } catch {
    return [];
  }

  if (solution.Status !== "Optimal") return [];

  const suggestions: SolverDiagnostic[] = [];
  let seq = 0;
  const push = (d: Omit<SolverDiagnostic, "id">) => {
    if (suggestions.length >= 10) return;
    suggestions.push({ ...d, id: `diag-elastic-${++seq}` });
  };

  for (const [varName, meta] of slackMeta.entries()) {
    const col = solution.Columns[varName];
    if (!col || col.Primal <= 0.5) continue;
    const amount = Math.round(col.Primal);
    if (amount <= 0) continue;

    switch (meta.kind) {
      case "capacity": {
        const cap = meta.currentLimit ?? 0;
        push({
          category: "capacity",
          severity: "suggestion",
          title: `Add +${amount} seat to ${meta.clinic!.name} on ${formatSlot(meta.slot!)}`,
          detail: `Increasing "${meta.clinic!.name}" capacity on ${formatSlot(meta.slot!)} from ${cap} to ${cap + amount} resolves a seat bottleneck.`,
          actionTab: "clinics",
          actionLabel: "Edit Clinics",
          clinicId: meta.clinic!.id,
          slot: meta.slot,
        });
        break;
      }
      case "cat_min": {
        const catLabel = CATEGORY_LABELS[meta.category!];
        const cur = meta.currentLimit ?? 0;
        const hasOverride = Boolean(meta.resident!.quotaOverride?.[meta.category!]);
        push({
          category: "quota",
          severity: "suggestion",
          title: `Lower ${meta.resident!.name}'s ${catLabel} minimum from ${cur} to ${Math.max(0, cur - amount)}`,
          detail: `Relaxing the ${catLabel} minimum quota for ${meta.resident!.name} by ${amount} allows a valid schedule.`,
          actionTab: hasOverride ? "residents" : "settings",
          actionLabel: hasOverride ? "Edit Resident" : "Edit Rules & Weights",
          residentId: meta.resident!.id,
        });
        break;
      }
      case "cat_max": {
        const catLabel = CATEGORY_LABELS[meta.category!];
        const cur = meta.currentLimit ?? 0;
        const hasOverride = Boolean(meta.resident!.quotaOverride?.[meta.category!]);
        push({
          category: "quota",
          severity: "suggestion",
          title: `Raise ${meta.resident!.name}'s ${catLabel} maximum from ${cur} to ${cur + amount}`,
          detail: `Raising the ${catLabel} maximum quota for ${meta.resident!.name} by ${amount} allows a valid schedule.`,
          actionTab: hasOverride ? "residents" : "settings",
          actionLabel: hasOverride ? "Edit Resident" : "Edit Rules & Weights",
          residentId: meta.resident!.id,
        });
        break;
      }
      case "admin_over": {
        const cur = meta.currentLimit ?? 1;
        if (cur === 1 && amount === 1) {
          push({
            category: "conflict",
            severity: "suggestion",
            title: `Designate ${meta.resident!.name} for 2 ADMIN half-days`,
            detail: `Changing ${meta.resident!.name} from 1 to 2 ADMIN half-days (7 clinical slots) resolves a scheduling bottleneck.`,
            actionTab: "residents",
            actionLabel: "Edit Resident",
            residentId: meta.resident!.id,
          });
        } else {
          push({
            category: "conflict",
            severity: "suggestion",
            title: `Allow +${amount} extra ADMIN half-day(s) for ${meta.resident!.name}`,
            detail: `${meta.resident!.name} needs ${cur + amount} ADMIN half-days (currently set to ${cur}) unless more clinic capacity is added.`,
            actionTab: "residents",
            actionLabel: "Edit Resident",
            residentId: meta.resident!.id,
          });
        }
        break;
      }
      case "admin_under": {
        const cur = meta.currentLimit ?? 1;
        const lockedAdmins = Object.values(meta.resident!.locks ?? {}).filter(
          (v) => v === SPECIAL_ASSIGNMENTS.ADMIN
        ).length;
        if (cur === 2 && amount === 1 && lockedAdmins < 2) {
          push({
            category: "conflict",
            severity: "suggestion",
            title: `Change ${meta.resident!.name} to 1 ADMIN half-day (Standard)`,
            detail: `Changing ${meta.resident!.name} from 2 ADMIN half-days (7 clinical) to 1 ADMIN half-day (8 clinical) allows them to satisfy their clinical quotas.`,
            actionTab: "residents",
            actionLabel: "Edit Resident",
            residentId: meta.resident!.id,
          });
        } else {
          push({
            category: "lock",
            severity: "suggestion",
            title: `Reduce required ADMIN count for ${meta.resident!.name} by ${amount}`,
            detail: `${meta.resident!.name} requires ${cur} ADMIN half-day(s), leaving too few clinical slots to satisfy their quotas.`,
            actionTab: "grid",
            actionLabel: "View Schedule Grid",
            residentId: meta.resident!.id,
          });
        }
        break;
      }
      case "lock": {
        push({
          category: "lock",
          severity: "suggestion",
          title: `Unlock ${meta.resident!.name}'s ${formatSlot(meta.slot!)} cell`,
          detail: `Releasing the lock on "${meta.lockLabel}" at ${formatSlot(meta.slot!)} for ${meta.resident!.name} frees up a conflict.`,
          actionTab: "grid",
          actionLabel: "View Schedule Grid",
          residentId: meta.resident!.id,
          slot: meta.slot,
        });
        break;
      }
      case "pair": {
        push({
          category: "same_day_pair",
          severity: "suggestion",
          title: `Relax same-day pair on ${meta.pairLabel}`,
          detail: `The same-day pair ${meta.pairLabel} conflicts with ${meta.resident!.name}'s other constraints.`,
          actionTab: "settings",
          actionLabel: "Edit Rules & Weights",
          residentId: meta.resident!.id,
        });
        break;
      }
      case "blocked_clinic": {
        push({
          category: "blocked_slot",
          severity: "suggestion",
          title: `Unblock ${formatSlot(meta.slot!)} for ${meta.resident!.name}`,
          detail: `Allowing clinical assignment ("${meta.clinic!.name}") on ${formatSlot(meta.slot!)} for ${meta.resident!.name} resolves a conflict.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: meta.resident!.id,
          slot: meta.slot,
        });
        break;
      }
      case "excluded_clinic": {
        push({
          category: "exclusion",
          severity: "suggestion",
          title: `Allow "${meta.clinic!.name}" for ${meta.resident!.name}`,
          detail: `Removing "${meta.clinic!.name}" from ${meta.resident!.name}'s Excluded Clinics resolves a conflict on ${formatSlot(meta.slot!)}.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: meta.resident!.id,
          clinicId: meta.clinic!.id,
        });
        break;
      }
      case "excluded_location": {
        push({
          category: "exclusion",
          severity: "suggestion",
          title: `Allow ${meta.locationName} for ${meta.resident!.name}`,
          detail: `Removing "${meta.locationName}" from ${meta.resident!.name}'s Excluded Locations (for "${meta.clinic!.name}" on ${formatSlot(meta.slot!)}) resolves a conflict.`,
          actionTab: "residents",
          actionLabel: "Edit Resident",
          residentId: meta.resident!.id,
          clinicId: meta.clinic!.id,
        });
        break;
      }
      case "unfilled": {
        push({
          category: "capacity",
          severity: "suggestion",
          title: `Add PGY-3 clinic capacity on ${formatSlot(meta.slot!)}`,
          detail: `${meta.resident!.name} had no usable assignment for ${formatSlot(meta.slot!)}. Add clinic capacity in that half-day or allow an extra ADMIN slot.`,
          actionTab: "clinics",
          actionLabel: "Edit Clinics",
          residentId: meta.resident!.id,
          slot: meta.slot,
        });
        break;
      }
    }
  }

  return suggestions;
}

/**
 * Combined two-layer infeasibility diagnostics:
 * 1) Fast deterministic structural checks (blockers)
 * 2) Elastic (relaxed) MILP fallback (minimal concrete adjustments)
 */
export function diagnoseInfeasibility(
  highs: HighsInstance,
  input: SolveInput
): SolverDiagnostic[] {
  const structural = runStructuralDiagnostics(input);
  const pgy3Clinics = input.clinics.filter((c) => c.targetClass === "pgy3");
  const elastic = pgy3Clinics.length > 0 ? runElasticDiagnosis(highs, input) : [];
  return [...structural, ...elastic];
}
