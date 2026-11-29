import { useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { ReadScope, TripPatch, TripView } from '@waymark/contracts'
import {
  Avatar, Button, Copy, ErrorText, Heading, Icon, Meta, Mono, Panel, Title, common, dateRange, font, memberColor, p, stroke, useRefresh,
} from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { useConfirm } from '../../ui/confirm'
import type { PressState } from '../../ui/hover'
import { collectionSummary, readsNotice, scopeChoices } from './collection'
import { buildTripPatch, dateChange, dateChangeHint, formFromTrip, impactMessage, planImpact, updateErrorMessage } from './trip-edit'
import type { TripForm } from './create-trip'
import { card, Row } from './rows'
import { TripFields, useTripPickers, zoneText } from './TripFields'

export { card, Row } from './rows'

type PreviewScenario = 'standard' | 'no-summary' | 'empty'

const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

/** Manage tab (#7, Manage.dc.html): trip basics, members, the Discord bot, Trip memory and export. */
export function ManageScreen({ view, actor, busy, preview, connection, onMemory, onShare, onExport, onPause, onResume, onCollect, onUpdateTrip, onRefresh, onConnect, onSignIn, onExit, exitLabel = 'Disconnect test session', onResetDemo, onSwitchTrip }: {
  view: TripView; actor: string; busy: boolean; preview: boolean; onMemory(): void; onShare?: () => void; onExport(): void;
  onPause(): void
  /** Starts or resumes collection from now on. Used for "Start collecting" when `onCollect` is not given. */ onResume?(): void
  /** Starts or resumes collection with the chosen scope (`collect`). Offers the "include earlier messages" choice when given. */ onCollect?(scope: ReadScope): void
  /** Sends the edited trip settings (`update_trip`). Resolves when saved and throws the server's refusal, which the form shows. The Edit control is hidden without it. */
  onUpdateTrip?(patch: TripPatch): Promise<void>
  /** Pull to refresh: re-reads the trip. */ onRefresh?(): Promise<unknown>
  onConnect?: () => void; onSignIn?: () => void; onExit?: () => void; exitLabel?: string;
  onResetDemo?: (scenario: PreviewScenario) => void
  /** "Offline demo", "Test server" or "Connected". */ connection?: string
  onSwitchTrip?(): void
}) {
  const wide = useWide()
  const confirm = useConfirm()
  const refresh = useRefresh(onRefresh)
  const [finish, setFinish] = useState(false)
  const [scope, setScope] = useState<ReadScope>({ mode: 'from_now' })
  // Editing the trip's settings: the form, the trip as it was when the form opened (so only what the person changed is sent), and the result.
  const [form, setForm] = useState<TripForm | null>(null)
  const baseTrip = useRef(view.trip)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (field: keyof TripForm) => (value: string) => { setFormError(''); setForm((old) => old && { ...old, [field]: value }) }
  const pickers = useTripPickers(form ?? formFromTrip(view.trip), set)
  const trip = view.trip
  const accepted = view.accepted
  const details = trip.details
  const days = dateRange(trip.firstDate, trip.lastDate).length
  const summary = collectionSummary(view)
  const status = view.collection === 'active' ? { text: summary.status, bg: p.tealBg, fg: p.tealInk, dot: p.teal }
    : { text: summary.status, bg: p.card2, fg: p.soft, dot: p.idle }
  const startCollecting = onCollect ? () => onCollect(scope) : onResume
  const canStart = !!startCollecting && view.collection !== 'active'

  function openEdit() {
    baseTrip.current = view.trip
    setForm(formFromTrip(view.trip))
    setFormError('')
  }
  async function save() {
    if (!form || !onUpdateTrip) return
    const built = buildTripPatch(baseTrip.current, form)
    if (!built.ok) { setFormError(built.message); return }
    if (!built.patch) { setForm(null); return }
    const impact = planImpact(view, built.patch)
    if (impact && !await confirm({ title: 'Change the plan for everyone?', message: impactMessage(impact), confirmLabel: 'Change trip', destructive: true })) return
    setSaving(true)
    try {
      await onUpdateTrip(built.patch)
      setForm(null)
    } catch (err) {
      setFormError(updateErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }
  const change = form ? dateChange(baseTrip.current, form.firstDate, form.lastDate) : { kind: 'none' as const }
  const detailsCard = (
      <View style={card}>
        <Row label="Dates">
          <Copy size={15} weight={500} style={common.grow}>{monthDay(trip.firstDate)} – {monthDay(trip.lastDate)}</Copy>
          <Mono size={14}>{days} {days === 1 ? 'day' : 'days'}</Mono>
        </Row>
        <Row label="Time zone"><Copy size={15} weight={500} style={common.grow}>{zoneText(trip.timezone, trip.firstDate)}</Copy></Row>
        <Row label="Cities">
          {details?.cities.length ? <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {details.cities.map((city) => <Pill key={city} label={city} border={p.ink} size={14} />)}
          </View> : <Missing />}
        </Row>
        <Row label="Stay">{details?.stay ? <Copy size={15} weight={500} style={common.grow}>{details.stay}</Copy> : <Missing />}</Row>
        <Row label="Flights">{details?.flights ? <Copy size={15} weight={500} style={common.grow}>{details.flights}</Copy> : <Missing />}</Row>
        <Row label="Pace" last>
          {details?.pace.length ? <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {details.pace.map((pace, index) => index === 0
              ? <Pill key={pace} label={pace} bg={p.hl} weight={700} />
              : <Pill key={pace} label={pace} border={p.line2} />)}
          </View> : <Missing />}
        </Row>
        {!!onUpdateTrip && <Pressable accessibilityRole="button" accessibilityLabel="Edit trip details" onPress={openEdit} disabled={busy}
          style={({ pressed }) => ({ minHeight: 52, borderTopWidth: 1, borderColor: p.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: busy ? 0.45 : pressed ? 0.7 : 1 })}>
          <Icon name="edit" size={16} strokeWidth={2.2} />
          <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>Edit</Text>
        </Pressable>}
      </View>
  )
  const editCard = form && (
    <View style={{ gap: 14 }}>
      <TripFields form={form} set={set} disabled={saving} openDates={pickers.openDates} openZone={pickers.openZone} dateHint={dateChangeHint(change)} />
      {!!formError && <ErrorText message={formError} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button grow kind="primary" label={saving ? 'Saving…' : 'Save changes'} accessibilityLabel="Save trip changes" disabled={saving || busy} onPress={() => void save()} />
        <Button grow label="Cancel" disabled={saving} onPress={() => { setForm(null); setFormError('') }} />
      </View>
    </View>
  )
  const membersCard = (
      <View style={card}>
        {view.members.map((member, index) => <View key={member.id} style={{
          minHeight: 56, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12,
          borderBottomWidth: index < view.members.length - 1 || onShare ? 1 : 0, borderColor: p.line,
        }}>
          <Avatar name={member.name} color={memberColor(view.members, member.id)} size={36} />
          <Text style={[font('body', 700), { flex: 1, fontSize: 15, color: p.ink }]}>
            {member.name}{member.id === actor && <Text style={[font('body', 400), { color: p.muted }]}> · you</Text>}
          </Text>
          <Pill label={member.id === trip.creatorId ? 'Creator' : 'Member'} border={p.line2} color={p.soft} size={12} />
        </View>)}
        {onShare && <Pressable accessibilityRole="button" accessibilityLabel="Invite members" onPress={onShare} disabled={busy}
          style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: busy ? 0.45 : pressed ? 0.7 : 1 })}>
          <Icon name="plus" size={18} strokeWidth={2.2} />
          <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>Invite</Text>
        </Pressable>}
      </View>
  )
  const botCard = (
      <View style={[card, { paddingVertical: 12, paddingHorizontal: 14, gap: 12 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: p.hl2, borderWidth: stroke, borderColor: p.ink, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="spark" size={20} />
          </View>
          <View style={common.grow}>
            <Copy size={15} weight={700}>Waymark</Copy>
            <Meta>#{trip.channelName || trip.channelId}</Meta>
          </View>
          <View accessible accessibilityLabel={`Discord collection ${status.text}`} style={{
            flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3, paddingHorizontal: 10, borderRadius: 12, backgroundColor: status.bg,
          }}>
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: status.dot }} />
            <Text style={[font('body', 700), { fontSize: 12, color: status.fg }]}>{status.text}</Text>
          </View>
        </View>
        <Copy size={14} color={p.soft}>{summary.line}</Copy>
        {view.collection === 'active' && !finish && <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button grow label="Pause" icon="pause" height={40} accessibilityLabel="Pause collection" onPress={onPause} disabled={busy} />
          {!!accepted && <Button grow label="Save & finish" height={40} onPress={() => setFinish(true)} />}
        </View>}
        {view.collection === 'active' && !!accepted && finish && <View style={{ gap: 8 }}>
          <Copy size={14}>Keep the accepted itinerary v{accepted.version} and pause collecting new Discord shares. You can resume collection later.</Copy>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button grow label="Cancel" height={40} onPress={() => setFinish(false)} />
            <Button grow label="Pause collection" kind="primary" height={40} onPress={() => { setFinish(false); onPause() }} disabled={busy} />
          </View>
        </View>}
        {view.collection === 'paused' && !!accepted && <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12,
          backgroundColor: p.card2, borderWidth: 1, borderColor: p.line2,
        }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: p.card, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="pause" size={16} strokeWidth={2.2} />
          </View>
          <View style={common.grow}>
            <Copy size={14} weight={700}>{`v${accepted.version} · Saved`}</Copy>
            <View accessible accessibilityLabel={`${accepted.confirmedBy.length} of ${view.members.length} confirmed`}>
              <Mono size={12} weight={400} color={p.soft} style={{ marginTop: 2 }}>{accepted.confirmedBy.length} / {view.members.length}</Mono>
            </View>
          </View>
        </View>}
        {canStart && <View style={{ gap: 8 }}>
          {!!onCollect && <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
            {scopeChoices.map((choice) => {
              const on = scope.mode === choice.scope.mode
              return <Pressable key={choice.scope.mode} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${choice.title}. ${choice.detail}`}
                onPress={() => setScope(choice.scope)}
                style={({ pressed }) => ({
                  minHeight: 52, paddingVertical: 8, paddingHorizontal: on ? 11.5 : 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
                  borderWidth: on ? 2 : 1, borderColor: on ? p.ink : p.line2, backgroundColor: on ? p.hl : p.card, opacity: pressed ? 0.75 : 1,
                })}>
                <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: stroke, borderColor: p.ink, alignItems: 'center', justifyContent: 'center', backgroundColor: p.card }}>
                  {on && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent }} />}
                </View>
                <View style={common.grow}>
                  <Copy size={14.5} weight={700}>{choice.title}</Copy>
                  <Meta>{choice.detail}</Meta>
                </View>
              </Pressable>
            })}
          </View>}
          <Button kind="primary" height={44} label={view.collection === 'paused' ? 'Resume collecting' : 'Start collecting'} onPress={() => startCollecting?.()} disabled={busy} />
        </View>}
        <Meta>{readsNotice}</Meta>
      </View>
  )
  const memoryLink = (
      <Pressable accessibilityRole="button" accessibilityLabel="Trip memory" onPress={onMemory}
        style={({ pressed, hovered }: PressState) => [card, { minHeight: 56, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.75 : 1 },
        wide && hovered ? { backgroundColor: p.hl } : null]}>
        <Icon name="history" size={18} />
        <Text style={[font('body', 700), { flex: 1, fontSize: 15, color: p.ink }]}>Trip memory</Text>
        <Icon name="chevronRight" size={18} color={p.muted} />
      </Pressable>
  )
  const exportRow = accepted && <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button grow label="Export .ics" accessibilityLabel={`Export itinerary v${accepted.version} as .ics`} onPress={onExport} disabled={busy} />
      </View>
  const previewPanel = preview && onResetDemo && <Panel>
        <Heading>Preview data</Heading>
        <Copy muted>These scenarios use the shared Taipei fixture. Restarting a scenario resets your preview changes.</Copy>
        <View style={common.row}>
          <Button label="Restart preview" kind="quiet" onPress={() => onResetDemo('standard')} />
          <Button label="Start without a poll" kind="quiet" onPress={() => onResetDemo('no-summary')} />
          <Button label="Start without an itinerary" kind="quiet" onPress={() => onResetDemo('empty')} />
        </View>
      </Panel>
  const connectionRows = (onConnect || onSignIn || onExit || connection) && <View style={{ gap: 8 }}>
        {!!connection && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: preview ? p.muted : p.teal }} />
          <Meta>Waymark · {connection}</Meta>
        </View>}
        {onSignIn && <Button label="Sign in with Discord" kind="primary" onPress={onSignIn} style={{ alignSelf: 'flex-start' }} />}
        {onConnect && <Button label="Connect to test server" onPress={onConnect} style={{ alignSelf: 'flex-start' }} />}
        {onExit && <Button label={exitLabel} onPress={onExit} style={{ alignSelf: 'flex-start' }} />}
      </View>
  // Wide: two columns of cards (trip and people on the left; Discord, memory, export and session on the right) in one centred 1040px block.
  const block = { width: '100%', maxWidth: 1040, alignSelf: 'center' } as const
  const body = form && editCard ? editCard : detailsCard
  return <View style={wide ? { flex: 1, width: '100%' } : common.screen}>
    <View style={[{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }, wide ? { ...block, maxWidth: 1040 + 56, paddingTop: 24, paddingHorizontal: 28, paddingBottom: 16 } : null]}>
      <Title size={26} style={common.grow}>{trip.name}</Title>
      {onSwitchTrip && <Button label="Switch trip" height={36} onPress={onSwitchTrip} />}
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" refreshControl={refresh.control} style={{ flex: 1, borderTopWidth: 1, borderColor: p.line }}
      contentContainerStyle={wide ? { paddingTop: 24, paddingHorizontal: 28, paddingBottom: 28 } : { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 18, gap: 14 }}>
      {!!refresh.error && <View style={wide ? { ...block, marginBottom: 14 } : null}><ErrorText message={refresh.error} /></View>}
      {wide ? <View style={{ ...block, flexDirection: 'row', alignItems: 'flex-start', gap: 20 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
          <Heading size={16}>Trip details</Heading>{body}
          <Heading size={16} style={{ marginTop: 6 }}>Members</Heading>{membersCard}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
          <Heading size={16}>Discord</Heading>{botCard}
          <Heading size={16} style={{ marginTop: 6 }}>Memory and export</Heading>{memoryLink}{exportRow}
          {!!(previewPanel || connectionRows) && <Heading size={16} style={{ marginTop: 6 }}>Session</Heading>}{previewPanel}{connectionRows}
        </View>
      </View> : <>{body}{membersCard}{botCard}{memoryLink}{exportRow}{previewPanel}{connectionRows}</>}
    </ScrollView>
    {pickers.sheets}
  </View>
}

function Missing() {
  return <Copy size={15} muted style={common.grow}>Not provided</Copy>
}

function Pill({ label, bg, border, color = p.ink, weight = 400, size = 13 }: {
  label: string; bg?: string; border?: string; color?: string; weight?: 400 | 700; size?: number;
}) {
  return <View style={{ paddingVertical: 2, paddingHorizontal: 10, borderRadius: 12, backgroundColor: bg, borderWidth: border ? 1 : 0, borderColor: border }}>
    <Text style={[font('body', weight), { fontSize: size, color, lineHeight: Math.round(size * 1.45) }]}>{label}</Text>
  </View>
}
