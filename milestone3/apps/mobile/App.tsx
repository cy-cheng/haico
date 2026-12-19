import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppState, BackHandler, Linking, Platform, Share, StatusBar, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context'
import type { ApplyPolicy, AsyncCommand, ExitCommand, Itinerary, Member, Mode, NewTrip, PlanContext, PlanRequest, PlanningOption, Proposal, StopIssue, SyncCommand, TravelMode, TripInfo, TripPatch, TripView } from '@waymark/contracts'
import { actionKey, createApiClient, inviteBase, RequestError, type Destination, type NewTripTarget, type WaymarkClient } from './src/platform/api'
import {
  beginLogin, beginWebLogin, clearPendingLink, clearSession, finishLogin, loadPendingLink, loadSession, msUntilExpiry, revokeSession, saveSession,
  savePendingLink, sessionValid, shouldPersistSlide, slideSession,
  type KeyValue, type LoginOutcome, type StoredSession,
} from './src/platform/auth'
import { resolveApiBase } from './src/platform/apiBase'
import { accessProblem, describeFailure, isConnectionFailure } from './src/platform/failure'
import { clearLastTrip, deviceTimeZone, initialDay, isPastTrip, loadLastTrip, orderTrips, pickInitialTrip, reviewCues, saveLastTrip, timeZoneNote, tripMeta } from './src/platform/trips'
import { createOfflineCache, syncLabel, type OfflineCache } from './src/platform/offline'
import { deviceCacheStorage } from './src/platform/cacheStorage'
import { featuresFor, noCapabilities, parseCapabilities, type Capabilities } from './src/platform/capabilities'
import { deviceStore, loginDeps } from './src/platform/native'
import { createDemoClient } from './src/platform/demo'
import { inviteLink, readDestination, readLink } from './src/platform/destination'
import type { SavedSummary } from '@waymark/contracts'
import { ChatHeader, ChatScreen, votesLine, type ChatContext, type ChatEntry, type ChatWorking, type Clarification, type ProposalCard } from './src/features/chat/ChatScreen'
import { firstChangedDate, wantsFullDraft } from './src/features/chat/diff'
import { editHint, withCurrentHints } from './src/features/chat/proposals'
import { baseOf, isStaleBase, sendOnLatest } from './src/features/chat/resend'
import { suggestCommand } from './src/features/suggest/suggestions'
import type { SuggestActions } from './src/features/suggest/SuggestUi'
import { dateFromText, dayContext, dayLabel, dayOptions, pollInstruction, pollTarget, quickPrompts, windowLabel, type QuickPrompt, type Window } from './src/features/chat/prompts'
import { CreateTripScreen } from './src/features/manage/CreateTripScreen'
import { ManageScreen } from './src/features/manage/ManageScreen'
import { MemoryScreen } from './src/features/memory/MemoryScreen'
import { launchSafeLink, MapScreen, PlaceScreen, type MapSelection } from './src/features/map/places'
import { Button, common, Copy, dateRange, ErrorText, formatDate, Heading, Meta, Notice, font, p, Page, Panel, PillLink, shareCalendar, StatusDot, Title, useWaymarkFonts } from './src/ui/primitives'
import { ScreenHeader, Sidebar, TabBar, type TabItem } from './src/ui/nav'
import { ConfirmProvider, useConfirm } from './src/ui/confirm'
import { TripPicker } from './src/ui/TripPicker'
import { useWide, wide } from './src/ui/layout'
import { FadeIn } from './src/ui/motion'
import { ConnectPreview, SignIn } from './src/ui/session'
import { ArchivedBanner, OfflineBanner, TimeZoneStrip } from './src/ui/status'
import { ProposalScreen, TransportScreen, TripScreen, type Segment } from './src/features/trip/TripScreen'
import { HistoryScreen, VersionScreen } from './src/features/trip/HistoryScreen'
import { restoreFailure } from './src/features/trip/decisions'
import { legOf } from './src/features/trip/travel-modes'
import { applyPolicyOf, archivedReason, decideAccess, isArchived, isOrganizer, personLabel, roleFailure } from './src/features/trip/people'
import { afterExit, deleteNameMatches, exitNotice, lostTrip, type ExitKind } from './src/features/manage/exit'
import {
  buildThread, chatForCache, chatFromCache, chatIsBehind, claimedJobs, earlierCursor, emptyChat, latestId, mergeNewest, mergeOlder, openClarification, pendingEchoes, proposalIdsOf,
  type Echo, type SharedChat,
} from './src/features/chat/shared'

type Tab = 'chat' | 'map' | 'trip' | 'manage'
const tabs: readonly TabItem<Tab>[] = [
  { id: 'chat', label: 'AI Chat', icon: 'sparkle' }, { id: 'map', label: 'Map', icon: 'map' },
  { id: 'trip', label: 'Trip', icon: 'trip' }, { id: 'manage', label: 'Manage', icon: 'manage' },
]
type Screen = { kind: 'memory' } | { kind: 'place'; id: string } | { kind: 'proposal'; id: string } | { kind: 'transport'; segment: Segment } | { kind: 'history' } | { kind: 'version'; n: number }
type PreviewScenario = Parameters<typeof createDemoClient>[1]
/** A problem shown above the screen: what happened, what to do about it, and how to try again when trying again can help. */
type Failure = { message: string; hint?: string; retry?: () => void }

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
  /** Where the last-opened trip is remembered, so the next start opens it. Left out for the offline demo and test connections. */
  store?: KeyValue
  /** Where the last trip list and trips read from the server are kept, so a trip can be read without a connection. Left out for the offline demo and test connections. */
  cache?: OfflineCache | null
  onResetDemo?: (scenario: PreviewScenario) => void
}

export function Waymark(props: WaymarkProps) {
  // The TabBar pads itself for the bottom inset (so its white background reaches the home indicator).
  return <Frame edges={['top', 'left', 'right']}><TripWorkspace {...props} /></Frame>
}

/** App frame: safe area, status bar and the design fonts, which load before the first screen renders. */
function Frame({ children, edges }: { children: ReactNode; edges?: Edge[] }) {
  const fontsReady = useWaymarkFonts()
  // The confirmation dialog sits over everything below, so any screen can ask before a destructive action (see ui/confirm.tsx).
  return <SafeAreaProvider>
    <ConfirmProvider>
      <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: p.bg }}>
        <StatusBar barStyle="dark-content" backgroundColor={p.bg} />
        {fontsReady ? children : null}
      </SafeAreaView>
    </ConfirmProvider>
  </SafeAreaProvider>
}

function BottomInset() {
  return <View style={{ height: useSafeAreaInsets().bottom }} />
}

