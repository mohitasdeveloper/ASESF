'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createClient } from '@/lib/supabase/client';
import { exportToExcel, exportToPDF, preloadLogoForPDF } from '@/lib/exportHelpers';
import { useToast, ToastContainer } from '@/components/Toast';
import { downloadSubjectTemplate, readSubjectFile, parseSubjectRows, summarize, type BulkRow } from '@/lib/subjectBulk';
import '../list-page.css';

interface Subject {
  id: string;
  subject_name: string;
  subject_code: string | null;
  is_active: boolean;
}

type SortKey = 'subject_code' | 'subject_name';

export default function SubjectsPage() {
  const supabase = createClient();
  const { toasts, toast } = useToast();

  const [rows, setRows] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('subject_name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const [modalOpen, setModalOpen] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [subjectCode, setSubjectCode] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generatedBy, setGeneratedBy] = useState('Admin');

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkRows, setBulkRows] = useState<BulkRow[] | null>(null);
  const [bulkError, setBulkError] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  async function loadData() {
    setLoading(true);
    setLoadError(false);
    try {
      const { data, error } = await supabase
        .from('subjects')
        .select('id, subject_name, subject_code, is_active')
        .order('subject_name');
      if (error) throw error;
      setRows(data || []);
    } catch (e) {
      toast((e as Error).message, 'error');
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const fSearch = search.toLowerCase();
    const out = rows.filter((r) => {
      if (!fSearch) return true;
      const textStr = `${r.subject_code || ''} ${r.subject_name || ''}`.toLowerCase();
      return textStr.includes(fSearch);
    });
    out.sort((a, b) => {
      const cmp = (a[sortKey] || '').toString().localeCompare((b[sortKey] || '').toString(), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return out;
  }, [rows, search, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    setSortDir((d) => (sortKey === key ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
    setSortKey(key);
  }

  function openModal(row: Subject | null) {
    setCurrentId(row?.id ?? null);
    setSubjectCode(row?.subject_code ?? '');
    setSubjectName(row?.subject_name ?? '');
    setIsActive(row?.is_active ?? true);
    setModalOpen(true);
  }
  function closeModal() {
    setModalOpen(false);
    setCurrentId(null);
  }

  async function handleSave() {
    const name = subjectName.trim();
    const code = subjectCode.trim();
    if (!name || !code) {
      toast('Subject Code and Subject Name are required', 'warn');
      return;
    }
    setSaving(true);
    try {
      const payload = { subject_code: code, subject_name: name, is_active: isActive };
      if (currentId) {
        const { error } = await supabase.from('subjects').update(payload).eq('id', currentId);
        if (error) throw error;
        toast('Subject updated successfully');
      } else {
        const { error } = await supabase.from('subjects').insert(payload);
        if (error) throw error;
        toast('Subject created successfully');
      }
      closeModal();
      await loadData();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  function resetBulk() {
    setBulkFileName('');
    setBulkRows(null);
    setBulkError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }
  function openBulk() {
    resetBulk();
    setBulkOpen(true);
  }
  function closeBulk() {
    if (!bulkBusy) setBulkOpen(false);
  }

  async function handleTemplate() {
    try {
      await downloadSubjectTemplate();
    } catch (e) {
      toast('Could not create the template: ' + (e as Error).message, 'error');
    }
  }

  async function handleBulkFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBulkFileName(file.name);
    setBulkRows(null);
    setBulkError('');
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      setBulkError('Please choose an .xlsx, .xls or .csv file.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setBulkError('That file is too large (limit 2 MB).');
      return;
    }
    setBulkBusy(true);
    try {
      const { aoa, firstLine } = await readSubjectFile(file);
      // Compare against what is in the database right now (not the page's possibly-stale list).
      const { data: existing, error } = await supabase.from('subjects').select('subject_code, subject_name');
      if (error) throw error;
      const res = parseSubjectRows(aoa, existing ?? [], firstLine);
      if (res.fileError) setBulkError(res.fileError);
      else if (!res.rows.length) setBulkError('No subjects found. Fill in the "Subjects" sheet starting directly under the header row.');
      else setBulkRows(res.rows);
    } catch (err) {
      setBulkError('Could not read that file: ' + (err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  }

  // Inserts only the rows validated as new. ON CONFLICT DO NOTHING means a code added by someone
  // else in the meantime is skipped rather than failing the batch — existing rows are never changed.
  async function handleBulkImport() {
    const toAdd = (bulkRows ?? []).filter((r) => r.status === 'new');
    if (!toAdd.length) return;
    setBulkBusy(true);
    try {
      let added = 0;
      for (let i = 0; i < toAdd.length; i += 500) {
        const chunk = toAdd.slice(i, i + 500).map((r) => ({ subject_code: r.code, subject_name: r.name, is_active: true }));
        const { data, error } = await supabase
          .from('subjects')
          .upsert(chunk, { onConflict: 'subject_code', ignoreDuplicates: true })
          .select('id');
        if (error) throw error;
        added += data?.length ?? 0;
      }
      const skipped = toAdd.length - added;
      toast(`Added ${added} subject${added === 1 ? '' : 's'}${skipped ? ` (${skipped} already existed and were skipped)` : ''}.`);
      setBulkOpen(false);
      await loadData();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBulkBusy(false);
    }
  }

  const bulkSummary = bulkRows ? summarize(bulkRows) : null;

  function handleExportPdf() {
    if (!filtered.length) return toast('No data to export', 'warn');
    const flat = filtered.map((r) => ({ code: r.subject_code || '—', name: r.subject_name || '—', status: r.is_active ? 'Active' : 'Inactive' }));
    exportToPDF(
      flat,
      [
        { header: 'Subject Code', key: 'code', width: 30 },
        { header: 'Subject Name', key: 'name', width: 60 },
        { header: 'Status', key: 'status', width: 20 },
      ],
      'Subject List',
      'Subjects_Report',
      '',
      generatedBy
    );
  }
  function handleExportExcel() {
    if (!filtered.length) return toast('No data to export', 'warn');
    const flat = filtered.map((r) => ({ code: r.subject_code || '—', name: r.subject_name || '—', status: r.is_active ? 'Active' : 'Inactive' }));
    exportToExcel(
      flat,
      [
        { header: 'Subject Code', key: 'code', width: 15 },
        { header: 'Subject Name', key: 'name', width: 45 },
        { header: 'Status', key: 'status', width: 12 },
      ],
      'Subjects_Report'
    );
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1 className="page-title">Subjects</h1>
          <p className="page-subtitle">Manage all subjects offered across programs</p>
        </div>
      </div>

      <div className="content">
        <div className="filter-card">
          <div style={{ flex: 1 }}>
            <input
              type="text"
              className="table-search"
              placeholder="🔍 Search subject name or code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="export-btns">
            <button className="btn-export" onClick={handleExportExcel}>Excel</button>
            <button className="btn-export" onClick={handleExportPdf}>PDF</button>
            <button className="btn-export" onClick={openBulk}>⬆ Bulk Add</button>
            <button className="btn btn-primary" style={{ height: 38 }} onClick={() => openModal(null)}>
              + Add Subject
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('subject_code')}>Subject Code</th>
                <th className="sortable" onClick={() => toggleSort('subject_name')}>Subject Name</th>
                <th>Status</th>
                <th style={{ width: 100, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr className="empty-row"><td colSpan={4} style={{ textAlign: 'center', padding: '2rem' }}><span className="spin" /> Loading...</td></tr>
              ) : loadError ? (
                <tr className="empty-row"><td colSpan={4} style={{ textAlign: 'center', padding: '2rem', color: 'var(--error)' }}>Error loading data</td></tr>
              ) : filtered.length === 0 ? (
                <tr className="empty-row"><td colSpan={4} style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>No subjects match your search.</td></tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id}>
                    <td style={{ color: 'var(--accent)', fontWeight: 600 }}>{r.subject_code || '—'}</td>
                    <td style={{ fontWeight: 600 }}>{r.subject_name || '—'}</td>
                    <td><span className={`badge ${r.is_active ? 'badge-active' : 'badge-inactive'}`}>{r.is_active ? 'Active' : 'Inactive'}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => openModal(r)}>Edit</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className={`modal-back${modalOpen ? ' open' : ''}`}>
        <div className="modal" style={{ maxWidth: 450 }}>
          <div className="modal-header">
            <div className="modal-title">{currentId ? 'Edit Subject' : 'Add Subject'}</div>
            <button className="btn-icon" style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-muted)' }} onClick={closeModal}>✕</button>
          </div>
          <div className="modal-body">
            <div className="field">
              <label>Subject Code *</label>
              <input type="text" className="modal-input" placeholder="e.g. ACC101" value={subjectCode} onChange={(e) => setSubjectCode(e.target.value)} />
            </div>
            <div className="field">
              <label>Subject Name *</label>
              <input type="text" className="modal-input" placeholder="e.g. Financial Accounting" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} />
            </div>
            <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.75rem', marginTop: '0.5rem' }}>
              <label className="toggle-switch">
                <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                <span className="toggle-track" />
              </label>
              <label style={{ margin: 0, fontWeight: 600, color: 'var(--text-primary)' }}>Active</label>
            </div>
          </div>
          <div className="modal-footer">
            <button className="btn btn-ghost" onClick={closeModal}>Cancel</button>
            <button className="btn btn-primary" disabled={saving} onClick={handleSave}>Save Subject</button>
          </div>
        </div>
      </div>

      <div className={`modal-back${bulkOpen ? ' open' : ''}`}>
        <div className="modal" style={{ maxWidth: 780 }}>
          <div className="modal-header">
            <div className="modal-title">Bulk Add Subjects</div>
            <button className="btn-icon" style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: 'var(--text-muted)' }} onClick={closeBulk}>✕</button>
          </div>
          <div className="modal-body" style={{ gap: '1rem', maxHeight: '68vh', overflowY: 'auto' }}>
            <div>
              <div style={{ fontWeight: 600, marginBottom: '0.35rem' }}>Step 1 — Download the empty template</div>
              <div className="field-hint" style={{ marginBottom: '0.5rem' }}>One subject per row: Subject Code and Subject Name. An Instructions sheet is included.</div>
              <button className="btn-export" onClick={handleTemplate}>⬇ Download template</button>
            </div>

            <div>
              <div style={{ fontWeight: 600, marginBottom: '0.35rem' }}>Step 2 — Upload the filled file</div>
              <div className="field-hint" style={{ marginBottom: '0.5rem' }}>
                .xlsx, .xls or .csv. You&apos;ll see a preview first — nothing is saved until you click Import.
                Subject codes that already exist are skipped and never changed.
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                <button className="btn-export" disabled={bulkBusy} onClick={() => fileInputRef.current?.click()}>⬆ Choose file…</button>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{bulkFileName || 'No file chosen'}</span>
                <input ref={fileInputRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleBulkFile} />
              </div>
            </div>

            {bulkBusy && !bulkRows && (
              <div style={{ color: 'var(--text-muted)' }}><span className="spin" /> Reading file…</div>
            )}
            {bulkError && (
              <div style={{ color: 'var(--error)', fontSize: '0.85rem', fontWeight: 500 }}>{bulkError}</div>
            )}

            {bulkRows && bulkSummary && (
              <div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
                  <span className="badge badge-active">{bulkSummary.added} new</span>
                  <span className="badge badge-inactive">{bulkSummary.skipped} skipped (already exist / repeated)</span>
                  {bulkSummary.errors > 0 && <span className="badge badge-rejected">{bulkSummary.errors} with errors</span>}
                </div>
                {bulkSummary.errors > 0 && (
                  <div className="field-hint" style={{ marginBottom: '0.6rem' }}>
                    Rows with errors will not be imported. You can fix them and upload the file again — subjects already
                    added are skipped automatically, so re-uploading is safe.
                  </div>
                )}
                <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 60 }}>Row</th>
                        <th>Subject Code</th>
                        <th>Subject Name</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bulkRows.map((r) => (
                        <tr key={r.line}>
                          <td style={{ color: 'var(--text-muted)' }}>{r.line}</td>
                          <td style={{ fontWeight: 600 }}>{r.code || '—'}</td>
                          <td>{r.name || '—'}</td>
                          <td>
                            <span className={`badge ${r.status === 'new' ? 'badge-active' : r.status === 'error' ? 'badge-rejected' : 'badge-inactive'}`}>
                              {r.status === 'new' ? 'New' : r.status === 'error' ? 'Error' : 'Skipped'}
                            </span>
                            {r.message && <div style={{ fontSize: '0.75rem', color: r.status === 'error' ? 'var(--error)' : 'var(--text-muted)', marginTop: 2 }}>{r.message}</div>}
                            {r.warning && <div style={{ fontSize: '0.75rem', color: 'var(--warn)', marginTop: 2 }}>⚠ {r.warning}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
          <div className="modal-footer">
            <button className="btn btn-ghost" disabled={bulkBusy} onClick={closeBulk}>Cancel</button>
            <button className="btn btn-primary" disabled={bulkBusy || !bulkSummary || bulkSummary.added === 0} onClick={handleBulkImport}>
              {bulkBusy && bulkRows ? 'Importing…' : `Import ${bulkSummary?.added ?? 0} new subject${bulkSummary?.added === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>

      <ToastContainer toasts={toasts} />
    </>
  );
}
