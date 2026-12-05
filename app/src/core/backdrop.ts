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
  /** Turned clockwise, in degrees (0.21.8; none before). */
  angle?: number;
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
/**
 * Three widths of the screen: past its edges on every side wherever it sits — as big as she
 * likes (owner, 0.21.8; half the width before). A bound stays so a slip of the finger can't ask
 * the phone to draw a glyph tens of thousands of points high.
 */
export const STICKER_MAX = 3;

/** A sticker grown or shrunk by `factor`, kept within sensible sizes. */
export const resized = (sticker: Sticker, factor: number): Sticker => sized(sticker, sticker.size * factor);

const sized = (sticker: Sticker, size: number): Sticker => ({ ...sticker, size: Math.min(STICKER_MAX, Math.max(STICKER_MIN, size)) });

/** A point on the area, in points. */
export interface Point {
  x: number;
  y: number;
}

const centre = (s: Sticker, w: number, h: number): Point => ({ x: s.x * w, y: s.y * h });

/** `p` turned `deg` degrees clockwise around `o` (screen y points down). */
function turned(p: Point, o: Point, deg: number): Point {
  const a = (deg * Math.PI) / 180;
  const dx = p.x - o.x;
  const dy = p.y - o.y;
  return { x: o.x + dx * Math.cos(a) - dy * Math.sin(a), y: o.y + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Its four corners on an area `w` × `h`, turned with it: where the resize handles sit. */
export function stickerCorners(s: Sticker, w: number, h: number): Point[] {
  const o = centre(s, w, h);
  const half = (s.size * w) / 2;
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([kx, ky]) => turned({ x: o.x + kx * half, y: o.y + ky * half }, o, s.angle ?? 0));
}

/** Where the turn handle sits: above its top edge, turned with it. */
export function turnHandle(s: Sticker, w: number, h: number, gap: number): Point {
  const o = centre(s, w, h);
  return turned({ x: o.x, y: o.y - (s.size * w) / 2 - gap }, o, s.angle ?? 0);
}

/**
 * A corner dragged to `p` (owner, 0.21.4): the centre stays and the corner follows the finger,
 * however the sticker is turned.
 */
export function resizedTo(s: Sticker, p: Point, w: number, h: number): Sticker {
  const o = centre(s, w, h);
  const half = Math.hypot(p.x - o.x, p.y - o.y) / Math.SQRT2;
  return sized(s, (2 * half) / w);
}

/** Within this many degrees of upright or a quarter turn, it settles there. */
const SNAP = 5;

/** The turn handle dragged to `p` (owner, 0.21.8): the sticker faces the finger. */
export function turnedTo(s: Sticker, p: Point, w: number, h: number): Sticker {
  const o = centre(s, w, h);
  let deg = (Math.atan2(p.y - o.y, p.x - o.x) * 180) / Math.PI + 90;
  const square = Math.round(deg / 90) * 90;
  if (Math.abs(deg - square) <= SNAP) deg = square;
  return { ...s, angle: normalDegrees(deg) };
}

/** A turn by `deg` (VoiceOver's buttons). */
export const turnedBy = (s: Sticker, deg: number): Sticker => ({ ...s, angle: normalDegrees((s.angle ?? 0) + deg) });

/** In (-180, 180], 0 for upright. */
function normalDegrees(deg: number): number {
  const d = ((((deg + 180) % 360) + 360) % 360) - 180;
  return d === -180 ? 180 : Math.abs(d) < 1e-9 ? 0 : d;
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
