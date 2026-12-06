# ASES — Academic Schedule Execution System

Centralised timetable management, faculty scheduling, and daily lecture execution tracking for
B. K. Birla College, Kalyan. Built with Next.js (App Router) and Supabase, with one Supabase
project per department behind a single frontend.

---

## How it works now

ASES runs on **academic terms**. A term is a named date range (e.g. *Term 1*, 15 Jun – 31 Oct).
Who teaches what, and the weekly timetable, are set **per term**. Everything that happens on a
real date (the daily schedule, execution marks, leaves, remarks) is kept forever and is never
touched when a new term is added.

### The three kinds of data

| Kind | Tables | Behaviour |
|---|---|---|
| **Shared catalogue** | `courses`, `subjects`, `faculty`, `rooms`, `time_slots` | One list for all terms. A subject is created once and can be used in any term. Adding never overwrites. |
| **Term-scoped** | `course_subject_faculty` (CSF mappings), `master_timetable` | Every row belongs to exactly one term (`term_id`). Term 2 has its own mappings and its own timetable; Term 1's stay exactly as they were. |
| **Dated history** | `daily_schedule`, `lecture_execution`, leaves, remarks, holidays | Tied to a calendar date, not a term. A date's term is worked out from the `terms` date ranges. |

### How a date finds its term

Every term has a `start_date` and `end_date`. For any date, the app picks:

1. the term whose range contains the date;
2. otherwise (a gap between terms) the **most recent term that has started**;
3. otherwise (before the first term) the earliest term.

```
 Term 1                                   gap                 Term 2
 15 Jun ──────────────────────── 31 Oct │ 1 Nov … 30 Nov │ 1 Dec ──────────────── 30 Apr
 └── Term 1 timetable & mappings ───────┘└─ still Term 1 ─┘└── Term 2 timetable & mappings
```
*(Dates are an example — yours come from the `terms` table.)*

There is **no rollover step**. On 1 Dec the Daily Scheduler simply starts generating from Term 2's
timetable, because 1 Dec falls inside Term 2. Keep term date ranges from overlapping; if two terms
did overlap, the one that started first wins.

**Choosing a term to work on.** CSF Mapping, Master Timetable and Weekly Timetable each have a **Term**
selector (so next term can be prepared before it starts). The choice is **remembered per browser and
shared by all three pages** — pick it once, not on every page or visit. If nothing is remembered (or
it belongs to another department), they open on the term today falls in.

### What each page does with terms

| Page | Behaviour |
|---|---|
| **Subjects** | Shared catalogue — no term selector. Adding a subject never changes existing ones. **Bulk Add** imports many subjects from an Excel/CSV file (see below). |
| **CSF Mapping** | **Term** selector. The list shows only that term's mappings. The **Add mappings** form is always on screen (no popups): one horizontal line per mapping — Course · Subject · Faculty — with **+ Add more** for several lines and a single **Save**. Lines are checked first: if any line is incomplete or repeated, nothing is saved and the line is highlighted; mappings that already exist in the term are skipped. **Edit** opens an on-screen edit card; changing a mapping's course/subject/faculty also updates its Master Timetable entries so the timetable doesn't keep the old teacher (days already generated keep what they had). Exports are labelled with the term. |
| **Master Timetable** | **Term** selector. You are editing that term's grid. Cell dropdowns only offer that term's mappings. A physical room + slot + day can hold one lecture *per term*, so Term 2 can reuse Term 1's slots freely. Virtual (flexible-time) lectures are unlimited. |
| **Weekly Timetable View** | **Term** selector. Read-only pivot of that term's timetable. Changing the term clears the current view. |
| **Daily Scheduler** | Uses the term of the **selected date**. "Generate from master" builds from that term's timetable only; the ad-hoc "add lecture" dropdown offers only that term's mappings. If the date's term has no timetable yet, you'll be told which term to set up. |
| **Execution Log, Leaves, Remarks, Holidays, Faculty portal** | Unchanged — they work on dates. |
| **Reports** | Everything that reads `daily_schedule` is unchanged. The **Lecture Taken Report** computes load per term: each master-timetable row counts only for the dates in the report range that fall inside its own term. So Term 1 numbers don't change once Term 2's timetable exists, and a report spanning both terms is correct. |

