import { useState, type ReactNode } from 'react'
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { personLabel } from '../trip/people'
import { noteSourcesLabel, readableSourceText } from './sources'
import type { Candidate, MemoryEdit, Place, SavedSummary, Source, TripView } from '@waymark/contracts'
import { FadeIn, SlideIn } from '../../ui/motion'
import { useWide } from '../../ui/layout'
import type { PressState } from '../../ui/hover'
import { PlaceThumbnail } from '../../ui/PlaceCard'
import { Button, CategoryChip, ErrorText, Heading, Icon, IconButton, Mono, TextLink, Title, categoryOf, font, p, shadow, stroke, useRefresh, type IconName } from '../../ui/primitives'
import { AddPlaceSheet as ManualPlaceSheet } from '../map/AddPlaceSheet'
import { ExcludedList } from '../map/ExcludedList'
import { excludedPlaces } from '../map/excluded'

/** "11/18 20:14" in the trip's time zone. */
function stamp(iso: string, timeZone: string, withDate = true) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).formatToParts(new Date(iso)).map(({ type, value }) => [type, value]))
  return `${withDate ? `${parts.month}/${parts.day} ` : ''}${parts.hour}:${parts.minute}`
}

const handleOf = (source: Source) => source.sharedPost
  ? [source.sharedPost.author ? `@${source.sharedPost.author.replace(/^@/, '')}` : null, source.sharedPost.platform].filter(Boolean).join(' · ')
  : null

const statusText = { queued: 'Queued for analysis', running: 'Analyzing…', cancelled: 'Import cancelled' } as const

type Props = {
  view: TripView; busy: boolean
  onPlace(id: string): void
  onRetry?(sourceId: string): void
  onExternal(url: string): void
  /** Resolve a needs-details place to a search result (absent where the server has no place lookup). */
  onResolve?(candidateId: string, placeId: string): void
  onSearch?(query: string): Promise<Place[]>
  /** Edit a saved summary note (absent where the server does not support it). */
  onEditNote?(summaryId: string, noteId: string, text: string): void
  /** Sends a memory edit: `add_place` from Add place and `restore` from Excluded. Both are hidden without it. May resolve false when the command failed. */
  onEdit?(edit: MemoryEdit): void | Promise<boolean | void>
  /** The server can search places (capabilities.placeSearch). Add place explains what is missing when it cannot. */
  placeSearch?: boolean
  /** Pull to refresh: re-reads the trip. */
  onRefresh?(): Promise<unknown>
}

