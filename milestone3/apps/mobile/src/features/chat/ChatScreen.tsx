import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import type { Itinerary, Outcome, PlanContext, Proposal, SavedSummary, TripView } from '@waymark/contracts'
import {
  Button, ButtonPair, CategoryChip, Composer, Icon, IconButton, Mono, PillLink, StatusDot, Title, categories, dateRange, font, p, stroke,
} from '../../ui/primitives'
import { FadeIn } from '../../ui/motion'
import { useWide } from '../../ui/layout'
import type { PressState } from '../../ui/hover'
import { personLabel } from '../trip/people'
import { clarifyItems, diffDays, draftLines, monthDay, shortLabel } from './diff'
import { quickPrompts, type QuickPrompt } from './prompts'
import { decidedLine, isEmptyProposal, proposalNote } from './proposals'

export type Clarification = { jobId: string; outcome: Extract<Outcome, { kind: 'clarify' }> }
export type ChatContext = { data: PlanContext; label: string }
/** A proposal shown inside the thread. `before` is the accepted itinerary it was planned against. */
export type ProposalCard = {
  proposal: Proposal; before: Itinerary | null; draft: boolean
  outcome?: { kind: 'applied' | 'kept'; version: number }
}
export type ChoiceOption = { id: string; label: string; detail?: string }
export type ChoiceOrigin = { kind: 'clarify'; jobId: string } | { kind: 'poll'; summaryId: string; pollId: string }
/** The trip has several days and the chat does not know which one a saved-poll pick is for: the person is asked. */
export type DayPickPending = { summaryId: string; pollId: string; optionId: string }
export type ChatEntry =
  /** A message. `role` 'you' is the viewer; 'member' is another member of a shared chat (`author` names them). Without `author` (the offline demo) no name is shown. */
  | { kind?: undefined; role: 'you' | 'waymark' | 'member'; text: string; author?: string; /** The author left the trip: drawn muted. */ former?: boolean; key?: string
    /** A hint about this proposal ("What should change in this proposal?"): shown while it is the one being changed. */ hintFor?: string }
  | { kind: 'proposal'; id: string; card: ProposalCard }
  /** A/B/C question from the AI (clarify) or a saved Discord poll; the pick and its proposal stay attached to it. `jobIds` are the shared-chat jobs this entry
   * already shows (so the thread does not show them a second time); `pickedBy` names the member who picked when it was not the viewer (`mine` when it was, in a shared chat); `running` is a pick's job still working. */
  | { kind: 'choice'; id: string; question: string; note?: string; options: ChoiceOption[]; origin: ChoiceOrigin
    context?: PlanContext; picked?: string; card?: ProposalCard; jobIds?: string[]; pickedBy?: string; mine?: boolean; running?: ChatWorking }
  /** "Which day is this for?" before a saved-poll option is planned. `options` are the trip's days (id = date). */
  | { kind: 'dayPick'; id: string; question: string; note?: string; options: ChoiceOption[]; pending: DayPickPending }
  /** A request another member (or this one, on another device) started that is still running, from the shared chat. */
  | { kind: 'running'; id: string; working: ChatWorking }
  /** The AI looked at a request and nothing has to change: its note, with no proposal behind it (the server's `answer` result). */
  | { kind: 'nothing'; id: string; notes: string[]; title?: string }
  /** A suggest job finished: the places Waymark added (named from the trip) and its note. `title` says how many. */
  | { kind: 'suggested'; id: string; title: string; names: string[]; note: string }
/** A planning job in progress: the step list shown in the AI turn (inside `entryId` when it answers a choice). */
export type ChatWorking = { steps: string[]; entryId?: string; startedAt: number }

const letter = (index: number) => String.fromCharCode(65 + index)
const warnInk = p.warnInk

