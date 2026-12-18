import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Unlock,
  MapPin,
  BarChart3,
  X,
} from "lucide-react";
import {
  ALL_SLOTS,
  AppSettings,
  CATEGORIES,
  Clinic,
  DAYS,
  DIDACTICS_SLOT,
  Location,
  Resident,
  ScheduleGrid,
  SlotId,
  SPECIAL_ASSIGNMENTS,
  ValidationReport,
} from "../types";
import {
  DragSourceInfo,
  DropTargetEvaluation,
  evaluateDropTarget,
} from "../validator/evaluateDropTarget";

interface ScheduleGridViewProps {
  locations: Location[];
  clinics: Clinic[];
  residents: Resident[];
  settings: AppSettings;
  grid: ScheduleGrid;
  report: ValidationReport;
  onAssignCell: (residentId: string, slot: SlotId, value: string | null) => void;
  onToggleLock: (residentId: string, slot: SlotId) => void;
  onSwapCells: (
    source: { residentId: string; slot: SlotId },
    target: { residentId: string; slot: SlotId }
  ) => void;
}

export const ScheduleGridView: React.FC<ScheduleGridViewProps> = ({
  locations,
  clinics,
  residents,
  settings,
  grid,
  report,
  onAssignCell,
  onToggleLock,
  onSwapCells,
}) => {
  const [editingCell, setEditingCell] = useState<{ residentId: string; slot: SlotId } | null>(null);
  const [showUtilization, setShowUtilization] = useState(false);
  const [dragSource, setDragSource] = useState<DragSourceInfo | null>(null);
  const [dragOverCell, setDragOverCell] = useState<{ residentId: string; slot: SlotId } | null>(
    null
  );

  const clinicMap = useMemo(() => new Map(clinics.map((c) => [c.id, c])), [clinics]);
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const pgy3Residents = useMemo(() => residents.filter((r) => r.pgyLevel === 3), [residents]);
  const pgy4Residents = useMemo(() => residents.filter((r) => r.pgyLevel === 4), [residents]);

  // Index errors/warnings by resident+slot for cell highlighting
  const cellIssues = useMemo(() => {
    const map = new Map<string, { hasError: boolean; hasWarning: boolean; messages: string[] }>();
    for (const issue of report.issues) {
      if (!issue.residentId || !issue.slot) continue;
      const key = `${issue.residentId}::${issue.slot}`;
      const existing = map.get(key) ?? { hasError: false, hasWarning: false, messages: [] };
      if (issue.severity === "error") existing.hasError = true;
      else existing.hasWarning = true;
      existing.messages.push(issue.message);
      map.set(key, existing);
    }
    return map;
  }, [report.issues]);

  // Precompute pre-drop compatibility for every eligible same-PGY cell while dragging
  const dropEvaluations = useMemo(() => {
    const map = new Map<string, DropTargetEvaluation>();
    if (!dragSource) return map;
    for (const r of residents) {
      if (r.pgyLevel !== dragSource.pgyLevel) continue;
      for (const s of ALL_SLOTS) {
        if (r.id === dragSource.residentId && s === dragSource.slotId) continue;
        if (r.locks?.[s] !== undefined) continue;
        const currentVal = grid[r.id]?.[s] ?? null;
        if (s === DIDACTICS_SLOT && currentVal === SPECIAL_ASSIGNMENTS.DIDACTICS) continue;
        map.set(
          `${r.id}::${s}`,
          evaluateDropTarget({
            dragSource,
            targetResidentId: r.id,
            targetSlotId: s,
            residents,
            clinics,
            settings,
            grid,
          })
        );
      }
    }
    return map;
  }, [dragSource, residents, clinics, settings, grid]);

  const hoveredEvaluation = dragOverCell
    ? dropEvaluations.get(`${dragOverCell.residentId}::${dragOverCell.slot}`) ?? null
    : null;

  const renderCellContent = (resident: Resident, slot: SlotId) => {
    const val = grid[resident.id]?.[slot] ?? null;
    const isLocked = resident.locks?.[slot] !== undefined;
    const isBlocked = resident.blockedSlots.includes(slot);
    const issueInfo = cellIssues.get(`${resident.id}::${slot}`);

    let label = "—";
    let sublabel: string | null = null;
    let bgStyle: React.CSSProperties = {};
    let badgeClass = "bg-slate-100 text-slate-400 border-slate-200";
    let rankBadge: number | null = null;

    if (val === SPECIAL_ASSIGNMENTS.DIDACTICS) {
      label = "DIDACTICS";
      sublabel = settings.didacticsLocationId
        ? locationMap.get(settings.didacticsLocationId)?.name ?? null
        : "Remote";
      badgeClass = "bg-indigo-50 text-indigo-800 border-indigo-200";
    } else if (val === SPECIAL_ASSIGNMENTS.ADMIN) {
      label = "ADMIN";
      sublabel = "Flexible";
      badgeClass = "bg-slate-200/80 text-slate-700 border-slate-300";
    } else if (val) {
      const clinic = clinicMap.get(val);
      if (clinic) {
        label = clinic.name;
        sublabel = clinic.locationId ? locationMap.get(clinic.locationId)?.name ?? null : "Remote";
        bgStyle = {
          backgroundColor: `${clinic.color}18`,
          borderColor: `${clinic.color}66`,
          color: clinic.color,
        };
        badgeClass = "border";
        if (resident.pgyLevel === 3) {
          const rIdx = resident.rankings.indexOf(clinic.id);
          if (rIdx >= 0) rankBadge = rIdx + 1;
        }
      } else {
        label = val;
        badgeClass = "bg-red-50 text-red-700 border-red-300";
      }
    }

    const ringClass = issueInfo?.hasError
      ? "ring-2 ring-red-500"
      : issueInfo?.hasWarning
        ? "ring-1 ring-amber-400"
        : "";

    const isDraggable = Boolean(val) && !isLocked && val !== SPECIAL_ASSIGNMENTS.DIDACTICS;
    const isValidDropTarget =
      Boolean(dragSource) &&
      !(dragSource!.residentId === resident.id && dragSource!.slotId === slot) &&
      dragSource!.pgyLevel === resident.pgyLevel &&
      !isLocked &&
      !(slot === DIDACTICS_SLOT && val === SPECIAL_ASSIGNMENTS.DIDACTICS);
    const isDraggingThis =
      dragSource?.residentId === resident.id && dragSource?.slotId === slot;
    const isOverThis =
      dragOverCell?.residentId === resident.id && dragOverCell?.slot === slot;
    const dropEval = dropEvaluations.get(`${resident.id}::${slot}`);

    let dragStateClass = ringClass;
    if (dragSource) {
      if (isDraggingThis) {
        dragStateClass = "opacity-40 ring-2 ring-slate-400";
      } else if (!isValidDropTarget) {
        dragStateClass = "opacity-40";
      } else if (dropEval?.status === "valid") {
        dragStateClass = isOverThis
          ? "ring-2 ring-emerald-600 bg-emerald-50/80 scale-[1.02]"
          : "ring-2 ring-emerald-400/80 bg-emerald-50/40";
      } else if (dropEval?.status === "warning") {
        dragStateClass = isOverThis
          ? "ring-2 ring-amber-500 bg-amber-50/80 scale-[1.02]"
          : "ring-2 ring-amber-400/80 bg-amber-50/40";
      } else if (dropEval?.status === "violation") {
        dragStateClass = isOverThis
          ? "ring-2 ring-red-500 border-dashed border-red-400 bg-red-50/60 scale-[1.02]"
          : "border-dashed border-red-300 bg-red-50/25 opacity-80";
      }
    }

    return (
      <td
        key={slot}
        className={`p-1 align-top border-r border-slate-200 relative ${
          slot.endsWith("_PM") ? "border-r-slate-300" : ""
        } ${isBlocked ? "bg-rose-50/40" : ""}`}
      >
        <div
          draggable={isDraggable}
          onDragStart={(e) => {
            if (!isDraggable || !val) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", JSON.stringify({ residentId: resident.id, slot }));
            setDragSource({
              residentId: resident.id,
              slotId: slot,
              assignmentId: val,
              pgyLevel: resident.pgyLevel,
            });
          }}
          onDragEnd={() => {
            setDragSource(null);
            setDragOverCell(null);
          }}
          onDragOver={(e) => {
            if (!isValidDropTarget) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!isOverThis) {
              setDragOverCell({ residentId: resident.id, slot });
            }
          }}
          onDragLeave={() => {
            if (isOverThis) {
              setDragOverCell(null);
            }
          }}
          onDrop={(e) => {
            if (!isValidDropTarget || !dragSource) return;
            e.preventDefault();
            onSwapCells(
              { residentId: dragSource.residentId, slot: dragSource.slotId },
              { residentId: resident.id, slot }
            );
            setDragSource(null);
            setDragOverCell(null);
          }}
          onClick={() => setEditingCell({ residentId: resident.id, slot })}
          title={
            issueInfo?.messages.join("\n") ||
            (isBlocked
              ? "Blocked slot"
              : isDraggable
                ? "Click to edit or drag to swap"
                : "Click to edit")
          }
          style={bgStyle}
          className={`group rounded-md border px-1.5 py-1.5 min-h-[54px] flex flex-col justify-between transition hover:brightness-95 ${
            isDraggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
          } ${dragStateClass} ${badgeClass}`}
        >
          <div className="flex items-start justify-between gap-1">
            <span className="text-[11px] font-semibold leading-tight line-clamp-2">{label}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleLock(resident.id, slot);
              }}
              title={isLocked ? "Unlock cell" : "Lock cell (preserve on Re-solve)"}
              className={`shrink-0 p-0.5 rounded transition ${
                isLocked
                  ? "text-slate-900 bg-white/80 shadow-xs"
                  : "opacity-0 group-hover:opacity-70 hover:opacity-100 text-slate-500"
              }`}
            >
              {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-1 mt-1">
            {sublabel ? (
              <span className="text-[10px] opacity-75 truncate flex items-center gap-0.5">
                <MapPin className="w-2.5 h-2.5 shrink-0" />
                {sublabel}
              </span>
            ) : (
              <span />
            )}
            {rankBadge !== null && (
              <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-white/90 text-slate-800 border border-slate-300 shrink-0">
                #{rankBadge}
              </span>
            )}
          </div>
        </div>
      </td>
    );
  };

  const renderSection = (title: string, badge: string, list: Resident[]) => (
    <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-sm text-slate-800">{title}</h3>
          <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-medium">
            {badge}
          </span>
        </div>
        <span className="text-xs text-slate-500">{list.length} resident(s)</span>
      </div>
      {list.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-400">
          No residents in this cohort. Add them in the Residents tab.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse table-fixed min-w-[1120px]">
            <thead>
              <tr className="bg-slate-50/70 border-b border-slate-200 text-[11px] text-slate-600">
                <th className="w-44 text-left px-3 py-2 font-semibold border-r border-slate-200">
                  Resident
                </th>
                {DAYS.map((day) => (
                  <th
                    key={day}
                    colSpan={2}
                    className="text-center py-1.5 font-semibold border-r border-slate-300"
                  >
                    {day}
                  </th>
                ))}
                <th className="w-36 text-left px-2 py-2 font-semibold">Metrics</th>
              </tr>
              <tr className="bg-slate-50/40 border-b border-slate-200 text-[10px] text-slate-500">
                <th className="border-r border-slate-200" />
                {ALL_SLOTS.map((slot) => (
                  <th
                    key={slot}
                    className={`py-1 font-medium border-r border-slate-200 ${
                      slot.endsWith("_PM") ? "border-r-slate-300" : ""
                    }`}
                  >
                    {slot.endsWith("_AM") ? "AM" : "PM"}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {list.map((resident) => {
                const m = report.residentMetrics[resident.id];
                return (
                  <tr key={resident.id} className="hover:bg-slate-50/50">
                    <td className="px-3 py-2 border-r border-slate-200 align-top">
                      <div className="font-medium text-xs text-slate-900">{resident.name}</div>
                      {resident.notes && (
                        <div
                          className="text-[10px] text-slate-500 mt-0.5 line-clamp-2"
                          title={resident.notes}
                        >
                          {resident.notes}
                        </div>
                      )}
                      {resident.pgyLevel === 3 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {CATEGORIES.map((cat) => (
                            <span
                              key={cat}
                              className="text-[9px] px-1 py-0.5 rounded bg-slate-100 text-slate-600"
                              title={`${cat} slots`}
                            >
                              {cat[0].toUpperCase()}:{m?.categoryCounts[cat] ?? 0}
                            </span>
                          ))}
                          {resident.adminSlots === 2 && (
                            <span
                              className="text-[9px] px-1 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium"
                              title="Designated for 2 ADMIN half-days (7 clinical slots)"
                            >
                              2 Admin
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    {ALL_SLOTS.map((slot) => renderCellContent(resident, slot))}
                    <td className="px-2 py-2 align-top text-[11px]">
                      {resident.pgyLevel === 3 && m ? (
                        <div className="space-y-1">
                          <div className="flex flex-wrap gap-1">
                            {m.matchedRanks.length > 0 ? (
                              m.matchedRanks.map((rank) => (
                                <span
                                  key={rank}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    rank <= 3
                                      ? "bg-emerald-100 text-emerald-800"
                                      : "bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  #{rank}
                                </span>
                              ))
                            ) : (
                              <span className="text-[10px] text-slate-400">No ranked picks</span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Travel:{" "}
                            <span
                              className={
                                m.travelDays.length > 0
                                  ? "text-amber-700 font-semibold"
                                  : "text-emerald-700 font-medium"
                              }
                            >
                              {m.travelDays.length === 0 ? "0" : m.travelDays.join(", ")}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-[10px] text-slate-400">
                          {m?.clinicalSlots ?? 0} clinical
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  // Editing modal for selected cell
  const editingResident = editingCell
    ? residents.find((r) => r.id === editingCell.residentId) ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          {report.isValid ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Valid Schedule (0 errors)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 font-medium">
              <AlertCircle className="w-3.5 h-3.5" />
              {report.errorCount} Error{report.errorCount === 1 ? "" : "s"}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
            <AlertTriangle className="w-3.5 h-3.5" />
            {report.warningCount} Warning{report.warningCount === 1 ? "" : "s"}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-medium">
            Objective Score: <strong>{report.totalObjectiveScore}</strong>
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowUtilization((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
            showUtilization
              ? "bg-slate-900 text-white border-slate-900"
              : "bg-white text-slate-700 border-slate-300 hover:bg-slate-50"
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5" />
          {showUtilization ? "Hide" : "Show"} Clinic Capacity Matrix
        </button>
      </div>

      {/* Live Drag Compatibility Status Bar */}
      {dragSource && (
        <div
          className={`px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-3 ${
            hoveredEvaluation?.status === "violation"
              ? "bg-red-50 border-red-200 text-red-800"
              : hoveredEvaluation?.status === "warning"
                ? "bg-amber-50 border-amber-200 text-amber-800"
                : hoveredEvaluation?.status === "valid"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-slate-100 border-slate-200 text-slate-700"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {hoveredEvaluation?.status === "violation" ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            ) : hoveredEvaluation?.status === "warning" ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            )}
            <span className="truncate">
              {dragOverCell && hoveredEvaluation ? (
                <>
                  <strong>{dragOverCell.slot.replace("_", " ")}</strong> —{" "}
                  {hoveredEvaluation.reasons.join(", ")}
                </>
              ) : (
                <>
                  Dragging{" "}
                  <strong>
                    {clinicMap.get(dragSource.assignmentId)?.name ?? dragSource.assignmentId}
                  </strong>{" "}
                  ({dragSource.slotId.replace("_", " ")}) — hover an unlocked PGY-
                  {dragSource.pgyLevel} cell to inspect compatibility
                </>
              )}
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-3 text-[11px] shrink-0 opacity-85">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400/70 border border-emerald-500" />
              Valid
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-400/70 border border-amber-500" />
              Warning
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-red-200 border border-dashed border-red-400" />
              Violation
            </span>
          </div>
        </div>
      )}

      {/* PGY-3 and PGY-4 Grids */}
      {renderSection("PGY-3 Outpatient Grid", "Auto-Solved", pgy3Residents)}
      {renderSection("PGY-4 Outpatient Grid", "Manual Only", pgy4Residents)}

      {/* Optional Clinic Capacity Utilization Matrix */}
      {showUtilization && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-sm text-slate-800">
            Clinic Capacity Utilization (Assigned / Max)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[900px]">
              <thead>
                <tr className="bg-slate-50/70 border-b border-slate-200 text-slate-600">
                  <th className="text-left px-3 py-2 font-semibold border-r border-slate-200 w-56">
                    Clinic
                  </th>
                  {ALL_SLOTS.map((slot) => (
                    <th key={slot} className="px-2 py-2 font-medium border-r border-slate-200">
                      {slot.replace("_", " ")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {clinics.map((clinic) => (
                  <tr key={clinic.id} className="hover:bg-slate-50">
                    <td className="px-3 py-1.5 border-r border-slate-200 font-medium flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: clinic.color }}
                      />
                      <span className="truncate">{clinic.name}</span>
                      <span className="text-[10px] text-slate-400 uppercase ml-auto">
                        {clinic.targetClass}
                      </span>
                    </td>
                    {ALL_SLOTS.map((slot) => {
                      const used = report.clinicUsage[clinic.id]?.[slot] ?? 0;
                      const cap = clinic.capacity[slot] ?? 0;
                      const over = used > cap;
                      return (
                        <td
                          key={slot}
                          className={`text-center px-2 py-1.5 border-r border-slate-200 ${
                            over
                              ? "bg-red-100 text-red-800 font-bold"
                              : cap === 0
                                ? "text-slate-300 bg-slate-50/50"
                                : used === cap
                                  ? "bg-emerald-50 text-emerald-800 font-semibold"
                                  : "text-slate-700"
                          }`}
                        >
                          {cap === 0 && used === 0 ? "—" : `${used}/${cap}`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Validation Issues Panel */}
      {report.issues.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-sm text-slate-800">
            Validation Details ({report.errorCount} Errors, {report.warningCount} Warnings)
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {report.issues.map((issue) => (
              <div key={issue.id} className="px-4 py-2 text-xs flex items-start gap-2">
                {issue.severity === "error" ? (
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 mr-2">
                    {issue.code}
                  </span>
                  <span className="text-slate-800">{issue.message}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Cell Assignment Modal */}
      {editingCell && editingResident && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setEditingCell(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h4 className="font-semibold text-sm text-slate-900">
                  {editingResident.name} — {editingCell.slot.replace("_", " ")}
                </h4>
                <p className="text-xs text-slate-500">
                  PGY-{editingResident.pgyLevel} • Select assignment
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 max-h-96 overflow-y-auto space-y-1.5">
              <div className="grid grid-cols-3 gap-1.5 mb-2">
                {[
                  { val: SPECIAL_ASSIGNMENTS.ADMIN, label: "ADMIN" },
                  { val: SPECIAL_ASSIGNMENTS.DIDACTICS, label: "DIDACTICS" },
                  { val: null, label: "Clear" },
                ].map((opt) => {
                  const current = grid[editingResident.id]?.[editingCell.slot] ?? null;
                  const active = current === opt.val;
                  return (
                    <button
                      key={String(opt.val)}
                      type="button"
                      onClick={() => {
                        onAssignCell(editingResident.id, editingCell.slot, opt.val);
                        setEditingCell(null);
                      }}
                      className={`px-2 py-1.5 rounded-lg text-xs font-medium border transition ${
                        active
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide pt-1">
                PGY-{editingResident.pgyLevel} Clinics
              </div>

              {clinics
                .filter((c) => c.targetClass === (editingResident.pgyLevel === 3 ? "pgy3" : "pgy4"))
                .map((clinic) => {
                  const cap = clinic.capacity[editingCell.slot] ?? 0;
                  const used = report.clinicUsage[clinic.id]?.[editingCell.slot] ?? 0;
                  const current = grid[editingResident.id]?.[editingCell.slot] ?? null;
                  const active = current === clinic.id;
                  const rankIdx = editingResident.rankings.indexOf(clinic.id);
                  const locName = clinic.locationId
                    ? locationMap.get(clinic.locationId)?.name ?? "Unknown"
                    : "Remote";

                  return (
                    <button
                      key={clinic.id}
                      type="button"
                      onClick={() => {
                        onAssignCell(editingResident.id, editingCell.slot, clinic.id);
                        setEditingCell(null);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between transition ${
                        active
                          ? "border-slate-900 bg-slate-50 ring-1 ring-slate-900"
                          : cap === 0
                            ? "border-slate-100 bg-slate-50/50 text-slate-400 hover:bg-slate-100"
                            : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: clinic.color }}
                        />
                        <div className="truncate">
                          <div className="font-medium text-slate-900 truncate flex items-center gap-1.5">
                            {clinic.name}
                            {rankIdx >= 0 && (
                              <span className="text-[10px] px-1 rounded bg-emerald-100 text-emerald-800 font-semibold">
                                #{rankIdx + 1}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {clinic.category ? `${clinic.category} • ` : ""}
                            {locName}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                          cap === 0
                            ? "bg-slate-100 text-slate-400"
                            : used >= cap && !active
                              ? "bg-red-50 text-red-700"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {used}/{cap}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
