import React, { useState } from "react";
import { MapPin, Plus, Trash2 } from "lucide-react";
import {
  ALL_SLOTS,
  CATEGORIES,
  CATEGORY_LABELS,
  Category,
  Clinic,
  Location,
  SlotId,
} from "../types";
import { uid } from "../utils/storage";

interface ClinicsLocationsViewProps {
  locations: Location[];
  clinics: Clinic[];
  onChangeLocations: (next: Location[]) => void;
  onChangeClinics: (next: Clinic[]) => void;
}

const COLOR_SWATCHES = [
  "#2563eb",
  "#0284c7",
  "#16a34a",
  "#059669",
  "#9333ea",
  "#db2777",
  "#e11d48",
  "#ea580c",
  "#d97706",
  "#475569",
  "#0f766e",
  "#6366f1",
];

export const ClinicsLocationsView: React.FC<ClinicsLocationsViewProps> = ({
  locations,
  clinics,
  onChangeLocations,
  onChangeClinics,
}) => {
  const [newLocName, setNewLocName] = useState("");
  const [filterClass, setFilterClass] = useState<"all" | "pgy3" | "pgy4">("all");

  const addLocation = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLocName.trim();
    if (!trimmed) return;
    onChangeLocations([...locations, { id: uid("loc"), name: trimmed }]);
    setNewLocName("");
  };

  const deleteLocation = (id: string) => {
    onChangeLocations(locations.filter((l) => l.id !== id));
    onChangeClinics(
      clinics.map((c) => (c.locationId === id ? { ...c, locationId: null } : c))
    );
  };

  const addClinic = (targetClass: "pgy3" | "pgy4") => {
    const color = COLOR_SWATCHES[clinics.length % COLOR_SWATCHES.length];
    const next: Clinic = {
      id: uid(targetClass === "pgy3" ? "c" : "c4"),
      name: `New ${targetClass.toUpperCase()} Clinic`,
      targetClass,
      category: targetClass === "pgy3" ? "specialty" : undefined,
      locationId: locations[0]?.id ?? null,
      color,
      isElective: targetClass === "pgy3",
      capacity: { Mon_AM: 2, Thu_PM: 2 },
    };
    onChangeClinics([...clinics, next]);
  };

  const updateClinic = (id: string, updater: (c: Clinic) => Clinic) => {
    onChangeClinics(clinics.map((c) => (c.id === id ? updater(c) : c)));
  };

  const setCapacity = (clinic: Clinic, slot: SlotId, rawVal: string) => {
    const num = Math.max(0, Math.min(20, parseInt(rawVal, 10) || 0));
    const nextCap = { ...clinic.capacity };
    if (num === 0) delete nextCap[slot];
    else nextCap[slot] = num;
    updateClinic(clinic.id, (c) => ({ ...c, capacity: nextCap }));
  };

  const visibleClinics = clinics.filter((c) =>
    filterClass === "all" ? true : c.targetClass === filterClass
  );

  return (
    <div className="space-y-5">
      {/* Shared Locations Registry */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-slate-700" />
            <h3 className="font-semibold text-sm text-slate-900">Shared Locations Registry</h3>
          </div>
          <span className="text-xs text-slate-500">
            Used for travel penalties & resident location exclusions
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {locations.map((loc) => (
            <div
              key={loc.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs"
            >
              <input
                type="text"
                value={loc.name}
                onChange={(e) =>
                  onChangeLocations(
                    locations.map((l) => (l.id === loc.id ? { ...l, name: e.target.value } : l))
                  )
                }
                className="bg-transparent font-medium text-slate-800 w-36 focus:outline-none focus:bg-white focus:px-1 rounded"
              />
              <button
                type="button"
                onClick={() => deleteLocation(loc.id)}
                title="Delete location"
                className="text-slate-400 hover:text-red-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={addLocation} className="flex gap-2 max-w-sm">
          <input
            type="text"
            value={newLocName}
            onChange={(e) => setNewLocName(e.target.value)}
            placeholder="Add new physical site (e.g., West Annex)"
            className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Site
          </button>
        </form>
      </div>

      {/* Clinics Editor */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-sm text-slate-900">
              Clinics & Slot Capacities ({visibleClinics.length})
            </h3>
            <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
              {(["all", "pgy3", "pgy4"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterClass(tab)}
                  className={`px-2.5 py-0.5 rounded-md font-medium uppercase ${
                    filterClass === tab ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => addClinic("pgy3")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" />
              Add PGY-3 Clinic
            </button>
            <button
              type="button"
              onClick={() => addClinic("pgy4")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-medium hover:bg-slate-900"
            >
              <Plus className="w-3.5 h-3.5" />
              Add PGY-4 Clinic
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {visibleClinics.map((clinic) => (
            <div key={clinic.id} className="p-4 space-y-3 hover:bg-slate-50/40">
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="color"
                  value={clinic.color}
                  onChange={(e) =>
                    updateClinic(clinic.id, (c) => ({ ...c, color: e.target.value }))
                  }
                  className="w-7 h-7 rounded cursor-pointer border border-slate-300"
                  title="Badge color"
                />
                <input
                  type="text"
                  value={clinic.name}
                  onChange={(e) =>
                    updateClinic(clinic.id, (c) => ({ ...c, name: e.target.value }))
                  }
                  className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                <span
                  className={`text-[10px] font-bold uppercase px-2 py-1 rounded ${
                    clinic.targetClass === "pgy3"
                      ? "bg-blue-100 text-blue-800"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {clinic.targetClass}
                </span>

                {clinic.targetClass === "pgy3" && (
                  <select
                    value={clinic.category ?? "adult"}
                    onChange={(e) =>
                      updateClinic(clinic.id, (c) => ({
                        ...c,
                        category: e.target.value as Category,
                      }))
                    }
                    className="text-xs px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  value={clinic.locationId ?? ""}
                  onChange={(e) =>
                    updateClinic(clinic.id, (c) => ({
                      ...c,
                      locationId: e.target.value || null,
                    }))
                  }
                  className="text-xs px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Remote / Flexible (no travel)</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>

                {clinic.targetClass === "pgy3" && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 ml-1">
                    <input
                      type="checkbox"
                      checked={clinic.isElective}
                      onChange={(e) =>
                        updateClinic(clinic.id, (c) => ({ ...c, isElective: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                    Rankable Elective
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => onChangeClinics(clinics.filter((c) => c.id !== clinic.id))}
                  className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                  title="Delete clinic"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {/* 10-slot capacity inputs */}
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                {ALL_SLOTS.map((slot) => {
                  const cap = clinic.capacity[slot] ?? 0;
                  return (
                    <div
                      key={slot}
                      className={`p-1.5 rounded-lg border text-center ${
                        cap > 0 ? "border-blue-200 bg-blue-50/40" : "border-slate-200 bg-slate-50/50"
                      }`}
                    >
                      <div className="text-[10px] font-medium text-slate-500 mb-1">
                        {slot.replace("_", " ")}
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={cap}
                        onChange={(e) => setCapacity(clinic, slot, e.target.value)}
                        className="w-full text-center text-xs font-semibold bg-white border border-slate-300 rounded py-0.5"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
