import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Button, Copy, Heading, Icon, Meta, Mono, font, p, stroke } from '../../ui/primitives'
import { clock, hhmm, shiftTime } from './model'
import { Sheet, SheetCloseButton, TimeStepper, useSheetClose } from './Sheet'

/** One day a stop can go to: its title, what it has, the free windows and the first slot that fits (the stop's own length). */
export type MoveOption = { date: string; title: string; stops: number; free: string; start: string; end: string }

/**
 * "Move to…" in edit mode: every other day of the trip with its free windows, then the time on that day, which starts at the next free
 * slot. The time keeps the stop's length when the start moves.
 */
export function MoveSheet({ label, options, onMove, onClose }: {
  label: string; options: readonly MoveOption[]; onMove(date: string, start: string, end: string): void; onClose(): void
}) {
  const [date, setDate] = useState(options[0]?.date ?? '')
  const first = options[0]
  const [times, setTimes] = useState({ start: first?.start ?? '', end: first?.end ?? '' })
  const chosen = options.find((option) => option.date === date)
  const pick = (option: MoveOption) => { setDate(option.date); setTimes({ start: option.start, end: option.end }) }
  const length = Math.max(15, clock(times.end) - clock(times.start))
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }} numberOfLines={2}>{`Move ${label}`}</Heading>
      <SheetCloseButton />
    </View>
    {options.length === 0
      ? <Copy muted>This trip has no other day to move it to.</Copy>
      : <>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingTop: 6, paddingBottom: 6 }}>
          {options.map((option) => {
            const on = option.date === date
            return <Pressable key={option.date} accessibilityRole="radio" accessibilityState={{ selected: on }}
              accessibilityLabel={`${option.title}, ${option.stops === 0 ? 'no stops' : `${option.stops} ${option.stops === 1 ? 'stop' : 'stops'}`}. Free: ${option.free}`}
              onPress={() => pick(option)}
              style={({ pressed }) => ({
                minHeight: 52, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: on ? stroke : 1, borderColor: on ? p.ink : p.line2,
                backgroundColor: on ? p.hl : pressed ? p.card2 : p.card, flexDirection: 'row', alignItems: 'center', gap: 10,
              })}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>{option.title}</Text>
                <Meta>{`${option.stops === 0 ? 'No stops' : `${option.stops} ${option.stops === 1 ? 'stop' : 'stops'}`} · Free ${option.free}`}</Meta>
              </View>
              {on && <Icon name="check" size={18} strokeWidth={2.6} />}
            </Pressable>
          })}
        </ScrollView>
        {!!chosen && <View style={{ gap: 8, paddingTop: 6 }}>
          <Mono size={11} color={p.muted} letterSpacing={0.6}>{`TIME ON ${chosen.title.toUpperCase()}`}</Mono>
          <TimeStepper compact label="Starts" value={times.start} onChange={(start) => setTimes({ start, end: shiftTime(start, length) })} />
          <TimeStepper compact label="Ends" value={times.end} min={shiftTime(times.start, 15)} onChange={(end) => setTimes((now) => ({ ...now, end }))} />
          <Copy size={13} muted>The next free slot is filled in. If it overlaps something, the preview names the stops and you can try again.</Copy>
        </View>}
        <Confirm disabled={!chosen} label={chosen ? `Move to ${chosen.title.split(' · ')[0]}, ${hhmm(times.start)}–${hhmm(times.end)}` : 'Move'}
          onPress={() => chosen && onMove(chosen.date, times.start, times.end)} />
      </>}
  </Sheet>
}

function Confirm({ label, disabled, onPress }: { label: string; disabled: boolean; onPress(): void }) {
  const close = useSheetClose()
  return <Button kind="primary" height={48} label={label} disabled={disabled} style={{ marginTop: 12 }} accessibilityLabel={label}
    onPress={() => { onPress(); close() }} />
}
