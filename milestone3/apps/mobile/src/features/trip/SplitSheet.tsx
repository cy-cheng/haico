import type { ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { TripView, Day } from '@waymark/contracts'
import { Button, Copy, Heading, Icon, IconButton, Meta, Mono, Notice, font, groupColors, p, stroke } from '../../ui/primitives'
import {
  changeSplitAfter, changeSplitMeeting, groupNames, hhmm, keptStops, memberNames, splitAfter, splitIssues, stopName, type DayDraft, type SplitDraft,
} from './model'
import { Sheet, SheetCloseButton, useSheetClose } from './Sheet'

export type SplitTime = { kind: 'stop'; lane: 0 | 1; key: string; which: 'start' | 'end' } | { kind: 'meet'; which: 'start' | 'end' }

/**
 * "Split the group" (edit mode, a day without a split): the stop the groups part after, who goes with which of the two groups, each
 * group's own stops with times, and where they meet again (the next stop, or a new place and time). The checks are the server's, so
 * "Use this split" is only offered when it would be accepted. Times and places open their own sheets over this one.
 */
export function SplitSheet({ view, day, draft, plan, onChange, onAddStop, onPickMeet, onTime, onDone, onClose }: {
  view: TripView; day: Day; draft: DayDraft; plan: SplitDraft
  onChange(next: SplitDraft): void
  onAddStop(lane: 0 | 1): void
  onPickMeet(): void
  onTime(target: SplitTime): void
  onDone(plan: SplitDraft): void
  onClose(): void
}) {
  const label = (candidateId: string) => view.memory.candidates.find((entry) => entry.id === candidateId)?.label ?? candidateId
  const issues = splitIssues(day, draft, plan, view.members, label)
  const choices = keptStops(day, draft).sort((a, b) => a.start.localeCompare(b.start))
  const { existing } = splitAfter(day, draft, plan.afterStopId)
  const after = draft.stops.find((stop) => stop.id === plan.afterStopId)
  const newMeeting = 'candidateId' in plan.meeting ? plan.meeting : null
  const assign = (memberId: string, lane: 0 | 1) => onChange({
    ...plan, groups: lane === 0 ? [[...plan.groups[0].filter((id) => id !== memberId), memberId], plan.groups[1].filter((id) => id !== memberId)]
      : [plan.groups[0].filter((id) => id !== memberId), [...plan.groups[1].filter((id) => id !== memberId), memberId]],
  })
  const removeStop = (lane: 0 | 1, key: string) => onChange({ ...plan, stops: lane === 0 ? [plan.stops[0].filter((stop) => stop.key !== key), plan.stops[1]] : [plan.stops[0], plan.stops[1].filter((stop) => stop.key !== key)] })
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Split the group</Heading>
      <SheetCloseButton />
    </View>
    <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 14, paddingTop: 4, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
      <Copy muted size={13.5}>Everyone starts together, parts after one stop, and meets again. Exactly two groups, and every member goes with one.</Copy>

      <Section title="1 · Split after">
        {choices.length === 0 && <Copy muted size={13.5}>This day has no stop yet to split after. Add one first (new stops from this edit count once they are applied).</Copy>}
        {choices.map((stop) => <Choice key={stop.id} on={stop.id === plan.afterStopId} label={`${hhmm(stop.start)} ${stopName(view, stop)}`}
          accessibilityLabel={`Split after ${stopName(view, stop)}, ${hhmm(stop.start)} to ${hhmm(stop.end)}`} onPress={() => onChange(changeSplitAfter(day, draft, plan, stop.id))} />)}
      </Section>

      <Section title="2 · Who goes where">
        {view.members.map((member) => {
          const lane = plan.groups[0].includes(member.id) ? 0 : plan.groups[1].includes(member.id) ? 1 : null
          return <View key={member.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14.5, color: p.ink }]}>{member.name}</Text>
            {([0, 1] as const).map((index) => <Button key={index} size="sm" label={groupNames[index]} selected={lane === index}
              accessibilityLabel={`${member.name} goes with ${groupNames[index]}`} onPress={() => assign(member.id, index)} />)}
          </View>
        })}
      </Section>

      {([0, 1] as const).map((lane) => <Section key={lane} title={`${lane + 3} · ${groupNames[lane]}`} color={groupColors[lane]}
        note={memberNames(view.members, plan.groups[lane]) || 'Nobody yet'}>
        {plan.stops[lane].length === 0 && <Meta>No stops yet. A group can also just have free time.</Meta>}
        {plan.stops[lane].map((stop) => <View key={stop.key} style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14.5, color: p.ink }]}>{label(stop.candidateId)}</Text>
            <IconButton icon="trash" variant="danger" size={32} iconSize={15} accessibilityLabel={`Remove ${label(stop.candidateId)} from ${groupNames[lane]}`} onPress={() => removeStop(lane, stop.key)} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TimeChip value={stop.start} label={`${label(stop.candidateId)} start time`} onPress={() => onTime({ kind: 'stop', lane, key: stop.key, which: 'start' })} />
            <Text style={[font('body', 400), { fontSize: 13, color: p.ink }]}>–</Text>
            <TimeChip value={stop.end} label={`${label(stop.candidateId)} end time`} onPress={() => onTime({ kind: 'stop', lane, key: stop.key, which: 'end' })} />
          </View>
        </View>)}
        <Button size="sm" icon="plus" label="Add a stop" accessibilityLabel={`Add a stop for ${groupNames[lane]}`} onPress={() => onAddStop(lane)} style={{ alignSelf: 'flex-start' }} />
      </Section>)}

      <Section title="5 · Meet again">
        {!!existing && <Choice on={!newMeeting} label={`${hhmm(existing.start)} ${stopName(view, existing)} (next stop)`}
          accessibilityLabel={`Meet at ${stopName(view, existing)}, the next stop`} onPress={() => onChange(changeSplitMeeting(day, draft, plan, 'existing'))} />}
        <Choice on={!!newMeeting} label="A new place" accessibilityLabel="Meet at a new place" onPress={() => !newMeeting && onChange(changeSplitMeeting(day, draft, plan, 'new'))} />
        {!!newMeeting && <View style={{ gap: 6, paddingLeft: 4 }}>
          <Button size="sm" icon="pin" label={newMeeting.candidateId ? label(newMeeting.candidateId) : 'Choose the place'} accessibilityLabel="Choose where the groups meet" onPress={onPickMeet} style={{ alignSelf: 'flex-start' }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TimeChip value={newMeeting.start} label="Meetup start time" onPress={() => onTime({ kind: 'meet', which: 'start' })} />
            <Text style={[font('body', 400), { fontSize: 13, color: p.ink }]}>–</Text>
            <TimeChip value={newMeeting.end} label="Meetup end time" onPress={() => onTime({ kind: 'meet', which: 'end' })} />
          </View>
        </View>}
        {!!after && !existing && !newMeeting && <Copy muted size={13}>The stop after {stopName(view, after)} is not saved yet, so the groups meet at a new place.</Copy>}
      </Section>

      {issues.length > 0 && <Notice tone="warn" accessibilityLabel={`${issues.length} ${issues.length === 1 ? 'problem' : 'problems'} with this split`}>
        <Text style={[font('body', 700), { fontSize: 13, color: p.warnInk }]}>{issues.length === 1 ? 'One thing to fix' : `${issues.length} things to fix`}</Text>
        {issues.map((issue, index) => <Text key={index} style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.warnInk }]}>{`• ${issue.message}`}</Text>)}
      </Notice>}
    </ScrollView>
    <Use disabled={issues.length > 0} onPress={() => onDone(plan)} />
  </Sheet>
}

