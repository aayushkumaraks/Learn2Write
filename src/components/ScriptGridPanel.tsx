import { useMemo } from 'react';
import type { ClassroomScriptDef } from '../types/classroom';
import type { KanaCharacter } from '../types/kana';
import { ScriptTabs } from './ScriptTabs';

interface ScriptGridPanelProps {
  title: string;
  sampleRange: string;
  ariaLabel: string;
  items: KanaCharacter[];
  selected: KanaCharacter | null;
  onSelect: (item: KanaCharacter) => void;
  practicedChars: Set<string>;
  scripts?: ClassroomScriptDef[];
  activeScriptId?: string;
  onScriptChange?: (scriptId: string) => void;
}

export function ScriptGridPanel({
  title,
  sampleRange,
  ariaLabel,
  items,
  selected,
  onSelect,
  practicedChars,
  scripts,
  activeScriptId,
  onScriptChange,
}: ScriptGridPanelProps) {
  const totalCount = items.length;
  const practicedCount = useMemo(
    () => items.filter((item) => practicedChars.has(item.char)).length,
    [items, practicedChars]
  );

  return (
    <aside className="kana-panel" aria-label={ariaLabel}>
      <div className="kana-panel-header">
        <div className="thai-panel-title-row">
          <span className="thai-panel-title">{title}</span>
          <span className="script-sample">{sampleRange}</span>
        </div>

        {scripts && scripts.length > 1 && onScriptChange && (
          <ScriptTabs ariaLabel={`${title} scripts`} itemKey={scripts.map((s) => s.id).join(',')}>
            {scripts.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={s.id === activeScriptId}
                className={`script-tab ${s.id === activeScriptId ? 'is-active' : ''}`}
                onClick={() => onScriptChange(s.id)}
              >
                {s.label}
              </button>
            ))}
          </ScriptTabs>
        )}

        <div className="progress-meta" title={`Characters practiced in ${title}`}>
          <span>
            {practicedCount} / {totalCount} practiced
          </span>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${totalCount > 0 ? (practicedCount / totalCount) * 100 : 0}%` }}
            />
          </div>
        </div>
      </div>

      <div className="thai-grid-scroll">
        {items.length === 0 ? (
          <p style={{ padding: '16px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            No characters added to this script yet.
          </p>
        ) : (
          items.map((item) => {
            const isSelected = selected ? item.char === selected.char : false;
            const isPracticed = practicedChars.has(item.char);
            return (
              <button
                key={item.char}
                type="button"
                className={`kana-cell ${isSelected ? 'is-selected' : ''} ${isPracticed ? 'is-practiced' : ''}`}
                onClick={() => onSelect(item)}
                aria-pressed={isSelected}
                aria-label={`${item.char} (${item.romaji})`}
              >
                <span className="kana-glyph">{item.char}</span>
                <span className="kana-romaji">{item.romaji}</span>
                {isPracticed && <span className="practiced-dot" aria-hidden="true" />}
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
