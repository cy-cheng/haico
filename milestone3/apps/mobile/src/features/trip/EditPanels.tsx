import { Text, View } from 'react-native'
import type { Day, StopIssue, TripView } from '@waymark/contracts'
import { Button, Copy, Icon, Meta, Mono, Notice, TextLink, font, groupColors, p, stroke } from '../../ui/primitives'
import { contentInset } from './ItineraryList'
import { dayTitle, groupNames, hhmm, memberNames, stopName, type DayDraft, type RowIssues } from './model'

/** Edit mode, top of the list: why the last send was refused, every problem in one place (each marked stop shows its own too). */
export function IssueSummary({ issues, mapped, dates, date, onDismiss }: { issues: readonly StopIssue[]; mapped: RowIssues; dates: readonly string[]; date: string; onDismiss?(): void }) {
  if (issues.length === 0) return null
  const where = (issue: StopIssue) => issue.date && issue.date !== date ? `${dayTitle(dates, issue.date)}: ` : ''
  const shown = issues.slice(0, 6)
  const marked = mapped.rows.size
  return <Notice tone="warn" style={{ marginBottom: 10 }} accessibilityLabel={`This change was refused. ${issues.length} ${issues.length === 1 ? 'problem' : 'problems'}.`}>
    <Text style={[font('body', 700), { fontSize: 14, color: p.warnInk }]}>{`Not sent: ${issues.length} ${issues.length === 1 ? 'problem' : 'problems'} to fix`}</Text>
    <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.warnInk }]}>
      {marked > 0 ? 'The stops marked below need a change. Your edits are kept: fix them and tap Done again.' : 'Your edits are kept. Change what is listed and tap Done again.'}
    </Text>
    {shown.map((issue, index) => <Text key={index} style={[font('body', 500), { fontSize: 12.5, lineHeight: 17, color: p.warnInk }]}>{`• ${where(issue)}${issue.message}`}</Text>)}
    {issues.length > shown.length && <Text style={[font('body', 500), { fontSize: 12.5, color: p.warnInk }]}>{`+${issues.length - shown.length} more`}</Text>}
    {!!onDismiss && <TextLink label="Dismiss" icon={null} onPress={onDismiss} accessibilityLabel="Dismiss the list of problems" style={{ alignSelf: 'flex-start', minHeight: 36 }} />}
  </Notice>
}

/** Edit mode: stops sent to other days in this draft, with Undo (the stop returns to the list). */
export function MovedTray({ view, dates, draft, onUndo }: { view: TripView; dates: readonly string[]; draft: DayDraft; onUndo(stopId: string): void }) {
  const moves = draft.moves ?? []
  if (moves.length === 0) return null
  return <View style={{ marginTop: 12, marginLeft: contentInset, gap: 6 }}>
    <Mono size={11} color={p.muted} letterSpacing={0.6} style={{ marginBottom: 2 }}>{`MOVING TO ANOTHER DAY · ${moves.length}`}</Mono>
    {moves.map((move) => {
      const name = stopName(view, move.stop)
      const to = `${dayTitle(dates, move.toDate)} ${hhmm(move.start)}–${hhmm(move.end)}`
      return <View key={move.stop.id} style={{ minHeight: 48, paddingLeft: 12, paddingRight: 4, borderRadius: 10, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.ink, backgroundColor: p.card2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="arrowRight" size={16} strokeWidth={2.4} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[font('body', 700), { fontSize: 14, color: p.ink }]}>{name}</Text>
          <Meta numberOfLines={1}>{to}</Meta>
        </View>
        <Button kind="quiet" size="sm" label="Undo" accessibilityLabel={`Keep ${name} on this day`} onPress={() => onUndo(move.stop.id)} />
      </View>
    })}
  </View>
}

/**
 * Edit mode: the group split. A day without one offers "Split the group"; a day with one offers "Merge groups"; a split made in this
 * draft can be edited or removed, and a merge made in it can be undone. `reason` says why splitting is not offered.
 */
export function SplitControls({ view, day, draft, reason, onSplit, onEditSplit, onRemoveSplit, onMerge, onUndoMerge }: {
  view: TripView; day: Day; draft: DayDraft; reason?: string
  onSplit(): void; onEditSplit(): void; onRemoveSplit(): void; onMerge(): void; onUndoMerge(): void
}) {
  const merging = !!draft.merge
  const live = !merging ? day.split : null
  const plan = draft.split
  const box = { marginTop: 12, marginLeft: contentInset, padding: 12, borderRadius: 10, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card, gap: 8 } as const
  if (live) {
    return <View style={box}>
      <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>This day is split into two groups</Text>
      <Meta>{live.branches.map((branch, lane) => `${memberNames(view.members, branch.memberIds)}`).join('  |  ')}</Meta>
      <Button icon="members" label="Merge groups" accessibilityLabel="Merge the two groups back into one" disabled={!!reason} onPress={onMerge} style={{ alignSelf: 'flex-start' }} />
      {!!reason && <Meta color={p.muted}>{reason}</Meta>}
    </View>
  }
  if (plan) {
    const after = draft.stops.find((stop) => stop.id === plan.afterStopId)
    return <View style={box}>
      <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>The group will split{after ? ` after ${stopName(view, after)}` : ''}</Text>
      {plan.groups.map((ids, lane) => <View key={lane} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: groupColors[lane] }} />
        <Meta style={{ flex: 1, minWidth: 0 }}>{`${groupNames[lane]}: ${memberNames(view.members, ids)} · ${plan.stops[lane].length} ${plan.stops[lane].length === 1 ? 'stop' : 'stops'}`}</Meta>
      </View>)}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button icon="edit" size="sm" label="Edit split" onPress={onEditSplit} />
        <Button kind="danger" size="sm" label="Remove split" accessibilityLabel="Remove the split you made" onPress={onRemoveSplit} />
      </View>
    </View>
  }
  return <View style={box}>
    {merging
      ? <>
        <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>The groups will merge when you tap Done</Text>
        <Copy muted size={13}>The stops only one group visits are removed from this day.</Copy>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button size="sm" label="Undo merge" onPress={onUndoMerge} />
          <Button size="sm" icon="members" label="Split again" disabled={!!reason} onPress={onSplit} />
        </View>
      </>
      : <>
        <Button icon="members" label="Split the group" accessibilityLabel="Split the group into two groups for part of this day" disabled={!!reason} onPress={onSplit} style={{ alignSelf: 'flex-start' }} />
        <Meta color={p.muted}>{reason ?? 'Two groups part after a stop, do their own things, and meet again.'}</Meta>
      </>}
    {merging && !!reason && <Meta color={p.muted}>{reason}</Meta>}
  </View>
}
