import { useState } from 'react';
import { FileJson, Upload, X } from 'lucide-react';
import {
  adminCreateCharacter,
  adminCreateLanguage,
  adminListLanguages,
} from '../utils/classroomApi';
import {
  parseSharedStrokeDataFile,
  type SharedStrokeDataExport,
} from '../utils/shareStrokeData';

interface ImportStrokeModalProps {
  onImported: (summary: { languageName: string; count: number }) => void;
  onClose: () => void;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

export function ImportStrokeModal({ onImported, onClose }: ImportStrokeModalProps) {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsedData, setParsedData] = useState<SharedStrokeDataExport | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

  const processFile = async (file: File | undefined) => {
    setError(null);
    setParsedData(null);
    if (!file) {
      setSelectedFileName('');
      return;
    }
    setSelectedFileName(file.name);

    const isJsonName = file.name.toLowerCase().endsWith('.json');
    const isJsonMime = !file.type || file.type === 'application/json' || file.type === 'text/json';
    if (!isJsonName && !isJsonMime) {
      setError('Unsupported file type. Please select a .json file.');
      return;
    }
    if (file.size === 0) {
      setError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_IMPORT_BYTES) {
      setError('File is too large to import (maximum 10 MB).');
      return;
    }

    try {
      const text = await readFileAsText(file);
      const parsed = parseSharedStrokeDataFile(text);
      setParsedData(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse stroke data file.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await processFile(e.target.files?.[0]);
  };

  const handleDrop = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    await processFile(e.dataTransfer.files?.[0]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedData) {
      setError('Please select a valid stroke data JSON file to import.');
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const existingLanguages = await adminListLanguages();
      const matchedLanguage = existingLanguages.find(
        (l) =>
          l.id === parsedData.language.id ||
          l.name.toLowerCase() === parsedData.language.name.toLowerCase()
      );

      let targetLangId: string;
      let targetLangName: string;

      if (matchedLanguage) {
        targetLangId = matchedLanguage.id;
        targetLangName = matchedLanguage.name;
      } else {
        const uniqueScriptIds = Array.from(
          new Set(parsedData.characters.map((c) => c.scriptId).filter(Boolean))
        );
        const scripts =
          uniqueScriptIds.length > 0
            ? uniqueScriptIds.map((id) => ({
                id,
                label: id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' '),
              }))
            : [{ id: 'default', label: 'Alphabet' }];

        const created = await adminCreateLanguage({
          name: parsedData.language.name,
          scripts,
          enabled: true,
        });
        targetLangId = created.id;
        targetLangName = created.name;
      }

      let importedCount = 0;
      const failedChars: string[] = [];

      for (const ch of parsedData.characters) {
        try {
          await adminCreateCharacter(targetLangId, {
            scriptId: ch.scriptId,
            char: ch.char,
            romaji: ch.romaji,
            strokes: ch.strokes,
            numberPositions: ch.numberPositions,
          });
          importedCount += 1;
        } catch {
          failedChars.push(ch.char);
        }
      }

      if (importedCount === 0) {
        setError('Failed to import any characters from this file. Please try again.');
        return;
      }

      if (failedChars.length > 0) {
        onImported({
          languageName: targetLangName,
          count: importedCount,
        });
        setError(
          `Imported ${importedCount} character${importedCount === 1 ? '' : 's'}, but failed to import: ${failedChars.join(', ')}.`
        );
        return;
      }

      onImported({
        languageName: targetLangName,
        count: importedCount,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import stroke data.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="admin-editor-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Import stroke data"
    >
      <div className="admin-editor-card admin-share-card">
        <div className="admin-editor-header">
          <div>
            <h3>
              <Upload size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Import Stroke Data
            </h3>
            <p className="admin-muted" style={{ marginTop: 4 }}>
              Select an exported Learn2Write stroke data JSON file to import.
            </p>
          </div>
          <button
            type="button"
            className="icon-close-btn"
            onClick={onClose}
            aria-label="Close import dialog"
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="admin-error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="admin-share-form">
          <div className="admin-field">
            <span>Stroke Data File (.json)</span>
            <label
              className={`admin-file-dropzone${isDragging ? ' is-dragging' : ''}${selectedFileName ? ' is-selected' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => void handleDrop(e)}
            >
              <input
                type="file"
                className="sr-only"
                aria-label="Stroke Data File (.json)"
                accept=".json,application/json"
                onChange={(e) => void handleFileChange(e)}
              />
              <span className="admin-file-dropzone-icon" aria-hidden="true">
                <FileJson size={22} />
              </span>
              <span className="admin-file-dropzone-text">
                <strong>
                  {selectedFileName ? selectedFileName : 'Choose a JSON file or drag it here'}
                </strong>
                <span className="admin-muted">
                  {selectedFileName
                    ? 'Click to select a different file'
                    : 'Only Learn2Write exported .json files are supported'}
                </span>
              </span>
            </label>
          </div>

          {parsedData && (
            <div className="admin-hint-banner admin-import-preview" role="status">
              <div>
                <strong>{parsedData.metadata.strokeName || selectedFileName}</strong>
              </div>
              <div>
                Language: <strong>{parsedData.language.name}</strong> ·{' '}
                {parsedData.characterCount} character
                {parsedData.characterCount === 1 ? '' : 's'}
              </div>
              {parsedData.metadata.authorName && (
                <div>
                  Created by: {parsedData.metadata.authorName}
                  {parsedData.metadata.institution ? ` (${parsedData.metadata.institution})` : ''}
                </div>
              )}
              {parsedData.metadata.customMessage && (
                <div className="admin-muted" style={{ marginTop: 4 }}>
                  &ldquo;{parsedData.metadata.customMessage}&rdquo;
                </div>
              )}
            </div>
          )}

          <div className="admin-editor-footer">
            <button
              type="button"
              className="admin-btn-secondary"
              onClick={onClose}
              disabled={importing}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="admin-btn-primary"
              disabled={!parsedData || importing}
            >
              <Upload size={15} /> {importing ? 'Importing...' : 'Import Stroke Data'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
