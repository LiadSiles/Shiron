import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, FlatList, FlatListProps, GestureResponderHandlers, PanResponder, PanResponderInstance, View } from 'react-native';
import { dragShift } from '../core/playlists';
import { diag } from '../diag/log';

/** How close to the list's top or bottom edge (pt) a held row makes the list scroll, and how fast. */
const EDGE = 72;
const SCROLL_STEP = 10;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

type Held = { from: number; to: number } | null;
type CellProps = React.ComponentProps<NonNullable<FlatListProps<unknown>['CellRendererComponent']>>;

export interface DragRow {
  /** Moves the row: the held one follows the finger, the others make room. */
  style: object;
  /** For the handle: touching it starts the drag at once. */
  handle: GestureResponderHandlers;
  /**
   * For the row's own wrapper, which stays mounted in and out of arranging: after `hold(index)`
   * (a long press on the song), the finger's first move takes the touch from the song's button
   * and drags the row — one gesture from long press to new place.
   */
  hold: GestureResponderHandlers;
  dragging: boolean;
}

/**
 * One drag at a time, between frames: the finger, the list's scroll, the rows' offsets. Plain
 * mutable state outside React, so the gesture handlers stay the same objects for a whole drag;
 * React hears only when the place the row would drop at changes (`setHeld`).
 */
class DragController {
  count = 0;
  onMove: (from: number, to: number) => void = () => undefined;
  readonly dy = new Animated.Value(0);
  private readonly shifts = new Map<number, Animated.Value>();
  private from = -1;
  private to = -1;
  /** The row being dragged, until the new order is on screen. */
  held = -1;
  /** The row a long press is holding: its first move starts the drag. */
  pending = -1;
  rowH = 0;
  offset = 0;
  private startOffset = 0;
  contentH = 0;
  private maxOffset = 0;
  private top = 0;
  private height = 0;
  private gestureDy = 0;
  private pageY = 0;
  private raf = 0;

  constructor(
    private readonly setHeld: (h: Held) => void,
    private readonly list: React.RefObject<FlatList<unknown> | null>,
    private readonly frame: React.RefObject<React.ComponentRef<typeof View> | null>,
  ) {}

  shiftOf(index: number): Animated.Value {
    let v = this.shifts.get(index);
    if (!v) this.shifts.set(index, (v = new Animated.Value(0)));
    return v;
  }

  /** The rows between where it was and where it is held glide out of the way. */
  makeRoom({ from, to }: { from: number; to: number }) {
    for (let i = 0; i < this.count; i++) {
      if (i !== from) Animated.timing(this.shiftOf(i), { toValue: dragShift(i, from, to) * this.rowH, duration: 140, useNativeDriver: true }).start();
    }
  }

  /**
   * Every row back to its own place: at once when the new order is on screen, the held row
   * springing back when nothing moved (`spring`).
   */
  settle = (spring = false) => {
    if (spring) Animated.spring(this.dy, { toValue: 0, useNativeDriver: true }).start();
    else this.dy.setValue(0);
    this.shifts.forEach((v) => v.setValue(0));
    this.held = -1;
    this.setHeld(null);
  };

