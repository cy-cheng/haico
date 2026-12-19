import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import Svg, { Defs, Pattern, Rect } from 'react-native-svg'
import type { Candidate, Day, Mode, TripView, Warning } from '@waymark/contracts'
import {
  Button, CategoryChip, Icon, IconButton, Meta, Mono, Notice, categoryOf, font, modeColors, modeIcon, p, stroke,
} from '../../ui/primitives'
import { GroupHeading, SuggestedRow, type SuggestActions } from '../suggest/SuggestUi'
import { splitShortlist } from '../suggest/suggestions'
import { buildItems, clock, hhmm, type Item, type RowIssues, type Segment } from './model'
import type { WebPressState } from '../../ui/nav'

/** Pointer cursor on desktop browsers (ignored by native). */
const webPointer = { cursor: 'pointer' } as const

// Timeline list (#3 list view, #5 split lanes, #6 inline proposal diff, edit mode) per Trip.dc.html.

const timeColumn = 46
const railColumn = 16
/** Left edge of the content column (time + gap + rail + gap), used by the Add stop button and the Drafts tray. */
export const contentInset = timeColumn + railColumn

export type EditHandlers = {
  onTime(target: { stopId: string | 'start'; which: 'start' | 'end' }): void
  onDelete(stopId: string): void
  onReplace(stopId: string): void
  /** Move a stop one place earlier (-1) or later (1) in the day. */
  onShift?(stopId: string, direction: -1 | 1): void
  /** Whether the stop can move that way (the edge of the day, the split stops and a split being made cannot). */
  canShift?(stopId: string, direction: -1 | 1): boolean
  /** Opens the day picker to send the stop to another day. */
  onSendToDay?(stopId: string): void
  /** Why the server refused the last send, matched to the rows. */
  issues?: RowIssues
}

/** What an opening-hours warning on a stop is called (the server's codes; any other code shows as "Check this"). */
export const warningLabel = (code: string) => code === 'PLACE_CLOSED' ? 'Closed' : code === 'OUTSIDE_HOURS' ? 'Outside opening hours' : code === 'HOURS_UNKNOWN' ? 'Hours not confirmed'
  : code === 'WISH_UNMET' ? 'Not what was asked' : code === 'TRAVEL_TIGHT' ? 'Tight travel' : code === 'LIST_CHANGED' ? 'Shortlist updated' : 'Check this'

/** The warnings of a proposal that belong to one stop, grouped by stop. */
export function warningsByStop(warnings: readonly Warning[] | undefined) {
  const out = new Map<string, Warning[]>()
  for (const warning of warnings ?? []) if (warning.stopId) out.set(warning.stopId, [...(out.get(warning.stopId) ?? []), warning])
  return out
}

/** A small badge and the server's message under a stop of a proposal: closed, outside its hours or hours not known. */
function WarningLine({ warnings }: { warnings?: readonly Warning[] }) {
  if (!warnings?.length) return null
  return <View style={{ gap: 3 }}>
    {warnings.map((warning, index) => <View key={index} accessible accessibilityLabel={`${warningLabel(warning.code)}. ${warning.message}`} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
      <View style={{ paddingTop: 1 }}><Icon name="warning" size={13} color={p.amber} strokeWidth={2.4} /></View>
      <Text style={[font('body', 500), { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: p.amber }]}><Text style={font('body', 700)}>{warningLabel(warning.code)}</Text>{warning.message ? ` · ${warning.message}` : ''}</Text>
    </View>)}
  </View>
}

/** The server's reasons under an edit row: warn-coloured, with the icon so colour is not the only cue. */
function IssueLines({ messages }: { messages: readonly string[] }) {
  if (!messages.length) return null
  return <View style={{ gap: 3 }}>
    {messages.map((message, index) => <View key={index} accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
      <View style={{ paddingTop: 1 }}><Icon name="warning" size={13} color={p.warn} strokeWidth={2.4} /></View>
      <Text style={[font('body', 500), { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 17, color: p.warnInk }]}>{message}</Text>
    </View>)}
  </View>
}

