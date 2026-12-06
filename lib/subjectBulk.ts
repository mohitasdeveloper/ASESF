/**
 * Bulk add for Subjects: template download, file reading, and row validation.
 *
 * Additive only — a subject code that already exists is reported and skipped, never updated.
 * `parseSubjectRows` is pure (no I/O) so the validation rules can be tested in isolation;
 * `xlsx` is imported dynamically (like exportHelpers) so it stays out of the initial bundle.
 */

export const SUBJECT_TEMPLATE_HEADERS = ['Subject Code', 'Subject Name'] as const;
export const MAX_BULK_ROWS = 1000;
const MAX_CODE_LEN = 30;
const MAX_NAME_LEN = 150;

export type BulkStatus = 'new' | 'exists' | 'duplicate' | 'error';

export interface BulkRow {
  /** Row number in the spreadsheet (1-based), so messages point at the right line. */
  line: number;
  code: string;
  name: string;
  status: BulkStatus;
  /** Why the row is skipped or invalid. */
  message?: string;
  /** Non-blocking heads-up on a row that will still be imported. */
  warning?: string;
}

export interface ExistingSubject {
  subject_code: string | null;
  subject_name: string | null;
}

export interface BulkParseResult {
  rows: BulkRow[];
  fileError?: string;
}

const clean = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();
const headerKey = (v: unknown): string => clean(v).toLowerCase().replace(/[^a-z]/g, '');

/**
 * Validates the rows of a filled template against the subjects that already exist.
 * `aoa` is the sheet as an array of rows; `firstLine` is the spreadsheet row number of aoa[0].
 */
export function parseSubjectRows(aoa: unknown[][], existing: ExistingSubject[], firstLine = 1): BulkParseResult {
  // Locate the header row (tolerates a few title/blank rows above it and small wording changes).
  let headerIdx = -1;
  let codeCol = -1;
  let nameCol = -1;
  for (let i = 0; i < Math.min(aoa.length, 10); i++) {
    const cells = (aoa[i] ?? []).map(headerKey);
    const cc = cells.findIndex((c) => c === 'subjectcode' || c === 'code');
    const nc = cells.findIndex((c) => c === 'subjectname' || c === 'name');
    if (cc !== -1 && nc !== -1) {
      headerIdx = i;
      codeCol = cc;
      nameCol = nc;
      break;
    }
  }
  if (headerIdx === -1) {
    return { rows: [], fileError: 'Could not find the "Subject Code" and "Subject Name" columns. Please fill in the downloaded template.' };
  }

  const data = aoa.slice(headerIdx + 1);
  const nonEmpty = data.filter((r) => clean(r?.[codeCol]) || clean(r?.[nameCol])).length;
  if (nonEmpty > MAX_BULK_ROWS) {
    return { rows: [], fileError: `Too many rows (${nonEmpty}). Please upload at most ${MAX_BULK_ROWS} subjects at a time.` };
  }

  // Existing subjects, matched case-insensitively so "acc101" is treated as "ACC101".
  const existingByCode = new Map<string, ExistingSubject>();
  const existingByName = new Map<string, string>();
  for (const s of existing) {
    const c = clean(s.subject_code);
    const n = clean(s.subject_name);
    if (c) existingByCode.set(c.toLowerCase(), s);
    if (n && c && !existingByName.has(n.toLowerCase())) existingByName.set(n.toLowerCase(), c);
  }

  const seenInFile = new Map<string, number>(); // code (lowercase) -> first line it appeared on
  const rows: BulkRow[] = [];

  data.forEach((r, i) => {
    const line = firstLine + headerIdx + 1 + i;
    const code = clean(r?.[codeCol]);
    const name = clean(r?.[nameCol]);
    if (!code && !name) return; // blank row — ignore silently

    const base = { line, code, name };
    if (!code) return void rows.push({ ...base, status: 'error', message: 'Subject Code is missing' });
    if (!name) return void rows.push({ ...base, status: 'error', message: 'Subject Name is missing' });
    if (code.length > MAX_CODE_LEN) return void rows.push({ ...base, status: 'error', message: `Subject Code is longer than ${MAX_CODE_LEN} characters` });
    if (name.length > MAX_NAME_LEN) return void rows.push({ ...base, status: 'error', message: `Subject Name is longer than ${MAX_NAME_LEN} characters` });

    const codeKey = code.toLowerCase();
    const firstSeen = seenInFile.get(codeKey);
    if (firstSeen !== undefined) {
      return void rows.push({ ...base, status: 'duplicate', message: `Same code as row ${firstSeen} in this file — skipped` });
    }
    seenInFile.set(codeKey, line);

    const found = existingByCode.get(codeKey);
    if (found) {
      const sameName = clean(found.subject_name).toLowerCase() === name.toLowerCase();
      return void rows.push({
        ...base,
        status: 'exists',
        message: sameName
          ? 'Already in the system — skipped'
          : `Already in the system as "${clean(found.subject_name)}" — skipped, not changed`,
      });
    }

    const sameNameCode = existingByName.get(name.toLowerCase());
    rows.push({
      ...base,
      status: 'new',
      warning: sameNameCode ? `An existing subject (${sameNameCode}) already has this name — check the code is right` : undefined,
    });
  });

  return { rows };
}