function TripWorkspace({ client, destination, serverUrl, preview = false, testConnection = false, onConnectPreview, onSignIn, onDisconnect, disconnectLabel, onOpened, onResetDemo, store, cache }: WaymarkProps) {
  const isWide = useWide()
  const confirm = useConfirm()
  const [tab, setTab] = useState<Tab>('chat')
  const [stack, setStack] = useState<Screen[]>([])
  const [member, setMember] = useState<Member | null>(null)
  /** What the server can do. Unknown until the first load finishes; the offline demo does everything. */
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null)
  const [trips, setTrips] = useState<TripInfo[]>([])
  const tripsRef = useRef(trips)
  tripsRef.current = trips
  const [tripId, setTripId] = useState('')
  const [tripPicker, setTripPicker] = useState(false)
  /** The list is being re-read as the picker opens, and whether that failed. */
  const [pickerList, setPickerList] = useState<{ loading: boolean; error: string }>({ loading: false, error: '' })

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
  /** The person picked a day themselves (Trip's day switcher, Apply landing on a day), as opposed to the first-day default. */
  const [dateChosen, setDateChosen] = useState(false)
  // When the trip's dates change (an edit here, or another member's edit arriving by polling), keep the selected day's
  // position in the trip: Day 2 stays Day 2 after a whole-trip move, and a day that no longer exists falls back to the
  // nearest one. Without this the Trip tab showed a date outside the trip, with no stops and a world-wide map.
  const shownTrip = useRef<{ id: string; firstDate: string } | null>(null)
  useEffect(() => {
    if (!view) return
    const { id, firstDate, lastDate } = view.trip
    const before = shownTrip.current
    shownTrip.current = { id, firstDate }
    if (!date || before?.id !== id) return
    const days = dateRange(firstDate, lastDate)
    if (days.includes(date)) return
    const index = before ? dateRange(before.firstDate, date).length - 1 : 0
    setDate(days[Math.max(0, Math.min(days.length - 1, index))] ?? firstDate)
  }, [view, date])
  const [refreshing, setRefreshing] = useState(false)
  /** The server cannot be reached: what is on screen is the last copy read from it (from the device's cache, or from earlier in this session), and nothing can be changed. */
  const [disconnected, setDisconnected] = useState(false)
  const disconnectedRef = useRef(false)
  disconnectedRef.current = disconnected
  /** When the trip on screen was last read from the server (or saved on the device, for a copy opened offline). */
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  // Trip's map/list view lives here so it survives pushing a proposal / place screen and popping back.
  const [tripMode, setTripMode] = useState<'map' | 'list'>('map')
  const [failure, setFailure] = useState<Failure | null>(null)
  /** Why the server refused the last manual change (INFEASIBLE), stop by stop: the Trip tab marks the rows of the edit draft with it. */
  const [issues, setIssues] = useState<StopIssue[] | null>(null)
  /** The error of the last failed task, for screens that word a refusal themselves (restoring a version). */
  const lastError = useRef<unknown>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [initial, setInitial] = useState(true)
  const [boot, setBoot] = useState(0)
  /** The invite link that opened the app does not work (wrong, missing or replaced token). */
  const [invalidInvite, setInvalidInvite] = useState(false)
  /** What happened to the trip that is gone (left, removed, deleted): shown until dismissed, on the next trip or the empty state. */
  const [notice, setNotice] = useState('')
  const losing = useRef(false)
  // The place open on the Map tab, kept here so it is still open after a pushed screen (proposal) is popped.
  const [mapSelection, setMapSelection] = useState<MapSelection>({ id: null, level: 'mini' })
  const active = useRef(true)
  const doingWork = useRef(false)
  const viewSequence = useRef(0)
  /** The conversation kept on this device: all of it in the offline demo; on a server only what has no entry there (saved-poll questions, notes). */
  const [chat, setChat] = useState<ChatEntry[]>([])
  /** The trip's shared AI chat as read from the server (not used by the offline demo), the viewer's messages still on their way, and the picks not yet recorded. */
  const [shared, setShared] = useState<SharedChat>(emptyChat)
  const sharedRef = useRef(shared)
  sharedRef.current = shared
  const [chatNet, setChatNet] = useState({ loading: false, error: '', earlier: false })
  const [echoes, setEchoes] = useState<Echo[]>([])
  const [picks, setPicks] = useState<Record<string, string>>({})
  /** Proposals the shared thread refers to (read on demand), the itinerary each decided one was planned against, and those that could not be read. */
  const [proposalMap, setProposalMap] = useState<Record<string, Proposal>>({})
  const [baseMap, setBaseMap] = useState<Record<number, Itinerary | null>>({})
  const [unreadable, setUnreadable] = useState<ReadonlySet<string>>(new Set())
  const inflight = useRef(new Set<string>())
  const [clarify, setClarify] = useState<Clarification | null>(null)
  const [context, setContext] = useState<ChatContext | null>(null)
  // The transport filter last chosen on a leg, shared by every leg for this session (null: each leg starts from the trip's own mode).
  const [editing, setEditing] = useState('')
  // Changing a proposal with AI ends with that proposal: once it is applied, kept or replaced, later messages are new requests.
  useEffect(() => { if (editing && view && !view.pending.some((entry) => entry.id === editing)) setEditing('') }, [view, editing])
  /** Text typed while a request was running: handed to the chat composer instead of being dropped. */
  const [chatDraft, setChatDraft] = useState('')
  const [working, setWorking] = useState<ChatWorking | null>(null)
  const connectionLabel = preview ? 'Offline demo' : testConnection ? 'Test server' : 'Connected'
  const offlineNotice = 'You are offline. Changes, chat and place search wait until the connection is back.'
  /** Read-only: the trip is a saved copy. The offline demo never is. */
  const readOnly = disconnected && !preview
  /** An archived trip is read only too (everything but unarchive, delete and leave). */
  const archived = isArchived(view)
  /** Why changes are off, in the words the disabled controls show; undefined when the trip can be changed. */
  const writeBlock = readOnly ? offlineNotice : archived ? archivedReason : undefined
  const locked = busy || !!writeBlock
  const shownConnection = readOnly ? 'Offline · saved copy' : connectionLabel
  const viewRef = useRef(view)
  viewRef.current = view
  const dateChosenRef = useRef(dateChosen)
  dateChosenRef.current = dateChosen
  const screen = stack.at(-1)
  const invitesOn = inviteBase(serverUrl, testConnection)
  const features = featuresFor({
    capabilities, offline: preview, publicUrl: invitesOn,
    member: !!member && !!view?.members.some((entry) => entry.id === member.id),
  })
  const shownProposalId = screen?.kind === 'proposal' ? screen.id : ''
  const requestedTripId = destination && 'tripId' in destination ? destination.tripId : undefined
  const requestedProposalId = destination && 'tripId' in destination ? destination.proposalId : undefined
  const requestedJoin = destination && 'tripId' in destination ? destination.join : undefined
  const requestedInvite = destination && 'tripId' in destination ? destination.invite : undefined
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

  /** A fresh read from the server is on screen: remember it on the device, and note that the server answered. */
  const remember = useCallback((snapshot: TripView) => {
    setDisconnected(false)
    setSyncedAt(Date.now())
    // The list's own copy of this trip (the picker, the sidebar) follows what the trip says now: its name, dates, member count and archived state.
    const { name, firstDate, lastDate, timezone, archived } = snapshot.trip
    const count = snapshot.members.length
    setTrips((old) => old.some((entry) => entry.id === snapshot.trip.id && (entry.name !== name || entry.firstDate !== firstDate || entry.lastDate !== lastDate
      || entry.timezone !== timezone || !!entry.archived !== !!archived || entry.memberCount !== count))
      ? orderTrips(old.map((entry) => entry.id === snapshot.trip.id ? { ...entry, name, firstDate, lastDate, timezone, memberCount: count, ...(archived ? { archived } : { archived: undefined }) } : entry), Date.now())
      : old)
    if (cache) void cache.saveView(snapshot)
  }, [cache])

  /** `savedAt` marks a copy from the device's cache (opened without a connection): it is shown read-only until the server answers. */
  function openTrip(snapshot: TripView, proposalId?: string, savedAt?: number) {
    ++viewSequence.current
    setTripId(snapshot.trip.id)
    setView(snapshot)
    // Today when the trip is on (in the trip's own zone), else the first day. A day the person picks stays picked (dateChosen).
    setDate(initialDay(snapshot.trip, Date.now()))
    setDateChosen(false)
    if (savedAt !== undefined) { setDisconnected(true); setSyncedAt(savedAt) } else remember(snapshot)
    if (store && !preview) void saveLastTrip(store, snapshot.trip.id)
    setStack(proposalId ? [{ kind: 'proposal', id: proposalId }] : [])
    if (proposalId) setTab('trip')
    setTripPicker(false)
    setCreating(null)
    setNewTripHelp(false)
    setProposal(null)
    setIssues(null)
    setStatuses({})
    setChat([])
    setShared(emptyChat)
    setChatNet({ loading: false, error: '', earlier: false })
    setEchoes([])
    setPicks({})
    setProposalMap({})
    setBaseMap({})
    setUnreadable(new Set())
    inflight.current.clear()
    setClarify(null)
    setContext(null)
    setEditing('')
    setStatus('')
    setInvalidInvite(false)
    // A trip opened without a connection brings its saved conversation too.
    if (savedAt !== undefined && cache && !preview) {
      void cache.loadChat(snapshot.trip.id).then((saved) => {
        const page = chatFromCache(saved)
        if (page && active.current && viewRef.current?.trip.id === snapshot.trip.id) setShared((old) => old.loaded ? old : page)
      })
    }
  }

  /** Who is signed in, their trips and what the server can do. The list is kept on the device for the next start without a connection. */
  const readList = useCallback(async () => {
    const [who, listed, abilities] = await Promise.all([client.me(), client.trips(), client.capabilities().catch(() => null)])
    const available = orderTrips(listed, Date.now())
    if (cache) void cache.saveList(who, available, abilities ?? undefined)
    return { who, available, abilities: abilities ?? noCapabilities }
  }, [client, cache])

  useEffect(() => {
    let live = true
    setInitial(true)
    setFailure(null)
    setView(null)
    setTripId('')
    setInvalidInvite(false)
    /** The trip being opened, so a refusal can name it and the picker can be offered. */
    let attempted: { id: string; list: TripInfo[] } | null = null
    /** No connection at start: the trip this launch would open, if the device has a copy of it. */
    async function openSavedCopy(err: unknown): Promise<boolean> {
      if (!cache || !isConnectionFailure(err) || requestedJoin) return false
      const last = !requestedTripId && store && !preview ? await loadLastTrip(store) : null
      const saved = await cache.load(requestedTripId || last || undefined)
      if (!live || !saved?.view) return false
      if (requestedTripId && saved.view.trip.id !== requestedTripId) return false
      setMember(saved.member)
      setCapabilities(parseCapabilities(saved.capabilities))
      setTrips(orderTrips(saved.trips, Date.now()))
      openTrip(saved.view, requestedProposalId, saved.viewSavedAt)
      return true
    }
    async function load() {
      let listing: Awaited<ReturnType<typeof readList>>
      try { listing = await readList() } catch (err) {
        if (await openSavedCopy(err)) return
        throw err
      }
      const { who, available, abilities } = listing
      if (!live) return
      setMember(who)
      setCapabilities(abilities)
      setTrips(available)
      // A create-trip link for a channel that already has one of your trips opens that trip. The offline demo has one trip and cannot create.
      const bound = requestedChannel ? available.find((entry) => entry.channelId === requestedChannel) : undefined
      const form: NewTripTarget | null = requestedChannel && !bound && !preview ? { channelId: requestedChannel, ...(requestedGuild && { guildId: requestedGuild }) } : null
      if (form) setKnownChannel(form)
      // A requested trip wins; else the trip last opened here (if it is still listed); else the first in the list.
      const last = !requestedTripId && !bound && store && !preview ? await loadLastTrip(store) : null
      if (!live) return
      const id = requestedTripId || bound?.id || pickInitialTrip(available, last)
      if (!id) {
        if (form) { setCreating(form); opened.current?.() }
        return
      }
      attempted = { id, list: available }
      const snapshot = requestedJoin && requestedTripId ? await client.join(id, requestedJoinKey, requestedInvite) : await client.view(id)
      if (live) {
        if (!available.some((entry) => entry.id === snapshot.trip.id)) setTrips(orderTrips([...available, snapshot.trip], Date.now()))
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
      const retry = () => setBoot((value) => value + 1)
      // A join link without the trip's current token (none, wrong, or replaced by the organizer) cannot work: say so plainly, keep the other trips reachable.
      if (err instanceof RequestError && err.detail.code === 'INVITE_INVALID') { setInvalidInvite(true); return }
      if (err instanceof RequestError && (err.status === 403 || err.status === 404) && attempted) {
        // The trip is listed but cannot be opened (access lost, or it is gone): say so, and keep the other trips reachable.
        const info = attempted.list.find((entry) => entry.id === attempted!.id)
        setFailure({ message: accessProblem(err, info), retry })
        return
      }
      const described = describeFailure(err)
      setFailure({ message: described.message, hint: described.hint, retry })
    })
      .finally(() => { if (live) setInitial(false) })
    return () => { live = false }
  }, [client, requestedTripId, requestedProposalId, requestedJoin, requestedInvite, requestedJoinKey, requestedChannel, requestedGuild, preview, boot, store, cache, readList])

  const refresh = useCallback(async (id: string) => {
    const generation = ++viewSequence.current
    const next = await client.view(id)
    if (active.current) {
      // The server answered. After a spell offline the list, the person and the server's abilities may be the saved ones: read them again.
      if (disconnectedRef.current) void readList().then(({ who, available, abilities }) => {
        if (!active.current) return
        setMember(who)
        setTrips(available)
        setCapabilities(abilities)
      }, () => undefined)
      if (viewSequence.current === generation) { setView(next); remember(next) } else setDisconnected(false)
    }
    return next
  }, [client, remember, readList])

  /**
   * The open trip answered 401, 403 or 404. A 401 is a sign-in problem. Otherwise the trip list says why: a trip that is no longer listed was
   * left, was taken away from this person (403) or was deleted (404), and the app moves on to the next trip; a trip still listed means the
   * Discord channel is the problem.
   */
  async function lostAccess(err: RequestError) {
    if (losing.current) return
    const id = viewRef.current?.trip.id ?? tripId
    if (err.status === 401) {
      ++viewSequence.current
      setView(null)
      setFailure({ message: err.message, retry: () => setBoot((value) => value + 1) })
      return
    }
    losing.current = true
    try {
      const info = tripsRef.current.find((entry) => entry.id === id) ?? viewRef.current?.trip
      const listed = await client.trips().catch(() => null)
      if (!active.current) return
      const kind = listed ? lostTrip(err.status, listed.some((entry) => entry.id === id)) : 'access'
      if (kind === 'access') {
        ++viewSequence.current
        setView(null)
        setFailure({ message: accessProblem(err, info), retry: () => setBoot((value) => value + 1) })
        return
      }
      await dropTrip(id, kind, info?.name ?? 'this trip', listed ?? undefined)
    } finally {
      losing.current = false
    }
  }

  /**
   * The person no longer has this trip (left it, was removed, or it was deleted): drop it from the list, forget its saved copy and the
   * "last trip" memory, and open the next trip, or the empty state when there is none.
   */
  async function dropTrip(id: string, kind: ExitKind, name: string, list: readonly TripInfo[] = tripsRef.current) {
    ++viewSequence.current
    const { trips: rest, nextId } = afterExit(list, id, Date.now())
    setTrips(rest)
    if (cache) void cache.forget(id)
    if (store && !preview) void loadLastTrip(store).then((last) => { if (last === id) return clearLastTrip(store) })
    setNotice(exitNotice(kind, name))
    setFailure(null)
    setTab('chat')
    setTripPicker(false)
    if (nextId) {
      try {
        const next = await client.view(nextId)
        if (active.current) openTrip(next)
        return
      } catch (err) {
        if (!active.current) return
        if (isConnectionFailure(err)) {
          const saved = cache ? await cache.loadView(nextId) : null
          if (saved && active.current) { openTrip(saved.view, undefined, saved.savedAt); return }
        }
        const described = describeFailure(err)
        setFailure({ message: described.message, hint: described.hint })
      }
    }
    setView(null)
    setTripId('')
    setStack([])
  }

  useEffect(() => {
    if (!tripId || preview) return
    let live = true
    const reload = () => {
      if (!live || doingWork.current || AppState.currentState === 'background') return
      void refresh(tripId).catch((err) => {
        if (live && isConnectionFailure(err)) setDisconnected(true)
        else if (live && err instanceof RequestError && (err.status === 401 || err.status === 403 || err.status === 404)) void lostAccess(err)
      })
    }
    const state = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return
      reload()
      // Back after a night in the background: a trip opened without a chosen day moves on to today.
      const open = viewRef.current
      if (open && !dateChosenRef.current) setDate(initialDay(open.trip, Date.now()))
    })
    const interval = setInterval(reload, 8_000)
    return () => { live = false; state.remove(); clearInterval(interval) }
  }, [tripId, preview, refresh]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!shownProposalId || !tripId) return
    let live = true
    setProposal(null)
    function load() {
      void client.proposal(tripId, shownProposalId).then((next) => { if (live) loadedProposal(next) })
        .catch((err) => {
          if (!live) return
          // Without a connection a waiting proposal is still in the saved trip.
          const saved = isConnectionFailure(err) ? viewRef.current?.pending.find((entry) => entry.id === shownProposalId) : undefined
          if (saved) { setDisconnected(true); loadedProposal(saved); return }
          setFailure({ message: messageOf(err), retry: load })
        })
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
    if (readOnly) throw new Error(offlineNotice)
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
  async function task(operation: () => Promise<void>, label = 'Working…', retryable = true, keepView = false): Promise<boolean> {
    if (doingWork.current || !active.current) return false
    doingWork.current = true
    ++viewSequence.current
    setBusy(true)
    setFailure(null)
    setIssues(null)
    lastError.current = null
    setStatus(label)
    try { await operation(); return true }
    catch (err) {
      if (!active.current) return false
      lastError.current = err
      if (err instanceof RequestError && err.detail.details?.issues?.length) setIssues(err.detail.details.issues)
      // The organizer-only refusal and a join refused for its invite token are answers to the request, not a lost trip.
      const refused = err instanceof RequestError && ['ORGANIZER_ONLY', 'INVITE_INVALID'].includes(err.detail.code)
      if (err instanceof RequestError && (err.status === 403 || err.status === 404) && !refused && !keepView && tripId && viewRef.current) {
        // The trip was taken away (removed, deleted) while it was open: the list says which.
        doingWork.current = false
        await lostAccess(err)
      } else if (err instanceof RequestError && (err.status === 401 || err.status === 403) && !refused) {
        // Switching to a trip that cannot be opened leaves the open one as it was.
        if (!keepView) setView(null)
        setFailure({ message: messageOf(err), hint: err.status === 401 ? describeFailure(err).hint : undefined, retry: () => setBoot((value) => value + 1) })
      } else {
        if (err instanceof RequestError && (err.status === 409 || refused) && tripId) {
          await refresh(tripId).catch(() => undefined)
          if (shownProposalId) await client.proposal(tripId, shownProposalId).then(loadedProposal).catch(() => undefined)
        }
        if (isConnectionFailure(err)) setDisconnected(true)
        const described = describeFailure(err)
        // Under the organizer-only apply policy the refusal says who can apply.
        const asked = roleFailure(err, viewRef.current, 'decide')
        const text = asked && applyPolicyOf(viewRef.current ?? { trip: {} as TripView['trip'] }) === 'organizer' ? { message: asked, hint: undefined, retryable: false } : described
        setFailure({ message: text.message, hint: text.hint, retry: retryable && text.retryable ? () => void task(operation, label, retryable, keepView) : undefined })
      }
      return false
    } finally {
      doingWork.current = false
      if (active.current) { setBusy(false); setStatus('') }
    }
  }

  /**
   * Changes are paused while the trip is a saved copy or archived: say so instead of sending a request that cannot arrive. Archiving and
   * unarchiving themselves (and leaving or deleting, which are not commands of this kind) are the exceptions on an archived trip.
   */
  function offlineBlock(kind?: string): boolean {
    if (readOnly) { setFailure({ message: offlineNotice }); return true }
    if (archived && kind !== 'unarchive_trip' && kind !== 'archive_trip') { setFailure({ message: archivedReason }); return true }
    return false
  }

  function command(cmd: SyncCommand, onDone?: (next: TripView) => Promise<void>) {
    if (offlineBlock(cmd.kind)) return Promise.resolve(false)
    const key = actionKey()
    return task(async () => {
      const next = await client.command(tripId, cmd, key)
      if (!active.current) return
      setView(next)
      remember(next)
      await onDone?.(next)
    }, cmd.kind === 'decide' ? 'Saving your decision…' : 'Saving…')
  }

  /** The same refusal the failure banner would show, as an Error for a form that shows it itself. */
  const refusalOf = (err: unknown) => new Error(roleFailure(err, viewRef.current, 'manage') ?? describeFailure(err).message)

  /** `leave_trip`: the person is out of the trip, so it leaves the list and the next trip opens. A refusal says what to do first. */
  async function leaveTrip() {
    if (readOnly) { offlineBlock(); return }
    const id = tripId
    const name = view?.trip.name ?? 'this trip'
    const key = actionKey()
    const left = await task(async () => {
      await client.command(id, { kind: 'leave_trip' } satisfies ExitCommand, key)
    }, 'Leaving the trip…', false)
    if (left && active.current) await dropTrip(id, 'left', name)
  }

  /** `delete_trip`: throws the server's refusal (a name that does not match, not the organizer) for the sheet to show. */
  async function deleteTrip(confirmName: string) {
    if (readOnly) throw new Error(offlineNotice)
    const id = tripId
    const name = view?.trip.name ?? 'this trip'
    if (!deleteNameMatches(confirmName, name)) throw new Error('Type the trip name exactly as it is written.')
    // The polling stays quiet meanwhile: a 404 for the trip about to be deleted is not news.
    doingWork.current = true
    try {
      await client.command(id, { kind: 'delete_trip', confirmName } satisfies ExitCommand, actionKey())
    } catch (err) {
      if (isConnectionFailure(err)) setDisconnected(true)
      throw refusalOf(err)
    } finally {
      doingWork.current = false
    }
    if (active.current) await dropTrip(id, 'deleted', name)
  }

  /** The organizer's controls: each is one command and answers with the updated trip. */
  const organizerCommand = (cmd: SyncCommand) => void command(cmd)
  const manageAccess = preview ? undefined : {
    onRemoveMember: (memberId: string) => organizerCommand({ kind: 'remove_member', memberId }),
    onTransfer: (memberId: string) => organizerCommand({ kind: 'transfer_organizer', memberId }),
    onRotateInvite: () => organizerCommand({ kind: 'rotate_invite' }),
    onApplyPolicy: (policy: ApplyPolicy) => organizerCommand({ kind: 'update_trip', applyPolicy: policy }),
    onArchive: () => organizerCommand({ kind: 'archive_trip' }),
    onUnarchive: () => organizerCommand({ kind: 'unarchive_trip' }),
    onLeave: () => void leaveTrip(),
    onDelete: deleteTrip,
  }

  // ---- The shared AI chat (not in the offline demo, which keeps its scripted conversation on the device) -------------------------------

  /** Whether this trip's chat comes from the server: a server that sends `chatRevision` has one. */
  const sharedOn = !preview && view?.chatRevision !== undefined

  /** Reads the newest entries and joins them to what is there. Quiet when it fails after the first read: the next change of `chatRevision` tries again. */
  const syncChat = useCallback(async (id: string) => {
    try {
      const page = await client.chat(id)
      if (!active.current || viewRef.current?.trip.id !== id) return
      const merged = mergeNewest(sharedRef.current, page)
      sharedRef.current = merged
      setShared(merged)
      setChatNet((old) => ({ ...old, loading: false, error: '' }))
      if (cache) void cache.saveChat(id, chatForCache(merged))
    } catch (err) {
      if (!active.current || viewRef.current?.trip.id !== id) return
      if (isConnectionFailure(err)) setDisconnected(true)
      setChatNet((old) => ({
        ...old, loading: false,
        error: sharedRef.current.loaded ? '' : isConnectionFailure(err) ? 'You are offline. The conversation will load when the connection is back.' : 'The conversation could not be loaded.',
      }))
    }
  }, [client, cache])

  const chatRevision = view?.chatRevision
  const viewedTrip = view?.trip.id
  useEffect(() => {
    if (!sharedOn || !viewedTrip || disconnected || !chatIsBehind(sharedRef.current, chatRevision)) return
    if (!sharedRef.current.loaded) setChatNet((old) => ({ ...old, loading: true, error: '' }))
    void syncChat(viewedTrip)
  }, [sharedOn, viewedTrip, chatRevision, disconnected, shared.loaded, syncChat])

  async function loadEarlier() {
    const cursor = earlierCursor(sharedRef.current)
    const id = viewRef.current?.trip.id
    if (!cursor || !id || chatNet.earlier) return
    setChatNet((old) => ({ ...old, earlier: true }))
    try {
      const page = await client.chat(id, { before: cursor })
      if (active.current && viewRef.current?.trip.id === id) setShared((old) => mergeOlder(old, page))
    } catch (err) {
      if (!active.current) return
      if (isConnectionFailure(err)) setDisconnected(true)
      setFailure({ message: describeFailure(err).message })
    } finally {
      if (active.current) setChatNet((old) => ({ ...old, earlier: false }))
    }
  }

  // The viewer's own messages shown at once are dropped as the server's entries for them arrive.
  useEffect(() => {
    if (!echoes.length || !member) return
    const left = pendingEchoes(echoes, shared.entries, member.id)
    if (left.length !== echoes.length) setEchoes(left)
  }, [shared.entries, echoes, member])

  // Proposals the thread points at are read once: those waiting for a decision come with the trip, the rest (applied, kept, out of date) one by one.
  const knownProposals = useMemo(() => {
    const known: Record<string, Proposal> = {}
    for (const entry of Object.values(proposalMap)) if (entry.status !== 'pending') known[entry.id] = entry
    for (const entry of view?.pending ?? []) known[entry.id] = entry
    return known
  }, [proposalMap, view?.pending])
  const threadProposals = useMemo(() => proposalIdsOf(shared.entries).slice(-12), [shared.entries])
  useEffect(() => {
    if (!sharedOn || !viewedTrip || disconnected) return
    for (const id of threadProposals) {
      if (knownProposals[id] || unreadable.has(id) || inflight.current.has(`p:${id}`)) continue
      inflight.current.add(`p:${id}`)
      client.proposal(viewedTrip, id).then((loaded) => {
        if (active.current && viewRef.current?.trip.id === viewedTrip) setProposalMap((old) => ({ ...old, [id]: loaded }))
      }, (err) => {
        if (active.current && !isConnectionFailure(err)) setUnreadable((old) => new Set(old).add(id))
      }).finally(() => inflight.current.delete(`p:${id}`))
    }
    // A decided proposal is shown against the version it was planned on.
    for (const entry of Object.values(knownProposals)) {
      const planned = entry.base.planVersion
      if (entry.status === 'pending' || planned <= 0 || baseMap[planned] !== undefined || inflight.current.has(`v:${planned}`)) continue
      inflight.current.add(`v:${planned}`)
      client.version(viewedTrip, planned).then((plan) => plan.itinerary, () => null).then((itinerary) => {
        if (active.current && viewRef.current?.trip.id === viewedTrip) setBaseMap((old) => ({ ...old, [planned]: itinerary }))
      }).finally(() => inflight.current.delete(`v:${planned}`))
    }
  }, [sharedOn, viewedTrip, disconnected, threadProposals, knownProposals, unreadable, baseMap, client])

  /** The line under an A/B/C option: who voted for it in the saved poll, or whose messages it came from. */
  function optionDetail(snapshot: TripView, option: PlanningOption) {
    const voted = snapshot.memory.summaries.findLast((entry) => !!entry.poll)?.poll?.options.find((entry) => entry.id === option.id)
    if (voted) return votesLine(voted.voterIds, snapshot)
    const names = [...new Set(option.sourceIds.map((id) => snapshot.memory.sources.find((source) => source.id === id)?.authorId).filter((id): id is string => !!id)
      .map((id) => personLabel(snapshot, id)))]
    return names.length ? `From ${names.join(', ')}` : undefined
  }

  /** What the thread shows: the server's conversation (or, in the offline demo, the local one) and the entries only this device has. */
  const claimed = useMemo(() => claimedJobs(chat), [chat])
  const conversation = useMemo<ChatEntry[]>(() => {
    const local = view ? withCurrentHints(chat, view.pending.map((entry) => entry.id), editing) : chat
    if (!sharedOn || !view || !member) return local
    const thread = buildThread({
      entries: shared.entries, viewerId: member.id, people: view, trip: view, proposals: knownProposals, unavailable: unreadable, claimed, echoes, picks,
      before: (entry) => entry.status === 'pending' ? view.accepted?.itinerary ?? null : entry.base.planVersion > 0 ? baseMap[entry.base.planVersion] ?? null : null,
      detail: (option) => optionDetail(view, option),
    })
    return [...thread, ...local]
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedOn, view, member, shared.entries, knownProposals, unreadable, claimed, echoes, picks, baseMap, chat, editing])
  /** The AI's open question: the composer's reply answers it. */
  const openQuestion = sharedOn ? openClarification(shared.entries) : clarify
  /** Statuses the server has told us (decided proposals) win over what this device last recorded. */
  const shownStatuses = useMemo(() => {
    const known: Record<string, Proposal['status']> = { ...statuses }
    for (const entry of Object.values(knownProposals)) if (entry.status !== 'pending') known[entry.id] = entry.status
    return known
  }, [statuses, knownProposals])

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
    if (offlineBlock()) return Promise.resolve(false)
    const key = actionKey()
    let jobId: string | null = null
    const draft = cmd.kind === 'plan' && cmd.request.kind === 'draft'
    const steps = target && view ? stepsFor(cmd, view, target.context) : []
    return task(async () => {
      const startedAt = Date.now()
      if (target) setWorking({ steps, entryId: target.entryId, startedAt })
      try {
        jobId ??= (await client.command(tripId, cmd, key)).jobId
        if (sharedOn) {
          // The server wrote the message and the progress line: show them now. A saved-poll card keeps showing its own job.
          const accepted = jobId
          if (target?.entryId) setChat((old) => old.map((entry) => entry.kind === 'choice' && entry.id === target.entryId ? { ...entry, jobIds: [...(entry.jobIds ?? []), accepted] } : entry))
          void syncChat(tripId)
        }
        // A web search takes longer than a plan: keep checking for about four minutes.
        const passes = cmd.kind === 'suggest' ? 130 : 40
        for (let pass = 0; pass < passes && active.current; pass += 1) {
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
            if (result.kind === 'proposal' && result.applied) {
              // A member's own change is made at once for the group: no proposal to review, just say it is saved and how to undo it.
              setClarify(null)
              setEditing('')
              setNotice(`Saved as version ${fresh.accepted?.version ?? ''}. Version history can bring back the one before.`)
            } else if (result.kind === 'proposal') {
              setClarify(null)
              setEditing('')
              if (target) {
                // C3/C4: the preview appears as a card in the thread; "Review" still opens the full proposal screen.
                const loaded = await client.proposal(tripId, result.proposalId)
                setStatuses((old) => ({ ...old, [loaded.id]: loaded.status }))
                const card: ProposalCard = { proposal: loaded, before: fresh.accepted?.itinerary ?? null, draft }
                if (!active.current) return
                // On a server the card comes from the conversation itself, unless a saved-poll question of this device owns the pick.
                setChat((old) => target.entryId && old.some((entry) => entry.kind === 'choice' && entry.id === target.entryId)
                  ? old.map((entry) => entry.kind === 'choice' && entry.id === target.entryId ? { ...entry, card } : entry)
                  : sharedOn ? old : [...old, { kind: 'proposal', id: `proposal-${result.proposalId}`, card }])
              } else {
                setChat((old) => [...old, { role: 'waymark', text: 'Your preview is ready to review.' }])
                setStack((current) => [...current.filter((entry) => entry.kind !== 'proposal'), { kind: 'proposal', id: result.proposalId }])
              }
            } else if (result.kind === 'answer') {
              // Nothing to change: the AI's note, and no proposal to review. On a server the conversation shows it itself, except under a
              // saved-poll card of this device that already owns this job.
              // A new travel mode is started from a leg or the trip form: the person stays there and sees a notice.
              if (cmd.kind === 'set_travel') { setNotice(result.notes[0] ?? result.title ?? 'Travel times updated.'); return }
              setClarify(null)
              setEditing('')
              if (!target) { setTab('chat'); setStack([]) }
              if (!sharedOn || target?.entryId) setChat((old) => [...old, { kind: 'nothing', id: `nothing-${jobId}`, notes: result.notes, ...(result.title && { title: result.title }) }])
            } else if (result.kind === 'suggestions') {
              // The new places are already in the refreshed trip (Suggested by AI); the thread has the note and the names.
              const added = result.candidateIds.length
              setNotice(added ? `Waymark suggested ${added} ${added === 1 ? 'place' : 'places'}. Keep the ones you like.` : result.note || 'Waymark found no new places.')
            } else if (result.kind === 'clarify') {
              const asked = jobId
              setTab('chat')
              setStack([])
              // On a server the question is an entry of the shared conversation; the composer's reply is derived from it.
              if (!sharedOn) {
                setClarify({ jobId: asked, outcome: result })
                setChat((old) => [...old, result.options?.length
                  ? { kind: 'choice', id: `choice-${asked}`, question: result.question, origin: { kind: 'clarify', jobId: asked }, context: target?.context,
                    options: result.options.map((option) => ({ id: option.id, label: option.label, detail: optionDetail(fresh, option) })) }
                  : { role: 'waymark', text: result.question }])
              }
            }
            return
          }
          await pause(Math.min(700 + pass * 170, 2_000))
        }
        throw new Error('Still working. Retry to check this same request.')
      } finally {
        if (sharedOn && jobId && active.current) await syncChat(tripId)
        if (target && active.current) setWorking(null)
      }
    }, cmd.kind === 'retry_import' ? 'Re-analyzing source…' : cmd.kind === 'suggest' ? 'Finding places…' : cmd.kind === 'set_travel' ? 'Updating travel times…' : 'Preparing your preview…')
  }

  function plan(request: PlanRequest, replacesProposalId?: string, target?: ChatTarget): Promise<boolean> {
    if (!view) return Promise.resolve(false)
    // A new request in words runs again on the latest trip when it was made against an old one (409 STALE_BASE): it applies nothing.
    return sendOnLatest({
      view, replaces: replacesProposalId, request, error: () => lastError.current, reload: () => refresh(tripId),
      send: (snapshot, replaces) => work({ kind: 'plan', base: baseOf(snapshot), request, replacesProposalId: replaces }, target),
    })
  }

  /** How the whole trip gets around: every leg switches and is timed again on the server (`set_travel`). */
  function setTravel(travel: TravelMode): Promise<boolean> {
    if (!view) return Promise.resolve(false)
    return work({ kind: 'set_travel', travel })
  }

  /** Suggest places: Waymark searches the web and adds what it finds as suggestions. `day` is the trip day the person is looking at, if any. */
  function suggestPlaces(text: string, day?: string | null): Promise<boolean> {
    if (!view) return Promise.resolve(false)
    return work(suggestCommand(text, day, dateRange(view.trip.firstDate, view.trip.lastDate)))
  }

  /**
   * Opens AI Chat with the day as context (Ask AI from Map/Trip, the quick buttons). Typed AskBar text is sent right away (C11).
   * A free-time row on Trip, or a quick "Fill" button, passes the window it is about (T6); otherwise the context is the day alone.
   */
  function askFrom(selectedDate: string, origin: string | null, text?: string, window?: Window) {
    if (!view) return
    const day = selectedDate || view.trip.firstDate
    const next = { data: { date: day, ...(window && { window }) }, label: [dayLabel(view, day), window ? windowLabel(window) : '', origin ? `from ${origin}` : ''].filter(Boolean).join(' · ') }
    setTab('chat')
    setStack([])
    setContext(next)
    setClarify(null)
    setEditing('')
    setFailure(null)
    if (text?.trim()) sendChat(text.trim(), { context: next.data, editing: '', clarify: null })
  }

  /** A quick button under the first AI message: a whole-trip draft, or a day (and free window) taken from the trip's own plan. */
  function quick(prompt: QuickPrompt) {
    if (prompt.suggest) void suggestPlaces('', prompt.context?.date)
    else if (prompt.context) askFrom(prompt.context.date, null, prompt.text, prompt.context.window)
    else sendChat(prompt.text, { context: undefined, editing: '', clarify: null })
  }

  /** The first-plan request, from the place sheet: the same message as the "Plan our 3 days" button in AI Chat, sent from the chat. */
  function firstPlan() {
    const prompt = view ? quickPrompts(view, date)[0] : undefined
    if (!prompt) return
    setTab('chat')
    setStack([])
    setClarify(null)
    setEditing('')
    setFailure(null)
    quick(prompt)
  }

  /** A typed message: answers an open question, drafts the whole trip ("Plan our 3 days", C1) or revises the accepted plan. */
  function sendChat(instruction: string, state: { context?: PlanContext; editing: string; clarify: Clarification | null } = { context: context?.data, editing, clarify: openQuestion }) {
    if (!view || offlineBlock('chat')) return
    if (doingWork.current) { setChatDraft(instruction); return }
    const accepted = view.accepted
    const days = dateRange(view.trip.firstDate, view.trip.lastDate)
    // On a server the message shows at once and is replaced by the server's entry; in the demo it stays in the local thread.
    const echo = { id: actionKey(), text: instruction, after: latestId(sharedRef.current) }
    const bubble: ChatEntry = { role: 'you', text: instruction }
    if (sharedOn) setEchoes((old) => [...old, echo])
    else setChat((old) => [...old, bubble])
    if (state.clarify) {
      const asked = state.clarify.jobId
      const entry = conversation.find((item) => item.kind === 'choice' && item.origin.kind === 'clarify' && item.origin.jobId === asked)
      work({ kind: 'answer', jobId: asked, text: instruction }, { context: entry?.kind === 'choice' ? entry.context : undefined })
      return
    }
    const whole = !state.editing && wantsFullDraft(instruction)
    // A message that names one day of the trip ("Day 2 afternoon", "the last day") plans that day; naming none leaves the day to the planner.
    const named = !state.editing && accepted ? dateFromText(instruction, days) : undefined
    const requestContext = whole ? undefined : state.context ?? (named ? { date: named } : undefined)
    void plan(whole || (!accepted && !state.editing) ? { kind: 'draft', instruction, context: requestContext } : { kind: 'revise', instruction, context: requestContext },
      state.editing || undefined, { context: requestContext }).then((done) => {
      // Still out of date after the automatic second try: the words go back into the composer, so nothing typed is lost, and the error stays on screen.
      if (done || !active.current || !isStaleBase(lastError.current)) return
      setEchoes((old) => old.filter((entry) => entry.id !== echo.id))
      setChat((old) => old.filter((entry) => entry !== bubble))
      setChatDraft(instruction)
    })
  }

  /** C7: picking an A/B/C option. A new pick replaces the still-pending proposal of the previous pick. */
  function requestPick(entry: Extract<ChatEntry, { kind: 'choice' }>, optionId: string): Promise<boolean> {
    const option = entry.options.find((item) => item.id === optionId)
    if (!view || !option) return Promise.resolve(false)
    const replaces = entry.card && view.pending.some((item) => item.id === entry.card!.proposal.id) ? entry.card.proposal.id : undefined
    const target = { entryId: entry.id, context: entry.context }
    if (entry.origin.kind === 'poll') {
      // The day (and free window) the pick was started for; every poll entry carries one.
      const where = entry.context ?? dayContext(view, view.trip.firstDate, true)
      return plan({ kind: 'revise', instruction: pollInstruction(view, option.label, where), context: {
        ...where, selectedOption: { summaryId: entry.origin.summaryId, pollId: entry.origin.pollId, optionId },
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
    const entry = conversation.find((item) => item.kind === 'choice' && item.id === entryId)
    if (doingWork.current || entry?.kind !== 'choice' || (entry.picked === optionId && entry.card)) return
    // A saved-poll question lives on this device; a question of the shared conversation shows the pick from `picks` until the server's entry arrives.
    setChat((old) => old.map((item) => item.kind === 'choice' && item.id === entryId ? { ...item, picked: optionId } : item))
    setPicks((old) => ({ ...old, [entryId]: optionId }))
    void requestPick({ ...entry, picked: optionId }, optionId).then((done) => {
      setPicks(({ [entryId]: _settled, ...rest }) => rest)
      if (!done) revertPick(entryId, optionId, entry.picked)
    })
  }

  /** Starts planning a saved-poll option on a day (and its free window): a choice in the thread, replacing the "which day?" question if that asked. */
  function startPoll(summary: SavedSummary, optionId: string, where: PlanContext, replaceEntryId?: string) {
    if (!view || !summary.poll) return
    const snapshot = view
    const entry: Extract<ChatEntry, { kind: 'choice' }> = {
      kind: 'choice', id: `poll-${summary.id}-${actionKey()}`, question: summary.poll.question, picked: optionId,
      note: 'Saved poll from Discord · Picking an option previews a change. It does not change the votes.',
      origin: { kind: 'poll', summaryId: summary.id, pollId: summary.poll.id }, context: where,
      options: summary.poll.options.map((option) => ({ id: option.id, label: option.label, detail: votesLine(option.voterIds, snapshot) })),
    }
    setChat((old) => replaceEntryId && old.some((item) => item.kind === 'dayPick' && item.id === replaceEntryId)
      ? old.map((item) => item.kind === 'dayPick' && item.id === replaceEntryId ? entry : item) : [...old, entry])
    void requestPick(entry, optionId).then((done) => { if (!done) revertPick(entry.id, optionId, undefined) })
  }

  /** The saved Discord poll: picking an option plans it on the day the person is looking at, or asks which day. Votes do not change. */
  function pickPoll(summary: SavedSummary, optionId: string) {
    if (!view || !summary.poll || doingWork.current) return
    const target = pollTarget(view, { contextDate: context?.data.date, selectedDate: date, dateChosen })
    if (target.kind === 'day') {
      // The chat's own context (its window included) when it is for that day; else the day's first free window.
      startPoll(summary, optionId, context?.data.date === target.date ? context.data : dayContext(view, target.date, true))
      return
    }
    const label = summary.poll.options.find((option) => option.id === optionId)?.label ?? 'this option'
    setChat((old) => [...old, {
      kind: 'dayPick', id: `daypick-${summary.id}-${actionKey()}`, question: `Which day should “${label}” go on?`,
      note: 'Saved poll from Discord · Picking a day previews a change. It does not change the votes.',
      options: dayOptions(view), pending: { summaryId: summary.id, pollId: summary.poll!.id, optionId },
    }])
  }

  /** The answer to "which day?": plan the pending poll option there. */
  function pickDay(entryId: string, chosen: string) {
    const entry = chat.find((item) => item.kind === 'dayPick' && item.id === entryId)
    if (!view || doingWork.current || entry?.kind !== 'dayPick') return
    const summary = view.memory.summaries.find((item) => item.id === entry.pending.summaryId)
    if (!summary?.poll) {
      setChat((old) => [...old, { role: 'waymark', text: 'That poll is no longer saved in the trip memory.' }])
      return
    }
    startPoll(summary, entry.pending.optionId, dayContext(view, chosen, true), entryId)
  }

  /** A decided proposal: remember its status and show Applied / Kept on its chat card, wherever the decision was made. */
  function recordDecision(id: string, action: 'apply' | 'reject', version: number) {
    const outcome = { kind: action === 'apply' ? 'applied' : 'kept', version } as const
    setStatuses((old) => ({ ...old, [id]: action === 'apply' ? 'accepted' : 'rejected' }))
    setChat((old) => old.map((entry) => (entry.kind === 'proposal' || entry.kind === 'choice') && entry.card?.proposal.id === id ? { ...entry, card: { ...entry.card, outcome } } : entry))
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
        setDateChosen(true)
      } else setChat((old) => [...old, { role: 'waymark', text: `Kept the original itinerary. It stays at v${version}.` }])
    })
  }

  /** Pull to refresh on Chat: re-reads the trip (the plan, proposals and memory) without blocking the composer. */
  async function reloadTrip() {
    if (!tripId || refreshing || doingWork.current) return
    setRefreshing(true)
    setFailure(null)
    try {
      await refresh(tripId)
    } catch (err) {
      if (!active.current) return
      if (isConnectionFailure(err)) {
        // The offline banner says so (and offers Try again); the copy on screen stays.
        setDisconnected(true)
      } else if (err instanceof RequestError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        setView(null)
        setFailure({ message: err.status === 401 ? err.message : accessProblem(err, trips.find((entry) => entry.id === tripId)), retry: () => setBoot((value) => value + 1) })
      } else {
        const described = describeFailure(err)
        setFailure({ message: described.message, hint: described.hint, retry: described.retryable ? () => void reloadTrip() : undefined })
      }
    } finally {
      if (active.current) setRefreshing(false)
    }
  }

  /** Switch trip: opens the list and re-reads it, so a trip created or joined elsewhere shows up. */
  function openPicker() {
    setCreating(null)
    setNewTripHelp(false)
    setTripPicker(true)
    if (preview) return
    setPickerList({ loading: true, error: '' })
    client.trips().then((listed) => {
      if (!active.current) return
      setTrips(orderTrips(listed, Date.now()))
      setPickerList({ loading: false, error: '' })
    }, (err) => {
      if (!active.current) return
      if (isConnectionFailure(err)) setDisconnected(true)
      setPickerList({ loading: false, error: isConnectionFailure(err) ? 'You are offline. Showing the trips from when you were last connected.' : `${describeFailure(err).message} Showing the trips from when you opened Waymark.` })
    })
  }

  /** Picking a trip in the list. The open trip is only replaced once the new one has loaded. */
  function openFromPicker(id: string) {
    if (id === tripId && view) { setTripPicker(false); return }
    void task(async () => {
      try {
        openTrip(await client.view(id))
      } catch (err) {
        // No connection: a trip with a copy on the device still opens, read-only.
        const saved = isConnectionFailure(err) && cache ? await cache.loadView(id) : null
        if (saved) { openTrip(saved.view, undefined, saved.savedAt); return }
        // Say which trip failed: the person chose it from a list, so "this trip" would not tell them.
        if (err instanceof RequestError && (err.status === 403 || err.status === 404)) {
          throw new RequestError(err.status, { code: err.detail.code, message: accessProblem(err, trips.find((entry) => entry.id === id)) })
        }
        throw err
      }
    }, 'Opening trip…', true, true)
  }

  /** Sign out / disconnect, after asking: signing out is the one tap that takes a person away from their trips. */
  const exit = onDisconnect ? async () => {
    const signedIn = disconnectLabel === 'Sign out'
    const confirmed = await confirm(signedIn
      ? { title: 'Sign out of Waymark?', message: 'Your trips stay as they are. You will need to sign in with Discord again to open them, and the copies kept on this device for reading offline are removed.', confirmLabel: 'Sign out' }
      : { title: 'Disconnect the test session?', message: 'The pasted token is forgotten and Waymark goes back to where it started.', confirmLabel: 'Disconnect' })
    if (confirmed && active.current) onDisconnect()
  } : undefined

  const segment = screen?.kind === 'transport' ? screen.segment : null
  const from = segment?.from
  const to = segment?.to
  const version = view?.accepted?.version
  const loadRoutes = useCallback((modes: Mode[]) => {
    if (!from || !to || !version) return Promise.resolve([])
    return client.routes(tripId, version, from, to, modes)
  }, [client, tripId, version, from, to])

  /** "Restore this version": a manual plan, made at once; back on Trip afterwards. A refusal is explained in words that say what to do next. */
  async function restoreVersion(version: number) {
    const done = await plan({ kind: 'manual', changes: [{ kind: 'restore_version', version }] })
    if (done && active.current) { setStack([]); setTab('trip') }
    if (!done && lastError.current && !readOnly) {
      const text = restoreFailure(lastError.current, version)
      if (lastError.current instanceof RequestError) setFailure({ message: text.message, hint: text.hint })
    }
  }

  const showPlace = (id: string) => push({ kind: 'place', id })
  const showProposal = (id: string) => push({ kind: 'proposal', id })
  const secureExternal = (url: string) => void launchSafeLink(url, (message) => setFailure({ message }))

  function titleFor(snapshot: TripView) {
    if (screen?.kind === 'memory') return 'Trip memory'
    if (screen?.kind === 'proposal') return 'Review proposal'
    if (screen?.kind === 'transport') return 'Transport'
    if (screen?.kind === 'history') return 'Version history'
    if (screen?.kind === 'version') return `Version ${screen.n}`
    // Place.dc.html: the back chevron only; the name is shown once, in the page.
    if (screen?.kind === 'place') return ''
    if (tab === 'chat') return 'AI assistant'
    if (tab === 'map') return 'Saved places'
    if (tab === 'trip') return 'Itinerary'
    return snapshot.trip.name
  }

  function renderScreen(snapshot: TripView, actor: string) {
    const accepted = snapshot.accepted
    if (screen?.kind === 'memory') return <MemoryScreen view={snapshot} busy={locked} onPlace={showPlace} onRetry={features.reanalyze ? (sourceId) => work({ kind: 'retry_import', sourceId }) : undefined} onExternal={secureExternal}
      onResolve={features.placeLookup ? (candidateId, placeId) => void command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'resolve', candidateId, placeId } }) : undefined}
      onSearch={(query) => client.search(tripId, query)}
      onEditNote={(summaryId, noteId, text) => void command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'edit_note', summaryId, noteId, text } })}
      onEdit={(edit) => command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit })} placeSearch={features.placeLookup} onRefresh={reloadTrip} />
    // Place details: a pushed page (from Trip, Memory, proposals) or the in-place sheet over the Map.
    const excludePlace = (id: string, onDone?: () => Promise<void>) => void command({
      kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'exclude', candidateId: id },
    }, onDone)
    const placeDetails = (entry: TripView['memory']['candidates'][number], sheet?: { onCollapse(): void; onClose(): void }) => <PlaceScreen key={entry.id} view={snapshot}
      candidate={entry} actor={actor} busy={locked} resolveAvailable={features.placeLookup} onEdit={(edit) => void command({
        kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit,
      })} onPlan={(slot) => plan({ kind: 'manual', changes: [{ kind: 'add_stop', candidateId: entry.id, ...slot }] })}
      onFirstPlan={features.planning && !snapshot.accepted ? firstPlan : undefined}
      onSearch={(query) => client.search(tripId, query)} onExternal={secureExternal} {...sheet}
      onRemove={() => excludePlace(entry.id, sheet ? undefined : async () => back())}
      onOpenDay={(day) => { setStack([]); setTab('trip'); setDate(day); setDateChosen(true) }} />
    if (screen?.kind === 'place') {
      const entry = snapshot.memory.candidates.find((candidate) => candidate.id === screen.id)
      if (!entry) return <Page><Copy>This place is no longer in the trip memory.</Copy></Page>
      return placeDetails(entry)
    }
    if (screen?.kind === 'history') return <HistoryScreen view={snapshot} load={() => client.versions(tripId)} onOpen={(n) => push({ kind: 'version', n })} />
    if (screen?.kind === 'version') {
      const n = screen.n
      return <VersionScreen key={n} view={snapshot} version={n} busy={locked} readOnlyReason={writeBlock} onPlace={showPlace}
        load={() => Promise.all([client.version(tripId, n), client.versions(tripId).then((list) => list.find((entry) => entry.version === n), () => undefined)]).then(([plan, summary]) => ({ plan, summary }))}
        onRestore={(version) => void restoreVersion(version)} />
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
          setDateChosen(true)
          setDate(firstChangedDate(proposal.preview, accepted?.itinerary ?? null) ?? date)
        } else {
          // Kept original: pop the proposal and return to wherever it was opened from.
          setStack((current) => current.filter((entry) => !(entry.kind === 'proposal' && entry.id === screen.id)))
        }
      })
      return <ProposalScreen key={proposal.id} proposal={proposal} view={snapshot} busy={locked} onPlace={showPlace}
        onApply={() => decide('apply')} onReject={() => decide('reject')} onEdit={features.planning ? () => {
          selectTab('chat')
          setContext(null)
          setClarify(null)
          setEditing(proposal.id)
          setChat((old) => [...old, { role: 'waymark', text: editHint, hintFor: proposal.id }])
        } : undefined} onAlternative={features.planning && proposal.alternative ? () => {
          const alternative = proposal.alternative!
          setStack((current) => current.filter((entry) => !(entry.kind === 'proposal' && entry.id === screen.id)))
          selectTab('chat')
          setChat((old) => [...old, { role: 'you', text: alternative.instruction }])
          void plan({ kind: 'revise', instruction: alternative.instruction }, proposal.id)
        } : undefined} />
    }
    if (screen?.kind === 'transport') return <TransportScreen key={`${screen.segment.from}/${screen.segment.to}`} segment={screen.segment}
      busy={locked} onLoad={loadRoutes} onUse={(option) => void plan({ kind: 'manual', changes: [{
        kind: 'choose_route', fromStopId: screen.segment.from, toStopId: screen.segment.to, optionId: option.id,
      }] }).then((done) => { if (done && active.current) back() })} onBack={back} onExternal={secureExternal} travel={snapshot.trip.details?.transport}
      current={legOf(snapshot.accepted?.itinerary, screen.segment.from, screen.segment.to)}
      onTravel={writeBlock ? undefined : (travel) => void setTravel(travel).then((done) => { if (done && active.current) back() })} />
    // Keep is a Want vote (the place becomes the group's); Not interested skips it. Suggest places needs the server's web search.
    const suggest: SuggestActions = {
      onKeep: (id) => void command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit: { kind: 'vote', candidateId: id, value: 'check' } }),
      onSkip: (id) => excludePlace(id),
      ...(features.suggestions && { onSuggest: (text: string) => void suggestPlaces(text, tab === 'trip' ? date : null) }),
    }
    if (tab === 'map') return <MapScreen view={snapshot} busy={locked} suggest={suggest} onPlace={showPlace} onAsk={features.planning ? (text) => askFrom(date, 'Map', text) : undefined}
      onRemove={(id) => excludePlace(id)} selection={mapSelection} onSelection={setMapSelection}
      onEdit={(edit) => command({ kind: 'edit_memory', memoryRevision: snapshot.memory.revision, edit })} onSearch={(query) => client.search(tripId, query)} placeSearch={features.placeLookup}
      renderDetails={(id, sheet) => {
        const entry = snapshot.memory.candidates.find((candidate) => candidate.id === id)
        return entry ? placeDetails(entry, sheet) : null
      }} />
    if (tab === 'trip') return <TripScreen view={snapshot} suggest={suggest} date={date} onDate={(day) => { setDate(day); setDateChosen(true) }} mode={tripMode} onMode={setTripMode} actor={actor} busy={locked} onPlace={showPlace}
      readOnlyReason={writeBlock} issues={issues} onClearIssues={() => setIssues(null)} onHistory={() => push({ kind: 'history' })}
      onTransport={features.routes ? (value) => push({ kind: 'transport', segment: value }) : undefined} onAsk={features.planning ? (value, text, window) => askFrom(value, 'Trip', text, window) : undefined} onProposal={showProposal}
      // Inline Apply / Keep original on the Trip bar (#6): stay on Trip, on this day.
      onDecide={(proposalId, action) => void command({ kind: 'decide', proposalId, action }, async (next) => {
        recordDecision(proposalId, action, next.accepted?.version ?? (view?.accepted?.version ?? 0) + (action === 'apply' ? 1 : 0))
      })}
      // Edit mode (T5): the day's edits as one manual plan; the preview opens when it is ready.
      onManual={(changes) => plan({ kind: 'manual', changes })} onMap={() => selectTab('map')} onRefresh={reloadTrip} />
    if (tab === 'manage') return <ManageScreen view={snapshot} actor={actor} busy={locked} adminBusy={busy || readOnly} writesOff={writeBlock} access={manageAccess} preview={preview} onMemory={() => push({ kind: 'memory' })}
      onPause={() => void command({ kind: 'pause' })} onResume={() => void command({ kind: 'collect', scope: { mode: 'from_now' } })}
      onCollect={(scope) => void command({ kind: 'collect', scope })} onRefresh={reloadTrip}
      // The edit form shows a refusal (e.g. TRIP_DAYS_IN_USE) itself, so this calls the client directly and lets errors through.
      onUpdateTrip={async (patch) => {
        if (writeBlock) throw new Error(writeBlock)
        // A new way of getting around changes every leg, so it goes through set_travel; the other details are saved as they are.
        const { transport, ...rest } = patch.details ?? {}
        const others: TripPatch = { ...patch, ...(patch.details && { details: rest }) }
        if (others.details && !Object.keys(others.details).length) delete others.details
        if (Object.keys(others).length) {
          let next: TripView
          try {
            next = await client.command(tripId, { kind: 'update_trip', ...others } as SyncCommand, actionKey())
          } catch (err) {
            throw refusalOf(err)
          }
          if (active.current) { setView(next); remember(next) }
        }
        if (transport) void setTravel(transport)
      }}
      onConnect={onConnectPreview} onSignIn={onSignIn} onExit={exit} exitLabel={disconnectLabel} onResetDemo={onResetDemo}
      connection={shownConnection}
      onSwitchTrip={trips.length > 1 || !preview ? openPicker : undefined}
      onShare={features.invite && invitesOn && snapshot.trip.inviteToken ? async () => {
        // The link carries the trip's current invite token: whoever opens it can join while the token is the current one.
        const link = inviteLink(invitesOn, tripId, snapshot.trip.inviteToken)
        if (!link) return null
        let copied = false
        const done = await task(async () => {
          if (Platform.OS === 'web') { await navigator.clipboard.writeText(link); copied = true }
          else await Share.share({ message: `Join ${snapshot.trip.name} in Waymark: ${link}` })
        }, 'Preparing invitation…', false)
        return done ? { link, copied } : null
      } : undefined}
      onExport={() => {
        if (accepted) void task(async () => shareCalendar(await client.calendar(tripId, accepted.version), `waymark-v${accepted.version}.ics`), 'Preparing calendar…')
      }} />
    return <ChatScreen offline={preview} readOnly={readOnly ? 'You are offline. Chat needs a connection.' : archived ? 'This trip is archived. Chat is read only.' : undefined}
      readOnlyPlaceholder={readOnly ? 'Offline' : 'Archived'} planning={features.planning} suggestions={features.suggestions && features.planning} context={context} view={snapshot} busy={locked} conversation={conversation} clarify={openQuestion}
      history={sharedOn ? { loading: chatNet.loading, error: chatNet.error, onRetry: () => { setChatNet((old) => ({ ...old, loading: true, error: '' })); void syncChat(snapshot.trip.id) },
        earlier: shared.hasMore, loadingEarlier: chatNet.earlier, onEarlier: () => void loadEarlier() } : undefined}
      date={date} refreshing={refreshing} onRefresh={() => void reloadTrip()} onQuick={quick} onDayPick={pickDay}
      working={sharedOn && !working?.entryId && conversation.some((entry) => entry.kind === 'running') ? null : working} statuses={shownStatuses} draft={chatDraft} onDraftTaken={() => setChatDraft('')} onSend={(text) => sendChat(text)} onPick={pickChoice} onPoll={pickPoll}
      onDecide={decideInChat} onReview={showProposal} onAlternative={features.planning ? (card) => {
        const alternative = card.proposal.alternative
        if (!alternative) return
        setChat((old) => [...old, { role: 'you', text: alternative.instruction }])
        void plan({ kind: 'revise', instruction: alternative.instruction }, card.proposal.id)
      } : undefined} onResetContext={() => setContext(null)} onMemory={() => push({ kind: 'memory' })} />
  }

  // The content area replays a short transition whenever what it shows changes: a screen slides in from the right on push,
  // from the left on back, and rises slightly on a tab switch. The children stay mounted, only their paint is animated.
  const contentKey = creating ? 'create' : initial ? 'initial' : tripPicker ? 'picker'
    : `${tab}:${stack.map((entry) => `${entry.kind}.${'id' in entry ? entry.id : entry.kind === 'transport' ? `${entry.segment.from}/${entry.segment.to}` : entry.kind === 'version' ? entry.n : ''}`).join('/')}`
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
  // The Trip tab asks for attention: a count of changes waiting for review, and a dot while the plan still needs this person's confirmation.
  const cues = view && member ? reviewCues(view) : { pending: 0 }
  const navTabs = tabs.map((item): TabItem<Tab> => item.id !== 'trip' ? item : {
    ...item, badge: cues.pending,
    attention: cues.pending ? `${cues.pending} ${cues.pending === 1 ? 'change' : 'changes'} waiting for review` : '',
  })
  const zoneNote = view ? timeZoneNote(view.trip, deviceTimeZone(), Date.now()) : null
  return <View style={{ flex: 1, flexDirection: isWide ? 'row' : 'column' }}>
    {isWide && view ? <Sidebar tabs={navTabs} active={tab} onSelect={selectTab} timeNote={zoneNote}
      tripName={view.trip.name} tripDates={`${formatDate(view.trip.firstDate)} – ${formatDate(view.trip.lastDate)}`}
      tripMeta={tripMeta(trips.find((entry) => entry.id === view.trip.id) ?? view.trip)} past={isPastTrip(view.trip, Date.now())}
      onSwitchTrip={trips.length > 1 || !preview ? openPicker : undefined}
      connection={shownConnection} offline={preview || readOnly} onExit={exit} exitLabel={disconnectLabel}
      updated={!preview && syncedAt ? syncLabel(syncedAt, Date.now()) : undefined} onRefresh={preview ? undefined : () => void reloadTrip()} refreshing={refreshing} /> : null}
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
          {!!view && tab === 'manage' && trips.length > 1 && <Button label="Switch trip" height={36} onPress={openPicker} />}
        </View>
      </View>}
    {readOnly && !!view && <OfflineBanner since={syncLabel(syncedAt ?? Date.now(), Date.now())} onRetry={() => void reloadTrip()} retrying={refreshing} style={banner} />}
    {archived && !!view && !creating && !tripPicker && <ArchivedBanner style={banner} busy={busy || readOnly}
      onUnarchive={member && isOrganizer(view, member.id) && !preview ? () => void command({ kind: 'unarchive_trip' }) : undefined} />}
    {!!notice && <FadeIn y={-6} duration={180} style={[banner, { paddingTop: 8 }]}>
      <Notice tone="info" icon="check" accessibilityLabel={notice} style={{ alignSelf: 'stretch' }}>
        <Text style={[font('body', 500), { fontSize: 13.5, lineHeight: 19, color: p.ink }]}>{notice}</Text>
        <Button label="Dismiss" kind="quiet" height={32} onPress={() => setNotice('')} style={{ alignSelf: 'flex-start' }} />
      </Notice>
    </FadeIn>}
    {!isWide && !!zoneNote && !creating && !tripPicker && <TimeZoneStrip note={zoneNote} style={[common.rail, { paddingHorizontal: 16 }]} />}
    {failure && <FadeIn key={failure.message} y={-6} duration={180} style={[banner, { paddingTop: 8, gap: 4 }]}>
      <ErrorText message={failure.message} />
      {!!failure.hint && <Meta>{failure.hint}</Meta>}
      <View style={common.row}>
        {failure.retry && <Button label="Retry" kind="quiet" onPress={failure.retry} disabled={busy} />}
        {view && <Button label="Dismiss" kind="quiet" onPress={() => setFailure(null)} />}
      </View>
    </FadeIn>}
    {!!status && !(working && tab === 'chat' && !screen) && <FadeIn accessibilityLiveRegion="polite" y={-4} duration={180} style={[banner, { paddingTop: 7 }]}><Meta>{status}</Meta></FadeIn>}
    <FadeIn replayKey={contentKey} x={move === 'push' ? 36 : move === 'pop' ? -24 : 0} y={move === 'tab' ? 8 : 0} style={{ flex: 1 }}>
    {initial ? <Page><Copy muted>Opening your trips…</Copy></Page>
      : creating ? <CreateTripScreen target={creating} onCreate={createTrip} onCancel={leaveCreate}
        onLookupChannel={(id) => client.channel(id)} onOpenTrip={(id) => void task(async () => openTrip(await client.view(id)), 'Opening trip…')} />
      : tripPicker ? <TripPicker trips={trips} currentId={view?.trip.id} now={Date.now()} 
        refreshing={pickerList.loading} error={pickerList.error} busy={busy} onOpen={openFromPicker} newTripHelp={newTripHelp}
        onNew={preview ? undefined : startNewTrip} onCancel={() => { setTripPicker(false); setNewTripHelp(false) }} />
      : view && member ? renderScreen(view, member.id)
        : <Page>
          {invalidInvite && <Panel>
            <Heading>Invite link not valid</Heading>
            <Copy muted>This invite link is no longer valid. Ask the organizer for a new one.</Copy>
          </Panel>}
          {!failure && !invalidInvite && <Panel><Heading>No trips yet</Heading><Copy muted>Open an invitation to join a trip from your Discord channel. To start a new one, mention @Waymark in the channel and tap Open in app on its reply.</Copy></Panel>}
          {trips.length > 0 && <Button label="Switch trip" kind="primary" onPress={openPicker} />}
          {exit && <Button label={disconnectLabel ?? 'Disconnect test session'} onPress={() => void exit()} />}
          {onSignIn && <Button label="Sign in with Discord" onPress={onSignIn} />}
          {onConnectPreview && <Button label="Connect to test server" onPress={onConnectPreview} />}
        </Page>}
    </FadeIn>
    </View>
    {isWide ? null : view ? <TabBar tabs={navTabs} active={tab} onSelect={selectTab} /> : <BottomInset />}
  </View>
}

