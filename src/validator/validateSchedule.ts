import {
  ALL_SLOTS,
  AppSettings,
  CATEGORIES,
  Category,
  Clinic,
  Day,
  DAYS,
  DIDACTICS_SLOT,
  Location,
  Resident,
  ResidentMetrics,
  ScheduleGrid,
  SlotId,
  SPECIAL_ASSIGNMENTS,
  ValidationIssue,
  ValidationReport,
} from "../types";

export interface ValidateInput {
  locations: Location[];
  clinics: Clinic[];
  residents: Resident[];
  settings: AppSettings;
  grid: ScheduleGrid;
}

export function getAssignmentLocationId(
  assignment: string | null | undefined,
  clinicMap: Map<string, Clinic>,
  didacticsLocationId: string | null
): string | null {
  if (!assignment || assignment === SPECIAL_ASSIGNMENTS.ADMIN) return null;
  if (assignment === SPECIAL_ASSIGNMENTS.DIDACTICS) return didacticsLocationId;
  return clinicMap.get(assignment)?.locationId ?? null;
}

export function validateSchedule(input: ValidateInput): ValidationReport {
  const { locations, clinics, residents, settings, grid } = input;
  const clinicMap = new Map<string, Clinic>(clinics.map((c) => [c.id, c]));
  const locationMap = new Map<string, Location>(locations.map((l) => [l.id, l]));

  const issues: ValidationIssue[] = [];
  let issueSeq = 0;
  const pushIssue = (issue: Omit<ValidationIssue, "id">) => {
    issues.push({ ...issue, id: `issue-${++issueSeq}` });
  };

  // Track clinic usage per slot across all residents
  const clinicUsage: Record<string, Partial<Record<SlotId, number>>> = {};
  for (const c of clinics) {
    clinicUsage[c.id] = {};
  }

  const residentMetrics: Record<string, ResidentMetrics> = {};
  let totalObjectiveScore = 0;

  for (const resident of residents) {
    const row = grid[resident.id] ?? {};
    const isPgy3 = resident.pgyLevel === 3;
    const categoryCounts: Record<Category, number> = {
      adult: 0,
      child: 0,
      specialty: 0,
      therapy: 0,
    };
    const clinicCounts = new Map<string, number>();
    let clinicalSlots = 0;
    let adminSlots = 0;
    let didacticsSlots = 0;

    // 1. Check locks vs current grid
    for (const slot of ALL_SLOTS) {
      const lockedVal = resident.locks?.[slot];
      const assigned = row[slot] ?? null;
      if (lockedVal !== undefined && assigned !== lockedVal) {
        pushIssue({
          severity: "error",
          code: "LOCK_MISMATCH",
          residentId: resident.id,
          slot,
          message: `${resident.name} has ${slot.replace("_", " ")} locked to ${
            clinicMap.get(lockedVal)?.name ?? lockedVal
          }, but grid has ${assigned ? (clinicMap.get(assigned)?.name ?? assigned) : "empty"}.`,
        });
      }
    }

    // 2. Per-slot checks
    for (const slot of ALL_SLOTS) {
      const val = row[slot] ?? null;

      if (!val) {
        if (isPgy3) {
          pushIssue({
            severity: "error",
            code: "MISSING_SLOT",
            residentId: resident.id,
            slot,
            message: `${resident.name} has an unassigned slot at ${slot.replace("_", " ")}.`,
          });
        }
        continue;
      }

      if (val === SPECIAL_ASSIGNMENTS.ADMIN) {
        adminSlots++;
        continue;
      }

      if (val === SPECIAL_ASSIGNMENTS.DIDACTICS) {
        didacticsSlots++;
        if (isPgy3 && slot !== DIDACTICS_SLOT && resident.locks?.[slot] !== SPECIAL_ASSIGNMENTS.DIDACTICS) {
          pushIssue({
            severity: "error",
            code: "DIDACTICS_MISPLACED",
            residentId: resident.id,
            slot,
            message: `${resident.name} has DIDACTICS in ${slot.replace("_", " ")} instead of Wed AM.`,
          });
        }
        continue;
      }

      const clinic = clinicMap.get(val);
      if (!clinic) {
        pushIssue({
          severity: "error",
          code: "UNKNOWN_CLINIC",
          residentId: resident.id,
          slot,
          clinicId: val,
          message: `${resident.name} is assigned unknown clinic "${val}" at ${slot.replace("_", " ")}.`,
        });
        continue;
      }

      // Count usage
      clinicUsage[clinic.id][slot] = (clinicUsage[clinic.id][slot] ?? 0) + 1;
      clinicalSlots++;
      clinicCounts.set(clinic.id, (clinicCounts.get(clinic.id) ?? 0) + 1);

      // Class mismatch
      const expectedClass = isPgy3 ? "pgy3" : "pgy4";
      if (clinic.targetClass !== expectedClass) {
        pushIssue({
          severity: "error",
          code: "CLASS_MISMATCH",
          residentId: resident.id,
          slot,
          clinicId: clinic.id,
          message: `${resident.name} (PGY-${resident.pgyLevel}) is assigned to ${clinic.name} (${clinic.targetClass.toUpperCase()} clinic).`,
        });
      }

      if (clinic.category) {
        categoryCounts[clinic.category]++;
      }

      // Exclusions & blocked slots
      if (resident.excludedClinicIds.includes(clinic.id)) {
        pushIssue({
          severity: "error",
          code: "EXCLUDED_CLINIC",
          residentId: resident.id,
          slot,
          clinicId: clinic.id,
          message: `${resident.name} is assigned to excluded clinic ${clinic.name} at ${slot.replace("_", " ")}.`,
        });
      }

      if (clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)) {
        const locName = locationMap.get(clinic.locationId)?.name ?? clinic.locationId;
        pushIssue({
          severity: "error",
          code: "EXCLUDED_LOCATION",
          residentId: resident.id,
          slot,
          clinicId: clinic.id,
          message: `${resident.name} is assigned to ${clinic.name} at excluded location ${locName}.`,
        });
      }

      if (resident.blockedSlots.includes(slot)) {
        pushIssue({
          severity: "error",
          code: "BLOCKED_SLOT",
          residentId: resident.id,
          slot,
          clinicId: clinic.id,
          message: `${resident.name} has a clinical assignment (${clinic.name}) in blocked slot ${slot.replace("_", " ")}.`,
        });
      }
    }

    // 3. PGY-3 structural & quota rules
    if (isPgy3) {
      if (row[DIDACTICS_SLOT] !== SPECIAL_ASSIGNMENTS.DIDACTICS) {
        pushIssue({
          severity: "error",
          code: "DIDACTICS_MISSING",
          residentId: resident.id,
          slot: DIDACTICS_SLOT,
          message: `${resident.name} must have DIDACTICS on Wed AM.`,
        });
      }

      const lockedAdminCount = Object.values(resident.locks ?? {}).filter(
        (v) => v === SPECIAL_ASSIGNMENTS.ADMIN
      ).length;
      const expectedAdmin = Math.max(1, lockedAdminCount);
      if (adminSlots !== expectedAdmin) {
        pushIssue({
          severity: "error",
          code: "ADMIN_COUNT",
          residentId: resident.id,
          message: `${resident.name} has ${adminSlots} ADMIN half-day(s) (expected ${expectedAdmin}).`,
        });
      }

      // Category quotas
      for (const cat of CATEGORIES) {
        const range = resident.quotaOverride?.[cat] ?? settings.quotas[cat];
        const count = categoryCounts[cat];
        if (count < range.min || count > range.max) {
          pushIssue({
            severity: "error",
            code: "QUOTA_VIOLATION",
            residentId: resident.id,
            message: `${resident.name} has ${count} ${cat} slot(s); required ${range.min}–${range.max}.`,
          });
        }
      }

      // Same-day pairs
      for (const pair of settings.sameDayPairs) {
        const amSlot = `${pair.day}_AM` as SlotId;
        const pmSlot = `${pair.day}_PM` as SlotId;
        const hasAm = row[amSlot] === pair.amClinicId;
        const hasPm = row[pmSlot] === pair.pmClinicId;
        if (hasAm !== hasPm) {
          const amName = clinicMap.get(pair.amClinicId)?.name ?? pair.amClinicId;
          const pmName = clinicMap.get(pair.pmClinicId)?.name ?? pair.pmClinicId;
          pushIssue({
            severity: "error",
            code: "SAME_DAY_PAIR_BROKEN",
            residentId: resident.id,
            slot: hasAm ? pmSlot : amSlot,
            message: `${resident.name} broke same-day pair on ${pair.day}: ${amName} (AM) must be paired with ${pmName} (PM).`,
          });
        }
      }
    }

    // 4. Soft constraints & metrics
    // 4a. Non-adult repeats (PGY-3)
    let nonAdultRepeats = 0;
    if (isPgy3) {
      for (const [clinicId, count] of clinicCounts.entries()) {
        const clinic = clinicMap.get(clinicId);
        if (clinic && clinic.category !== "adult" && count > 1) {
          const extra = count - 1;
          nonAdultRepeats += extra;
          pushIssue({
            severity: "warning",
            code: "NON_ADULT_REPEAT",
            residentId: resident.id,
            clinicId,
            message: `${resident.name} is assigned non-adult clinic ${clinic.name} ${count} times.`,
          });
        }
      }
    }

    // 4b. Midday travel
    const travelDays: Day[] = [];
    for (const day of DAYS) {
      const amSlot = `${day}_AM` as SlotId;
      const pmSlot = `${day}_PM` as SlotId;
      const amLoc = getAssignmentLocationId(row[amSlot], clinicMap, settings.didacticsLocationId);
      const pmLoc = getAssignmentLocationId(row[pmSlot], clinicMap, settings.didacticsLocationId);
      if (amLoc && pmLoc && amLoc !== pmLoc) {
        travelDays.push(day);
        const amLocName = locationMap.get(amLoc)?.name ?? amLoc;
        const pmLocName = locationMap.get(pmLoc)?.name ?? pmLoc;
        pushIssue({
          severity: "warning",
          code: "MIDDAY_TRAVEL",
          residentId: resident.id,
          slot: pmSlot,
          message: `${resident.name} travels on ${day} (${amLocName} AM → ${pmLocName} PM).`,
        });
      }
    }

    // 4c. Preference rankings & fairness floor (PGY-3)
    const matchedRanks: number[] = [];
    let preferenceScore = 0;
    let validRankingsCount = 0;
    if (isPgy3) {
      resident.rankings.forEach((clinicId, idx) => {
        const clinic = clinicMap.get(clinicId);
        if (!clinic || clinic.targetClass !== "pgy3" || !clinic.isElective) return;
        validRankingsCount++;
        if ((clinicCounts.get(clinicId) ?? 0) > 0) {
          matchedRanks.push(idx + 1);
          preferenceScore += settings.weights.rankScores[idx] ?? 0;
        }
      });
    }

    const gotTop3 = matchedRanks.some((rank) => rank <= 3);
    if (isPgy3 && validRankingsCount > 0 && !gotTop3) {
      pushIssue({
        severity: "warning",
        code: "NO_TOP3_MATCH",
        residentId: resident.id,
        message: `${resident.name} did not receive any of their top 3 elective choices.`,
      });
    }

    if (isPgy3) {
      totalObjectiveScore += preferenceScore;
      if (validRankingsCount > 0 && !gotTop3) {
        totalObjectiveScore -= settings.weights.fairnessFloorPenalty;
      }
      totalObjectiveScore -= nonAdultRepeats * settings.weights.nonAdultRepeatPenalty;
      totalObjectiveScore -= travelDays.length * settings.weights.travelPenalty;
    }

    residentMetrics[resident.id] = {
      residentId: resident.id,
      categoryCounts,
      clinicalSlots,
      adminSlots,
      didacticsSlots,
      matchedRanks,
      gotTop3: validRankingsCount === 0 ? true : gotTop3,
      preferenceScore,
      travelDays,
      nonAdultRepeats,
    };
  }

  // 5. Capacity checks across all clinics & slots
  for (const clinic of clinics) {
    for (const slot of ALL_SLOTS) {
      const used = clinicUsage[clinic.id]?.[slot] ?? 0;
      const cap = clinic.capacity[slot] ?? 0;
      if (used > cap) {
        pushIssue({
          severity: "error",
          code: "CAPACITY_EXCEEDED",
          clinicId: clinic.id,
          slot,
          message: `${clinic.name} on ${slot.replace("_", " ")} has ${used} resident(s) assigned, exceeding capacity ${cap}.`,
        });
      }
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  return {
    isValid: errorCount === 0,
    errorCount,
    warningCount,
    issues,
    residentMetrics,
    totalObjectiveScore,
    clinicUsage,
  };
}