/** Chat tab header (#1): Fraunces 24 title, teal dot + "Waymark · #channel", Trip memory pill. */
export function ChatHeader({ channel, note, live = true, onMemory }: { channel: string; note?: string; live?: boolean; onMemory(): void }) {
  const wide = useWide() // Wide: the header lines up with the 760px conversation column below it.
  return <View style={[{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    wide ? { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 20 } : null]}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Title size={24} style={{ lineHeight: 28 }}>AI assistant</Title>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
        <StatusDot color={live ? p.teal : p.muted} />
        <Text numberOfLines={1} style={[font('body', 400), { fontSize: 12.5, lineHeight: 18, color: p.soft, flexShrink: 1 }]}>
          Waymark · #{channel}{note ? ` · ${note}` : ''}
        </Text>
      </View>
    </View>
    <PillLink label="Trip memory" icon="history" onPress={onMemory} style={{ marginTop: -4 }} />
  </View>
}

export function ChatScreen({
  view, context, busy, conversation, clarify, working, statuses = {}, draft = '', onDraftTaken, planning = true, suggestions = false, offline = false, readOnly, readOnlyPlaceholder = 'Offline', decideNote, history,
  date, refreshing = false, onRefresh, onQuick, onDayPick, onSend, onPick, onPoll, onDecide, onReview, onAlternative, onResetContext, onMemory,
}: {
  view: TripView; context: ChatContext | null; busy: boolean; conversation: ChatEntry[]; clarify: Clarification | null
  working: ChatWorking | null; planning?: boolean; /** Suggest places is on: the quick buttons offer Find places. */ suggestions?: boolean; offline?: boolean
  /** Why nothing can be sent right now (the trip is a saved copy): the composer is disabled and says so. */
  readOnly?: string
  /** The composer's placeholder while `readOnly` is set. */
  readOnlyPlaceholder?: string
  /** Set when the apply policy keeps Apply and Keep original from this person: the cards show it instead of the buttons. */
  decideNote?: string
  /** The shared chat read from the server: still loading, why it could not be read, and the older entries not yet loaded. Left out for the offline demo. */
  history?: { loading: boolean; error?: string; onRetry(): void; earlier: boolean; loadingEarlier: boolean; onEarlier(): void }
  /** The day selected on Trip: the quick buttons are about it. */
  date: string
  /** Pull to refresh re-reads the trip. */
  refreshing?: boolean; onRefresh?(): void
  onQuick(prompt: QuickPrompt): void
  onDayPick(entryId: string, date: string): void
  /** Proposal statuses known outside `view.pending` (e.g. after a decision on the proposal screen). */
  statuses?: Record<string, Proposal['status']>
  /** Text that could not be sent (a request was running): placed in the composer for the user to send. */
  draft?: string; onDraftTaken?(): void
  onSend(text: string): void
  onPick(entryId: string, optionId: string): void
  onPoll(summary: SavedSummary, optionId: string): void
  onDecide(card: ProposalCard, action: 'apply' | 'reject'): void
  onReview(proposalId: string): void
  onAlternative?(card: ProposalCard): void
  onResetContext(): void
  onMemory(): void
}) {
  const wide = useWide()
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!draft) return
    setMessage((old) => old.trim() ? `${old}\n${draft}` : draft)
    onDraftTaken?.()
  }, [draft]) // eslint-disable-line react-hooks/exhaustive-deps
  const scroller = useRef<ScrollView>(null)
  // Loading older entries grows the thread at the top: the view stays where it is instead of jumping to the newest message.
  const hold = useRef(0)
  const loadingEarlier = !!history?.loadingEarlier
  useEffect(() => { if (!loadingEarlier) hold.current = Math.min(hold.current, Date.now() + 600) }, [loadingEarlier])
  const summary = view.memory.summaries.findLast((entry) => !!entry.poll)
  const poll = summary?.poll
  const days = dateRange(view.trip.firstDate, view.trip.lastDate)
  const quick = quickPrompts(view, date, suggestions)
  const inThread = new Set(conversation.flatMap((entry) => entry.kind === 'proposal' ? [entry.card.proposal.id]
    : entry.kind === 'choice' && entry.card ? [entry.card.proposal.id] : []))
  const waiting = view.pending.filter((proposal) => !inThread.has(proposal.id))
  const pollInThread = conversation.some((entry) => (entry.kind === 'choice' && entry.origin.kind === 'poll' && entry.origin.summaryId === summary?.id)
    || (entry.kind === 'dayPick' && entry.pending.summaryId === summary?.id))
  const statusOf = (card: ProposalCard): Proposal['status'] | 'applied' | 'kept' => card.outcome?.kind
    ?? (view.pending.some((proposal) => proposal.id === card.proposal.id) ? 'pending' : statuses[card.proposal.id] ?? 'stale')
  const cardProps = { view, busy, statusOf, onDecide, onReview, onMemory, decideNote, onAlternative }

  // Thread items that were not there on an earlier commit fade in; the ones already shown (or shown when the tab opened) stay still.
  const seen = useRef<Set<string> | null>(null)
  const shown: string[] = []
  const arrive = (key: string, node: ReactNode, style?: StyleProp<ViewStyle>) => {
    shown.push(key)
    return <FadeIn key={key} y={8} play={!!seen.current && !seen.current.has(key)} style={style}>{node}</FadeIn>
  }
  useEffect(() => { seen.current = new Set([...(seen.current ?? []), ...shown]) })

  function submit() {
    const text = message.trim()
    if (!text || busy || readOnly) return
    setMessage('')
    onSend(text)
  }

  // Wide: the scroll area spans the main area (so its scrollbar sits at the edge) while the thread and composer share one 760px column.
  const column: ViewStyle = { width: '100%', maxWidth: 760, alignSelf: 'center' }
  return <KeyboardAvoidingView style={wide ? { flex: 1, width: '100%' } : { flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView ref={scroller} onContentSizeChange={() => { if (!refreshing && Date.now() > hold.current) scroller.current?.scrollToEnd({ animated: true }) }} keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={p.accent} colors={[p.accent]} /> : undefined}
      style={{ flex: 1, borderTopWidth: 1, borderColor: p.line }}
      contentContainerStyle={wide ? { ...column, paddingTop: 20, paddingHorizontal: 20, paddingBottom: 18, gap: 16 } : { paddingTop: 8, paddingHorizontal: 16, paddingBottom: 14, gap: 14 }}>
      {!!history?.earlier && <Button label={history.loadingEarlier ? 'Loading earlier messages…' : 'Load earlier'} kind="quiet" height={36} icon="history"
        accessibilityLabel="Load earlier messages" disabled={history.loadingEarlier} style={{ alignSelf: 'center' }}
        onPress={() => { hold.current = Number.MAX_SAFE_INTEGER; history.onEarlier() }} />}
      {!!history?.loading && <Text accessibilityLiveRegion="polite" style={[font('body', 400), { fontSize: 13, color: p.soft, textAlign: 'center' }]}>Loading the conversation…</Text>}
      {!!history?.error && <View style={{ alignItems: 'center', gap: 6 }}>
        <Text accessibilityRole="alert" style={[font('body', 400), { fontSize: 13, color: p.warnInk, textAlign: 'center' }]}>{history.error}</Text>
        <Button label="Try again" kind="quiet" height={36} onPress={history.onRetry} />
      </View>}

      {!planning && <AiTurn><AiBubble>
        <Text style={[font('body', 700), bubbleText]}>Chat is not connected here</Text>
        <Text style={[font('body', 400), bubbleText, { color: p.soft }]}>This server has no AI planner turned on. Itinerary review and manual changes still work.</Text>
      </AiBubble></AiTurn>}

      {waiting.length > 0 && <AiTurn>
        <AiBubble><Text style={[font('body', 400), bubbleText]}>{waiting.length === 1 ? 'A change is waiting for review.' : `${waiting.length} changes are waiting for review.`}</Text></AiBubble>
        {waiting.map((proposal) => arrive(`waiting:${proposal.id}`, <ProposalView {...cardProps} card={{ proposal, before: view.accepted?.itinerary ?? null, draft: false }} />))}
      </AiTurn>}

      {planning && !conversation.length && !history?.loading && <AiTurn>
        <AiBubble>
          <Text style={[font('body', 700), bubbleText]}>{view.accepted ? 'What should we plan next?' : 'Draft the first itinerary'}</Text>
          <Text style={[font('body', 400), bubbleText]}>{view.accepted
            ? 'I plan from the places your group saved. You’ll see a preview before anything changes.'
            : 'I’ll use saved places and notes to draft your trip, then you review it before you apply.'}</Text>
          {offline && <Text style={[font('body', 400), bubbleText, { color: p.muted, fontSize: 13 }]}>This offline demo uses scripted replies. Try planning all {days.length} days, Day 2 afternoon, or leaving later on Day 3.</Text>}
        </AiBubble>
        {quick.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {quick.map((prompt, at) => <Button key={prompt.label} label={prompt.label} icon={at === 0 ? 'sparkle' : undefined} height={36} disabled={busy} onPress={() => onQuick(prompt)} />)}
        </View>}
      </AiTurn>}

      {planning && !!poll && !!summary && !context && !clarify && !pollInThread && <AiTurn>
        <AiBubble><Text style={[font('body', 400), bubbleText]}>{poll.question}</Text></AiBubble>
        <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 18, color: p.soft }]}>Saved poll from Discord · Picking an option previews a change. It does not change the votes.</Text>
        <Options>{poll.options.map((option, at) => <OptionCard key={option.id} index={at} selected={false} disabled={busy}
          option={{ id: option.id, label: option.label, detail: votesLine(option.voterIds, view) }} onPress={() => onPoll(summary, option.id)} />)}</Options>
      </AiTurn>}

      {conversation.map((entry, index) => {
        if (entry.kind === 'running') return arrive(entry.id, <AiTurn><WorkingCard working={entry.working} /></AiTurn>)
        if (entry.kind === 'nothing') return arrive(entry.id, <AiTurn><View style={cardFrame}><NothingNote notes={entry.notes} title={entry.title} /></View></AiTurn>)
        if (entry.kind === 'suggested') return arrive(entry.id, <AiTurn><View style={cardFrame}><SuggestedNote title={entry.title} names={entry.names} note={entry.note} /></View></AiTurn>)
        if (entry.kind === 'proposal') return arrive(entry.id, <AiTurn>
          {working?.entryId === entry.id ? <WorkingCard working={working} /> : <ProposalView {...cardProps} card={entry.card} />}
        </AiTurn>)
        if (entry.kind === 'choice') {
          const picked = entry.options.findIndex((option) => option.id === entry.picked)
          const status = entry.card && statusOf(entry.card)
          const settled = status === 'applied' || status === 'accepted'
          return arrive(entry.id, <>
            <AiTurn>
              <AiBubble><Text style={[font('body', 400), bubbleText]}>{entry.question}</Text></AiBubble>
              {!!entry.note && <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 18, color: p.soft }]}>{entry.note}</Text>}
              <Options>{entry.options.map((option, at) => <OptionCard key={option.id} index={at} option={option} selected={option.id === entry.picked}
                disabled={busy || !planning || !!settled} onPress={() => onPick(entry.id, option.id)} />)}</Options>
            </AiTurn>
            {picked >= 0 && arrive(`${entry.id}:pick`, entry.pickedBy
              ? <MemberBubble author={entry.pickedBy} text={`${letter(picked)} · ${shortLabel(entry.options[picked].label)}`} />
              : <UserBubble text={`${letter(picked)} · ${shortLabel(entry.options[picked].label)}`} author={entry.mine ? 'You' : undefined} />)}
            {working?.entryId === entry.id ? arrive(`${entry.id}:working`, <AiTurn><WorkingCard working={working} /></AiTurn>)
              : entry.running ? arrive(`${entry.id}:working`, <AiTurn><WorkingCard working={entry.running} /></AiTurn>)
              : entry.card ? arrive(`${entry.id}:card`, <AiTurn><ProposalView {...cardProps} card={entry.card} /></AiTurn>) : null}
          </>, { gap: 14 })
        }
        if (entry.kind === 'dayPick') return arrive(entry.id, <AiTurn>
          <AiBubble><Text style={[font('body', 400), bubbleText]}>{entry.question}</Text></AiBubble>
          {!!entry.note && <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 18, color: p.soft }]}>{entry.note}</Text>}
          <Options>{entry.options.map((option, at) => <OptionCard key={option.id} index={at} option={option} selected={false}
            disabled={busy || !planning} onPress={() => onDayPick(entry.id, option.id)} />)}</Options>
        </AiTurn>, { gap: 14 })
        const key = entry.key ?? `msg:${index}`
        if (entry.role === 'member') return arrive(key, <MemberBubble author={entry.author} text={entry.text} former={entry.former} />)
        return entry.role === 'you' ? arrive(key, <UserBubble text={entry.text} author={entry.author} />)
          : arrive(key, <AiTurn><AiBubble><Text style={[font('body', 400), bubbleText]}>{entry.text}</Text></AiBubble></AiTurn>)
      })}

      {!!working && !working.entryId && arrive('working', <AiTurn><WorkingCard working={working} /></AiTurn>)}

    </ScrollView>

    {!!context && <View style={wide ? { borderTopWidth: 1, borderColor: p.line, backgroundColor: p.bg } : null}>
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 14, paddingRight: 6, backgroundColor: p.bg },
        wide ? { ...column, paddingLeft: 20, paddingRight: 12 } : { borderTopWidth: 1, borderColor: p.line }]}>
        <Icon name="pin" size={15} color={p.soft} />
        <Text numberOfLines={1} style={[font('body', 500), { flex: 1, fontSize: 12.5, color: p.soft }]}>Context · {context.label}</Text>
        <IconButton icon="close" variant="ghost" size={32} iconSize={16} accessibilityLabel="Clear context" onPress={onResetContext} />
      </View>
    </View>}
    {planning && (wide
      ? <View style={{ borderTopWidth: 1, borderColor: p.line, backgroundColor: p.bg }}>
        {!!readOnly && <Text accessibilityRole="alert" style={[font('body', 500), { ...column, paddingHorizontal: 20, paddingTop: 10, fontSize: 13, color: p.soft }]}>{readOnly}</Text>}
        <Composer value={message} onChangeText={setMessage} onSend={submit} placeholder={readOnly ? readOnlyPlaceholder : clarify ? 'Reply to AI' : 'Message AI'} style={{ ...column, borderTopWidth: 0, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 20 }}
          accessibilityLabel={clarify ? 'Reply to AI' : 'Message AI'} disabled={!!readOnly} sendDisabled={busy || !!readOnly || !message.trim()} />
      </View>
      : <>
        {!!readOnly && <Text accessibilityRole="alert" style={[font('body', 500), { paddingHorizontal: 16, paddingTop: 8, fontSize: 13, color: p.soft, backgroundColor: p.bg }]}>{readOnly}</Text>}
        <Composer value={message} onChangeText={setMessage} onSend={submit} placeholder={readOnly ? readOnlyPlaceholder : clarify ? 'Reply to AI' : 'Message AI'}
          accessibilityLabel={clarify ? 'Reply to AI' : 'Message AI'} disabled={!!readOnly} sendDisabled={busy || !!readOnly || !message.trim()} />
      </>)}
  </KeyboardAvoidingView>
}