const wideContentRail = { flexShrink: 0, width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 8 } as const
const wideBanner = { flexShrink: 0, width: '100%', paddingHorizontal: 24, alignItems: 'flex-start' } as const

// The server this build talks to (see platform/apiBase.ts): EXPO_PUBLIC_API_URL, else on a phone the public address links open on
// (EXPO_PUBLIC_WAYMARK_URL), else on the web the page's own origin when a Waymark server serves it.
const configuredApi = process.env.EXPO_PUBLIC_API_URL ?? ''
const configuredLinks = process.env.EXPO_PUBLIC_WAYMARK_URL ?? ''
const webSameOrigin = process.env.EXPO_PUBLIC_WEB_SAME_ORIGIN === '1'
const allowTestSession = __DEV__ || process.env.EXPO_PUBLIC_ALLOW_TEST_SESSION === '1'
const onWeb = Platform.OS === 'web' && typeof window !== 'undefined'
/** The page's own origin: trusted for links, and where Discord sends the browser back to. */
const pageOrigin = onWeb ? window.location.origin : null

const signInMessages: Partial<Record<LoginOutcome['kind'], string>> = {
  denied: 'Discord sign-in was cancelled. Sign in to open your trips.',
  cancelled: 'The sign-in page was closed before it finished. Try again.',
}

