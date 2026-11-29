import { useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import type { NewTrip } from '@waymark/contracts'
import { actionKey, type NewTripTarget } from '../../platform/api'
import { Button, ButtonPair, Chip, Copy, ErrorText, Heading, Input, Meta, Mono, common, p } from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import { buildNewTrip, createErrorMessage, createKeeper, deviceTimezone, emptyForm, type TripForm } from './create-trip'
import { card, Row } from './ManageScreen'

const sampleTimezone = 'Asia/Taipei' // The Taipei sample trip.

/**
 * Create trip: the form behind "Open in app" on the bot's reply and Manage > Switch trip > New trip. Built from the design system
 * only (Manage rows: 56px, muted label on the left). `onCreate` creates the trip and opens it; a refusal is shown here.
 */
export function CreateTripScreen({ target, onCreate, onCancel }: {
  target: NewTripTarget
  onCreate(trip: NewTrip, key: string): Promise<void>
  onCancel(): void
}) {
  const wide = useWide()
  const device = useRef(deviceTimezone()).current
  const keyFor = useRef(createKeeper(actionKey)).current
  const [form, setForm] = useState<TripForm>(() => emptyForm(device))
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const set = (field: keyof TripForm) => (value: string) => { setError(''); setForm((old) => ({ ...old, [field]: value })) }

  async function submit() {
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

  const field = (label: string, accessibilityLabel: string, value: keyof TripForm, props: Partial<Parameters<typeof Input>[0]> = {}, last = false) =>
    <Row label={label} last={last}>
      <Input accessibilityLabel={accessibilityLabel} value={form[value]} onChangeText={set(value)} editable={!working}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 8 }} {...props} />
    </Row>
  const zones = [...new Set([device, sampleTimezone])]

  // Wide: the same form as one centred 560px column.
  return <ScrollView keyboardShouldPersistTaps="handled" style={[wide ? { flex: 1, width: '100%' } : common.screen, { borderTopWidth: 1, borderColor: p.line }]}
    contentContainerStyle={wide ? { width: '100%', maxWidth: 560 + 56, alignSelf: 'center', paddingTop: 28, paddingHorizontal: 28, paddingBottom: 32, gap: 14 }
      : { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 18, gap: 14 }}>
    <Copy muted>Waymark needs a name, dates and a time zone, which a Discord channel does not have. The trip is bound to the channel below.</Copy>
    <View style={card}>
      <Row label="Channel" last>
        <View accessible accessibilityLabel={`Discord channel ${target.channelId}`} style={[common.grow, { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }]}>
          <Mono size={14}>#{target.channelId}</Mono>
          <Chip label="From Discord" bg={p.tealBg} fg={p.tealInk} />
        </View>
      </Row>
    </View>
    <View style={card}>
      {field('Name', 'Trip name', 'name', { placeholder: 'Taipei in 3 days', autoCapitalize: 'sentences', maxLength: 100 })}
      {field('First day', 'First day, year-month-day', 'firstDate', { placeholder: 'YYYY-MM-DD', autoCapitalize: 'none', autoCorrect: false, keyboardType: 'numbers-and-punctuation', maxLength: 10 })}
      {field('Last day', 'Last day, year-month-day', 'lastDate', { placeholder: 'YYYY-MM-DD', autoCapitalize: 'none', autoCorrect: false, keyboardType: 'numbers-and-punctuation', maxLength: 10 })}
      {field('Time zone', 'Time zone', 'timezone', { placeholder: 'Asia/Taipei', autoCapitalize: 'none', autoCorrect: false, maxLength: 64 }, true)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 14, paddingRight: 14, paddingBottom: 6, borderTopWidth: 1, borderColor: p.line }}>
        {zones.map((zone) => <Button key={zone} size="sm" label={zone === device ? `${zone} · this device` : zone} selected={form.timezone.trim() === zone}
          accessibilityLabel={`Use time zone ${zone}`} disabled={working} onPress={() => set('timezone')(zone)} />)}
      </View>
    </View>

    <Heading size={16}>Optional</Heading>
    <View style={card}>
      {field('Cities', 'Cities, separated by commas', 'cities', { placeholder: 'Taipei, New Taipei, Taichung', maxLength: 400 })}
      {field('Stay', 'Where you are staying', 'stay', { placeholder: 'Hotel in Ximending', maxLength: 200 })}
      {field('Flights', 'Flights', 'flights', { placeholder: 'Arrive TPE 10:30', maxLength: 200 })}
      {field('Pace', 'Pace, separated by commas', 'pace', { placeholder: 'Relaxed, Foodie', maxLength: 400 }, true)}
    </View>
    <Meta>Separate cities and pace words with commas. You can leave these empty.</Meta>

    {!!error && <ErrorText message={error} />}
    <ButtonPair disabled={working}
      primary={{ label: working ? 'Creating…' : 'Create trip', accessibilityLabel: 'Create trip', onPress: () => void submit() }}
      secondary={{ label: 'Cancel', onPress: onCancel }} />
  </ScrollView>
}
