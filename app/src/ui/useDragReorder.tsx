import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dragShift } from '../core/playlists';
import { Animated, FlatList, FlatListProps, GestureResponderHandlers, PanResponder, View } from 'react-native';

/** How close to the list's top or bottom edge (pt) a dragged row makes the list scroll, and how fast. */
const EDGE = 72;
const SCROLL_STEP = 10;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

type CellProps = React.ComponentProps<NonNullable<FlatListProps<unknown>['CellRendererComponent']>>;

export interface DragRow {
  /** Moves the row: the dragged one follows the finger, the others make room. */
  style: object;
  /** For the handle: touching it starts the drag at once (no long press needed on it). */
  handle: GestureResponderHandlers;
  dragging: boolean;
}

/**
 * Drag-and-drop ordering for a FlatList of rows of one height, with React Native's own
 * PanResponder and Animated — no gesture library. The list scrolls by itself while a row is held
 * near its edge. `onMove(from, to)` is called once, when the row is let go; `orderKey` (the ids
 * in order) tells it the new order has arrived, so rows never flash back to the old one.
 */
export function useDragReorder<T>(count: number, orderKey: string, onMove: (from: number, to: number) => void) {
  const listRef = useRef<FlatList<T>>(null);
  const frameRef = useRef<React.ComponentRef<typeof View>>(null);
  const [held, setHeld] = useState<{ from: number; to: number } | null>(null);
  const dy = useRef(new Animated.Value(0)).current;
  const shifts = useRef(new Map<number, Animated.Value>()).current;
  const g = useRef({ from: -1, to: -1, rowH: 0, offset: 0, startOffset: 0, contentH: 0, maxOffset: 0, top: 0, height: 0, gestureDy: 0, pageY: 0, raf: 0, held: -1 }).current;
  const live = useRef({ count, onMove }).current;
  live.count = count;
  live.onMove = onMove;

  const shiftOf = (index: number) => {
    let v = shifts.get(index);
    if (!v) shifts.set(index, (v = new Animated.Value(0)));
    return v;
  };

  // The rows in between glide out of the way as the held row passes them.
  useEffect(() => {
    if (!held) return;
    for (let i = 0; i < count; i++) {
      if (i === held.from) continue;
      Animated.timing(shiftOf(i), { toValue: dragShift(i, held.from, held.to) * g.rowH, duration: 140, useNativeDriver: true }).start();
    }
  }, [held, count]);

  const settle = () => {
    dy.setValue(0);
    shifts.forEach((v) => v.setValue(0));
    g.held = -1;
    setHeld(null);
  };
  // The new order is on screen: everything back to its own place, without animating.
  useEffect(settle, [orderKey]);

  const follow = () => {
    const d = g.gestureDy + (g.offset - g.startOffset);
    dy.setValue(d);
    const to = clamp(g.from + Math.round(d / (g.rowH || 1)), 0, live.count - 1);
    if (to !== g.to) {
      g.to = to;
      setHeld({ from: g.from, to });
      void Haptics.selectionAsync();
    }
  };

  // Near the top or bottom edge, the list scrolls under the held row.
  const autoScroll = () => {
    const speed = g.pageY < g.top + EDGE ? -SCROLL_STEP : g.pageY > g.top + g.height - EDGE ? SCROLL_STEP : 0;
    const next = clamp(g.offset + speed, 0, g.maxOffset);
    if (next !== g.offset) {
      g.offset = next;
      listRef.current?.scrollToOffset({ offset: next, animated: false });
      follow();
    }
    g.raf = requestAnimationFrame(autoScroll);
  };

  const release = (commit: boolean) => {
    cancelAnimationFrame(g.raf);
    const { from, to } = g;
    g.from = -1;
    if (commit && from !== to) {
      live.onMove(from, to);
      setTimeout(() => g.held === from && settle(), 1500); // the order never came back changed
    } else {
      Animated.spring(dy, { toValue: 0, useNativeDriver: true }).start();
      shifts.forEach((v) => v.setValue(0));
      g.held = -1;
      setHeld(null);
    }
  };

  const responders = useMemo(
    () =>
      Array.from({ length: count }, (_, index) =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => true,
          // Once held, the list may not take the gesture over to scroll.
          onPanResponderTerminationRequest: () => false,
          onPanResponderGrant: (e) => {
            g.from = g.to = g.held = index;
            g.gestureDy = 0;
            g.startOffset = g.offset;
            g.pageY = e.nativeEvent.pageY;
            frameRef.current?.measureInWindow((_x, y, _w, h) => {
              g.top = y;
              g.height = h;
              g.maxOffset = Math.max(0, g.contentH - h);
            });
            setHeld({ from: index, to: index });
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            g.raf = requestAnimationFrame(autoScroll);
          },
          onPanResponderMove: (_e, s) => {
            g.gestureDy = s.dy;
            g.pageY = s.moveY;
            follow();
          },
          onPanResponderRelease: () => release(true),
          onPanResponderTerminate: () => release(false),
        }),
      ),
    [count],
  );

  // One stable cell component (a new one each render would remount every row mid-drag). It
  // draws the held row above the rows it passes — zIndex on the cell, not the row — and measures
  // a row with the space under it.
  const Cell = useMemo(
    () =>
      function DragCell({ index, style, onLayout, cellKey: _key, item: _item, ...rest }: CellProps) {
        return (
          <View
            {...rest}
            onLayout={(e) => {
              onLayout?.(e);
              if (!g.rowH) g.rowH = e.nativeEvent.layout.height;
            }}
            style={[style, g.held === index ? { zIndex: 10, elevation: 10 } : null]}
          />
        );
      },
    [],
  );

  return {
    /** Spread on the FlatList (and wrap it in `frameRef`'s View). */
    listProps: {
      ref: listRef,
      scrollEnabled: !held,
      scrollEventThrottle: 16,
      onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
        g.offset = e.nativeEvent.contentOffset.y;
      },
      onContentSizeChange: (_w: number, h: number) => {
        g.contentH = h;
      },
      CellRendererComponent: Cell,
      extraData: held,
    },
    frameRef,
    row: (index: number): DragRow => {
      const dragging = held?.from === index;
      return {
        dragging,
        handle: responders[index]?.panHandlers ?? {},
        style: { transform: [{ translateY: dragging ? dy : shiftOf(index) }] },
      };
    },
  };
}