export function summarize(rows: BulkRow[]) {
  return {
    total: rows.length,
    added: rows.filter((r) => r.status === 'new').length,
    skipped: rows.filter((r) => r.status === 'exists' || r.status === 'duplicate').length,
    errors: rows.filter((r) => r.status === 'error').length,
  };
}

/** Downloads an empty template: a "Subjects" sheet with only the header row, plus an "Instructions" sheet. */
export async function downloadSubjectTemplate(): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  const subjects = XLSX.utils.aoa_to_sheet([[...SUBJECT_TEMPLATE_HEADERS]]);
  subjects['!cols'] = [{ wch: 18 }, { wch: 50 }];
  XLSX.utils.book_append_sheet(wb, subjects, 'Subjects');

  const instructions = XLSX.utils.aoa_to_sheet([
    ['How to use this template'],
    [''],
    ['1. Fill in the "Subjects" sheet: one subject per row, directly under the headers.'],
    ['2. Subject Code is required and must be unique (e.g. ACC101).'],
    ['3. Subject Name is required (e.g. Financial Accounting).'],
    ['4. Type codes as plain text. Do not rename or reorder the two header cells; leave extra columns out.'],
    ['5. Subjects whose code already exists in the system are skipped — they are never changed or overwritten.'],
    ['6. New subjects are added as Active.'],
    ['7. Save the file, then upload it from Subjects > Bulk Add. You will see a preview before anything is saved.'],
    [''],
    ['Example rows (type them in the "Subjects" sheet, not here):'],
    ['ACC101', 'Financial Accounting'],
    ['MKT202', 'Consumer Behaviour'],
  ]);
  instructions['!cols'] = [{ wch: 105 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, instructions, 'Instructions');

  XLSX.writeFile(wb, 'Subjects_Bulk_Upload_Template.xlsx');
}

/** Reads the "Subjects" sheet (or the first sheet) of an .xlsx/.xls/.csv file into rows. */
export async function readSubjectFile(file: File): Promise<{ aoa: unknown[][]; firstLine: number }> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheetName = wb.SheetNames.find((n: string) => n.trim().toLowerCase() === 'subjects') ?? wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : undefined;
  if (!ws || !ws['!ref']) return { aoa: [], firstLine: 1 };
  const range = XLSX.utils.decode_range(ws['!ref']);
  // raw:false gives the text as displayed, so a numeric code like 101 arrives as "101".
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false, blankrows: true }) as unknown as unknown[][];
  return { aoa, firstLine: range.s.r + 1 };
}
