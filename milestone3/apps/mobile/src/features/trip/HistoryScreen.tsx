import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { AcceptedPlan, TripView, VersionSummary } from '@waymark/contracts'
import { Button, Chip, Copy, Heading, Icon, Meta, Mono, Notice, Panel, Title, font, p, stroke } from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { ItineraryList } from './ItineraryList'
import { dayCities, dayTitle, memberNames } from './model'
import { ProposalShell, VersionChips } from './TripScreen'

type Loaded<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; message: string }

/** Loads once per `key` (and again on retry). The newest `load` is used, so the caller need not memoise it. */
function useLoaded<T>(load: () => Promise<T>, key: unknown) {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  const latest = useRef(load)
  latest.current = load
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setState({ status: 'loading' })
    latest.current().then((data) => { if (live) setState({ status: 'ready', data }) },
      (err) => { if (live) setState({ status: 'error', message: err instanceof Error && err.message ? err.message : 'Could not load this. Try again.' }) })
    return () => { live = false }
  }, [key, attempt])
  return { state, retry: useCallback(() => setAttempt((value) => value + 1), []) }
}

/** "Sat, Nov 21, 14:05" in the trip's own time zone. Empty when the version has no recorded time (stored before history was kept). */
export function acceptedText(summary: Pick<VersionSummary, 'acceptedAt' | 'acceptedBy'>, view: TripView) {
  const who = summary.acceptedBy ? view.members.find((member) => member.id === summary.acceptedBy)?.name ?? 'a former member' : ''
  let when = ''
  if (summary.acceptedAt) {
    try {
      when = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: view.trip.timezone }).format(new Date(summary.acceptedAt))
    } catch { when = summary.acceptedAt.slice(0, 16).replace('T', ' ') }
  }
  return [who ? `Applied by ${who}` : when ? 'Applied' : 'Date not recorded', when].filter(Boolean).join(' · ')
}

function Status({ state, retry, what, empty }: { state: Loaded<unknown>; retry(): void; what: string; empty?: string }) {
  if (state.status === 'loading') return <Copy muted>{`Loading ${what}…`}</Copy>
  if (state.status === 'error') {
    return <Panel style={{ gap: 8 }}>
      <Notice tone="warn"><Text style={[font('body', 500), { fontSize: 13.5, color: p.warnInk }]}>{`Could not load ${what}. ${state.message}`}</Text></Notice>
      <Button label="Try again" onPress={retry} style={{ alignSelf: 'flex-start' }} />
    </Panel>
  }
  return empty ? <Copy muted>{empty}</Copy> : null
}

/**
 * Version history: every accepted version, newest first: who applied it, when, what it changed and who has confirmed it. Tapping one
 * shows it read-only. Loading, an empty list and a failed load (offline too) each say so, with a retry.
 */
export function HistoryScreen({ view, load, onOpen }: { view: TripView; load(): Promise<VersionSummary[]>; onOpen(version: number): void }) {
  const { state, retry } = useLoaded(load, `${view.trip.id}:${view.accepted?.version ?? 0}`)
  const list = state.status === 'ready' ? state.data : []
  const isWide = useWide()
  return <ProposalShell>
    <Meta>Every plan the group has applied, newest first. Restoring one makes a new proposal; the history itself is never rewritten.</Meta>
    <Status state={state} retry={retry} what="the history" empty={state.status === 'ready' && list.length === 0 ? 'No version has been applied yet. The first one appears when a plan is applied.' : undefined} />
    <View style={{ gap: 10, ...(isWide ? { maxWidth: 720 } : null) }}>
      {list.map((entry) => <VersionRow key={entry.version} entry={entry} view={view} onOpen={() => onOpen(entry.version)} />)}
    </View>
  </ProposalShell>
}

