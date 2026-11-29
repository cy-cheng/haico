import { Text, View } from 'react-native'
import type { Day, ManualChange } from '@waymark/contracts'
import { Button, Copy, Heading, Meta, Notice, font, p } from '../../ui/primitives'
import { hhmm, runningLate } from './model'
import { Sheet, SheetCloseButton, useSheetClose } from './Sheet'

export const lateSteps = [15, 30, 60] as const

/** "Running late": pick how late and every stop from now on moves by that much; the change opens as a proposal to apply. */
export function LateSheet({ day, now, nowText, onShift, onClose }: {
  day: Day; now: number; nowText: string; onShift(changes: ManualChange[], minutes: number): void; onClose(): void
}) {
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Running late?</Heading>
      <SheetCloseButton />
    </View>
    <Copy muted>{`Every stop that starts after ${nowText} moves later by the same time, so the order and the gaps stay. Stops that have begun stay as they are. You review the change before it applies.`}</Copy>
    <View style={{ gap: 8, paddingTop: 12 }}>
      {lateSteps.map((minutes) => <Step key={minutes} day={day} now={now} minutes={minutes} onShift={onShift} />)}
    </View>
  </Sheet>
}

function Step({ day, now, minutes, onShift }: { day: Day; now: number; minutes: number; onShift(changes: ManualChange[], minutes: number): void }) {
  const close = useSheetClose()
  const late = runningLate(day, now, minutes)
  const first = late.stops[0]
  const label = minutes === 60 ? '1 hour' : `${minutes} min`
  return <View style={{ gap: 4 }}>
    <Button kind="secondary" height={48} label={`Shift by ${label}`} disabled={late.blocked !== null || late.changes.length === 0}
      accessibilityLabel={`Shift the remaining ${late.stops.length} ${late.stops.length === 1 ? 'stop' : 'stops'} later by ${label}`}
      onPress={() => { onShift(late.changes, minutes); close() }} />
    {late.blocked
      ? <Notice tone="warn"><Text style={[font('body', 500), { fontSize: 12.5, color: p.warnInk }]}>{late.blocked}</Text></Notice>
      : first && <Meta style={{ textAlign: 'center' }}>{`${late.stops.length} ${late.stops.length === 1 ? 'stop' : 'stops'} · next one ${hhmm(first.from)} → ${hhmm(first.to)}`}</Meta>}
  </View>
}
