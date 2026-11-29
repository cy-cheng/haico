import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { Day, Leg, ManualChange, Proposal, TripView } from '@waymark/contracts'
import { MapCanvas, type MapPin, type MapSegment } from '../../ui/MapCanvas'
import { PlaceCard, placeCardProps } from '../../ui/PlaceCard'
import { AskBar } from '../../ui/nav'
import { FadeIn, SlideIn } from '../../ui/motion'
import {
  Avatar, Button, ButtonPair, Copy, ErrorText, Heading, Icon, IconButton, Meta, Mono, Page, Panel, TextLink, Title,
  categoryOf, common, dateRange, font, groupColors, memberColor, p, shadow, stroke, useRefresh,
} from '../../ui/primitives'
import { useConfirm } from '../../ui/confirm'
import { utcOffsetMinutes } from '../../ui/timezones'
import { applyPrompt, discardPrompt, keepOriginalPrompt } from './decisions'
import { AddStopButton, DraftsTray, ItineraryList, LegChips, segmentOf, type EditHandlers } from './ItineraryList'
import {
  allStops, applyDraft, buildItems, buildRail, candidateOf, clock, dayCities, dayEnd, dayTitle, draftChanges, draftOf,
  durationText, emptyDay, fareText, hhmm, legChips, legMinutes, legMode, nextSlot, shiftTime, stopName, type DayDraft,
} from './model'
import { useWide, wide } from '../../ui/layout'
import { TimelineRail } from './Rail'
import { PlacePicker, TimeSheet } from './Sheet'

export { TransportScreen } from './TransportScreen'
export type { Segment } from './model'
import type { Segment } from './model'

const sameDay = (a: Day | undefined, b: Day | undefined) => JSON.stringify(a) === JSON.stringify(b)
const changesDay = (proposal: Proposal, date: string, accepted: Day | undefined) => {
  const next = proposal.preview.days.find((entry) => entry.date === date)
  return !!next && !sameDay(next, accepted)
}

type TimeTarget = { stopId: string | 'start'; which: 'start' | 'end' }

/**
 * Trip tab (#3 rail layout, #5 split day, #6 change proposal): day switcher, a map with the timeline rail, and a
 * list view with the proposal / confirmation bar, inline proposal diff, edit mode and the Drafts tray.
 */
