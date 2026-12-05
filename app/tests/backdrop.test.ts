import { describe, expect, it } from 'vitest';
import { clamp01, farEnough, resizedTo, stickerCorners, turnedBy, turnedTo, turnHandle, hasBackdrop, NO_BACKDROP, resized, STICKER_MAX, STICKER_MIN, strokePath } from '../src/core/backdrop';

describe('her background', () => {
  it('shows nothing until it has a colour, a photo, a sticker or a line', () => {
    expect(hasBackdrop(NO_BACKDROP)).toBe(false);
    expect(hasBackdrop({ ...NO_BACKDROP, color: '#FFD6E0' })).toBe(true);
    expect(hasBackdrop({ ...NO_BACKDROP, photo: 'backdrop/1.jpg' })).toBe(true);
    expect(hasBackdrop({ ...NO_BACKDROP, stickers: [{ id: 'a', emoji: '⭐', x: 0.5, y: 0.5, size: 0.2 }] })).toBe(true);
    expect(hasBackdrop({ ...NO_BACKDROP, strokes: [{ color: '#000', width: 0.01, points: [[0, 0]] }] })).toBe(true);
  });

  it('keeps stickers within sensible sizes and places inside the area', () => {
    const s = { id: 'a', emoji: '⭐', x: 0.5, y: 0.5, size: 0.2 };
    expect(resized(s, 1.25).size).toBeCloseTo(0.25);
    expect(resized({ ...s, size: 2.5 }, 2).size).toBe(STICKER_MAX);
    expect(resized({ ...s, size: 0.45 }, 2).size).toBeCloseTo(0.9); // past half the screen (0.21.8)
    expect(resized({ ...s, size: 0.07 }, 0.5).size).toBe(STICKER_MIN);
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(1.3)).toBe(1);
  });

  it('resizes a sticker from a corner around its centre, turned or not', () => {
    const s = { id: 'a', emoji: '⭐', x: 0.5, y: 0.5, size: 0.2 }; // 20 points wide on 100 × 100
    expect(resizedTo(s, { x: 70, y: 70 }, 100, 100).size).toBeCloseTo(0.4);
    expect(resizedTo(s, { x: 45, y: 45 }, 100, 100).size).toBeCloseTo(0.1);
    expect(resizedTo({ ...s, angle: 45 }, { x: 50, y: 50 + 20 * Math.SQRT2 }, 100, 100).size).toBeCloseTo(0.4);
    expect(resizedTo(s, { x: 50, y: 50 }, 100, 100).size).toBe(STICKER_MIN);
    expect(resizedTo(s, { x: 1000, y: 1000 }, 100, 100).size).toBe(STICKER_MAX);
    expect(resizedTo(s, { x: 70, y: 70 }, 100, 100).x).toBe(0.5);
  });

  it('turns a sticker to face the finger, settling near a quarter turn', () => {
    const s = { id: 'a', emoji: '⭐', x: 0.5, y: 0.5, size: 0.2 };
    expect(turnedTo(s, { x: 50, y: 10 }, 100, 100).angle).toBe(0);
    expect(turnedTo(s, { x: 90, y: 50 }, 100, 100).angle).toBe(90);
    expect(turnedTo(s, { x: 50, y: 90 }, 100, 100).angle).toBe(180);
    expect(turnedTo(s, { x: 10, y: 50 }, 100, 100).angle).toBe(-90);
    expect(turnedTo(s, { x: 90, y: 10 }, 100, 100).angle).toBeCloseTo(45);
    expect(turnedTo(s, { x: 53, y: 10 }, 100, 100).angle).toBe(0); // 4° off upright
    expect(turnedBy({ ...s, angle: 170 }, 45).angle).toBe(-145);
    expect(turnedBy(s, -45).angle).toBe(-45);
  });

  it('places the handles on the turned sticker', () => {
    const s = { id: 'a', emoji: '⭐', x: 0.5, y: 0.5, size: 0.2, angle: 90 };
    const [topStart] = stickerCorners(s, 100, 100);
    expect(topStart.x).toBeCloseTo(60);
    expect(topStart.y).toBeCloseTo(40);
    const t = turnHandle(s, 100, 100, 10);
    expect(t.x).toBeCloseTo(70);
    expect(t.y).toBeCloseTo(50);
  });

  it('draws a stroke scaled to the area, smoothed through midpoints', () => {
    expect(strokePath([], 100, 200)).toBe('');
    expect(strokePath([[0.5, 0.5]], 100, 200)).toBe('M50 100L50.1 100');
    expect(strokePath([[0, 0], [0.5, 0.5]], 100, 200)).toBe('M0 0L50 100');
    expect(strokePath([[0, 0], [0.5, 0.5], [1, 0]], 100, 200)).toBe('M0 0Q50 100 75 50L100 0');
  });

  it('adds a point only when the finger moved enough to show', () => {
    expect(farEnough([], 0.1, 0.1)).toBe(true);
    expect(farEnough([[0.1, 0.1]], 0.101, 0.1)).toBe(false);
    expect(farEnough([[0.1, 0.1]], 0.2, 0.1)).toBe(true);
  });
});
