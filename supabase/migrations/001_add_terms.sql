-- ============================================================================
-- Migration 001 — Academic terms
-- ----------------------------------------------------------------------------
-- WHY: Subjects/mappings/timetable had no notion of a term, so Term 2 data
--      would have mixed with Term 1 (scheduler, reports, dropdowns).
--
-- WHAT THIS DOES (non-destructive — no rows are deleted or rewritten):
--   1. Creates public.terms (name + start/end date).
--   2. Creates "Term 1" from your existing data (dates = first/last date in
--      daily_schedule — edit them afterwards if the real term dates differ).
--   3. Adds term_id to course_subject_faculty and master_timetable. Every
--      existing row is tagged Term 1 automatically (via a constant default,
--      so no UPDATE runs and the audit log is not flooded).
--   4. Re-scopes the two uniqueness rules per term, so Term 2 can reuse the
--      same course+subject+faculty combo and the same room+slot as Term 1.
--
-- daily_schedule / lecture_execution / leaves / remarks are NOT touched —
-- they are dated, so Term 1 history stays exactly as it is.
--
-- RUN: once per department Supabase project (DMS, DMMC, ...), in the SQL
--      Editor, BEFORE deploying the new frontend. Safe to re-run.
--      Avoid editing mappings/timetable between running this and deploying.
-- ============================================================================

BEGIN;

-- 1. terms table -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.terms (
    id         UUID NOT NULL DEFAULT gen_random_uuid(),
    name       TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date   DATE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT terms_pkey PRIMARY KEY (id),
    CONSTRAINT terms_name_key UNIQUE (name),
    CONSTRAINT terms_dates_check CHECK (end_date >= start_date)
);

ALTER TABLE public.terms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read access for authenticated users" ON public.terms;
CREATE POLICY "Allow public read access for authenticated users" ON public.terms
    FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Allow full access for administrators" ON public.terms;
CREATE POLICY "Allow full access for administrators" ON public.terms
    FOR ALL USING (public.is_admin());

DROP TRIGGER IF EXISTS audit_terms_changes ON public.terms;
CREATE TRIGGER audit_terms_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.terms
    FOR EACH ROW EXECUTE FUNCTION public.log_table_change();

-- 2. Term 1 (only if there are no terms yet) ---------------------------------
INSERT INTO public.terms (name, start_date, end_date)
SELECT 'Term 1',
       COALESCE((SELECT MIN(schedule_date) FROM public.daily_schedule), CURRENT_DATE),
       COALESCE((SELECT MAX(schedule_date) FROM public.daily_schedule), CURRENT_DATE)
WHERE NOT EXISTS (SELECT 1 FROM public.terms);

-- 3. term_id columns; existing rows are tagged with the first (Term 1) term ---
DO $$
DECLARE
    t1 UUID;
BEGIN
    SELECT id INTO t1 FROM public.terms ORDER BY start_date LIMIT 1;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'course_subject_faculty' AND column_name = 'term_id'
    ) THEN
        EXECUTE format(
            'ALTER TABLE public.course_subject_faculty ADD COLUMN term_id UUID NOT NULL DEFAULT %L REFERENCES public.terms(id)', t1);
        -- No default going forward: new rows must say which term they belong to.
        ALTER TABLE public.course_subject_faculty ALTER COLUMN term_id DROP DEFAULT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'master_timetable' AND column_name = 'term_id'
    ) THEN
        EXECUTE format(
            'ALTER TABLE public.master_timetable ADD COLUMN term_id UUID NOT NULL DEFAULT %L REFERENCES public.terms(id)', t1);
        ALTER TABLE public.master_timetable ALTER COLUMN term_id DROP DEFAULT;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_csf_term    ON public.course_subject_faculty (term_id);
CREATE INDEX IF NOT EXISTS idx_master_term ON public.master_timetable (term_id, day_type);

-- 4. Re-scope uniqueness per term --------------------------------------------
-- Drops any unique index/constraint on these two tables that does NOT include
-- term_id (whatever it is called in your live database), then adds the
-- term-aware versions. Primary keys are never touched.
DO $$
DECLARE
    r   RECORD;
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['course_subject_faculty', 'master_timetable'] LOOP
        FOR r IN
            SELECT i.indexrelid::regclass::text AS index_name,
                   c.conname                    AS constraint_name
            FROM pg_index i
            JOIN pg_class t     ON t.oid = i.indrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            LEFT JOIN pg_constraint c
                   ON c.conindid = i.indexrelid AND c.conrelid = i.indrelid AND c.contype = 'u'
            WHERE n.nspname = 'public'
              AND t.relname = tbl
              AND i.indisunique
              AND NOT i.indisprimary
              AND NOT EXISTS (
                    SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = t.oid AND a.attname = 'term_id' AND a.attnum = ANY (i.indkey))
        LOOP
            IF r.constraint_name IS NOT NULL THEN
                EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', tbl, r.constraint_name);
            ELSE
                EXECUTE format('DROP INDEX %s', r.index_name);
            END IF;
        END LOOP;
    END LOOP;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'course_subject_faculty_term_uniq') THEN
        ALTER TABLE public.course_subject_faculty
            ADD CONSTRAINT course_subject_faculty_term_uniq UNIQUE (term_id, course_id, subject_id, faculty_id);
    END IF;
END $$;

-- Physical rooms: one lecture per room+slot+day PER TERM. Virtual (NULL slot) stays unlimited.
CREATE UNIQUE INDEX IF NOT EXISTS idx_master_unique_slot_term
    ON public.master_timetable (term_id, day_type, time_slot_id, room_id)
    WHERE time_slot_id IS NOT NULL;

COMMIT;

-- 5. Sanity check — every existing row should now show under "Term 1" --------
SELECT 'course_subject_faculty' AS table_name, t.name AS term, COUNT(*) AS rows
FROM public.course_subject_faculty x JOIN public.terms t ON t.id = x.term_id GROUP BY t.name
UNION ALL
SELECT 'master_timetable', t.name, COUNT(*)
FROM public.master_timetable x JOIN public.terms t ON t.id = x.term_id GROUP BY t.name
UNION ALL
SELECT 'daily_schedule (untouched)', 'n/a', COUNT(*) FROM public.daily_schedule
ORDER BY 1, 2;