function Use({ disabled, onPress }: { disabled: boolean; onPress(): void }) {
  const close = useSheetClose()
  return <Button kind="primary" height={48} label="Use this split" disabled={disabled} accessibilityHint={disabled ? 'Fix the problems listed first' : 'Adds the split to your edits. You review it before it applies.'}
    onPress={() => { onPress(); close() }} style={{ marginTop: 6 }} />
}

function Section({ title, note, color, children }: { title: string; note?: string; color?: string; children: ReactNode }) {
  return <View style={{ gap: 6 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {!!color && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />}
      <Mono size={11} color={p.muted} letterSpacing={0.6}>{title.toUpperCase()}</Mono>
      {!!note && <Text numberOfLines={1} style={[font('body', 500), { flex: 1, minWidth: 0, fontSize: 12.5, color: p.soft }]}>{note}</Text>}
    </View>
    {children}
  </View>
}

function Choice({ on, label, accessibilityLabel, onPress }: { on: boolean; label: string; accessibilityLabel: string; onPress(): void }) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={accessibilityLabel} onPress={onPress}
    style={({ pressed }) => ({
      minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: on ? stroke : 1, borderColor: on ? p.ink : p.line2,
      backgroundColor: on ? p.hl : pressed ? p.card2 : p.card, flexDirection: 'row', alignItems: 'center', gap: 8,
    })}>
    <Text style={[font('body', on ? 700 : 500), { flex: 1, minWidth: 0, fontSize: 14, color: p.ink }]}>{label}</Text>
    {on && <Icon name="check" size={16} strokeWidth={2.6} />}
  </Pressable>
}

function TimeChip({ value, label, onPress }: { value: string; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${hhmm(value)}`} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
    <View style={{ height: 34, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: p.ink, backgroundColor: p.bg, justifyContent: 'center' }}>
      <Mono size={13}>{hhmm(value)}</Mono>
    </View>
  </Pressable>
}