export function TripScreen({ view, date, onDate, mode, onMode, actor, busy, onPlace, onTransport, onAsk, onProposal, onConfirm, onDecide, onManual, onMap, onRefresh }: {
  view: TripView; date: string; onDate(date: string): void
  /** Map or list view; owned by the parent so it survives opening a proposal or place screen and coming back. */
  mode: 'map' | 'list'; onMode(mode: 'map' | 'list'): void
  actor: string; busy: boolean
  onPlace(id: string): void
  onTransport?(segment: Segment): void
  /** Ask AI with the day, the typed text and, from a free-time row, that window (ISO times). */
  onAsk?(date: string, text: string, window?: { start: string; end: string }): void
  onProposal(id: string): void
  onConfirm(): void
  onDecide(proposalId: string, action: 'apply' | 'reject'): void
  /** Sends edit-mode changes as a manual plan (opens its preview). Resolves true when it succeeded. */ onManual?(changes: ManualChange[]): Promise<boolean>
  /** "Pick from map" on a free-time row. */ onMap?(): void
  /** Pull to refresh: re-reads the trip. */ onRefresh?(): Promise<unknown>
}) {
  const dates = dateRange(view.trip.firstDate, view.trip.lastDate)
  const index = dates.indexOf(date)
  const accepted = view.accepted
  const listed = accepted?.itinerary.days.find((entry) => entry.date === date)
  // A trip day the accepted itinerary does not list yet is still a day: it can be edited and given stops.
  const blank = useMemo(() => accepted && !listed && index >= 0
    ? emptyDay(date, utcOffsetMinutes(view.trip.timezone, Date.parse(`${date}T12:00:00Z`)) ?? 0) : undefined, [accepted, listed, index, date, view.trip.timezone])
  const day = listed ?? blank
  const setMode = onMode
  const confirm = useConfirm()
  const refresh = useRefresh(onRefresh)
  const isWide = useWide()
  const [selected, setSelected] = useState<string | null>(null)
  const [segmentId, setSegmentId] = useState<string | null>(null)
  const [draft, setDraft] = useState<DayDraft | null>(null)
  const [timeTarget, setTimeTarget] = useState<TimeTarget | null>(null)
  const [picker, setPicker] = useState<{ replace?: string } | null>(null)
  useEffect(() => {
    setSelected(null); setSegmentId(null); setDraft(null); setTimeTarget(null); setPicker(null)
  }, [date, accepted?.version])

  const proposalForDay = view.pending.find((proposal) => changesDay(proposal, date, day))
  const previewDay = proposalForDay?.preview.days.find((entry) => entry.date === date)
  const items = useMemo(() => day ? buildItems(view, day) : [], [view, day])
  const rail = useMemo(() => buildRail(items, { ink: p.ink, draft: p.draft }), [items])
  // The rail ends with the last stop, or with a trailing free window after it.
  const railEnd = items.reduce((end, item) => item.kind === 'gap' && clock(item.end) > clock(end) ? item.end : end, day ? dayEnd(day) : '')
  const laneColor = new Map(day?.split?.branches.flatMap((branch, lane) => branch.stops.map((stop) => [stop.id, groupColors[lane % groupColors.length]] as const)) ?? [])
  const pins: MapPin[] = day ? allStops(day).flatMap((stop) => {
    const candidate = candidateOf(view, stop.candidateId)
    const at = candidate?.place?.coordinates
    return candidate && at ? [{
      id: stop.id, label: candidate.label, lat: at.lat, lng: at.lng, category: categoryOf(candidate.tags).key, city: candidate.place?.city ?? null,
      ring: laneColor.get(stop.id), anchor: stop.id === day.split?.meetingStopId,
    }] : []
  }) : []
  const legs: { leg: Leg; color?: string }[] = day ? [
    ...day.legs.map((leg) => ({ leg })),
    ...(day.split?.branches.flatMap((branch, lane) => branch.legs.map((leg) => ({ leg, color: groupColors[lane % groupColors.length] }))) ?? []),
  ] : []
  const segments: MapSegment[] = legs.map(({ leg, color }) => {
    const stops = day ? allStops(day) : []
    const from = stops.find((stop) => stop.id === leg.fromStopId)
    const to = stops.find((stop) => stop.id === leg.toStopId)
    return {
      id: `${leg.fromStopId}>${leg.toStopId}`, from: leg.fromStopId, to: leg.toStopId, color,
      label: `Transport from ${from ? stopName(view, from) : leg.fromStopId} to ${to ? stopName(view, to) : leg.toStopId}`,
    }
  })
  const selectedStop = day && selected ? allStops(day).find((stop) => stop.id === selected) : undefined
  const selectedCandidate = selectedStop ? candidateOf(view, selectedStop.candidateId) : undefined
  const selectedLeg = segmentId ? legs.find(({ leg }) => `${leg.fromStopId}>${leg.toStopId}` === segmentId)?.leg : undefined
  const scheduled = new Set(accepted?.itinerary.days.flatMap((entry) => allStops(entry).map((stop) => stop.candidateId)) ?? [])
  const drafts = view.memory.candidates.filter((entry) => entry.state !== 'excluded' && !scheduled.has(entry.id))
  const legend = day?.split?.branches.map((branch, lane) => ({
    who: branch.memberIds.map((id) => view.members.find((member) => member.id === id)?.name ?? id).join(' · '), color: groupColors[lane % groupColors.length],
  })) ?? []

  const editing = !!draft
  const shownDay = day && draft ? applyDraft(day, draft) : previewDay && day ? previewDay : day
  const dirty = !!day && !!draft && draftChanges(day, draft).length > 0
  const sheetOpen = !!timeTarget || !!picker

  function toggleEdit() {
    if (!day) return
    if (!draft) { setDraft(draftOf(day)); return }
    const changes = draftChanges(day, draft)
    if (!changes.length || !onManual) { setDraft(null); return }
    // Keep the edits until the manual plan has gone through, so a failed request loses nothing.
    void onManual(changes).then((done) => { if (done) setDraft(null) })
  }
  const handlers: EditHandlers = {
    onTime: setTimeTarget,
    onDelete: (stopId) => setDraft((current) => current && { ...current, stops: current.stops.filter((stop) => stop.id !== stopId) }),
    onReplace: (stopId) => setPicker({ replace: stopId }),
  }
  function setTime(target: TimeTarget, value: string) {
    setDraft((current) => {
      if (!current) return current
      if (target.stopId === 'start') return { ...current, departAt: value }
      return {
        ...current, stops: current.stops.map((stop) => {
          if (stop.id !== target.stopId) return stop
          // Moving the start keeps the length of the visit; the end never goes before start + 15 min.
          if (target.which === 'start') return { ...stop, start: value, end: shiftTime(value, Math.max(15, clock(stop.end) - clock(stop.start))) }
          return { ...stop, end: value }
        }),
      }
    })
  }
  const timeStop = draft && timeTarget && timeTarget.stopId !== 'start' ? draft.stops.find((stop) => stop.id === timeTarget.stopId) : undefined
  const pickable = view.memory.candidates.filter((entry) => entry.state === 'resolved' && !(shownDay ? allStops(shownDay) : []).some((stop) => stop.candidateId === entry.id))

  /** Apply asks when it would clear confirmations; Keep original always asks (it cannot be undone). */
  async function decide(proposal: Proposal, action: 'apply' | 'reject') {
    const prompt = action === 'apply' ? applyPrompt(view, proposal) : keepOriginalPrompt(view, proposal)
    if (prompt && !await confirm({ ...prompt, destructive: true })) return
    onDecide(proposal.id, action)
  }
  const pendingBars = view.pending.map((proposal) => <PendingBar key={proposal.id} proposal={proposal} busy={busy}
    onApply={() => void decide(proposal, 'apply')} onKeep={() => void decide(proposal, 'reject')} onReview={() => onProposal(proposal.id)} />)

  const startAddStop = () => {
    if (!day || !onManual) return
    setMode('list')
    setDraft(draftOf(day))
    setPicker({})
  }
  async function discard() {
    if (!day || !draft) return
    if (await confirm({ ...discardPrompt(draftChanges(day, draft).length), destructive: true })) setDraft(null)
  }

  const split = isWide && !!accepted
  const cardOpen = (mode === 'map' || split) && (!!selectedCandidate || !!selectedLeg)
  // Docked list: tapping a stop selects it on the map (and opens its card) instead of leaving the screen.
  const pickStop = split ? (candidateId: string) => {
    const stop = day ? allStops(day).find((entry) => entry.candidateId === candidateId) : undefined
    if (!stop) { onPlace(candidateId); return }
    setSegmentId(null)
    setSelected(stop.id)
  } : onPlace
  const openTransport = onTransport && day && selectedLeg ? () => {
    const from = allStops(day).find((stop) => stop.id === selectedLeg.fromStopId)
    const to = allStops(day).find((stop) => stop.id === selectedLeg.toStopId)
    onTransport(segmentOf(view, selectedLeg.fromStopId, selectedLeg.toStopId, from?.candidateId ?? '', to?.candidateId ?? ''))
  } : undefined

  const dayHeader = <View style={{ paddingTop: 10, paddingHorizontal: 8, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
    <IconButton icon="chevronLeft" variant="ghost" size={44} iconSize={24} strokeWidth={2.2} accessibilityLabel="Previous day"
      disabled={index <= 0 || editing} onPress={() => onDate(dates[index - 1])} />
    <View style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
      <Title size={22} numberOfLines={1} style={{ textAlign: 'center' }}>{dayTitle(dates, date)}</Title>
      {!!dayCities(view, day) && <Text numberOfLines={1} style={[font('body', 400), { fontSize: 13, color: p.muted, marginTop: 1 }]}>{dayCities(view, day)}</Text>}
    </View>
    <IconButton icon="chevronRight" variant="ghost" size={44} iconSize={24} strokeWidth={2.2} accessibilityLabel="Next day"
      disabled={index < 0 || index >= dates.length - 1 || editing} onPress={() => onDate(dates[index + 1])} />
  </View>

  /** The itinerary: Edit / Discard bar, pending change and confirmation bars, the list and the Drafts tray. `docked` swaps the map button for a label. */
  const listBody = (docked: boolean) => <View style={{ flex: 1 }}>
    <View style={{ height: 48, paddingLeft: docked ? 16 : 8, paddingRight: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {docked
        ? <Mono size={11} color={p.muted} letterSpacing={0.6}>{`ITINERARY${day ? ` · ${allStops(day).length} ${allStops(day).length === 1 ? 'STOP' : 'STOPS'}` : ''}`}</Mono>
        : <IconButton icon="map" variant="ghost" size={44} iconSize={22} accessibilityLabel="Back to map" disabled={editing}
          onPress={() => { setMode('map'); setSelected(null); setSegmentId(null) }} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {dirty && <Button kind="quiet" size="sm" label="Discard" onPress={() => void discard()} accessibilityLabel="Discard edits" />}
        {!!day && !!onManual && <EditToggle editing={editing} disabled={busy} onPress={toggleEdit} />}
      </View>
    </View>
    {!editing && pendingBars}
    {!editing && <ConfirmBar view={view} actor={actor} busy={busy} onConfirm={onConfirm} />}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: docked ? 24 : 90 }} keyboardShouldPersistTaps="handled"
      refreshControl={refresh.control}>
      {!!refresh.error && <ErrorText message={refresh.error} />}
      {!!shownDay && !editing && !previewDay && allStops(shownDay).length === 0 && <Panel style={{ marginBottom: 10 }}>
        <Heading size={16}>Nothing planned for this day</Heading>
        <Copy muted size={14}>Add a saved place as a stop{onAsk ? ', or ask Waymark to suggest a plan for the day' : ''}.</Copy>
        <View style={common.row}>
          {!!onManual && <Button kind="primary" icon="plus" label="Add stop" accessibilityLabel="Add a stop to this day" disabled={busy} onPress={startAddStop} />}
          {!!onAsk && <Button icon="spark" label="Ask AI" onPress={() => onAsk(date, '')} />}
        </View>
      </Panel>}
      {shownDay
        ? <ItineraryList view={view} day={shownDay} baseline={!editing && previewDay ? day : null} edit={editing ? handlers : undefined}
          selectedStopId={docked ? selected : null}
          onPlace={docked ? pickStop : onPlace} onMove={!editing && !previewDay ? onTransport : undefined}
          onAskGap={onAsk && !editing ? (start, end) => onAsk(date, '', { start, end }) : undefined}
          onPickFromMap={onMap && !editing ? onMap : undefined} />
        : <Copy muted>No stops scheduled for this day.</Copy>}
      {editing && <AddStopButton onPress={() => setPicker({})} />}
      {!editing && <DraftsTray drafts={drafts} onPlace={onPlace} />}
    </ScrollView>
  </View>

  /** The map. Phone: timeline rail on the left. Docked beside the list: no rail, the legend and the review strip move to the corners. */
  const mapBody = <MapCanvas pins={pins} selectedId={selected} segments={segments} selectedSegmentId={segmentId}
    onPin={(id) => { setSegmentId(null); setSelected((current) => current === id ? null : id) }}
    onSegment={(id) => { setSelected(null); setSegmentId((current) => current === id ? null : id) }}
    onBackground={() => { setSelected(null); setSegmentId(null) }}
    insets={split ? { left: 24, right: 24, bottom: 72, top: legend.length || view.pending.length ? 52 : 12 } : { left: 56, bottom: 72, top: legend.length ? 36 : 0 }}
    accessibilityLabel={`Map of ${dayTitle(dates, date)}`}>
    {split ? null : day && rail.length > 0
      ? <TimelineRail rail={rail} start={hhmm(day.departAt)} end={hhmm(railEnd)} onOpenList={() => setMode('list')}
        onPick={(stopId) => { setSegmentId(null); setSelected(stopId) }} />
      : <View style={{ position: 'absolute', left: 8, top: 10, zIndex: 12 }}>
        <Button label="List" icon="trip" height={36} onPress={() => setMode('list')} accessibilityLabel="Show the itinerary list" />
      </View>}
    {legend.length > 0 && <View style={{ position: 'absolute', right: 10, top: 10, zIndex: 11, alignItems: 'flex-end', gap: 6 }}>
      {legend.map((entry) => <View key={entry.color} style={{ height: 28, paddingLeft: 8, paddingRight: 10, borderRadius: 14, borderWidth: stroke, borderColor: entry.color, backgroundColor: p.card, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: entry.color }} />
        <Text style={[font('body', 700), { fontSize: 12.5, color: p.ink }]}>{entry.who}</Text>
      </View>)}
    </View>}
    {view.pending.length > 0 && <Pressable accessibilityRole="button" accessibilityLabel={split ? 'A change is waiting for review. Open the proposal' : 'A change is waiting for review. Show it in the list'}
      onPress={() => split ? onProposal(view.pending[0].id) : setMode('list')}
      style={({ pressed }) => ({ position: 'absolute', left: split ? 10 : 62, top: 6, zIndex: 11, minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.75 : 1, ...(split ? { cursor: 'pointer' } as const : null) })}>
      <View style={{ height: 34, paddingHorizontal: 10, borderRadius: 17, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card, flexDirection: 'row', alignItems: 'center', gap: 6, boxShadow: shadow(4, 14, 0.16) }}>
        <VersionChips from={view.pending[0].base.planVersion} to={view.pending[0].base.planVersion + 1} pending />
        <Text style={[font('body', 700), { fontSize: 13, color: p.link }]}>Review</Text>
      </View>
    </Pressable>}
    {!!day && pins.length === 0 && <View pointerEvents={allStops(day).length || !onManual ? 'none' : 'box-none'} style={{ position: 'absolute', left: split ? 16 : 64, right: 16, top: '36%', alignItems: 'center', gap: 8 }}>
      <Text style={[font('body', 500), { fontSize: 13.5, color: p.soft, textAlign: 'center', backgroundColor: p.card, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, overflow: 'hidden' }]}>
        {allStops(day).length ? 'These stops have no map location yet.' : 'No stops scheduled for this day.'}
      </Text>
      {!allStops(day).length && !!onManual && <Button kind="primary" icon="plus" label="Add stop" accessibilityLabel="Add a stop to this day" disabled={busy} onPress={startAddStop} />}
    </View>}
  </MapCanvas>

  let body: ReactNode
  if (!accepted) {
    const saved = view.memory.candidates.filter((entry) => entry.state !== 'excluded').length
    body = <ScrollView refreshControl={refresh.control} keyboardShouldPersistTaps="handled"
      contentContainerStyle={[{ padding: 16, paddingBottom: 90, gap: 10 }, isWide ? { width: '100%', maxWidth: 560, alignSelf: 'center' } as const : null]}>
      {!!refresh.error && <ErrorText message={refresh.error} />}
      <Panel>
        <Heading>{view.pending.length ? 'A draft is ready to review' : 'No itinerary yet'}</Heading>
        {view.pending.length > 0
          ? <Copy muted>Review the proposal below. Applying it makes it the trip’s itinerary.</Copy>
          : <Copy muted>{saved === 0 ? 'Start by collecting places: share links in the Discord channel, or add a place on the Map tab. Then ask Waymark to draft the days.'
            : `You have ${saved} saved ${saved === 1 ? 'place' : 'places'}. Ask Waymark to draft the days around them.`}</Copy>}
        {!view.pending.length && (onAsk
          ? <Button kind="primary" icon="spark" label="Ask Waymark to draft a plan" disabled={busy} onPress={() => onAsk(date, '')} />
          : <Copy size={13.5} color={p.soft}>Drafting needs the AI planner, which this server has not turned on. Places you save are kept for when it is.</Copy>)}
        {!view.pending.length && !!onMap && <Button label={saved === 0 ? 'Add places on the map' : 'Browse saved places'} onPress={onMap} />}
      </Panel>
      {pendingBars}
      <DraftsTray drafts={drafts} onPlace={onPlace} />
    </ScrollView>
  } else if (mode === 'map') {
    body = mapBody
  } else {
    body = listBody(false)
  }

  const askBar = !!onAsk && <AskBar hidden={cardOpen || editing || sheetOpen} disabled={busy} placeholder="Ask AI, e.g. “Make the afternoon lighter”"
    style={split ? { left: 'auto', width: 540, maxWidth: '100%' } : undefined} onSubmit={(text) => onAsk(date, text)} />
  const sheets = <>
    {draft && timeTarget && <TimeSheet
      title={timeTarget.stopId === 'start' ? 'Departure' : `${timeStop ? candidateOf(view, timeStop.candidateId)?.label ?? 'Stop' : 'Stop'} · ${timeTarget.which === 'start' ? 'start' : 'end'}`}
      value={timeTarget.stopId === 'start' ? draft.departAt : timeStop ? timeStop[timeTarget.which] : draft.departAt}
      min={timeStop && timeTarget.which === 'end' ? shiftTime(timeStop.start, 15) : undefined}
      onChange={(value) => setTime(timeTarget, value)} onClose={() => setTimeTarget(null)} />}
    {draft && picker && <PlacePicker title={picker.replace ? 'Replace place' : 'Add stop'} candidates={pickable} onClose={() => setPicker(null)}
      onPick={(candidate) => {
        setDraft((current) => {
          if (!current || !day) return current
          if (picker.replace) return { ...current, stops: current.stops.map((stop) => stop.id === picker.replace ? { ...stop, candidateId: candidate.id } : stop) }
          return { ...current, stops: [...current.stops, { id: `new-${Date.now()}`, candidateId: candidate.id, ...nextSlot(day, current), added: true }] }
        })
        setPicker(null)
      }} />}
  </>

  // Wide screens with an itinerary: the list docked on the left, the map filling the rest, the cards floating over the map.
  if (split) {
    return <View style={{ flex: 1, flexDirection: 'row' }}>
      <View style={{ width: wide.panel, flexShrink: 0, backgroundColor: p.card, borderRightWidth: stroke, borderColor: p.ink }}>
        {dayHeader}
        <View style={{ flex: 1, minHeight: 0, borderTopWidth: 1, borderColor: p.line, overflow: 'hidden' }}>
          <FadeIn replayKey={date} duration={180} style={{ flex: 1 }}>{listBody(true)}</FadeIn>
        </View>
      </View>
      <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
        <FadeIn replayKey={date} duration={180} style={{ flex: 1 }}>{mapBody}</FadeIn>
        {!!selectedLeg && day && <TransitCard view={view} day={day} leg={selectedLeg} floating onOpen={openTransport} onClose={() => setSegmentId(null)} />}
        {!!selectedCandidate && <PlaceCard {...placeCardProps(selectedCandidate, view)}
          onOpen={() => onPlace(selectedCandidate.id)} onClose={() => setSelected(null)} style={floatingCard} />}
        {askBar}
      </View>
      {sheets}
    </View>
  }

  return <View style={isWide ? { flex: 1, width: '100%', maxWidth: wide.content, alignSelf: 'center' } : { flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' }}>
    {dayHeader}
    <View style={{ flex: 1, minHeight: 0, borderTopWidth: stroke, borderColor: p.ink, overflow: 'hidden' }}>
      <FadeIn replayKey={`${mode}:${date}`} duration={180} style={{ flex: 1 }}>{body}</FadeIn>
      {mode === 'map' && !!selectedLeg && day && <TransitCard view={view} day={day} leg={selectedLeg} onOpen={openTransport} onClose={() => setSegmentId(null)} />}
      {mode === 'map' && !!selectedCandidate && <PlaceCard {...placeCardProps(selectedCandidate, view)}
        onOpen={() => onPlace(selectedCandidate.id)} onClose={() => setSelected(null)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 30 }} />}
      {askBar}
      {sheets}
    </View>
  </View>
}

/** A card floating over the bottom-left of the wide map: all four borders and corners, at most 420px wide. */
const floatingCard = {
  position: 'absolute', left: 16, right: 16, bottom: 16, maxWidth: 420, zIndex: 30, borderWidth: stroke, borderTopWidth: stroke, borderBottomWidth: stroke,
  borderRadius: 18, borderBottomLeftRadius: 18, borderBottomRightRadius: 18, boxShadow: shadow(10, 30, 0.22),
} as const

function EditToggle({ editing, disabled, onPress }: { editing: boolean; disabled?: boolean; onPress(): void }) {
  const fg = editing ? p.onaccent : p.ink
  return <Pressable accessibilityRole="button" accessibilityLabel={editing ? 'Done editing' : 'Edit this day'} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.45 : pressed ? 0.75 : 1 })}>
    <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, borderWidth: stroke, borderColor: p.ink, backgroundColor: editing ? p.accent : p.card, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="edit" size={14} color={fg} />
      <Text style={[font('body', 500), { fontSize: 13.5, color: fg }]}>{editing ? 'Done' : 'Edit'}</Text>
    </View>
  </Pressable>
}

/** "v1 › v2": the second chip is dashed while pending and accent-filled once applied. */
export function VersionChips({ from, to, pending = false, faded = false }: { from: number | null; to: number; pending?: boolean; faded?: boolean }) {
  const chip = { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
    {from !== null && from > 0 && <>
      <View style={[chip, { borderWidth: 1, borderColor: p.line2 }]}><Mono size={12} color={p.muted}>{`v${from}`}</Mono></View>
      <Icon name="chevronRight" size={12} color={p.muted} strokeWidth={2.4} />
    </>}
    <View style={[chip, faded ? { borderWidth: 1, borderColor: p.line2 }
      : pending ? { borderWidth: stroke, borderStyle: 'dashed', borderColor: p.ink } : { borderWidth: stroke, borderColor: p.accent, backgroundColor: p.accent }]}>
      <Mono size={12} color={faded ? p.muted : pending ? p.ink : p.onaccent} style={faded ? { textDecorationLine: 'line-through' } : null}>{`v${to}`}</Mono>
    </View>
  </View>
}

const barStyle = { marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 10, paddingVertical: 4, borderWidth: stroke, borderColor: p.ink, borderRadius: 12, backgroundColor: p.card } as const

/** Pending change (#6): v1 › v2 (dashed) with inline Apply / Keep original, and a line linking to the full proposal. */
function PendingBar({ proposal, busy, onApply, onKeep, onReview }: { proposal: Proposal; busy: boolean; onApply(): void; onKeep(): void; onReview(): void }) {
  const from = proposal.base.planVersion
  const more = proposal.differences.length > 1 ? ` · +${proposal.differences.length - 1} more` : ''
  return <View style={barStyle}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Review proposal, version ${from} to ${from + 1}`} onPress={onReview}
        style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
        <VersionChips from={from} to={from + 1} pending />
      </Pressable>
      <View style={{ flex: 1 }} />
      <Button kind="primary" size="sm" label="Apply" disabled={busy} onPress={onApply} accessibilityLabel="Apply this change" />
      <Button size="sm" label="Keep original" disabled={busy} onPress={onKeep} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderTopWidth: 1, borderColor: p.line }}>
      <Text numberOfLines={1} style={[font('body', 400), { flex: 1, minWidth: 0, fontSize: 12.5, color: p.soft }]}>{(proposal.differences[0] ?? 'Preview the proposed itinerary.') + more}</Text>
      <TextLink label="Details" icon="chevronRight" onPress={onReview} accessibilityLabel="Open the full proposal" />
    </View>
  </View>
}

/** Applied version (#6 "Applied"): version chips, member avatars with check badges, n/N and Confirm ↔ Confirmed. */
function ConfirmBar({ view, actor, busy, onConfirm }: { view: TripView; actor: string; busy: boolean; onConfirm(): void }) {
  const accepted = view.accepted
  if (!accepted) return null
  const mine = accepted.confirmedBy.includes(actor)
  const shown = view.members.slice(0, 5)
  return <View style={[barStyle, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }]}>
    <VersionChips from={accepted.version > 1 ? accepted.version - 1 : null} to={accepted.version} />
    <View accessible accessibilityLabel={`${accepted.confirmedBy.length} of ${view.members.length} confirmed version ${accepted.version}`}
      style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', paddingLeft: 4 }}>
      {shown.map((member, position) => <Avatar key={member.id} name={member.name} color={memberColor(view.members, member.id)} size={28} ring
        confirmed={accepted.confirmedBy.includes(member.id)} style={{ marginLeft: position === 0 ? 0 : -8 }} />)}
      <Mono size={12.5} weight={400} color={p.soft} style={{ marginLeft: 8 }}>{`${accepted.confirmedBy.length}/${view.members.length}`}</Mono>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={mine ? 'Confirmed. Tap to unconfirm' : `Confirm version ${accepted.version}`}
      accessibilityState={{ selected: mine, disabled: busy }} disabled={busy} onPress={onConfirm}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: busy ? 0.45 : pressed ? 0.75 : 1 })}>
      <View style={{ height: 34, paddingHorizontal: 14, borderRadius: 17, justifyContent: 'center', backgroundColor: mine ? p.hl : p.accent, borderWidth: mine ? stroke : 0, borderColor: p.ink }}>
        <Text style={[font('body', 700), { fontSize: 13.5, color: mine ? p.ink : p.onaccent }]}>{mine ? 'Confirmed' : 'Confirm'}</Text>
      </View>
    </Pressable>
  </View>
}

/** Transit card (#3): from → to, time, cost and mode chips; tapping opens Transport. */
function TransitCard({ view, day, leg, floating = false, onOpen, onClose }: { view: TripView; day: Day; leg: Leg; /** Wide map: a card over the bottom-left corner, not a bottom sheet. */ floating?: boolean; onOpen?(): void; onClose(): void }) {
  const stops = allStops(day)
  const from = stops.find((stop) => stop.id === leg.fromStopId)
  const to = stops.find((stop) => stop.id === leg.toStopId)
  const a = from ? stopName(view, from) : leg.fromStopId
  const b = to ? stopName(view, to) : leg.toStopId
  const minutes = legMinutes(leg)
  const cost = fareText(leg.route?.fare) ?? (legMode(leg) === 'walk' ? 'Free' : null)
  return <SlideIn style={[{
    position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 30, paddingHorizontal: 14, paddingBottom: 14, backgroundColor: p.card,
    borderTopWidth: stroke, borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18, boxShadow: shadow(-8, 24, 0.14),
  }, floating ? floatingCard : null]}>
    <Pressable accessibilityRole="button" disabled={!onOpen} accessibilityLabel={`${a} to ${b}, ${durationText(minutes)}${cost ? `, ${cost}` : ''}${onOpen ? '. Show transport' : ''}`}
      onPress={onOpen} style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
      {floating ? <View style={{ height: 14 }} /> : <View style={{ height: 22, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: p.line2 }} /></View>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 40, flexWrap: 'wrap' }}>
        <Text style={[font('body', 700), { fontSize: 16, lineHeight: 21, color: p.ink }]}>{a}</Text>
        <Icon name="arrowRight" size={16} strokeWidth={2.4} />
        <Text style={[font('body', 700), { fontSize: 16, lineHeight: 21, color: p.ink }]}>{b}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 8 }}>
        <Mono size={20}>{minutes == null ? '– min' : durationText(minutes)}</Mono>
        {!!cost && <Text style={[font('body', 400), { fontSize: 13, color: p.soft }]}>{cost}</Text>}
        {minutes == null && <Text style={[font('body', 400), { fontSize: 13, color: p.soft }]}>No route chosen yet</Text>}
      </View>
      <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <LegChips legs={legChips(leg)} />
        {!!onOpen && <Icon name="chevronRight" size={18} color={p.soft} />}
      </View>
    </Pressable>
    <IconButton icon="close" variant="ghost" size={36} iconSize={18} strokeWidth={2.2} accessibilityLabel="Close" onPress={onClose}
      style={{ position: 'absolute', right: 4, top: 6 }} />
  </SlideIn>
}

const statusText = { pending: 'Pending review', accepted: 'Applied', stale: 'Out of date', rejected: 'Kept original' } as const

/** Full proposal (#6, still reachable from the Trip bar and the chat): status, Apply / Keep original, changes, days with the inline diff, sources. */
export function ProposalScreen({ proposal, view, busy, onApply, onReject, onEdit, onPlace }: {
  proposal: Proposal; view: TripView; busy: boolean; onApply(): void; onReject(): void; onEdit?(): void; onPlace(id: string): void;
}) {
  const dates = dateRange(view.trip.firstDate, view.trip.lastDate)
  const inOriginal = (day: Day) => view.accepted?.itinerary.days.find((entry) => entry.date === day.date)
  const changed = proposal.preview.days.filter((day) => !sameDay(day, inOriginal(day)))
  const [showAll, setShowAll] = useState(false)
  const preview = showAll || changed.length === 0 ? proposal.preview.days : changed
  const unchanged = proposal.preview.days.length - changed.length
  const waiting = proposal.status === 'pending'
  const from = proposal.base.planVersion
  const isWide = useWide()
  const confirm = useConfirm()
  async function apply() {
    const prompt = applyPrompt(view, proposal)
    if (prompt && !await confirm({ ...prompt, destructive: true })) return
    onApply()
  }
  async function keep() {
    if (await confirm({ ...keepOriginalPrompt(view, proposal), destructive: true })) onReject()
  }
  const panelWide = isWide ? { flex: 1, minWidth: 0 } as const : null
  // Wide: the status panel and the list of changes sit side by side, the days flow in two columns.
  return <ProposalShell>
    <View style={isWide ? { flexDirection: 'row', alignItems: 'flex-start', gap: 14 } : { gap: 14 }}>
    <Panel style={[{ gap: 10, backgroundColor: waiting ? p.card : p.card2 }, panelWide]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <VersionChips from={from} to={from + 1} pending={waiting} faded={proposal.status === 'stale' || proposal.status === 'rejected'} />
        <Mono size={11.5} color={p.soft} letterSpacing={0.6}>{statusText[proposal.status].toUpperCase()}</Mono>
        <Meta style={{ marginLeft: 'auto' }}>{proposal.id}</Meta>
      </View>
      <Copy muted>{waiting ? 'This preview does not change the accepted itinerary until you apply it.'
        : proposal.status === 'stale' ? 'The trip changed after this proposal was made. Review the current itinerary before proposing a new change.'
          : `The current accepted version is v${view.accepted?.version ?? 0}.`}</Copy>
      {waiting && <ButtonPair disabled={busy} primary={{ label: 'Apply', onPress: () => void apply() }} secondary={{ label: 'Keep original', onPress: () => void keep() }} />}
      {waiting && onEdit && <Button kind="quiet" icon="spark" label="Change it with AI" disabled={busy} onPress={onEdit} style={{ alignSelf: 'flex-start' }} />}
    </Panel>
    <Panel style={panelWide}>
      <Heading>What changes</Heading>
      {proposal.differences.length === 0 && <Copy muted>No recorded differences.</Copy>}
      {proposal.differences.map((difference, index) => <Copy key={index}>• {difference}</Copy>)}
      {proposal.warnings.map((warning, index) => <ErrorText key={index} message={warning.message} />)}
    </Panel>
    </View>
    {waiting && unchanged > 0 && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <Meta style={{ flex: 1 }}>{unchanged} {unchanged === 1 ? 'day stays' : 'days stay'} unchanged</Meta>
      <Button label={showAll ? 'Show changed days' : 'Show all days'} kind="quiet" onPress={() => setShowAll(!showAll)} />
    </View>}
    <View style={isWide ? { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 20 } : { gap: 14 }}>
    {preview.map((day) => <View key={day.date} style={[{ gap: 6 }, isWide ? { flexBasis: 400, flexGrow: 1, maxWidth: 440, minWidth: 0 } as const : null]}>
      <View>
        <Title size={20}>{dayTitle(dates, day.date)}</Title>
        {!!dayCities(view, day) && <Meta color={p.muted}>{dayCities(view, day)}</Meta>}
      </View>
      <ItineraryList view={view} day={day} baseline={view.accepted ? inOriginal(day) ?? null : null} onPlace={onPlace} />
    </View>)}
    </View>
    {proposal.sourceIds.length > 0 && <Panel>
      <Heading>Sources for this proposal</Heading>
      {proposal.sourceIds.map((id) => {
        const source = view.memory.sources.find((entry) => entry.id === id)
        return <Copy key={id}>{source ? source.text : id}</Copy>
      })}
    </Panel>}
  </ProposalShell>
}

/** Phone: the standard Page. Wide: the same column at the content width, scrolling the whole main area. */
function ProposalShell({ children }: { children: ReactNode }) {
  if (!useWide()) return <Page>{children}</Page>
  return <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1 }}
    contentContainerStyle={{ width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 16 }}>{children}</ScrollView>
}
