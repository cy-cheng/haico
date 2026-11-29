import { ScrollView, Text, View } from 'react-native'
import type { Member } from '@waymark/contracts'
import { Avatar, Heading, Meta, Mono, font, memberColor, p } from '../../ui/primitives'
import { confirmationSummary } from './decisions'
import { Sheet, SheetCloseButton, SheetDone } from './Sheet'

/** Everyone in the trip, by name: who has confirmed this version and who has not. Long member lists scroll. */
export function ConfirmSheet({ members, confirmedBy, version, actor, onClose }: {
  members: readonly Member[]; confirmedBy: readonly string[]; version: number; actor: string; onClose(): void
}) {
  const { confirmed, waiting } = confirmationSummary(members, confirmedBy)
  const group = (title: string, list: readonly Member[], done: boolean) => list.length === 0 ? null : <View style={{ gap: 6 }}>
    <Mono size={11} color={p.muted} letterSpacing={0.6}>{`${title} · ${list.length}`}</Mono>
    {list.map((member) => <View key={member.id} accessible accessibilityLabel={`${member.name}${member.id === actor ? ', you' : ''}, ${done ? 'confirmed' : 'has not confirmed yet'}`}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Avatar name={member.name} color={memberColor(members, member.id)} size={32} confirmed={done} />
      <Text numberOfLines={1} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 15, color: p.ink }]}>{member.name}{member.id === actor ? ' (you)' : ''}</Text>
      <Meta color={done ? p.confirm : p.muted} weight={done ? 700 : 400}>{done ? 'Confirmed' : 'Not yet'}</Meta>
    </View>)}
  </View>
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>{`Confirmed version ${version}`}</Heading>
      <SheetCloseButton />
    </View>
    <Meta>{members.length === 0 ? 'Nobody is in this trip yet.' : `${confirmed.length} of ${members.length} have confirmed. Applying a change clears this, and everyone confirms the new version.`}</Meta>
    <ScrollView style={{ flexGrow: 0, marginTop: 8 }} contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
      {group('WAITING FOR', waiting, false)}
      {group('CONFIRMED', confirmed, true)}
    </ScrollView>
    <SheetDone style={{ marginTop: 8 }} />
  </Sheet>
}