/** Trip memory (#8): Import log and Summaries behind a segmented control. */
export function MemoryScreen({ view, busy, onPlace, onRetry, onExternal, onResolve, onSearch, onEditNote, onEdit, placeSearch = false, onRefresh }: Props) {
  const wide = useWide()
  const refresh = useRefresh(onRefresh)
  const [addingPlace, setAddingPlace] = useState(false)
  const [section, setSection] = useState<'imports' | 'summaries'>('imports')
  const [adding, setAdding] = useState<{ candidate: Candidate; source: Source } | null>(null)
  const [fixed, setFixed] = useState<string[]>([])
  const zone = view.trip.timezone
  const author = (source: Source) => personLabel(view, source.authorId)
  const byLine = (source: Source) => `${author(source)} · ${stamp(source.at, zone)}`
  const sources = view.memory.sources.filter((source) => source.importState).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const placesOf = (source: Source) => view.memory.candidates.filter((entry) => entry.sourceIds.includes(source.id) && entry.state !== 'excluded')
  const isFixed = (source: Source) => placesOf(source).some((entry) => fixed.includes(entry.id) && entry.state === 'resolved')

  const cards: ReactNode[] = []
  const failed: ReactNode[] = []
  const needs: ReactNode[] = []
  for (const source of sources) {
    const state = source.importState!
    const places = placesOf(source)
    if (state.status === 'needs_details' || isFixed(source)) {
      const targets = places.length ? places : [null]
      for (const candidate of targets) needs.push(<NeedsCard key={`${source.id}-${candidate?.id ?? 'none'}`} source={source} candidate={candidate} byLine={byLine(source)}
        fixed={!!candidate && candidate.state === 'resolved'} busy={busy} onPlace={onPlace} onExternal={onExternal}
        onAdd={candidate && onResolve ? () => setAdding({ candidate, source }) : undefined} />)
    } else if (state.status === 'failed') {
      failed.push(<FailedCard key={source.id} source={source} byLine={byLine(source)} reason={state.reason} busy={busy} onExternal={onExternal}
        onRetry={view.collection === 'active' && onRetry ? () => onRetry(source.id) : undefined} />)
    } else if (state.status === 'imported' && places.length) {
      for (const candidate of places) cards.push(<ImportCard key={`${source.id}-${candidate.id}`} source={source} candidate={candidate} byLine={byLine(source)} onPlace={onPlace} />)
    } else {
      cards.push(<SourceCard key={source.id} source={source} byLine={byLine(source)} onExternal={onExternal}
        status={state.status === 'imported' ? 'No places found in this post' : statusText[state.status as keyof typeof statusText] ?? ''} />)
    }
  }
  const log = [...cards, ...failed, ...needs]
  const summaries = [...view.memory.summaries].sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))

  const excluded = excludedPlaces(view)
  const importsView = <>
    {!!onEdit && <Button kind="primary" icon="plus" label="Add place" height={40} disabled={busy} onPress={() => setAddingPlace(true)} style={{ alignSelf: 'flex-start' }} />}
    {log.length ? log : <Empty title="No imports yet" text={`Posts analyzed from the linked Discord channel appear here.${onEdit ? ' You can also add a place yourself.' : ''}`} />}
    <ExcludedList boxed places={excluded} busy={busy} onRestore={onEdit ? (entry) => { void onEdit({ kind: 'restore', candidateId: entry.id }) } : undefined} />
  </>
  const addPlaceSheet = addingPlace && !!onEdit && <ManualPlaceSheet view={view} canSearch={placeSearch} onSearch={onSearch} onAdd={onEdit} busy={busy} onClose={() => setAddingPlace(false)} />
  const summariesView = summaries.length ? summaries.map((summary) => <SummaryCard key={summary.id} summary={summary} view={view} busy={busy} onEditNote={onEditNote} />)
    : <Empty title="No saved summaries" text="Summaries saved from Discord appear here." />
  const addSheet = !!adding && onResolve && <AddPlaceSheet candidate={adding.candidate} source={adding.source} busy={busy} onSearch={onSearch}
    onClose={() => setAdding(null)} onConfirm={(placeId) => {
      setFixed((old) => [...old, adding.candidate.id])
      onResolve(adding.candidate.id, placeId)
      setAdding(null)
    }} />

  // Wide: the import log and the summaries side by side (each scrolls on its own) in one centred 1100px block.
  if (wide) return <View style={{ flex: 1, width: '100%', borderTopWidth: 1, borderColor: p.line }}>
    <View style={{ flex: 1, width: '100%', maxWidth: 1100, alignSelf: 'center', flexDirection: 'row', gap: 28, paddingHorizontal: 28, paddingTop: 20 }}>
      <MemoryColumn icon="link" title="Import log" count={log.length} grow={1.15} error={refresh.error}>{importsView}</MemoryColumn>
      <MemoryColumn icon="chat" title="Summaries" count={summaries.length} grow={1}>{summariesView}</MemoryColumn>
    </View>
    {addSheet}{addPlaceSheet}
  </View>

  return <View style={{ flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' }}>
    <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', padding: 4, borderWidth: stroke, borderColor: p.ink, borderRadius: 24, backgroundColor: p.card }}>
        <Segment icon="link" count={log.length} label="Import log" on={section === 'imports'} onPress={() => setSection('imports')} />
        <Segment icon="chat" count={summaries.length} label="Summaries" on={section === 'summaries'} onPress={() => setSection('summaries')} />
      </View>
    </View>
    <ScrollView style={{ flex: 1, borderTopWidth: 1, borderColor: p.line }} keyboardShouldPersistTaps="handled" refreshControl={refresh.control}
      contentContainerStyle={{ paddingTop: 12, paddingHorizontal: 16, paddingBottom: 18, gap: 10 }}>
      {!!refresh.error && <ErrorText message={refresh.error} />}
      {section === 'imports' ? importsView : summariesView}
    </ScrollView>
    {addSheet}{addPlaceSheet}
  </View>
}

/** Wide layout: one titled, independently scrolling column of Trip memory. */
function MemoryColumn({ icon, title, count, grow, error, children }: { icon: IconName; title: string; count: number; grow: number; error?: string; children: ReactNode }) {
  return <View accessibilityRole="none" style={{ flex: grow, flexBasis: 0, minWidth: 0 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 12 }}>
      <Icon name={icon} size={18} />
      <Heading size={18}>{title}</Heading>
      <Mono size={13} color={p.soft}>{count}</Mono>
    </View>
    <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10, paddingBottom: 28 }}>{!!error && <ErrorText message={error} />}{children}</ScrollView>
  </View>
}

