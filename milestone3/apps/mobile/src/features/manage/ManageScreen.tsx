import { useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { TripView } from '@waymark/contracts'
import {
  Avatar, Button, Copy, Heading, Icon, Meta, Mono, Panel, Title, common, dateRange, font, memberColor, p, stroke,
} from '../../ui/primitives'
import { useWide } from '../../ui/layout'
import type { PressState } from '../../ui/hover'

type PreviewScenario = 'standard' | 'no-summary' | 'empty'

const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`

/** Manage tab (#7, Manage.dc.html): trip basics, members, the Discord bot, Trip memory and export. */
export function ManageScreen({ view, actor, busy, preview, connection, onMemory, onShare, onExport, onPause, onResume, onConnect, onSignIn, onExit, exitLabel = 'Disconnect test session', onResetDemo, onSwitchTrip }: {
  view: TripView; actor: string; busy: boolean; preview: boolean; onMemory(): void; onShare?: () => void; onExport(): void;
  onPause(): void; onResume?(): void; onConnect?: () => void; onSignIn?: () => void; onExit?: () => void; exitLabel?: string;
  onResetDemo?: (scenario: PreviewScenario) => void
  /** "Offline demo", "Test server" or "Connected". */ connection?: string
  onSwitchTrip?(): void
}) {
  const wide = useWide()
  const [finish, setFinish] = useState(false)
  const trip = view.trip
  const accepted = view.accepted
  const details = trip.details
  const days = dateRange(trip.firstDate, trip.lastDate).length
  const status = view.collection === 'active' ? { text: 'Connected', bg: p.tealBg, fg: p.tealInk, dot: p.teal }
    : view.collection === 'paused' ? { text: 'Paused', bg: p.card2, fg: p.soft, dot: p.idle }
      : { text: 'Not collecting', bg: p.card2, fg: p.soft, dot: p.idle }
  const detailsCard = (
      <View style={card}>
        <Row label="Dates">
          <Copy size={15} weight={500} style={common.grow}>{monthDay(trip.firstDate)} – {monthDay(trip.lastDate)}</Copy>
          <Mono size={14}>{days} {days === 1 ? 'day' : 'days'}</Mono>
        </Row>
        <Row label="Time zone"><Copy size={15} weight={500} style={common.grow}>{trip.timezone}</Copy></Row>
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
        {view.collection === 'active' && !!accepted && !finish && <Button label="Save & finish" height={40} onPress={() => setFinish(true)} />}
        {view.collection === 'active' && !!accepted && finish && <View style={{ gap: 8 }}>
          <Copy size={14}>Keep the accepted itinerary v{accepted.version} and pause collecting new Discord shares. You can resume collection later.</Copy>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button grow label="Cancel" height={40} onPress={() => setFinish(false)} />
            <Button grow label="Pause collection" kind="primary" height={40} onPress={() => { setFinish(false); onPause() }} disabled={busy} />
          </View>
        </View>}
        {view.collection === 'paused' && <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12,
          backgroundColor: p.card2, borderWidth: 1, borderColor: p.line2,
        }}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: p.card, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="pause" size={16} strokeWidth={2.2} />
          </View>
          <View style={common.grow}>
            <Copy size={14} weight={700}>{accepted ? `v${accepted.version} · Saved` : 'Collection paused'}</Copy>
            {!!accepted && <View accessible accessibilityLabel={`${accepted.confirmedBy.length} of ${view.members.length} confirmed`}>
              <Mono size={12} weight={400} color={p.soft} style={{ marginTop: 2 }}>{accepted.confirmedBy.length} / {view.members.length}</Mono>
            </View>}
          </View>
          {onResume && <Button label="Resume collecting" kind="primary" height={36} onPress={onResume} disabled={busy} />}
        </View>}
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
  return <View style={wide ? { flex: 1, width: '100%' } : common.screen}>
    <View style={[{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }, wide ? { ...block, maxWidth: 1040 + 56, paddingTop: 24, paddingHorizontal: 28, paddingBottom: 16 } : null]}>
      <Title size={26} style={common.grow}>{trip.name}</Title>
      {onSwitchTrip && <Button label="Switch trip" height={36} onPress={onSwitchTrip} />}
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" style={{ flex: 1, borderTopWidth: 1, borderColor: p.line }}
      contentContainerStyle={wide ? { paddingTop: 24, paddingHorizontal: 28, paddingBottom: 28 } : { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 18, gap: 14 }}>
      {wide ? <View style={{ ...block, flexDirection: 'row', alignItems: 'flex-start', gap: 20 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
          <Heading size={16}>Trip details</Heading>{detailsCard}
          <Heading size={16} style={{ marginTop: 6 }}>Members</Heading>{membersCard}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>
          <Heading size={16}>Discord</Heading>{botCard}
          <Heading size={16} style={{ marginTop: 6 }}>Memory and export</Heading>{memoryLink}{exportRow}
          {!!(previewPanel || connectionRows) && <Heading size={16} style={{ marginTop: 6 }}>Session</Heading>}{previewPanel}{connectionRows}
        </View>
      </View> : <>{detailsCard}{membersCard}{botCard}{memoryLink}{exportRow}{previewPanel}{connectionRows}</>}
    </ScrollView>
  </View>
}

export const card = { borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card, overflow: 'hidden' as const }

/** Basics row: 56px, muted label column on the left. */
export function Row({ label, last = false, children }: { label: string; last?: boolean; children: ReactNode }) {
  return <View style={{
    minHeight: 56, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderBottomWidth: last ? 0 : 1, borderColor: p.line,
  }}>
    <Text style={[font('body', 400), { width: 70, fontSize: 13, color: p.muted }]}>{label}</Text>
    {children}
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
