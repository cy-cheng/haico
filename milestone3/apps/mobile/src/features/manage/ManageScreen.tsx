import { useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { ReadScope, TripPatch, TripView } from '@waymark/contracts'
import {
  Button, Copy, ErrorText, Heading, Icon, Meta, Mono, Panel, Title, common, dateRange, font, p, stroke, useRefresh,
} from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { useConfirm } from '../../ui/confirm'
import type { PressState } from '../../ui/hover'
import { collectionSummary, readsNotice, scopeChoices } from './collection'
import { buildTripPatch, dateChange, dateChangeHint, formFromTrip, impactMessage, planImpact, updateErrorMessage } from './trip-edit'
import { transportLabel, withDates, type TextField, type TripForm } from './create-trip'
import { card, Pill, Row } from './rows'
import { DangerZone, DeleteSheet, MembersCard, OrganizerCard, TransferSheet, type AccessActions } from './AccessCards'
import { TripFields, useTripPickers, zoneText } from './TripFields'

export { card, Row } from './rows'

type PreviewScenario = 'standard' | 'no-summary' | 'empty'

const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`
/** A trip start or end as one line: the place, then its time when it has one ("Taipei Main Station · leave 08:00"). */
const pointText = (point: { label: string; time: string | null }, word: string) => point.time ? `${point.label} · ${word} ${point.time}` : point.label

/** Manage tab (#7, Manage.dc.html): trip basics, members, the Discord bot, Trip memory and export. */
export function ManageScreen({ view, actor, busy, adminBusy = busy, writesOff, access, preview, connection, onMemory, onShare, onExport, onPause, onResume, onCollect, onUpdateTrip, onRefresh, onConnect, onSignIn, onExit, exitLabel = 'Disconnect test session', onResetDemo, onSwitchTrip }: {
  view: TripView; actor: string; busy: boolean
  /** Nothing can be sent right now (a request is running or the trip is a saved copy). Unlike `busy` it stays false on an archived trip, so Unarchive, Delete and Leave still work there. */
  adminBusy?: boolean
  /** Why changes are off (offline copy or archived trip): the controls that change the trip are disabled with it. */
  writesOff?: string
  /** Roles, invites, leaving, archiving and deleting. Left out where they do not exist (the offline demo). */
  access?: AccessActions
  preview: boolean; onMemory(): void
  /** Builds and shares the invite link (copied on the web, the share sheet on a phone). Resolves with the link so the screen can show it, or null. */
  onShare?: () => Promise<{ link: string; copied: boolean } | null>
  onExport(): void;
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
  const [sheet, setSheet] = useState<'transfer' | 'delete' | null>(null)
  const [invited, setInvited] = useState<{ link: string; copied: boolean } | null>(null)
  
  const [scope, setScope] = useState<ReadScope>({ mode: 'from_now' })
  // Editing the trip's settings: the form, the trip as it was when the form opened (so only what the person changed is sent), and the result.
  const [form, setForm] = useState<TripForm | null>(null)
  const baseTrip = useRef(view.trip)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (field: TextField) => (value: string) => { setFormError(''); setForm((old) => old && { ...old, [field]: value }) }
  const setNight = (date: string, stay: string) => { setFormError(''); setForm((old) => old && { ...old, nights: { ...old.nights, [date]: stay } }) }
  const pickers = useTripPickers(form ?? formFromTrip(view.trip), set, (first, last) => { setFormError(''); setForm((old) => old && withDates(old, first, last)) })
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
        <Row label="Start from">{details?.start ? <Copy size={15} weight={500} style={common.grow}>{pointText(details.start, 'leave')}</Copy> : <Missing />}</Row>
        <Row label="End at">{details?.end ? <Copy size={15} weight={500} style={common.grow}>{pointText(details.end, 'there by')}</Copy> : <Missing />}</Row>
        <Row label="Stay">{details?.stay ? <Copy size={15} weight={500} style={common.grow}>{details.stay}</Copy> : <Missing />}</Row>
        {!!details?.nights?.length && <Row label="Nights" top>
          <View style={{ flex: 1, paddingVertical: 12, gap: 4 }}>
            {details.nights.map((night) => <Copy key={night.date} size={14} weight={500}>{`${monthDay(night.date)}  ${night.stay}`}</Copy>)}
          </View>
        </Row>}
        <Row label="Flights">{details?.flights ? <Copy size={15} weight={500} style={common.grow}>{details.flights}</Copy> : <Missing />}</Row>
        <Row label="Travel"><Copy size={15} weight={500} style={common.grow}>{transportLabel(details?.transport)}</Copy></Row>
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
      <TripFields form={form} set={set} setNight={setNight} disabled={saving} openDates={pickers.openDates} openZone={pickers.openZone} dateHint={dateChangeHint(change)} />
      {!!formError && <ErrorText message={formError} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button grow kind="primary" label={saving ? 'Saving…' : 'Save changes'} accessibilityLabel="Save trip changes" disabled={saving || busy} onPress={() => void save()} />
        <Button grow label="Cancel" disabled={saving} onPress={() => { setForm(null); setFormError('') }} />
      </View>
    </View>
  )
  // The link shown is only good while it is the trip's current one: removing a member or changing the link retires it.
  const shownInvite = invited && trip.inviteToken && invited.link.endsWith(`invite=${trip.inviteToken}`) ? invited : null
  const inviteRow = onShare && <View>
    <Pressable accessibilityRole="button" accessibilityLabel="Invite members" accessibilityHint={writesOff} onPress={() => void onShare().then(setInvited)} disabled={busy}
      style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: busy ? 0.45 : pressed ? 0.7 : 1 })}>
      <Icon name="plus" size={18} strokeWidth={2.2} />
      <Text style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>Invite</Text>
    </Pressable>
    {!!shownInvite && <View accessibilityLiveRegion="polite" style={{ paddingHorizontal: 14, paddingBottom: 12, gap: 2 }}>
      <Meta weight={700} color={p.tealInk}>{shownInvite.copied ? 'Invite link copied' : 'Invite link ready to share'}</Meta>
      <Text selectable style={[font('mono', 400), { fontSize: 11.5, lineHeight: 16, color: p.soft }]}>{shownInvite.link}</Text>
      <Meta>Anyone with this link who can see #{trip.channelName || trip.channelId} can join. Change the link if it spreads too far.</Meta>
    </View>}
  </View>
  const membersCard = <MembersCard view={view} actor={actor} sending={busy} writesOff={writesOff} footer={inviteRow || undefined} {...access} />
  const organizerCard = !!access && <OrganizerCard view={view} actor={actor} sending={adminBusy} writesOff={writesOff} {...access} onOpenTransfer={() => setSheet('transfer')} />
  const dangerZone = !!access && <DangerZone view={view} actor={actor} sending={adminBusy} {...access} onOpenTransfer={() => setSheet('transfer')} onOpenDelete={() => setSheet('delete')} />
  const accessSheets = <>
    {sheet === 'transfer' && <TransferSheet view={view} actor={actor} onClose={() => setSheet(null)} onPick={(member) => void (async () => {
      const ok = await confirm({
        title: `Make ${member.name} the organizer?`,
        message: `${member.name} will be able to remove members, change the invite link, set who can apply changes, and archive or delete the trip. You become an ordinary member and can leave the trip.`,
        confirmLabel: 'Transfer', destructive: true,
      })
      if (ok) access?.onTransfer?.(member.id)
    })()} />}
    {sheet === 'delete' && access?.onDelete && <DeleteSheet tripName={trip.name} onClose={() => setSheet(null)} onDelete={access.onDelete} />}
  </>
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
          {!!organizerCard && <><Heading size={16} style={{ marginTop: 6 }}>Organizer</Heading>{organizerCard}</>}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
          <Heading size={16}>Discord</Heading>{botCard}
          <Heading size={16} style={{ marginTop: 6 }}>Memory and export</Heading>{memoryLink}{exportRow}
          {!!(previewPanel || connectionRows) && <Heading size={16} style={{ marginTop: 6 }}>Session</Heading>}{previewPanel}{connectionRows}
          {!!dangerZone && <><Heading size={16} style={{ marginTop: 6, color: p.warn }}>Danger zone</Heading>{dangerZone}</>}
        </View>
      </View> : <>{body}{membersCard}{organizerCard}{botCard}{memoryLink}{exportRow}{previewPanel}{connectionRows}
        {!!dangerZone && <><Heading size={16} style={{ color: p.warn }}>Danger zone</Heading>{dangerZone}</>}</>}
    </ScrollView>
    {pickers.sheets}
    {accessSheets}
  </View>
}

function Missing() {
  return <Copy size={15} muted style={common.grow}>Not provided</Copy>
}