### A day in the life (unchanged by terms)

1. **Daily Scheduler** → pick a date → *Generate from master* (or start blank). Handle absences,
   double-bookings, cancellations and replacements.
2. **Execution Log** → mark each lecture On Time / Late / Not Engaged as the day runs.
3. **Faculty Leaves / Remarks** → record as they happen.
4. **Reports** → run for any date range, any term.

A generated day keeps its own copy of course / subject / faculty / room / time, so later edits to the
master timetable don't alter days that were already generated. **Regenerating** a day replaces that
day's schedule *and its execution marks* — don't regenerate days that are already in the past.

### Rules that keep Term 1 safe

- **Add, don't edit.** For a new term, add new mappings and build a new timetable. Editing a mapping
  changes it in place: its Master Timetable entries are updated to match, but days that were already
  generated keep what they had — so don't edit last term's mappings to make this term's.
- **Never delete** a subject, course, faculty member, mapping or term that has been used.
  `ON DELETE CASCADE` reaches `daily_schedule` and `lecture_execution` and would erase history. Mark it
  **Inactive** instead. (A term with data can't be deleted — the database blocks it.)
- **Leave older subjects Active.** The By Subject report's filter lists active subjects only; if you
  deactivate a Term 1-only subject, you can no longer pick it to report on Term 1.
- **Don't regenerate past days.**

---

## Starting a new term

The checklist for, say, Term 2:

1. **Create the term** — name, start date, end date (no overlap with other terms).
   Terms are managed in SQL, like `app_settings` (there is no Terms page by design):
   ```sql
   INSERT INTO public.terms (name, start_date, end_date)
   VALUES ('Term 2', '2026-12-01', '2027-04-30');
   ```
2. **Add new subjects** — Subjects page → *Bulk Add* (many at once) or *+ Add Subject* (one).
   Subjects that continue from Term 1 don't need re-adding — and if you re-list them anyway, they are
   simply skipped.
3. **Build the mappings** — CSF Mapping → choose **Term 2** → in the *Add mappings* form pick Course,
   Subject, Faculty, then **+ Add more** for the next line (it keeps the course and puts the cursor in
   Subject) → **Save**. To carry a whole previous term forward in one go, use the optional SQL in
   `supabase/add-term-data-template.sql`.
4. **Build the timetable** — Master Timetable → choose **Term 2** → fill the grid. Check it with the
   Weekly Timetable View (Term 2).
5. **Go live** — nothing to switch. From the term's start date the Daily Scheduler uses it.

Prefer SQL? `supabase/add-term-data-template.sql` creates the term, inserts subjects, and inserts
mappings **by code** (course code, subject code, employee code). If any code isn't found, nothing is
inserted and the error lists exactly which rows to fix. It is additive only.

### Bulk-adding subjects

**Subjects → ⬆ Bulk Add** opens a two-step dialog:

1. **Download the empty template** — an Excel file with the header row `Subject Code | Subject Name`
   and an *Instructions* sheet. Fill in one subject per row.
2. **Upload the filled file** (`.xlsx`, `.xls` or `.csv`, up to 1000 rows / 2 MB). Nothing is saved yet —
   you get a preview where every row is checked:

   | Result | Meaning |
   |---|---|
   | **New** | Will be added (as Active). |
   | **Skipped** | The code already exists (matched ignoring upper/lower case) or is repeated earlier in the file. The existing subject is **never changed**, even if the name in your file differs. |
   | **Error** | Missing code or name, or unreasonably long. Not imported — fix and re-upload. |

   A ⚠ warning appears on a new row whose *name* matches an existing subject under a different code
   (usually a typo in the code). Warnings don't block the import.

3. Click **Import N new subjects**. Re-uploading the same file later is safe — already-added subjects
   are skipped, so you can correct error rows and upload again without creating duplicates.

Blank rows are ignored, extra spaces are tidied, and the "Subjects" sheet is read first (any other sheet,
such as Instructions, is ignored). Mappings to faculty are made afterwards in CSF Mapping.

---

## Upgrading an existing department (one-time)

For a department that already has data from before terms existed:

1. **Back up** the Supabase project.
2. Run `supabase/migrations/001_add_terms.sql` in the SQL editor of **each** department's Supabase
   project (DMS, DMMC, …) — **before** deploying this version of the frontend.
   It is non-destructive and re-runnable. It:
   - creates the `terms` table (with RLS and audit logging);
   - creates **Term 1**, with dates taken from your first and last `daily_schedule` date;
   - adds `term_id` to `course_subject_faculty` and `master_timetable`, tagging every existing row
     Term 1 (done with a column default, so no rows are rewritten and the audit log isn't flooded);
   - re-scopes the two uniqueness rules per term (it finds the old ones by shape, whatever they are
     named in your database).
   It ends with a check query: every existing row should appear under **Term 1**, and
   `daily_schedule` is listed as untouched.
3. **Check Term 1's start/end dates** and adjust if the real term dates differ.
4. Deploy the new frontend. Avoid editing mappings or the timetable between steps 2 and 4.

New departments need none of this — `supabase/new-department-setup.sql` already includes terms
(and seeds a placeholder "Term 1" to edit).

---

## Features

**Master data**
- Rooms, Subjects, and Courses — full CRUD, search, sort, Excel/PDF export
- Subjects Bulk Add — download an empty Excel template, fill it, upload, preview, import (additive only)
- CSF Mapping — links Course × Subject × Faculty **per term**. An always-visible entry form takes
  several mappings at once (horizontal lines, **+ Add more**, one Save); edit happens on screen too

**Timetabling**
- Master Timetable — the fixed weekly grid editor per term (day tabs, room × time-slot grid,
  click-to-assign, a separate section for flexible-time "virtual" lectures), Excel/PDF export
- Weekly Timetable View — read-only pivot per term, filterable by Course / Faculty / Room

**Daily operations**
- Daily Scheduler — generate a day's schedule from that date's term timetable or start blank; handle
  absences, double-bookings, cancellations, and replacements
- Execution Log — mark each lecture On Time / Late / Not Engaged as the day runs, with live stats
- Faculty Leaves — quick "mark absent today," full leave records, filtering
- Faculty Remarks — searchable per-faculty remarks log

**Admin & reporting**
- Users — create/edit/deactivate faculty and admin accounts, force password reset, change email
- Holidays — declare/remove, with duplicate-date handling
- Reports — 10 report types: Daily Summary, Faculty Lectures, Not Engaged/Unmarked, By Course,
  By Subject, By Room, Rescheduled Slots, Leave Summary, a color-coded Daily Execution grid, and
  the Lecture Taken Report (term-aware load calculation by faculty type, with subtotals)

**Faculty portal**
- Today's schedule timeline, recent executions, recent leave history — a faculty member's own
  read-only view

## Tech stack

- **Next.js 14** (App Router, TypeScript) — server-side route protection, no client-only redirects
- **Supabase** (`@supabase/ssr`) — auth, Postgres, Row Level Security
- **Tom Select** — relational/multi-select dropdowns
- **xlsx** + **jsPDF** — Excel/PDF export with the college letterhead, dynamically imported so
  they don't bloat the initial bundle
- **Flatpickr** — date picker

## Multi-department architecture

Each department is a **separate, fully independent Supabase project** — its own database, its
own users, its own data, **its own terms**. One Next.js frontend serves all of them; the login
page's **Department** dropdown decides which project a given browser session talks to.

Currently configured: `DMS` (Management Studies) and `DMMC` (Multimedia & Mass Communication).

All of it lives in `lib/supabase/`:

| File | Role |
|---|---|
| `departments.ts` | The registry — code, label, branding text, and env var names per department. The one place to touch when adding a department. |
| `client.ts` | Browser Supabase client. Keeps its own cache of one real client per department (not a single global one), so switching departments mid-session always talks to the right project. |
| `server.ts` | Server Component / Server Action client — resolves the department from the `ases_dept` cookie on every request. |
| `middleware.ts` | Refreshes the auth session cookie on every request, for whichever department is active. |

The `ases_dept` cookie is intentionally not secret/httpOnly — it only ever holds a department
code, never credentials. Each Supabase project's auth cookie is namespaced by that project's own
URL, so two departments never share a session.

Every page and query elsewhere in the app just calls `createClient()` with no arguments — the
department resolution is invisible outside `lib/supabase/`.

### Adding another department

1. Run `supabase/new-department-setup.sql` against a new, empty Supabase project (edit the
   `department_name`/logo values near the bottom of the file first, and the seeded "Term 1" dates).
2. Add its Project URL + anon key as two new env vars, following the
   `NEXT_PUBLIC_SUPABASE_URL_<CODE>` / `NEXT_PUBLIC_SUPABASE_ANON_KEY_<CODE>` pattern.
3. Add one entry to `DEPARTMENTS` and `DEPARTMENT_LIST` in `lib/supabase/departments.ts`, and add
   `<CODE>` to the `Dept` type.

No other file needs to change. `schema.sql` and `supabase/new-department-setup.sql` are kept in
sync with the live database schema (including RLS policies on every table, the terms tables, and the
`virtual_start_time`/`virtual_end_time` columns) — a department bootstrapped from the setup
script should come up fully working without any manual follow-up SQL.

### Known limitation

The `admin-create-user` Edge Function (used by the Users page's "Add User" screen to create
Supabase Auth accounts with the service-role key) is deployed directly to each department's own
Supabase project rather than living in this repo. It needs to be deployed separately to every new
department, with that project's own URL saved into its `app_settings.edge_function_base_url` row.
Until that's done for a department, everything else works, but "Add User" won't.

## Project structure

```
app/
  (admin)/            Admin-only pages — rooms, subjects, courses, csf-mapping,
                       master-timetable, weekly-timetable, daily-scheduler, execution,
                       leaves, remarks, holidays, users, reports, dashboard
  (faculty)/           Faculty portal
  (shared)/            Pages reachable by both roles (change-password)
  api/whoami/          Server-side role lookup, used right after sign-in
lib/
  auth.ts              getSession() / requireRole() — server-side session + role checks
  terms.ts             Term lookup — getTerms(), and termForDate() (which term a date belongs to)
  subjectBulk.ts       Subjects Bulk Add — template download, file reading, row validation
  csfEntry.ts          CSF Mapping form — validation of the multi-line "Add mappings" entries
  masterTimetable.ts   Shared data layer for the timetable pages (term-scoped)
  reportsData.ts       Query logic behind every report type
  exportHelpers.ts     Shared Excel/PDF export (with letterhead)
  settings.ts / settings.server.ts   App-wide branding/config, loaded from app_settings
  supabase/            Multi-department Supabase clients — see above
components/            Sidebar, LoginForm, Toast, TomSelectField/Multi, ReportTable, etc.
schema.sql             Full database schema (source of truth) — apply to a fresh project
supabase/
  new-department-setup.sql          One-shot setup for a brand-new department project
  migrations/001_add_terms.sql      One-time upgrade for departments that already have data
  add-term-data-template.sql        Add a new term + subjects + mappings in bulk (additive only)
```

## Setup

```bash
npm install
```

Copy `.env.local.example` to `.env.local` and fill in each department's Supabase project URL and
anon (publishable) key:

```
NEXT_PUBLIC_SUPABASE_URL_DMS=
NEXT_PUBLIC_SUPABASE_ANON_KEY_DMS=
NEXT_PUBLIC_SUPABASE_URL_DMMC=
NEXT_PUBLIC_SUPABASE_ANON_KEY_DMMC=
```

Run `app_settings.sql` (project root) in each Supabase project's SQL editor — it creates a
single-row `app_settings` table (college name, subtitle, department name, logos, Edge Function
URL) that every page after login reads from. It's seeded with sensible defaults, so nothing
changes visually until you edit the row. (For a brand-new department, this is already included in
`supabase/new-department-setup.sql` — no separate step needed.)

```bash
npm run dev
```

Visit `http://localhost:3000`.

**There is no admin UI for `app_settings` or `terms` by design** — edit those rows directly in the
Supabase Table Editor or via SQL when branding, the Edge Function URL, or the term calendar changes.

## Deploy

Standard Next.js app — deploys as-is to Vercel, Netlify, or any Node host:

```bash
npm run build
npm start
```

Set all four env vars in your hosting platform's dashboard for production. All are
`NEXT_PUBLIC_*`, so they're bundled into the client — that's expected and safe (anon/publishable
keys are meant to be public; each Supabase project's Row Level Security policies are what
actually protect its data).

**Deploying a version with terms for the first time:** run the migration on every department's
database first (see *Upgrading an existing department*), then deploy.
