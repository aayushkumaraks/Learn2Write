import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDashboard } from '../components/AdminDashboard';
import { ImportStrokeModal } from '../components/ImportStrokeModal';
import { ScriptTabs } from '../components/ScriptTabs';
import { ShareStrokeModal } from '../components/ShareStrokeModal';
import type { ClassroomCharacter, ClassroomLanguage } from '../types/classroom';
import {
  buildSharedStrokeDataPayload,
  buildShareStrokeFilename,
  parseSharedStrokeDataFile,
} from '../utils/shareStrokeData';
import * as classroomApi from '../utils/classroomApi';

vi.mock('../utils/classroomApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/classroomApi')>();
  return {
    ...actual,
    adminListLanguages: vi.fn(),
    adminListStudents: vi.fn(),
    adminListCharacters: vi.fn(),
    adminUpdateLanguage: vi.fn(),
    adminCreateLanguage: vi.fn(),
    adminCreateCharacter: vi.fn(),
  };
});

const builtinJapanese: ClassroomLanguage = {
  id: 'japanese',
  name: 'Japanese',
  isBuiltin: true,
  enabled: true,
  scripts: [
    { id: 'hiragana', label: 'Hiragana' },
    { id: 'katakana', label: 'Katakana' },
  ],
  sortOrder: 0,
  characterCount: 0,
  createdAt: 1000,
  updatedAt: 1000,
};

const sampleLanguage: ClassroomLanguage = {
  id: 'lang-malayalam',
  name: 'Malayalam',
  isBuiltin: false,
  enabled: true,
  scripts: [{ id: 'vowels', label: 'Vowels' }],
  sortOrder: 1,
  characterCount: 2,
  createdAt: 1000,
  updatedAt: 1000,
};

