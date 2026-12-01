import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  ClassroomCharacter,
  ClassroomLanguage,
  ClassroomStudentRecord,
} from '../types/classroom';
import type { StrokeNumberPos } from '../types/kana';
import {
  adminApplyUpdate,
  adminBulkDeleteStudents,
  adminCreateCharacter,
  adminCreateLanguage,
  adminCreateStudent,
  adminDeleteCharacter,
  adminDeleteLanguage,
  adminDeleteStudent,
  adminGetUpdateStatus,
  adminListCharacters,
  adminListLanguages,
  adminListStudents,
  adminUpdateCharacter,
  adminUpdateLanguage,
  adminUpdateStudent,
  type AppUpdateStatus,
} from '../utils/classroomApi';
import { createDefaultProgressData } from '../utils/progressStorage';
import {
  getBuiltinCharacters,
  mergeCharactersWithOverrides,
} from '../utils/languageCharacters';
import { AdminStrokeEditor, type EditableStrokeCharacter } from './AdminStrokeEditor';
import { ScriptTabs } from './ScriptTabs';

interface AdminDashboardProps {
  onBack: () => void;
  onLanguagesChanged: () => void;
  initialUpdateStatus?: AppUpdateStatus | null;
  onUpdateStatusChange?: (status: AppUpdateStatus | null) => void;
  refreshKey?: number;
}

type AdminTab = 'languages' | 'students' | 'progress';