function VersionRow({ entry, view, onOpen }: { entry: VersionSummary; view: TripView; onOpen(): void }) {
  const names = memberNames(view.members, entry.confirmedBy.filter((id) => view.members.some((member) => member.id === id))).replaceAll(' · ', ', ')
  const shown = entry.differences.slice(0, 3)
  const meta = acceptedText(entry, view)
  const label = [`Version ${entry.version}${entry.current ? ', current' : ''}`, meta, shown.join('. '), names ? `Confirmed by ${names}` : 'Nobody has confirmed it'].filter(Boolean).join('. ')
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}. Open this version`} onPress={onOpen}
    style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
      padding: 12, borderRadius: 14, borderWidth: entry.current ? stroke : 1, borderColor: entry.current ? p.ink : p.line2, backgroundColor: pressed ? p.hl : hovered ? p.card2 : p.card, gap: 6,
      ...({ cursor: 'pointer' } as object),
    })}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <VersionChips from={null} to={entry.version} />
      {entry.current && <Chip label="Current" bg={p.accent} fg={p.onaccent} />}
      <View style={{ flex: 1 }} />
      <Icon name="chevronRight" size={16} color={p.soft} />
    </View>
    <Meta color={p.soft}>{meta}</Meta>
    {shown.length === 0
      ? <Copy size={13.5} muted>{entry.version === 1 ? 'The first plan.' : 'No changes were recorded for this version.'}</Copy>
      : <View style={{ gap: 2 }}>
        {shown.map((difference, index) => <Copy key={index} size={13.5}>{`• ${difference}`}</Copy>)}
        {entry.differences.length > shown.length && <Meta>{`+${entry.differences.length - shown.length} more`}</Meta>}
      </View>}
    <Meta color={names ? p.confirm : p.muted} weight={names ? 700 : 400}>{names ? `Confirmed by ${names}` : 'Nobody has confirmed it'}</Meta>
  </Pressable>
}

/**
 * One earlier version, read-only (the same list as the Trip tab), with "Restore this version": it opens a proposal for the group to
 * apply. The current version has nothing to restore.
 */
export function VersionScreen({ view, version, load, busy, readOnlyReason, onRestore, onPlace }: {
  view: TripView; version: number
  load(): Promise<{ plan: AcceptedPlan; summary?: VersionSummary }>
  busy: boolean; readOnlyReason?: string
  onRestore(version: number): void
  onPlace(id: string): void
}) {
  const { state, retry } = useLoaded(load, `${view.trip.id}:${version}`)
  const isWide = useWide()
  const current = view.accepted?.version === version
  const loaded = state.status === 'ready' ? state.data : null
  // The version's own days, numbered from its own first day: its dates may no longer be the trip's (the trip moved since).
  const dates = loaded ? loaded.plan.itinerary.days.map((day) => day.date) : []
  return <ProposalShell>
    <Panel style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <VersionChips from={null} to={version} />
        <Mono size={11.5} color={p.soft} letterSpacing={0.6}>{current ? 'CURRENT VERSION' : 'EARLIER VERSION · READ ONLY'}</Mono>
      </View>
      {loaded?.summary && <Meta color={p.soft}>{acceptedText(loaded.summary, view)}</Meta>}
      {!!loaded?.summary?.differences.length && <View style={{ gap: 2 }}>
        <Heading size={15}>What it changed</Heading>
        {loaded.summary.differences.map((difference, index) => <Copy key={index} size={13.5}>{`• ${difference}`}</Copy>)}
      </View>}
      {current
        ? <Copy muted>This is the version the trip has now, so there is nothing to restore.</Copy>
        : <>
          <Copy muted>Restoring makes a new proposal with this itinerary. Nothing changes until someone applies it, and the versions in between stay in the history.</Copy>
          {!!readOnlyReason && <Notice tone="info" icon="blocked"><Text style={[font('body', 500), { fontSize: 12.5, color: p.ink }]}>{readOnlyReason}</Text></Notice>}
          <Button kind="primary" icon="refresh" label="Restore this version" accessibilityLabel={`Restore version ${version}`} disabled={busy || !loaded}
            accessibilityHint={busy ? readOnlyReason : 'Makes a proposal you review before it applies'} onPress={() => onRestore(version)} style={{ alignSelf: 'flex-start' }} />
        </>}
    </Panel>
    <Status state={state} retry={retry} what={`version ${version}`} />
    <View style={isWide ? { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 20 } : { gap: 14 }}>
      {loaded?.plan.itinerary.days.map((day) => <View key={day.date} style={[{ gap: 6 }, isWide ? { flexBasis: 400, flexGrow: 1, maxWidth: 440, minWidth: 0 } as const : null]}>
        <View>
          <Title size={20}>{dayTitle(dates, day.date)}</Title>
          {!!dayCities(view, day) && <Meta color={p.muted}>{dayCities(view, day)}</Meta>}
        </View>
        {day.stops.length === 0 && !day.split ? <Copy muted>Nothing planned.</Copy> : <ItineraryList view={view} day={day} onPlace={onPlace} />}
      </View>)}
    </View>
  </ProposalShell>
}