const sampleCharacters: ClassroomCharacter[] = [
  {
    id: 'char-1',
    languageId: 'lang-malayalam',
    scriptId: 'vowels',
    char: 'അ',
    romaji: 'a',
    row: 'r0',
    col: 0,
    sortOrder: 0,
    strokes: ['M20,30 L80,30', 'M50,20 L50,80'],
    numberPositions: [
      { x: 20, y: 25, num: 1 },
      { x: 50, y: 15, num: 2 },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  },
  {
    id: 'char-2',
    languageId: 'lang-malayalam',
    scriptId: 'vowels',
    char: 'ആ',
    romaji: 'aa',
    row: 'r0',
    col: 1,
    sortOrder: 1,
    strokes: ['M20,30 L80,30'],
    numberPositions: [{ x: 20, y: 25, num: 1 }],
    createdAt: 1000,
    updatedAt: 2000,
  },
];

describe('shareStrokeData utility', () => {
  it('builds and parses a structured JSON payload with metadata and character strokes', () => {
    const payload = buildSharedStrokeDataPayload({
      language: sampleLanguage,
      characters: [sampleCharacters[0]],
      metadata: {
        authorName: '  Dr. Asha Nair  ',
        strokeName: '  Malayalam Vowels  ',
        institution: '  Kerala University  ',
        customMessage: '  Standard textbook stroke order  ',
      },
    });

    expect(payload.format).toBe('learn2write-stroke-data');
    expect(payload.version).toBe(1);
    expect(payload.characterCount).toBe(1);

    const parsed = parseSharedStrokeDataFile(JSON.stringify(payload));
    expect(parsed.metadata).toEqual({
      authorName: 'Dr. Asha Nair',
      strokeName: 'Malayalam Vowels',
      institution: 'Kerala University',
      customMessage: 'Standard textbook stroke order',
    });
    expect(parsed.characters[0].char).toBe('അ');
  });

  it('rejects invalid JSON or unsupported format in parseSharedStrokeDataFile', () => {
    expect(() => parseSharedStrokeDataFile('not json')).toThrow(/Invalid JSON file/i);
    expect(() => parseSharedStrokeDataFile(JSON.stringify({ format: 'other' }))).toThrow(
      /Unsupported file format/i
    );
  });

  it('builds a sanitized JSON filename', () => {
    expect(buildShareStrokeFilename('Malayalam Vowels (Set 1)', '2026-12-01')).toBe(
      'learn2write-malayalam-vowels-set-1-2026-12-01.json'
    );
  });
});

describe('ShareStrokeModal', () => {
  beforeEach(() => {
    vi.mocked(classroomApi.adminListLanguages).mockResolvedValue([
      builtinJapanese,
      sampleLanguage,
    ]);
    vi.mocked(classroomApi.adminListCharacters).mockResolvedValue(sampleCharacters);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows empty state when admin has not created any stroke data', async () => {
    vi.mocked(classroomApi.adminListLanguages).mockResolvedValue([builtinJapanese]);
    vi.mocked(classroomApi.adminListCharacters).mockResolvedValue([]);

    render(<ShareStrokeModal defaultAuthorName="Prof. Meera" onClose={vi.fn()} />);

    await waitFor(() => {
      expect(
        screen.getByText(/You haven't created or edited any stroke data yet/i)
      ).toBeInTheDocument();
    });
  });

  it('only lists created strokes, lets admin pick which strokes to share, and downloads JSON', async () => {
    let capturedBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn((obj: Blob | MediaSource) => {
      capturedBlob = obj as Blob;
      return 'blob:mock-stroke-json';
    });
    const revokeObjectUrlMock = vi.fn();
    URL.createObjectURL = createObjectUrlMock;
    URL.revokeObjectURL = revokeObjectUrlMock;

    try {
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      render(
        <ShareStrokeModal
          defaultAuthorName="Prof. Meera"
          onShared={vi.fn()}
          onClose={vi.fn()}
        />
      );

      await waitFor(() => {
        expect(screen.getByText(/Select Strokes to Share \(2\/2\)/i)).toBeInTheDocument();
      });

      // Built-in Japanese (0 created strokes) must NOT be in the language dropdown
      const langSelect = screen.getByLabelText(/Language \(Created Strokes Only\)/i);
      expect(langSelect).not.toHaveTextContent(/Japanese/i);
      expect(langSelect).toHaveTextContent(/Malayalam \(2 created\)/i);

      // Required notice message
      expect(
        screen.getByText(
          /This will export your curated stroke data to a file which you can share with your colleagues, or you can contribute to this project by emailing it to the developer and you will be credited for it\./i
        )
      ).toBeInTheDocument();

      // Deselect second character so only 'അ' is shared
      const checkboxes = screen.getAllByRole('checkbox');
      fireEvent.click(checkboxes[1]);
      expect(screen.getByText(/Select Strokes to Share \(1\/2\)/i)).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/Stroke Name/i), {
        target: { value: 'Malayalam Vowel A' },
      });
      fireEvent.change(screen.getByLabelText(/Institution Affiliation/i), {
        target: { value: 'IIT Madras' },
      });
      fireEvent.change(screen.getByLabelText(/Custom Message/i), {
        target: { value: 'Verified by native teachers.' },
      });

      fireEvent.click(screen.getByRole('button', { name: /Export & Download JSON/i }));

      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:mock-stroke-json');
      expect(capturedBlob).not.toBeNull();

      const jsonText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(capturedBlob!);
      });
      const parsed = JSON.parse(jsonText);
      expect(parsed.metadata).toEqual({
        authorName: 'Prof. Meera',
        strokeName: 'Malayalam Vowel A',
        institution: 'IIT Madras',
        customMessage: 'Verified by native teachers.',
      });
      expect(parsed.characters).toHaveLength(1);
      expect(parsed.characters[0].char).toBe('അ');
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('displays an error alert if browser export fails', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => {
      throw new Error('Blob blocked');
    });

    try {
      const onClose = vi.fn();
      render(<ShareStrokeModal defaultAuthorName="Prof. Meera" onClose={onClose} />);

      await waitFor(() => {
        expect(screen.getByText(/Select Strokes to Share/i)).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Export & Download JSON/i }));

      expect(screen.getByRole('alert')).toHaveTextContent(/Failed to download stroke data: Blob blocked/i);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
    }
  });
});

