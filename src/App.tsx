import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Building2,
  Calendar,
  Download,
  Loader2,
  Play,
  Redo2,
  RotateCcw,
  Sliders,
  Trash2,
  Undo2,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import {
  DiagnosticActionTab,
  DIDACTICS_SLOT,
  DraftSnapshot,
  PersistedAppState,
  ScheduleGrid,
  SlotId,
  SolverDiagnostic,
  SPECIAL_ASSIGNMENTS,
} from "./types";
import {
  downloadJsonFile,
  exportStateToJson,
  loadPersistedState,
  normalizeState,
  savePersistedState,
  uid,
} from "./utils/storage";
import { createEmptyState, createSeedState } from "./data/seed";
import { validateSchedule } from "./validator/validateSchedule";
import { solveScheduleInWorker, terminateSolverWorker } from "./solver/runSolver";
import { ScheduleGridView } from "./components/ScheduleGridView";
import { ResidentsView } from "./components/ResidentsView";
import { ClinicsLocationsView } from "./components/ClinicsLocationsView";
import { SettingsView } from "./components/SettingsView";
import { SnapshotsDrawer } from "./components/SnapshotsDrawer";
import { SolverDiagnosticsPanel } from "./components/SolverDiagnosticsPanel";

type TabId = "grid" | "residents" | "clinics" | "settings";

interface HistoryEntry {
  grid: ScheduleGrid;
  locksByResident: Record<string, Partial<Record<SlotId, string>>>;
}

function extractLocks(state: PersistedAppState): Record<string, Partial<Record<SlotId, string>>> {
  const map: Record<string, Partial<Record<SlotId, string>>> = {};
  for (const r of state.residents) {
    map[r.id] = { ...(r.locks ?? {}) };
  }
  return map;
}

function cloneGrid(grid: ScheduleGrid): ScheduleGrid {
  const out: ScheduleGrid = {};
  for (const [rid, row] of Object.entries(grid)) {
    out[rid] = { ...row };
  }
  return out;
}

