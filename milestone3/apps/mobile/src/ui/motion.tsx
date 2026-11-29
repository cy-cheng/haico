import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, Easing, Platform, type LayoutChangeEvent, type StyleProp, type ViewProps, type ViewStyle } from 'react-native'

/** Durations (ms). Entrances ease out; exits are a little shorter and ease in. */
export const motion = { quick: 160, base: 220, sheet: 260, exit: 180 } as const
const enter = Easing.out(Easing.cubic)
const leave = Easing.in(Easing.cubic)
const native = Platform.OS !== 'web'
// useLayoutEffect so a replayed animation starts before the new content is painted (no one-frame flash).
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

// ---------------------------------------------------------------------------------------------------------------
// Reduced motion: one shared subscription, so a component mounting later already knows the answer.

let reducedNow = false
let watching = false
const watchers = new Set<(value: boolean) => void>()

function watchReducedMotion() {
  if (watching) return
  watching = true
  const set = (value: boolean) => { reducedNow = value; watchers.forEach((watcher) => watcher(value)) }
  AccessibilityInfo.isReduceMotionEnabled().then(set, () => undefined)
  AccessibilityInfo.addEventListener('reduceMotionChanged', set)
}

/** True while the OS asks for reduced motion; every helper in this file then shows the end state at once. */
export function useReducedMotion() {
  watchReducedMotion()
  const [reduced, setReduced] = useState(reducedNow)
  useEffect(() => {
    watchers.add(setReduced)
    setReduced(reducedNow)
    return () => { watchers.delete(setReduced) }
  }, [])
  return reduced
}

// ---------------------------------------------------------------------------------------------------------------
// Entrance progress 0 -> 1, shared by every component below.

type Entrance = { play?: boolean; replayKey?: string | number; duration?: number; delay?: number }

/**
 * Runs 0 -> 1 on mount (unless `play` is false) and again whenever `replayKey` changes; the children stay mounted
 * across a replay. Reduced motion jumps straight to 1.
 */
function useEntrance({ play = true, replayKey, duration = motion.base, delay = 0 }: Entrance) {
  const reduced = useReducedMotion()
  const [progress] = useState(() => new Animated.Value(play && !reduced ? 0 : 1))
  const first = useRef(true)
  useBeforePaint(() => {
    const initial = first.current
    first.current = false
    if (reduced || (initial && !play)) {
      progress.stopAnimation()
      progress.setValue(1)
      return
    }
    progress.setValue(0)
    const run = Animated.timing(progress, { toValue: 1, duration, delay, easing: enter, useNativeDriver: native })
    run.start()
    return () => run.stop()
  }, [replayKey, reduced]) // eslint-disable-line react-hooks/exhaustive-deps
  return { progress, reduced }
}

type MotionViewProps = Omit<ViewProps, 'style'> & { style?: StyleProp<ViewStyle>; children?: ReactNode }

/**
 * Fades its children in, optionally rising/sliding from an offset (`x`, `y` in px; 0 = in place). Plays on mount and
 * again when `replayKey` changes. `play={false}` mounts it already settled. Layout is not affected, only paint.
 */
export function FadeIn({ children, style, x = 0, y = 0, duration, delay, play, replayKey, ...rest }: MotionViewProps & Entrance & { x?: number; y?: number }) {
  const { progress } = useEntrance({ play, replayKey, duration, delay })
  const transform = useMemo(() => {
    const list: ({ translateX: Animated.AnimatedInterpolation<number> } | { translateY: Animated.AnimatedInterpolation<number> })[] = []
    if (x) list.push({ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [x, 0] }) })
    if (y) list.push({ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [y, 0] }) })
    return list
  }, [progress, x, y])
  return <Animated.View {...rest} style={[style, { opacity: progress }, transform.length ? { transform } : null]}>{children}</Animated.View>
}

/** Slides up from the bottom edge by its own height (cards and sheets that are anchored to the bottom). */
export function SlideIn({ children, style, duration = motion.sheet, delay, play, replayKey, ...rest }: MotionViewProps & Entrance) {
  const { progress } = useEntrance({ play, replayKey, duration, delay })
  const [height, setHeight] = useState(360)
  const measure = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height
    setHeight((old) => Math.abs(old - next) > 1 ? next : old)
  }, [])
  return <Animated.View {...rest} onLayout={measure} style={[style, {
    opacity: progress.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }],
  }]}>{children}</Animated.View>
}

/**
 * Motion for a modal sheet: a scrim that fades and a panel that slides up, both reversed by `close()`.
 * `onClosed` runs after the exit animation (at once with reduced motion), so the caller can keep its own
 * "unmount on close" state. Spread `scrim` on an Animated.View behind the panel, `panel` + `onLayout` on the panel.
 */
export function useSheetMotion(onClosed: () => void) {
  const { progress, reduced } = useEntrance({ duration: motion.sheet })
  const [height, setHeight] = useState(480)
  const closing = useRef(false)
  const alive = useRef(true)
  const after = useRef(onClosed)
  after.current = onClosed
  const reducedNow = useRef(reduced)
  reducedNow.current = reduced
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    if (reducedNow.current) { after.current(); return }
    progress.stopAnimation()
    Animated.timing(progress, { toValue: 0, duration: motion.exit, easing: leave, useNativeDriver: native }).start(() => {
      if (alive.current) after.current()
    })
  }, [progress])
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height
    setHeight((old) => Math.abs(old - next) > 1 ? next : old)
  }, [])
  const scrim = { opacity: progress }
  const panel = {
    opacity: progress.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 1, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }],
  }
  return { scrim, panel, onLayout, close }
}
