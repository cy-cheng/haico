import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState, BackHandler, Linking, Platform, Share, StatusBar, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context'
import type { AsyncCommand, Member, Mode, NewTrip, PlanContext, PlanRequest, Proposal, SyncCommand, TripInfo, TripView } from '@waymark/contracts'
import { actionKey, createApiClient, publicServerUrl, RequestError, type Destination, type NewTripTarget, type WaymarkClient } from './src/platform/api'
import {
  beginLogin, clearPendingLink, clearSession, finishLogin, loadPendingLink, loadSession, revokeSession, savePendingLink, sessionValid,
  type LoginOutcome, type StoredSession,
} from './src/platform/auth'
import { featuresFor, noCapabilities, type Capabilities } from './src/platform/capabilities'
import { deviceStore, loginDeps } from './src/platform/native'
import { createDemoClient } from './src/platform/demo'
import { readDestination, readLink } from './src/platform/destination'
import type { SavedSummary } from '@waymark/contracts'
import { ChatHeader, ChatScreen, votesLine, type ChatContext, type ChatEntry, type ChatWorking, type Clarification, type ProposalCard } from './src/features/chat/ChatScreen'
import { firstChangedDate, wantsFullDraft } from './src/features/chat/diff'
import { CreateTripScreen } from './src/features/manage/CreateTripScreen'
import { ManageScreen } from './src/features/manage/ManageScreen'
import { MemoryScreen } from './src/features/memory/MemoryScreen'
import { launchSafeLink, MapScreen, PlaceScreen, type MapSelection } from './src/features/map/places'
import { Button, common, Copy, dateRange, ErrorText, formatDate, Heading, localTripTime, Meta, p, Page, Panel, PillLink, shareCalendar, StatusDot, Title, useWaymarkFonts } from './src/ui/primitives'
import { ScreenHeader, Sidebar, TabBar, type TabItem } from './src/ui/nav'
import { useWide, wide } from './src/ui/layout'
import { FadeIn } from './src/ui/motion'
import { ConnectPreview, SignIn } from './src/ui/session'
import { ProposalScreen, TransportScreen, TripScreen, type Segment } from './src/features/trip/TripScreen'

type Tab = 'chat' | 'map' | 'trip' | 'manage'
const tabs: readonly TabItem<Tab>[] = [
  { id: 'chat', label: 'AI Chat', icon: 'sparkle' }, { id: 'map', label: 'Map', icon: 'map' },
  { id: 'trip', label: 'Trip', icon: 'trip' }, { id: 'manage', label: 'Manage', icon: 'manage' },
]
type Screen = { kind: 'memory' } | { kind: 'place'; id: string } | { kind: 'proposal'; id: string } | { kind: 'transport'; segment: Segment }
type PreviewScenario = Parameters<typeof createDemoClient>[1]
type Failure = { message: string; retry?: () => void }

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const messageOf = (err: unknown) => err instanceof Error ? err.message : 'Something went wrong. Try again.'

export type WaymarkProps = {
  client: WaymarkClient
  destination?: Destination | null
  serverUrl?: string
  preview?: boolean
  testConnection?: boolean
  onConnectPreview?: () => void
  onSignIn?: () => void
  onDisconnect?: () => void
  /** "Sign out" for a Discord session, "Disconnect test session" for a pasted token. */
  disconnectLabel?: string
  /** The trip or proposal the link asked for has been opened (or cannot be): the saved link can go. */
  onOpened?: () => void
  onResetDemo?: (scenario: PreviewScenario) => void
}

export function Waymark(props: WaymarkProps) {
  // The TabBar pads itself for the bottom inset (so its white background reaches the home indicator).
  return <Frame edges={['top', 'left', 'right']}><TripWorkspace {...props} /></Frame>
}

/** App frame: safe area, status bar and the design fonts, which load before the first screen renders. */
function Frame({ children, edges }: { children: ReactNode; edges?: Edge[] }) {
  const fontsReady = useWaymarkFonts()
  return <SafeAreaProvider>
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: p.bg }}>
      <StatusBar barStyle="dark-content" backgroundColor={p.bg} />
      {fontsReady ? children : null}
    </SafeAreaView>
  </SafeAreaProvider>
}

function BottomInset() {
  return <View style={{ height: useSafeAreaInsets().bottom }} />
}

