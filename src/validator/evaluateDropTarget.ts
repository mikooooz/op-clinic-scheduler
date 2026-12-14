import {
  AppSettings,
  Clinic,
  Day,
  DIDACTICS_SLOT,
  Resident,
  ScheduleGrid,
  SlotId,
  SPECIAL_ASSIGNMENTS,
} from "../types";
import { getAssignmentLocationId } from "./validateSchedule";

export type DropCompatibilityStatus = "valid" | "warning" | "violation";

export interface DragSourceInfo {
  residentId: string;
  slotId: SlotId;
  assignmentId: string;
  pgyLevel: 3 | 4;
}

export interface DropTargetEvaluation {
  status: DropCompatibilityStatus;
  reasons: string[];
}

export interface EvaluateDropInput {
  dragSource: DragSourceInfo;
  targetResidentId: string;
  targetSlotId: SlotId;
  residents: Resident[];
  clinics: Clinic[];
  settings: AppSettings;
  grid: ScheduleGrid;
}

function getSlotDay(slot: SlotId): Day {
  return slot.split("_")[0] as Day;
}

function countSlotClinicAfterSwap(
  clinicId: string,
  slotId: SlotId,
  residents: Resident[],
  grid: ScheduleGrid,
  source: { residentId: string; slotId: SlotId },
  target: { residentId: string; slotId: SlotId },
  srcNewVal: string | null,
  tgtNewVal: string | null
): number {
  let count = 0;
  for (const r of residents) {
    let val = grid[r.id]?.[slotId] ?? null;
    if (r.id === source.residentId && slotId === source.slotId) {
      val = srcNewVal;
    } else if (r.id === target.residentId && slotId === target.slotId) {
      val = tgtNewVal;
    }
    if (val === clinicId) count++;
  }
  return count;
}

