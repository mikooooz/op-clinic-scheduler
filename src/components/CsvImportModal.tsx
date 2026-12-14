import React, { useMemo, useState } from "react";
import { AlertTriangle, Check, FileSpreadsheet, X } from "lucide-react";
import { Clinic, Location, Resident } from "../types";
import { ParsedResidentImportRow, parseResidentSpreadsheet } from "../utils/csvImport";

interface CsvImportModalProps {
  open: boolean;
  residents: Resident[];
  clinics: Clinic[];
  locations: Location[];
  onClose: () => void;
  onApply: (rows: ParsedResidentImportRow[]) => void;
}

const SAMPLE_TSV = `Resident\tRankings\tExcluded Locations\tExcluded Clinics\tBlocked Slots\tNotes
Dr. Maya Patel\tWomen's / Perinatal; CBT / Psychodynamic; Child & Adolescent General\t\t\t\tUpdated from survey
Dr. Jordan Chen\tGeriatrics Assessment; VA Adult Outpatient; Addiction Medicine\t\t\tFri_PM\tRequested Fri PM off`;

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  residents,
  clinics,
  locations,
  onClose,
  onApply,
}) => {
  const [rawText, setRawText] = useState("");

  const parsed = useMemo(
    () => parseResidentSpreadsheet(rawText, residents, clinics, locations),
    [rawText, residents, clinics, locations]
  );

  const clinicMap = useMemo(() => new Map(clinics.map((c) => [c.id, c.name])), [clinics]);
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-slate-700" />
            <h3 className="font-semibold text-sm text-slate-900">
              CSV / Spreadsheet Paste Importer
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-slate-200 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          <div className="text-xs text-slate-600 space-y-1">
            <p>
              Paste rows directly from Google Sheets / Excel (tab-separated) or CSV. Columns can use
              headers (<code>Resident</code>, <code>Rankings</code> or <code>Rank 1, Rank 2...</code>
              , <code>Excluded Locations</code>, <code>Excluded Clinics</code>,{" "}
              <code>Blocked Slots</code>, <code>Notes</code>).
            </p>
            <button
              type="button"
              onClick={() => setRawText(SAMPLE_TSV)}
              className="text-blue-600 hover:underline font-medium"
            >
              Load example spreadsheet paste
            </button>
          </div>

          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={6}
            placeholder="Paste tab-separated or comma-separated rows here..."
            className="w-full p-3 font-mono text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          {parsed.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Preview ({parsed.length} row{parsed.length === 1 ? "" : "s"})
              </div>
              <div className="border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-left">
                      <th className="px-3 py-2">Resident</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Rankings</th>
                      <th className="px-3 py-2">Exclusions / Blocked</th>
                      <th className="px-3 py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsed.map((row) => (
                      <tr key={row.rowIndex} className="align-top">
                        <td className="px-3 py-2 font-medium text-slate-900">{row.residentName}</td>
                        <td className="px-3 py-2">
                          {row.matchedResidentId ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                              <Check className="w-3 h-3" />
                              Update
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                              New PGY-3
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {row.rankings.length > 0 ? (
                            <ol className="list-decimal list-inside space-y-0.5">
                              {row.rankings.map((cid) => (
                                <li key={cid}>{clinicMap.get(cid) ?? cid}</li>
                              ))}
                            </ol>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 space-y-1">
                          {row.excludedLocationIds.length > 0 && (
                            <div>
                              <span className="text-slate-500">Locs: </span>
                              {row.excludedLocationIds.map((id) => locationMap.get(id) ?? id).join(", ")}
                            </div>
                          )}
                          {row.excludedClinicIds.length > 0 && (
                            <div>
                              <span className="text-slate-500">Clinics: </span>
                              {row.excludedClinicIds.map((id) => clinicMap.get(id) ?? id).join(", ")}
                            </div>
                          )}
                          {row.blockedSlots.length > 0 && (
                            <div>
                              <span className="text-slate-500">Blocked: </span>
                              {row.blockedSlots.join(", ")}
                            </div>
                          )}
                          {row.warnings.map((w, idx) => (
                            <div key={idx} className="text-amber-700 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {w}
                            </div>
                          ))}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{row.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={parsed.length === 0}
            onClick={() => {
              onApply(parsed);
              setRawText("");
              onClose();
            }}
            className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
          >
            Apply {parsed.length} Row{parsed.length === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </div>
  );
};