function TripWorkspace({ client, destination, serverUrl, preview = false, testConnection = false, onConnectPreview, onSignIn, onDisconnect, disconnectLabel, onOpened, onResetDemo }: WaymarkProps) {
  const isWide = useWide()
  const [tab, setTab] = useState<Tab>('chat')
  const [stack, setStack] = useState<Screen[]>([])
  const [member, setMember] = useState<Member | null>(null)
  /** What the server can do. Unknown until the first load finishes; the offline demo does everything. */
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null)
  const [trips, setTrips] = useState<TripInfo[]>([])
  const [tripId, setTripId] = useState('')
  const [tripPicker, setTripPicker] = useState(false)
  /** The Create trip form is open for this Discord channel. It needs no open trip, so a person with none can still reach it. */
  const [creating, setCreating] = useState<NewTripTarget | null>(null)
  /** The channel the last create-trip link named: Switch trip > New trip… reuses it. Without one the app cannot know where to bind. */
  const [knownChannel, setKnownChannel] = useState<NewTripTarget | null>(null)
  const [newTripHelp, setNewTripHelp] = useState(false)
  const [view, setView] = useState<TripView | null>(null)
  const [proposal, setProposal] = useState<Proposal | null>(null)
  /** Every proposal status seen so far (loaded or decided anywhere), so chat cards never fall back to "Out of date" wrongly. */
  const [statuses, setStatuses] = useState<Record<string, Proposal['status']>>({})
  const [date, setDate] = useState('')
  // Trip's map/list view lives here so it survives pushing a proposal / place screen and popping back.
  const [tripMode, setTripMode] = useState<'map' | 'list'>('map')
  const [failure, setFailure] = useState<Failure | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [initial, setInitial] = useState(true)
  const [boot, setBoot] = useState(0)
  // The place open on the Map tab, kept here so it is still open after a pushed screen (proposal) is popped.
  const [mapSelection, setMapSelection] = useState<MapSelection>({ id: null, level: 'mini' })
  const active = useRef(true)
  const doingWork = useRef(false)
  const viewSequence = useRef(0)
  const [chat, setChat] = useState<ChatEntry[]>([])
  const [clarify, setClarify] = useState<Clarification | null>(null)
  const [context, setContext] = useState<ChatContext | null>(null)
  const [editing, setEditing] = useState('')
  /** Text typed while a request was running: handed to the chat composer instead of being dropped. */
  const [chatDraft, setChatDraft] = useState('')
  const [working, setWorking] = useState<ChatWorking | null>(null)
  const connectionLabel = preview ? 'Offline demo' : testConnection ? 'Test server' : 'Connected'
  const screen = stack.at(-1)
  const features = featuresFor({
    capabilities, offline: preview, publicUrl: publicServerUrl(serverUrl),
    member: !!member && !!view?.members.some((entry) => entry.id === member.id),
  })
  const shownProposalId = screen?.kind === 'proposal' ? screen.id : ''
  const requestedTripId = destination && 'tripId' in destination ? destination.tripId : undefined
  const requestedProposalId = destination && 'tripId' in destination ? destination.proposalId : undefined
  const requestedJoin = destination && 'tripId' in destination ? destination.join : undefined
  const requestedChannel = destination && 'newTrip' in destination ? destination.newTrip.channelId : undefined
  const requestedGuild = destination && 'newTrip' in destination ? destination.newTrip.guildId : undefined
  const requestedJoinKey = useMemo(() => actionKey(), [destination])
  const opened = useRef(onOpened)
  opened.current = onOpened

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const loadedProposal = useCallback((next: Proposal) => {
    setProposal(next)
    setStatuses((old) => old[next.id] === next.status ? old : { ...old, [next.id]: next.status })
  }, [])

  const selectTab = (value: Tab) => { setTab(value); setStack([]); setFailure(null); setTripPicker(false); setCreating(null) }
  const leaveCreate = useCallback(() => { setCreating(null); setFailure(null) }, [])
  const push = (entry: Screen) => { setFailure(null); setStack((current) => [...current, entry]) }
  const back = useCallback(() => { setFailure(null); setStack((current) => current.slice(0, -1)); setTripPicker(false) }, [])

  function openTrip(snapshot: TripView, proposalId?: string) {
    ++viewSequence.current
    setTripId(snapshot.trip.id)
    setView(snapshot)
    setDate(snapshot.trip.firstDate)
    setStack(proposalId ? [{ kind: 'proposal', id: proposalId }] : [])
    if (proposalId) setTab('trip')
    setTripPicker(false)
    setCreating(null)
    setNewTripHelp(false)
    setProposal(null)
    setStatuses({})
    setChat([])
    setClarify(null)
    setContext(null)
    setEditing('')
    setStatus('')
  }

  useEffect(() => {
    let live = true
    setInitial(true)
    setFailure(null)
    setView(null)
    setTripId('')
    async function load() {
      const [who, available, abilities] = await Promise.all([client.me(), client.trips(), client.capabilities().catch(() => noCapabilities)])
      if (!live) return
      setMember(who)
      setCapabilities(abilities)
      setTrips(available)
      // A create-trip link for a channel that already has one of your trips opens that trip. The offline demo has one trip and cannot create.
      const bound = requestedChannel ? available.find((entry) => entry.channelId === requestedChannel) : undefined
      const form: NewTripTarget | null = requestedChannel && !bound && !preview ? { channelId: requestedChannel, ...(requestedGuild && { guildId: requestedGuild }) } : null
      if (form) setKnownChannel(form)
      const id = requestedTripId || bound?.id || available[0]?.id
      if (!id) {
        if (form) { setCreating(form); opened.current?.() }
        return
      }
      const snapshot = requestedJoin && requestedTripId ? await client.join(id, requestedJoinKey) : await client.view(id)
      if (live) {
        if (!available.some((entry) => entry.id === snapshot.trip.id)) setTrips([...available, snapshot.trip])
        openTrip(snapshot, requestedProposalId)
        if (form) setCreating(form)
        opened.current?.()
      }
    }
    void load().catch((err) => {
      if (!live) return
      // A link that cannot work (no access, no such trip) is not kept for the next start. A sign-in problem or a network
      // error is: the person can retry.
      if (err instanceof RequestError && err.status !== 401 && err.status < 500) opened.current?.()
      setFailure({ message: messageOf(err), retry: () => setBoot((value) => value + 1) })
    })
      .finally(() => { if (live) setInitial(false) })
    return () => { live = false }
  }, [client, requestedTripId, requestedProposalId, requestedJoin, requestedJoinKey, requestedChannel, requestedGuild, preview, boot])

  const refresh = useCallback(async (id: string) => {
    const generation = ++viewSequence.current
    const next = await client.view(id)
    if (active.current && viewSequence.current === generation) setView(next)
    return next
  }, [client])

  useEffect(() => {
    if (!tripId || preview) return
    let live = true
    const reload = () => {
      if (!live || doingWork.current || AppState.currentState === 'background') return
      void refresh(tripId).catch((err) => {
        if (live && err instanceof RequestError && (err.status === 401 || err.status === 403)) {
          ++viewSequence.current
          setView(null)
          setFailure({ message: err.message, retry: () => setBoot((value) => value + 1) })
        }
      })
    }
    const state = AppState.addEventListener('change', (next) => { if (next === 'active') reload() })
    const interval = setInterval(reload, 8_000)
    return () => { live = false; state.remove(); clearInterval(interval) }
  }, [tripId, preview, refresh])

  useEffect(() => {
    if (!shownProposalId || !tripId) return
    let live = true
    setProposal(null)
    function load() {
      void client.proposal(tripId, shownProposalId).then((next) => { if (live) loadedProposal(next) })
        .catch((err) => { if (live) setFailure({ message: messageOf(err), retry: load }) })
    }
    load()
    return () => { live = false }
  }, [client, tripId, shownProposalId, loadedProposal, view?.accepted?.version, view?.memory.revision])

  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (creating) { leaveCreate(); return true }
      if (!screen && !tripPicker) return false
      back()
      return true
    })
    return () => listener.remove()
  }, [screen, tripPicker, creating, back, leaveCreate])

  /** Creates the trip for the open form, then opens it on Manage. A refusal is thrown back to the form, which explains it. */
  async function createTrip(input: NewTrip, key: string) {
    const info = await client.create(input, key)
    const snapshot = await client.view(info.id)
    if (!active.current) return
    setTrips((old) => old.some((entry) => entry.id === info.id) ? old : [...old, info])
    openTrip(snapshot)
    setTab('manage')
  }

  /** Switch trip > New trip…: the form when a link has named a channel, else how to start from Discord. */
  function startNewTrip() {
    if (!knownChannel) { setNewTripHelp(true); return }
    setFailure(null)
    setTripPicker(false)
    setCreating(knownChannel)
  }

  /** Resolves true when the operation succeeded; failures are shown to the user and resolve false. */
  async function task(operation: () => Promise<void>, label = 'Working…', retryable = true): Promise<boolean> {
    if (doingWork.current || !active.current) return false
    doingWork.current = true
    ++viewSequence.current
    setBusy(true)
    setFailure(null)
    setStatus(label)
    try { await operation(); return true }
    catch (err) {
      if (!active.current) return false
      if (err instanceof RequestError && (err.status === 401 || err.status === 403)) {
        setView(null)
        setFailure({ message: messageOf(err), retry: () => setBoot((value) => value + 1) })
      } else {
        if (err instanceof RequestError && err.status === 409 && tripId) {
          await refresh(tripId).catch(() => undefined)
          if (shownProposalId) await client.proposal(tripId, shownProposalId).then(loadedProposal).catch(() => undefined)
        }
        setFailure({ message: messageOf(err), retry: retryable && (!(err instanceof RequestError) || err.status >= 500)
          ? () => void task(operation, label, retryable) : undefined })
      }
      return false
    } finally {
      doingWork.current = false
      if (active.current) { setBusy(false); setStatus('') }
    }
  }

  function command(cmd: SyncCommand, onDone?: (next: TripView) => Promise<void>) {
    const key = actionKey()
    return task(async () => {
      const next = await client.command(tripId, cmd, key)
      if (!active.current) return
      setView(next)
      await onDone?.(next)
    }, cmd.kind === 'decide' ? 'Saving your decision…' : 'Saving…')
  }

  /** Where a chat-started planning result goes: into the thread (attached to an A/B/C choice when `entryId` is set). */
  type ChatTarget = { entryId?: string; context?: PlanContext }

  function stepsFor(cmd: AsyncCommand, snapshot: TripView, context?: PlanContext) {
    const messages = snapshot.memory.sources.length
    const places = snapshot.memory.candidates.filter((candidate) => candidate.state === 'resolved').length
    const days = dateRange(snapshot.trip.firstDate, snapshot.trip.lastDate)
    const request = cmd.kind === 'plan' && cmd.request.kind !== 'manual' ? cmd.request : null
    const date = request?.context?.date ?? context?.date
    return [
      `Read ${messages} ${messages === 1 ? 'message' : 'messages'}`, `Match ${places} ${places === 1 ? 'place' : 'places'}`,
      request?.kind === 'draft' ? `Build ${days.length}-day plan` : date && days.includes(date) ? `Plan Day ${days.indexOf(date) + 1}` : 'Update the plan',
      'Check hours & travel time',
    ]
  }

  function work(cmd: AsyncCommand, target?: ChatTarget): Promise<boolean> {
    const key = actionKey()
    let jobId: string | null = null
    const draft = cmd.kind === 'plan' && cmd.request.kind === 'draft'
    const steps = target && view ? stepsFor(cmd, view, target.context) : []
    return task(async () => {
      const startedAt = Date.now()
      if (target) setWorking({ steps, entryId: target.entryId, startedAt })
      try {
        jobId ??= (await client.command(tripId, cmd, key)).jobId
        for (let pass = 0; pass < 40 && active.current; pass += 1) {
          const job = await client.job(tripId, jobId)
          if (!active.current) return
          if (job.status === 'cancelled') throw new Error('The trip server cancelled this request.')
          if (job.status === 'failed') {
            await refresh(tripId).catch(() => undefined)
            throw new RequestError(job.error.code === 'STALE_BASE' ? 409 : 422, job.error)
          }
          if (job.status === 'succeeded') {
            const result = job.result
            // The offline demo answers at once; keep the step list up long enough to read (#17 Working).
            if (target && preview) await pause(Math.max(0, startedAt + steps.length * 650 - Date.now()))
            if (!active.current) return
            const fresh = await refresh(tripId)
            if (result.kind === 'proposal') {
              setClarify(null)
              setEditing('')
              if (target) {
                // C3/C4: the preview appears as a card in the thread; "Review" still opens the full proposal screen.
                const loaded = await client.proposal(tripId, result.proposalId)
                setStatuses((old) => ({ ...old, [loaded.id]: loaded.status }))
                const card: ProposalCard = { proposal: loaded, before: fresh.accepted?.itinerary ?? null, draft }
                if (!active.current) return
                setChat((old) => target.entryId && old.some((entry) => entry.kind === 'choice' && entry.id === target.entryId)
                  ? old.map((entry) => entry.kind === 'choice' && entry.id === target.entryId ? { ...entry, card } : entry)
                  : [...old, { kind: 'proposal', id: `proposal-${result.proposalId}`, card }])
              } else {
                setChat((old) => [...old, { role: 'waymark', text: 'Your preview is ready to review.' }])
                setStack((current) => [...current.filter((entry) => entry.kind !== 'proposal'), { kind: 'proposal', id: result.proposalId }])
              }
            } else if (result.kind === 'clarify') {
              const asked = jobId
              setTab('chat')
              setStack([])
              setClarify({ jobId: asked, outcome: result })
              const poll = fresh.memory.summaries.findLast((entry) => !!entry.poll)?.poll
              const detail = (option: { id: string; sourceIds: string[] }) => {
                const voted = poll?.options.find((entry) => entry.id === option.id)
                if (voted) return votesLine(voted.voterIds, fresh)
                const names = [...new Set(option.sourceIds.map((id) => fresh.memory.sources.find((source) => source.id === id)?.authorId).filter((id) => !!id)
                  .map((id) => fresh.members.find((member) => member.id === id)?.name ?? id))]
                return names.length ? `From ${names.join(', ')}` : undefined
              }
              setChat((old) => [...old, result.options?.length
                ? { kind: 'choice', id: `choice-${asked}`, question: result.question, origin: { kind: 'clarify', jobId: asked }, context: target?.context,
                  options: result.options.map((option) => ({ id: option.id, label: option.label, detail: detail(option) })) }
                : { role: 'waymark', text: result.question }])
            }
            return
          }
          await pause(Math.min(700 + pass * 170, 2_000))
        }
        throw new Error('Still working. Retry to check this same request.')
      } finally {
        if (target && active.current) setWorking(null)
      }
    }, cmd.kind === 'retry_import' ? 'Re-analyzing source…' : 'Preparing your preview…')
  }

  function plan(request: PlanRequest, replacesProposalId?: string, target?: ChatTarget): Promise<boolean> {
    if (!view) return Promise.resolve(false)
    return work({ kind: 'plan', base: { planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision }, request, replacesProposalId }, target)
  }

  function planContext(selectedDate: string, withAfternoon: boolean): PlanContext {
    const snapshot = view!
    return { date: selectedDate, ...(withAfternoon ? { window: {
      start: localTripTime(selectedDate, '13:15', snapshot.trip.timezone),
      end: localTripTime(selectedDate, '17:30', snapshot.trip.timezone),
    } } : {}) }
  }

  /** Opens AI Chat with the day as context (Ask AI from Map/Trip). Typed AskBar text is sent right away (C11). */
  function askFrom(selectedDate: string, origin: string, text?: string, window?: { start: string; end: string }) {
    if (!view) return
    const days = dateRange(view.trip.firstDate, view.trip.lastDate)
    const day = selectedDate || view.trip.firstDate
    // A free-time row on Trip passes its own window (T6); otherwise the Day 2 afternoon default applies.
    const next = window
      ? { data: { date: day, window }, label: `Day ${days.indexOf(day) + 1} · ${window.start.slice(11, 16)}–${window.end.slice(11, 16)} · from ${origin}` }
      : { data: planContext(day, day === days[1]), label: `Day ${days.indexOf(day) + 1} · from ${origin}` }
    setTab('chat')
    setStack([])
    setContext(next)
    setClarify(null)
    setEditing('')
    setFailure(null)
    if (text?.trim()) sendChat(text.trim(), { context: next.data, editing: '', clarify: null })
  }

  /** A typed message: answers an open question, drafts the whole trip ("Plan our 3 days", C1) or revises the accepted plan. */
  function sendChat(instruction: string, state: { context?: PlanContext; editing: string; clarify: Clarification | null } = { context: context?.data, editing, clarify }) {
    if (!view) return
    if (doingWork.current) { setChatDraft(instruction); return }
    const accepted = view.accepted
    const days = dateRange(view.trip.firstDate, view.trip.lastDate)
    setChat((old) => [...old, { role: 'you', text: instruction }])
    if (state.clarify) {
      const asked = state.clarify.jobId
      const entry = chat.find((item) => item.kind === 'choice' && item.origin.kind === 'clarify' && item.origin.jobId === asked)
      work({ kind: 'answer', jobId: asked, text: instruction }, { context: entry?.kind === 'choice' ? entry.context : undefined })
      return
    }
    const whole = !state.editing && wantsFullDraft(instruction)
    const requestContext = whole ? undefined : state.context
      ?? (!state.editing && accepted && days[1] && /day\s*2|second day|afternoon/i.test(instruction) ? planContext(days[1], true) : undefined)
    plan(whole || (!accepted && !state.editing) ? { kind: 'draft', instruction, context: requestContext } : { kind: 'revise', instruction, context: requestContext },
      state.editing || undefined, { context: requestContext })
  }

  /** C7: picking an A/B/C option. A new pick replaces the still-pending proposal of the previous pick. */
  function requestPick(entry: Extract<ChatEntry, { kind: 'choice' }>, optionId: string): Promise<boolean> {
    const option = entry.options.find((item) => item.id === optionId)
    if (!view || !option) return Promise.resolve(false)
    const replaces = entry.card && view.pending.some((item) => item.id === entry.card!.proposal.id) ? entry.card.proposal.id : undefined
    const target = { entryId: entry.id, context: entry.context }
    if (entry.origin.kind === 'poll') {
      const days = dateRange(view.trip.firstDate, view.trip.lastDate)
      return plan({ kind: 'revise', instruction: `Plan Day 2 afternoon: ${option.label}.`, context: {
        ...(entry.context ?? planContext(days[1] ?? days[0], !!days[1])),
        selectedOption: { summaryId: entry.origin.summaryId, pollId: entry.origin.pollId, optionId },
      } }, replaces, target)
    }
    if (replaces) return plan({ kind: 'revise', instruction: `Switch to ${option.label} instead.`, context: entry.context }, replaces, target)
    return work({ kind: 'answer', jobId: entry.origin.jobId, optionId }, target)
  }

  /** A failed pick (409, 422, network) leaves the card as it was: the option is only kept once the request went through. */
  function revertPick(entryId: string, optionId: string, previous: string | undefined) {
    setChat((old) => old.map((item) => item.kind === 'choice' && item.id === entryId && item.picked === optionId ? { ...item, picked: previous } : item))
  }

  function pickChoice(entryId: string, optionId: string) {
    const entry = chat.find((item) => item.kind === 'choice' && item.id === entryId)
    if (doingWork.current || entry?.kind !== 'choice' || (entry.picked === optionId && entry.card)) return
    setChat((old) => old.map((item) => item.kind === 'choice' && item.id === entryId ? { ...item, picked: optionId } : item))
    void requestPick({ ...entry, picked: optionId }, optionId).then((done) => { if (!done) revertPick(entryId, optionId, entry.picked) })
  }

  /** The saved Discord poll: picking an option starts a choice in the thread. Votes do not change. */
  function pickPoll(summary: SavedSummary, optionId: string) {
    if (!view || !summary.poll || doingWork.current) return
    const days = dateRange(view.trip.firstDate, view.trip.lastDate)
    const snapshot = view
    const entry: Extract<ChatEntry, { kind: 'choice' }> = {
      kind: 'choice', id: `poll-${summary.id}-${actionKey()}`, question: summary.poll.question, picked: optionId,
      note: 'Saved poll from Discord · Picking an option previews a change. It does not change the votes.',
      origin: { kind: 'poll', summaryId: summary.id, pollId: summary.poll.id }, context: planContext(days[1] ?? days[0], !!days[1]),
      options: summary.poll.options.map((option) => ({ id: option.id, label: option.label, detail: votesLine(option.voterIds, snapshot) })),
    }
    setChat((old) => [...old, entry])
    void requestPick(entry, optionId).then((done) => { if (!done) revertPick(entry.id, optionId, undefined) })
  }

  /** A decided proposal: remember its status and show Applied / Kept on its chat card, wherever the decision was made. */
  function recordDecision(id: string, action: 'apply' | 'reject', version: number) {
    const outcome = { kind: action === 'apply' ? 'applied' : 'kept', version } as const
    setStatuses((old) => ({ ...old, [id]: action === 'apply' ? 'accepted' : 'rejected' }))
    setChat((old) => old.map((entry) => entry.kind !== undefined && entry.card?.proposal.id === id ? { ...entry, card: { ...entry.card, outcome } } : entry))
  }

  /** Apply / Keep original on a chat card. Apply lands on Trip on the changed day; Keep original stays in chat with a note. */
  function decideInChat(card: ProposalCard, action: 'apply' | 'reject') {
    const id = card.proposal.id
    const version = card.proposal.base.planVersion + (action === 'apply' ? 1 : 0)
    void command({ kind: 'decide', proposalId: id, action }, async () => {
      recordDecision(id, action, version)
      if (action === 'apply') {
        setStack([])
        setTab('trip')
        setTripMode('list')
        setDate(firstChangedDate(card.proposal.preview, card.before) ?? date)
      } else setChat((old) => [...old, { role: 'waymark', text: `Kept the original itinerary. It stays at v${version}.` }])
    })
  }

  const segment = screen?.kind === 'transport' ? screen.segment : null
  const from = segment?.from
  const to = segment?.to
  const version = view?.accepted?.version
  const loadRoutes = useCallback((modes: Mode[]) => {
    if (!from || !to || !version) return Promise.resolve([])
    return client.routes(tripId, version, from, to, modes)
  }, [client, tripId, version, from, to])

  const showPlace = (id: string) => push({ kind: 'place', id })
  const showProposal = (id: string) => push({ kind: 'proposal', id })
  const secureExternal = (url: string) => void launchSafeLink(url, (message) => setFailure({ message }))

  function titleFor(snapshot: TripView) {
    if (screen?.kind === 'memory') return 'Trip memory'
    if (screen?.kind === 'proposal') return 'Review proposal'
    if (screen?.kind === 'transport') return 'Transport'
    // Place.dc.html: the back chevron only; the name is shown once, in the page.
    if (screen?.kind === 'place') return ''
    if (tab === 'chat') return 'AI assistant'
    if (tab === 'map') return 'Saved places'
    if (tab === 'trip') return 'Itinerary'
    return snapshot.trip.name
  }

  function renderScreen(snapshot: TripView, actor: string) {
    const accepted = snapshot.accepted
    if (screen?.kind === 'memory') return <MemoryScreen view={snapshot} busy={busy} onPlace={showPlace} onRetry={features.reanalyze ? (sourceId) => work({ kind: 'retry_import', sourceId }) : undefined} onExternal={secureExternal}
      onResolve={features.placeLookup ? (candidateId, placeId) => void command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'resolve', candidateId, placeId } }) : undefined}
      onSearch={(query) => client.search(tripId, query)}
      onEditNote={(summaryId, noteId, text) => void command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'edit_note', summaryId, noteId, text } })} />
    // Place details: a pushed page (from Trip, Memory, proposals) or the in-place sheet over the Map.
    const excludePlace = (id: string, onDone?: () => Promise<void>) => void command({
      kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'exclude', candidateId: id },
    }, onDone)
    const placeDetails = (entry: TripView['memory']['candidates'][number], sheet?: { onCollapse(): void; onClose(): void }) => <PlaceScreen key={entry.id} view={snapshot}
      candidate={entry} actor={actor} busy={busy} resolveAvailable={features.placeLookup} onEdit={(edit) => void command({
        kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit,
      })} onPlan={(slot) => plan({ kind: 'manual', changes: [{ kind: 'add_stop', candidateId: entry.id, ...slot }] })}
      onSearch={(query) => client.search(tripId, query)} onExternal={secureExternal} {...sheet}
      onRemove={() => excludePlace(entry.id, sheet ? undefined : async () => back())}
      onOpenDay={(day) => { setStack([]); setTab('trip'); setDate(day) }} />
    if (screen?.kind === 'place') {
      const entry = snapshot.memory.candidates.find((candidate) => candidate.id === screen.id)
      if (!entry) return <Page><Copy>This place is no longer in the trip memory.</Copy></Page>
      return placeDetails(entry)
    }
    if (screen?.kind === 'proposal') {
      if (!proposal || proposal.id !== screen.id) return <Page><Copy muted>{failure ? 'This proposal could not be loaded.' : 'Opening proposal…'}</Copy></Page>
      const decide = (action: 'apply' | 'reject') => void command({ kind: 'decide', proposalId: screen.id, action }, async (next) => {
        recordDecision(screen.id, action, next.accepted?.version ?? proposal.base.planVersion + (action === 'apply' ? 1 : 0))
        loadedProposal(await client.proposal(tripId, screen.id))
        if (action === 'apply') {
          // Applied: clear the stack and land on Trip, on the first day the proposal changed.
          setStack([])
          setTab('trip')
          setTripMode('list')
          setDate(proposal.preview.days.find((day) => JSON.stringify(day) !== JSON.stringify(accepted?.itinerary.days.find((old) => old.date === day.date)))?.date ?? date)
        } else {
          // Kept original: pop the proposal and return to wherever it was opened from.
          setStack((current) => current.filter((entry) => !(entry.kind === 'proposal' && entry.id === screen.id)))
        }
      })
      return <ProposalScreen key={proposal.id} proposal={proposal} view={snapshot} busy={busy} onPlace={showPlace}
        onApply={() => decide('apply')} onReject={() => decide('reject')} onEdit={features.planning ? () => {
          selectTab('chat')
          setContext(null)
          setClarify(null)
          setEditing(proposal.id)
          setChat((old) => [...old, { role: 'waymark', text: `What should change in proposal ${proposal.id}?` }])
        } : undefined} />
    }
    if (screen?.kind === 'transport') return <TransportScreen key={`${screen.segment.from}/${screen.segment.to}`} segment={screen.segment}
      busy={busy} onLoad={loadRoutes} onUse={(option) => plan({ kind: 'manual', changes: [{
        kind: 'choose_route', fromStopId: screen.segment.from, toStopId: screen.segment.to, optionId: option.id,
      }] })} onBack={back} onExternal={secureExternal} />
    if (tab === 'map') return <MapScreen view={snapshot} busy={busy} onPlace={showPlace} onAsk={features.planning ? (text) => askFrom(date, 'Map', text) : undefined}
      onRemove={(id) => excludePlace(id)} selection={mapSelection} onSelection={setMapSelection}
      renderDetails={(id, sheet) => {
        const entry = snapshot.memory.candidates.find((candidate) => candidate.id === id)
        return entry ? placeDetails(entry, sheet) : null
      }} />
    if (tab === 'trip') return <TripScreen view={snapshot} date={date} onDate={setDate} mode={tripMode} onMode={setTripMode} actor={actor} busy={busy} onPlace={showPlace}
      onTransport={features.routes ? (value) => push({ kind: 'transport', segment: value }) : undefined} onAsk={features.planning ? (value, text, window) => askFrom(value, 'Trip', text, window) : undefined} onProposal={showProposal}
      onConfirm={() => { if (accepted) void command({ kind: accepted.confirmedBy.includes(actor) ? 'unconfirm' : 'confirm', planVersion: accepted.version }) }}
      // Inline Apply / Keep original on the Trip bar (#6): stay on Trip, on this day.
      onDecide={(proposalId, action) => void command({ kind: 'decide', proposalId, action }, async (next) => {
        recordDecision(proposalId, action, next.accepted?.version ?? (view?.accepted?.version ?? 0) + (action === 'apply' ? 1 : 0))
      })}
      // Edit mode (T5): the day's edits as one manual plan; the preview opens when it is ready.
      onManual={(changes) => plan({ kind: 'manual', changes })} onMap={() => selectTab('map')} />
    if (tab === 'manage') return <ManageScreen view={snapshot} actor={actor} busy={busy} preview={preview} onMemory={() => push({ kind: 'memory' })}
      onPause={() => void command({ kind: 'pause' })} onResume={() => void command({ kind: 'collect', scope: { mode: 'from_now' } })}
      onConnect={onConnectPreview} onSignIn={onSignIn} onExit={onDisconnect} exitLabel={disconnectLabel} onResetDemo={onResetDemo}
      connection={connectionLabel}
      onSwitchTrip={trips.length > 1 || !preview ? () => setTripPicker(true) : undefined}
      onShare={features.invite ? () => void task(async () => {
        const invitation = `${publicServerUrl(serverUrl)}/trips/${encodeURIComponent(tripId)}?join=1`
        if (Platform.OS === 'web') await navigator.clipboard.writeText(invitation)
        else await Share.share({ message: `Join ${snapshot.trip.name} in Waymark: ${invitation}` })
      }, 'Preparing invitation…', false) : undefined}
      onExport={() => {
        if (accepted) void task(async () => shareCalendar(await client.calendar(tripId, accepted.version), `waymark-v${accepted.version}.ics`), 'Preparing calendar…')
      }} />
    return <ChatScreen offline={preview} planning={features.planning} context={context} view={snapshot} busy={busy} conversation={chat} clarify={clarify}
      working={working} statuses={statuses} draft={chatDraft} onDraftTaken={() => setChatDraft('')} onSend={(text) => sendChat(text)} onPick={pickChoice} onPoll={pickPoll}
      onDecide={decideInChat} onReview={showProposal} onResetContext={() => setContext(null)} onMemory={() => push({ kind: 'memory' })} />
  }

  // The content area replays a short transition whenever what it shows changes: a screen slides in from the right on push,
  // from the left on back, and rises slightly on a tab switch. The children stay mounted, only their paint is animated.
  const contentKey = creating ? 'create' : initial ? 'initial' : tripPicker ? 'picker'
    : `${tab}:${stack.map((entry) => `${entry.kind}.${'id' in entry ? entry.id : entry.kind === 'transport' ? `${entry.segment.from}/${entry.segment.to}` : ''}`).join('/')}`
  const flow = useRef({ key: contentKey, depth: stack.length, move: 'tab' as 'tab' | 'push' | 'pop' })
  if (flow.current.key !== contentKey) {
    flow.current = { key: contentKey, depth: stack.length, move: stack.length > flow.current.depth ? 'push' : stack.length < flow.current.depth ? 'pop' : 'tab' }
  }
  const move = flow.current.move

  // Wide screens (web, 1024px+): the sidebar replaces the TabBar and the main area is not capped at the phone column. Pushed screens and the
  // chat header share the content width; the banners sit at the top of the main area.
  // Trip memory lays its two columns out in a wider 1100px block, so its header follows that width to stay aligned.
  const contentRail = !isWide ? common.rail : screen?.kind === 'memory' ? { ...wideContentRail, maxWidth: 1100, paddingHorizontal: 16 } : wideContentRail
  const banner = isWide ? wideBanner : [common.rail, { paddingHorizontal: 16 }]
  return <View style={{ flex: 1, flexDirection: isWide ? 'row' : 'column' }}>
    {isWide && view ? <Sidebar tabs={tabs} active={tab} onSelect={selectTab}
      tripName={view.trip.name} tripDates={`${formatDate(view.trip.firstDate)} – ${formatDate(view.trip.lastDate)}`}
      onSwitchTrip={trips.length > 1 || !preview ? () => { setCreating(null); setTripPicker(true) } : undefined}
      connection={connectionLabel} offline={preview} onExit={onDisconnect} exitLabel={disconnectLabel} /> : null}
    <View style={{ flex: 1, minWidth: 0 }}>
    {creating ? <View style={common.rail}><ScreenHeader title="New trip" onBack={leaveCreate} backLabel="Cancel" /></View>
      : screen && view ? screen.kind === 'transport' ? null /* Transport draws its own back + filter bar (Transit.dc.html). */
      : <View style={contentRail}><ScreenHeader title={titleFor(view)} onBack={back} /></View>
      // Trip draws its own day switcher as the header (Trip.dc.html).
      : view && !tripPicker && tab === 'trip' ? null
      // Map and Manage draw their own top bar / title (Map.dc.html, Manage.dc.html).
      : view && !tripPicker && (tab === 'map' || tab === 'manage') ? null
      // AI Chat header (#1): "AI assistant", teal dot + "Waymark · #channel", Trip memory pill.
      : view && !tripPicker && tab === 'chat' ? <View style={contentRail}><ChatHeader channel={view.trip.channelName ?? view.trip.channelId}
        note={testConnection ? 'Test server' : undefined} onMemory={() => push({ kind: 'memory' })} /></View>
      : <View style={[common.rail, { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1, borderColor: p.line }]}>
        <View style={[common.between, { alignItems: 'flex-start' }]}>
          <View style={common.grow}>
            <Title size={24}>{view ? titleFor(view) : 'Waymark'}</Title>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <StatusDot color={preview ? p.muted : p.teal} />
              <Meta>{view && tab !== 'manage' ? `${view.trip.name} · ${connectionLabel}` : `Waymark · ${connectionLabel}`}</Meta>
            </View>
          </View>
          {!!view && tab === 'manage' && trips.length > 1 && <Button label="Switch trip" height={36} onPress={() => setTripPicker(true)} />}
        </View>
      </View>}
    {failure && <FadeIn key={failure.message} y={-6} duration={180} style={[banner, { paddingTop: 8, gap: 4 }]}>
      <ErrorText message={failure.message} />
      <View style={common.row}>
        {failure.retry && <Button label="Retry" kind="quiet" onPress={failure.retry} disabled={busy} />}
        {view && <Button label="Dismiss" kind="quiet" onPress={() => setFailure(null)} />}
      </View>
    </FadeIn>}
    {!!status && !(working && tab === 'chat' && !screen) && <FadeIn accessibilityLiveRegion="polite" y={-4} duration={180} style={[banner, { paddingTop: 7 }]}><Meta>{status}</Meta></FadeIn>}
    <FadeIn replayKey={contentKey} x={move === 'push' ? 36 : move === 'pop' ? -24 : 0} y={move === 'tab' ? 8 : 0} style={{ flex: 1 }}>
    {initial ? <Page><Copy muted>Opening your trips…</Copy></Page>
      : creating ? <CreateTripScreen target={creating} onCreate={createTrip} onCancel={leaveCreate} />
      : tripPicker && view ? <Page>
        <Heading>Your trips</Heading>
        {trips.map((trip) => <Button key={trip.id} label={trip.name} onPress={() => void task(async () => openTrip(await client.view(trip.id)), 'Opening trip…')} selected={trip.id === tripId} />)}
        {!preview && <Button label="New trip…" icon="plus" onPress={startNewTrip} />}
        {newTripHelp && <FadeIn y={6}><Panel>
          <Heading size={16}>Start a trip from Discord</Heading>
          <Copy muted>A trip belongs to a Discord channel. Mention @Waymark in the channel you plan in, then tap Open in app on its reply. That opens this form with the channel filled in.</Copy>
        </Panel></FadeIn>}
        <Button label="Cancel" kind="quiet" onPress={() => { setTripPicker(false); setNewTripHelp(false) }} />
      </Page>
      : view && member ? renderScreen(view, member.id)
        : <Page>
          {!failure && <Panel><Heading>No trips yet</Heading><Copy muted>Open an invitation to join a trip from your Discord channel. To start a new one, mention @Waymark in the channel and tap Open in app on its reply.</Copy></Panel>}
          {onDisconnect && <Button label={disconnectLabel ?? 'Disconnect test session'} onPress={onDisconnect} />}
          {onSignIn && <Button label="Sign in with Discord" onPress={onSignIn} />}
          {onConnectPreview && <Button label="Connect to test server" onPress={onConnectPreview} />}
        </Page>}
    </FadeIn>
    </View>
    {isWide ? null : view ? <TabBar tabs={tabs} active={tab} onSelect={selectTab} /> : <BottomInset />}
  </View>
}

