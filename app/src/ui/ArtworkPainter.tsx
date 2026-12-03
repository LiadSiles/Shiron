import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { artDrawn, artFailed, artQueue } from '../player/artwork';
import { useStore } from './useStore';

const SIZE = 512;

/**
 * Draws the lock screen's pictures (player/artwork): the first badge waiting, an emoji on its
 * colour, captured as an image. It sits under the app's screens — drawn, never seen.
 */
export function ArtworkPainter() {
  const art = useStore(artQueue).waiting[0] ?? null;
  const view = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!art) return;
    // A frame for the new badge to be laid out and drawn before it is captured.
    const frame = requestAnimationFrame(() => {
      captureRef(view, { format: 'png', result: 'tmpfile', width: SIZE, height: SIZE })
        .then((uri) => artDrawn(art, uri))
        .catch((e) => artFailed(art, e));
    });
    return () => cancelAnimationFrame(frame);
  }, [art]);

  if (!art) return null;
  return (
    <View pointerEvents="none" style={styles.layer}>
      <View ref={view} collapsable={false} style={[styles.badge, { backgroundColor: art.color }]}>
        <Text style={styles.emoji} allowFontScaling={false}>{art.emoji}</Text>
      </View>
    </View>
  );
}

// In points: captured at SIZE pixels whatever the screen's density.
const POINTS = 200;

const styles = StyleSheet.create({
  layer: { position: 'absolute', top: 0, left: 0, zIndex: -1 },
  badge: { width: POINTS, height: POINTS, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: POINTS * 0.55, textAlign: 'center' },
});
