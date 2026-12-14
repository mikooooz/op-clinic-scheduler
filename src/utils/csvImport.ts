import { ALL_SLOTS, Clinic, Location, Resident, SlotId } from "../types";

export interface ParsedResidentImportRow {
  rowIndex: number;
  residentName: string;
  matchedResidentId: string | null;
  rankings: string[];
  excludedLocationIds: string[];
  excludedClinicIds: string[];
  blockedSlots: SlotId[];
  notes: string;
  warnings: string[];
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function splitMultiValue(cell: string): string[] {
  if (!cell.trim()) return [];
  return cell
    .split(/[;|,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeSlot(token: string): SlotId | null {
  const cleaned = token.trim().replace(/\s+/g, "_").toLowerCase();
  for (const slot of ALL_SLOTS) {
    if (slot.toLowerCase() === cleaned) return slot;
  }
  return null;
}

function matchClinic(token: string, clinics: Clinic[]): Clinic | null {
  const t = token.trim().toLowerCase();
  return (
    clinics.find((c) => c.id.toLowerCase() === t) ??
    clinics.find((c) => c.name.toLowerCase() === t) ??
    clinics.find((c) => c.name.toLowerCase().includes(t) && t.length >= 3) ??
    null
  );
}

function matchLocation(token: string, locations: Location[]): Location | null {
  const t = token.trim().toLowerCase();
  return (
    locations.find((l) => l.id.toLowerCase() === t) ??
    locations.find((l) => l.name.toLowerCase() === t) ??
    locations.find((l) => l.name.toLowerCase().includes(t) && t.length >= 2) ??
    null
  );
}

/**
 * Parses CSV or TSV (spreadsheet paste) into resident preference updates.
 * Expected columns (header optional):
 *   Name | Rankings (semicolon/comma separated, or Rank 1, Rank 2...) | Excluded Locations | Excluded Clinics | Blocked Slots | Notes
 *
 * Also auto-detects headers if present (e.g. "Resident", "Rank 1", "Rank 2", "Excluded Locations", "Excluded Clinics", "Blocked Slots", "Notes").
 */
export function parseResidentSpreadsheet(
  text: string,
  residents: Resident[],
  clinics: Clinic[],
  locations: Location[]
): ParsedResidentImportRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const delimiter = lines[0].includes("\t") ? "\t" : ",";
  const firstRow = splitDelimitedLine(lines[0], delimiter);

  const lowerFirst = firstRow.map((h) => h.toLowerCase());
  const hasHeader = lowerFirst.some(
    (h) =>
      h.includes("name") ||
      h.includes("resident") ||
      h.includes("rank") ||
      h.includes("exclud") ||
      h.includes("block") ||
      h.includes("note")
  );

  let nameCol = 0;
  let rankCols: number[] = [];
  let exclLocCol = -1;
  let exclClinicCol = -1;
  let blockedCol = -1;
  let notesCol = -1;

  if (hasHeader) {
    lowerFirst.forEach((h, idx) => {
      if (h.includes("name") || h.includes("resident")) nameCol = idx;
      else if (h.includes("rank") || h.includes("choice") || h.includes("elective") || h.includes("pref")) {
        rankCols.push(idx);
      } else if (h.includes("excl") && h.includes("loc")) exclLocCol = idx;
      else if (h.includes("excl") && h.includes("clinic")) exclClinicCol = idx;
      else if (h.includes("block") || h.includes("unavail")) blockedCol = idx;
      else if (h.includes("note") || h.includes("comment") || h.includes("survey")) notesCol = idx;
    });
    if (rankCols.length === 0) rankCols = [1];
  } else {
    // Positional fallback: Name, Rankings, Excluded Locations, Excluded Clinics, Blocked Slots, Notes
    nameCol = 0;
    rankCols = [1];
    exclLocCol = 2;
    exclClinicCol = 3;
    blockedCol = 4;
    notesCol = 5;
  }

  const pgy3Clinics = clinics.filter((c) => c.targetClass === "pgy3");
  const startRow = hasHeader ? 1 : 0;
  const rows: ParsedResidentImportRow[] = [];

  for (let i = startRow; i < lines.length; i++) {
    const cols = splitDelimitedLine(lines[i], delimiter);
    const residentName = (cols[nameCol] ?? "").trim();
    if (!residentName) continue;

    const warnings: string[] = [];
    const matched =
      residents.find((r) => r.name.toLowerCase() === residentName.toLowerCase()) ??
      residents.find((r) => r.id.toLowerCase() === residentName.toLowerCase()) ??
      residents.find(
        (r) =>
          r.name.toLowerCase().includes(residentName.toLowerCase()) && residentName.length >= 3
      ) ??
      null;

    // Parse rankings
    const rankings: string[] = [];
    for (const rc of rankCols) {
      const cell = cols[rc] ?? "";
      const tokens = rankCols.length === 1 ? splitMultiValue(cell) : cell.trim() ? [cell.trim()] : [];
      for (const tok of tokens) {
        const clinic = matchClinic(tok, pgy3Clinics);
        if (!clinic) {
          warnings.push(`Unknown clinic in rankings: "${tok}"`);
        } else if (!clinic.isElective) {
          warnings.push(`Clinic "${clinic.name}" is not marked as an elective`);
        } else if (!rankings.includes(clinic.id)) {
          rankings.push(clinic.id);
        }
      }
    }

    // Parse excluded locations
    const excludedLocationIds: string[] = [];
    if (exclLocCol >= 0 && cols[exclLocCol]) {
      for (const tok of splitMultiValue(cols[exclLocCol])) {
        const loc = matchLocation(tok, locations);
        if (!loc) warnings.push(`Unknown location: "${tok}"`);
        else if (!excludedLocationIds.includes(loc.id)) excludedLocationIds.push(loc.id);
      }
    }

    // Parse excluded clinics
    const excludedClinicIds: string[] = [];
    if (exclClinicCol >= 0 && cols[exclClinicCol]) {
      for (const tok of splitMultiValue(cols[exclClinicCol])) {
        const clinic = matchClinic(tok, pgy3Clinics);
        if (!clinic) warnings.push(`Unknown excluded clinic: "${tok}"`);
        else if (!excludedClinicIds.includes(clinic.id)) excludedClinicIds.push(clinic.id);
      }
    }

    // Parse blocked slots
    const blockedSlots: SlotId[] = [];
    if (blockedCol >= 0 && cols[blockedCol]) {
      for (const tok of splitMultiValue(cols[blockedCol])) {
        const slot = normalizeSlot(tok);
        if (!slot) warnings.push(`Unknown slot: "${tok}"`);
        else if (!blockedSlots.includes(slot)) blockedSlots.push(slot);
      }
    }

    const notes = notesCol >= 0 ? (cols[notesCol] ?? "").trim() : "";

    rows.push({
      rowIndex: i + 1,
      residentName,
      matchedResidentId: matched?.id ?? null,
      rankings,
      excludedLocationIds,
      excludedClinicIds,
      blockedSlots,
      notes,
      warnings,
    });
  }

  return rows;
}
