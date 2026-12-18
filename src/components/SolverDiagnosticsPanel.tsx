import React, { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  Play,
  X,
} from "lucide-react";
import {
  DiagnosticActionTab,
  DiagnosticCategory,
  SolverDiagnostic,
} from "../types";

interface SolverDiagnosticsPanelProps {
  message: string;
  diagnostics: SolverDiagnostic[];
  solving: boolean;
  onRetrySolve: () => void;
  onDismiss: () => void;
  onNavigate: (tab: DiagnosticActionTab, residentId?: string) => void;
}

const CATEGORY_BADGE: Record<DiagnosticCategory, { label: string; className: string }> = {
  capacity: {
    label: "Capacity",
    className: "bg-red-100 text-red-800 border-red-200",
  },
  quota: {
    label: "Quota",
    className: "bg-orange-100 text-orange-800 border-orange-200",
  },
  lock: {
    label: "Lock",
    className: "bg-purple-100 text-purple-800 border-purple-200",
  },
  blocked_slot: {
    label: "Blocked Slot",
    className: "bg-rose-100 text-rose-800 border-rose-200",
  },
  exclusion: {
    label: "Exclusion",
    className: "bg-amber-100 text-amber-800 border-amber-200",
  },
  same_day_pair: {
    label: "Same-Day Pair",
    className: "bg-indigo-100 text-indigo-800 border-indigo-200",
  },
  conflict: {
    label: "Constraint",
    className: "bg-slate-200 text-slate-800 border-slate-300",
  },
};

export const SolverDiagnosticsPanel: React.FC<SolverDiagnosticsPanelProps> = ({
  message,
  diagnostics,
  solving,
  onRetrySolve,
  onDismiss,
  onNavigate,
}) => {
  const [expanded, setExpanded] = useState(true);

  const blockers = diagnostics.filter((d) => d.severity === "blocker");
  const suggestions = diagnostics.filter((d) => d.severity === "suggestion");

  const renderDiagnosticRow = (item: SolverDiagnostic) => {
    const badge = CATEGORY_BADGE[item.category];
    return (
      <div
        key={item.id}
        className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 hover:bg-slate-50/70 transition"
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${badge.className}`}
            >
              {badge.label}
            </span>
            <span className="text-xs font-semibold text-slate-900">{item.title}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">{item.detail}</p>
        </div>

        {item.actionTab && (
          <button
            type="button"
            onClick={() => onNavigate(item.actionTab!, item.residentId)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-[11px] font-medium"
          >
            {item.actionLabel ?? "Fix"}
            <ArrowRight className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-xl border border-red-200 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-red-900">
              Infeasible PGY-3 Schedule — Solver Diagnostics
            </div>
            <p className="text-xs text-red-800/90 mt-0.5">{message}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={solving}
            onClick={onRetrySolve}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 text-xs font-semibold"
          >
            <Play className="w-3 h-3" />
            Retry Solve
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded-lg text-red-800 hover:bg-red-100"
            title={expanded ? "Collapse diagnostics" : "Expand diagnostics"}
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="p-1 rounded-lg text-red-800 hover:bg-red-100"
            title="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Diagnostic Body */}
      {expanded && (
        <div className="divide-y divide-slate-200">
          {blockers.length > 0 && (
            <div>
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Detected Blockers ({blockers.length})
              </div>
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {blockers.map(renderDiagnosticRow)}
              </div>
            </div>
          )}

          {suggestions.length > 0 && (
            <div>
              <div className="px-4 py-2 bg-amber-50/70 border-b border-amber-200/80 flex items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                <Lightbulb className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  Minimal Adjustments That Unlock a Valid Schedule ({suggestions.length})
                </span>
              </div>
              <div className="px-4 py-1.5 bg-amber-50/30 border-b border-slate-100 text-[11px] text-slate-600">
                Computed via a relaxed solver pass. Unfilled clinics remain allowed; every PGY-3 resident receives a full 10-slot schedule.
              </div>
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {suggestions.map(renderDiagnosticRow)}
              </div>
            </div>
          )}

          {blockers.length === 0 && suggestions.length === 0 && (
            <div className="px-4 py-3 text-xs text-slate-600">
              No individual structural bottleneck was isolated. Review clinic capacities, resident quotas, exclusions, locks, and same-day pairs.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