export function evaluateDropTarget(input: EvaluateDropInput): DropTargetEvaluation {
  const { dragSource, targetResidentId, targetSlotId, residents, clinics, settings, grid } = input;
  const clinicMap = new Map<string, Clinic>(clinics.map((c) => [c.id, c]));

  const sourceResident = residents.find((r) => r.id === dragSource.residentId);
  const targetResident = residents.find((r) => r.id === targetResidentId);

  if (!sourceResident || !targetResident || sourceResident.pgyLevel !== targetResident.pgyLevel) {
    return { status: "violation", reasons: ["Incompatible PGY level"] };
  }

  if (targetResident.locks?.[targetSlotId] !== undefined) {
    return { status: "violation", reasons: ["Target cell is locked"] };
  }

  const targetCurrentVal = grid[targetResidentId]?.[targetSlotId] ?? null;
  if (targetSlotId === DIDACTICS_SLOT && targetCurrentVal === SPECIAL_ASSIGNMENTS.DIDACTICS) {
    return { status: "violation", reasons: ["Wed AM Didactics cannot be moved"] };
  }

  const hardReasons: string[] = [];
  const softReasons: string[] = [];

  const srcNewVal = targetCurrentVal;
  const tgtNewVal = dragSource.assignmentId;

  // Helper to check placing a clinic assignment into a resident's slot
  const checkPlacement = (
    assignmentId: string | null,
    resident: Resident,
    slotId: SlotId,
    prefix: string | null
  ) => {
    if (!assignmentId || assignmentId === SPECIAL_ASSIGNMENTS.ADMIN || assignmentId === SPECIAL_ASSIGNMENTS.DIDACTICS) {
      return;
    }
    const clinic = clinicMap.get(assignmentId);
    if (!clinic) {
      hardReasons.push(prefix ? `${prefix}: Unknown clinic` : "Unknown clinic");
      return;
    }

    const cap = clinic.capacity[slotId] ?? 0;
    const issuesForPlacement: string[] = [];

    if (cap <= 0) {
      issuesForPlacement.push("Does not run in this slot");
    } else {
      const postCount = countSlotClinicAfterSwap(
        clinic.id,
        slotId,
        residents,
        grid,
        { residentId: dragSource.residentId, slotId: dragSource.slotId },
        { residentId: targetResidentId, slotId: targetSlotId },
        srcNewVal,
        tgtNewVal
      );
      if (postCount > cap) {
        issuesForPlacement.push(`Over capacity (${postCount}/${cap})`);
      }
    }

    if (resident.excludedClinicIds.includes(clinic.id)) {
      issuesForPlacement.push("Excluded clinic");
    }
    if (clinic.locationId && resident.excludedLocationIds.includes(clinic.locationId)) {
      issuesForPlacement.push("Excluded location");
    }
    if (resident.blockedSlots.includes(slotId)) {
      issuesForPlacement.push("Blocked slot");
    }

    if (issuesForPlacement.length > 0) {
      if (prefix) {
        hardReasons.push(`${prefix}: ${issuesForPlacement.join(", ")}`);
      } else {
        hardReasons.push(...issuesForPlacement);
      }
    }
  };

  // 1. Forward move: dragged assignment -> targetResident at targetSlotId
  checkPlacement(dragSource.assignmentId, targetResident, targetSlotId, null);

  // 2. Reverse swap: targetCurrentVal -> sourceResident at dragSource.slotId
  if (
    targetCurrentVal &&
    targetCurrentVal !== SPECIAL_ASSIGNMENTS.ADMIN &&
    targetCurrentVal !== SPECIAL_ASSIGNMENTS.DIDACTICS
  ) {
    const targetClinicName = clinicMap.get(targetCurrentVal)?.name ?? targetCurrentVal;
    checkPlacement(
      targetCurrentVal,
      sourceResident,
      dragSource.slotId,
      `Swap target [${targetClinicName}] conflict`
    );
  }

  // 3. Soft checks (same-day cross-site travel & same-day pair split)
  const checkSoftForResidentDay = (resident: Resident, day: Day) => {
    const amSlot = `${day}_AM` as SlotId;
    const pmSlot = `${day}_PM` as SlotId;

    const getPostVal = (s: SlotId): string | null => {
      if (resident.id === dragSource.residentId && s === dragSource.slotId) return srcNewVal;
      if (resident.id === targetResidentId && s === targetSlotId) return tgtNewVal;
      return grid[resident.id]?.[s] ?? null;
    };

    const amVal = getPostVal(amSlot);
    const pmVal = getPostVal(pmSlot);

    const amLoc = getAssignmentLocationId(amVal, clinicMap, settings.didacticsLocationId);
    const pmLoc = getAssignmentLocationId(pmVal, clinicMap, settings.didacticsLocationId);

    if (amLoc && pmLoc && amLoc !== pmLoc) {
      const msg = "Creates midday cross-site commute";
      if (!softReasons.includes(msg)) softReasons.push(msg);
    }

    if (resident.pgyLevel === 3) {
      for (const pair of settings.sameDayPairs) {
        if (pair.day !== day) continue;
        const hasAm = amVal === pair.amClinicId;
        const hasPm = pmVal === pair.pmClinicId;
        if (hasAm !== hasPm) {
          const msg = "Splits same-day paired clinic";
          if (!softReasons.includes(msg)) softReasons.push(msg);
        }
      }
    }
  };

  const targetDay = getSlotDay(targetSlotId);
  const sourceDay = getSlotDay(dragSource.slotId);
  checkSoftForResidentDay(targetResident, targetDay);
  if (sourceResident.id !== targetResident.id || sourceDay !== targetDay) {
    checkSoftForResidentDay(sourceResident, sourceDay);
  }

  if (hardReasons.length > 0) {
    return { status: "violation", reasons: hardReasons };
  }
  if (softReasons.length > 0) {
    return { status: "warning", reasons: softReasons };
  }
  return { status: "valid", reasons: ["Valid swap"] };
}
