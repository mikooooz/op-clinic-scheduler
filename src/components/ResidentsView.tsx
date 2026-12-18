import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  FileSpreadsheet,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  ALL_SLOTS,
  AppSettings,
  CATEGORIES,
  CATEGORY_LABELS,
  Category,
  Clinic,
  Location,
  PgyLevel,
  Resident,
  SlotId,
} from "../types";
import { uid } from "../utils/storage";
import { CsvImportModal } from "./CsvImportModal";
import { ParsedResidentImportRow } from "../utils/csvImport";

interface ResidentsViewProps {
  residents: Resident[];
  clinics: Clinic[];
  locations: Location[];
  settings: AppSettings;
  focusResidentId?: string | null;
  onChangeResidents: (next: Resident[]) => void;
}

export const ResidentsView: React.FC<ResidentsViewProps> = ({
  residents,
  clinics,
  locations,
  settings,
  focusResidentId,
  onChangeResidents,
}) => {
  const [selectedId, setSelectedId] = useState<string>(focusResidentId ?? residents[0]?.id ?? "");
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    if (focusResidentId && residents.some((r) => r.id === focusResidentId)) {
      setSelectedId(focusResidentId);
    }
  }, [focusResidentId, residents]);

  const selected = useMemo(
    () => residents.find((r) => r.id === selectedId) ?? residents[0] ?? null,
    [residents, selectedId]
  );

  const pgy3Clinics = useMemo(() => clinics.filter((c) => c.targetClass === "pgy3"), [clinics]);
  const electives = useMemo(() => pgy3Clinics.filter((c) => c.isElective), [pgy3Clinics]);

  const pgy3Count = residents.filter((r) => r.pgyLevel === 3).length;
  const pgy4Count = residents.filter((r) => r.pgyLevel === 4).length;

  const updateResident = (id: string, updater: (r: Resident) => Resident) => {
    onChangeResidents(residents.map((r) => (r.id === id ? updater(r) : r)));
  };

  const addResident = (pgyLevel: PgyLevel) => {
    const newRes: Resident = {
      id: uid(`r${pgyLevel}`),
      name: `New PGY-${pgyLevel} Resident`,
      pgyLevel,
      rankings: [],
      excludedLocationIds: [],
      excludedClinicIds: [],
      blockedSlots: [],
      notes: "",
      locks: pgyLevel === 3 ? { Wed_AM: "DIDACTICS" } : {},
    };
    onChangeResidents([...residents, newRes]);
    setSelectedId(newRes.id);
  };

  const deleteResident = (id: string) => {
    const next = residents.filter((r) => r.id !== id);
    onChangeResidents(next);
    if (selectedId === id) setSelectedId(next[0]?.id ?? "");
  };

  const handleImportApply = (rows: ParsedResidentImportRow[]) => {
    const next = [...residents];
    for (const row of rows) {
      if (row.matchedResidentId) {
        const idx = next.findIndex((r) => r.id === row.matchedResidentId);
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            rankings: row.rankings.length > 0 ? row.rankings : next[idx].rankings,
            excludedLocationIds: row.excludedLocationIds,
            excludedClinicIds: row.excludedClinicIds,
            blockedSlots: row.blockedSlots,
            notes: row.notes || next[idx].notes,
          };
        }
      } else {
        const currentPgy3 = next.filter((r) => r.pgyLevel === 3).length;
        if (currentPgy3 < 8) {
          next.push({
            id: uid("r3"),
            name: row.residentName,
            pgyLevel: 3,
            rankings: row.rankings,
            excludedLocationIds: row.excludedLocationIds,
            excludedClinicIds: row.excludedClinicIds,
            blockedSlots: row.blockedSlots,
            notes: row.notes,
            locks: { Wed_AM: "DIDACTICS" },
          });
        }
      }
    }
    onChangeResidents(next);
  };

  const moveRank = (resident: Resident, idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= resident.rankings.length) return;
    const next = [...resident.rankings];
    [next[idx], next[target]] = [next[target], next[idx]];
    updateResident(resident.id, (r) => ({ ...r, rankings: next }));
  };

  const toggleItem = <T extends string>(arr: T[], item: T): T[] =>
    arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];

  const toggleQuotaOverride = (resident: Resident, cat: Category, enabled: boolean) => {
    updateResident(resident.id, (r) => {
      const nextOverride = { ...(r.quotaOverride ?? {}) };
      if (enabled) {
        nextOverride[cat] = { ...settings.quotas[cat] };
      } else {
        delete nextOverride[cat];
      }
      return {
        ...r,
        quotaOverride: Object.keys(nextOverride).length > 0 ? nextOverride : undefined,
      };
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Sidebar: Resident List */}
      <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden flex flex-col">
        <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-800">
            Residents ({pgy3Count}/8 PGY-3, {pgy4Count}/8 PGY-4)
          </div>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Paste CSV
          </button>
        </div>

        <div className="p-2 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            disabled={pgy3Count >= 8}
            onClick={() => addResident(3)}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            Add PGY-3
          </button>
          <button
            type="button"
            disabled={pgy4Count >= 8}
            onClick={() => addResident(4)}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            Add PGY-4
          </button>
        </div>

        <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
          {residents.map((res) => (
            <button
              key={res.id}
              type="button"
              onClick={() => setSelectedId(res.id)}
              className={`w-full text-left px-3 py-2.5 flex items-center justify-between transition ${
                selected?.id === res.id ? "bg-blue-50/70" : "hover:bg-slate-50"
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">{res.name}</div>
                <div className="text-[11px] text-slate-500">
                  PGY-{res.pgyLevel}
                  {res.pgyLevel === 3 && ` • ${res.rankings.length} ranked`}
                  {res.pgyLevel === 3 && res.adminSlots === 2 && " • 2 admin"}
                  {res.blockedSlots.length > 0 && ` • ${res.blockedSlots.length} blocked`}
                </div>
              </div>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                  res.pgyLevel === 3
                    ? "bg-blue-100 text-blue-800"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                PGY-{res.pgyLevel}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Right Detail Panel */}
      <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-xs p-5">
        {!selected ? (
          <div className="text-center py-16 text-sm text-slate-400">
            Select or add a resident to configure their preferences.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3 flex-1 min-w-[220px]">
                <input
                  type="text"
                  value={selected.name}
                  onChange={(e) =>
                    updateResident(selected.id, (r) => ({ ...r, name: e.target.value }))
                  }
                  className="text-base font-semibold text-slate-900 px-2.5 py-1 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 flex-1"
                />
                <select
                  value={selected.pgyLevel}
                  onChange={(e) =>
                    updateResident(selected.id, (r) => ({
                      ...r,
                      pgyLevel: Number(e.target.value) as PgyLevel,
                    }))
                  }
                  className="text-xs px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value={3}>PGY-3 (Auto-Solved)</option>
                  <option value={4}>PGY-4 (Manual Only)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => deleteResident(selected.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 border border-red-200"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>

            {/* Notes */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Survey Notes / Edge-Case Reminders
              </label>
              <textarea
                rows={2}
                value={selected.notes ?? ""}
                onChange={(e) =>
                  updateResident(selected.id, (r) => ({ ...r, notes: e.target.value }))
                }
                placeholder="Free-text notes from resident survey..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {selected.pgyLevel === 3 ? (
              <>
                {/* Elective Rankings */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-semibold text-slate-700">
                      Elective Rankings (Ordered #1 = Top Choice)
                    </label>
                    <select
                      value=""
                      onChange={(e) => {
                        const cid = e.target.value;
                        if (!cid || selected.rankings.includes(cid)) return;
                        updateResident(selected.id, (r) => ({
                          ...r,
                          rankings: [...r.rankings, cid],
                        }));
                      }}
                      className="text-xs px-2 py-1 border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">+ Add elective to ranking...</option>
                      {electives
                        .filter((c) => !selected.rankings.includes(c.id))
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  {selected.rankings.length === 0 ? (
                    <div className="text-xs text-slate-400 italic p-3 border border-dashed border-slate-200 rounded-lg">
                      No electives ranked yet.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {selected.rankings.map((cid, idx) => {
                        const clinic = pgy3Clinics.find((c) => c.id === cid);
                        const score = settings.weights.rankScores[idx] ?? 0;
                        return (
                          <div
                            key={cid}
                            className="flex items-center justify-between px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-500 w-6">
                                #{idx + 1}
                              </span>
                              <span
                                className="w-2.5 h-2.5 rounded-full"
                                style={{ backgroundColor: clinic?.color ?? "#94a3b8" }}
                              />
                              <span className="font-medium text-slate-800">
                                {clinic?.name ?? cid}
                              </span>
                              <span className="text-[10px] text-slate-500">({score} pts)</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveRank(selected, idx, -1)}
                                className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === selected.rankings.length - 1}
                                onClick={() => moveRank(selected, idx, 1)}
                                className="p-1 rounded hover:bg-slate-200 disabled:opacity-30"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateResident(selected.id, (r) => ({
                                    ...r,
                                    rankings: r.rankings.filter((x) => x !== cid),
                                  }))
                                }
                                className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Exclusions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2">
                      Excluded Locations
                    </label>
                    <div className="space-y-1.5">
                      {locations.map((loc) => (
                        <label key={loc.id} className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={selected.excludedLocationIds.includes(loc.id)}
                            onChange={() =>
                              updateResident(selected.id, (r) => ({
                                ...r,
                                excludedLocationIds: toggleItem(r.excludedLocationIds, loc.id),
                              }))
                            }
                            className="rounded border-slate-300"
                          />
                          {loc.name}
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-2">
                      Excluded Clinics
                    </label>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {pgy3Clinics.map((c) => (
                        <label key={c.id} className="flex items-center gap-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={selected.excludedClinicIds.includes(c.id)}
                            onChange={() =>
                              updateResident(selected.id, (r) => ({
                                ...r,
                                excludedClinicIds: toggleItem(r.excludedClinicIds, c.id),
                              }))
                            }
                            className="rounded border-slate-300"
                          />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Admin Half-Days */}
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      Admin Half-Days
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Standard PGY-3 residents have 1 ADMIN half-day (8 clinical). Designated residents have 2 ADMIN half-days (7 clinical).
                    </p>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        updateResident(selected.id, (r) => ({ ...r, adminSlots: undefined }))
                      }
                      className={`px-2.5 py-1 rounded-md font-medium transition ${
                        selected.adminSlots !== 2
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      1 (Standard)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateResident(selected.id, (r) => ({ ...r, adminSlots: 2 }))
                      }
                      className={`px-2.5 py-1 rounded-md font-medium transition ${
                        selected.adminSlots === 2
                          ? "bg-blue-600 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      2 (Designated)
                    </button>
                  </div>
                </div>

                {/* Blocked Slots */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    Blocked Slots (No clinical assignment; ADMIN/DIDACTICS allowed)
                  </label>
                  <div className="grid grid-cols-5 gap-1.5">
                    {ALL_SLOTS.map((slot) => {
                      const active = selected.blockedSlots.includes(slot);
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() =>
                            updateResident(selected.id, (r) => ({
                              ...r,
                              blockedSlots: toggleItem<SlotId>(r.blockedSlots, slot),
                            }))
                          }
                          className={`px-2 py-1.5 rounded-lg text-xs font-medium border transition ${
                            active
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          {slot.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Per-Resident Quota Overrides */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-2">
                    Per-Resident Quota Overrides (Optional)
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CATEGORIES.map((cat) => {
                      const override = selected.quotaOverride?.[cat];
                      const effective = override ?? settings.quotas[cat];
                      return (
                        <div
                          key={cat}
                          className={`p-2.5 rounded-lg border text-xs ${
                            override
                              ? "border-blue-300 bg-blue-50/40"
                              : "border-slate-200 bg-slate-50/50"
                          }`}
                        >
                          <label className="flex items-center justify-between font-medium text-slate-700 mb-2">
                            <span>{CATEGORY_LABELS[cat]}</span>
                            <input
                              type="checkbox"
                              checked={Boolean(override)}
                              onChange={(e) => toggleQuotaOverride(selected, cat, e.target.checked)}
                            />
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              max={8}
                              disabled={!override}
                              value={effective.min}
                              onChange={(e) =>
                                updateResident(selected.id, (r) => ({
                                  ...r,
                                  quotaOverride: {
                                    ...(r.quotaOverride ?? {}),
                                    [cat]: { ...effective, min: Number(e.target.value) },
                                  },
                                }))
                              }
                              className="w-12 px-1.5 py-1 border border-slate-300 rounded bg-white disabled:bg-slate-100 text-center"
                            />
                            <span className="text-slate-400">–</span>
                            <input
                              type="number"
                              min={0}
                              max={8}
                              disabled={!override}
                              value={effective.max}
                              onChange={(e) =>
                                updateResident(selected.id, (r) => ({
                                  ...r,
                                  quotaOverride: {
                                    ...(r.quotaOverride ?? {}),
                                    [cat]: { ...effective, max: Number(e.target.value) },
                                  },
                                }))
                              }
                              className="w-12 px-1.5 py-1 border border-slate-300 rounded bg-white disabled:bg-slate-100 text-center"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
                PGY-4 residents are scheduled manually in the Schedule Grid tab and are not altered by
                the PGY-3 auto-solver.
              </div>
            )}
          </div>
        )}
      </div>

      <CsvImportModal
        open={importOpen}
        residents={residents}
        clinics={clinics}
        locations={locations}
        onClose={() => setImportOpen(false)}
        onApply={handleImportApply}
      />
    </div>
  );
};
