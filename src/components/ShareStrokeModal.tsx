import { useEffect, useMemo, useState } from 'react';
import { Download, Share2, X } from 'lucide-react';
import type { ClassroomCharacter, ClassroomLanguage } from '../types/classroom';
import { adminListCharacters, adminListLanguages } from '../utils/classroomApi';
import {
  buildSharedStrokeDataPayload,
  downloadSharedStrokeDataJson,
} from '../utils/shareStrokeData';

interface ShareStrokeModalProps {
  defaultAuthorName?: string;
  onShared?: (filename: string) => void;
  onClose: () => void;
}

interface CreatedLanguageGroup {
  language: ClassroomLanguage;
  characters: ClassroomCharacter[];
}

export function ShareStrokeModal({
  defaultAuthorName = '',
  onShared,
  onClose,
}: ShareStrokeModalProps) {
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<CreatedLanguageGroup[]>([]);
  const [selectedLangId, setSelectedLangId] = useState<string>('');
  const [selectedCharIds, setSelectedCharIds] = useState<Set<string>>(new Set());

  const [authorName, setAuthorName] = useState(defaultAuthorName);
  const [strokeName, setStrokeName] = useState('');
  const [strokeNameEdited, setStrokeNameEdited] = useState(false);
  const [institution, setInstitution] = useState('');
  const [customMessage, setCustomMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadCreatedStrokes() {
      setLoading(true);
      setError(null);
      try {
        const allLanguages = await adminListLanguages();
        const languagesWithCreated = allLanguages.filter((l) => l.characterCount > 0);
        const loadedGroups = await Promise.all(
          languagesWithCreated.map(async (lang) => {
            const chars = await adminListCharacters(lang.id);
            return { language: lang, characters: chars };
          })
        );
        if (cancelled) return;
        const nonEmpty = loadedGroups.filter((g) => g.characters.length > 0);
        setGroups(nonEmpty);
        if (nonEmpty.length > 0) {
          const first = nonEmpty[0];
          setSelectedLangId(first.language.id);
          setSelectedCharIds(new Set(first.characters.map((c) => c.id)));
          setStrokeName(`${first.language.name} Stroke Data`);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load your created stroke data');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadCreatedStrokes();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeGroup = useMemo(
    () => groups.find((g) => g.language.id === selectedLangId) ?? null,
    [groups, selectedLangId]
  );

  const handleLanguageChange = (nextLangId: string) => {
    setSelectedLangId(nextLangId);
    const nextGroup = groups.find((g) => g.language.id === nextLangId);
    if (nextGroup) {
      setSelectedCharIds(new Set(nextGroup.characters.map((c) => c.id)));
      if (!strokeNameEdited) {
        setStrokeName(`${nextGroup.language.name} Stroke Data`);
      }
    } else {
      setSelectedCharIds(new Set());
    }
  };

  const toggleCharacter = (charId: string) => {
    setSelectedCharIds((prev) => {
      const next = new Set(prev);
      if (next.has(charId)) next.delete(charId);
      else next.add(charId);
      return next;
    });
  };

  const toggleAllCharacters = () => {
    if (!activeGroup) return;
    if (selectedCharIds.size === activeGroup.characters.length) {
      setSelectedCharIds(new Set());
    } else {
      setSelectedCharIds(new Set(activeGroup.characters.map((c) => c.id)));
    }
  };

  const selectedCharacters = useMemo(() => {
    if (!activeGroup) return [];
    return activeGroup.characters.filter((c) => selectedCharIds.has(c.id));
  }, [activeGroup, selectedCharIds]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || selectedCharacters.length === 0) {
      setError('Please select at least one created stroke to share.');
      return;
    }
    if (!authorName.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (!strokeName.trim()) {
      setError('Please enter a stroke name.');
      return;
    }

    setError(null);
    try {
      const payload = buildSharedStrokeDataPayload({
        language: activeGroup.language,
        characters: selectedCharacters,
        metadata: {
          authorName,
          strokeName,
          institution,
          customMessage,
        },
      });

      const filename = downloadSharedStrokeDataJson(payload);
      onShared?.(filename);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export stroke data.');
    }
  };

  return (
    <div
      className="admin-editor-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Share created stroke data"
    >
      <div className="admin-editor-card admin-share-card">
        <div className="admin-editor-header">
          <div>
            <h3>
              <Share2 size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Share Created Stroke Data
            </h3>
            <p className="admin-muted" style={{ marginTop: 4 }}>
              Only stroke data you created or edited can be selected and shared.
            </p>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close share dialog"
          >
            <X size={18} />
          </button>
        </div>

        <div className="admin-hint-banner admin-share-notice" role="note">
          This will export your curated stroke data to a file which you can share with your
          colleagues, or you can contribute to this project by emailing it to the developer and
          you will be credited for it.
        </div>

        {error && (
          <div className="admin-error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <p className="admin-muted">Loading your created stroke data...</p>
        ) : groups.length === 0 ? (
          <div>
            <p className="admin-muted">
              You haven&apos;t created or edited any stroke data yet. Create or edit a
              character&apos;s strokes in Classroom Admin first.
            </p>
            <div className="admin-editor-footer">
              <button type="button" className="admin-btn-secondary" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="admin-share-form">
            <label className="admin-field">
              <span>Language (Created Strokes Only)</span>
              <select
                value={selectedLangId}
                onChange={(e) => handleLanguageChange(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.language.id} value={g.language.id}>
                    {g.language.name} ({g.characters.length} created)
                  </option>
                ))}
              </select>
            </label>

            {activeGroup && (
              <div className="admin-share-picker">
                <div className="admin-share-picker-header">
                  <span>
                    Select Strokes to Share ({selectedCharacters.length}/
                    {activeGroup.characters.length})
                  </span>
                  <button
                    type="button"
                    className="admin-btn-secondary"
                    onClick={toggleAllCharacters}
                  >
                    {selectedCharIds.size === activeGroup.characters.length
                      ? 'Deselect All'
                      : 'Select All'}
                  </button>
                </div>
                <div className="admin-share-char-list">
                  {activeGroup.characters.map((ch) => (
                    <label key={ch.id} className="admin-share-char-option">
                      <input
                        type="checkbox"
                        checked={selectedCharIds.has(ch.id)}
                        onChange={() => toggleCharacter(ch.id)}
                      />
                      <span className="admin-share-char-glyph">{ch.char}</span>
                      <span className="admin-share-char-meta">
                        <strong>{ch.romaji || '—'}</strong>
                        <span className="admin-muted">
                          {ch.strokes.length} stroke{ch.strokes.length === 1 ? '' : 's'} ·{' '}
                          {ch.scriptId}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <label className="admin-field">
              <span>Your Name</span>
              <input
                type="text"
                placeholder="e.g. Dr. Jane Doe"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                required
              />
            </label>

            <label className="admin-field">
              <span>Stroke Name</span>
              <input
                type="text"
                placeholder="e.g. Malayalam Vowels or あ (a)"
                value={strokeName}
                onChange={(e) => {
                  setStrokeName(e.target.value);
                  setStrokeNameEdited(true);
                }}
                required
              />
            </label>

            <label className="admin-field">
              <span>Institution Affiliation</span>
              <input
                type="text"
                placeholder="e.g. University, school, or organization"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
              />
            </label>

            <label className="admin-field">
              <span>Custom Message (optional)</span>
              <textarea
                rows={3}
                placeholder="Add any notes, dialect details, or attribution message..."
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
              />
            </label>

            <div className="admin-editor-footer">
              <button type="button" className="admin-btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="admin-btn-primary"
                disabled={selectedCharacters.length === 0}
              >
                <Download size={15} /> Export &amp; Download JSON
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