/** Drops /auth/callback?state&code (or a used trip link) from the address bar, so reloading never replays it. */
function leaveUrl() {
  if (!onWeb) return
  try { window.history.replaceState(null, '', '/') } catch { /* the address bar stays as it is */ }
}

export default function App() {
  // The sample trip starts two weeks from today, so it is never shown as a past trip.
  const [demo, setDemo] = useState(() => createDemoClient('alex', 'standard', { now: Date.now() }))
  const [instance, setInstance] = useState(0)
  /** The test-server form is open, and where "Back" returns to. */
  const [connecting, setConnecting] = useState<false | 'signin' | 'preview'>(false)
  const [connection, setConnection] = useState<{ client: WaymarkClient; origin: string } | null>(null)
  const [session, setSession] = useState<StoredSession | null>(null)
  /** The server to sign in to: null while the web build is finding out whether its page is served by one, '' when there is none. */
  const [address, setAddress] = useState<string | null>(onWeb ? null : configuredApi || configuredLinks)
  /** The saved session, link and server address have been read: until then nothing is shown, so a signed-in person never sees the sign-in page. */
  const [ready, setReady] = useState(false)
  /** 'waiting': the browser is open on Discord (or the tab is leaving for it). 'finishing': the tab came back from Discord and is exchanging the code. */
  const [signingIn, setSigningIn] = useState<false | 'waiting' | 'finishing'>(() => onWeb && window.location.pathname === '/auth/callback' ? 'finishing' : false)
  const [notice, setNotice] = useState('')
  /** The person chose the offline demo instead of signing in. */
  const [skipSignIn, setSkipSignIn] = useState(false)
  const [link, setLink] = useState<{ url: string } | null>(null)
  const openedLink = useRef(false)
  const sessionRef = useRef<StoredSession | null>(null)
  /** The last session written to storage: a slid expiry is only written again once it has moved on (see shouldPersistSlide). */
  const savedRef = useRef<StoredSession | null>(null)
  const addressRef = useRef(address)
  addressRef.current = address
  const trusted = useMemo(() => [pageOrigin, connection?.origin, session?.origin, address, configuredLinks], [connection, session, address])
  const destination = useMemo(() => readDestination(link?.url ?? null, trusted), [link, trusted])
  const trustedRef = useRef(trusted)
  trustedRef.current = trusted

  /** The one place the signed-in session changes, so the in-memory copy, the state and the saved copy stay together. */
  const updateSession = useCallback((next: StoredSession | null, persisted = true) => {
    sessionRef.current = next
    if (persisted) savedRef.current = next
    setSession(next)
  }, [])

  const applyOutcome = useCallback((outcome: LoginOutcome) => {
    if (outcome.kind === 'ignored' || outcome.kind === 'redirected') return
    setSigningIn(false)
    if (outcome.kind === 'signed-in') {
      updateSession(outcome.session)
      setNotice('')
    } else if (!sessionRef.current) {
      setNotice(outcome.kind === 'failed' ? outcome.message : signInMessages[outcome.kind] ?? '')
    }
  }, [updateSession])

  // Startup: the saved session (if still valid), the link that was waiting for a sign-in, and the server to talk to.
  useEffect(() => {
    let active = true
    void (async () => {
      const [saved, pendingLink, base] = await Promise.all([
        loadSession(deviceStore, Date.now()), loadPendingLink(deviceStore),
        resolveApiBase({ web: onWeb, apiUrl: configuredApi, waymarkUrl: configuredLinks, sameOrigin: webSameOrigin, pageOrigin: pageOrigin ?? undefined }),
      ])
      if (!active) return
      setAddress(base)
      // A sign-in that finished while this was loading wins over the older saved session.
      if (saved && !sessionRef.current) updateSession(saved)
      if (pendingLink && !openedLink.current && readDestination(pendingLink, [...trustedRef.current, base])) {
        openedLink.current = true
        setLink({ url: pendingLink })
      }
      setReady(true)
    })()
    return () => { active = false }
  }, [updateSession])

  // Links: a trip or proposal to open (kept until it has been opened), or the return from the sign-in browser. On web the initial URL is the
  // page's own address, so this also receives /auth/callback after Discord and /trips/... from a shared link.
  useEffect(() => {
    let active = true
    const seen = new Set<string>()
    const receive = (url: string) => {
      const target = readLink(url, trustedRef.current, pageOrigin)
      if (!target || seen.has(url)) return
      seen.add(url)
      if (target.kind === 'auth') {
        // The address bar goes back to / at once: the code in it works once, and a reload must not try it again.
        leaveUrl()
        setSigningIn('finishing')
        void finishLogin(loginDeps, url).then((outcome) => {
          if (!active) return
          applyOutcome(outcome)
          if (outcome.kind === 'ignored') {
            setSigningIn(false)
            setNotice('That sign-in link has expired or was already used. Sign in again.')
          }
        })
        return
      }
      openedLink.current = true
      void savePendingLink(deviceStore, url)
      setLink({ url })
    }
    const listener = Linking.addEventListener('url', (event) => receive(event.url))
    void Linking.getInitialURL().then((url) => { if (active && url && (!openedLink.current || readLink(url, undefined, pageOrigin)?.kind === 'auth')) receive(url) }, () => undefined)
    return () => { active = false; listener.remove() }
  }, [applyOutcome])

  // Web: coming back to the page with the Back button after leaving for Discord restores it from memory, still "waiting".
  useEffect(() => {
    if (!onWeb) return
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setSigningIn((state) => state === 'waiting' ? false : state) }
    window.addEventListener('pageshow', restored)
    return () => window.removeEventListener('pageshow', restored)
  }, [])

  function expire(message: string) {
    updateSession(null)
    // Back to the sign-in page, never to the offline demo: a real person's trips are not the sample.
    setSkipSignIn(false)
    setNotice(message)
    void clearSession(deviceStore)
  }

  // The session ends on its own clock, and the server moves that clock on each use: sign out when it really ends, so the next request is not
  // the first to find out. The timer re-reads the expiry each time it fires, so a session that slid in the meantime is not cut short.
  useEffect(() => {
    if (!session) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      const current = sessionRef.current
      if (!current) return
      const wait = msUntilExpiry(current, Date.now())
      if (wait <= 0) { expire('Your session ended. Sign in again.'); return }
      timer = setTimeout(check, Math.min(wait + 50, 2 ** 31 - 1))
    }
    check()
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.accessToken])

  /** The server slid the session (X-Session-Expires-At, or `expiresAt` of /me): follow it instead of assuming a fixed lifetime. */
  const slid = useCallback((accessToken: string, expiresAt: string) => {
    const current = sessionRef.current
    if (!current || current.accessToken !== accessToken) return
    const next = slideSession(current, expiresAt)
    if (!next) return
    const saved = savedRef.current
    if (saved && shouldPersistSlide(saved, next)) {
      updateSession(next)
      void saveSession(deviceStore, next).catch(() => undefined)
    } else {
      sessionRef.current = next
    }
  }, [updateSession])

  // A new client only when the session itself changes (token or server), not each time its expiry slides.
  const accessToken = session?.accessToken
  const sessionOrigin = session?.origin
  const signedClient = useMemo(() => accessToken && sessionOrigin ? createApiClient(sessionOrigin, {
    accessToken: () => { const current = sessionRef.current; return current && current.accessToken === accessToken && sessionValid(current, Date.now()) ? accessToken : null },
    onUnauthorized: (token) => { if (sessionRef.current?.accessToken === token) expire('Your session ended. Sign in again.') },
    onExpires: slid,
  }) : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [accessToken, sessionOrigin, slid])

  /** The copy of trips kept for reading offline, for the signed-in server. */
  const offlineCache = useMemo(() => sessionOrigin ? createOfflineCache(deviceCacheStorage, sessionOrigin) : null, [sessionOrigin])

  function signIn() {
    const server = addressRef.current
    if (!server) return
    setNotice('')
    setSigningIn('waiting')
    if (onWeb) void beginWebLogin(loginDeps, server, (url) => window.location.assign(url)).then(applyOutcome)
    else void beginLogin(loginDeps, server).then(applyOutcome)
  }

  function signOut() {
    const ending = sessionRef.current
    updateSession(null)
    setNotice('')
    // The sign-in page, not the offline demo: the person signed out, they did not ask for sample data.
    setSkipSignIn(false)
    // The link that opened this session is done with: the next sign-in starts from the person's own trips.
    setLink(null)
    openedLink.current = false
    void clearSession(deviceStore)
    void clearLastTrip(deviceStore)
    // The saved trips go with the session: the next person to sign in on this device never finds them.
    void createOfflineCache(deviceCacheStorage, '').clear()
    if (ending) void revokeSession(ending)
  }

  function openedDestination() {
    void clearPendingLink(deviceStore)
    leaveUrl()
  }

  const canSignIn = !!address
  if (!ready || address === null) return <Frame>{null}</Frame>
  if (connecting) return <Frame><ConnectPreview address={address} backLabel={connecting === 'signin' ? 'Back to sign in' : 'Back to preview'} onClose={() => setConnecting(false)} onConnect={(client, origin) => {
    setConnecting(false)
    setConnection({ client, origin })
  }} /></Frame>
  if (connection) return <Waymark key="connected" testConnection client={connection.client} serverUrl={connection.origin} destination={destination}
    onOpened={openedDestination} onDisconnect={() => setConnection(null)} />
  if (session && signedClient) return <Waymark key={`signed-in-${session.accessToken.slice(-8)}`} client={signedClient} serverUrl={session.origin} destination={destination}
    store={deviceStore} cache={offlineCache} onOpened={openedDestination} onDisconnect={signOut} disconnectLabel="Sign out" />
  if (canSignIn && !skipSignIn) return <Frame><SignIn origin={address} notice={notice} destination={destination} busy={!!signingIn}
    busyLabel={signingIn === 'finishing' ? 'Finishing sign-in…' : undefined} onSignIn={signIn}
    onDemo={() => setSkipSignIn(true)} onTestSession={allowTestSession ? () => setConnecting('signin') : undefined} /></Frame>
  return <Waymark key={instance} client={demo} preview destination={destination} onConnectPreview={allowTestSession ? () => setConnecting('preview') : undefined}
    onSignIn={canSignIn ? () => { setSkipSignIn(false); signIn() } : undefined}
    onResetDemo={(scenario) => { setDemo(createDemoClient('alex', scenario, { now: Date.now() })); setInstance((value) => value + 1) }} />
}