export function ItineraryList({ view, day, baseline, edit, selectedStopId, warnings, onPlace, onMove, onAskGap, onPickFromMap }: {
  view: TripView; day: Day
  /** A proposal's warnings (closed, outside hours, hours unknown): a badge on the stop they name. Day-wide ones show above the list. */ warnings?: readonly Warning[]
  /** Wide layout: the stop open on the map beside the list, drawn with an ink border. */ selectedStopId?: string | null
  /** The accepted day, to show a proposal's changes inline. */ baseline?: Day | null
  edit?: EditHandlers
  onPlace?(candidateId: string): void
  onMove?(segment: Segment): void
  onAskGap?(start: string, end: string): void
  onPickFromMap?(): void
}) {
  const items = buildItems(view, day, baseline)
  const byStop = warningsByStop(warnings)
  const wholeDay = (warnings ?? []).filter((warning) => !warning.stopId && warning.date === day.date)
  return <View>
    {wholeDay.map((warning, index) => <Notice key={index} tone="amber" style={{ marginBottom: 8 }}>
      <Text style={[font('body', 500), { fontSize: 12.5, lineHeight: 17, color: p.amber }]}><Text style={font('body', 700)}>{warningLabel(warning.code)}</Text>{warning.message ? ` · ${warning.message}` : ''}</Text>
    </Notice>)}
    {items.map((item) => <Row key={item.key} item={item} view={view} edit={edit} selectedStopId={selectedStopId} byStop={byStop} onPlace={onPlace} onMove={onMove} onAskGap={onAskGap} onPickFromMap={onPickFromMap} />)}
  </View>
}