  /**
   * The handle's (`viaHold` false): any touch on it. The row wrapper's (`viaHold` true): only a
   * long-pressed row's first move, taken in the capture phase from the song's button, which
   * gives it up.
   */
  responder(index: number, viaHold: boolean): PanResponderInstance {
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !viaHold,
      // Also once the finger moves (as the player's bar does): a touch that began while the row
      // under it was being replaced is still taken.
      onMoveShouldSetPanResponder: () => !viaHold,
      onMoveShouldSetPanResponderCapture: () => viaHold && this.pending === index,
      // Once held, the list may not take the gesture over to scroll.
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => this.grab(index, e.nativeEvent.pageY),
      onPanResponderMove: (_e, s) => {
        this.gestureDy = s.dy;
        this.pageY = s.moveY;
        this.follow();
      },
      onPanResponderRelease: () => this.release(true),
      onPanResponderTerminate: () => {
        diag('drag cut off by the system', index);
        this.release(false);
      },
    });
  }

  private grab(index: number, pageY: number) {
    diag('drag start', index, `of ${this.count}`, `row ${Math.round(this.rowH)}`);
    this.pending = -1;
    this.from = this.to = this.held = index;
    this.gestureDy = 0;
    this.startOffset = this.offset;
    this.pageY = pageY;
    this.frame.current?.measureInWindow((_x, y, _w, h) => {
      this.top = y;
      this.height = h;
      this.maxOffset = Math.max(0, this.contentH - h);
    });
    this.setHeld({ from: index, to: index });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    this.raf = requestAnimationFrame(this.autoScroll);
  }

  private follow() {
    const d = this.gestureDy + (this.offset - this.startOffset);
    this.dy.setValue(d);
    const to = clamp(this.from + Math.round(d / (this.rowH || 1)), 0, this.count - 1);
    if (to !== this.to) {
      this.to = to;
      this.setHeld({ from: this.from, to });
      void Haptics.selectionAsync();
    }
  }

  /** Near the top or bottom edge, the list scrolls under the held row. */
  private autoScroll = () => {
    const speed = this.pageY < this.top + EDGE ? -SCROLL_STEP : this.pageY > this.top + this.height - EDGE ? SCROLL_STEP : 0;
    const next = clamp(this.offset + speed, 0, this.maxOffset);
    if (next !== this.offset) {
      this.offset = next;
      this.list.current?.scrollToOffset({ offset: next, animated: false });
      this.follow();
    }
    this.raf = requestAnimationFrame(this.autoScroll);
  };

  private release(commit: boolean) {
    cancelAnimationFrame(this.raf);
    const { from, to } = this;
    this.from = -1;
    diag('drag end', from, '→', to, commit ? '' : 'cancelled');
    if (commit && from !== to) {
      this.onMove(from, to);
      setTimeout(() => this.held === from && this.settle(), 1500); // the new order never arrived
    } else {
      this.settle(true);
    }
  }
}

/**
 * Drag-and-drop ordering for a FlatList of rows of one height, with React Native's own
 * PanResponder and Animated — no gesture library. The list's own scrolling is off while it is
 * in use: on both platforms the native scroll view took a quick vertical drag before the app
 * could lock it, and the row never moved (CI, 0.18.0). It scrolls by itself instead while a row
 * is held near its edge. `onMove(from, to)` is called once, when the row is let go; `orderKey` (the ids in
 * order) tells it the new order has arrived, so rows never flash back to the old one.
 */
export function useDragReorder<T>(count: number, orderKey: string, onMove: (from: number, to: number) => void) {
  const listRef = useRef<FlatList<T>>(null);
  const frameRef = useRef<React.ComponentRef<typeof View>>(null);
  const [held, setHeld] = useState<Held>(null);
  const [drag] = useState(() => new DragController(setHeld, listRef as React.RefObject<FlatList<unknown> | null>, frameRef));
  drag.count = count;
  drag.onMove = onMove;

  useEffect(() => {
    if (held) drag.makeRoom(held);
  }, [drag, held]);
  // The new order is on screen: every row back to its own place.
  useEffect(() => drag.settle(), [drag, orderKey]);

  const responders = useMemo(() => Array.from({ length: count }, (_, i) => [drag.responder(i, false), drag.responder(i, true)]), [drag, count]);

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
              // The rows as they are now (a song row and an arranging row differ in height).
              if (index !== drag.held) drag.rowH = e.nativeEvent.layout.height;
            }}
            style={[style, drag.held === index ? { zIndex: 10, elevation: 10 } : null]}
          />
        );
      },
    [drag],
  );

  return {
    /**
     * Spread on the FlatList (wrapped in a View with `frameRef`) in and out of arranging — its
     * cells must not change under a held long press — with `scrollEnabled` off while arranging.
     */
    listProps: {
      ref: listRef,
      // Android clips and draws a list's rows in their own order with this on, ignoring the held
      // row's zIndex: the rows after it covered it as it passed them, hiding part of its title
      // (owner, 0.21.11). A list of hers is short; nothing is lost without it.
      removeClippedSubviews: false,
      scrollEventThrottle: 16,
      onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
        drag.offset = e.nativeEvent.contentOffset.y;
      },
      onContentSizeChange: (_w: number, h: number) => {
        drag.contentH = h;
      },
      CellRendererComponent: Cell,
      extraData: held,
    },
    frameRef,
    /** A long press is holding this row: its first move drags it. `null`: the press ended. */
    hold: (index: number | null) => {
      drag.pending = index ?? -1;
    },
    row: (index: number): DragRow => {
      const dragging = held?.from === index;
      return {
        dragging,
        handle: responders[index]?.[0].panHandlers ?? {},
        hold: responders[index]?.[1].panHandlers ?? {},
        style: { transform: [{ translateY: dragging ? drag.dy : drag.shiftOf(index) }] },
      };
    },
  };
}
