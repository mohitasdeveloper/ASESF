/**
 * Validation for the on-screen "Add mappings" form on the CSF Mapping page.
 * Pure (no I/O) so the rules can be tested in isolation.
 */

export interface EntryRowInput {
  key: number;
  course: string;
  subject: string;
  faculty: string;
}

export interface EntryValidation {
  /** Lines that are valid and not yet mapped in the term — these get inserted. */
  toAdd: EntryRowInput[];
  /** Valid lines skipped because that exact mapping already exists in the term. */
  alreadyMapped: number;
  /** Problems by row key. If non-empty, nothing should be saved. */
  errors: Record<number, string>;
}

export const mappingKey = (course: string, subject: string, faculty: string) => `${course}|${subject}|${faculty}`;

/**
 * - A line with neither subject nor faculty is ignored (it may just carry a pre-filled course).
 * - A partly filled line, or a line repeating an earlier one, is an error (line numbers are 1-based
 *   positions in the form, matching what the person sees).
 * - A line identical to an existing mapping is skipped, not an error.
 */
export function validateEntryRows(rows: EntryRowInput[], existingKeys: Set<string>): EntryValidation {
  const errors: Record<number, string> = {};
  const seen = new Map<string, number>();
  const toAdd: EntryRowInput[] = [];
  let alreadyMapped = 0;

  rows.forEach((r, i) => {
    if (!(r.subject || r.faculty)) return;
    const n = i + 1;
    if (!r.course || !r.subject || !r.faculty) {
      errors[r.key] = `Line ${n}: choose a course, subject and faculty`;
      return;
    }
    const k = mappingKey(r.course, r.subject, r.faculty);
    if (seen.has(k)) {
      errors[r.key] = `Line ${n} repeats line ${seen.get(k)}`;
      return;
    }
    seen.set(k, n);
    if (existingKeys.has(k)) {
      alreadyMapped++;
      return;
    }
    toAdd.push(r);
  });

  return { toAdd, alreadyMapped, errors };
}
