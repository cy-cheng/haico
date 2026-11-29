import { useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { ApplyPolicy, Member, TripView } from '@waymark/contracts'
import { Avatar, Button, Copy, ErrorText, Heading, Icon, Input, Meta, Notice, common, font, memberColor, p, stroke } from '../../ui/primitives'
import { useConfirm } from '../../ui/confirm'
import { Sheet, SheetCloseButton, useSheetClose } from '../trip/Sheet'
import { applyPolicyLabels, applyPolicyOf, isArchived, isOrganizer, organizerIdOf, otherMembers, roleLabel, roleOf } from '../trip/people'
import { deleteNameMatches, leaveBlock, leaveBlockText } from './exit'
import { card, Pill } from './rows'

// The people and access side of Manage: who is who, what only the organizer can do, and leaving, archiving or deleting the trip.

/** What the screen needs to do. Every function resolves when the server answered; a refusal is shown by the screen that sent it (the banner). */
export type AccessActions = {
  onRemoveMember?(memberId: string): void
  onTransfer?(memberId: string): void
  onRotateInvite?(): void
  onApplyPolicy?(policy: ApplyPolicy): void
  onArchive?(): void
  onUnarchive?(): void
  onLeave?(): void
  /** Sends `delete_trip` with the typed name. Throws the server's refusal, which the sheet shows. */
  onDelete?(confirmName: string): Promise<void>
}

type Props = {
  view: TripView
  actor: string
  /** Why writes are off (offline or archived), or undefined. Organizer controls that change the trip are disabled with it. */
  writesOff?: string
  /** A request is running, or the trip is a saved copy: nothing can be sent at all. */
  sending: boolean
} & AccessActions

const organizerOf = (view: TripView) => view.members.find((member) => member.id === organizerIdOf(view))

/** Members with their role; the organizer can remove anyone else. `footer` is the Invite row. */
export function MembersCard({ view, actor, writesOff, sending, onRemoveMember, footer }: Props & { footer?: ReactNode }) {
  const confirm = useConfirm()
  const organizer = isOrganizer(view, actor)
  async function remove(member: Member) {
    const ok = await confirm({
      title: `Remove ${member.name}?`,
      message: `${member.name} loses access to this trip. Their votes and notes stay, shown as “${member.name} (left)”. The invite link changes too, so links shared before stop working.`,
      confirmLabel: 'Remove', destructive: true,
    })
    if (ok) onRemoveMember?.(member.id)
  }
  return <View style={card}>
    {view.members.map((member, index) => {
      const role = roleOf(view, member.id)
      const canRemove = organizer && member.id !== actor && !!onRemoveMember
      return <View key={member.id} style={{
        minHeight: 56, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10,
        borderBottomWidth: index < view.members.length - 1 || footer ? 1 : 0, borderColor: p.line,
      }}>
        <Avatar name={member.name} color={memberColor(view.members, member.id)} size={36} />
        <Text accessibilityLabel={`${member.name}${member.id === actor ? ', you' : ''}, ${roleLabel(role)}`} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 15, color: p.ink }]}>
          {member.name}{member.id === actor && <Text style={[font('body', 400), { color: p.muted }]}> · you</Text>}
        </Text>
        <Pill label={roleLabel(role)} bg={role === 'organizer' ? p.hl : undefined} border={role === 'organizer' ? p.ink : p.line2} color={role === 'organizer' ? p.ink : p.soft} size={12} />
        {canRemove && <Button label="Remove" kind="danger" size="sm" accessibilityLabel={`Remove ${member.name} from the trip`} accessibilityHint={writesOff}
          disabled={sending || !!writesOff} onPress={() => void remove(member)} />}
      </View>
    })}
    {footer}
  </View>
}