function Segment({ icon, count, label, on, onPress }: { icon: IconName; count: number; label: string; on: boolean; onPress(): void }) {
  const color = on ? p.onaccent : p.ink
  return <Pressable accessibilityRole="tab" accessibilityLabel={`${label}, ${count}`} accessibilityState={{ selected: on }} onPress={onPress}
    style={({ pressed }) => ({
      flex: 1, height: 44, borderRadius: 22, backgroundColor: on ? p.accent : 'transparent', opacity: pressed ? 0.75 : 1,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    })}>
    <Icon name={icon} size={17} color={color} />
    <Mono size={14} color={color}>{count}</Mono>
  </Pressable>
}

function Empty({ title, text }: { title: string; text: string }) {
  return <View style={{ padding: 14, gap: 4, borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card }}>
    <Text style={[font('body', 700), { fontSize: 15.5, color: p.ink }]}>{title}</Text>
    <Text style={[font('body', 400), { fontSize: 13.5, lineHeight: 20, color: p.muted }]}>{text}</Text>
  </View>
}

const nameStyle = [font('body', 700), { fontSize: 15.5, lineHeight: 21, color: p.ink, flexShrink: 1 }]
const lineStyle = [font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.soft }]
const byStyle = [font('body', 400), { fontSize: 12, lineHeight: 16, color: p.muted }]
const cardBox = { padding: 10, borderRadius: 14, flexDirection: 'row', alignItems: 'center', gap: 12 } as const

/** C14: an imported place: thumbnail, name + category, "@handle · platform" (or the message), sharer · time, chevron. */
function ImportCard({ source, candidate, byLine, onPlace }: { source: Source; candidate: Candidate; byLine: string; onPlace(id: string): void }) {
  const wide = useWide()
  const handle = handleOf(source)
  return <Pressable accessibilityRole="button" accessibilityLabel={`${candidate.label}, ${handle ?? 'Discord message'}, ${byLine}`} onPress={() => onPlace(candidate.id)}
    style={({ pressed, hovered }: PressState) => [cardBox, { borderWidth: 1, borderColor: wide && hovered ? p.ink : p.line, backgroundColor: wide && hovered ? p.bg : p.card, opacity: pressed ? 0.75 : 1 }]}>
    <PlaceThumbnail uri={source.sharedPost?.thumbnailUrl} category={categoryOf(candidate.tags)} size={56} />
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text numberOfLines={1} style={nameStyle}>{candidate.label}</Text>
        <CategoryChip tags={candidate.tags} size="sm" />
      </View>
      <Text numberOfLines={1} style={lineStyle}>{handle ?? source.text}</Text>
      <Text numberOfLines={1} style={byStyle}>{byLine}</Text>
    </View>
    <Icon name="chevronRight" size={16} color={p.muted} />
  </Pressable>
}

function LinkTile({ background = p.card2 }: { background?: string }) {
  return <View style={{ width: 56, height: 56, borderRadius: 10, backgroundColor: background, alignItems: 'center', justifyContent: 'center' }}>
    <Icon name="link" size={22} color={p.muted} />
  </View>
}

