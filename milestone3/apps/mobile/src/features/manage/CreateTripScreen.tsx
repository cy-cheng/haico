import { useCallback, useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import type { ChannelInfo, NewTrip } from '@waymark/contracts'
import { actionKey, type NewTripTarget } from '../../platform/api'
import { Button, ButtonPair, Chip, Copy, ErrorText, Meta, Mono, common, p } from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { buildNewTrip, channelStatus, createErrorMessage, createKeeper, deviceTimezone, emptyForm, withDates, type TextField, type TripForm } from './create-trip'
import { card, Row } from './rows'
import { TripFields, useTripPickers } from './TripFields'

/**
 * Create trip: the form behind "Open in app" on the bot's reply and Manage > Switch trip > New trip. Built from the design system
 * only (Manage rows: 56px, muted label on the left). `onCreate` creates the trip and opens it; a refusal is shown here.
 * `onLookupChannel` names the Discord channel and says whether this person can read it (GET /api/v1/channels/:id).
 */
export function CreateTripScreen({ target, onCreate, onCancel, onLookupChannel, onOpenTrip }: {
  target: NewTripTarget
  onCreate(trip: NewTrip, key: string): Promise<void>
  onCancel(): void
  /** Looks the channel up; without it the screen cannot name the channel and shows its ID. */
  onLookupChannel?(channelId: string): Promise<ChannelInfo>
  /** Opens the trip a channel already has (offered when the lookup says this person is a member of it). */
  onOpenTrip?(tripId: string): void
}) {
  const wide = useWide()
  const device = useRef(deviceTimezone()).current
  const keyFor = useRef(createKeeper(actionKey)).current
  const [form, setForm] = useState<TripForm>(() => emptyForm(device))
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const set = (field: TextField) => (value: string) => { setError(''); setForm((old) => ({ ...old, [field]: value })) }
  const setNight = (date: string, stay: string) => { setError(''); setForm((old) => ({ ...old, nights: { ...old.nights, [date]: stay } })) }
  const pickers = useTripPickers(form, set, (first, last) => { setError(''); setForm((old) => withDates(old, first, last)) })

  // The channel: loading, answered, or failed. A failed lookup never blocks creating the trip; the server checks access again.
  const [lookup, setLookup] = useState<{ state: 'idle' } | { state: 'loading' } | { state: 'done'; info: ChannelInfo } | { state: 'failed'; message: string }>({ state: onLookupChannel ? 'loading' : 'idle' })
  const look = useCallback(() => {
    if (!onLookupChannel) return
    setLookup({ state: 'loading' })
    onLookupChannel(target.channelId).then(
      (info) => { if (mounted.current) setLookup({ state: 'done', info }) },
      (err) => { if (mounted.current) setLookup({ state: 'failed', message: err instanceof Error ? err.message : 'Could not check the channel.' }) },
    )
  }, [onLookupChannel, target.channelId])
  useEffect(look, [look])
  const status = channelStatus(lookup.state === 'done' ? lookup.info : null, target.channelId)
  const blocked = lookup.state === 'done' && status.blocked
  const tone = status.tone === 'ok' ? { bg: p.tealBg, fg: p.tealInk } : status.tone === 'warn' ? { bg: p.warnBg, fg: p.warnInk } : { bg: p.card2, fg: p.soft }

  async function submit() {
    if (blocked) { setError(status.note); return }
    const built = buildNewTrip(form, target.channelId)
    if (!built.ok) { setError(built.message); return }
    setError('')
    setWorking(true)
    try {
      await onCreate(built.trip, keyFor(built.trip))
    } catch (err) {
      if (mounted.current) setError(createErrorMessage(err))
    } finally {
      if (mounted.current) setWorking(false)
    }
  }

  // Wide: the same form as one centred 560px column.
  return <View style={{ flex: 1, width: '100%' }}>
    <ScrollView keyboardShouldPersistTaps="handled" style={[wide ? { flex: 1, width: '100%' } : common.screen, { borderTopWidth: 1, borderColor: p.line }]}
      contentContainerStyle={wide ? { width: '100%', maxWidth: 560 + 56, alignSelf: 'center', paddingTop: 28, paddingHorizontal: 28, paddingBottom: 32, gap: 14 }
        : { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 18, gap: 14 }}>
      <Copy muted>Waymark needs a name, dates and a time zone, which a Discord channel does not have. The trip is bound to the channel below.</Copy>
      <View style={card}>
        <Row label="Channel" last top>
          <View accessible accessibilityLabel={lookup.state === 'loading' ? 'Checking the Discord channel' : `Discord channel ${status.title}${status.subtitle ? `, ${status.subtitle}` : ''}. ${status.note}`}
            style={[common.grow, { gap: 6, paddingVertical: 8 }]}>
            {lookup.state === 'loading'
              ? <Copy muted>Checking the channel…</Copy>
              : <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Copy size={15} weight={700}>{status.title}</Copy>
                  <Chip label={lookup.state === 'done' ? status.tone === 'ok' ? 'Can read' : status.tone === 'warn' ? 'Not available' : 'Not checked' : 'From Discord'} bg={lookup.state === 'done' ? tone.bg : p.tealBg} fg={lookup.state === 'done' ? tone.fg : p.tealInk} />
                </View>
                {!!status.subtitle && <Meta>{status.subtitle}</Meta>}
                {lookup.state !== 'idle' && <Meta color={status.tone === 'warn' ? p.warnInk : p.soft}>{lookup.state === 'failed' ? 'Waymark could not check this channel, so its name is not shown. You can still create the trip.' : status.note}</Meta>}
                <Mono size={11.5} weight={400} color={p.muted}>ID {target.channelId}</Mono>
                {lookup.state === 'failed' && <Button size="sm" kind="quiet" label="Check again" onPress={look} style={{ alignSelf: 'flex-start' }} />}
                {!!status.openTripId && !!onOpenTrip && <Button size="sm" kind="primary" label="Open that trip" onPress={() => onOpenTrip(status.openTripId!)} style={{ alignSelf: 'flex-start' }} />}
              </>}
          </View>
        </Row>
      </View>
      <TripFields form={form} set={set} setNight={setNight} disabled={working} openDates={pickers.openDates} openZone={pickers.openZone} />

      {!!error && <ErrorText message={error} />}
      <ButtonPair disabled={working}
        primary={{ label: working ? 'Creating…' : 'Create trip', accessibilityLabel: 'Create trip', onPress: () => void submit(), disabled: blocked }}
        secondary={{ label: 'Cancel', onPress: onCancel }} />
    </ScrollView>
    {pickers.sheets}
  </View>
}