describe('ImportStrokeModal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('imports stroke data from a selected JSON file and creates missing language', async () => {
    vi.mocked(classroomApi.adminListLanguages).mockResolvedValue([builtinJapanese]);
    vi.mocked(classroomApi.adminCreateLanguage).mockResolvedValue(sampleLanguage);
    vi.mocked(classroomApi.adminCreateCharacter).mockResolvedValue(sampleCharacters[0]);

    const onImported = vi.fn();
    const onClose = vi.fn();

    render(<ImportStrokeModal onImported={onImported} onClose={onClose} />);

    const payload = buildSharedStrokeDataPayload({
      language: sampleLanguage,
      characters: [sampleCharacters[0]],
      metadata: {
        authorName: 'Dr. Asha',
        strokeName: 'Malayalam A',
        institution: 'Kerala Univ',
        customMessage: 'Curated set',
      },
    });

    const fileInput = screen.getByLabelText(/Stroke Data File/i) as HTMLInputElement;
    const file = new File([JSON.stringify(payload)], 'malayalam-a.json', {
      type: 'application/json',
    });

    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('Malayalam A')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Import Stroke Data/i }));

    await waitFor(() => {
      expect(classroomApi.adminCreateLanguage).toHaveBeenCalledTimes(1);
      expect(classroomApi.adminCreateCharacter).toHaveBeenCalledWith(
        'lang-malayalam',
        expect.objectContaining({
          char: 'അ',
          strokes: ['M20,30 L80,30', 'M50,20 L50,80'],
        })
      );
      expect(onImported).toHaveBeenCalledWith({ languageName: 'Malayalam', count: 1 });
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('rejects empty or non-JSON files and surfaces API errors on import', async () => {
    render(<ImportStrokeModal onImported={vi.fn()} onClose={vi.fn()} />);

    const fileInput = screen.getByLabelText(/Stroke Data File/i) as HTMLInputElement;
    const emptyFile = new File([''], 'empty.json', { type: 'application/json' });
    fireEvent.change(fileInput, { target: { files: [emptyFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/The selected file is empty/i);
    });

    const nonJsonFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [nonJsonFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported file type/i);
    });

    // Valid file but server error during import
    vi.mocked(classroomApi.adminListLanguages).mockRejectedValueOnce(
      new Error('Network offline')
    );
    const payload = buildSharedStrokeDataPayload({
      language: sampleLanguage,
      characters: [sampleCharacters[0]],
      metadata: {
        authorName: 'Dr. Asha',
        strokeName: 'Malayalam A',
        institution: '',
        customMessage: '',
      },
    });
    const validFile = new File([JSON.stringify(payload)], 'malayalam-a.json', {
      type: 'application/json',
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(screen.getByText('Malayalam A')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Import Stroke Data/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Network offline/i);
    });
  });
});

describe('AdminDashboard language editing', () => {
  beforeEach(() => {
    vi.mocked(classroomApi.adminListLanguages).mockResolvedValue([
      builtinJapanese,
      sampleLanguage,
    ]);
    vi.mocked(classroomApi.adminListStudents).mockResolvedValue([]);
    vi.mocked(classroomApi.adminListCharacters).mockResolvedValue([]);
    vi.mocked(classroomApi.adminUpdateLanguage).mockResolvedValue({
      ...builtinJapanese,
      name: 'Japanese (Edited)',
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('allows editing both built-in and custom languages', async () => {
    render(<AdminDashboard onBack={vi.fn()} onLanguagesChanged={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Edit Japanese' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Malayalam' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Japanese' }));
    const nameInput = screen.getByLabelText(/Language Name/i);
    fireEvent.change(nameInput, { target: { value: 'Japanese (Edited)' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Language/i }));

    await waitFor(() => {
      expect(classroomApi.adminUpdateLanguage).toHaveBeenCalledWith(
        'japanese',
        expect.objectContaining({ name: 'Japanese (Edited)' })
      );
    });
  });

  it('hides update notification until an update is available', async () => {
    const { rerender } = render(
      <AdminDashboard
        onBack={vi.fn()}
        onLanguagesChanged={vi.fn()}
        initialUpdateStatus={{
          supported: true,
          updateAvailable: false,
          behindCount: 0,
          highlights: [],
          devLogsUrl: null,
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Built-in Languages')).toBeInTheDocument();
    });
    expect(screen.queryByText('App Updates')).not.toBeInTheDocument();

    rerender(
      <AdminDashboard
        onBack={vi.fn()}
        onLanguagesChanged={vi.fn()}
        initialUpdateStatus={{
          supported: true,
          updateAvailable: true,
          behindCount: 1,
          highlights: ['New feature'],
          devLogsUrl: null,
        }}
      />
    );

    expect(screen.getByText('App Updates')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Update Now/i })).toBeInTheDocument();
  });
});

describe('ScriptTabs adaptive layout', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('stays in single-line mode when tabs fit and switches to grid when cropped', () => {
    const { container, rerender } = render(
      <ScriptTabs ariaLabel="Scripts" itemKey="fit">
        <button type="button" className="script-tab">
          Vowels
        </button>
        <button type="button" className="script-tab">
          Consonants
        </button>
      </ScriptTabs>
    );

    const tablist = container.querySelector('.script-tabs') as HTMLElement;
    expect(tablist).not.toHaveClass('is-grid');

    // Simulate cropped tab text in single-line mode
    Object.defineProperty(tablist, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(tablist, 'scrollWidth', { configurable: true, value: 360 });

    rerender(
      <ScriptTabs ariaLabel="Scripts" itemKey="cropped">
        <button type="button" className="script-tab">
          Vowels
        </button>
        <button type="button" className="script-tab">
          Consonants
        </button>
        <button type="button" className="script-tab">
          Combinations
        </button>
        <button type="button" className="script-tab">
          Punctuation
        </button>
      </ScriptTabs>
    );

    expect(tablist).toHaveClass('is-grid');
  });
});
