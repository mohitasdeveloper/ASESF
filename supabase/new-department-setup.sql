-- ============================================================
-- ASES — New Department Database Setup
-- ============================================================
-- Run this ONCE, in full, in the SQL Editor of a brand-new, EMPTY
-- Supabase project — one project per department. It recreates the
-- exact same schema (tables, types, functions, triggers, RLS
-- policies) that the DMS project uses, plus that department's own
-- branding row, so the same Next.js frontend works against it
-- unchanged.
--
-- Pre-filled below for: DMMC — Department of Multimedia and Mass
-- Communication. To set up a different/future department instead,
-- just edit the four `department_name` / logo / edge-function values
-- in STEP 7 near the bottom before running.
--
-- After running this file:
--   1. Project Settings → API → copy the Project URL and anon/publishable
--      key into NEXT_PUBLIC_SUPABASE_URL_DMMC / NEXT_PUBLIC_SUPABASE_ANON_KEY_DMMC
--      in .env.local (see .env.local.example).
--   2. Create the first admin: Authentication → Add user (email + password),
--      then run the STEP 8 statement below with that user's UUID to make
--      them a super_admin.
--   3. Deploy an `admin-create-user` Edge Function to this project (same
--      one the DMS project uses) if you want the in-app "Add User" screen
--      to work here too, then paste its URL into app_settings.edge_function_base_url.
-- ============================================================


-- 🧪 STEP 1: Custom Enumerated Types
DO $$ 
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'leave_status_enum') THEN
        CREATE TYPE leave_status_enum AS ENUM ('approved', 'rejected', 'cancelled');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'faculty_status_enum') THEN
        CREATE TYPE faculty_status_enum AS ENUM ('not_marked', 'on_time', 'late', 'not_engaged');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'leave_type_enum') THEN
        CREATE TYPE leave_type_enum AS ENUM ('casual', 'medical', 'earned', 'duty', 'half_day_morning', 'half_day_afternoon', 'compensatory', 'other');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'action_type_enum') THEN
        CREATE TYPE action_type_enum AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'EXPORT', 'AUTH', 'SYSTEM_ACTION');
    END IF;
END $$;

-- 🛠️ STEP 2: Core Functions

-- Access Control Helper
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean SECURITY DEFINER AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE id = auth.uid() 
      AND is_active = true 
      AND role IN ('admin', 'super_admin')
  );
END;
$$ LANGUAGE plpgsql;

-- Automated Audit Trail Trigger Function
CREATE OR REPLACE FUNCTION public.log_table_change()
RETURNS TRIGGER AS $$
DECLARE
    user_id_val UUID;
BEGIN
    user_id_val := auth.uid(); 

    IF (TG_OP = 'INSERT') THEN
        INSERT INTO public.activity_logs (user_id, action_type, entity_type, entity_id, description, new_data)
        VALUES (user_id_val, 'CREATE', TG_TABLE_NAME, NEW.id, 'Created new record in ' || TG_TABLE_NAME, row_to_json(NEW)::jsonb);
        RETURN NEW;
    ELSIF (TG_OP = 'UPDATE') THEN
        IF row_to_json(OLD)::jsonb != row_to_json(NEW)::jsonb THEN
            INSERT INTO public.activity_logs (user_id, action_type, entity_type, entity_id, description, old_data, new_data)
            VALUES (user_id_val, 'UPDATE', TG_TABLE_NAME, NEW.id, 'Updated record in ' || TG_TABLE_NAME, row_to_json(OLD)::jsonb, row_to_json(NEW)::jsonb);
        END IF;
        RETURN NEW;
    ELSIF (TG_OP = 'DELETE') THEN
        INSERT INTO public.activity_logs (user_id, action_type, entity_type, entity_id, description, old_data)
        VALUES (user_id_val, 'DELETE', TG_TABLE_NAME, OLD.id, 'Deleted record from ' || TG_TABLE_NAME, row_to_json(OLD)::jsonb);
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;


-- 🏢 STEP 3: Structural & Infrastructure Tables

