/**
 * Her own background for the app's main screens (owner, 0.21.0): a colour (0.21.2), a photo,
 * emoji stickers and lines drawn by finger, under a veil of the theme's colour so the lists stay readable. Places
 * and sizes are fractions of the area (0–1), so the same design fits any screen.
 */

export interface Sticker {
  id: string;
  emoji: string;
  /** Its centre. */
  x: number;
  y: number;
  /** Its width, as a fraction of the area's width. */
  size: number;
}

export interface Stroke {
  color: string;
  /** Line width, as a fraction of the area's width. */
  width: number;
  points: [number, number][];
}

export interface Backdrop {
  /** The screen's colour, under everything else; none = the theme's. */
  color: string | null;
  /** The photo, kept in the app's documents (ui/backdrop), or none. */
  photo: string | null;
  stickers: Sticker[];
  strokes: Stroke[];
  /** How strongly the theme's colour veils it: 0 none … 1 hidden. */
  veil: number;
}

export const NO_BACKDROP: Backdrop = { color: null, photo: null, stickers: [], strokes: [], veil: 0.45 };

/** Anything to show? (An empty design draws nothing, not even the veil.) */
export const hasBackdrop = (b: Backdrop) => !!b.color || !!b.photo || b.stickers.length > 0 || b.strokes.length > 0;

/** Stickers on offer: things of a kindergarten day. */
export const STICKERS = ['🎵', '🌈', '⭐', '☀️', '🌸', '🦋', '🐞', '🐻', '🐰', '🎈', '🍎', '🚂', '❤️', '🧸', '🌳', '🐠'];

/** Screen colours on offer: soft pastels first, then deeper ones (the veil keeps lists readable). */
export const BACKDROP_COLORS = [
  '#FFD6E0', '#FFE5B4', '#FFF6B7', '#D8F5C8', '#C7F0F5', '#CFE3FF', '#E2D6FF', '#F9D5F5',
  '#F4A261', '#E76F51', '#E9C46A', '#8AB17D', '#2A9D8F', '#4C8ED9', '#6D597A', '#264653',
];

/** Pen colours, readable on light and dark. */
export const PEN_COLORS = ['#F2545B', '#FF9F1C', '#FFD23F', '#3BB273', '#3A86FF', '#8338EC', '#FF6FB5', '#6B4F3A'];

export const PEN_WIDTHS = [0.008, 0.016, 0.03];

export const STICKER_MIN = 0.06;
export const STICKER_MAX = 0.5;

/** A sticker grown or shrunk by `factor`, kept within sensible sizes. */
export function resized(sticker: Sticker, factor: number): Sticker {
  return { ...sticker, size: Math.min(STICKER_MAX, Math.max(STICKER_MIN, sticker.size * factor)) };
}

/**
 * A sticker resized by dragging one of its corners (owner, 0.21.4): `corner` is that corner's
 * direction from the centre (±1, ±1), `dx`/`dy` the finger's move in points on an area `w` wide.
 * The centre stays; the corner follows the finger along its diagonal.
 */
export function cornerResized(sticker: Sticker, corner: readonly [number, number], dx: number, dy: number, w: number): Sticker {
  const half = (sticker.size * w) / 2;
  return resized(sticker, (half + (corner[0] * dx + corner[1] * dy) / 2) / half);
}

/** A place kept inside the area (a sticker dragged past the edge stays reachable). */
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The SVG path of a stroke on an area `w` × `h` points: smoothed through the midpoints, so a
 * finger's jitter doesn't show. A single point is a dot.
 */
export function strokePath(points: readonly [number, number][], w: number, h: number): string {
  if (!points.length) return '';
  const p = points.map(([x, y]) => [round(x * w), round(y * h)] as const);
  if (p.length === 1) return `M${p[0][0]} ${p[0][1]}L${p[0][0] + 0.1} ${p[0][1]}`;
  let d = `M${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mx = round((p[i][0] + p[i + 1][0]) / 2);
    const my = round((p[i][1] + p[i + 1][1]) / 2);
    d += `Q${p[i][0]} ${p[i][1]} ${mx} ${my}`;
  }
  const last = p[p.length - 1];
  return `${d}L${last[0]} ${last[1]}`;
}

const round = (v: number) => Math.round(v * 10) / 10;

/** A point added to a stroke only when the finger moved enough to show (fewer points to keep). */
export function farEnough(points: readonly [number, number][], x: number, y: number, min = 0.004): boolean {
  const last = points[points.length - 1];
  return !last || Math.hypot(last[0] - x, last[1] - y) >= min;
}