/** Who may apply changes, the invite link and the organizer role: the organizer's controls, explained to everyone else. */
export function OrganizerCard({ view, actor, writesOff, sending, onApplyPolicy, onRotateInvite, onTransfer, onOpenTransfer }: Props & { onOpenTransfer(): void }) {
  const confirm = useConfirm()
  const organizer = isOrganizer(view, actor)
  const policy = applyPolicyOf(view)
  const boss = organizerOf(view)
  const off = sending || !!writesOff
  async function rotate() {
    const ok = await confirm({
      title: 'Change the invite link?',
      message: 'Links you shared before stop working at once. People already in the trip are not affected. Share the new link with whoever should still join.',
      confirmLabel: 'Change link', destructive: true,
    })
    if (ok) onRotateInvite?.()
  }
  const choices: { policy: ApplyPolicy; title: string; detail: string }[] = [
    { policy: 'anyone', title: 'Anyone in the trip', detail: 'Any member can apply a change or keep the original.' },
    { policy: 'organizer', title: 'Only the organizer', detail: 'Members can still confirm, vote and chat. Only the organizer applies or keeps changes.' },
  ]
  if (!organizer) {
    return <View style={[card, { padding: 14, gap: 10 }]}>
      <View style={{ gap: 2 }}>
        <Copy size={14} weight={700}>Who can apply changes</Copy>
        <Copy size={14} color={p.soft}>{applyPolicyLabels[policy]}.</Copy>
      </View>
      <Notice tone="info" icon="blocked" accessibilityLabel="Organizer only controls">
        <Text style={[font('body', 400), { fontSize: 13, lineHeight: 18, color: p.ink }]}>
          {boss ? `Only the organizer, ${boss.name}, can` : 'Only the organizer can'} remove members, change the invite link, hand over the organizer role, change who applies changes, and archive or delete the trip.
        </Text>
      </Notice>
    </View>
  }
  return <View style={[card, { padding: 14, gap: 14 }]}>
    <View style={{ gap: 6 }}>
      <Copy size={14} weight={700}>Who can apply changes</Copy>
      <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
        {choices.map((choice) => {
          const on = policy === choice.policy
          return <Pressable key={choice.policy} accessibilityRole="radio" accessibilityState={{ selected: on, disabled: off }} accessibilityLabel={`${choice.title}. ${choice.detail}`}
            disabled={off} onPress={() => { if (!on) onApplyPolicy?.(choice.policy) }}
            style={({ pressed }) => ({
              minHeight: 52, paddingVertical: 8, paddingHorizontal: on ? 11.5 : 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
              borderWidth: on ? 2 : 1, borderColor: on ? p.ink : p.line2, backgroundColor: on ? p.hl : p.card, opacity: off && !on ? 0.5 : pressed ? 0.75 : 1,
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
      </View>
    </View>
    <View style={{ gap: 6 }}>
      <Copy size={14} weight={700}>Invite link</Copy>
      <Meta>Changing it stops every link shared before. Removing a member changes it too.</Meta>
      <Button label="Change invite link" icon="link" height={40} accessibilityLabel="Change the invite link" accessibilityHint={writesOff} disabled={off || !onRotateInvite} onPress={() => void rotate()} style={{ alignSelf: 'flex-start' }} />
    </View>
    <View style={{ gap: 6 }}>
      <Copy size={14} weight={700}>Organizer</Copy>
      <Meta>Hand the role to another member. You become an ordinary member and can then leave the trip.</Meta>
      <Button label="Transfer organizer…" height={40} accessibilityHint={writesOff} disabled={off || !onTransfer || otherMembers(view, actor).length === 0} onPress={onOpenTransfer} style={{ alignSelf: 'flex-start' }} />
    </View>
    {!!writesOff && <Meta color={p.soft}>{writesOff}</Meta>}
  </View>
}

/** Pick the member who becomes the organizer; asks again before sending. */
export function TransferSheet({ view, actor, onPick, onClose }: { view: TripView; actor: string; onPick(member: Member): void; onClose(): void }) {
  const people = otherMembers(view, actor)
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Transfer organizer</Heading>
      <SheetCloseButton />
    </View>
    <Meta>Who should organize this trip from now on?</Meta>
    <ScrollView style={{ flexGrow: 0, marginTop: 8 }} contentContainerStyle={{ gap: 6, paddingBottom: 8 }}>
      {people.length === 0 && <Copy muted>You are the only member. Invite someone first.</Copy>}
      {people.map((member) => <PickRow key={member.id} view={view} member={member} onPick={onPick} />)}
    </ScrollView>
  </Sheet>
}

function PickRow({ view, member, onPick }: { view: TripView; member: Member; onPick(member: Member): void }) {
  const close = useSheetClose()
  return <Pressable accessibilityRole="button" accessibilityLabel={`Make ${member.name} the organizer`} onPress={() => { close(); setTimeout(() => onPick(member), 0) }}
    style={({ pressed }) => ({
      minHeight: 52, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: p.line2, backgroundColor: pressed ? p.hl : p.card,
      flexDirection: 'row', alignItems: 'center', gap: 10,
    })}>
    <Avatar name={member.name} color={memberColor(view.members, member.id)} size={32} />
    <Text style={[font('body', 700), { flex: 1, fontSize: 15, color: p.ink }]}>{member.name}</Text>
    <Icon name="chevronRight" size={18} color={p.muted} />
  </Pressable>
}

/** Leave, archive, unarchive and delete. */
export function DangerZone({ view, actor, sending, onLeave, onArchive, onUnarchive, onDelete, onOpenTransfer, onOpenDelete }: Props & { onOpenTransfer(): void; onOpenDelete(): void }) {
  const confirm = useConfirm()
  const [blocked, setBlocked] = useState<'transfer' | 'last' | null>(null)
  const organizer = isOrganizer(view, actor)
  const archived = isArchived(view)
  const boss = organizerOf(view)
  async function leave() {
    const block = leaveBlock(view, actor)
    setBlocked(block)
    if (block) return
    const ok = await confirm({
      title: 'Leave this trip?',
      message: `You lose access to “${view.trip.name}”. Your votes and notes stay, shown as “${view.members.find((member) => member.id === actor)?.name ?? 'You'} (left)”. You can join again with the trip’s current invite link.`,
      confirmLabel: 'Leave trip', destructive: true,
    })
    if (ok) onLeave?.()
  }
  async function archive() {
    const ok = await confirm({
      title: 'Archive this trip?',
      message: 'The trip becomes read only for everyone. Collecting from Discord stops, changes waiting for review are closed, and its Discord channel is freed for a new trip. You can unarchive it later while the channel is still free.',
      confirmLabel: 'Archive trip', destructive: true,
    })
    if (ok) onArchive?.()
  }
  return <View style={[card, { borderColor: p.warn, padding: 14, gap: 14 }]}>
    <View style={{ gap: 6 }}>
      <Copy size={14} weight={700}>Leave trip</Copy>
      <Meta>You lose access to it. What you added stays in the trip.</Meta>
      {!!blocked && <Notice tone="warn" icon="warning">
        <Text style={[font('body', 700), { fontSize: 13.5, lineHeight: 19, color: p.warnInk }]}>{leaveBlockText[blocked].message}</Text>
        <Text style={[font('body', 400), { fontSize: 13, lineHeight: 18, color: p.warnInk }]}>{leaveBlockText[blocked].hint}</Text>
        {blocked === 'transfer' && <Button label="Transfer organizer…" kind="quiet" height={36} onPress={onOpenTransfer} disabled={sending} style={{ alignSelf: 'flex-start' }} />}
      </Notice>}
      <Button label="Leave trip" kind="danger" height={40} accessibilityLabel="Leave this trip" disabled={sending || !onLeave} onPress={() => void leave()} style={{ alignSelf: 'flex-start' }} />
    </View>
    {organizer ? <>
      <View style={{ gap: 6, borderTopWidth: 1, borderColor: p.line, paddingTop: 14 }}>
        <Copy size={14} weight={700}>{archived ? 'Unarchive trip' : 'Archive trip'}</Copy>
        <Meta>{archived ? 'Make the trip editable again. It takes its Discord channel back if no other trip has it. Collection stays paused until you resume it.'
          : 'Read only for everyone. Collecting stops, waiting changes close and the Discord channel is freed. You can unarchive it later.'}</Meta>
        {archived
          ? <Button label="Unarchive trip" kind="primary" height={40} disabled={sending || !onUnarchive} onPress={() => onUnarchive?.()} style={{ alignSelf: 'flex-start' }} />
          : <Button label="Archive trip" kind="danger" height={40} disabled={sending || !onArchive} onPress={() => void archive()} style={{ alignSelf: 'flex-start' }} />}
      </View>
      <View style={{ gap: 6, borderTopWidth: 1, borderColor: p.line, paddingTop: 14 }}>
        <Copy size={14} weight={700}>Delete trip</Copy>
        <Meta>Deletes the trip and everything collected for it, for everyone. This cannot be undone.</Meta>
        <Button label="Delete trip…" kind="danger" height={40} disabled={sending || !onDelete} onPress={onOpenDelete} style={{ alignSelf: 'flex-start' }} />
      </View>
    </> : <Meta style={{ borderTopWidth: 1, borderColor: p.line, paddingTop: 12 }}>
      {boss ? `Only the organizer, ${boss.name}, can archive or delete the trip.` : 'Only the organizer can archive or delete the trip.'}
    </Meta>}
  </View>
}

/** Type the trip's name exactly to delete it: nothing is sent until it matches. */
export function DeleteSheet({ tripName, onDelete, onClose }: { tripName: string; onDelete(confirmName: string): Promise<void>; onClose(): void }) {
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const match = deleteNameMatches(typed, tripName)
  async function send() {
    if (!match || sending) return
    setSending(true)
    setError('')
    try {
      await onDelete(typed.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The trip could not be deleted. Try again.')
      setSending(false)
    }
  }
  return <Sheet onClose={onClose}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Delete this trip?</Heading>
      <SheetCloseButton />
    </View>
    <View accessibilityRole="alert" style={{ gap: 8, marginTop: 4 }}>
      <Copy muted>This deletes “{tripName}” for everyone: the itinerary and its versions, saved places, notes and votes, collected messages, the AI chat and the invite link. It cannot be undone.</Copy>
      <Copy weight={700}>Type the trip name to confirm.</Copy>
    </View>
    <Input accessibilityLabel="Type the trip name to confirm deleting it" value={typed} onChangeText={(text) => { setTyped(text); setError('') }} placeholder={tripName}
      autoCapitalize="none" autoCorrect={false} editable={!sending} style={{ marginTop: 8 }} onSubmitEditing={() => void send()} />
    {!!error && <ErrorText message={error} />}
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
      <CancelButton disabled={sending} />
      <Button grow kind="danger" label={sending ? 'Deleting…' : 'Delete trip'} accessibilityLabel="Delete the trip for everyone" disabled={!match || sending} onPress={() => void send()} />
    </View>
  </Sheet>
}

function CancelButton({ disabled }: { disabled: boolean }) {
  const close = useSheetClose()
  return <Button grow label="Cancel" disabled={disabled} onPress={close} />
}