export function AdminDashboard({
  onBack,
  onLanguagesChanged,
  initialUpdateStatus = null,
  onUpdateStatusChange,
  refreshKey = 0,
}: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('languages');
  const [languages, setLanguages] = useState<ClassroomLanguage[]>([]);
  const [students, setStudents] = useState<ClassroomStudentRecord[]>([]);
  const [selectedLangId, setSelectedLangId] = useState<string | null>(null);
  const [characters, setCharacters] = useState<ClassroomCharacter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(initialUpdateStatus);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [updateNotice, setUpdateNotice] = useState<string | null>(null);

  // Add Language form
  const [newLangName, setNewLangName] = useState('');
  const [newLangScripts, setNewLangScripts] = useState('Vowels, Consonants');

  // Edit Language modal
  const [editingLanguage, setEditingLanguage] = useState<ClassroomLanguage | null>(null);
  const [editLangName, setEditLangName] = useState('');
  const [editLangScripts, setEditLangScripts] = useState('');

  // Stroke editor modal
  const [selectedScriptFilter, setSelectedScriptFilter] = useState<string>('');
  const [editingTarget, setEditingTarget] = useState<{
    overrideId: string | null;
    initial: EditableStrokeCharacter | null;
  } | null>(null);

  // Add Student form
  const [newStudentName, setNewStudentName] = useState('');
  const [newStudentUser, setNewStudentUser] = useState('');
  const [newStudentEmail, setNewStudentEmail] = useState('');
  const [newStudentPin, setNewStudentPin] = useState('');
  const [newStudentAssigned, setNewStudentAssigned] = useState<string[] | null>(null);

  // Student password reset, visibility, share & bulk delete selection
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [resettingPwStudentId, setResettingPwStudentId] = useState<string | null>(null);
  const [resetPwValue, setResetPwValue] = useState('');
  const [revealedPwIds, setRevealedPwIds] = useState<Set<string>>(new Set());
  const [copiedStudentId, setCopiedStudentId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { mode: 'single'; student: ClassroomStudentRecord }
    | { mode: 'bulk'; ids: string[] }
    | null
  >(null);

  // Expanded progress student
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);

  const generatePassword = (length = 8): string => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [langs, studs] = await Promise.all([adminListLanguages(), adminListStudents()]);
      setLanguages(langs);
      setStudents(studs);
      setSelectedLangId((prev) => {
        if (prev && langs.some((l) => l.id === prev)) return prev;
        return langs.find((l) => !l.isBuiltin)?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load classroom data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshKey]);

  const selectedLanguage = languages.find((l) => l.id === selectedLangId) ?? null;

  const loadCharacters = useCallback(async (langId: string) => {
    try {
      const chars = await adminListCharacters(langId);
      setCharacters(chars);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load characters');
    }
  }, []);

  useEffect(() => {
    if (selectedLangId && selectedLanguage) {
      setSelectedScriptFilter(selectedLanguage.scripts[0]?.id ?? '');
      void loadCharacters(selectedLangId);
    } else {
      setCharacters([]);
    }
  }, [selectedLangId, selectedLanguage, loadCharacters]);

  const toggleTimersRef = useRef<Map<string, number>>(new Map());
  const toggleSeqRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const timers = toggleTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const handleToggleLanguageEnabled = (lang: ClassroomLanguage) => {
    const nextEnabled = !lang.enabled;
    const enabledCount = languages.filter((l) => l.enabled).length;
    if (!nextEnabled && enabledCount <= 1) {
      setError('At least one language must remain enabled.');
      return;
    }

    const prevEnabled = lang.enabled;
    const nextSeq = (toggleSeqRef.current.get(lang.id) ?? 0) + 1;
    toggleSeqRef.current.set(lang.id, nextSeq);

    // Optimistic UI update
    setLanguages((prev) =>
      prev.map((l) => (l.id === lang.id ? { ...l, enabled: nextEnabled } : l))
    );

    const existingTimer = toggleTimersRef.current.get(lang.id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
    }

    const timerId = window.setTimeout(async () => {
      toggleTimersRef.current.delete(lang.id);
      try {
        const updated = await adminUpdateLanguage(lang.id, { enabled: nextEnabled });
        if (toggleSeqRef.current.get(lang.id) !== nextSeq) return;
        setLanguages((prev) => prev.map((l) => (l.id === lang.id ? updated : l)));
        onLanguagesChanged();
      } catch (err) {
        if (toggleSeqRef.current.get(lang.id) !== nextSeq) return;
        setLanguages((prev) =>
          prev.map((l) => (l.id === lang.id ? { ...l, enabled: prevEnabled } : l))
        );
        setError(err instanceof Error ? err.message : 'Failed to update language');
      }
    }, 350);

    toggleTimersRef.current.set(lang.id, timerId);
  };

  const enabledLanguagesCount = languages.filter((l) => l.enabled).length;

  const renderLanguageToggle = (lang: ClassroomLanguage) => {
    const isLastEnabled = lang.enabled && enabledLanguagesCount <= 1;
    return (
      <div className="admin-switch-wrap">
        <span className="admin-switch-label">
          {lang.enabled ? 'ENABLED' : 'DISABLED'}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={lang.enabled}
          aria-label={`Toggle ${lang.name}`}
          disabled={isLastEnabled}
          title={
            isLastEnabled
              ? 'At least one language must remain enabled'
              : `Toggle ${lang.name}`
          }
          className={`admin-switch ${lang.enabled ? 'is-on' : ''}`}
          onClick={() => handleToggleLanguageEnabled(lang)}
        >
          <span className="admin-switch-thumb" />
        </button>
      </div>
    );
  };

  const handleCreateLanguage = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newLangName.trim();
    if (!name) return;
    const scripts = newLangScripts
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label) => ({
        id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'default',
        label,
      }));
    try {
      const created = await adminCreateLanguage({
        name,
        scripts:
          scripts.length > 0
            ? scripts
            : [
                { id: 'vowels', label: 'Vowels' },
                { id: 'consonants', label: 'Consonants' },
              ],
        enabled: true,
      });
      setLanguages((prev) => [...prev, created]);
      setSelectedLangId(created.id);
      setNewLangName('');
      setNewLangScripts('Vowels, Consonants');
      onLanguagesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create language');
    }
  };

  const handleDeleteLanguage = async (lang: ClassroomLanguage) => {
    if (lang.isBuiltin) return;
    if (lang.enabled && enabledLanguagesCount <= 1) {
      setError('At least one language must remain enabled.');
      return;
    }
    try {
      await adminDeleteLanguage(lang.id);
      setLanguages((prev) => prev.filter((l) => l.id !== lang.id));
      if (selectedLangId === lang.id) setSelectedLangId(null);
      onLanguagesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete language');
    }
  };

  const openEditLanguage = (lang: ClassroomLanguage) => {
    setEditingLanguage(lang);
    setEditLangName(lang.name);
    setEditLangScripts(lang.scripts.map((s) => s.label).join(', '));
  };

  const handleSaveLanguageEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLanguage) return;
    const name = editLangName.trim();
    if (!name) {
      setError('Language name cannot be empty.');
      return;
    }

    const existingByLabel = new Map(
      editingLanguage.scripts.map((s) => [s.label.toLowerCase(), s.id])
    );
    const parsedScripts = editLangScripts
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((label, idx) => ({
        id:
          existingByLabel.get(label.toLowerCase()) ||
          label.toLowerCase().replace(/[^a-z0-9]+/g, '-') ||
          `script-${idx + 1}`,
        label,
      }));

    if (parsedScripts.length === 0) {
      setError('At least one script is required.');
      return;
    }

    try {
      const updated = await adminUpdateLanguage(editingLanguage.id, {
        name,
        scripts: parsedScripts,
      });
      setLanguages((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      setEditingLanguage(null);
      onLanguagesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update language');
    }
  };

  const handleSaveCharacter = async (payload: {
    scriptId: string;
    char: string;
    romaji: string;
    strokes: string[];
    numberPositions: StrokeNumberPos[];
  }) => {
    if (!selectedLanguage || !editingTarget) return;
    if (editingTarget.overrideId) {
      await adminUpdateCharacter(editingTarget.overrideId, payload);
    } else {
      await adminCreateCharacter(selectedLanguage.id, payload);
    }
    setEditingTarget(null);
    await loadCharacters(selectedLanguage.id);
    await loadAll();
    onLanguagesChanged();
  };

  const handleDeleteCharacter = async (charId: string) => {
    if (!selectedLanguage) return;
    try {
      await adminDeleteCharacter(charId);
      await loadCharacters(selectedLanguage.id);
      await loadAll();
      onLanguagesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete character');
    }
  };

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudentName.trim() || !newStudentPin.trim()) return;
    const username = (newStudentUser.trim() || newStudentName.trim()).toLowerCase();
    try {
      const created = await adminCreateStudent({
        displayName: newStudentName.trim(),
        username,
        email: newStudentEmail.trim() || null,
        pin: newStudentPin.trim(),
        assignedLanguages: newStudentAssigned,
      });
      setStudents((prev) => [...prev, created]);
      setNewStudentName('');
      setNewStudentUser('');
      setNewStudentEmail('');
      setNewStudentPin('');
      setNewStudentAssigned(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create student');
    }
  };

  const handleToggleStudentLang = async (student: ClassroomStudentRecord, langId: string) => {
    const enabledLangIds = languages.filter((l) => l.enabled).map((l) => l.id);
    const current = student.assignedLanguages ?? enabledLangIds;
    const next = current.includes(langId)
      ? current.filter((id) => id !== langId)
      : [...current, langId];
    try {
      const updated = await adminUpdateStudent(student.id, { assignedLanguages: next });
      setStudents((prev) => prev.map((s) => (s.id === student.id ? updated : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update assignments');
    }
  };

  const handleSaveStudentPassword = async (studentId: string) => {
    const trimmed = resetPwValue.trim();
    if (!trimmed) {
      setError('Password / PIN cannot be empty.');
      return;
    }
    try {
      const updated = await adminUpdateStudent(studentId, { pin: trimmed });
      setStudents((prev) => prev.map((s) => (s.id === studentId ? updated : s)));
      setResettingPwStudentId(null);
      setResetPwValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password');
    }
  };

  const executeConfirmedDelete = async () => {
    if (!deleteConfirm) return;
    const target = deleteConfirm;
    setDeleteConfirm(null);
    try {
      if (target.mode === 'single') {
        await adminDeleteStudent(target.student.id);
        setStudents((prev) => prev.filter((s) => s.id !== target.student.id));
        setSelectedStudentIds((prev) => {
          if (!prev.has(target.student.id)) return prev;
          const next = new Set(prev);
          next.delete(target.student.id);
          return next;
        });
      } else {
        await adminBulkDeleteStudents(target.ids);
        const deletedSet = new Set(target.ids);
        setStudents((prev) => prev.filter((s) => !deletedSet.has(s.id)));
        setSelectedStudentIds(new Set());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete student(s)');
    }
  };

  const toggleRevealPassword = (studentId: string) => {
    setRevealedPwIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const handleCopyCredentials = async (st: ClassroomStudentRecord) => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const text = [
      `Learn2Write Classroom Login`,
      `Name: ${st.displayName}`,
      `Username: ${st.username}`,
      `Password/PIN: ${st.password ?? '(Reset to view)'}`,
      appUrl ? `Link: ${appUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedStudentId(st.id);
      window.setTimeout(() => {
        setCopiedStudentId((cur) => (cur === st.id ? null : cur));
      }, 2000);
    } catch {
      setError('Could not copy to clipboard.');
    }
  };

  const buildShareMailto = (st: ClassroomStudentRecord): string => {
    const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const subject = encodeURIComponent('Your Learn2Write Classroom Login');
    const body = encodeURIComponent(
      `Hi ${st.displayName},\n\nHere are your Learn2Write Classroom login details:\n\n` +
        `Username: ${st.username}\n` +
        `Password/PIN: ${st.password ?? '(Ask your teacher to reset)'}\n` +
        (appUrl ? `App Link: ${appUrl}\n` : '') +
        `\nNo app download needed — just open the link in your browser!`
    );
    return `mailto:${encodeURIComponent(st.email || '')}?subject=${subject}&body=${body}`;
  };

  const downloadCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const escapeCell = (val: string | number) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const csv = [headers, ...rows].map((row) => row.map(escapeCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCredentialsCsv = () => {
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(
      `learn2write-credentials-${date}.csv`,
      ['Display Name', 'Username', 'Email', 'Password/PIN'],
      students.map((st) => [
        st.displayName,
        st.username,
        st.email || '',
        st.password ?? '(Not stored - reset to set)',
      ])
    );
  };

  const handleExportProgressReportCsv = () => {
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(
      `learn2write-student-report-${date}.csv`,
      [
        'Display Name',
        'Username',
        'Email',
        'Practiced Characters',
        'Total Attempts',
        'Total Matches',
        'Accuracy %',
        'Last Active',
        'Character Breakdown',
      ],
      students.map((st) => {
        const prog = st.progress ?? createDefaultProgressData(0);
        const entries = Object.entries(prog.characters);
        const practicedCharsCount = entries.length;
        const totalAttempts = entries.reduce((sum, [, e]) => sum + e.practicedCount, 0);
        const totalMatches = entries.reduce((sum, [, e]) => sum + e.matchedCount, 0);
        const accuracyPct =
          totalAttempts > 0 ? Math.round((totalMatches / totalAttempts) * 100) : 0;
        const breakdown = entries
          .map(([ch, e]) => `${ch}:${e.matchedCount}/${e.practicedCount}`)
          .join(' | ');
        return [
          st.displayName,
          st.username,
          st.email || '',
          practicedCharsCount,
          totalAttempts,
          totalMatches,
          `${accuracyPct}%`,
          st.lastActiveAt ? new Date(st.lastActiveAt).toISOString() : 'Never',
          breakdown,
        ];
      })
    );
  };

  const toggleSelectStudent = (studentId: string) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const toggleSelectAllStudents = () => {
    if (selectedStudentIds.size === students.length) {
      setSelectedStudentIds(new Set());
    } else {
      setSelectedStudentIds(new Set(students.map((s) => s.id)));
    }
  };

  useEffect(() => {
    setUpdateStatus(initialUpdateStatus);
  }, [initialUpdateStatus]);

  const handleApplyUpdate = async () => {
    setApplyingUpdate(true);
    setUpdateNotice(null);
    setError(null);
    try {
      await adminApplyUpdate();
      setUpdateNotice(
        'App updated successfully! Refresh the browser (and restart the server if needed).'
      );
      const refreshed = await adminGetUpdateStatus().catch(() => null);
      if (refreshed) {
        setUpdateStatus(refreshed);
        onUpdateStatusChange?.(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply update');
    } finally {
      setApplyingUpdate(false);
    }
  };

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <button type="button" className="admin-btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} /> Back to Practice
        </button>
        <h2 className="admin-title">Classroom Admin</h2>
        <nav className="admin-tabs" aria-label="Admin sections">
          <button
            type="button"
            className={`admin-tab ${tab === 'languages' ? 'active' : ''}`}
            onClick={() => setTab('languages')}
          >
            <BookOpen size={15} /> Languages & Strokes
          </button>
          <button
            type="button"
            className={`admin-tab ${tab === 'students' ? 'active' : ''}`}
            onClick={() => setTab('students')}
          >
            <Users size={15} /> Students ({students.length})
          </button>
          <button
            type="button"
            className={`admin-tab ${tab === 'progress' ? 'active' : ''}`}
            onClick={() => setTab('progress')}
          >
            <BarChart3 size={15} /> Progress
          </button>
        </nav>
      </header>

      {error && (
        <div className="admin-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {(updateStatus?.updateAvailable || updateNotice) && (
        <div className="admin-update-bar">
          <div className="admin-update-info">
            <strong>App Updates</strong>
            {updateStatus?.updateAvailable && (
              <span className="admin-muted">
                A new update is available — here is what is new:
              </span>
            )}
            {updateNotice && <div className="admin-update-notice">{updateNotice}</div>}
            {updateStatus?.updateAvailable && updateStatus.highlights.length > 0 && (
              <ul className="admin-update-commits">
                {updateStatus.highlights.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="admin-row-actions" style={{ flexWrap: 'wrap' }}>
            {updateStatus?.devLogsUrl && (
              <a
                className="admin-btn-secondary"
                style={{ textDecoration: 'none' }}
                href={updateStatus.devLogsUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} /> Logs for devs
              </a>
            )}
            {updateStatus?.updateAvailable && (
              <button
                type="button"
                className="admin-btn-primary"
                disabled={applyingUpdate}
                onClick={() => void handleApplyUpdate()}
              >
                <Download size={14} /> {applyingUpdate ? 'Updating...' : 'Update Now'}
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <p className="admin-muted">Loading classroom data...</p>
      ) : tab === 'languages' ? (
        <div className="admin-grid">
          <section className="admin-card">
            <h3>Built-in Languages</h3>
            <p className="admin-muted">Toggle which built-in languages are visible to students.</p>
            <ul className="admin-list">
              {languages
                .filter((l) => l.isBuiltin)
                .map((lang) => (
                  <li
                    key={lang.id}
                    className={`admin-list-item clickable ${
                      selectedLangId === lang.id ? 'selected' : ''
                    }`}
                    onClick={() => setSelectedLangId(lang.id)}
                  >
                    <div>
                      <strong>{lang.name}</strong>
                      <span className="admin-pill">Built-in</span>
                    </div>
                    <div className="admin-row-actions" onClick={(e) => e.stopPropagation()}>
                      {renderLanguageToggle(lang)}
                      <button
                        type="button"
                        className="admin-btn-secondary"
                        title="Edit language"
                        aria-label={`Edit ${lang.name}`}
                        onClick={() => openEditLanguage(lang)}
                      >
                        <Edit3 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
            </ul>

            <h3 style={{ marginTop: 20 }}>Add Custom Language</h3>
            <form onSubmit={handleCreateLanguage} className="admin-inline-form">
              <input
                type="text"
                placeholder="Language name (e.g. Malayalam, Greek)"
                value={newLangName}
                onChange={(e) => setNewLangName(e.target.value)}
                required
              />
              <input
                type="text"
                placeholder="Scripts (comma-separated, e.g. Vowels, Consonants)"
                value={newLangScripts}
                onChange={(e) => setNewLangScripts(e.target.value)}
              />
              <button type="submit" className="admin-btn-primary">
                <Plus size={15} /> Add Language
              </button>
            </form>

            <h3 style={{ marginTop: 20 }}>Custom Languages</h3>
            {languages.filter((l) => !l.isBuiltin).length === 0 ? (
              <p className="admin-muted">No custom languages created yet.</p>
            ) : (
              <ul className="admin-list">
                {languages
                  .filter((l) => !l.isBuiltin)
                  .map((lang) => (
                    <li
                      key={lang.id}
                      className={`admin-list-item clickable ${
                        selectedLangId === lang.id ? 'selected' : ''
                      }`}
                      onClick={() => setSelectedLangId(lang.id)}
                    >
                      <div>
                        <strong>{lang.name}</strong>
                        <span className="admin-muted" style={{ marginLeft: 8 }}>
                          {lang.characterCount} chars
                        </span>
                      </div>
                      <div className="admin-row-actions" onClick={(e) => e.stopPropagation()}>
                        {renderLanguageToggle(lang)}
                        <button
                          type="button"
                          className="admin-btn-secondary"
                          title="Edit language"
                          aria-label={`Edit ${lang.name}`}
                          onClick={() => openEditLanguage(lang)}
                        >
                          <Edit3 size={14} />
                        </button>
                        <button
                          type="button"
                          className="admin-btn-danger"
                          title="Delete language"
                          onClick={() => void handleDeleteLanguage(lang)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </li>
                  ))}
              </ul>
            )}
          </section>

          <section className="admin-card">
            {selectedLanguage ? (
              (() => {
                const activeFilter =
                  selectedScriptFilter || selectedLanguage.scripts[0]?.id || '';
                const builtinItems = selectedLanguage.isBuiltin
                  ? getBuiltinCharacters(selectedLanguage.id, activeFilter)
                  : [];
                const mergedItems = mergeCharactersWithOverrides(
                  builtinItems,
                  characters,
                  selectedLanguage.scripts.length > 1 ? activeFilter : undefined
                );

                return (
                  <>
                    <div className="admin-card-header">
                      <div>
                        <h3>{selectedLanguage.name} — Characters</h3>
                        <p className="admin-muted">
                          {selectedLanguage.isBuiltin
                            ? 'Only edited characters are stored in the classroom database.'
                            : `Scripts: ${selectedLanguage.scripts.map((s) => s.label).join(', ')}`}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="admin-btn-primary admin-btn-full"
                        onClick={() =>
                          setEditingTarget({
                            overrideId: null,
                            initial: activeFilter
                              ? {
                                  scriptId: activeFilter,
                                  char: '',
                                  romaji: '',
                                  strokes: [],
                                  numberPositions: [],
                                }
                              : null,
                          })
                        }
                      >
                        <Plus size={15} />
                        <span className="admin-btn-label">Add Character &amp; Strokes</span>
                      </button>
                    </div>

                    {selectedLanguage.scripts.length > 1 && (
                      <ScriptTabs
                        ariaLabel={`${selectedLanguage.name} scripts`}
                        style={{ marginBottom: 12 }}
                        itemKey={selectedLanguage.scripts.map((s) => s.id).join(',')}
                      >
                        {selectedLanguage.scripts.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            role="tab"
                            aria-selected={activeFilter === s.id}
                            className={`script-tab ${activeFilter === s.id ? 'is-active' : ''}`}
                            onClick={() => setSelectedScriptFilter(s.id)}
                          >
                            {s.label}
                          </button>
                        ))}
                      </ScriptTabs>
                    )}

                    {mergedItems.length === 0 ? (
                      <p className="admin-muted">
                        No characters yet. Click &ldquo;Add Character &amp; Strokes&rdquo; to draw
                        strokes manually.
                      </p>
                    ) : (
                      <div className="admin-char-grid">
                        {mergedItems.map(({ character: ch, overrideId, isOverride }) => (
                          <div key={`${ch.script}-${ch.char}`} className="admin-char-card">
                            <div className="admin-char-glyph">{ch.char}</div>
                            <div className="admin-char-meta">
                              <strong>
                                {ch.romaji || '—'}
                                {isOverride && (
                                  <span className="admin-pill" style={{ marginLeft: 4 }}>
                                    Edited
                                  </span>
                                )}
                              </strong>
                              <span>
                                {ch.strokes.length} stroke{ch.strokes.length === 1 ? '' : 's'} ·{' '}
                                {ch.script}
                              </span>
                            </div>
                            <div className="admin-char-actions">
                              <button
                                type="button"
                                title="Edit strokes"
                                onClick={() =>
                                  setEditingTarget({
                                    overrideId,
                                    initial: {
                                      scriptId: String(ch.script),
                                      char: ch.char,
                                      romaji: ch.romaji,
                                      strokes: ch.strokes,
                                      numberPositions: ch.numberPositions,
                                    },
                                  })
                                }
                              >
                                <Edit3 size={14} />
                              </button>
                              {overrideId && (
                                <button
                                  type="button"
                                  title={
                                    isOverride
                                      ? 'Reset to default strokes'
                                      : 'Delete character'
                                  }
                                  onClick={() => void handleDeleteCharacter(overrideId)}
                                >
                                  {isOverride ? <RotateCcw size={14} /> : <Trash2 size={14} />}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()
            ) : (
              <p className="admin-muted">
                Select any language on the left to view or edit its character strokes.
              </p>
            )}
          </section>
        </div>
      ) : tab === 'students' ? (
        <div className="admin-grid">
          <section className="admin-card">
            <h3>Add Student Account</h3>
            <form onSubmit={handleCreateStudent} className="admin-inline-form">
              <input
                type="text"
                placeholder="Display Name (e.g. Aarav)"
                value={newStudentName}
                onChange={(e) => setNewStudentName(e.target.value)}
                required
              />
              <input
                type="text"
                placeholder="Login Username (optional, defaults to name)"
                value={newStudentUser}
                onChange={(e) => setNewStudentUser(e.target.value)}
              />
              <input
                type="email"
                placeholder="Student Email (optional, for sharing login)"
                value={newStudentEmail}
                onChange={(e) => setNewStudentEmail(e.target.value)}
              />
              <div className="admin-pw-row">
                <input
                  type="text"
                  placeholder="PIN / Password (e.g. 1234)"
                  value={newStudentPin}
                  onChange={(e) => setNewStudentPin(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="admin-btn-secondary"
                  title="Generate random password"
                  onClick={() => setNewStudentPin(generatePassword())}
                >
                  <RefreshCw size={14} /> Generate
                </button>
              </div>
              <button type="submit" className="admin-btn-primary">
                <Plus size={15} /> Create Student
              </button>
            </form>
          </section>

          <section className="admin-card">
            <div className="admin-students-header">
              <h3>Enrolled Students ({students.length})</h3>
              {students.length > 0 && (
                <div className="admin-row-actions" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="admin-btn-secondary"
                    title="Download CSV list of all students and passwords"
                    onClick={handleExportCredentialsCsv}
                  >
                    <Download size={14} /> Export Credentials
                  </button>
                  <label className="admin-checkbox-inline">
                    <input
                      type="checkbox"
                      checked={
                        students.length > 0 && selectedStudentIds.size === students.length
                      }
                      onChange={toggleSelectAllStudents}
                    />
                    Select All
                  </label>
                  {selectedStudentIds.size > 0 && (
                    <button
                      type="button"
                      className="admin-btn-danger"
                      onClick={() =>
                        setDeleteConfirm({
                          mode: 'bulk',
                          ids: Array.from(selectedStudentIds),
                        })
                      }
                    >
                      <Trash2 size={14} /> Delete Selected ({selectedStudentIds.size})
                    </button>
                  )}
                </div>
              )}
            </div>
            {students.length === 0 ? (
              <p className="admin-muted">No students added yet.</p>
            ) : (
              <ul className="admin-list">
                {students.map((st) => {
                  const enabledLangs = languages.filter((l) => l.enabled);
                  const isResettingPw = resettingPwStudentId === st.id;
                  const isPwRevealed = revealedPwIds.has(st.id);
                  return (
                    <li key={st.id} className="admin-student-item">
                      <div className="admin-student-top">
                        <div className="admin-row-actions">
                          <input
                            type="checkbox"
                            aria-label={`Select ${st.displayName}`}
                            checked={selectedStudentIds.has(st.id)}
                            onChange={() => toggleSelectStudent(st.id)}
                          />
                          <div>
                            <strong>{st.displayName}</strong>
                            <span className="admin-muted" style={{ marginLeft: 8 }}>
                              @{st.username}
                            </span>
                            {st.email && (
                              <div className="admin-muted">{st.email}</div>
                            )}
                          </div>
                        </div>
                        <div className="admin-row-actions" style={{ flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="admin-btn-secondary"
                            title="Set or reset student password"
                            onClick={() => {
                              setResettingPwStudentId((cur) => (cur === st.id ? null : st.id));
                              setResetPwValue('');
                            }}
                          >
                            <KeyRound size={13} /> Password
                          </button>
                          <button
                            type="button"
                            className="admin-btn-danger"
                            title="Delete student"
                            onClick={() => setDeleteConfirm({ mode: 'single', student: st })}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      <div className="admin-cred-row">
                        <span className="admin-muted">Password/PIN:</span>
                        <code className="admin-pw-badge">
                          {st.password
                            ? isPwRevealed
                              ? st.password
                              : '••••••••'
                            : 'Not stored (reset to view)'}
                        </code>
                        {st.password && (
                          <>
                            <button
                              type="button"
                              className="admin-icon-mini"
                              title={isPwRevealed ? 'Hide password' : 'Show password'}
                              onClick={() => toggleRevealPassword(st.id)}
                            >
                              {isPwRevealed ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                            <button
                              type="button"
                              className="admin-icon-mini"
                              title="Copy login credentials"
                              onClick={() => void handleCopyCredentials(st)}
                            >
                              <Copy size={13} />
                              {copiedStudentId === st.id && (
                                <span style={{ marginLeft: 4, fontSize: '0.72rem' }}>Copied</span>
                              )}
                            </button>
                            <a
                              className="admin-icon-mini"
                              href={buildShareMailto(st)}
                              title={
                                st.email
                                  ? `Share credentials to ${st.email}`
                                  : 'Share credentials via email'
                              }
                            >
                              <Mail size={13} />
                            </a>
                          </>
                        )}
                      </div>
                      {isResettingPw && (
                        <div className="admin-pw-row" style={{ marginTop: 8 }}>
                          <input
                            type="text"
                            placeholder="New PIN / Password"
                            value={resetPwValue}
                            onChange={(e) => setResetPwValue(e.target.value)}
                          />
                          <button
                            type="button"
                            className="admin-btn-secondary"
                            onClick={() => setResetPwValue(generatePassword())}
                          >
                            <RefreshCw size={13} /> Generate
                          </button>
                          <button
                            type="button"
                            className="admin-btn-primary"
                            onClick={() => void handleSaveStudentPassword(st.id)}
                          >
                            Save
                          </button>
                        </div>
                      )}
                      <div className="admin-assign-row">
                        <span className="admin-muted">Assigned languages:</span>
                        {enabledLangs.map((lang) => {
                          const assigned =
                            st.assignedLanguages === null ||
                            st.assignedLanguages.includes(lang.id);
                          return (
                            <label key={lang.id} className="admin-checkbox-inline">
                              <input
                                type="checkbox"
                                checked={assigned}
                                onChange={() => void handleToggleStudentLang(st, lang.id)}
                              />
                              {lang.name}
                            </label>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : (
        <section className="admin-card">
          <div className="admin-students-header">
            <h3>Student Progress Overview</h3>
            {students.length > 0 && (
              <button
                type="button"
                className="admin-btn-primary"
                onClick={handleExportProgressReportCsv}
              >
                <Download size={14} /> Export Report (CSV)
              </button>
            )}
          </div>
          {students.length === 0 ? (
            <p className="admin-muted">No students enrolled yet.</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Practiced Chars</th>
                  <th>Total Attempts</th>
                  <th>Matches</th>
                  <th>Accuracy</th>
                  <th>Last Active</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st) => {
                  const prog = st.progress ?? createDefaultProgressData(0);
                  const entries = Object.values(prog.characters);
                  const practicedCharsCount = entries.length;
                  const totalAttempts = entries.reduce((sum, e) => sum + e.practicedCount, 0);
                  const totalMatches = entries.reduce((sum, e) => sum + e.matchedCount, 0);
                  const accuracyPct =
                    totalAttempts > 0 ? Math.round((totalMatches / totalAttempts) * 100) : 0;
                  const isExpanded = expandedStudentId === st.id;
                  return (
                    <tr key={st.id}>
                      <td>
                        <strong>{st.displayName}</strong>
                        <div className="admin-muted">@{st.username}</div>
                      </td>
                      <td>{practicedCharsCount}</td>
                      <td>{totalAttempts}</td>
                      <td>{totalMatches}</td>
                      <td>{accuracyPct}%</td>
                      <td>
                        {st.lastActiveAt
                          ? new Date(st.lastActiveAt).toLocaleDateString()
                          : 'Never'}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="admin-btn-secondary"
                          onClick={() =>
                            setExpandedStudentId((cur) => (cur === st.id ? null : st.id))
                          }
                        >
                          {isExpanded ? 'Hide' : 'Inspect'}
                        </button>
                        {isExpanded && (
                          <div className="admin-char-breakdown">
                            {Object.entries(prog.characters).length === 0 ? (
                              <span className="admin-muted">No character attempts yet.</span>
                            ) : (
                              Object.entries(prog.characters).map(([ch, entry]) => (
                                <span key={ch} className="admin-char-chip">
                                  {ch}: {entry.matchedCount}/{entry.practicedCount}
                                </span>
                              ))
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {editingTarget !== null && selectedLanguage && (
        <AdminStrokeEditor
          languageName={selectedLanguage.name}
          scripts={selectedLanguage.scripts}
          initialCharacter={editingTarget.initial}
          onSave={handleSaveCharacter}
          onCancel={() => setEditingTarget(null)}
        />
      )}

      {editingLanguage !== null && (
        <div
          className="admin-editor-modal"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${editingLanguage.name}`}
        >
          <div className="admin-editor-card admin-share-card">
            <div className="admin-editor-header">
              <h3>Edit Language</h3>
            </div>
            <form onSubmit={handleSaveLanguageEdit} className="admin-share-form">
              <label className="admin-field">
                <span>Language Name</span>
                <input
                  type="text"
                  value={editLangName}
                  onChange={(e) => setEditLangName(e.target.value)}
                  required
                />
              </label>
              <label className="admin-field">
                <span>Scripts (comma-separated)</span>
                <input
                  type="text"
                  value={editLangScripts}
                  onChange={(e) => setEditLangScripts(e.target.value)}
                  required
                />
              </label>
              <div className="admin-editor-footer">
                <button
                  type="button"
                  className="admin-btn-secondary"
                  onClick={() => setEditingLanguage(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="admin-btn-primary">
                  Save Language
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteConfirm !== null && (
        <div
          className="admin-editor-modal"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm student deletion"
        >
          <div className="admin-confirm-card">
            <h3>Confirm Deletion</h3>
            <p className="admin-muted" style={{ marginTop: 6, marginBottom: 16 }}>
              {deleteConfirm.mode === 'single'
                ? `Delete student "${deleteConfirm.student.displayName}" (@${deleteConfirm.student.username})? Their account and progress will be permanently removed.`
                : `Delete ${deleteConfirm.ids.length} selected student${deleteConfirm.ids.length === 1 ? '' : 's'}? Their accounts and progress will be permanently removed.`}
            </p>
            <div className="admin-row-actions" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="admin-btn-secondary"
                onClick={() => setDeleteConfirm(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-btn-danger"
                onClick={() => void executeConfirmedDelete()}
              >
                <Trash2 size={14} /> Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