/** A source still being analyzed, cancelled, or imported without places: link tile; opens the post or message. */
function SourceCard({ source, byLine, status, onExternal }: { source: Source; byLine: string; status: string; onExternal(url: string): void }) {
  const url = source.sharedPost?.url ?? source.url
  return <Pressable accessibilityRole={url ? 'link' : undefined} disabled={!url} onPress={() => url && onExternal(url)}
    accessibilityLabel={`${handleOf(source) ?? 'Discord message'}, ${status}, ${byLine}`}
    style={({ pressed }) => [cardBox, { borderWidth: 1, borderColor: p.line, backgroundColor: p.card, opacity: pressed ? 0.75 : 1 }]}>
    <LinkTile />
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
      <Text numberOfLines={1} style={[font('body', 700), { fontSize: 14, color: p.ink }]}>{handleOf(source) ?? source.text}</Text>
      <Text numberOfLines={1} style={lineStyle}>{status}</Text>
      <Text numberOfLines={1} style={byStyle}>{byLine}</Text>
    </View>
    {!!url && <Icon name="external" size={16} color={p.muted} />}
  </Pressable>
}

/** C15: failed import: dashed grey card, link tile, reason, round Re-analyze button (only while collection is active). */
function FailedCard({ source, byLine, reason, busy, onRetry, onExternal }: {
  source: Source; byLine: string; reason: string; busy: boolean; onRetry?(): void; onExternal(url: string): void;
}) {
  const url = source.sharedPost?.url ?? source.url
  return <View style={[cardBox, { borderWidth: stroke, borderStyle: 'dashed', borderColor: p.draft, backgroundColor: p.card2 }]}>
    <Pressable accessibilityRole={url ? 'link' : undefined} disabled={!url} onPress={() => url && onExternal(url)}
      accessibilityLabel={`Import failed: ${handleOf(source) ?? source.text}. ${reason}. ${byLine}`}
      style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <LinkTile background={p.card} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={1} style={[font('body', 700), { fontSize: 14, color: p.ink }]}>{handleOf(source) ?? source.text}</Text>
        <Text numberOfLines={2} style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.warnInk }]}>{reason}</Text>
        <Text numberOfLines={1} style={byStyle}>{byLine}</Text>
      </View>
    </Pressable>
    {!!onRetry && <IconButton icon="refresh" size={40} iconSize={17} accessibilityLabel="Re-analyze" onPress={onRetry} disabled={busy} />}
  </View>
}

/** C13: needs details: red dashed card, warning line, accent Add place button; after Confirm, ✓ with the location. */
function NeedsCard({ source, candidate, byLine, fixed, busy, onPlace, onAdd, onExternal }: {
  source: Source; candidate: Candidate | null; byLine: string; fixed: boolean; busy: boolean; onPlace(id: string): void; onAdd?(): void; onExternal(url: string): void;
}) {
  const place = candidate?.place
  const where = place ? [place.city, place.address].filter(Boolean).join(' · ') || place.name : ''
  return <View style={[cardBox, { borderWidth: stroke, borderStyle: 'dashed', borderColor: p.warn, backgroundColor: p.card }]}>
    <Pressable disabled={!candidate} onPress={() => candidate && onPlace(candidate.id)} accessibilityRole="button"
      accessibilityLabel={`${candidate?.label ?? source.text}. ${fixed ? `Located: ${where}` : 'Needs details, no place name'}. ${byLine}`}
      style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.75 : 1 })}>
      <PlaceThumbnail category="other" size={56} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={1} style={nameStyle}>{candidate?.label ?? source.text}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name={fixed ? 'check' : 'warning'} size={14} strokeWidth={2.2} color={fixed ? p.located : p.warnInk} />
          <Text numberOfLines={1} style={[font('body', 400), { flexShrink: 1, fontSize: 12.5, color: fixed ? p.located : p.warnInk }]}>{fixed ? where : 'Needs details · no place name'}</Text>
        </View>
        <Text numberOfLines={1} style={byStyle}>{byLine}</Text>
      </View>
    </Pressable>
    {!candidate && <View style={{ alignItems: 'flex-end' }}>
      {!!source.url && <TextLink label="Discord message" icon={null} onPress={() => onExternal(source.url!)} />}
      {!!source.sharedPost?.url && <TextLink label={`Open ${source.sharedPost.platform} post`} icon={null} onPress={() => onExternal(source.sharedPost!.url)} />}
    </View>}
    {!fixed && !!onAdd && <IconButton icon="pin" variant="accent" size={40} iconSize={18} strokeWidth={2.2} accessibilityLabel="Add place" onPress={onAdd} disabled={busy} />}
  </View>
}

