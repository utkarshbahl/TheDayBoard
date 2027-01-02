/**
 * PapaParse CSV import/export for Admin academic dates — pure row
 * validation so it is unit-testable. Import NEVER overwrites or
 * deletes: rows are previewed with errors first, and applying only
 * inserts new dates through the existing saveAcademicDate path
 * (Admin auth + RLS unchanged).
 */

export interface CsvDateRow {
  title: string;
  dateType: string;
  startsOn: string;
  endsOn: string;
  details: string;
  sourceUrl: string;
}

export interface CsvDatePreview {
  valid: CsvDateRow[];
  errors: { row: number; message: string }[];
}

export const CSV_DATE_TYPES = ["holiday", "break", "exam", "registration", "academic", "other"] as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Validate parsed CSV records (header row already consumed). */
export function validateCsvDateRows(records: readonly Record<string, unknown>[]): CsvDatePreview {
  const valid: CsvDateRow[] = [];
  const errors: { row: number; message: string }[] = [];
  records.forEach((record, index) => {
    const rowNumber = index + 2; // header is row 1
    const get = (key: string) => String(record[key] ?? "").trim();
    const title = get("title");
    const dateType = get("date_type") || "holiday";
    const startsOn = get("starts_on");
    const endsOn = get("ends_on");
    const details = get("details");
    const sourceUrl = get("source_url");
    if (!title && !startsOn) return; // blank line
    if (!title) {
      errors.push({ row: rowNumber, message: "Title is missing." });
      return;
    }
    if (title.length > 120) {
      errors.push({ row: rowNumber, message: "Title is longer than 120 characters." });
      return;
    }
    if (!(CSV_DATE_TYPES as readonly string[]).includes(dateType)) {
      errors.push({ row: rowNumber, message: `Unknown date_type "${dateType}".` });
      return;
    }
    if (!isRealDay(startsOn)) {
      errors.push({ row: rowNumber, message: "starts_on must be a real YYYY-MM-DD date." });
      return;
    }
    if (endsOn && !isRealDay(endsOn)) {
      errors.push({ row: rowNumber, message: "ends_on must be a real YYYY-MM-DD date." });
      return;
    }
    if (endsOn && endsOn < startsOn) {
      errors.push({ row: rowNumber, message: "ends_on is before starts_on." });
      return;
    }
    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
      errors.push({ row: rowNumber, message: "source_url must start with https:// or http://." });
      return;
    }
    valid.push({ title, dateType, startsOn, endsOn, details, sourceUrl });
  });
  return { valid, errors };
}
