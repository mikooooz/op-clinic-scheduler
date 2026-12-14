import React from "react";
import { Plus, Trash2, Sliders, Link2 } from "lucide-react";
import {
  AppSettings,
  CATEGORIES,
  CATEGORY_LABELS,
  Clinic,
  DAYS,
  Day,
  Location,
} from "../types";
import { uid } from "../utils/storage";
import { DEFAULT_WEIGHTS } from "../data/seed";

interface SettingsViewProps {
  settings: AppSettings;
  locations: Location[];
  clinics: Clinic[];
  onChangeSettings: (next: AppSettings) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  locations,
  clinics,
  onChangeSettings,
}) => {
  const pgy3Clinics = clinics.filter((c) => c.targetClass === "pgy3");
  const minSum = CATEGORIES.reduce((acc, c) => acc + settings.quotas[c].min, 0);
  const maxSum = CATEGORIES.reduce((acc, c) => acc + settings.quotas[c].max, 0);

  const addSameDayPair = () => {
    if (pgy3Clinics.length < 2) return;
    onChangeSettings({
      ...settings,
      sameDayPairs: [
        ...settings.sameDayPairs,
        {
          id: uid("pair"),
          day: "Thu",
          amClinicId: pgy3Clinics[0].id,
          pmClinicId: pgy3Clinics[1].id,
        },
      ],
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Didactics Location & Category Quotas */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-5">
        <div>
          <h3 className="font-semibold text-sm text-slate-900 mb-1">
            Didactics Location (Wed AM)
          </h3>
          <p className="text-xs text-slate-500 mb-2">
            Used to compute midday travel penalty between Wed AM Didactics and Wed PM clinic.
          </p>
          <select
            value={settings.didacticsLocationId ?? ""}
            onChange={(e) =>
              onChangeSettings({
                ...settings,
                didacticsLocationId: e.target.value || null,
              })
            }
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="">Remote / Flexible (no travel penalty)</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>
        </div>

        <div className="pt-4 border-t border-slate-200">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="font-semibold text-sm text-slate-900">
                PGY-3 Category Quotas (Clinical Slots = 8)
              </h3>
              <p className="text-xs text-slate-500">
                10 half-days = 1 Wed AM Didactics + 1 Admin + 8 Clinical slots.
              </p>
            </div>
            <span
              className={`text-xs font-semibold px-2 py-1 rounded ${
                minSum <= 8 && maxSum >= 8
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-red-50 text-red-700"
              }`}
            >
              Sum range: {minSum}–{maxSum}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 mt-3">
            {CATEGORIES.map((cat) => {
              const range = settings.quotas[cat];
              return (
                <div key={cat} className="p-3 rounded-lg border border-slate-200 bg-slate-50/50">
                  <div className="text-xs font-semibold text-slate-800 mb-2">
                    {CATEGORY_LABELS[cat]}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <label className="flex items-center gap-1">
                      <span className="text-slate-500">Min</span>
                      <input
                        type="number"
                        min={0}
                        max={8}
                        value={range.min}
                        onChange={(e) =>
                          onChangeSettings({
                            ...settings,
                            quotas: {
                              ...settings.quotas,
                              [cat]: { ...range, min: Math.max(0, Number(e.target.value)) },
                            },
                          })
                        }
                        className="w-14 px-2 py-1 border border-slate-300 rounded bg-white text-center"
                      />
                    </label>
                    <label className="flex items-center gap-1">
                      <span className="text-slate-500">Max</span>
                      <input
                        type="number"
                        min={0}
                        max={8}
                        value={range.max}
                        onChange={(e) =>
                          onChangeSettings({
                            ...settings,
                            quotas: {
                              ...settings.quotas,
                              [cat]: { ...range, max: Math.max(0, Number(e.target.value)) },
                            },
                          })
                        }
                        className="w-14 px-2 py-1 border border-slate-300 rounded bg-white text-center"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Same-Day Pairs */}
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-slate-700" />
              <h3 className="font-semibold text-sm text-slate-900">Same-Day Linked Pairs</h3>
            </div>
            <button
              type="button"
              onClick={addSameDayPair}
              disabled={pgy3Clinics.length < 2}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Pair
            </button>
          </div>

          {settings.sameDayPairs.length === 0 ? (
            <div className="text-xs text-slate-400 italic">No same-day pairs configured.</div>
          ) : (
            <div className="space-y-2">
              {settings.sameDayPairs.map((pair) => (
                <div
                  key={pair.id}
                  className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-wrap items-center gap-2 text-xs"
                >
                  <select
                    value={pair.day}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        sameDayPairs: settings.sameDayPairs.map((p) =>
                          p.id === pair.id ? { ...p, day: e.target.value as Day } : p
                        ),
                      })
                    }
                    className="px-2 py-1 border border-slate-300 rounded bg-white font-medium"
                  >
                    {DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>

                  <select
                    value={pair.amClinicId}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        sameDayPairs: settings.sameDayPairs.map((p) =>
                          p.id === pair.id ? { ...p, amClinicId: e.target.value } : p
                        ),
                      })
                    }
                    className="flex-1 min-w-[130px] px-2 py-1 border border-slate-300 rounded bg-white"
                  >
                    {pgy3Clinics.map((c) => (
                      <option key={c.id} value={c.id}>
                        AM: {c.name}
                      </option>
                    ))}
                  </select>

                  <span className="text-slate-400">↔</span>

                  <select
                    value={pair.pmClinicId}
                    onChange={(e) =>
                      onChangeSettings({
                        ...settings,
                        sameDayPairs: settings.sameDayPairs.map((p) =>
                          p.id === pair.id ? { ...p, pmClinicId: e.target.value } : p
                        ),
                      })
                    }
                    className="flex-1 min-w-[130px] px-2 py-1 border border-slate-300 rounded bg-white"
                  >
                    {pgy3Clinics.map((c) => (
                      <option key={c.id} value={c.id}>
                        PM: {c.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      onChangeSettings({
                        ...settings,
                        sameDayPairs: settings.sameDayPairs.filter((p) => p.id !== pair.id),
                      })
                    }
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Solver Weights */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-slate-700" />
            <h3 className="font-semibold text-sm text-slate-900">MILP Objective Weights</h3>
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeSettings({
                ...settings,
                weights: { ...DEFAULT_WEIGHTS, rankScores: [...DEFAULT_WEIGHTS.rankScores] },
              })
            }
            className="text-xs text-blue-600 hover:underline font-medium"
          >
            Reset defaults
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-slate-800">Non-Adult Repeat Penalty</div>
              <div className="text-slate-500">Penalizes assigning the same non-adult clinic twice</div>
            </div>
            <input
              type="number"
              min={0}
              value={settings.weights.nonAdultRepeatPenalty}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  weights: {
                    ...settings.weights,
                    nonAdultRepeatPenalty: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg text-right font-mono"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-slate-800">Midday Travel Penalty</div>
              <div className="text-slate-500">
                Penalizes switching physical sites between AM and PM on the same day
              </div>
            </div>
            <input
              type="number"
              min={0}
              value={settings.weights.travelPenalty}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  weights: {
                    ...settings.weights,
                    travelPenalty: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg text-right font-mono"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-slate-800">Fairness Floor Penalty</div>
              <div className="text-slate-500">
                Penalizes a resident receiving 0 of their top-3 ranked electives
              </div>
            </div>
            <input
              type="number"
              min={0}
              value={settings.weights.fairnessFloorPenalty}
              onChange={(e) =>
                onChangeSettings({
                  ...settings,
                  weights: {
                    ...settings.weights,
                    fairnessFloorPenalty: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-24 px-2.5 py-1.5 border border-slate-300 rounded-lg text-right font-mono"
            />
          </div>

          <div className="pt-3 border-t border-slate-200">
            <div className="font-semibold text-slate-800 mb-2">
              Elective Preference Rank Scores (#1 .. #{settings.weights.rankScores.length})
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
              {settings.weights.rankScores.map((score, idx) => (
                <div key={idx} className="text-center">
                  <div className="text-[10px] font-semibold text-slate-500 mb-1">#{idx + 1}</div>
                  <input
                    type="number"
                    min={0}
                    value={score}
                    onChange={(e) => {
                      const nextScores = [...settings.weights.rankScores];
                      nextScores[idx] = Number(e.target.value) || 0;
                      onChangeSettings({
                        ...settings,
                        weights: { ...settings.weights, rankScores: nextScores },
                      });
                    }}
                    className="w-full px-1.5 py-1 border border-slate-300 rounded text-center font-mono"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