CREATE TABLE public.admin_users (
    id UUID NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT DEFAULT 'admin'::text CHECK (role = ANY (ARRAY['super_admin'::text, 'admin'::text, 'viewer'::text])),
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT admin_users_pkey PRIMARY KEY (id),
    CONSTRAINT admin_users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE public.rooms (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    room_code TEXT NOT NULL,
    capacity INTEGER,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT rooms_pkey PRIMARY KEY (id),
    CONSTRAINT rooms_room_code_key UNIQUE (room_code)
);

CREATE TABLE public.courses (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    course_code TEXT NOT NULL,
    year TEXT NOT NULL CHECK (year = ANY (ARRAY['FY'::text, 'SY'::text, 'TY'::text, 'Part-1'::text, 'Part-2'::text])),
    program TEXT NOT NULL,
    division TEXT,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT courses_pkey PRIMARY KEY (id),
    CONSTRAINT courses_course_code_key UNIQUE (course_code),
    CONSTRAINT courses_uniq_prog_div UNIQUE NULLS NOT DISTINCT (year, program, division)
);

CREATE TABLE public.subjects (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    subject_code TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT subjects_pkey PRIMARY KEY (id),
    CONSTRAINT subjects_subject_code_key UNIQUE (subject_code)
);

CREATE TABLE public.faculty (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    supabase_uid UUID,
    employee_code TEXT NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    department TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now(),
    faculty_type TEXT NOT NULL DEFAULT 'fulltime'::text CHECK (faculty_type = ANY (ARRAY['fulltime'::text, 'visiting'::text])),
    CONSTRAINT faculty_pkey PRIMARY KEY (id),
    CONSTRAINT faculty_employee_code_key UNIQUE (employee_code),
    CONSTRAINT faculty_email_key UNIQUE (email),
    CONSTRAINT faculty_supabase_uid_fkey FOREIGN KEY (supabase_uid) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE public.terms (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT terms_pkey PRIMARY KEY (id),
    CONSTRAINT terms_name_key UNIQUE (name),
    CONSTRAINT terms_dates_check CHECK (end_date >= start_date)
);

CREATE TABLE public.course_subject_faculty (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    term_id UUID NOT NULL,
    course_id UUID NOT NULL,
    subject_id UUID NOT NULL,
    faculty_id UUID NOT NULL,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT course_subject_faculty_pkey PRIMARY KEY (id),
    CONSTRAINT course_subject_faculty_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
    CONSTRAINT course_subject_faculty_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(id) ON DELETE CASCADE,
    CONSTRAINT course_subject_faculty_faculty_id_fkey FOREIGN KEY (faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE,
    CONSTRAINT course_subject_faculty_term_id_fkey FOREIGN KEY (term_id) REFERENCES public.terms(id),
    CONSTRAINT course_subject_faculty_term_uniq UNIQUE (term_id, course_id, subject_id, faculty_id)
);
CREATE INDEX idx_csf_term ON public.course_subject_faculty (term_id);

CREATE TABLE public.time_slots (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    slot_label TEXT NOT NULL,
    start_time TIME WITHOUT TIME ZONE NOT NULL,
    end_time TIME WITHOUT TIME ZONE NOT NULL,
    day_type TEXT NOT NULL CHECK (day_type = ANY (ARRAY['weekday'::text, 'saturday'::text])),
    slot_type TEXT NOT NULL DEFAULT 'lecture'::text CHECK (slot_type = ANY (ARRAY['lecture'::text, 'recess'::text, 'lunch'::text])),
    is_recess BOOLEAN GENERATED ALWAYS AS (slot_type = 'recess'::text) STORED,
    is_lunch BOOLEAN GENERATED ALWAYS AS (slot_type = 'lunch'::text) STORED,
    sort_order INTEGER NOT NULL,
    CONSTRAINT time_slots_pkey PRIMARY KEY (id)
);


-- 🗓️ STEP 4: Timetable and Scheduling Core Engine

CREATE TABLE public.master_timetable (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    day_type TEXT NOT NULL CHECK (day_type IN ('monday','tuesday','wednesday','thursday','friday','saturday')),
    term_id UUID NOT NULL,
    time_slot_id UUID, -- NULLABLE for Virtual Load
    room_id UUID NOT NULL,
    csf_id UUID NOT NULL,
    course_id UUID NOT NULL,
    subject_id UUID NOT NULL,
    faculty_id UUID NOT NULL,
    virtual_start_time TIME WITHOUT TIME ZONE, -- set only for flexible/no-fixed-slot "Virtual" lectures
    virtual_end_time TIME WITHOUT TIME ZONE,
    is_active BOOLEAN DEFAULT true,
    CONSTRAINT master_timetable_pkey PRIMARY KEY (id),
    CONSTRAINT master_timetable_term_id_fkey FOREIGN KEY (term_id) REFERENCES public.terms(id),
    CONSTRAINT master_timetable_time_slot_id_fkey FOREIGN KEY (time_slot_id) REFERENCES public.time_slots(id),
    CONSTRAINT master_timetable_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id),
    CONSTRAINT master_timetable_csf_id_fkey FOREIGN KEY (csf_id) REFERENCES public.course_subject_faculty(id),
    CONSTRAINT master_timetable_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
    CONSTRAINT master_timetable_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(id) ON DELETE CASCADE,
    CONSTRAINT master_timetable_faculty_id_fkey FOREIGN KEY (faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE
);
-- PARTIAL UNIQUE INDEX (per term): Protects physical rooms, allows infinite Virtual (null slot) lectures
CREATE UNIQUE INDEX idx_master_unique_slot_term ON public.master_timetable (term_id, day_type, time_slot_id, room_id) WHERE time_slot_id IS NOT NULL;
CREATE INDEX idx_master_term ON public.master_timetable (term_id, day_type);


CREATE TABLE public.faculty_leaves (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    faculty_id UUID NOT NULL,
    leave_date DATE NOT NULL,
    leave_type public.leave_type_enum NOT NULL,
    reason TEXT,
    status public.leave_status_enum DEFAULT 'approved'::public.leave_status_enum,
    entered_by UUID,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT faculty_leaves_pkey PRIMARY KEY (id),
    CONSTRAINT faculty_leaves_faculty_id_fkey FOREIGN KEY (faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE,
    CONSTRAINT faculty_leaves_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.admin_users(id) ON DELETE SET NULL,
    CONSTRAINT faculty_leaves_date_fac_uniq UNIQUE (faculty_id, leave_date)
);

CREATE TABLE public.daily_schedule (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    schedule_date DATE NOT NULL,
    master_entry_id UUID,
    time_slot_id UUID, -- NULLABLE for Virtual Load
    room_id UUID NOT NULL,
    csf_id UUID,
    course_id UUID NOT NULL,
    subject_id UUID NOT NULL,
    assigned_faculty_id UUID NOT NULL,
    original_faculty_id UUID,
    virtual_start_time TIME WITHOUT TIME ZONE, -- set only for flexible/no-fixed-slot "Virtual" lectures
    virtual_end_time TIME WITHOUT TIME ZONE,
    is_cancelled BOOLEAN DEFAULT false,
    cancel_reason TEXT,
    is_rescheduled BOOLEAN DEFAULT false,
    generated_by UUID,
    generated_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT daily_schedule_pkey PRIMARY KEY (id),
    CONSTRAINT daily_schedule_master_entry_id_fkey FOREIGN KEY (master_entry_id) REFERENCES public.master_timetable(id) ON DELETE SET NULL,
    CONSTRAINT daily_schedule_time_slot_id_fkey FOREIGN KEY (time_slot_id) REFERENCES public.time_slots(id),
    CONSTRAINT daily_schedule_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.rooms(id),
    CONSTRAINT daily_schedule_csf_id_fkey FOREIGN KEY (csf_id) REFERENCES public.course_subject_faculty(id) ON DELETE SET NULL,
    CONSTRAINT daily_schedule_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE,
    CONSTRAINT daily_schedule_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.subjects(id) ON DELETE CASCADE,
    CONSTRAINT daily_schedule_assigned_faculty_id_fkey FOREIGN KEY (assigned_faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE,
    CONSTRAINT daily_schedule_original_faculty_id_fkey FOREIGN KEY (original_faculty_id) REFERENCES public.faculty(id) ON DELETE SET NULL,
    CONSTRAINT daily_schedule_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES public.admin_users(id) ON DELETE SET NULL
);
-- PARTIAL UNIQUE INDEX: Protects physical daily schedules, allows infinite Virtual (null slot) lectures
CREATE UNIQUE INDEX idx_daily_unique_slot ON public.daily_schedule (schedule_date, time_slot_id, room_id) WHERE time_slot_id IS NOT NULL;


CREATE TABLE public.lecture_execution (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    daily_schedule_id UUID NOT NULL,
    schedule_date DATE NOT NULL,
    actual_faculty_id UUID,
    faculty_status public.faculty_status_enum DEFAULT 'not_marked'::public.faculty_status_enum,
    is_time_changed BOOLEAN DEFAULT false,
    is_room_changed BOOLEAN DEFAULT false,
    is_replaced BOOLEAN DEFAULT false,
    is_modified BOOLEAN GENERATED ALWAYS AS (is_time_changed OR is_room_changed OR is_replaced) STORED,
    time_swap_partner_id UUID,
    actual_start_time TIME WITHOUT TIME ZONE,
    actual_end_time TIME WITHOUT TIME ZONE,
    actual_room_id UUID,
    replacement_faculty_id UUID,
    modification_note TEXT,
    remarks TEXT,
    marked_by UUID,
    marked_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT lecture_execution_pkey PRIMARY KEY (id),
    CONSTRAINT lecture_execution_daily_schedule_id_key UNIQUE (daily_schedule_id),
    CONSTRAINT lecture_execution_daily_schedule_id_fkey FOREIGN KEY (daily_schedule_id) REFERENCES public.daily_schedule(id) ON DELETE CASCADE,
    CONSTRAINT lecture_execution_actual_faculty_id_fkey FOREIGN KEY (actual_faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE,
    CONSTRAINT lecture_execution_time_swap_partner_id_fkey FOREIGN KEY (time_swap_partner_id) REFERENCES public.daily_schedule(id) ON DELETE SET NULL,
    CONSTRAINT lecture_execution_actual_room_id_fkey FOREIGN KEY (actual_room_id) REFERENCES public.rooms(id) ON DELETE SET NULL,
    CONSTRAINT lecture_execution_replacement_faculty_id_fkey FOREIGN KEY (replacement_faculty_id) REFERENCES public.faculty(id) ON DELETE SET NULL,
    CONSTRAINT lecture_execution_marked_by_fkey FOREIGN KEY (marked_by) REFERENCES public.admin_users(id) ON DELETE SET NULL
);

CREATE TABLE public.holidays (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    holiday_date DATE NOT NULL,
    name TEXT NOT NULL,
    declared_by UUID,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT holidays_pkey PRIMARY KEY (id),
    CONSTRAINT holidays_holiday_date_key UNIQUE (holiday_date),
    CONSTRAINT holidays_declared_by_fkey FOREIGN KEY (declared_by) REFERENCES public.admin_users(id) ON DELETE SET NULL
);

CREATE TABLE public.faculty_remarks (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    date DATE NOT NULL,
    start_time TIME WITHOUT TIME ZONE NOT NULL,
    end_time TIME WITHOUT TIME ZONE NOT NULL,
    faculty_id UUID NOT NULL,
    remark TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT faculty_remarks_pkey PRIMARY KEY (id),
    CONSTRAINT faculty_remarks_faculty_id_fkey FOREIGN KEY (faculty_id) REFERENCES public.faculty(id) ON DELETE CASCADE
);

CREATE TABLE public.activity_logs (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    user_id UUID, 
    action_type public.action_type_enum NOT NULL,
    entity_type TEXT NOT NULL, 
    entity_id UUID, 
    description TEXT NOT NULL, 
    old_data JSONB, 
    new_data JSONB, 
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    CONSTRAINT activity_logs_pkey PRIMARY KEY (id),
    CONSTRAINT activity_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.admin_users(id) ON DELETE SET NULL
);


-- 🔐 STEP 5: Row-Level Security (RLS) Configuration
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_subject_faculty ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_timetable ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_leaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lecture_execution ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faculty_remarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- Base RLS Pass-Through Policies

-- Own-profile lookup: getSession()/whoami query this on every page load and
-- after every login, so without this policy RLS silently hides the row and
-- the app treats a real admin as "Account profile not found or inactive".
CREATE POLICY "Allow public read access for authenticated users" ON public.admin_users FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.admin_users FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.terms FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.terms FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.course_subject_faculty FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.course_subject_faculty FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.rooms FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.rooms FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.courses FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.courses FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.subjects FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.subjects FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.faculty FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.faculty FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.time_slots FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.time_slots FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.master_timetable FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.master_timetable FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.daily_schedule FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.daily_schedule FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.lecture_execution FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.lecture_execution FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.faculty_leaves FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.faculty_leaves FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.holidays FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.holidays FOR ALL USING (public.is_admin());

CREATE POLICY "Allow public read access for authenticated users" ON public.faculty_remarks FOR SELECT USING (auth.role() = 'authenticated');
CREATE POLICY "Allow full access for administrators" ON public.faculty_remarks FOR ALL USING (public.is_admin());

-- Append-Only Rules for Activity Logs
CREATE POLICY "Admins can view activity logs" ON public.activity_logs FOR SELECT USING (public.is_admin());
CREATE POLICY "Admins can insert activity logs" ON public.activity_logs FOR INSERT WITH CHECK (public.is_admin());


-- ⚡ STEP 6: Apply Audit Triggers to Monitor Data Changes
CREATE TRIGGER audit_rooms_changes AFTER INSERT OR UPDATE OR DELETE ON public.rooms FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_courses_changes AFTER INSERT OR UPDATE OR DELETE ON public.courses FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_subjects_changes AFTER INSERT OR UPDATE OR DELETE ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_faculty_changes AFTER INSERT OR UPDATE OR DELETE ON public.faculty FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_terms_changes AFTER INSERT OR UPDATE OR DELETE ON public.terms FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_csf_changes AFTER INSERT OR UPDATE OR DELETE ON public.course_subject_faculty FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_master_timetable_changes AFTER INSERT OR UPDATE OR DELETE ON public.master_timetable FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_daily_schedule_changes AFTER INSERT OR UPDATE OR DELETE ON public.daily_schedule FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_lecture_execution_changes AFTER INSERT OR UPDATE OR DELETE ON public.lecture_execution FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_faculty_leaves_changes AFTER INSERT OR UPDATE OR DELETE ON public.faculty_leaves FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_holidays_changes AFTER INSERT OR UPDATE OR DELETE ON public.holidays FOR EACH ROW EXECUTE FUNCTION public.log_table_change();
CREATE TRIGGER audit_faculty_remarks_changes AFTER INSERT OR UPDATE OR DELETE ON public.faculty_remarks FOR EACH ROW EXECUTE FUNCTION public.log_table_change();


-- ==============================================================================
-- 🚀 DEFAULT SYSTEM DATA / SEED DATA
-- ==============================================================================


-- A first academic term (the app needs at least one). Edit the name/dates to match your calendar;
-- add later terms with supabase/add-term-data-template.sql or plain INSERTs into public.terms.
INSERT INTO public.terms (name, start_date, end_date)
VALUES ('Term 1', CURRENT_DATE, CURRENT_DATE + INTERVAL '180 days')
ON CONFLICT (name) DO NOTHING;

-- Ensure the VIRTUAL room automatically exists for slotless/flexible online lectures
INSERT INTO public.rooms (room_code, capacity, is_active) 
VALUES ('VIRTUAL', 1000, true) 
ON CONFLICT (room_code) DO NOTHING;


-- ============================================================
-- 🏷️ STEP 7: App Settings (branding shown in sidebar & PDF exports)
-- ============================================================
-- EDIT the department_name (and logos / edge_function_base_url if
-- needed) below before running, if this isn't for DMMC.

CREATE TABLE public.app_settings (
  id boolean PRIMARY KEY DEFAULT true,
  college_name text NOT NULL DEFAULT 'B. K. Birla College, Kalyan',
  college_subtitle text NOT NULL DEFAULT '(Empowered Autonomous Status)',
  department_name text NOT NULL DEFAULT 'Department of Multimedia and Mass Communication',
  logo_url text NOT NULL DEFAULT 'https://i.ibb.co/8D6qf9gg/tl.png',
  pdf_logo_url text NOT NULL DEFAULT 'https://i.ibb.co/9m1dn3hh/IMG-20260505-WA0001-1-jpg.jpg',
  edge_function_base_url text NOT NULL DEFAULT '',
  updated_at timestamp with time zone DEFAULT now(),
  -- Enforces a single row: id can only ever be TRUE
  CONSTRAINT app_settings_singleton CHECK (id)
);

INSERT INTO public.app_settings (
  id, college_name, college_subtitle, department_name, logo_url, pdf_logo_url, edge_function_base_url
) VALUES (
  true,
  'B. K. Birla College, Kalyan',
  '(Empowered Autonomous Status)',
  'Department of Multimedia and Mass Communication',
  'https://i.ibb.co/8D6qf9gg/tl.png',
  'https://i.ibb.co/9m1dn3hh/IMG-20260505-WA0001-1-jpg.jpg',
  -- ⚠️ Paste this department's own admin-create-user Edge Function URL here
  -- once deployed to THIS Supabase project (see notes at top of this file).
  -- Until then, the "Add User" screen in /users will not work for this department.
  ''
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read app settings"
  ON public.app_settings
  FOR SELECT
  TO authenticated
  USING (true);


-- ============================================================
-- 🔑 STEP 8: Make your first admin a super_admin
-- ============================================================
-- 1. In this Supabase project: Authentication → Users → Add user
--    (enter their email + a temporary password, or invite by email).
-- 2. Copy that user's UUID from the Users table.
-- 3. Uncomment the line below, paste the UUID and their name in, and run it:
--
-- INSERT INTO public.admin_users (id, full_name, role, is_active)
-- VALUES ('PASTE-USER-UUID-HERE', 'Full Name', 'super_admin', true);