/** Add place bottom sheet: search for the real place, then Not this time / Confirm. */
function AddPlaceSheet({ candidate, source, busy, onSearch, onClose, onConfirm }: {
  candidate: Candidate; source: Source; busy: boolean; onSearch?(query: string): Promise<Place[]>; onClose(): void; onConfirm(placeId: string): void;
}) {
  const wide = useWide()
  const Panel = wide ? FadeIn : SlideIn // Wide: a centred dialog that fades in instead of a bottom sheet.
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Place[] | null>(null)
  const [choice, setChoice] = useState(candidate.choices.length === 1 ? candidate.choices[0].id : '')
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  async function search() {
    if (!onSearch || !query.trim()) return
    setSearching(true)
    setError('')
    try { setResults(await onSearch(query.trim())) }
    catch (err) { setError(err instanceof Error ? err.message : 'Place search failed.') }
    finally { setSearching(false) }
  }
  const options = results ?? candidate.choices
  return <Modal transparent animationType="fade" visible onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', padding: wide ? 24 : 0 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: p.scrim }} />
      <Panel accessibilityViewIsModal style={wide ? {
        width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 22, backgroundColor: p.card,
        borderWidth: stroke, borderColor: p.ink, borderRadius: 18, maxHeight: '85%', boxShadow: shadow(8, 22, 0.18),
      } : {
        width: '100%', maxWidth: 660, alignSelf: 'center', paddingHorizontal: 16, paddingBottom: 24, backgroundColor: p.card,
        borderTopWidth: stroke, borderLeftWidth: stroke, borderRightWidth: stroke, borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18, maxHeight: '85%',
      }}>
        {!wide && <View style={{ height: 22, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: p.line2 }} /></View>}
        <Title size={22} style={{ marginBottom: 12 }}>Add place</Title>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <PlaceThumbnail category="other" size={48} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={nameStyle}>{candidate.label}</Text>
            <Text numberOfLines={2} style={lineStyle}>{source.text}</Text>
          </View>
        </View>
        <View style={{ minHeight: 52, paddingLeft: 14, paddingRight: 4, borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.bg, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TextInput accessibilityLabel="Search for the place" value={query} onChangeText={setQuery} placeholder="Name or area" placeholderTextColor={p.placeholder}
            returnKeyType="search" onSubmitEditing={() => void search()} autoFocus={!candidate.choices.length} editable={!!onSearch}
            style={[font('body', 400), { flex: 1, minWidth: 0, minHeight: 44, fontSize: 15, color: p.ink, paddingVertical: 0, outlineWidth: 0 }]} />
          {!!onSearch && <IconButton icon="search" variant="ghost" size={40} iconSize={18} accessibilityLabel={searching ? 'Searching' : 'Search'}
            onPress={() => void search()} disabled={searching || !query.trim()} />}
        </View>
        {!!error && <View style={{ marginTop: 8 }}><ErrorText message={error} /></View>}
        <ScrollView style={{ flexGrow: 0, marginTop: 10 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
          {searching && <Text style={[font('body', 400), { fontSize: 13, color: p.muted }]}>Searching…</Text>}
          {!searching && results && !results.length && <Text style={[font('body', 400), { fontSize: 13, color: p.muted }]}>No matching places. Try another name or area.</Text>}
          {options.map((place) => {
            const on = place.id === choice
            return <Pressable key={place.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setChoice(place.id)}
              style={({ pressed }) => ({
                minHeight: 52, paddingHorizontal: on ? 11.5 : 12, paddingVertical: 6, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
                borderWidth: on ? 2 : 1, borderColor: on ? p.ink : p.line2, backgroundColor: on ? p.hl : p.card, opacity: pressed ? 0.75 : 1,
              })}>
              <Icon name="pin" size={18} color={on ? p.accent : p.soft} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>{place.name}</Text>
                {!!(place.address || place.city) && <Text numberOfLines={1} style={lineStyle}>{[place.city, place.address].filter(Boolean).join(' · ')}</Text>}
              </View>
              {on && <Icon name="check" size={18} color={p.accent} strokeWidth={2.6} />}
            </Pressable>
          })}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          <Button grow height={48} label="Not this time" onPress={onClose} />
          <Button grow height={48} kind="primary" label="Confirm" disabled={busy || !choice} onPress={() => onConfirm(choice)} />
        </View>
      </Panel>
    </View>
  </Modal>
}

/** C17: summary card: mono date range, message-count chip, bullets with Edit pencil, decided/undecided and sources kept as a meta line. */
function SummaryCard({ summary, view, busy, onEditNote }: {
  summary: SavedSummary; view: TripView; busy: boolean; onEditNote?(summaryId: string, noteId: string, text: string): void;
}) {
  const [editing, setEditing] = useState('')
  const [draft, setDraft] = useState('')
  const zone = view.trip.timezone
  const sameDay = stamp(summary.firstAt, zone).split(' ')[0] === stamp(summary.lastAt, zone).split(' ')[0]
  const range = `${stamp(summary.firstAt, zone)} – ${stamp(summary.lastAt, zone, !sameDay)}`
  const notes = [...summary.notes].sort((a, b) => a.state === b.state ? 0 : a.state === 'decided' ? -1 : 1)
  return <View style={{ paddingVertical: 12, paddingHorizontal: 14, gap: 10, borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Mono size={12}>{range}</Mono>
      <View accessible accessibilityLabel={`${summary.messageCount} messages`} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 2, borderRadius: 11, backgroundColor: p.hl }}>
        <Icon name="chat" size={12} strokeWidth={2.2} />
        <Text style={[font('body', 700), { fontSize: 12, color: p.ink }]}>{summary.messageCount}</Text>
      </View>
    </View>
    <View style={{ gap: 4 }}>
      {notes.map((note) => {
        const sources = noteSourcesLabel(view, note.sourceIds)
        if (editing === note.id) return <View key={note.id} style={{ gap: 6, paddingVertical: 4 }}>
          <TextInput accessibilityLabel="Edit note" value={draft} onChangeText={setDraft} multiline autoFocus
            style={[font('body', 400), { minHeight: 44, fontSize: 14.5, lineHeight: 20, color: p.ink, borderWidth: stroke, borderColor: p.ink, borderRadius: 12, backgroundColor: p.bg, paddingHorizontal: 12, paddingVertical: 10, outlineWidth: 0 }]} />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
            <Button label="Cancel" kind="quiet" onPress={() => setEditing('')} />
            <Button label="Save" kind="primary" height={36} disabled={busy || !draft.trim() || draft.trim() === note.text} onPress={() => {
              onEditNote?.(summary.id, note.id, draft.trim())
              setEditing('')
            }} />
          </View>
        </View>
        return <View key={note.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: note.state === 'decided' ? p.accent : 'transparent', borderWidth: note.state === 'decided' ? 0 : 1.5, borderColor: p.accent }} />
          <View style={{ flex: 1, minWidth: 0 }} accessible accessibilityLabel={`${note.state === 'decided' ? 'Decided' : 'Undecided'}: ${note.text}. ${sources}`}>
            <Text style={[font('body', 400), { fontSize: 14.5, lineHeight: 20, color: p.ink }]}>{note.text}</Text>
            <Text style={[font('body', 400), { fontSize: 11.5, lineHeight: 15, color: p.muted }]}>{note.state === 'decided' ? 'Decided' : 'Undecided'} · {sources}</Text>
          </View>
          {!!onEditNote && <IconButton icon="edit" variant="ghost" size={32} iconSize={15} color={p.soft} accessibilityLabel={`Edit note: ${note.text}`} disabled={busy}
            onPress={() => { setEditing(note.id); setDraft(note.text) }} />}
        </View>
      })}
      {!notes.length && <Text style={[font('body', 400), { fontSize: 13.5, color: p.muted }]}>No notes in this summary.</Text>}
    </View>
    {!!summary.poll && <View style={{ gap: 4, paddingTop: 8, borderTopWidth: 1, borderColor: p.line }}>
      <Text style={[font('body', 700), { fontSize: 13.5, color: p.ink }]}>Poll · {summary.poll.question}</Text>
      {summary.poll.options.map((option) => <View key={option.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[font('body', 400), { flex: 1, fontSize: 13.5, color: p.soft }]}>{option.label}</Text>
        <Mono size={12} weight={400} color={p.muted}>{option.voterIds.length} {option.voterIds.length === 1 ? 'vote' : 'votes'}</Mono>
      </View>)}
    </View>}
  </View>
}