function Row({ item, view, edit, selectedStopId, byStop, onPlace, onMove, onAskGap, onPickFromMap }: {
  item: Item; view: TripView; edit?: EditHandlers; selectedStopId?: string | null; byStop: Map<string, Warning[]>; onPlace?(id: string): void; onMove?(segment: Segment): void
  onAskGap?(start: string, end: string): void; onPickFromMap?(): void
}) {
  if (item.kind === 'anchor') {
    const changed = !!item.oldTime
    const editable = !!edit && item.key === 'start'
    const stop = item.stop
    const label = <Text style={[font('body', 700), { fontSize: 15, color: p.ink, lineHeight: 21 }]}>{item.label}</Text>
    return <Line
      time={editable ? null : <View style={{ paddingTop: 3, alignItems: 'flex-end' }}>
        {changed && <Mono weight={400} color={p.muted} style={{ textDecorationLine: 'line-through' }}>{hhmm(item.oldTime!)}</Mono>}
        {!!item.time && <Mono color={changed ? p.amber : p.ink}>{hhmm(item.time)}</Mono>}
      </View>}
      dot={<View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 3, borderColor: p.ink, backgroundColor: p.bg, marginTop: 3 }} />}>
      <View style={{ paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {editable && !!item.time && <TimeButton value={item.time} label="Departure time" onPress={() => edit.onTime({ stopId: 'start', which: 'start' })} />}
        {stop && onPlace && !edit
          ? <Pressable accessibilityRole="button" accessibilityLabel={`${item.label}, ${item.time ? hhmm(item.time) : ''}, meet both groups`} onPress={() => onPlace(stop.candidateId)}
            style={({ pressed }) => ({ minHeight: 24, opacity: pressed ? 0.6 : 1 })} hitSlop={10}>{label}</Pressable>
          : label}
        {changed && <Text style={[font('body', 500), { fontSize: 12, color: p.amber }]}>new start time</Text>}
        {!!stop && <View style={{ width: '100%', gap: 3 }}>
          <WarningLine warnings={byStop.get(stop.id)} />
          <IssueLines messages={[...(edit?.issues?.rows.get(stop.id) ?? []), ...(edit?.issues?.related.get(stop.id) ?? [])]} />
        </View>}
      </View>
    </Line>
  }
  if (item.kind === 'move') {
    const from = stopNameOf(view, item.from.candidateId)
    const to = stopNameOf(view, item.to.candidateId)
    const mode = item.leg.route?.steps.find((step) => step.mode !== 'walk')?.mode ?? item.leg.mode
    const content = <>
      <Icon name={modeIcon(mode)} size={16} color={p.soft} />
      <Text style={[font('body', 400), { flex: 1, fontSize: 12.5, color: p.soft }]}>{item.label}</Text>
      {!!onMove && <Icon name="chevronRight" size={14} color={p.soft} />}
    </>
    const box = { minHeight: 36, marginVertical: 4, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: p.line2, backgroundColor: p.card2 }
    return <Line time={null} dot={null} line={<View style={{ width: 3, flex: 1, backgroundColor: p.ink, borderRadius: 2 }} />}>
      {onMove && !edit
        ? <Pressable accessibilityRole="button" accessibilityLabel={`${item.label} from ${from} to ${to}. Show transport`} hitSlop={{ top: 4, bottom: 4 }}
          onPress={() => onMove(segmentOf(view, item.from.id, item.to.id, item.from.candidateId, item.to.candidateId))}
          style={({ pressed }) => [box, { opacity: pressed ? 0.7 : 1 }]}>{content}</Pressable>
        : <View accessible accessibilityLabel={`${item.label} from ${from} to ${to}`} style={box}>{content}</View>}
    </Line>
  }
  if (item.kind === 'gap') {
    return <Line
      time={<TimePair top={hhmm(item.start)} bottom={hhmm(item.end)} />}
      dot={<View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderStyle: 'dashed', borderColor: p.draft, backgroundColor: p.bg, marginTop: 14 }} />}>
      <View accessible={!onAskGap && !onPickFromMap} accessibilityLabel={`Free from ${hhmm(item.start)} to ${hhmm(item.end)}`} style={{
        minHeight: 84, marginBottom: 10, padding: 12, borderRadius: 10, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.draft,
        overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
      }}>
        <Hatch />
        {!!onAskGap && <IconButton icon="spark" variant="accent" size={48} iconSize={22} accessibilityLabel={`Ask AI to suggest something from ${hhmm(item.start)} to ${hhmm(item.end)}`}
          onPress={() => onAskGap(item.start, item.end)} />}
        {!!onPickFromMap && <IconButton icon="pin" variant="outline" size={48} iconSize={22} accessibilityLabel="Pick from map" onPress={onPickFromMap} />}
        {!onAskGap && !onPickFromMap && <Text style={[font('body', 500), { fontSize: 13, color: p.muted }]}>Free time</Text>}
      </View>
    </Line>
  }
  if (item.kind === 'branch') {
    return <Line
      time={<Mono style={{ paddingTop: 12, textAlign: 'right' }}>{hhmm(item.time)}</Mono>}
      dot={<View style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: item.lanes[0]?.color ?? p.ink, borderWidth: 2, borderColor: p.bg, boxShadow: `0 0 0 1.5px ${p.ink}`, marginTop: 15, transform: [{ rotate: '45deg' }] }} />}>
      <View style={{ marginBottom: 10, paddingTop: 8, flexDirection: 'row', gap: 6 }}>
        {item.lanes.map((lane) => <View key={lane.key} style={{ flex: 1, minWidth: 0, borderWidth: stroke, borderColor: lane.color, borderRadius: 10, backgroundColor: p.card, padding: 8, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: lane.color }} />
            <Text numberOfLines={2} style={[font('body', 700), { flex: 1, fontSize: 12.5, color: p.ink }]}>{lane.who}</Text>
          </View>
          {lane.stops.length === 0 && <Text style={[font('body', 400), { fontSize: 12, color: p.muted }]}>Free time</Text>}
          {lane.stops.map(({ stop, label, tags }) => {
            const body = <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <Mono size={11}>{hhmm(stop.start)}</Mono>
                <CategoryChip tags={tags} size="sm" />
              </View>
              <Text style={[font('body', 700), { fontSize: 13.5, lineHeight: 18, color: p.ink }]}>{label}</Text>
              <WarningLine warnings={byStop.get(stop.id)} />
            </>
            const box = { gap: 3, paddingHorizontal: 7, paddingVertical: 6, borderRadius: 7, backgroundColor: p.bg }
            return onPlace && !edit
              ? <Pressable key={stop.id} accessibilityRole="button" accessibilityLabel={`${hhmm(stop.start)} ${label}, ${lane.who}`} onPress={() => onPlace(stop.candidateId)}
                style={({ pressed }) => [box, { minHeight: 44, opacity: pressed ? 0.7 : 1 }]}>{body}</Pressable>
              : <View key={stop.id} style={box}>{body}</View>
          })}
        </View>)}
      </View>
    </Line>
  }
  // Stop
  const { stop, candidate, status } = item
  const cat = categoryOf(candidate?.tags)
  const removed = status === 'removed'
  const struck = removed ? { textDecorationLine: 'line-through' as const } : null
  const minutes = clock(stop.end) - clock(stop.start)
  const area = [candidate?.place?.city, minutes > 0 ? `Stay ${minutes} min` : null].filter(Boolean).join(' · ')
  const dot = <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: removed ? p.warn : cat.pin, borderWidth: 2, borderColor: p.bg, boxShadow: `0 0 0 1.5px ${p.ink}`, marginTop: 14 }} />
  if (edit) {
    const problems = edit.issues?.rows.get(stop.id) ?? []
    const related = edit.issues?.related.get(stop.id) ?? []
    const flagged = problems.length > 0 || related.length > 0
    const canUp = !!edit.canShift?.(stop.id, -1)
    const canDown = !!edit.canShift?.(stop.id, 1)
    return <Line time={<TimePair top={hhmm(stop.start)} bottom={hhmm(stop.end)} />} dot={dot}>
      <View accessibilityLabel={flagged ? `${item.label} has a problem` : undefined} style={{
        marginBottom: 10, paddingHorizontal: 12, paddingVertical: 10, borderWidth: stroke, borderStyle: flagged ? 'solid' : 'dashed', borderColor: flagged ? p.warn : p.ink, borderRadius: 10,
        backgroundColor: flagged ? p.warnBg : p.card, gap: 8,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <CategoryChip category={cat} size="sm" />
          <Text numberOfLines={2} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 15, color: p.ink }]}>{item.label}</Text>
          {!item.fixed && <IconButton icon="trash" variant="danger" size={36} iconSize={17} accessibilityLabel={`Delete ${item.label}`} onPress={() => edit.onDelete(stop.id)} />}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TimeButton value={stop.start} label={`${item.label} start time`} onPress={() => edit.onTime({ stopId: stop.id, which: 'start' })} />
          <Text style={[font('body', 400), { fontSize: 13, color: p.ink }]}>–</Text>
          <TimeButton value={stop.end} label={`${item.label} end time`} onPress={() => edit.onTime({ stopId: stop.id, which: 'end' })} />
          <View style={{ flex: 1 }} />
          {!item.fixed && <Pressable accessibilityRole="button" accessibilityLabel={`Replace ${item.label}`} onPress={() => edit.onReplace(stop.id)}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
            <View style={{ width: 40, height: 34, borderRadius: 8, borderWidth: 1, borderColor: p.ink, backgroundColor: p.card, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="refresh" size={16} />
            </View>
          </Pressable>}
        </View>
        {!item.fixed && !!(edit.onShift || edit.onSendToDay) && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -4 }}>
          {!!edit.onShift && <>
            <IconButton icon="chevronUp" variant="outline" size={34} iconSize={17} strokeWidth={2.2} disabled={!canUp} accessibilityLabel={`Move ${item.label} earlier in the day`}
              onPress={() => edit.onShift?.(stop.id, -1)} />
            <IconButton icon="chevronDown" variant="outline" size={34} iconSize={17} strokeWidth={2.2} disabled={!canDown} accessibilityLabel={`Move ${item.label} later in the day`}
              onPress={() => edit.onShift?.(stop.id, 1)} />
          </>}
          <View style={{ flex: 1 }} />
          {!!edit.onSendToDay && <Button size="sm" icon="calendar" label="Move to…" accessibilityLabel={`Move ${item.label} to another day`} onPress={() => edit.onSendToDay?.(stop.id)} />}
        </View>}
        <IssueLines messages={[...problems, ...related]} />
      </View>
    </Line>
  }
  const changed = status === 'changed'
  const card = <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {removed && <Badge color={p.warn} icon="minus" label="Removed" />}
      {status === 'added' && <Badge color={p.accent} icon="plus" label="Added" />}
      <CategoryChip category={cat} />
    </View>
    <Text style={[font('body', 700), { fontSize: 16, lineHeight: 21, color: p.ink }, struck]}>{item.label}</Text>
    {!!area && <Text style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>{area}</Text>}
    {!removed && <WarningLine warnings={byStop.get(stop.id)} />}
  </>
  const heeds = !removed ? byStop.get(stop.id) : undefined
  const open = selectedStopId === stop.id
  const box = {
    flex: 1, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, backgroundColor: open ? p.hl : p.card, gap: 5,
    borderWidth: removed || status === 'added' || open ? stroke : 1, borderStyle: removed ? 'dashed' as const : 'solid' as const,
    borderColor: removed ? p.warn : status === 'added' ? p.accent : open ? p.ink : heeds?.length ? p.amber : p.line, opacity: removed ? 0.72 : 1,
  }
  const a11y = `${removed ? 'Removed: ' : status === 'added' ? 'Added: ' : ''}${item.label}, ${cat.label}, ${hhmm(stop.start)} to ${hhmm(stop.end)}${changed ? `, was ${hhmm(item.oldStart!)}` : ''}${heeds?.length ? `. Warning: ${heeds.map((warning) => `${warningLabel(warning.code)}. ${warning.message}`).join(' ')}` : ''}`
  return <Line
    time={<View style={{ paddingTop: 12, alignItems: 'flex-end' }}>
      {changed && <Mono weight={400} color={p.muted} style={{ textDecorationLine: 'line-through' }}>{hhmm(item.oldStart!)}</Mono>}
      <Mono color={changed ? p.amber : p.ink} style={struck}>{hhmm(stop.start)}</Mono>
      <Mono weight={400} color={p.muted} style={struck}>{hhmm(stop.end)}</Mono>
    </View>}
    dot={dot}>
    {onPlace && !removed
      ? <Pressable accessibilityRole="button" accessibilityLabel={a11y} onPress={() => onPlace(stop.candidateId)} style={(state: WebPressState) => [box, state.pressed ? { backgroundColor: p.hl } : state.hovered && !open ? { backgroundColor: p.card2 } : null, webPointer]}>{card}</Pressable>
      : <View accessible accessibilityLabel={a11y} style={box}>{card}</View>}
  </Line>
}