const wideContentRail = { flexShrink: 0, width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 8 } as const
const wideBanner = { flexShrink: 0, width: '100%', paddingHorizontal: 24, alignItems: 'flex-start' } as const

// The server this build talks to: EXPO_PUBLIC_API_URL, or the public address links open on (EXPO_PUBLIC_WAYMARK_URL).
const address = process.env.EXPO_PUBLIC_API_URL || process.env.EXPO_PUBLIC_WAYMARK_URL || ''
const allowTestSession = __DEV__ || process.env.EXPO_PUBLIC_ALLOW_TEST_SESSION === '1'
// Discord sends the browser back to waymark://auth/callback, which only a phone can receive.
const canSignIn = Platform.OS !== 'web' && !!address

const signInMessages: Partial<Record<LoginOutcome['kind'], string>> = {
  denied: 'Discord sign-in was cancelled. Sign in to open your trips.',
  cancelled: 'The sign-in page was closed before it finished. Try again.',
}

export default function App() {
  const [demo, setDemo] = useState(() => createDemoClient())
  const [instance, setInstance] = useState(0)
  const [connecting, setConnecting] = useState(false)
  const [connection, setConnection] = useState<{ client: WaymarkClient; origin: string } | null>(null)
  const [session, setSession] = useState<StoredSession | null>(null)
  /** The saved session and link have been read: until then nothing is shown, so a signed-in person never sees the sign-in page. */
  const [ready, setReady] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [notice, setNotice] = useState('')
  /** The person chose the offline demo instead of signing in. */
  const [skipSignIn, setSkipSignIn] = useState(false)
  const [link, setLink] = useState<{ url: string } | null>(null)
  const openedLink = useRef(false)
  const sessionRef = useRef<StoredSession | null>(null)
  sessionRef.current = session
  const trusted = useMemo(() => [
    Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : null, connection?.origin, session?.origin, address,
  ], [connection, session])
  const destination = useMemo(() => readDestination(link?.url ?? null, trusted), [link, trusted])
  const trustedRef = useRef(trusted)
  trustedRef.current = trusted

  const applyOutcome = useCallback((outcome: LoginOutcome) => {
    if (outcome.kind === 'ignored') return
    setSigningIn(false)
    if (outcome.kind === 'signed-in') {
      setSession(outcome.session)
      setNotice('')
    } else if (!sessionRef.current) {
      setNotice(outcome.kind === 'failed' ? outcome.message : signInMessages[outcome.kind] ?? '')
    }
  }, [])

  // Startup: the saved session (if still valid) and the link that was waiting for a sign-in.
  useEffect(() => {
    let active = true
    void (async () => {
      const [saved, pendingLink] = await Promise.all([loadSession(deviceStore, Date.now()), loadPendingLink(deviceStore)])
      if (!active) return
      if (saved) setSession(saved)
      if (pendingLink && !openedLink.current && readDestination(pendingLink, trustedRef.current)) {
        openedLink.current = true
        setLink({ url: pendingLink })
      }
      setReady(true)
    })()
    return () => { active = false }
  }, [])

  // Links: a trip or proposal to open (kept until it has been opened), or the return from the sign-in browser.
  useEffect(() => {
    let active = true
    const receive = (url: string) => {
      const target = readLink(url, trustedRef.current)
      if (!target) return
      if (target.kind === 'auth') {
        void finishLogin(loginDeps, url).then((outcome) => { if (active) applyOutcome(outcome) })
        return
      }
      openedLink.current = true
      void savePendingLink(deviceStore, url)
      setLink({ url })
    }
    const listener = Linking.addEventListener('url', (event) => receive(event.url))
    void Linking.getInitialURL().then((url) => { if (active && url && (!openedLink.current || readLink(url)?.kind === 'auth')) receive(url) }, () => undefined)
    return () => { active = false; listener.remove() }
  }, [applyOutcome])

  // The session ends on its own clock: sign out when it does, so the next request is not the first to find out.
  useEffect(() => {
    if (!session) return
    const wait = Date.parse(session.expiresAt) - Date.now()
    const timer = setTimeout(() => expire('Your session ended. Sign in again.'), Math.min(Math.max(wait, 0), 2 ** 31 - 1))
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])

  function expire(message: string) {
    setSession(null)
    setNotice(message)
    void clearSession(deviceStore)
  }

  const signedClient = useMemo(() => session ? createApiClient(session.origin, {
    accessToken: () => sessionValid(session, Date.now()) ? session.accessToken : null,
    onUnauthorized: (token) => { if (sessionRef.current?.accessToken === token) expire('Your session ended. Sign in again.') },
  }) : null, [session])

  function signIn() {
    setNotice('')
    setSigningIn(true)
    void beginLogin(loginDeps, address).then(applyOutcome)
  }

  function signOut() {
    const ending = session
    setSession(null)
    setNotice('')
    setSkipSignIn(true)
    void clearSession(deviceStore)
    if (ending) void revokeSession(ending)
  }

  function openedDestination() {
    void clearPendingLink(deviceStore)
  }

  if (!ready) return <Frame>{null}</Frame>
  if (connecting) return <Frame><ConnectPreview address={address} onClose={() => setConnecting(false)} onConnect={(client, origin) => {
    setConnecting(false)
    setConnection({ client, origin })
  }} /></Frame>
  if (connection) return <Waymark key="connected" testConnection client={connection.client} serverUrl={connection.origin} destination={destination}
    onOpened={openedDestination} onDisconnect={() => setConnection(null)} />
  if (session && signedClient) return <Waymark key={`signed-in-${session.accessToken.slice(-8)}`} client={signedClient} serverUrl={session.origin} destination={destination}
    onOpened={openedDestination} onDisconnect={signOut} disconnectLabel="Sign out" />
  if (canSignIn && !skipSignIn) return <Frame><SignIn origin={address} notice={notice} destination={destination} busy={signingIn} onSignIn={signIn}
    onDemo={() => setSkipSignIn(true)} onTestSession={allowTestSession ? () => setConnecting(true) : undefined} /></Frame>
  return <Waymark key={instance} client={demo} preview destination={destination} onConnectPreview={allowTestSession ? () => setConnecting(true) : undefined}
    onSignIn={canSignIn ? () => { setSkipSignIn(false); signIn() } : undefined}
    onResetDemo={(scenario) => { setDemo(createDemoClient('alex', scenario)); setInstance((value) => value + 1) }} />
}