export function App() {
  const [state, setState] = useState<PersistedAppState>(() => loadPersistedState());
  const [activeTab, setActiveTab] = useState<TabId>("grid");
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"clear" | "demo" | null>(null);

  // Undo / Redo history for grid & lock mutations
  const [past, setPast] = useState<HistoryEntry[]>([]);
  const [future, setFuture] = useState<HistoryEntry[]>([]);

  // Solver UI state
  const [solving, setSolving] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);
  const [infeasibilityReport, setInfeasibilityReport] = useState<{
    message: string;
    diagnostics: SolverDiagnostic[];
  } | null>(null);
  const [focusResidentId, setFocusResidentId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-save to localStorage
  useEffect(() => {
    savePersistedState(state);
  }, [state]);

  const report = useMemo(
    () =>
      validateSchedule({
        locations: state.locations,
        clinics: state.clinics,
        residents: state.residents,
        settings: state.settings,
        grid: state.grid,
      }),
    [state.locations, state.clinics, state.residents, state.settings, state.grid]
  );

  const pushHistory = useCallback((current: PersistedAppState) => {
    setPast((prev) => [
      ...prev.slice(-39),
      { grid: cloneGrid(current.grid), locksByResident: extractLocks(current) },
    ]);
    setFuture([]);
  }, []);

  const handleUndo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setState((curr) => {
        setFuture((f) => [
          { grid: cloneGrid(curr.grid), locksByResident: extractLocks(curr) },
          ...f.slice(0, 39),
        ]);
        return {
          ...curr,
          grid: cloneGrid(previous.grid),
          residents: curr.residents.map((r) => ({
            ...r,
            locks: { ...(previous.locksByResident[r.id] ?? {}) },
          })),
        };
      });
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setState((curr) => {
        setPast((p) => [
          ...p.slice(-39),
          { grid: cloneGrid(curr.grid), locksByResident: extractLocks(curr) },
        ]);
        return {
          ...curr,
          grid: cloneGrid(next.grid),
          residents: curr.residents.map((r) => ({
            ...r,
            locks: { ...(next.locksByResident[r.id] ?? {}) },
          })),
        };
      });
      return prev.slice(1);
    });
  }, []);

  // Keyboard shortcuts for Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "z")
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleAssignCell = (residentId: string, slot: SlotId, value: string | null) => {
    pushHistory(state);
    setState((curr) => {
      const nextGrid = cloneGrid(curr.grid);
      if (!nextGrid[residentId]) nextGrid[residentId] = {};
      nextGrid[residentId][slot] = value;

      // If this cell was locked, update the lock to match (or clear lock if cleared)
      const nextResidents = curr.residents.map((r) => {
        if (r.id !== residentId) return r;
        if (r.locks?.[slot] === undefined) return r;
        const nextLocks = { ...r.locks };
        if (value === null) delete nextLocks[slot];
        else nextLocks[slot] = value;
        return { ...r, locks: nextLocks };
      });

      return { ...curr, grid: nextGrid, residents: nextResidents };
    });
  };

  const handleToggleLock = (residentId: string, slot: SlotId) => {
    const currentVal = state.grid[residentId]?.[slot] ?? null;
    pushHistory(state);
    setState((curr) => ({
      ...curr,
      residents: curr.residents.map((r) => {
        if (r.id !== residentId) return r;
        const nextLocks = { ...(r.locks ?? {}) };
        if (nextLocks[slot] !== undefined) {
          delete nextLocks[slot];
        } else if (currentVal) {
          nextLocks[slot] = currentVal;
        }
        return { ...r, locks: nextLocks };
      }),
    }));
  };

  const handleSwapCells = (
    source: { residentId: string; slot: SlotId },
    target: { residentId: string; slot: SlotId }
  ) => {
    if (source.residentId === target.residentId && source.slot === target.slot) return;
    const srcResident = state.residents.find((r) => r.id === source.residentId);
    const tgtResident = state.residents.find((r) => r.id === target.residentId);
    if (!srcResident || !tgtResident) return;
    if (srcResident.pgyLevel !== tgtResident.pgyLevel) return;

    if (srcResident.locks?.[source.slot] !== undefined) return;
    if (tgtResident.locks?.[target.slot] !== undefined) return;

    const srcVal = state.grid[source.residentId]?.[source.slot] ?? null;
    const tgtVal = state.grid[target.residentId]?.[target.slot] ?? null;
    if (srcVal === SPECIAL_ASSIGNMENTS.DIDACTICS) return;
    if (target.slot === DIDACTICS_SLOT && tgtVal === SPECIAL_ASSIGNMENTS.DIDACTICS) return;

    pushHistory(state);
    setState((curr) => {
      const nextGrid = cloneGrid(curr.grid);
      if (!nextGrid[source.residentId]) nextGrid[source.residentId] = {};
      if (!nextGrid[target.residentId]) nextGrid[target.residentId] = {};
      nextGrid[source.residentId][source.slot] = tgtVal;
      nextGrid[target.residentId][target.slot] = srcVal;
      return { ...curr, grid: nextGrid };
    });
  };

  const handleSolve = async () => {
    setSolving(true);
    setStatusBanner(null);
    setInfeasibilityReport(null);
    const result = await solveScheduleInWorker({
      locations: state.locations,
      clinics: state.clinics,
      residents: state.residents,
      settings: state.settings,
      existingGrid: state.grid,
    });
    setSolving(false);

    if (result.status === "Optimal" && result.grid) {
      pushHistory(state);
      setState((curr) => ({ ...curr, grid: result.grid! }));
      setStatusBanner({
        type: "success",
        text: `Solved optimally in ${result.solveTimeMs} ms (Objective: ${result.objectiveValue}).`,
      });
    } else if (result.status === "Infeasible") {
      setInfeasibilityReport({
        message:
          result.message ??
          "No feasible PGY-3 schedule exists under the current capacities, quotas, locks, exclusions, and same-day pairs.",
        diagnostics: result.diagnostics ?? [],
      });
    } else {
      setStatusBanner({
        type: "error",
        text: result.message ?? `Solver failed (${result.status}).`,
      });
    }
  };

  const handleCancelSolve = () => {
    terminateSolverWorker();
    setSolving(false);
    setInfeasibilityReport(null);
    setStatusBanner({ type: "info", text: "Solver cancelled." });
  };

  const handleNavigateFromDiagnostic = (tab: DiagnosticActionTab, residentId?: string) => {
    if (tab === "residents" && residentId) {
      setFocusResidentId(residentId);
    }
    setActiveTab(tab);
  };

  const handleSaveSnapshot = (name: string) => {
    const snap: DraftSnapshot = {
      id: uid("snap"),
      name,
      createdAt: new Date().toISOString(),
      grid: cloneGrid(state.grid),
      locksByResident: extractLocks(state),
    };
    setState((curr) => ({ ...curr, snapshots: [snap, ...curr.snapshots] }));
    setStatusBanner({ type: "info", text: `Saved draft snapshot "${name}".` });
  };

  const handleRestoreSnapshot = (snap: DraftSnapshot) => {
    pushHistory(state);
    setState((curr) => ({
      ...curr,
      grid: cloneGrid(snap.grid),
      residents: curr.residents.map((r) => ({
        ...r,
        locks: { ...(snap.locksByResident[r.id] ?? {}) },
      })),
    }));
    setSnapshotsOpen(false);
    setStatusBanner({ type: "info", text: `Restored snapshot "${snap.name}" and its locks.` });
  };

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`residency-schedule-${stamp}.json`, exportStateToJson(state));
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = normalizeState(JSON.parse(String(reader.result)));
        setPast([]);
        setFuture([]);
        setInfeasibilityReport(null);
        setState(parsed);
        setStatusBanner({ type: "success", text: `Imported backup "${file.name}".` });
      } catch (err) {
        setStatusBanner({
          type: "error",
          text: err instanceof Error ? err.message : "Failed to import JSON file.",
        });
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleConfirmReset = () => {
    if (confirmAction === "clear") {
      setPast([]);
      setFuture([]);
      setInfeasibilityReport(null);
      setState(createEmptyState());
      setStatusBanner({ type: "info", text: "All data cleared." });
    } else if (confirmAction === "demo") {
      setPast([]);
      setFuture([]);
      setInfeasibilityReport(null);
      setState(createSeedState());
      setStatusBanner({ type: "info", text: "Reset to default residency demo data." });
    }
    setConfirmAction(null);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Top Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center font-bold text-sm">
              RC
            </div>
            <div>
              <h1 className="font-bold text-sm text-slate-900 leading-tight">
                Residency Outpatient Clinic Scheduler
              </h1>
              <p className="text-[11px] text-slate-500">
                Client-side HiGHS MILP Solver • Local Auto-Save
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {solving ? (
              <button
                type="button"
                onClick={handleCancelSolve}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Cancel Solve
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSolve}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shadow-xs"
              >
                <Play className="w-3.5 h-3.5" />
                Re-solve Unlocked (PGY-3)
              </button>
            )}

            <div className="h-5 w-px bg-slate-200 mx-0.5" />

            <button
              type="button"
              onClick={handleUndo}
              disabled={past.length === 0}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              title="Redo (Ctrl+Y)"
              className="p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
            >
              <Redo2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSnapshotsOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              <Bookmark className="w-3.5 h-3.5" />
              Snapshots ({state.snapshots.length})
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportJson}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => setConfirmAction("demo")}
              title="Reset to Demo Data"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 text-xs font-medium"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Demo
            </button>

            <button
              type="button"
              onClick={() => setConfirmAction("clear")}
              title="Clear All Data"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="max-w-[1440px] mx-auto px-4 flex gap-1 border-t border-slate-100">
          {[
            { id: "grid" as const, label: "Schedule Grid", icon: Calendar },
            { id: "residents" as const, label: "Residents & Preferences", icon: Users },
            { id: "clinics" as const, label: "Clinics & Locations", icon: Building2 },
            { id: "settings" as const, label: "Rules & Weights", icon: Sliders },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition ${
                  active
                    ? "border-blue-600 text-blue-700"
                    : "border-transparent text-slate-600 hover:text-slate-900"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 py-5 space-y-4">
        {infeasibilityReport && (
          <SolverDiagnosticsPanel
            message={infeasibilityReport.message}
            diagnostics={infeasibilityReport.diagnostics}
            solving={solving}
            onRetrySolve={handleSolve}
            onDismiss={() => setInfeasibilityReport(null)}
            onNavigate={handleNavigateFromDiagnostic}
          />
        )}

        {statusBanner && (
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between ${
              statusBanner.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : statusBanner.type === "error"
                  ? "bg-red-50 border-red-200 text-red-800"
                  : "bg-blue-50 border-blue-200 text-blue-800"
            }`}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="opacity-60 hover:opacity-100"
            >
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === "grid" && (
          <ScheduleGridView
            locations={state.locations}
            clinics={state.clinics}
            residents={state.residents}
            settings={state.settings}
            grid={state.grid}
            report={report}
            onAssignCell={handleAssignCell}
            onToggleLock={handleToggleLock}
            onSwapCells={handleSwapCells}
          />
        )}

        {activeTab === "residents" && (
          <ResidentsView
            residents={state.residents}
            clinics={state.clinics}
            locations={state.locations}
            settings={state.settings}
            focusResidentId={focusResidentId}
            onChangeResidents={(residents) => setState((curr) => ({ ...curr, residents }))}
          />
        )}

        {activeTab === "clinics" && (
          <ClinicsLocationsView
            locations={state.locations}
            clinics={state.clinics}
            onChangeLocations={(locations) => setState((curr) => ({ ...curr, locations }))}
            onChangeClinics={(clinics) => setState((curr) => ({ ...curr, clinics }))}
          />
        )}

        {activeTab === "settings" && (
          <SettingsView
            settings={state.settings}
            locations={state.locations}
            clinics={state.clinics}
            onChangeSettings={(settings) => setState((curr) => ({ ...curr, settings }))}
          />
        )}
      </main>

      <SnapshotsDrawer
        open={snapshotsOpen}
        snapshots={state.snapshots}
        onClose={() => setSnapshotsOpen(false)}
        onSaveSnapshot={handleSaveSnapshot}
        onRestoreSnapshot={handleRestoreSnapshot}
        onDeleteSnapshot={(id) =>
          setState((curr) => ({
            ...curr,
            snapshots: curr.snapshots.filter((s) => s.id !== id),
          }))
        }
      />

      {confirmAction && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setConfirmAction(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-red-100 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h3 id="confirm-dialog-title" className="font-semibold text-sm text-slate-900">
                  {confirmAction === "clear" ? "Clear All Data?" : "Reset to Demo Data?"}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {confirmAction === "clear"
                    ? "This will permanently remove all residents, clinics, locations, schedule assignments, locks, and draft snapshots. Export a JSON backup first if you need to keep your current data."
                    : "This will replace your current residents, clinics, locations, schedule, and snapshots with the default residency demo dataset."}
                </p>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReset}
                className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                {confirmAction === "clear" ? "Yes, Clear All Data" : "Yes, Reset to Demo"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
