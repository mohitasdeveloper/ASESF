-- ============================================================================
-- Template: add a new term (e.g. Term 2) with new subjects + new mappings
-- ----------------------------------------------------------------------------
-- Prerequisite: supabase/migrations/001_add_terms.sql has been run.
-- Everything here is ADDITIVE. Existing subjects, mappings, timetable and
-- history are never updated or deleted.
--
-- Edit the values, then run each STEP (select the block → Run), in order.
-- You can also do all of this from the app: Subjects → Bulk Add / + Add Subject, and
-- CSF Mapping → pick the term → fill the "Add mappings" form (+ Add more for several lines).
-- ============================================================================


-- STEP 1 — Create the term ---------------------------------------------------
-- Keep term dates from overlapping. The app picks a date's term from these
-- ranges (dates in a gap use the most recent term that has started).
INSERT INTO public.terms (name, start_date, end_date)
VALUES ('Term 2', '2026-12-01', '2027-04-30')   -- ← edit
ON CONFLICT (name) DO NOTHING;

-- If Term 1's end date overlaps Term 2's start, trim it:
-- UPDATE public.terms SET end_date = '2026-11-30' WHERE name = 'Term 1';


-- STEP 2 — New subjects ------------------------------------------------------
-- Subjects are a shared catalogue (not per-term). A code that already exists
-- is skipped, never overwritten. Leave Term 1 subjects Active so Term 1
-- reports can still filter by them.
INSERT INTO public.subjects (subject_code, subject_name) VALUES
    ('ACC201', 'Cost Accounting'),               -- ← edit / add rows
    ('MKT202', 'Consumer Behaviour')
ON CONFLICT (subject_code) DO NOTHING;


-- STEP 3 — New mappings (Course × Subject × Faculty) for the term -------------
-- Uses codes, not ids: courses.course_code, subjects.subject_code,
-- faculty.employee_code. If ANY code is not found, nothing is inserted and the
-- error lists exactly which rows to fix.
BEGIN;

CREATE TEMP TABLE _new_csf (
    course_code   TEXT,
    subject_code  TEXT,
    employee_code TEXT
) ON COMMIT DROP;

INSERT INTO _new_csf (course_code, subject_code, employee_code) VALUES
    ('FY-BMS-A', 'ACC201', 'EMP001'),            -- ← edit / add rows
    ('FY-BMS-A', 'MKT202', 'EMP002');

DO $$
DECLARE
    term_name CONSTANT TEXT := 'Term 2';          -- ← must match STEP 1
    tid       UUID;
    bad       TEXT;
BEGIN
    SELECT id INTO tid FROM public.terms WHERE name = term_name;
    IF tid IS NULL THEN
        RAISE EXCEPTION 'Term "%" does not exist. Run STEP 1 first.', term_name;
    END IF;

    SELECT string_agg(n.course_code || ' / ' || n.subject_code || ' / ' || n.employee_code
                      || '  (' ||
                      concat_ws(', ',
                          CASE WHEN c.id IS NULL THEN 'unknown course'  END,
                          CASE WHEN s.id IS NULL THEN 'unknown subject' END,
                          CASE WHEN f.id IS NULL THEN 'unknown faculty' END) || ')', E'\n')
      INTO bad
      FROM _new_csf n
      LEFT JOIN public.courses  c ON c.course_code   = n.course_code
      LEFT JOIN public.subjects s ON s.subject_code  = n.subject_code
      LEFT JOIN public.faculty  f ON f.employee_code = n.employee_code
     WHERE c.id IS NULL OR s.id IS NULL OR f.id IS NULL;

    IF bad IS NOT NULL THEN
        RAISE EXCEPTION E'Fix these rows, nothing was inserted:\n%', bad;
    END IF;

    INSERT INTO public.course_subject_faculty (term_id, course_id, subject_id, faculty_id)
    SELECT DISTINCT tid, c.id, s.id, f.id
      FROM _new_csf n
      JOIN public.courses  c ON c.course_code   = n.course_code
      JOIN public.subjects s ON s.subject_code  = n.subject_code
      JOIN public.faculty  f ON f.employee_code = n.employee_code
    ON CONFLICT (term_id, course_id, subject_id, faculty_id) DO NOTHING;
END $$;

COMMIT;


-- STEP 3b (OPTIONAL) — carry forward every ACTIVE mapping from one term into another ----------
-- Useful when most of last term continues. Skips mappings that already exist; the source term is
-- not changed. Edit the two term names, then select this block and Run.
-- INSERT INTO public.course_subject_faculty (term_id, course_id, subject_id, faculty_id)
-- SELECT (SELECT id FROM public.terms WHERE name = 'Term 2'), x.course_id, x.subject_id, x.faculty_id
--   FROM public.course_subject_faculty x
--   JOIN public.courses  c ON c.id = x.course_id  AND c.is_active
--   JOIN public.subjects s ON s.id = x.subject_id AND s.is_active
--   JOIN public.faculty  f ON f.id = x.faculty_id AND f.is_active
--  WHERE x.term_id = (SELECT id FROM public.terms WHERE name = 'Term 1') AND x.is_active
-- ON CONFLICT (term_id, course_id, subject_id, faculty_id) DO NOTHING;


-- STEP 4 — Check ---------------------------------------------------------------
SELECT t.name AS term, COUNT(*) AS mappings
FROM public.course_subject_faculty x JOIN public.terms t ON t.id = x.term_id
GROUP BY t.name ORDER BY t.name;