export function votesLine(voterIds: readonly string[], view: TripView) {
  if (!voterIds.length) return 'No votes yet'
  const names = voterIds.map((id) => personLabel(view, id))
  return `${voterIds.length} ${voterIds.length === 1 ? 'vote' : 'votes'} · ${names.join(', ')}`
}

// ---------------------------------------------------------------------------------------------------------------
// Thread pieces

const bubbleText = { fontSize: 14.5, lineHeight: 22, color: p.ink } as const

function AiAvatar() {
  return <View accessible accessibilityLabel="AI" style={{
    width: 28, height: 28, borderRadius: 14, backgroundColor: p.hl2, borderWidth: stroke, borderColor: p.ink, alignItems: 'center', justifyContent: 'center',
  }}><Icon name="sparkle" size={15} color={p.ink} /></View>
}

/** AI turn: 28px avatar beside a column of bubbles and cards. */
function AiTurn({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
    <AiAvatar />
    <View style={{ flex: 1, minWidth: 0, gap: 8 }}>{children}</View>
  </View>
}

function AiBubble({ children }: { children: ReactNode }) {
  return <View style={{
    paddingVertical: 10, paddingHorizontal: 14, gap: 4, backgroundColor: p.card, borderWidth: 1, borderColor: p.line,
    borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomRightRadius: 16, borderBottomLeftRadius: 4,
  }}>{children}</View>
}

/** A message of the viewer, right-aligned; in a shared chat with a small "You" above it (`author`). */
function UserBubble({ text, author }: { text: string; author?: string }) {
  const wide = useWide()
  return <View style={{ alignSelf: 'flex-end', maxWidth: wide ? 520 : 280, gap: 3, alignItems: 'flex-end' }}>
    {!!author && <Text style={[font('body', 500), { fontSize: 11.5, color: p.soft, marginRight: 4 }]}>{author}</Text>}
    <View accessible accessibilityLabel={author ? `${author}: ${text}` : undefined} style={{
      paddingVertical: 10, paddingHorizontal: 14, backgroundColor: p.accent,
      borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomRightRadius: 4, borderBottomLeftRadius: 16,
    }}><Text style={[font('body', 400), { fontSize: 14.5, lineHeight: 22, color: p.onaccent }]}>{text}</Text></View>
  </View>
}

/** Another member's message in a shared chat: left-aligned with their name above it (muted when they left). */
function MemberBubble({ author = 'Member', text, former = false }: { author?: string; text: string; former?: boolean }) {
  const wide = useWide()
  return <View style={{ alignSelf: 'flex-start', maxWidth: wide ? 520 : 280, gap: 3 }}>
    <Text style={[font('body', 500), { fontSize: 11.5, color: former ? p.muted : p.soft, marginLeft: 4 }]}>{author}</Text>
    <View accessible accessibilityLabel={`${author}: ${text}`} style={{
      paddingVertical: 10, paddingHorizontal: 14, backgroundColor: former ? p.card2 : p.hl, borderWidth: 1, borderColor: p.line2,
      borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomRightRadius: 16, borderBottomLeftRadius: 4,
    }}><Text style={[font('body', 400), { fontSize: 14.5, lineHeight: 22, color: former ? p.soft : p.ink }]}>{text}</Text></View>
  </View>
}

/** A/B/C choices: stacked on a phone; a row of cards that wraps when it gets narrow on a wide screen. */
function Options({ children }: { children: ReactNode }) {
  const wide = useWide()
  return wide ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View> : <>{children}</>
}

function OptionCard({ option, index, selected, disabled, onPress }: {
  option: ChoiceOption; index: number; selected: boolean; disabled: boolean; onPress(): void;
}) {
  const wide = useWide()
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} accessibilityLabel={`Option ${letter(index)}: ${option.label}${option.detail ? `, ${option.detail}` : ''}`}
    onPress={onPress} disabled={disabled}
    style={({ pressed, hovered }: PressState) => ({
      minHeight: 56, paddingVertical: 10, paddingHorizontal: selected ? 11.5 : 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
      borderWidth: selected ? 2 : 1, borderColor: selected ? p.ink : wide && hovered && !disabled ? p.ink : p.line2,
      backgroundColor: selected ? p.hl : wide && hovered && !disabled ? p.bg : p.card,
      opacity: disabled && !selected ? 0.6 : pressed ? 0.75 : 1,
      ...(wide ? { flexGrow: 1, flexShrink: 1, flexBasis: 200 } : null),
    })}>
    <View style={{
      width: 26, height: 26, borderRadius: 13, borderWidth: stroke, borderColor: p.ink, backgroundColor: selected ? p.accent : p.bg,
      alignItems: 'center', justifyContent: 'center',
    }}><Mono size={12} color={selected ? p.onaccent : p.ink} style={{ lineHeight: 16 }}>{letter(index)}</Mono></View>
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text style={[font('body', 700), { fontSize: 14.5, lineHeight: 20, color: p.ink }]}>{option.label}</Text>
      {!!option.detail && <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.soft }]}>{option.detail}</Text>}
    </View>
  </Pressable>
}

