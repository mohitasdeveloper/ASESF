import { createClient } from '@/lib/supabase/client';

/**
 * Academic terms. Mappings (course_subject_faculty) and the master timetable
 * belong to exactly one term; dated records (daily_schedule, lecture_execution,
 * leaves, ...) are tied to a term implicitly through their date.
 */
export interface Term {
  id: string;
  name: string;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
}

export async function getTerms(): Promise<Term[]> {
  const supabase = createClient();
  const { data, error } = await supabase.from('terms').select('id, name, start_date, end_date').order('start_date');
  if (error) throw error;
  return (data ?? []) as Term[];
}

/** Local-timezone YYYY-MM-DD (avoids the UTC drift of toISOString). */
export function localDateStr(d: Date = new Date()): string {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/**
 * Which term a date belongs to:
 *  1. the term whose start..end range contains the date;
 *  2. otherwise (gap between terms) the most recent term that had started;
 *  3. otherwise (date before every term) the earliest term.
 */
export function termForDate(terms: Term[], date: string): Term | null {
  if (!terms.length) return null;
  const sorted = [...terms].sort((a, b) => a.start_date.localeCompare(b.start_date));
  const inside = sorted.find((t) => date >= t.start_date && date <= t.end_date);
  if (inside) return inside;
  const started = sorted.filter((t) => t.start_date <= date);
  return started.length ? started[started.length - 1] : sorted[0];
}

const SELECTED_TERM_KEY = 'ases_selected_term';

/** Remember the term the admin picked, so every term-aware page opens on it (per browser). */
export function saveTermId(id: string): void {
  try {
    window.localStorage.setItem(SELECTED_TERM_KEY, id);
  } catch {
    /* storage unavailable (private mode etc.) — the choice just isn't remembered */
  }
}

/**
 * The term to open on: the one the admin last picked, if it still exists in this department;
 * otherwise the term today falls in. (Term ids differ per department, so a choice remembered
 * from another department is ignored automatically.)
 */
export function initialTermId(terms: Term[]): string {
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(SELECTED_TERM_KEY);
  } catch {
    saved = null;
  }
  if (saved && terms.some((t) => t.id === saved)) return saved;
  return termForDate(terms, localDateStr())?.id ?? '';
}
