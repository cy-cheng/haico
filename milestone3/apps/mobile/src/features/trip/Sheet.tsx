import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { Animated, Pressable, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native'
import type { Candidate } from '@waymark/contracts'
import { Button, CategoryChip, Copy, Heading, IconButton, Meta, Mono, p, shadow, stroke } from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { useSheetMotion } from '../../ui/motion'
import { clock, hhmm, shiftTime } from './model'

/** Closes the enclosing Sheet with its exit animation; outside a Sheet it does nothing. */
const SheetClose = createContext<() => void>(() => undefined)
export const useSheetClose = () => useContext(SheetClose)
/** Done button for a Sheet's content: closes with the exit animation. */
export function SheetDone({ style }: { style?: StyleProp<ViewStyle> }) {
  return <Button kind="primary" height={48} label="Done" onPress={useSheetClose()} style={style} />
}

/**
 * Bottom sheet over the current screen (Transit filter, edit-mode pickers): scrim, handle, card. It slides up and fades
 * its scrim in; closing (scrim, Done, close button) plays the reverse and then calls `onClose`.
 */
export function Sheet({ children, onClose, closeLabel = 'Close' }: { children: ReactNode; onClose(): void; closeLabel?: string }) {
  const { scrim, panel, onLayout, close } = useSheetMotion(onClose)
  const isWide = useWide()
  // Desktop: Escape closes the dialog.
  useEffect(() => {
    if (!isWide || typeof document === 'undefined') return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [isWide, close])
  return <SheetClose.Provider value={close}>
    <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 50 }}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, scrim]}>
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={close}
          style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: p.scrim }} />
      </Animated.View>
      {isWide ? <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        {/* The scrim's opacity is the open/close progress (0 -> 1): the dialog fades in while rising and growing a little. */}
        <Animated.View accessibilityViewIsModal style={{
          width: '100%', maxWidth: 480, maxHeight: '85%', padding: 20, backgroundColor: p.card, borderWidth: stroke, borderColor: p.ink, borderRadius: 18,
          boxShadow: shadow(14, 44, 0.3), opacity: scrim.opacity,
          transform: [{ translateY: scrim.opacity.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }, { scale: scrim.opacity.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] }) }],
        }}>{children}</Animated.View>
      </View> : <Animated.View onLayout={onLayout} style={[{
        position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '85%', paddingHorizontal: 16, paddingBottom: 20,
        backgroundColor: p.card, borderTopWidth: stroke, borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18,
      }, panel]}>
        <View style={{ height: 22, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: p.line2 }} />
        </View>
        {children}
      </Animated.View>}
    </View>
  </SheetClose.Provider>
}

/** Quarter-hour and hour steps for a time, so it works the same on every platform. `compact` is one line, for a sheet with several times. */
export function TimeStepper({ label, value, min, max, onChange, compact = false }: {
  label?: string; value: string; min?: string; max?: string; onChange(next: string): void; compact?: boolean;
}) {
  const step = (delta: number) => {
    let next = shiftTime(value, delta)
    if (min && clock(next) < clock(min)) next = min
    if (max && clock(next) > clock(max)) next = max
    onChange(next)
  }
  const steps: [string, number][] = [['−1 h', -60], ['−15', -15], ['+15', 15], ['+1 h', 60]]
  const buttons = steps.map(([text, delta]) => <Button key={text} grow size={compact ? 'sm' : 'md'} label={text}
    accessibilityLabel={`${label ? `${label}: ` : ''}${delta < 0 ? 'Earlier' : 'Later'} by ${Math.abs(delta)} minutes`} onPress={() => step(delta)} />)
  if (compact) {
    return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View accessibilityLiveRegion="polite" accessible accessibilityLabel={`${label ?? 'Time'} ${hhmm(value)}`} style={{ width: 84 }}>
        {!!label && <Meta>{label}</Meta>}
        <Mono size={18}>{hhmm(value)}</Mono>
      </View>
      {buttons}
    </View>
  }
  return <>
    <View accessibilityLiveRegion="polite" style={{ alignItems: 'center', paddingVertical: 14 }}>
      <Mono size={34}>{hhmm(value)}</Mono>
    </View>
    <View style={{ flexDirection: 'row', gap: 8 }}>{buttons}</View>
  </>
}

/** Edit-mode time stepper in a sheet. */
export function TimeSheet({ title, value, min, max, onChange, onClose }: {
  title: string; value: string; min?: string; max?: string; onChange(next: string): void; onClose(): void;
}) {
  return <Sheet onClose={onClose}>
    <Heading>{title}</Heading>
    <TimeStepper value={value} min={min} max={max} onChange={onChange} />
    <SheetDone style={{ marginTop: 14 }} />
  </Sheet>
}

export function SheetCloseButton() {
  return <IconButton icon="close" variant="ghost" size={36} accessibilityLabel="Close" onPress={useSheetClose()} />
}

/** Edit-mode place picker for Add stop and Replace place: resolved places from the trip memory. */
export function PlacePicker({ title, candidates, onPick, onClose }: {
  title: string; candidates: readonly Candidate[]; onPick(candidate: Candidate): void; onClose(): void;
}) {
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>{title}</Heading>
      <SheetCloseButton />
    </View>
    {candidates.length === 0 && <Copy muted>No other resolved places in the trip memory.</Copy>}
    <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingTop: 6 }}>
      {candidates.map((candidate) => <Pressable key={candidate.id} accessibilityRole="button" accessibilityLabel={candidate.label} onPress={() => onPick(candidate)}
        style={({ pressed }) => ({
          minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: p.line2,
          backgroundColor: pressed ? p.hl : p.card, flexDirection: 'row', alignItems: 'center', gap: 8,
        })}>
        <CategoryChip tags={candidate.tags} style={{ alignSelf: 'center' }} />
        <Copy weight={700} style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>{candidate.label}</Copy>
        {!!candidate.place?.city && <Meta>{candidate.place.city}</Meta>}
      </Pressable>)}
    </ScrollView>
  </Sheet>
}
