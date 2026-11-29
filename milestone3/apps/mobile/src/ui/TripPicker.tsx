import { Pressable, Text, View } from 'react-native'
import type { TripInfo } from '@waymark/contracts'
import { isPastTrip, tripMeta } from '../platform/trips'
import { Button, Chip, Copy, font, formatDate, Heading, Meta, Page, Panel, p, stroke } from './primitives'
import type { PressState } from './hover'

/**
 * The trip list: one card per trip with its name, dates, member count and channel, finished trips marked "Past". `trips` arrive in the
 * order the server (and `orderTrips`) give. `refreshing` and `error` describe re-reading the list when the picker opened.
 */
export function TripPicker({ trips, currentId, now, refreshing, error, busy, onOpen, onNew, newTripHelp, onCancel }: {
  trips: readonly TripInfo[]
  /** The trip that is open now, if any. */ currentId?: string
  now: number
  refreshing: boolean
  error?: string
  busy: boolean
  onOpen(id: string): void
  onNew?(): void
  newTripHelp: boolean
  onCancel(): void
}) {
  // Archived trips are read only: they come last, under their own heading.
  const live = trips.filter((trip) => !trip.archived)
  const archived = trips.filter((trip) => trip.archived)
  const card = (trip: TripInfo) => {
    const past = isPastTrip(trip, now)
    const current = trip.id === currentId
    const meta = tripMeta(trip)
    const dates = trip.firstDate === trip.lastDate ? formatDate(trip.firstDate) : `${formatDate(trip.firstDate)} – ${formatDate(trip.lastDate)}`
    return <Pressable key={trip.id} accessibilityRole="button" accessibilityState={{ selected: current, disabled: busy }} disabled={busy}
      accessibilityLabel={`${trip.name}, ${dates}${meta ? `, ${meta}` : ''}${trip.archived ? ', archived, read only' : past ? ', past trip' : ''}${current ? ', open now' : ''}`}
      onPress={() => onOpen(trip.id)}
      style={({ pressed, hovered }: PressState) => ({
        minHeight: 64, paddingVertical: 12, paddingHorizontal: current ? 13.5 : 14, borderRadius: 14, gap: 3,
        borderWidth: current ? 2 : stroke, borderColor: current || hovered ? p.ink : p.line2, backgroundColor: current ? p.hl : hovered ? p.bg : p.card,
        opacity: busy ? 0.6 : pressed ? 0.75 : past && !current ? 0.88 : 1,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={2} style={[font('body', 700), { flex: 1, fontSize: 15.5, lineHeight: 21, color: p.ink }]}>{trip.name}</Text>
        {!!trip.archived && <Chip label="Archived" size="sm" bg={p.card2} />}
        {past && !trip.archived && <Chip label="Past" size="sm" />}
        {current && <Chip label="Open now" size="sm" bg={p.hl2} />}
      </View>
      <Text style={[font('body', 400), { fontSize: 13, lineHeight: 18, color: p.soft }]}>{dates}</Text>
      {!!meta && <Text numberOfLines={1} style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.muted }]}>{meta}</Text>}
    </Pressable>
  }
  return <Page>
    <Heading>Your trips</Heading>
    {refreshing && <Meta>Updating your trips…</Meta>}
    {!!error && <Meta color={p.warnInk}>{error}</Meta>}
    {!trips.length && !refreshing && <Panel>
      <Heading size={16}>No trips yet</Heading>
      <Copy muted>Open an invitation to join a trip from your Discord channel, or start one by mentioning @Waymark in the channel you plan in.</Copy>
    </Panel>}
    {live.map(card)}
    {archived.length > 0 && <Heading size={16} style={{ marginTop: 6 }}>Archived</Heading>}
    {archived.map(card)}
    {onNew && <Button label="New trip…" icon="plus" onPress={onNew} disabled={busy} />}
    {newTripHelp && <Panel>
      <Heading size={16}>Start a trip from Discord</Heading>
      <Copy muted>A trip belongs to a Discord channel. Mention @Waymark in the channel you plan in, then tap Open in app on its reply. That opens this form with the channel filled in.</Copy>
    </Panel>}
    <Button label="Cancel" kind="quiet" onPress={onCancel} />
  </Page>
}
