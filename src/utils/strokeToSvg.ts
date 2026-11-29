import type { DrawPoint, DrawnStroke, StrokeNumberPos } from '../types/kana';

const KANJIVG_SIZE = 109;

function clampCoord(val: number, min = 1, max = KANJIVG_SIZE - 1): number {
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): string {
  return Number(val.toFixed(1)).toString();
}

function perpendicularDistance(pt: DrawPoint, start: DrawPoint, end: DrawPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(pt.x - start.x, pt.y - start.y);
  }
  const t = Math.max(0, Math.min(1, ((pt.x - start.x) * dx + (pt.y - start.y) * dy) / lenSq));
  const projX = start.x + t * dx;
  const projY = start.y + t * dy;
  return Math.hypot(pt.x - projX, pt.y - projY);
}

/**
 * Ramer-Douglas-Peucker simplification in normalized [0..1] space
 * so stored SVG paths stay compact while preserving stroke shape.
 */
export function simplifyPoints(points: DrawPoint[], epsilon = 0.008): DrawPoint[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, maxIdx + 1), epsilon);
    const right = simplifyPoints(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Converts a normalized DrawnStroke (0..1 coordinates) into a 109x109 SVG path string
 * compatible with KanjiVG, StrokeGuideOverlay, and strokeValidator.
 */
export function drawnStrokeToSvgPath(stroke: DrawnStroke): string {
  const raw = stroke.points;
  if (!raw || raw.length === 0) return '';

  const pts = simplifyPoints(raw);
  const toSvg = (p: DrawPoint) => ({
    x: clampCoord(p.x * KANJIVG_SIZE),
    y: clampCoord(p.y * KANJIVG_SIZE),
  });

  if (pts.length === 1) {
    const p = toSvg(pts[0]);
    return `M${round1(p.x)},${round1(p.y)} L${round1(clampCoord(p.x + 1))},${round1(p.y)}`;
  }

  const mapped = pts.map(toSvg);
  const parts: string[] = [`M${round1(mapped[0].x)},${round1(mapped[0].y)}`];

  if (mapped.length === 2) {
    parts.push(`L${round1(mapped[1].x)},${round1(mapped[1].y)}`);
    return parts.join(' ');
  }

  // Smooth quadratic Bezier segments through midpoints
  for (let i = 1; i < mapped.length - 1; i++) {
    const midX = (mapped[i].x + mapped[i + 1].x) / 2;
    const midY = (mapped[i].y + mapped[i + 1].y) / 2;
    parts.push(`Q${round1(mapped[i].x)},${round1(mapped[i].y)} ${round1(midX)},${round1(midY)}`);
  }
  const last = mapped[mapped.length - 1];
  parts.push(`L${round1(last.x)},${round1(last.y)}`);
  return parts.join(' ');
}

/**
 * Computes a default StrokeNumberPos near the start of a DrawnStroke in 109x109 space.
 */
export function defaultNumberPosForStroke(stroke: DrawnStroke, num: number): StrokeNumberPos {
  const first = stroke.points[0];
  if (!first) {
    return { x: 10, y: 15, num };
  }
  const sx = first.x * KANJIVG_SIZE;
  const sy = first.y * KANJIVG_SIZE;
  return {
    x: Number(clampCoord(sx - 4, 5, KANJIVG_SIZE - 5).toFixed(1)),
    y: Number(clampCoord(sy - 3, 8, KANJIVG_SIZE - 5).toFixed(1)),
    num,
  };
}

export function drawnStrokesToCharacterData(strokes: DrawnStroke[]): {
  strokes: string[];
  numberPositions: StrokeNumberPos[];
} {
  const svgStrokes: string[] = [];
  const numberPositions: StrokeNumberPos[] = [];

  for (const stroke of strokes) {
    const path = drawnStrokeToSvgPath(stroke);
    if (!path) continue;
    const num = svgStrokes.length + 1;
    svgStrokes.push(path);
    numberPositions.push(defaultNumberPosForStroke(stroke, num));
  }

  return { strokes: svgStrokes, numberPositions };
}
