import { PersistedAppState } from "../types";
import { createSeedState, DEFAULT_WEIGHTS } from "../data/seed";

export const STORAGE_KEY = "residency-clinic-scheduler:v1";

export function loadPersistedState(): PersistedAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createSeedState();
    const parsed = JSON.parse(raw);
    return normalizeState(parsed);
  } catch {
    return createSeedState();
  }
}

export function savePersistedState(state: PersistedAppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors silently
  }
}

export function normalizeState(raw: unknown): PersistedAppState {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid state JSON: expected an object.");
  }
  const obj = raw as Partial<PersistedAppState>;
  if (!Array.isArray(obj.locations) || !Array.isArray(obj.clinics) || !Array.isArray(obj.residents)) {
    throw new Error("Invalid state JSON: missing locations, clinics, or residents arrays.");
  }
  const seed = createSeedState();
  return {
    locations: obj.locations,
    clinics: obj.clinics,
    residents: obj.residents.map((r) => ({
      ...r,
      rankings: Array.isArray(r.rankings) ? r.rankings : [],
      excludedLocationIds: Array.isArray(r.excludedLocationIds) ? r.excludedLocationIds : [],
      excludedClinicIds: Array.isArray(r.excludedClinicIds) ? r.excludedClinicIds : [],
      blockedSlots: Array.isArray(r.blockedSlots) ? r.blockedSlots : [],
      adminSlots:
        r.adminSlots === 2 || (r as { maxAdminSlots?: number }).maxAdminSlots === 2
          ? 2
          : undefined,
      locks: r.locks && typeof r.locks === "object" ? r.locks : {},
    })),
    settings: {
      didacticsLocationId:
        obj.settings?.didacticsLocationId !== undefined
          ? obj.settings.didacticsLocationId
          : seed.settings.didacticsLocationId,
      quotas: obj.settings?.quotas ?? seed.settings.quotas,
      sameDayPairs: Array.isArray(obj.settings?.sameDayPairs) ? obj.settings.sameDayPairs : [],
      weights: {
        nonAdultRepeatPenalty:
          obj.settings?.weights?.nonAdultRepeatPenalty ?? DEFAULT_WEIGHTS.nonAdultRepeatPenalty,
        travelPenalty: obj.settings?.weights?.travelPenalty ?? DEFAULT_WEIGHTS.travelPenalty,
        rankScores: Array.isArray(obj.settings?.weights?.rankScores)
          ? obj.settings.weights.rankScores
          : [...DEFAULT_WEIGHTS.rankScores],
        fairnessFloorPenalty:
          obj.settings?.weights?.fairnessFloorPenalty ?? DEFAULT_WEIGHTS.fairnessFloorPenalty,
      },
    },
    grid: obj.grid && typeof obj.grid === "object" ? obj.grid : {},
    snapshots: Array.isArray(obj.snapshots) ? obj.snapshots : [],
  };
}

export function exportStateToJson(state: PersistedAppState): string {
  return JSON.stringify(state, null, 2);
}

export function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