/** #17 Working: step list with done ✓ / spinner / pending circles. Steps advance on a timer while the job runs. */
function WorkingCard({ working }: { working: ChatWorking }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [])
  const step = Math.min(working.steps.length - 1, Math.max(0, Math.floor((now - working.startedAt) / 650)))
  return <View accessibilityLiveRegion="polite" accessibilityLabel={`Working: ${working.steps[step]}`}
    style={{ borderWidth: stroke, borderColor: p.ink, borderRadius: 12, backgroundColor: p.card, paddingVertical: 6, paddingHorizontal: 14 }}>
    {working.steps.map((text, index) => {
      const state = index < step ? 'done' : index === step ? 'busy' : 'todo'
      return <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
        <View style={{
          width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
          backgroundColor: state === 'done' ? p.accent : state === 'busy' ? p.hl : 'transparent',
          borderWidth: state === 'done' ? 0 : 2, borderColor: state === 'busy' ? p.accent : p.line2,
        }}>
          {state === 'done' && <Icon name="check" size={14} color={p.onaccent} strokeWidth={3.4} />}
          {state === 'busy' && <Spinner />}
        </View>
        <Text style={[font('body', state === 'done' ? 500 : state === 'busy' ? 700 : 400), { flex: 1, fontSize: 14.5, lineHeight: 20, color: state === 'todo' ? p.muted : p.ink }]}>{text}</Text>
      </View>
    })}
  </View>
}