/** One timeline row: right-aligned time column, rail column (dot + line), content. */
function Line({ time, dot, line, children }: { time: ReactNode; dot: ReactNode; line?: ReactNode; children: ReactNode }) {
  return <View style={{ flexDirection: 'row', gap: 10, alignItems: 'stretch' }}>
    <View style={{ width: timeColumn }}>{time}</View>
    <View style={{ width: railColumn, alignItems: 'center' }}>
      {line ?? <>{dot}<View style={{ flex: 1, width: 2, backgroundColor: p.rail }} /></>}
    </View>
    <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
  </View>
}

function TimePair({ top, bottom }: { top: string; bottom: string }) {
  return <View style={{ paddingTop: 12, alignItems: 'flex-end' }}>
    <Mono>{top}</Mono>
    <Mono weight={400} color={p.muted}>{bottom}</Mono>
  </View>
}

function TimeButton({ value, label, onPress }: { value: string; label: string; onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${hhmm(value)}`} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
    <View style={{ height: 34, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: p.ink, backgroundColor: p.bg, justifyContent: 'center' }}>
      <Mono size={13}>{hhmm(value)}</Mono>
    </View>
  </Pressable>
}

function Badge({ color, icon, label }: { color: string; icon: 'minus' | 'plus'; label: string }) {
  return <View accessibilityLabel={label} style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={icon} size={12} color={p.onaccent} strokeWidth={3.4} />
  </View>
}

/** Diagonal card2 / bg stripes for free-time cards. */
function Hatch() {
  return <Svg width="100%" height="100%" style={{ position: 'absolute', left: 0, top: 0 }} accessible={false} pointerEvents="none">
    <Defs>
      <Pattern id="trip-gap-hatch" width={12} height={12} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <Rect width={6} height={12} fill={p.card2} />
      </Pattern>
    </Defs>
    <Rect width="100%" height="100%" fill={p.bg} />
    <Rect width="100%" height="100%" fill="url(#trip-gap-hatch)" />
  </Svg>
}

/** Add stop (edit mode): dashed full-width button under the timeline. */
export function AddStopButton({ onPress }: { onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel="Add stop" onPress={onPress}
    style={({ pressed }) => ({
      marginTop: 4, marginLeft: contentInset, height: 44, borderRadius: 10, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.ink,
      alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1,
    })}>
    <Icon name="plus" size={18} strokeWidth={2.2} />
  </Pressable>
}

/**
 * Drafts tray: shortlist places not in the accepted itinerary, as dashed draft cards. With suggestions on the shortlist it has two groups,
 * "Saved by the group" and "Suggested by AI" (a suggestion joins the first once a member votes Must go or Want on it).
 */
export function DraftsTray({ drafts, onPlace, suggest, onSuggest, busy }: {
  drafts: readonly Candidate[]; onPlace?(id: string): void
  /** Keep and Not interested for the AI group. Without it suggested places are listed like the others. */
  suggest?: Pick<SuggestActions, 'onKeep' | 'onSkip'>
  /** Opens the Suggest places input. Absent when the server cannot search. */
  onSuggest?(): void
  busy?: boolean
}) {
  const { saved, ai } = suggest ? splitShortlist(drafts) : { saved: [...drafts], ai: [] as Candidate[] }
  if (!saved.length && !ai.length && !onSuggest) return null
  const grouped = ai.length > 0 || !!onSuggest
  return <View style={{ marginTop: 12, marginLeft: contentInset, gap: 6 }}>
    {grouped ? <GroupHeading kind="saved" count={saved.length} /> : <Mono size={11} color={p.muted} letterSpacing={0.6} style={{ marginBottom: 2 }}>{`DRAFTS · ${drafts.length}`}</Mono>}
    {saved.map((entry) => {
      const area = entry.place?.city ?? (entry.state === 'unresolved' ? 'Needs details' : '')
      return <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={`Draft: ${entry.label}${area ? `, ${area}` : ''}`} disabled={!onPlace}
        onPress={() => onPlace?.(entry.id)} style={({ pressed }) => ({
          minHeight: 44, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.draft,
          backgroundColor: pressed ? p.hl : p.card2, flexDirection: 'row', alignItems: 'center', gap: 8,
        })}>
        <CategoryChip tags={entry.tags} style={{ alignSelf: 'center' }} />
        <Text numberOfLines={1} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14.5, color: p.ink }]}>{entry.label}</Text>
        {!!area && <Text style={[font('body', 400), { fontSize: 12, color: p.muted }]}>{area}</Text>}
      </Pressable>
    })}
    {grouped && <View style={{ marginTop: 6, gap: 6 }}>
      <GroupHeading kind="ai" count={ai.length} action={onSuggest ? { label: 'Suggest places', onPress: onSuggest, disabled: busy } : undefined} />
      {suggest && ai.map((entry) => <SuggestedRow key={entry.id} entry={entry} actions={suggest} busy={busy} onOpen={onPlace ? () => onPlace(entry.id) : undefined} />)}
      {!ai.length && <Meta>Waymark can search the web for places that fit your trip and add them here.</Meta>}
    </View>}
  </View>
}

/** Transport mode chips with minutes (transit card, Transport rows). */
export function LegChips({ legs }: { legs: readonly { mode: Mode | 'transit'; minutes: number | null }[] }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
    {legs.map((leg, index) => <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {index > 0 && <Icon name="chevronRight" size={12} color={p.muted} strokeWidth={2.4} />}
      <View style={{ height: 24, paddingLeft: 5, paddingRight: leg.minutes == null ? 5 : 7, borderRadius: 12, backgroundColor: modeColors[leg.mode], flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        <Icon name={modeIcon(leg.mode)} size={13} color={p.onaccent} strokeWidth={2.2} />
        {leg.minutes != null && <Mono size={11.5} color={p.onaccent}>{leg.minutes}</Mono>}
      </View>
    </View>)}
  </View>
}

const stopNameOf = (view: TripView, candidateId: string) => view.memory.candidates.find((entry) => entry.id === candidateId)?.label ?? candidateId

export function segmentOf(view: TripView, from: string, to: string, fromCandidate: string, toCandidate: string): Segment {
  const a = view.memory.candidates.find((entry) => entry.id === fromCandidate)
  const b = view.memory.candidates.find((entry) => entry.id === toCandidate)
  const fromLabel = a?.label ?? fromCandidate
  const toLabel = b?.label ?? toCandidate
  return { from, to, title: `${fromLabel} → ${toLabel}`, fromLabel, toLabel, fromTags: a?.tags, toTags: b?.tags, fromAt: a?.place?.coordinates ?? undefined, toAt: b?.place?.coordinates ?? undefined }
}

