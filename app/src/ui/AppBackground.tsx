import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Backdrop, hasBackdrop, Sticker, strokePath } from '../core/backdrop';
import { backdrop, photoUrl } from './backdrop';
import { useTheme } from './theme';
import { useStore } from './useStore';

/**
 * Her background (Settings → רקע), behind a main screen's content: first child of the screen,
 * filling it. Nothing when she has none — the theme's plain colour stays.
 */
export function AppBackground() {
  const design = useStore(backdrop);
  const c = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  if (!hasBackdrop(design)) return null;
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {size.w ? <BackdropLayers design={design} w={size.w} h={size.h} /> : null}
      {/* The veil: the theme's colour over it, so the lists stay readable. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: design.veil }]} />
    </View>
  );
}

/**
 * The design on an area `w` × `h`: colour, photo, lines, stickers — shared with the editor, which
 * draws its own stickers (`sticker`) to move them. Laid out left-to-right: in the app's forced
 * RTL a sticker's `left` would count from the right, mirroring it against the drawing (and a
 * sticker dragged right landed on the left — owner, 0.21.0).
 */
export function BackdropLayers({ design, w, h, sticker = (s) => <Text key={s.id} style={[stickerBox(s, w, h), stickerTurn(s), stickerFont(s, w)]}>{s.emoji}</Text> }: {
  design: Backdrop;
  w: number;
  h: number;
  sticker?: (s: Sticker) => React.ReactNode;
}) {
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { direction: 'ltr', backgroundColor: design.color ?? undefined }]}>
      {design.photo ? <Image source={{ uri: photoUrl(design.photo) }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : null}
      {design.strokes.length ? (
        <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
          {design.strokes.map((s, i) => (
            <Path key={i} d={strokePath(s.points, w, h)} stroke={s.color} strokeWidth={s.width * w} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          ))}
        </Svg>
      ) : null}
      {design.stickers.map((s) => sticker(s))}
    </View>
  );
}

/** A sticker's box: square, centred on its place. */
export function stickerBox(s: Sticker, w: number, h: number) {
  const side = s.size * w;
  return { position: 'absolute' as const, left: s.x * w - side / 2, top: s.y * h - side / 2, width: side, height: side };
}

/** Its turn — kept apart from its box: the editor moves the box with an animated offset. */
export const stickerTurn = (s: Sticker) => ({ transform: [{ rotate: `${s.angle ?? 0}deg` }] });

/** Its emoji, filling the box. */
export function stickerFont(s: Sticker, w: number) {
  const side = s.size * w;
  return { fontSize: side * 0.8, lineHeight: side, textAlign: 'center' as const };
}
