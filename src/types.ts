export type Day = "Mon" | "Tue" | "Wed" | "Thu" | "Fri";
export type Half = "AM" | "PM";
export type SlotId = `${Day}_${Half}`; // 10 slots: Mon_AM .. Fri_PM
export type Category = "adult" | "child" | "specialty" | "therapy";
export type PgyLevel = 3 | 4;

export const DAYS: Day[] = ["Mon", "Tue", "Wed", "Thu", "Fri"];
export const HALVES: Half[] = ["AM", "PM"];
export const ALL_SLOTS: SlotId[] = [
  "Mon_AM",
  "Mon_PM",
  "Tue_AM",
  "Tue_PM",
  "Wed_AM",
  "Wed_PM",
  "Thu_AM",
  "Thu_PM",
  "Fri_AM",
  "Fri_PM",
];
export const CATEGORIES: Category[] = ["adult", "child", "specialty", "therapy"];

export const CATEGORY_LABELS: Record<Category, string> = {
  adult: "Adult",
  child: "Child",
  specialty: "Specialty",
  therapy: "Therapy",
};

export const SPECIAL_ASSIGNMENTS = {
  ADMIN: "ADMIN",
  DIDACTICS: "DIDACTICS",
} as const;

export const DIDACTICS_SLOT: SlotId = "Wed_AM";

export interface Location {
  id: string;
  name: string;
}

export interface Clinic {
  id: string;
  name: string;
  targetClass: "pgy3" | "pgy4"; // PGY-3 and PGY-4 clinics are separate entities
  category?: Category;          // Required for pgy3 clinics
  locationId: string | null;    // Shared Location registry; null = remote/flexible (no travel)
  color: string;                // Hex color for grid badge
  isElective: boolean;          // Eligible for PGY-3 preference ranking
  // Which half-days this clinic runs and max residents allowed per slot
  capacity: Partial<Record<SlotId, number>>;
}

export interface SameDayPair {
  id: string;
  day: Day;
  amClinicId: string; // PGY-3 clinic
  pmClinicId: string; // PGY-3 clinic
}

export interface CategoryQuotaRange {
  min: number;
  max: number;
}

export type CategoryQuotas = Record<Category, CategoryQuotaRange>;

export interface Resident {
  id: string;
  name: string;
  pgyLevel: PgyLevel; // Up to 8 PGY-3 (auto-solved) + up to 8 PGY-4 (manual only)
  // PGY-3 only:
  rankings: string[]; // Ordered elective clinicIds (index 0 = #1 choice)
  excludedLocationIds: string[];
  excludedClinicIds: string[];
  blockedSlots: SlotId[];
  notes?: string;     // Free-text survey comments or edge-case reminders
  quotaOverride?: Partial<CategoryQuotas>; // Optional per-resident quota override
  /** Fixed ADMIN half-days for this PGY-3 resident (1 = standard / 8 clinical, 2 = designated / 7 clinical). Defaults to 1. */
  adminSlots?: 1 | 2;
  // Manual pins preserved during "Re-solve Unlocked":
  locks: Partial<Record<SlotId, string>>; // clinicId | "ADMIN" | "DIDACTICS"
}

export function getResidentAdminTarget(resident: Resident): number {
  const lockedAdminCount = Object.values(resident.locks ?? {}).filter(
    (v) => v === SPECIAL_ASSIGNMENTS.ADMIN
  ).length;
  const configured = resident.adminSlots === 2 ? 2 : 1;
  return Math.max(configured, lockedAdminCount);
}

export interface SolverWeights {
  nonAdultRepeatPenalty: number; // Default: 500
  travelPenalty: number;         // Default: 15
  rankScores: number[];          // Default: [100, 75, 55, 40, 25, 15, 10]
  fairnessFloorPenalty: number;  // Default: 60 (penalizes resident getting 0 top-3 picks)
}

export interface AppSettings {
  didacticsLocationId: string | null; // Physical location of Wed_AM Didactics
  quotas: CategoryQuotas;             // Adjustable in UI; clinical slots sum to 8
  sameDayPairs: SameDayPair[];        // Currently 1 pair, structured as array for flexibility
  weights: SolverWeights;
}

// Schedule map: residentId -> SlotId -> clinicId | "ADMIN" | "DIDACTICS" | null
export type ScheduleGrid = Record<string, Partial<Record<SlotId, string | null>>>;

export interface DraftSnapshot {
  id: string;
  name: string;        // e.g., "Draft 1 - Sent to Residents"
  createdAt: string;   // ISO timestamp
  grid: ScheduleGrid;
  // Preserve pin state alongside the grid so restoring a draft restores its locks
  locksByResident: Record<string, Partial<Record<SlotId, string>>>;
}

export interface PersistedAppState {
  locations: Location[];
  clinics: Clinic[];
  residents: Resident[];
  settings: AppSettings;
  grid: ScheduleGrid;
  snapshots: DraftSnapshot[];
}

export type ValidationSeverity = "error" | "warning";

export interface ValidationIssue {
  id: string;
  severity: ValidationSeverity;
  code:
    | "CAPACITY_EXCEEDED"
    | "CLASS_MISMATCH"
    | "UNKNOWN_CLINIC"
    | "DIDACTICS_MISSING"
    | "DIDACTICS_MISPLACED"
    | "ADMIN_COUNT"
    | "MISSING_SLOT"
    | "QUOTA_VIOLATION"
    | "EXCLUDED_CLINIC"
    | "EXCLUDED_LOCATION"
    | "BLOCKED_SLOT"
    | "SAME_DAY_PAIR_BROKEN"
    | "LOCK_MISMATCH"
    | "NON_ADULT_REPEAT"
    | "MIDDAY_TRAVEL"
    | "NO_TOP3_MATCH";
  message: string;
  residentId?: string;
  slot?: SlotId;
  clinicId?: string;
}

export interface ResidentMetrics {
  residentId: string;
  categoryCounts: Record<Category, number>;
  clinicalSlots: number;
  adminSlots: number;
  didacticsSlots: number;
  matchedRanks: number[]; // 1-based rank indices matched (e.g., [1, 3])
  gotTop3: boolean;
  preferenceScore: number;
  travelDays: Day[];
  nonAdultRepeats: number;
}

export interface ValidationReport {
  isValid: boolean;
  errorCount: number;
  warningCount: number;
  issues: ValidationIssue[];
  residentMetrics: Record<string, ResidentMetrics>;
  totalObjectiveScore: number;
  clinicUsage: Record<string, Partial<Record<SlotId, number>>>;
}

export type DiagnosticCategory =
  | "capacity"
  | "quota"
  | "lock"
  | "blocked_slot"
  | "exclusion"
  | "same_day_pair"
  | "conflict";

export type DiagnosticActionTab = "grid" | "residents" | "clinics" | "settings";

export interface SolverDiagnostic {
  id: string;
  category: DiagnosticCategory;
  severity: "blocker" | "suggestion";
  title: string;
  detail: string;
  actionTab?: DiagnosticActionTab;
  actionLabel?: string;
  residentId?: string;
  clinicId?: string;
  slot?: SlotId;
}

export interface SolveResult {
  status: "Optimal" | "Infeasible" | "Error";
  grid?: ScheduleGrid;
  objectiveValue?: number;
  solveTimeMs: number;
  message?: string;
  diagnostics?: SolverDiagnostic[];
}
