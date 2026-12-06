'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createClient } from '@/lib/supabase/client';
import { exportToExcel, exportToPDF, preloadLogoForPDF } from '@/lib/exportHelpers';
import { useToast, ToastContainer } from '@/components/Toast';
import TomSelectField from '@/components/TomSelectField';
import { getTerms, initialTermId, saveTermId, type Term } from '@/lib/terms';
import { validateEntryRows, mappingKey } from '@/lib/csfEntry';
import '../list-page.css';

interface CourseRef {
  id: string;
  year: string;
  program: string;
  division: string | null;
}
interface SubjectRef {
  id: string;
  subject_name: string;
  subject_code: string | null;
}
interface FacultyRef {
  id: string;
  full_name: string;
}
interface CsfRow {
  id: string;
  is_active: boolean;
  course_id: string;
  subject_id: string;
  faculty_id: string;
  course: CourseRef | null;
  subject: SubjectRef | null;
  faculty: FacultyRef | null;
}
/** One line of the on-screen "Add mappings" form. */
interface EntryRow {
  key: number;
  course: string;
  subject: string;
  faculty: string;
  /** Put the cursor in the Subject dropdown when this row appears (fast repeated entry). */
  focusSubject?: boolean;
}

const CSF_SELECT = `
  id, is_active, course_id, subject_id, faculty_id,
  course:courses!course_id(id, year, program, division),
  subject:subjects!subject_id(id, subject_name, subject_code),
  faculty:faculty!faculty_id(id, full_name)
`;

const collator = new Intl.Collator(undefined, { numeric: true });

function cName(c: CourseRef | null | undefined) {
  if (!c) return '—';
  return c.division ? `${c.year} ${c.program} ${c.division}` : `${c.year} ${c.program}`;
}

type SortKey = 'course' | 'code' | 'subject' | 'faculty';

