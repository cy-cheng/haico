import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { Candidate } from '@waymark/contracts'
import { Button, CategoryChip, Chip, Copy, Heading, IconButton, Input, Meta, Mono, p, stroke, font } from '../../ui/primitives'
import { Sheet, useSheetClose } from '../trip/Sheet'
import { aiHeading, reasonOf, savedHeading } from './suggestions'

// The two kinds of shortlist place: what the group saved, and what Waymark suggested. Shared by the Trip tab and the Map list.

/** What a screen needs to show suggestions. `onSuggest` is absent when the server cannot search (the group still sees and answers earlier suggestions). */
export type SuggestActions = {
  /** Starts a Suggest places request with what the person typed (maybe nothing). The screen opens the input itself. */
  onSuggest?(text: string): void
  /** Keep: a Want vote, which makes the place the group's. */
  onKeep(id: string): void
  /** Not interested: the place is skipped (the same as removing it from the trip). */
  onSkip(id: string): void
}

/** The small "AI" badge on a suggested place. */
export const AiBadge = () => <Chip label="AI" icon="spark" bg={p.tealBg} fg={p.tealInk} size="sm" />

/** "Saved by the group · 3" / "Suggested by AI · 2", in the style of the Drafts tray caption. */
export function GroupHeading({ kind, count, action }: { kind: 'saved' | 'ai'; count: number; action?: { label: string; onPress(): void; disabled?: boolean } }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minHeight: 34 }}>
    <Mono size={11} color={p.muted} letterSpacing={0.6}>{`${(kind === 'saved' ? savedHeading : aiHeading).toUpperCase()} · ${count}`}</Mono>
    {!!action && <Button size="sm" icon="spark" label={action.label} disabled={action.disabled} onPress={action.onPress} accessibilityLabel={action.label} />}
  </View>
}

/** Keep / Not interested under a suggested place. */
export function SuggestionButtons({ entry, actions, busy }: { entry: Candidate; actions: Pick<SuggestActions, 'onKeep' | 'onSkip'>; busy?: boolean }) {
  return <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
    <Button size="sm" kind="primary" icon="check" label="Keep" disabled={busy} accessibilityLabel={`Keep ${entry.label}`} onPress={() => actions.onKeep(entry.id)} />
    <Button size="sm" label="Not interested" disabled={busy} accessibilityLabel={`Not interested in ${entry.label}`} onPress={() => actions.onSkip(entry.id)} />
  </View>
}

/** One suggested place: name with the AI badge, why Waymark suggested it, and the two answers. Tapping the top opens the place. */
export function SuggestedRow({ entry, actions, busy, onOpen }: { entry: Candidate; actions: Pick<SuggestActions, 'onKeep' | 'onSkip'>; busy?: boolean; onOpen?(): void }) {
  const area = entry.place?.city ?? ''
  const reason = reasonOf(entry)
  return <View style={{ paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.teal, backgroundColor: p.card2, gap: 8 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`AI suggestion: ${entry.label}${area ? `, ${area}` : ''}`} disabled={!onOpen} onPress={onOpen}
      style={({ pressed }) => ({ minHeight: 36, gap: 4, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <CategoryChip tags={entry.tags} style={{ alignSelf: 'center' }} />
        <Text numberOfLines={1} style={[font('body', 700), { flex: 1, minWidth: 0, fontSize: 14.5, color: p.ink }]}>{entry.label}</Text>
        <AiBadge />
      </View>
      {!!area && <Meta numberOfLines={1}>{area}</Meta>}
      {!!reason && <Text numberOfLines={3} style={[font('body', 400), { fontSize: 13.5, lineHeight: 19, color: p.soft }]}>{reason}</Text>}
    </Pressable>
    <SuggestionButtons entry={entry} actions={actions} busy={busy} />
  </View>
}

/**
 * Suggest places: what to look for (optional) and the day it covers. A day is only named when the person is looking at one.
 * `onSubmit` starts the request; the sheet closes at once, and progress shows like other AI requests.
 */
export function SuggestSheet({ scope, onSubmit, onClose }: { scope: string; onSubmit(text: string): void; onClose(): void }) {
  return <Sheet onClose={onClose}><SuggestBody scope={scope} onSubmit={onSubmit} /></Sheet>
}

function SuggestBody({ scope, onSubmit }: { scope: string; onSubmit(text: string): void }) {
  const close = useSheetClose()
  const [text, setText] = useState('')
  const go = () => { onSubmit(text); close() }
  return <View style={{ gap: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Suggest places</Heading>
      <IconButton icon="close" variant="ghost" size={36} accessibilityLabel="Close" onPress={close} />
    </View>
    <Copy muted size={13.5}>Waymark searches the web for places that fit {scope} and adds them under Suggested by AI. Nothing joins the plan until your group keeps it.</Copy>
    <Input accessibilityLabel="What should Waymark look for?" placeholder="What should Waymark look for? (optional)" value={text} onChangeText={setText}
      onSubmitEditing={go} autoFocus returnKeyType="go" maxLength={500} />
    <Meta>For example: a quiet café nearby, rainy-day ideas, late dinner.</Meta>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Button grow height={48} label="Cancel" onPress={close} />
      <Button grow height={48} kind="primary" icon="spark" label="Find places" onPress={go} />
    </View>
  </View>
}
