import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

interface ScriptTabsProps {
  children: ReactNode;
  ariaLabel: string;
  style?: CSSProperties;
  itemKey?: string | number;
}

export function ScriptTabs({ children, ariaLabel, style, itemKey }: ScriptTabsProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isGrid, setIsGrid] = useState(false);

  const measureOverflow = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const hadGrid = container.classList.contains('is-grid');
    if (hadGrid) {
      container.classList.remove('is-grid');
    }

    let cropped = container.scrollWidth > container.clientWidth + 1;
    if (!cropped) {
      const tabs = container.querySelectorAll<HTMLElement>('.script-tab');
      for (const tab of tabs) {
        if (tab.scrollWidth > tab.clientWidth + 1) {
          cropped = true;
          break;
        }
      }
    }

    if (hadGrid && cropped) {
      container.classList.add('is-grid');
    }

    setIsGrid((prev) => (prev === cropped ? prev : cropped));
  }, []);

  useLayoutEffect(() => {
    measureOverflow();

    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      measureOverflow();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [measureOverflow, itemKey, children]);

  return (
    <div
      ref={containerRef}
      className={`script-tabs${isGrid ? ' is-grid' : ''}`}
      role="tablist"
      aria-label={ariaLabel}
      style={style}
    >
      {children}
    </div>
  );
}