const cardStyle: CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 12,
  padding: '1.25rem',
  marginBottom: '1.25rem',
};
const rowStyle: CSSProperties = { display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' };
const fieldStyle: CSSProperties = { flex: '1 1 220px', minWidth: 0 };

export default function CsfMappingPage() {
  const supabase = createClient();
  const { toasts, toast } = useToast();

  const [terms, setTerms] = useState<Term[]>([]);
  const [termId, setTermId] = useState('');
  const [csfData, setCsfData] = useState<CsfRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const [courses, setCourses] = useState<CourseRef[]>([]);
  const [subjects, setSubjects] = useState<SubjectRef[]>([]);
  const [faculty, setFaculty] = useState<FacultyRef[]>([]);
  const [dropdownsLoading, setDropdownsLoading] = useState(true);

  const [filterCourse, setFilterCourse] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('subject');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // On-screen entry form
  const nextKey = useRef(2);
  const [rows, setRows] = useState<EntryRow[]>([{ key: 1, course: '', subject: '', faculty: '' }]);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  // On-screen edit card
  const editRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<CsfRow | null>(null);
  const [eCourse, setECourse] = useState('');
  const [eSubject, setESubject] = useState('');
  const [eFaculty, setEFaculty] = useState('');
  const [eActive, setEActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);

  const [generatedBy, setGeneratedBy] = useState('Admin');

  useEffect(() => {
    preloadLogoForPDF();
    (async () => {
      const { data: authData } = await supabase.auth.getUser();
      if (authData.user) {
        const { data } = await supabase.from('admin_users').select('full_name').eq('id', authData.user.id).maybeSingle();
        if (data?.full_name) setGeneratedBy(data.full_name);
      }
    })();
  }, [supabase]);

  async function loadDropdowns() {
    setDropdownsLoading(true);
    const [cRes, sRes, fRes] = await Promise.all([
      supabase.from('courses').select('id, year, program, division').eq('is_active', true),
      supabase.from('subjects').select('id, subject_name, subject_code').eq('is_active', true).order('subject_name'),
      supabase.from('faculty').select('id, full_name').eq('is_active', true).order('full_name'),
    ]);
    setCourses(cRes.data || []);
    setSubjects(sRes.data || []);
    setFaculty(fRes.data || []);
    setDropdownsLoading(false);
  }

  async function loadData() {
    setLoading(true);
    setLoadError(false);
    try {
      const { data, error } = await supabase.from('course_subject_faculty').select(CSF_SELECT).eq('term_id', termId);
      if (error) throw error;
      setCsfData((data as unknown as CsfRow[]) || []);
    } catch (e) {
      toast((e as Error).message, 'error');
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDropdowns();
    (async () => {
      try {
        const t = await getTerms();
        setTerms(t);
        // The term you used last time (remembered across pages), else the term today falls in.
        setTermId(initialTermId(t));
        if (!t.length) setLoading(false);
      } catch (e) {
        toast((e as Error).message, 'error');
        setLoadError(true);
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (termId) loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId]);

  // Bring the edit card into view when "Edit" is clicked on a row further down the page.
  useEffect(() => {
    if (editing) editRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [editing]);

  const termName = terms.find((t) => t.id === termId)?.name ?? '';

  function changeTerm(id: string) {
    setTermId(id);
    saveTermId(id);
    setEditing(null);
  }

  // Option lists are memoized so the dropdowns are built once, not rebuilt on every keystroke.
  const courseOptions = useMemo(
    () => courses.map((c) => ({ value: c.id, label: cName(c) })).sort((a, b) => collator.compare(a.label, b.label)),
    [courses]
  );
  const subjectOptions = useMemo(
    () => subjects.map((s) => ({ value: s.id, label: s.subject_code ? `${s.subject_code} - ${s.subject_name}` : s.subject_name })),
    [subjects]
  );
  const facultyOptions = useMemo(() => faculty.map((f) => ({ value: f.id, label: `Prof. ${f.full_name}` })), [faculty]);

  const existingKeys = useMemo(() => new Set(csfData.map((r) => mappingKey(r.course_id, r.subject_id, r.faculty_id))), [csfData]);

  const filtered = useMemo(() => {
    const fSearch = search.toLowerCase();
    const out = csfData.filter((r) => {
      if (filterCourse && r.course_id !== filterCourse) return false;
      if (filterSubject && r.subject_id !== filterSubject) return false;
      if (fSearch) {
        const textStr = `${cName(r.course)} ${r.subject?.subject_code || ''} ${r.subject?.subject_name || ''} ${r.faculty?.full_name || ''}`.toLowerCase();
        if (!textStr.includes(fSearch)) return false;
      }
      return true;
    });

    const keyFn: Record<SortKey, (r: CsfRow) => string> = {
      course: (r) => cName(r.course),
      code: (r) => r.subject?.subject_code || '',
      subject: (r) => r.subject?.subject_name || '',
      faculty: (r) => r.faculty?.full_name || '',
    };
    out.sort((a, b) => {
      const cmp = collator.compare(keyFn[sortKey](a), keyFn[sortKey](b));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return out;
  }, [csfData, filterCourse, filterSubject, search, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    setSortDir((d) => (sortKey === key ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
    setSortKey(key);
  }

  // ---------- Add form ----------
  function newRow(course = '', focusSubject = false): EntryRow {
    return { key: nextKey.current++, course, subject: '', faculty: '', focusSubject };
  }
  function clearError(key: number) {
    setRowErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }
  function updateRow(key: number, patch: Partial<EntryRow>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    clearError(key);
  }
  // "Add more": a new line that keeps the previous line's course, cursor in Subject.
  function addRow() {
    setRows((prev) => [...prev, newRow(prev[prev.length - 1]?.course ?? '', true)]);
  }
  function removeRow(key: number) {
    setRows((prev) => (prev.length === 1 ? [newRow(prev[0].course)] : prev.filter((r) => r.key !== key)));
    clearError(key);
  }
  function clearRows() {
    setRows([newRow()]);
    setRowErrors({});
  }

  const fillable = rows.filter((r) => r.subject || r.faculty).length;

  async function handleSaveRows() {
    if (!termId) {
      toast('No term selected. Create a term first.', 'warn');
      return;
    }
    if (!fillable) {
      toast('Pick a subject and faculty for at least one line.', 'warn');
      return;
    }

    // Validate every line before saving anything, so a typo never leaves a half-saved batch.
    const { toAdd, alreadyMapped, errors } = validateEntryRows(rows, existingKeys);

    const errorList = Object.values(errors);
    if (errorList.length) {
      setRowErrors(errors);
      toast(errorList[0] + (errorList.length > 1 ? ` (and ${errorList.length - 1} more)` : ''), 'warn');
      return;
    }
    if (!toAdd.length) {
      toast(`Already mapped in ${termName || 'this term'} — nothing new to add.`, 'warn');
      return;
    }

    setSaving(true);
    try {
      const payload = toAdd.map((r) => ({ term_id: termId, course_id: r.course, subject_id: r.subject, faculty_id: r.faculty, is_active: true }));
      // ON CONFLICT DO NOTHING: a mapping someone else just added is skipped, never overwritten.
      const { data, error } = await supabase
        .from('course_subject_faculty')
        .upsert(payload, { onConflict: 'term_id,course_id,subject_id,faculty_id', ignoreDuplicates: true })
        .select(CSF_SELECT);
      if (error) throw error;
      const inserted = (data as unknown as CsfRow[]) || [];
      const skipped = alreadyMapped + (toAdd.length - inserted.length);

      setCsfData((prev) => [...prev, ...inserted]); // in place — no reload
      setRows([newRow(toAdd[toAdd.length - 1].course, true)]); // ready for the next one, same course
      setRowErrors({});
      toast(`Saved ${inserted.length} mapping${inserted.length === 1 ? '' : 's'} to ${termName}${skipped ? ` (${skipped} already existed)` : ''}.`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  // ---------- Edit card ----------
  function startEdit(r: CsfRow) {
    setEditing(r);
    setECourse(r.course_id);
    setESubject(r.subject_id);
    setEFaculty(r.faculty_id);
    setEActive(r.is_active);
  }

  async function handleSaveEdit() {
    if (!editing) return;
    if (!eCourse || !eSubject || !eFaculty) {
      toast('Please choose a course, subject and faculty', 'warn');
      return;
    }
    setEditSaving(true);
    try {
      const { data, error } = await supabase
        .from('course_subject_faculty')
        .update({ course_id: eCourse, subject_id: eSubject, faculty_id: eFaculty, is_active: eActive })
        .eq('id', editing.id)
        .select(CSF_SELECT)
        .single();
      if (error) throw error;

      // Master Timetable rows keep their own copy of course/subject/faculty (the Daily Scheduler
      // generates from it). Keep them in step so the timetable doesn't carry on with the old teacher.
      const identityChanged = eCourse !== editing.course_id || eSubject !== editing.subject_id || eFaculty !== editing.faculty_id;
      let syncFailed = false;
      if (identityChanged) {
        const { error: mErr } = await supabase
          .from('master_timetable')
          .update({ course_id: eCourse, subject_id: eSubject, faculty_id: eFaculty })
          .eq('csf_id', editing.id);
        if (mErr) syncFailed = true;
      }

      setCsfData((prev) => prev.map((x) => (x.id === editing.id ? (data as unknown as CsfRow) : x)));
      setEditing(null);
      if (syncFailed) toast('Mapping updated, but its Master Timetable entries could not be updated — please check the Master Timetable.', 'warn');
      else toast('Mapping updated');
    } catch (e) {
      const err = e as { code?: string; message: string };
      if (err.code === '23505') toast(`A mapping with this course, subject and faculty already exists in ${termName || 'this term'}.`, 'warn');
      else toast(err.message, 'error');
    } finally {
      setEditSaving(false);
    }
  }

  // ---------- Exports ----------
  function handleExportPdf() {
    if (!filtered.length) return toast('No data to export', 'warn');
    const flat = filtered.map((r) => ({
      course: cName(r.course),
      code: r.subject?.subject_code || '—',
      subject: r.subject?.subject_name || '—',
      faculty: `Prof. ${r.faculty?.full_name || '—'}`,
      status: r.is_active ? 'Active' : 'Inactive',
    }));
    exportToPDF(
      flat,
      [
        { header: 'Course', key: 'course', width: 25 },
        { header: 'Subject Code', key: 'code', width: 20 },
        { header: 'Subject Name', key: 'subject', width: 40 },
        { header: 'Faculty', key: 'faculty', width: 30 },
        { header: 'Status', key: 'status', width: 15 },
      ],
      'Course-Subject-Faculty Mapping',
      `CSF_Mapping_Report_${termName.replace(/\s+/g, '_')}`,
      termName,
      generatedBy
    );
  }
  function handleExportExcel() {
    if (!filtered.length) return toast('No data to export', 'warn');
    const flat = filtered.map((r) => ({
      course: cName(r.course),
      code: r.subject?.subject_code || '—',
      subject: r.subject?.subject_name || '—',
      faculty: `Prof. ${r.faculty?.full_name || '—'}`,
      status: r.is_active ? 'Active' : 'Inactive',
    }));
    exportToExcel(
      flat,
      [
        { header: 'Course', key: 'course', width: 25 },
        { header: 'Subject Code', key: 'code', width: 15 },
        { header: 'Subject Name', key: 'subject', width: 40 },
        { header: 'Faculty', key: 'faculty', width: 30 },
        { header: 'Status', key: 'status', width: 12 },
      ],
      `CSF_Mapping_Report_${termName.replace(/\s+/g, '_')}`
    );
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1 className="page-title">CSF Mapping</h1>
          <p className="page-subtitle">Manage relationships between Courses, Subjects, and Faculties</p>
        </div>
      </div>

      <div className="content">
        {/* Filters */}
        <div className="filter-card">
          <div className="field">
            <label>Term</label>
            <select value={termId} onChange={(e) => changeTerm(e.target.value)} disabled={!terms.length}>
              {!terms.length && <option value="">No terms</option>}
              {terms.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Filter by Course</label>
            {!dropdownsLoading && (
              <TomSelectField options={courseOptions} value={filterCourse} onChange={setFilterCourse} placeholder="All Courses" allowEmptyOption />
            )}
          </div>
          <div className="field">
            <label>Filter by Subject</label>
            {!dropdownsLoading && (
              <TomSelectField options={subjectOptions} value={filterSubject} onChange={setFilterSubject} placeholder="All Subjects" allowEmptyOption />
            )}
          </div>
          <div className="field">
            <label>Search Data</label>
            <input type="text" className="table-search" placeholder="🔍 Search text..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="export-btns">
            <button className="btn-export" onClick={handleExportExcel}>Excel</button>
            <button className="btn-export" onClick={handleExportPdf}>PDF</button>
          </div>
        </div>

        {/* Edit card — only while editing a row */}
        {editing && (
          <div ref={editRef} style={{ ...cardStyle, borderColor: 'var(--accent)' }}>
            <div style={{ fontWeight: 700, marginBottom: '0.9rem' }}>
              Editing mapping <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>in {termName}</span>
            </div>
            <div style={rowStyle}>
              <div className="field" style={fieldStyle}>
                <label>Course</label>
                <TomSelectField key={`ec-${editing.id}`} options={courseOptions} value={eCourse} onChange={setECourse} placeholder="Select course…" />
              </div>
              <div className="field" style={fieldStyle}>
                <label>Subject</label>
                <TomSelectField key={`es-${editing.id}`} options={subjectOptions} value={eSubject} onChange={setESubject} placeholder="Select subject…" />
              </div>
              <div className="field" style={fieldStyle}>
                <label>Faculty</label>
                <TomSelectField key={`ef-${editing.id}`} options={facultyOptions} value={eFaculty} onChange={setEFaculty} placeholder="Select faculty…" />
              </div>
              <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem', paddingBottom: 8 }}>
                <label className="toggle-switch">
                  <input type="checkbox" checked={eActive} onChange={(e) => setEActive(e.target.checked)} />
                  <span className="toggle-track" />
                </label>
                <span style={{ fontWeight: 600 }}>Active</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
              <button className="btn btn-primary" disabled={editSaving} onClick={handleSaveEdit}>{editSaving ? 'Saving…' : 'Update mapping'}</button>
              <button className="btn btn-ghost" disabled={editSaving} onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
        )}

        {/* Add mappings — always on screen */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
            <div style={{ fontWeight: 700 }}>
              Add mappings <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>to</span>{' '}
              <span className="badge badge-active">{termName || 'no term'}</span>
            </div>
            <div className="field-hint">Course · Subject · Faculty. Use &ldquo;+ Add more&rdquo; for several lines, then save once.</div>
          </div>

          {!terms.length && !loading ? (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>No terms exist yet. Create a term first (see the README, &ldquo;Starting a new term&rdquo;).</div>
          ) : (
            <>
              {rows.map((r, i) => (
                <div key={r.key} style={{ marginBottom: '0.6rem' }}>
                  <div
                    style={{
                      ...rowStyle,
                      padding: '0.35rem',
                      borderRadius: 10,
                      border: rowErrors[r.key] ? '1px solid var(--error)' : '1px solid transparent',
                    }}
                  >
                    <div style={{ width: 22, paddingBottom: 10, color: 'var(--text-muted)', fontWeight: 600, fontSize: '0.8rem' }}>{i + 1}</div>
                    <div className="field" style={fieldStyle}>
                      {i === 0 && <label>Course</label>}
                      {!dropdownsLoading && (
                        <TomSelectField options={courseOptions} value={r.course} onChange={(v) => updateRow(r.key, { course: v })} placeholder="Select course…" />
                      )}
                    </div>
                    <div className="field" style={fieldStyle}>
                      {i === 0 && <label>Subject</label>}
                      {!dropdownsLoading && (
                        <TomSelectField
                          options={subjectOptions}
                          value={r.subject}
                          onChange={(v) => updateRow(r.key, { subject: v })}
                          placeholder="Select subject…"
                          autoFocus={r.focusSubject}
                        />
                      )}
                    </div>
                    <div className="field" style={fieldStyle}>
                      {i === 0 && <label>Faculty</label>}
                      {!dropdownsLoading && (
                        <TomSelectField options={facultyOptions} value={r.faculty} onChange={(v) => updateRow(r.key, { faculty: v })} placeholder="Select faculty…" />
                      )}
                    </div>
                    <button
                      className="btn btn-ghost btn-sm"
                      style={{ marginBottom: 6 }}
                      title="Remove this line"
                      aria-label={`Remove line ${i + 1}`}
                      onClick={() => removeRow(r.key)}
                    >
                      ✕
                    </button>
                  </div>
                  {rowErrors[r.key] && <div style={{ color: 'var(--error)', fontSize: '0.75rem', margin: '0.2rem 0 0 2rem' }}>{rowErrors[r.key]}</div>}
                </div>
              ))}

              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.9rem' }}>
                <button className="btn btn-ghost" onClick={addRow}>+ Add more</button>
                <button className="btn btn-primary" disabled={saving || !termId || !fillable} onClick={handleSaveRows}>
                  {saving ? 'Saving…' : fillable > 1 ? `Save ${fillable} mappings` : 'Save mapping'}
                </button>
                {(rows.length > 1 || fillable > 0) && (
                  <button className="btn btn-ghost" disabled={saving} onClick={clearRows}>Clear</button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Table */}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('course')}>Course</th>
                <th className="sortable" onClick={() => toggleSort('code')}>Sub Code</th>
                <th className="sortable" onClick={() => toggleSort('subject')}>Subject Name</th>
                <th className="sortable" onClick={() => toggleSort('faculty')}>Faculty</th>
                <th>Status</th>
                <th style={{ width: 100, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr className="empty-row"><td colSpan={6} style={{ textAlign: 'center', padding: '2rem' }}><span className="spin" /> Loading...</td></tr>
              ) : loadError ? (
                <tr className="empty-row"><td colSpan={6} style={{ textAlign: 'center', padding: '2rem', color: 'var(--error)' }}>Error loading data</td></tr>
              ) : filtered.length === 0 ? (
                <tr className="empty-row"><td colSpan={6} style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>No mappings match your filters{termName ? ` in ${termName}` : ''}.</td></tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} style={editing?.id === r.id ? { background: 'var(--bg-hover)' } : undefined}>
                    <td><strong>{cName(r.course)}</strong></td>
                    <td style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.subject?.subject_code || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{r.subject?.subject_name || '—'}</td>
                    <td>Prof. {r.faculty?.full_name || '—'}</td>
                    <td><span className={`badge ${r.is_active ? 'badge-active' : 'badge-inactive'}`}>{r.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => startEdit(r)}>Edit</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ToastContainer toasts={toasts} />
    </>
  );
}