function Spinner() {
  const turn = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }))
    loop.start()
    return () => loop.stop()
  }, [turn])
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] })
  return <Animated.View style={{ transform: [{ rotate }] }}><Icon name="spinner" size={14} color={p.accent} strokeWidth={3.2} /></Animated.View>
}

// ---------------------------------------------------------------------------------------------------------------
// Proposal cards

type CardProps = {
  card: ProposalCard; view: TripView; busy: boolean
  statusOf(card: ProposalCard): Proposal['status'] | 'applied' | 'kept'
  onDecide(card: ProposalCard, action: 'apply' | 'reject'): void
  onReview(proposalId: string): void
  onMemory(): void
  decideNote?: string
  /** Plan B: asks Waymark for the other plan the proposal offers, in place of this one. */
  onAlternative?(card: ProposalCard): void
}

const cardFrame: StyleProp<ViewStyle> = { borderWidth: stroke, borderColor: p.ink, borderRadius: 12, backgroundColor: p.card, overflow: 'hidden' }

function ProposalView(props: CardProps) {
  return props.card.draft ? <DraftCard {...props} /> : <DiffCard {...props} />
}

/** Accent band with a mono label and, on the first band, a "Review" link to the full proposal screen. */
function Band({ label, onReview }: { label: string; onReview?(): void }) {
  return <View style={{ minHeight: 32, paddingLeft: 12, paddingRight: 6, backgroundColor: p.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
    <Mono size={11} weight={400} color={p.onaccent} letterSpacing={1.2}>{label}</Mono>
    {!!onReview && <Pressable accessibilityRole="link" accessibilityLabel="Review the full proposal" onPress={onReview} hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({ minHeight: 32, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 2, opacity: pressed ? 0.6 : 1 })}>
      <Text style={[font('body', 700), { fontSize: 12.5, color: p.onaccent }]}>Review</Text>
      <Icon name="chevronRight" size={14} color={p.onaccent} strokeWidth={2.4} />
    </Pressable>}
  </View>
}

/** "Nothing to change" and the model's note on why: the band, the line and the note(s). The same for a proposal that changes nothing and for the server's `answer` result. */
function NothingNote({ notes, title, onReview }: { notes: string[]; title?: string; onReview?(): void }) {
  return <>
    <Band label={title ? 'UPDATED' : 'NOTHING TO CHANGE'} onReview={onReview} />
    <View style={{ paddingVertical: 10, paddingHorizontal: 12, gap: 6 }}>
      <Text style={[font('body', 700), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{title ?? 'Nothing to change'}</Text>
      {notes.map((text) => <Text key={text} style={[font('body', 400), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{text}</Text>)}
    </View>
  </>
}

/** The result of Suggest places: how many were added, their names, and the AI's note. The places themselves are in the Suggested by AI group. */
function SuggestedNote({ title, names, note }: { title: string; names: string[]; note: string }) {
  return <>
    <Band label="SUGGESTED PLACES" />
    <View style={{ paddingVertical: 10, paddingHorizontal: 12, gap: 6 }}>
      <Text style={[font('body', 700), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{title}</Text>
      {names.map((name) => <Text key={name} style={[font('body', 500), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{`• ${name}`}</Text>)}
      {!!note && <Text style={[font('body', 400), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{note}</Text>}
      {names.length > 0 && <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 18, color: p.soft }]}>They are under Suggested by AI on the Trip and Map tabs. Keep the ones you like.</Text>}
    </View>
  </>
}

function Footer({ card, view, busy, statusOf, onDecide, decideNote, onAlternative }: CardProps) {
  const status = statusOf(card)
  if (status === 'pending' && decideNote) return <View accessible accessibilityLabel={decideNote} style={{ minHeight: 44, paddingHorizontal: 12, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <Icon name="blocked" size={16} color={p.soft} />
    <Text style={[font('body', 500), { flex: 1, fontSize: 13, lineHeight: 18, color: p.soft }]}>{decideNote}</Text>
  </View>
  // A plan that changes nothing has nothing to apply: one way out, which closes it and leaves the itinerary as it is.
  if (status === 'pending' && isEmptyProposal(card.proposal, view.accepted?.itinerary)) return <View style={{ paddingHorizontal: 12, paddingBottom: 10, flexDirection: 'row' }}>
    <Button kind="quiet" label="Close" disabled={busy} onPress={() => onDecide(card, 'reject')} />
  </View>
  const alternative = card.proposal.alternative
  if (status === 'pending') return <View>
    <ButtonPair height={42} disabled={busy} style={{ paddingHorizontal: 12, paddingBottom: alternative && onAlternative ? 4 : 10 }}
      primary={{ label: 'Apply', onPress: () => onDecide(card, 'apply') }} secondary={{ label: 'Keep original', onPress: () => onDecide(card, 'reject') }} />
    {alternative && onAlternative && <View style={{ paddingHorizontal: 12, paddingBottom: 10, flexDirection: 'row' }}>
      <Button kind="quiet" icon="spark" label={`Plan B: ${alternative.label}`} disabled={busy} onPress={() => onAlternative(card)} />
    </View>}
  </View>
  const line = decidedLine(status, card.proposal.base.planVersion, card.outcome?.version, view.accepted?.version)
  const icon = status === 'applied' || status === 'accepted' ? line.current ? 'check' : 'history' : status === 'kept' || status === 'rejected' ? 'close' : 'history'
  const color = !line.current ? p.muted : icon === 'check' ? p.accent : p.soft
  return <View style={{ minHeight: 44, paddingHorizontal: 12, paddingBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
    <Icon name={icon} size={16} color={color} strokeWidth={2.4} />
    <Text style={[font('body', 700), { flex: 1, fontSize: 13.5, color }]}>{line.text}</Text>
  </View>
}

function ClarifyRow({ items, onPress }: { items: string[]; onPress(): void }) {
  if (!items.length) return null
  return <Pressable accessibilityRole="button" accessibilityLabel={`${items.length} to clarify: ${items.join(', ')}. Open Trip memory`} onPress={onPress}
    style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.6 : 1 })}>
    <Icon name="warning" size={16} color={p.warn} />
    <Text numberOfLines={2} style={[font('body', 400), { flex: 1, fontSize: 13.5, lineHeight: 19, color: warnInk }]}>{items.length} to clarify · {items.join(', ')}</Text>
  </Pressable>
}

/** #17 Draft ready: date band, DAY rows with stop counts, items to clarify, Apply / Keep original. */
function DraftCard(props: CardProps) {
  const { card, view, onReview, onMemory } = props
  const days = card.proposal.preview.days
  const lines = draftLines(card.proposal.preview, view.memory.candidates)
  const tripDays = dateRange(view.trip.firstDate, view.trip.lastDate)
  const range = days.length ? `${monthDay(days[0].date)} – ${monthDay(days.at(-1)!.date)}` : 'DRAFT'
  return <View style={cardFrame}>
    <Band label={range} onReview={() => onReview(card.proposal.id)} />
    <View style={{ paddingTop: 4, paddingHorizontal: 12, paddingBottom: 8 }}>
      {lines.map((line) => <View key={line.date} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 4, borderBottomWidth: 1, borderColor: p.line }}>
        <Mono size={12} style={{ width: 52 }}>DAY {tripDays.indexOf(line.date) + 1 || '?'}</Mono>
        <Text style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19, color: p.ink }]}>
          {[line.city, line.names.join(', ') || 'Free day'].filter(Boolean).join(' · ')}
        </Text>
        <Mono size={12} weight={400} color={p.muted}>{line.stops}</Mono>
      </View>)}
      <ClarifyRow items={clarifyItems(card.proposal, view.memory.candidates)} onPress={onMemory} />
    </View>
    <Footer {...props} />
  </View>
}

const badges = {
  add: { bg: p.hl, icon: 'plus', color: p.ink },
  move: { bg: categories.shop.bg, icon: 'arrowRight', color: p.amber },
  remove: { bg: p.warnBg, icon: 'minus', color: p.warn },
} as const

/** #1 Day diff: accent DAY band per changed day; rows with a +/~/− badge, 82px mono time column, name and category chip. */
function DiffCard(props: CardProps) {
  const { card, view, onReview, onMemory } = props
  const tripDays = dateRange(view.trip.firstDate, view.trip.lastDate)
  const changes = diffDays(card.proposal.preview, card.before)
  const find = (id: string) => view.memory.candidates.find((candidate) => candidate.id === id)
  // The model's note is shown as the explanation of an empty plan, so it is not repeated as a warning row.
  const empty = isEmptyProposal(card.proposal, view.accepted?.itinerary) && !changes.length
  const warnings = empty ? [] : card.proposal.warnings.map((warning) => warning.message)
  return <View style={cardFrame}>
    {!changes.length && (empty
      ? <NothingNote notes={proposalNote(card.proposal)} onReview={() => onReview(card.proposal.id)} />
      : <>
        <Band label="PREVIEW" onReview={() => onReview(card.proposal.id)} />
        <View style={{ paddingVertical: 10, paddingHorizontal: 12, gap: 6 }}>
          {(card.proposal.differences.length ? card.proposal.differences : ['Review the itinerary preview.']).map((text) =>
            <Text key={text} style={[font('body', 400), { fontSize: 14, lineHeight: 20, color: p.ink }]}>{text}</Text>)}
        </View>
      </>)}
    {changes.map((day, at) => <View key={day.date}>
      <Band label={`DAY ${tripDays.indexOf(day.date) + 1 || '?'}`} onReview={at === 0 ? () => onReview(card.proposal.id) : undefined} />
      <View style={{ paddingVertical: 10, paddingHorizontal: 12, gap: 8 }}>
        {!!day.departure && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Badge kind="move" />
          <Mono size={12} color={p.amber} style={{ width: 82 }}>{day.departure.to}</Mono>
          <Text style={[font('body', 700), { flex: 1, fontSize: 14, color: p.ink }]}>Leave <Text style={[font('mono', 400), { color: p.muted, textDecorationLine: 'line-through' }]}>{day.departure.from}</Text></Text>
        </View>}
        {day.rows.map((row) => {
          const candidate = find(row.candidateId)
          const removed = row.kind === 'remove'
          return <View key={`${row.kind}-${row.stopId}`} accessible accessibilityLabel={`${removed ? 'Removed' : row.kind === 'add' ? 'Added' : 'Moved'}: ${candidate?.label ?? 'Saved place'}, ${row.time}${row.oldTime ? `, was ${row.oldTime}` : ''}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, opacity: removed ? 0.72 : 1 }}>
            <Badge kind={row.kind} />
            <View style={{ width: 82 }}>
              <Mono size={12} color={row.kind === 'move' ? p.amber : p.ink} style={removed ? { textDecorationLine: 'line-through' } : undefined}>{row.time}</Mono>
              {!!row.oldTime && <Mono size={11} weight={400} color={p.muted} style={{ textDecorationLine: 'line-through' }}>{row.oldTime}</Mono>}
            </View>
            <Text numberOfLines={2} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 19, color: p.ink }, removed ? { textDecorationLine: 'line-through' } : null]}>{candidate?.label ?? 'Saved place'}</Text>
            <CategoryChip tags={candidate?.tags} size="sm" />
          </View>
        })}
      </View>
    </View>)}
    {warnings.length > 0 && <View style={{ paddingHorizontal: 12 }}><ClarifyRow items={warnings} onPress={onMemory} /></View>}
    <Footer {...props} />
  </View>
}

function Badge({ kind }: { kind: keyof typeof badges }) {
  const badge = badges[kind]
  return <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: badge.bg, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={badge.icon} size={12} color={badge.color} strokeWidth={3} />
  </View>
}
