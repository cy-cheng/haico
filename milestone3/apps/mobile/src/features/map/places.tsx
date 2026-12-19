import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Animated, BackHandler, Image, Linking, Modal, Platform, Pressable, ScrollView, Text, View, type LayoutChangeEvent } from 'react-native'
import type { Candidate, MemoryEdit, Place, Reaction, Source, TripView } from '@waymark/contracts'
import {
  Button, Chip, CategoryChip, Copy, ErrorText, Heading, Icon, IconButton, Input, Meta, Mono, Panel, SearchPill, TextLink, Title,
  categoryOf, common, dateRange, font, formatDate, formatSourceDate, formatTime, localTripTime, memberColor, openExternal, p, shadow,
  pendingMemberColor, reactionCounts, reactionOrder, reactionPending, reactionStyles, stroke, type CategoryKey,
} from '../../ui/primitives'
import { candidatePins, MapCanvas } from '../../ui/MapCanvas'
import { PlaceCard, placeCardProps, PlaceThumbnail, ReactionCounts, ReactionGlyph, StripeTile } from '../../ui/PlaceCard'
import { AskBar } from '../../ui/nav'
import { FadeIn, SlideIn, useSheetMotion } from '../../ui/motion'
import { useWide, wide as wideSize } from '../../ui/layout'
import { useConfirm } from '../../ui/confirm'
import type { PressState } from '../../ui/hover'
import Svg, { Path } from 'react-native-svg'
import { draftOf, hhmm, nextSlot } from '../trip/model'
import { personLabel, resolvePerson } from '../trip/people'
import { appleMapsUrl, googleDirectionsUrl, googleMapsUrl, isAppleMapsUrl } from '../../platform/navigate'
import { AiBadge, GroupHeading, SuggestionButtons, SuggestSheet, type SuggestActions } from '../suggest/SuggestUi'
import { isAiSuggestion, reasonOf, splitShortlist } from '../suggest/suggestions'
import { AddPlaceSheet } from './AddPlaceSheet'
import { ExcludedList } from './ExcludedList'
import { emptyPlaces, excludedPlaces, removePrompt } from './excluded'
import { correctionLines } from './corrections'
import { firstPlanLabel, noPlanYet, scheduleControls } from './schedule'
import { areasHeading, splitLevels } from './levels'

const popoverShadow = shadow(8, 22, 0.18)
const sheetShadow = shadow(-8, 24, 0.14)

/** Small map of candidates (still used by the Trip screen). */
export function Plot({ candidates, onPlace, stops }: {
  candidates: Candidate[]; onPlace(id: string): void; stops?: string[];
}) {
  const pins = candidatePins(candidates)
  if (!pins.length) return <Panel><Copy muted>No locations with coordinates in this view.</Copy></Panel>
  const route = (stops ?? []).filter((id) => pins.some((pin) => pin.id === id))
  const segments = route.slice(1).map((id, index) => ({ id: `${index}:${route[index]}>${id}`, from: route[index], to: id }))
  return <View style={{ height: 320, borderRadius: 14, borderWidth: 1.5, borderColor: p.ink, overflow: 'hidden' }}>
    <MapCanvas pins={pins} onPin={onPlace} segments={segments} accessibilityLabel="Map of saved places" />
  </View>
}

/** Ward or district from an address such as "Section 1, Dihua St, Datong District, Taipei" or "…, Tamsui Ward, …". */
export function districtOf(address?: string | null) {
  return address?.match(/([A-Z][A-Za-z]+)(?:-ku| Ward| District)\b/)?.[1] ?? null
}

/** "Taipei" + "Datong" for the place crumb ("Taipei › Datong") and the mini card area line ("Taipei · Datong"). */
function placeArea(candidate: Candidate) {
  return [candidate.place?.city, districtOf(candidate.place?.address)].filter((part): part is string => !!part)
}

type DetailChrome = { onCollapse(): void; onClose(): void }

/**
 * Map tab (#2, Map.dc.html): a 44px top bar (search pill, city and filter buttons) over a full-bleed map. A pin
 * opens the mini place card (#15); tapping the card expands Place details in place (`renderDetails`), and its
 * chevron collapses back to the card. The saved-places list lives in a bottom sheet.
 */
export type MapSelection = { id: string | null; level: 'mini' | 'full' }

export function MapScreen({ view, busy = false, onPlace, onAsk, renderDetails, onRemove, selection, onSelection, onEdit, onSearch, placeSearch = false, suggest }: {
  view: TripView
  /** A request is running: Ask AI is disabled so typed text is not lost. */
  busy?: boolean
  /** Opens a place as a pushed screen (used when `renderDetails` is not given). */
  onPlace(id: string): void
  /** Ask AI from the map; receives the text typed into the AskBar (may be empty). */
  onAsk?(text: string): void
  /** Renders the expanded place sheet over the map. */
  renderDetails?(id: string, chrome: DetailChrome): ReactNode
  /** Remove (exclude) a resolved place from the mini card. Asks first. */
  onRemove?(id: string): void
  /** Sends a memory edit: `add_place` from Add place and `restore` from the Excluded list. Both are hidden without it. May resolve false when the command failed. */
  onEdit?(edit: MemoryEdit): void | Promise<boolean | void>
  /** Google place search through the server, for Add place. */
  onSearch?(query: string): Promise<Place[]>
  /** The server can search places (capabilities.placeSearch). Add place explains what is missing when it cannot. */
  placeSearch?: boolean
  /** Keep / Not interested on the places Waymark suggested, and Suggest places when the server can search the web. */
  suggest?: SuggestActions
  /** Optional controlled selection, so the open place survives a pushed screen (e.g. a proposal) and back. */
  selection?: MapSelection
  onSelection?(next: MapSelection): void
}) {
  const [query, setQuery] = useState('')
  const [city, setCity] = useState('')
  const [hidden, setHidden] = useState<readonly CategoryKey[]>([])
  const [pop, setPop] = useState<'' | 'city' | 'filter'>('')
  const [ownSelection, setOwnSelection] = useState<MapSelection>({ id: null, level: 'mini' })
  const { id: selectedId, level } = selection ?? ownSelection
  const setSelection = onSelection ?? setOwnSelection
  const setLevel = (next: MapSelection['level']) => setSelection({ id: selectedId, level: next })
  const [listOpen, setListOpen] = useState(false)
  const [adding, setAdding] = useState<{ query: string } | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const confirm = useConfirm()
  // Wide layout only: the row under the pointer lights its pin; the map area's width decides what fits beside the place card.
  const wide = useWide()
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [mapWidth, setMapWidth] = useState(0)
  const listScroll = useRef<ScrollView>(null)
  const rowTops = useRef(new Map<string, number>())
  const pickedFromList = useRef(false)

  const active = view.memory.candidates.filter((entry) => entry.state !== 'excluded')
  const cities = [...new Set([...(view.trip.details?.cities ?? []), ...active.flatMap((entry) => entry.place?.city ? [entry.place.city] : [])])]
  const kinds = useMemo(() => {
    const found = new Map<CategoryKey, { key: CategoryKey; label: string; dot: string }>()
    for (const entry of view.memory.candidates) {
      if (entry.state === 'excluded') continue
      const cat = categoryOf(entry.tags)
      if (!found.has(cat.key)) found.set(cat.key, { key: cat.key, label: cat.label, dot: cat.pin })
    }
    const order: CategoryKey[] = ['food', 'shop', 'spot', 'stay', 'other']
    return [...found.values()].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  }, [view.memory.candidates])
  const needle = query.trim().toLowerCase()
  const filtered = active.filter((entry) =>
    `${entry.label} ${entry.place?.address ?? ''} ${entry.place?.city ?? ''} ${(entry.tags ?? []).join(' ')}`.toLowerCase().includes(needle)
    && (!city || entry.place?.city === city) && !hidden.includes(categoryOf(entry.tags).key))
  const excluded = excludedPlaces(view)
  const emptiness = emptyPlaces({ total: active.length, filtering: hidden.length > 0 || !!city || !!needle, collection: view.collection })
  const askRemove = onRemove ? async (id: string) => {
    const entry = view.memory.candidates.find((candidate) => candidate.id === id)
    if (!entry) return
    const prompt = removePrompt(view, entry)
    if (await confirm({ ...prompt, destructive: true })) onRemove(id)
  } : undefined
  const restore = onEdit ? (entry: Candidate) => { void onEdit({ kind: 'restore', candidateId: entry.id }) } : undefined
  const empty = <EmptyPlaces kind={emptiness === 'none' ? 'none' : 'filtered'} collecting={view.collection === 'active'} query={query.trim()}
    onAdd={onEdit ? (text) => setAdding({ query: text }) : undefined} />
  const openSuggest = suggest?.onSuggest ? () => setSuggesting(true) : undefined
  const suggestSheet = suggesting && suggest?.onSuggest && <SuggestSheet scope="the whole trip" onClose={() => setSuggesting(false)} onSubmit={(text) => suggest.onSuggest?.(text)} />
  const addSheet = adding && onEdit && <AddPlaceSheet view={view} canSearch={placeSearch} onSearch={onSearch} onAdd={onEdit} initialQuery={adding.query} busy={busy} onClose={() => setAdding(null)} />
  // Two groups when Waymark has suggested places (or can): what the group saved, and what the AI suggested until a member wants it.
  // Cities and districts the group mentioned are set apart from the places: cities are chips (no pin, not counted as places), areas their own section.
  const levels = splitLevels(filtered)
  const listed = [...levels.areas, ...levels.places]
  const split = suggest ? splitShortlist(levels.places) : { saved: levels.places, ai: [] as Candidate[] }
  const grouped = !!suggest && (split.ai.length > 0 || !!suggest.onSuggest)
  const pins = candidatePins(listed)
  const selected = selectedId ? filtered.find((entry) => entry.id === selectedId) ?? null : null
  const isFiltered = hidden.length > 0
  const full = !!selected && level === 'full' && !!renderDetails

  const select = (id: string | null, next: MapSelection['level'] = 'mini') => { setSelection({ id, level: next }); setPop('') }
  const expand = (id: string) => renderDetails ? select(id, 'full') : onPlace(id)

  useEffect(() => {
    if (!full) return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setLevel('mini'); return true })
    return () => listener.remove()
  }, [full])

  // Wide: a pin picked on the map brings its row into view; Escape steps back from the details panel, then the card.
  useEffect(() => {
    if (!wide || !selectedId) return
    if (pickedFromList.current) { pickedFromList.current = false; return }
    const top = rowTops.current.get(selectedId)
    if (top !== undefined) listScroll.current?.scrollTo({ y: Math.max(0, top - 96), animated: true })
  }, [wide, selectedId])
  useEffect(() => {
    if (!wide || !selectedId || typeof document === 'undefined') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(event.target.tagName))) return
      if (full) setLevel('mini'); else select(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [wide, selectedId, full]) // eslint-disable-line react-hooks/exhaustive-deps

  if (wide) {
    const lit = hoverId && filtered.some((entry) => entry.id === hoverId) ? hoverId : selected?.id
    const detailsWidth = Math.min(440, mapWidth || 440)
    // The card (420) and the Ask button/bar fit side by side only on a roomy map; otherwise Ask steps aside while a card is open.
    const askBeside = mapWidth >= 760
    const cardLeft = 16 + 420 + 12
    return <View style={{ flex: 1, width: '100%', flexDirection: 'row', backgroundColor: p.bg, borderTopWidth: 1, borderColor: p.line }}>
      <View style={{ width: wideSize.panel, flexShrink: 0, backgroundColor: p.card, borderRightWidth: stroke, borderColor: p.ink }}>
        <View style={{ paddingTop: 18, paddingHorizontal: 16, paddingBottom: 12, gap: 12, borderBottomWidth: 1, borderColor: p.line }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
            <Title size={22}>Saved places</Title>
            <Mono size={13} color={p.soft}>{listed.length} {listed.length === 1 ? 'place' : 'places'}</Mono>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <SearchPill containerStyle={{ flex: 1, minWidth: 0 }} accessibilityLabel="Search places" value={query} onChangeText={setQuery} placeholder="Search places" />
            {!!onEdit && <IconButton icon="plus" variant="accent" iconSize={20} accessibilityLabel="Add place" onPress={() => setAdding({ query: '' })} />}
          </View>
          {cities.length > 1 && <FilterRow label="City">
            <FilterChip label="All" on={!city} onPress={() => { setCity(''); select(null) }} />
            {cities.map((name) => <FilterChip key={name} label={name} on={city === name} onPress={() => { setCity(city === name ? '' : name); select(null) }} />)}
          </FilterRow>}
          {kinds.length > 0 && <FilterRow label="Show">
            {kinds.map((kind) => {
              const on = !hidden.includes(kind.key)
              return <FilterChip key={kind.key} label={kind.label} dot={kind.dot} on={on} checkbox
                onPress={() => setHidden(on ? [...hidden, kind.key] : hidden.filter((key) => key !== kind.key))} />
            })}
          </FilterRow>}
        </View>
        <ScrollView ref={listScroll} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
          {filtered.length === 0 && <View style={{ padding: 16 }}>{empty}</View>}
          <CityChips cities={levels.cities} onOpen={expand} />
          {levels.areas.length > 0 && <View style={{ paddingHorizontal: 16 }}><LevelHeading label={areasHeading} count={levels.areas.length} /></View>}
          {levels.areas.map((entry) => <PlaceRow key={entry.id} entry={entry} view={view} selected={entry.id === selected?.id} hovered={entry.id === hoverId} busy={busy}
            onLayout={(event) => { rowTops.current.set(entry.id, event.nativeEvent.layout.y) }}
            onHover={(on) => setHoverId((old) => on ? entry.id : old === entry.id ? null : old)}
            onPress={() => { pickedFromList.current = true; select(selected?.id === entry.id && level === 'mini' ? null : entry.id) }}
            onOpen={() => expand(entry.id)} />)}
          {grouped && split.saved.length > 0 && <View style={{ paddingHorizontal: 16 }}><GroupHeading kind="saved" count={split.saved.length} /></View>}
          {[...split.saved, ...split.ai].map((entry, at) => <Fragment key={entry.id}>
            {grouped && at === split.saved.length && <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
              <GroupHeading kind="ai" count={split.ai.length} action={openSuggest ? { label: 'Suggest places', onPress: openSuggest, disabled: busy } : undefined} />
            </View>}
            <PlaceRow entry={entry} view={view} selected={entry.id === selected?.id} hovered={entry.id === hoverId}
              ai={at >= split.saved.length ? suggest : undefined} busy={busy}
              onLayout={(event) => { rowTops.current.set(entry.id, event.nativeEvent.layout.y) }}
              onHover={(on) => setHoverId((old) => on ? entry.id : old === entry.id ? null : old)}
              onPress={() => { pickedFromList.current = true; select(selected?.id === entry.id && level === 'mini' ? null : entry.id) }}
              onOpen={() => expand(entry.id)} />
          </Fragment>)}
          {grouped && split.ai.length === 0 && <View style={{ paddingHorizontal: 16, paddingTop: split.saved.length ? 8 : 0, paddingBottom: 8, gap: 6 }}>
            <GroupHeading kind="ai" count={0} action={openSuggest ? { label: 'Suggest places', onPress: openSuggest, disabled: busy } : undefined} />
            <Meta>Waymark can search the web for places that fit your trip and add them here.</Meta>
          </View>}
          <ExcludedList places={excluded} busy={busy} onRestore={restore} />
        </ScrollView>
      </View>

      <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }} onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.width)
        if (next !== mapWidth) setMapWidth(next)
      }}>
        <MapCanvas pins={pins} selectedId={lit} minPinDistance={38} accessibilityLabel="Map of saved places"
          insets={{ bottom: 130, right: full ? Math.max(0, Math.min(detailsWidth, mapWidth - 260)) : 0 }}
          onPin={(id) => select(selectedId === id ? null : id)} onBackground={() => select(null)}>
          {pins.length === 0 && listed.length > 0 && <View style={{ position: 'absolute', left: 24, right: 24, top: 40, alignItems: 'center', pointerEvents: 'none' }}>
            <Panel><Copy muted>These places have no map location yet.</Copy></Panel>
          </View>}
        </MapCanvas>

        {onAsk && <AskBar hidden={(!!selected && !askBeside) || full} disabled={busy} placeholder="Ask AI, e.g. “Suggest a café nearby”" onSubmit={onAsk}
          style={{ left: 'auto', width: selected && askBeside ? Math.min(520, mapWidth - cardLeft) : 520, maxWidth: '100%', paddingHorizontal: 16 }} />}

        {selected && level === 'mini' && <View style={{ position: 'absolute', left: 16, right: 16, bottom: 16, maxWidth: 420, zIndex: 30 }}>
          <PlaceCard {...placeCardProps(selected, view)} area={placeArea(selected).join(' · ') || (selected.state === 'unresolved' ? 'Needs details' : null)}
            onOpen={() => expand(selected.id)} onClose={() => select(null)}
            actions={onRemove && selected.state === 'resolved' ? <IconButton icon="trash" variant="danger" size={40} iconSize={18}
              accessibilityLabel={`Remove ${selected.label} from the trip`} onPress={() => void askRemove?.(selected.id)} /> : undefined} />
        </View>}

        {full && selected && <FadeIn key={selected.id} x={28} duration={200} style={{
          position: 'absolute', top: 0, right: 0, bottom: 0, width: detailsWidth, zIndex: 50, backgroundColor: p.bg,
          borderLeftWidth: stroke, borderColor: p.ink, boxShadow: shadow(0, 24, 0.18),
        }}>
          {renderDetails!(selected.id, { onCollapse: () => setLevel('mini'), onClose: () => select(null) })}
        </FadeIn>}
      </View>
      {addSheet}
      {suggestSheet}
    </View>
  }

  return <View style={{ flex: 1, width: '100%', backgroundColor: p.bg }}>
    <View style={{ paddingTop: 12, paddingHorizontal: 14, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <SearchPill containerStyle={{ flex: 1, minWidth: 0 }} accessibilityLabel="Search places" value={query} onChangeText={setQuery}
        placeholder="Search places" onFocus={() => setPop('')} />
      {!!onEdit && <IconButton icon="plus" iconSize={20} accessibilityLabel="Add place" onPress={() => { setPop(''); setAdding({ query: '' }) }} />}
      <IconButton icon="city" iconSize={20} accessibilityLabel="Choose city" active={pop === 'city' || !!city}
        accessibilityState={{ expanded: pop === 'city' }} onPress={() => setPop(pop === 'city' ? '' : 'city')} />
      <IconButton icon="filter" iconSize={20} accessibilityLabel={isFiltered ? 'Filter, some categories hidden' : 'Filter'} active={pop === 'filter'}
        badge={isFiltered ? 'dot' : null} accessibilityState={{ expanded: pop === 'filter' }} onPress={() => setPop(pop === 'filter' ? '' : 'filter')} />
    </View>

    <View style={{ flex: 1, minHeight: 0, borderTopWidth: stroke, borderColor: p.ink, overflow: 'hidden' }}>
      <MapCanvas pins={pins} selectedId={selected?.id} minPinDistance={38} insets={{ bottom: 70 }} accessibilityLabel="Map of saved places"
        onPin={(id) => select(selectedId === id ? null : id)} onBackground={() => select(null)}>
        {pins.length === 0 && <View pointerEvents={listed.length ? 'none' : 'box-none'} style={{ position: 'absolute', left: 20, right: 20, top: 28, alignItems: 'center' }}>
          {listed.length ? <Panel><Copy muted>These places have no map location yet. Open the list to see them.</Copy></Panel> : empty}
        </View>}
      </MapCanvas>

      {!selected && !listOpen && (active.length > 0 || excluded.length > 0 || !!openSuggest) && <View style={{ position: 'absolute', left: 14, bottom: 14, zIndex: 19 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`List of ${listed.length} saved places`} onPress={() => { setListOpen(true); setPop('') }}
          style={({ pressed }) => ({
            minHeight: 44, borderRadius: 22, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card, paddingHorizontal: 16,
            flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.75 : 1, boxShadow: shadow(6, 18, 0.14),
          })}>
          <Icon name="list" size={18} />
          <Text style={[font('body', 700), { fontSize: 14, color: p.ink }]}>{listed.length} {listed.length === 1 ? 'place' : 'places'}</Text>
        </Pressable>
      </View>}

      {onAsk && <AskBar hidden={!!selected || !!pop || listOpen} disabled={busy} placeholder="Ask AI, e.g. “Suggest a café nearby”" onSubmit={onAsk} />}

      {selected && level === 'mini' && <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 30 }}>
        <PlaceCard {...placeCardProps(selected, view)} area={placeArea(selected).join(' · ') || (selected.state === 'unresolved' ? 'Needs details' : null)}
          onOpen={() => expand(selected.id)} onClose={() => select(null)}
          actions={onRemove && selected.state === 'resolved' ? <IconButton icon="trash" variant="danger" size={40} iconSize={18}
            accessibilityLabel={`Remove ${selected.label} from the trip`} onPress={() => void askRemove?.(selected.id)} /> : undefined} />
      </View>}

      {listOpen && <PlaceList view={view} places={listed} cities={levels.cities} areas={levels.areas} saved={split.saved} ai={split.ai} grouped={grouped} suggest={suggest} onSuggest={openSuggest} empty={empty} excluded={excluded} busy={busy} onRestore={restore} onClose={() => setListOpen(false)}
        onPick={(id) => { setListOpen(false); expand(id) }} />}
    </View>

    {!!pop && <Pressable accessibilityLabel="Close menu" onPress={() => setPop('')}
      style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 40 }} />}
    {pop === 'city' && <FadeIn y={-6} duration={160} style={[popover, { right: 66, width: 180 }]}>
      {[['', 'All'] as const, ...cities.map((name) => [name, name] as const)].map(([value, label]) => {
        const on = city === value
        return <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { setCity(value); select(null) }}
          style={({ pressed }) => ({ minHeight: 46, paddingHorizontal: 12, borderRadius: 10, backgroundColor: on ? p.hl : pressed ? p.bg : 'transparent',
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' })}>
          <Text style={[font('body', 500), { fontSize: 15, color: p.ink }]}>{label}</Text>
          {on && <Icon name="check" size={16} strokeWidth={3} />}
        </Pressable>
      })}
    </FadeIn>}
    {pop === 'filter' && <FadeIn y={-6} duration={160} style={[popover, { right: 14, width: 210 }]}>
      {kinds.map((kind) => {
        const on = !hidden.includes(kind.key)
        return <Pressable key={kind.key} accessibilityRole="checkbox" accessibilityLabel={kind.label} accessibilityState={{ checked: on }}
          onPress={() => setHidden(on ? [...hidden, kind.key] : hidden.filter((key) => key !== kind.key))}
          style={({ pressed }) => ({ minHeight: 46, paddingHorizontal: 10, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 10,
            backgroundColor: pressed ? p.bg : 'transparent' })}>
          <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: stroke, borderColor: p.ink, backgroundColor: on ? p.accent : p.card,
            alignItems: 'center', justifyContent: 'center' }}>
            {on && <Icon name="check" size={14} color={p.onaccent} strokeWidth={3.4} />}
          </View>
          <Text style={[font('body', 500), { flex: 1, fontSize: 15, color: p.ink }]}>{kind.label}</Text>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: kind.dot }} />
        </Pressable>
      })}
      {!kinds.length && <Meta style={{ padding: 10 }}>No categories yet.</Meta>}
    </FadeIn>}

    {full && selected && <SlideIn style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 50 }}>
      {renderDetails!(selected.id, { onCollapse: () => setLevel('mini'), onClose: () => select(null) })}
    </SlideIn>}
    {addSheet}
    {suggestSheet}
  </View>
}

/** Empty list: no places yet (how they arrive, Add place) or the filters hide them all (a way to search Google for the typed text). */
function EmptyPlaces({ kind, collecting, query, onAdd }: { kind: 'none' | 'filtered'; collecting: boolean; query: string; onAdd?(text: string): void }) {
  if (kind === 'filtered') {
    return <Panel>
      <Copy muted>No places match these filters.</Copy>
      {!!query && !!onAdd && <Button label={`Search for “${query.length > 24 ? `${query.slice(0, 24)}…` : query}”`} accessibilityLabel={`Search for ${query} to add a place`} icon="search" onPress={() => onAdd(query)} />}
    </Panel>
  }
  return <Panel style={{ maxWidth: 420 }}>
    <Heading size={17}>No places yet</Heading>
    <Copy muted size={14}>Places arrive when someone shares a link or a place name in the Discord channel, and Waymark finds them there. You can also add one yourself.</Copy>
    {!collecting && <Copy size={13.5} color={p.warnInk}>Waymark is not reading the channel right now. Start collecting in Manage.</Copy>}
    {!!onAdd && <Button kind="primary" icon="plus" label="Add place" onPress={() => onAdd('')} />}
  </Panel>
}

const popover = {
  position: 'absolute' as const, top: 62, zIndex: 41, padding: 6, borderWidth: stroke, borderColor: p.ink, borderRadius: 14,
  backgroundColor: p.card, boxShadow: popoverShadow,
}

/** Wide list panel: a labelled, wrapping row of filter chips. */
function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
    <Text style={[font('body', 400), { width: 38, paddingTop: 6, fontSize: 12.5, color: p.muted }]}>{label}</Text>
    <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{children}</View>
  </View>
}

/** Pill toggle for the wide list panel: city picker (filled when chosen) or category switch (coloured dot, muted when hidden). */
function FilterChip({ label, on, dot, checkbox = false, onPress }: { label: string; on: boolean; dot?: string; checkbox?: boolean; onPress(): void }) {
  const filled = on && !checkbox
  return <Pressable accessibilityRole={checkbox ? 'checkbox' : 'button'} accessibilityLabel={label} accessibilityState={checkbox ? { checked: on } : { selected: on }} onPress={onPress}
    style={({ pressed, hovered }: PressState) => ({
      minHeight: 30, paddingHorizontal: 11, borderRadius: 15, flexDirection: 'row', alignItems: 'center', gap: 6,
      borderWidth: filled || (checkbox && on) ? stroke : 1, borderColor: filled || (checkbox && on) ? p.ink : p.line2,
      backgroundColor: filled ? p.accent : hovered ? p.hl : checkbox && !on ? p.card2 : p.card, opacity: pressed ? 0.75 : 1,
    })}>
    {!!dot && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: on ? dot : p.line2 }} />}
    <Text style={[font('body', filled || on ? 700 : 500), { fontSize: 13, color: filled ? p.onaccent : on ? p.ink : p.muted }]}>{label}</Text>
  </Pressable>
}

/** "Areas · 2" in the style of the group headings. */
function LevelHeading({ label, count }: { label: string; count: number }) {
  return <View style={{ minHeight: 34, justifyContent: 'center' }}><Mono size={11} color={p.muted} letterSpacing={0.6}>{`${label.toUpperCase()} · ${count}`}</Mono></View>
}

/** The cities the group mentioned as one compact row of chips, not cards: a city is where the trip goes, not a stop. A chip opens it, where it can be skipped. */
function CityChips({ cities, onOpen }: { cities: Candidate[]; onOpen(id: string): void }) {
  if (cities.length === 0) return null
  return <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 }}>
    <LevelHeading label="Cities" count={cities.length} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {cities.map((entry) => <FilterChip key={entry.id} label={entry.place?.name ?? entry.label} on={false} onPress={() => onOpen(entry.id)} />)}
    </View>
  </View>
}

/** One saved place in the wide list panel. Hover lights the pin; the row selects it; the chevron opens the details panel. `ai` marks a place Waymark suggested. */
function PlaceRow({ entry, view, selected, hovered, ai, busy, onPress, onOpen, onHover, onLayout }: {
  entry: Candidate; view: TripView; selected: boolean; hovered: boolean; ai?: Pick<SuggestActions, 'onKeep' | 'onSkip'>; busy?: boolean
  onPress(): void; onOpen(): void; onHover(on: boolean): void; onLayout(event: LayoutChangeEvent): void
}) {
  const card = placeCardProps(entry, view)
  const cat = categoryOf(entry.tags)
  const area = placeArea(entry).join(' · ') || card.area
  const reason = ai ? reasonOf(entry) : null
  return <View onLayout={onLayout} style={{ borderTopWidth: 1, borderColor: p.line, backgroundColor: selected ? p.hl : hovered ? p.bg : p.card }}>
    <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
      <View style={{ width: 4, backgroundColor: selected ? p.accent : 'transparent' }} />
      <Pressable accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={`Show ${entry.label} on the map`} onPress={onPress}
        onHoverIn={() => onHover(true)} onHoverOut={() => onHover(false)}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 76, paddingLeft: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.8 : 1 })}>
        <PlaceThumbnail uri={card.thumbnailUrl} category={cat} size={52} radius={8} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text numberOfLines={1} style={[font('body', 700), { fontSize: 15, color: p.ink }]}>{entry.label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {!!ai && <AiBadge />}
            <CategoryChip category={cat} />
            {entry.state === 'unresolved' && <Chip label="Needs details" bg={p.warnBg} fg={p.warnInk} />}
            {!!area && entry.state !== 'unresolved' && <Meta numberOfLines={1}>{area}</Meta>}
          </View>
          {!!reason && <Text numberOfLines={3} style={[font('body', 400), { fontSize: 13, lineHeight: 18, color: p.soft }]}>{reason}</Text>}
          {entry.votes.length > 0 && <ReactionCounts votes={entry.votes} />}
        </View>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open details for ${entry.label}`} onPress={onOpen}
        onHoverIn={() => onHover(true)} onHoverOut={() => onHover(false)}
        style={({ pressed, hovered: over }: PressState) => ({ width: 40, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1, backgroundColor: over ? p.hl : 'transparent' })}>
        <Icon name="chevronRight" size={18} color={p.muted} />
      </Pressable>
    </View>
    {!!ai && <View style={{ paddingLeft: 76, paddingRight: 12, paddingBottom: 10 }}><SuggestionButtons entry={entry} actions={ai} busy={busy} /></View>}
  </View>
}

/** Saved places as a bottom sheet over the map: thumbnail, name, category, area and reaction counts. With suggestions: two groups, the group's and the AI's. */
function PlaceList({ view, places, cities, areas, saved, ai, grouped, suggest, onSuggest, empty, excluded, busy, onRestore, onPick, onClose }: {
  view: TripView; places: Candidate[]; cities: Candidate[]; areas: Candidate[]; saved: Candidate[]; ai: Candidate[]; grouped: boolean; suggest?: SuggestActions; onSuggest?(): void
  empty: ReactNode; excluded: Candidate[]; busy: boolean; onRestore?(candidate: Candidate): void; onPick(id: string): void; onClose(): void
}) {
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true })
    return () => listener.remove()
  }, [onClose])
  const row = (entry: Candidate, suggested: boolean) => {
    const card = placeCardProps(entry, view)
    const cat = categoryOf(entry.tags)
    const area = placeArea(entry).join(' · ') || card.area
    const reason = suggested ? reasonOf(entry) : null
    return <View key={entry.id} style={{ borderTopWidth: 1, borderColor: p.line }}>
      <Pressable accessibilityRole="button" accessibilityLabel={suggested ? `Open AI suggestion ${entry.label}` : `Open ${entry.label}`} onPress={() => onPick(entry.id)}
        style={({ pressed }) => ({ minHeight: 72, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: pressed ? p.bg : p.card })}>
        <PlaceThumbnail uri={card.thumbnailUrl} category={cat} size={52} radius={8} />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text numberOfLines={1} style={[font('body', 700), { fontSize: 15, color: p.ink }]}>{entry.label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {suggested && <AiBadge />}
            <CategoryChip category={cat} />
            {entry.state === 'unresolved' && <Chip label="Needs details" bg={p.warnBg} fg={p.warnInk} />}
            {!!area && entry.state !== 'unresolved' && <Meta numberOfLines={1}>{area}</Meta>}
          </View>
          {!!reason && <Text numberOfLines={3} style={[font('body', 400), { fontSize: 13, lineHeight: 18, color: p.soft }]}>{reason}</Text>}
          {entry.votes.length > 0 && <ReactionCounts votes={entry.votes} />}
        </View>
        <Icon name="chevronRight" size={18} color={p.muted} />
      </Pressable>
      {suggested && !!suggest && <View style={{ paddingLeft: 80, paddingRight: 16, paddingBottom: 10 }}><SuggestionButtons entry={entry} actions={suggest} busy={busy} /></View>}
    </View>
  }
  return <SlideIn style={{
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '78%', zIndex: 35, backgroundColor: p.card, borderTopWidth: stroke,
    borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18, boxShadow: sheetShadow,
  }}>
    <View style={{ height: 22, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: p.line2 }} />
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6 }}>
      <Heading style={common.grow}>{grouped ? `${places.length} ${places.length === 1 ? 'place' : 'places'}` : `${places.length} saved ${places.length === 1 ? 'place' : 'places'}`}</Heading>
      <IconButton icon="close" variant="ghost" iconSize={20} strokeWidth={2.2} accessibilityLabel="Close list" onPress={onClose} />
    </View>
    <ScrollView contentContainerStyle={{ paddingBottom: 12 }}>
      {places.length === 0 && cities.length === 0 && <View style={{ paddingHorizontal: 16, paddingVertical: 12 }}>{empty}</View>}
      <CityChips cities={cities} onOpen={onPick} />
      {areas.length > 0 && <View style={{ paddingHorizontal: 16 }}><LevelHeading label={areasHeading} count={areas.length} /></View>}
      {areas.map((entry) => row(entry, false))}
      {grouped && saved.length > 0 && <View style={{ paddingHorizontal: 16 }}><GroupHeading kind="saved" count={saved.length} /></View>}
      {saved.map((entry) => row(entry, false))}
      {grouped && <View style={{ paddingHorizontal: 16, paddingTop: 8, gap: 6 }}>
        <GroupHeading kind="ai" count={ai.length} action={onSuggest ? { label: 'Suggest places', onPress: () => { onClose(); onSuggest() }, disabled: busy } : undefined} />
        {ai.length === 0 && <Meta>Waymark can search the web for places that fit your trip and add them here.</Meta>}
      </View>}
      {ai.map((entry) => row(entry, true))}
      <ExcludedList places={excluded} busy={busy} onRestore={onRestore} />
    </ScrollView>
  </SlideIn>
}

/** Source row in Trip memory (author, date, text and links). */
export function SourceLink({ source, view, onExternal }: { source: Source; view: TripView; onExternal(url: string): void }) {
  const author = personLabel(view, source.authorId)
  return <View style={common.column}>
    <Meta>{author} · {formatSourceDate(source.at, view.trip.timezone)} · {source.origin === 'app' ? 'App' : 'Discord'}</Meta>
    <Copy>{source.text}</Copy>
    <View style={common.row}>
      {source.url && <Button label="Discord message" kind="quiet" onPress={() => onExternal(source.url!)} />}
      {source.sharedPost?.url && <Button label={`Open ${source.sharedPost.platform} post`} kind="quiet" onPress={() => onExternal(source.sharedPost!.url)} />}
    </View>
  </View>
}

const shortDate = (iso: string, timeZone: string) => new Intl.DateTimeFormat('en-US', { month: 'numeric', day: 'numeric', timeZone }).format(new Date(iso))

/**
 * Place details (#10 Place.dc.html / #15 PlaceSheet.dc.html expanded). With `onCollapse`/`onClose` it draws the
 * sheet header (collapse chevron, Remove, close) for the in-place sheet on the Map; without them it is the pushed
 * page and Remove sits at the bottom.
 */
export function PlaceScreen({
  view, candidate, actor, busy, onEdit, onPlan, onSearch, onExternal, resolveAvailable = true, onCollapse, onClose, onRemove, onOpenDay, onFirstPlan,
}: {
  resolveAvailable?: boolean; view: TripView; candidate: Candidate; actor: string; busy: boolean; onEdit(edit: MemoryEdit): void;
  onPlan(slot: { date: string; start: string; end: string }): void; onSearch(query: string): Promise<Place[]>; onExternal(url: string): void;
  /** Sheet mode: collapse back to the mini card. */ onCollapse?(): void
  /** Sheet mode: close the sheet and clear the selection. */ onClose?(): void
  /** Remove (exclude) a resolved place from the trip. Omit when the server cannot do it. */ onRemove?(): void
  /** Show a scheduled day in Trip. */ onOpenDay?(date: string): void
  /** Start the request for the trip's first plan (the same action as the AI Chat "Plan our 3 days" button). Omit when the server has no planner. */ onFirstPlan?(): void
}) {
  const wide = useWide()
  const confirm = useConfirm()
  const ownNote = candidate.notes?.find((note) => note.memberId === actor)?.text ?? ''
  const [note, setNote] = useState(ownNote)
  const [editingNote, setEditingNote] = useState(false)
  const [choice, setChoice] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Place[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const [date, setDate] = useState('')
  const [start, setStart] = useState('14:00')
  const [end, setEnd] = useState('14:45')
  const [votesOpen, setVotesOpen] = useState(false)
  const days = dateRange(view.trip.firstDate, view.trip.lastDate)
  const visits = view.accepted?.itinerary.days.flatMap((day) =>
    [...day.stops, ...(day.split?.branches.flatMap((branch) => branch.stops) ?? [])]
      .filter((stop) => stop.candidateId === candidate.id).map((stop) => ({ date: day.date, start: stop.start, end: stop.end }))) ?? []
  const booked = new Set(visits.map((visit) => visit.date))
  const ownVote = candidate.votes.find((vote) => vote.memberId === actor)?.value
  const venue = candidate.place
  const directions = venue ? googleDirectionsUrl(venue) : null
  // Apple Maps is only offered where it is the system's own maps app.
  const apple = venue && Platform.OS === 'ios' ? appleMapsUrl(venue) : null
  const cat = categoryOf(candidate.tags)
  // The category chip stands for the tag that decided it; every other tag stays visible as a small neutral chip.
  const tagList = (candidate.tags ?? []).map((tag) => tag.trim()).filter(Boolean)
  const leadTag = tagList.find((tag) => categoryOf([tag]).key !== 'other') ?? tagList[0]
  const extraTags = [...new Set(tagList.filter((tag) => tag !== leadTag))]
  const area = placeArea(candidate)
  const sources = candidate.sourceIds.map((id) => ({ id, source: view.memory.sources.find((entry) => entry.id === id) }))
  const original = sources.find(({ source }) => source?.sharedPost?.url)?.source
  // The shared post's picture first, then the photo Google has of the place (saved with it by the server).
  const thumbnail = sources.map(({ source }) => source?.sharedPost?.thumbnailUrl).find((url): url is string => !!url) ?? candidate.photoUrl ?? null
  const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  const sheet = !!onCollapse || !!onClose
  const canRemove = !!onRemove && candidate.state === 'resolved'
  const memberName = (id: string) => personLabel(view, id)

  useEffect(() => {
    if (!votesOpen) return
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setVotesOpen(false); return true })
    return () => listener.remove()
  }, [votesOpen])

  async function search() {
    setSearching(true)
    setChoice('')
    setError('')
    try { setResults(await onSearch(query.trim())) }
    catch (err) { setError(err instanceof Error ? err.message : 'Place search failed.') }
    finally { setSearching(false) }
  }

  const remove = canRemove ? async () => {
    if (!await confirm({ ...removePrompt(view, candidate), destructive: true })) return
    setVotesOpen(false)
    onRemove!()
  } : undefined
  // "Not this time" on a place waiting for a match also removes it from the trip (it moves to Excluded), so it asks too.
  const skip = async () => {
    if (await confirm({ ...removePrompt(view, candidate), title: `Skip ${candidate.label}?`, confirmLabel: 'Skip it', destructive: true })) onEdit({ kind: 'exclude', candidateId: candidate.id })
  }
  // The next free slot on the chosen day, so the preview does not start on top of an existing stop.
  function chooseDay(value: string) {
    const picked = date === value
    setDate(picked ? '' : value)
    const day = view.accepted?.itinerary.days.find((entry) => entry.date === value)
    if (picked || !day) return
    const slot = nextSlot(day, draftOf(day))
    setStart(hhmm(slot.start))
    setEnd(hhmm(slot.end))
  }

  const photo = <PhotoGrid category={cat.key} uri={thumbnail} row={wide && !sheet ? 118 : 76} />
  const titleBlock = <View style={{ gap: 8 }}>
      {area.length > 0 && <Meta>{area.join(' › ')}</Meta>}
      <Title size={28} style={{ lineHeight: 32 }}>{candidate.label}</Title>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <CategoryChip category={cat} size="lg" />
        {extraTags.map((tag) => <Chip key={tag} label={tag} bg={p.card2} fg={p.soft} size="sm" />)}
        {candidate.state === 'unresolved' && <Chip label="Needs details" bg={p.warnBg} fg={p.warnInk} size="lg" />}
      </View>
    </View>
  const votesBlock = <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Show votes. ${reactionOrder.map((reaction) => `${reactionStyles[reaction].label} ${reactionCounts(candidate.votes)[reaction]}`).join(', ')}`}
        onPress={() => setVotesOpen(true)}
        style={({ pressed, hovered }: PressState) => ({ minHeight: 52, paddingHorizontal: 14, borderRadius: 14, borderWidth: stroke, borderColor: p.ink,
          backgroundColor: wide && hovered ? p.hl : p.card, justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
        <ReactionCounts votes={candidate.votes} size="md" style={{ justifyContent: 'space-between' }} />
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -6 }}>
        <Meta style={common.grow}>Your reaction</Meta>
        {reactionOrder.map((reaction) => {
          const on = ownVote === reaction
          return <Pressable key={reaction} accessibilityRole="button" accessibilityLabel={reactionStyles[reaction].label}
            accessibilityState={{ selected: on, disabled: busy }} disabled={busy}
            onPress={() => onEdit({ kind: 'vote', candidateId: candidate.id, value: on ? null : reaction })}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.45 : pressed ? 0.7 : 1 })}>
            {({ hovered }: PressState) => <View style={{ padding: 2, borderRadius: 20, borderWidth: 2, borderColor: on ? p.ink : wide && hovered && !busy ? p.line2 : 'transparent' }}>
              <View style={{ opacity: ownVote && !on ? 0.5 : 1 }}><ReactionGlyph reaction={reaction} size={30} /></View>
            </View>}
          </Pressable>
        })}
      </View>
    </>
  const descBlock = !!candidate.description && <View style={{ paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: p.hl, borderWidth: stroke,
      borderColor: p.ink, flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <Icon name="spark" size={16} style={{ marginTop: 3 }} />
      <Copy style={{ flex: 1, lineHeight: 24 }}>{candidate.description}</Copy>
    </View>
  // A place Waymark suggested: who says so, and the pages its search read (https only).
  const aiLinks = (candidate.suggested?.links ?? []).filter((link) => /^https:\/\//.test(link.url)).slice(0, 3)
  const suggestedBlock = !!candidate.suggested && <View style={{ gap: 4 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><AiBadge /><Meta>Suggested by Waymark{isAiSuggestion(candidate) ? ' · not on the group’s list until someone wants it' : ''}</Meta></View>
    {aiLinks.map((link) => <TextLink key={link.url} label={link.title || link.url} accessibilityLabel={`Open source: ${link.title}`} style={{ justifyContent: 'flex-start', minHeight: 36 }} onPress={() => onExternal(link.url)} />)}
  </View>
  const matchBlock = <>
      {candidate.state === 'unresolved' && !resolveAvailable && <Panel>
        <Copy muted>Place lookup is not turned on for this server, so this place cannot be matched here.</Copy>
        <Button label="Not this time" disabled={busy} onPress={() => void skip()} style={{ alignSelf: 'flex-start' }} />
      </Panel>}
      {candidate.state === 'unresolved' && resolveAvailable && <Panel>
        <Heading>Match this place</Heading>
        <Copy muted>Choose a result to keep the original share attached to this candidate.</Copy>
        <SearchPill accessibilityLabel="Search for matching places" placeholder="Name or address" value={query} onChangeText={setQuery}
          onSubmitEditing={() => { if (query.trim()) void search() }} />
        <Button label={searching ? 'Searching…' : 'Search places'} onPress={() => void search()} disabled={searching || !query.trim()} />
        {error && <ErrorText message={error} />}
        {results?.length === 0 && <Copy muted>No matches. Try another address or name.</Copy>}
        {(results ?? candidate.choices).map((place) => <Button key={place.id} label={[place.name, place.address].filter(Boolean).join(' · ')} selected={choice === place.id} onPress={() => setChoice(place.id)} />)}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button grow label="Not this time" disabled={busy} onPress={() => void skip()} />
          <Button grow label="Save match" kind="primary" disabled={busy || !choice} onPress={() => onEdit({ kind: 'resolve', candidateId: candidate.id, placeId: choice })} />
        </View>
      </Panel>}
    </>
  // Who switched this place to another branch, and when. The original message stays in the sources below it.
  const corrections = correctionLines(view, candidate)
  const correctionBlock = corrections.length > 0 && <View accessibilityLabel="Correction" style={{ paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12,
      borderWidth: stroke, borderColor: p.ink, backgroundColor: p.hl, gap: 4 }}>
      <Heading>Correction</Heading>
      {corrections.map((entry) => <Copy key={entry.at} size={14} style={{ lineHeight: 21 }}>
        {entry.text} · <Meta>{formatSourceDate(entry.at, view.trip.timezone)}</Meta>
      </Copy>)}
    </View>
  const sourcesBlock = <View style={{ borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card, overflow: 'hidden' }}>
      {sources.length === 0 && <View style={{ paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderColor: p.line }}>
        <Meta>No source is attached to this place.</Meta>
      </View>}
      {sources.map(({ id, source }) => source
        ? <SourceRow key={id} source={source} view={view} onExternal={onExternal} showPostLink={!!source.sharedPost?.url && source !== original} />
        : <View key={id} style={{ paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderColor: p.line }}><Meta>Source {id}</Meta></View>)}
      <View style={{ paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderBottomWidth: venue || original?.sharedPost ? 1 : 0, borderColor: p.line }}>
        <Icon name="pin" size={16} color={p.soft} style={{ marginTop: 2 }} />
        <Copy size={14} muted={!venue?.address} style={{ flex: 1, lineHeight: 21 }}>
          {venue?.address || (venue ? 'Address not provided.' : 'Needs a confirmed location.')}
        </Copy>
      </View>
      {venue && <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <TextLink label="Google Maps" accessibilityLabel={`Open ${venue.name} in Google Maps`} style={{ flex: 1, minWidth: 110, minHeight: 48 }} onPress={() => onExternal(googleMapsUrl(venue))} />
        {!!directions && <><View style={{ width: 1, backgroundColor: p.line }} />
          <TextLink label="Directions" accessibilityLabel={`Directions to ${venue.name} by public transport in Google Maps`} style={{ flex: 1, minWidth: 110, minHeight: 48 }} onPress={() => onExternal(directions)} /></>}
        {!!apple && <><View style={{ width: 1, backgroundColor: p.line }} />
          <TextLink label="Apple Maps" accessibilityLabel={`Open ${venue.name} in Apple Maps`} style={{ flex: 1, minWidth: 110, minHeight: 48 }} onPress={() => onExternal(apple)} /></>}
      </View>}
      {original?.sharedPost && <View style={{ flexDirection: 'row', borderTopWidth: venue ? 1 : 0, borderColor: p.line }}>
        <TextLink label="Original post" accessibilityLabel={`Original ${original.sharedPost.platform} post`} style={{ flex: 1, minHeight: 48 }}
          onPress={() => onExternal(original.sharedPost!.url)} />
      </View>}
    </View>
  const noteBlock = <>
      {editingNote ? <View style={{ gap: 8 }}>
        <Input accessibilityLabel="Your note" placeholder="Something the group should know" value={note} onChangeText={setNote} multiline autoFocus />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button grow label="Cancel" onPress={() => { setNote(ownNote); setEditingNote(false) }} />
          <Button grow kind="primary" label="Save note" disabled={busy || note.trim() === ownNote}
            onPress={() => { onEdit({ kind: 'set_candidate_note', candidateId: candidate.id, text: note.trim() || null }); setEditingNote(false) }} />
        </View>
      </View>
        : <Pressable accessibilityRole="button" accessibilityLabel={ownNote ? `Edit your note: ${ownNote}` : 'Add note'} disabled={busy}
          onPress={() => { setNote(ownNote); setEditingNote(true) }}
          style={({ pressed }) => ({ paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.ink,
            backgroundColor: p.card, flexDirection: 'row', alignItems: 'flex-start', gap: 10, opacity: pressed ? 0.75 : 1 })}>
          <Icon name="edit" size={16} color={p.soft} style={{ marginTop: 3 }} />
          <Copy color={p.soft} style={{ flex: 1, lineHeight: 23 }}>{ownNote || 'Add note'}</Copy>
        </Pressable>}
      {candidate.notes?.filter((entry) => entry.memberId !== actor).map((entry) => <View key={entry.memberId} style={{ flexDirection: 'row', gap: 8, marginTop: -6 }}>
        <Copy size={13.5} weight={700} color={resolvePerson(view, entry.memberId).former ? p.muted : undefined}>{memberName(entry.memberId)}</Copy>
        <Copy size={13.5} color={p.soft} style={common.grow}>{entry.text}</Copy>
      </View>)}
    </>
  const controls = scheduleControls(view, candidate, visits.length > 0, !!onFirstPlan)
  const noPlanBlock = controls.kind === 'no-plan' && <View style={{ gap: 8 }}>
      <Copy muted size={13.5}>{noPlanYet}</Copy>
      {!!onFirstPlan && <Button kind="primary" icon="spark" label={firstPlanLabel} disabled={busy} onPress={onFirstPlan} />}
    </View>
  const scheduleBlock = controls.kind === 'no-plan' ? noPlanBlock : controls.kind === 'days' && <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {days.map((value, index) => {
          const scheduled = booked.has(value)
          const picked = !scheduled && date === value
          return <Pressable key={value} accessibilityRole="button"
            accessibilityLabel={`Day ${index + 1}, ${formatDate(value)}${scheduled ? ', scheduled' : ''}`}
            accessibilityHint={scheduled ? (onOpenDay ? 'Opens this day in Trip' : undefined) : 'Choose a time to add this place'}
            accessibilityState={{ selected: scheduled || picked, disabled: busy || (!scheduled && candidate.state !== 'resolved') }}
            disabled={busy || (scheduled ? !onOpenDay : candidate.state !== 'resolved')}
            onPress={() => scheduled ? onOpenDay?.(value) : chooseDay(value)}
            style={({ pressed }) => ({ flexGrow: 1, flexBasis: 72, minWidth: 64, minHeight: 44, borderRadius: 22, borderWidth: picked ? 2 : stroke, borderColor: p.ink,
              backgroundColor: scheduled ? p.accent : picked ? p.hl : p.card, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
            <Text style={[font('body', 700), { fontSize: 14, color: scheduled ? p.onaccent : p.ink }]}>Day {index + 1}</Text>
          </Pressable>
        })}
      </View>
      {visits.map((visit) => <Meta key={`${visit.date}${visit.start}`}>
        Scheduled · Day {days.indexOf(visit.date) + 1} · <Mono size={12.5} color={p.soft}>{formatTime(visit.start)}–{formatTime(visit.end)}</Mono>
      </Meta>)}
      {!!date && candidate.state === 'resolved' && <View style={{ gap: 8 }}>
        <Copy muted size={13.5}>Day {days.indexOf(date) + 1} · {formatDate(date)}. It is added right away as a new version; the version history can bring back the one before.</Copy>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={common.grow}><Meta>Start (HH:MM)</Meta><Input accessibilityLabel="Start time" value={start} onChangeText={setStart} placeholder="14:00" /></View>
          <View style={common.grow}><Meta>End (HH:MM)</Meta><Input accessibilityLabel="End time" value={end} onChangeText={setEnd} placeholder="14:45" /></View>
        </View>
        <Button label={`Add to Day ${days.indexOf(date) + 1}`} kind="primary" disabled={busy || !isTime(start) || !isTime(end) || start >= end} onPress={() => onPlan({
          date, start: localTripTime(date, start, view.trip.timezone), end: localTripTime(date, end, view.trip.timezone),
        })} />
      </View>}
    </View>
  const removeBlock = !sheet && remove && <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${candidate.label} from the trip`} onPress={() => void remove()} disabled={busy}
      style={({ pressed }) => ({ minHeight: 48, borderRadius: 24, borderWidth: stroke, borderColor: p.warn, backgroundColor: p.card,
        alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.45 : pressed ? 0.7 : 1 })}>
      <Icon name="trash" size={20} color={p.warn} />
    </Pressable>
  // Wide page (not the map's side panel): media and sources on the left, details, votes, notes and actions on the right.
  const twoColumns = wide && !sheet

  return <View style={[{ flex: 1, backgroundColor: p.bg }, sheet && !wide ? {
    borderTopWidth: stroke, borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden',
  } : null]}>
    {sheet && <View style={{ height: 48, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      {onCollapse ? <IconButton icon={wide ? 'chevronRight' : 'chevronDown'} variant="ghost" iconSize={24} strokeWidth={2.2} accessibilityLabel="Collapse" onPress={onCollapse} /> : <View />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {remove && <IconButton icon="trash" variant="danger" size={40} iconSize={18} accessibilityLabel={`Remove ${candidate.label} from the trip`} onPress={() => void remove()} disabled={busy} />}
        {onClose && <IconButton icon="close" variant="ghost" iconSize={20} strokeWidth={2.2} accessibilityLabel="Close" onPress={onClose} />}
      </View>
    </View>}

    <ScrollView style={twoColumns ? { flex: 1, width: '100%' } : common.screen} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: twoColumns ? 28 : 16, paddingTop: twoColumns ? 20 : sheet ? 0 : 4, paddingBottom: 20, gap: 14 }}>
      {twoColumns ? <View style={{ width: '100%', maxWidth: wideSize.content + 16, alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-start', gap: 28 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>{photo}{correctionBlock}{sourcesBlock}{matchBlock}</View>
        <View style={{ flex: 1, minWidth: 0, gap: 14 }}>{titleBlock}{votesBlock}{descBlock}{suggestedBlock}{noteBlock}{scheduleBlock}{removeBlock}</View>
      </View> : <>{photo}{titleBlock}{votesBlock}{descBlock}{suggestedBlock}{matchBlock}{correctionBlock}{sourcesBlock}{noteBlock}{scheduleBlock}{removeBlock}</>}
    </ScrollView>

    {votesOpen && <VotesSheet view={view} candidate={candidate} onClose={() => setVotesOpen(false)} />}
  </View>
}

/** One imported source: "@handle" over "Instagram Reel · Mia · 11/18", the original message and its Discord link. */
function SourceRow({ source, view, onExternal, showPostLink }: { source: Source; view: TripView; onExternal(url: string): void; showPostLink: boolean }) {
  const author = personLabel(view, source.authorId)
  const post = source.sharedPost
  const platform = post?.platform ?? (source.origin === 'app' ? 'App' : 'Discord')
  return <View style={{ paddingVertical: 12, paddingHorizontal: 14, gap: 3, borderBottomWidth: 1, borderColor: p.line }}>
    <Copy size={14.5} weight={700}>{post?.author || author}</Copy>
    <Meta>{[platform, post?.author ? author : null, shortDate(source.at, view.trip.timezone)].filter(Boolean).join(' · ')}</Meta>
    {!!source.text && <Copy size={13.5} color={p.soft} numberOfLines={4} style={{ marginTop: 4 }}>{source.text}</Copy>}
    {(!!source.url || showPostLink) && <View style={{ flexDirection: 'row', gap: 16, marginBottom: -8 }}>
      {!!source.url && <TextLink label="Discord message" onPress={() => onExternal(source.url!)} />}
      {showPostLink && post && <TextLink label="Original post" accessibilityLabel={`Original ${post.platform} post`} onPress={() => onExternal(post.url)} />}
    </View>}
  </View>
}

/** Photo grid: a large tile and two small ones. The shared post's thumbnail fills the large tile when there is one. */
function PhotoGrid({ category, uri, row = 76 }: { category: CategoryKey; uri: string | null; row?: number }) {
  const [width, setWidth] = useState(0)
  const [failed, setFailed] = useState(false)
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(event.nativeEvent.layout.width)
    if (next !== width) setWidth(next)
  }
  const gap = 6
  const column = Math.max(0, (width - gap * 2) / 3)
  const bigWidth = column * 2 + gap
  const tile = { borderRadius: 12, borderWidth: 1, borderColor: p.line2, overflow: 'hidden' as const, backgroundColor: p.card2 }
  return <View onLayout={onLayout} accessible={false} style={{ height: row * 2 + gap, flexDirection: 'row', gap }}>
    {width > 0 && <>
      <View style={[tile, { width: bigWidth, height: row * 2 + gap }]}>
        {uri && !failed
          ? <Image source={{ uri }} accessibilityIgnoresInvertColors resizeMode="cover" style={{ width: '100%', height: '100%' }} onError={() => setFailed(true)} />
          : <StripeTile category={category} width={bigWidth} height={row * 2 + gap} stripe={8} />}
      </View>
      <View style={{ width: column, gap }}>
        <View style={[tile, { height: row }]}><StripeTile category={category} width={column} height={row} stripe={8} direction="down" /></View>
        <View style={[tile, { height: row }]}><StripeTile category={category} width={column} height={row} stripe={8} reverse /></View>
      </View>
    </>}
  </View>
}

/** Members by reaction, with a "not yet" column (PlaceSheet.dc.html votes overlay). */
function VotesSheet({ view, candidate, onClose }: { view: TripView; candidate: Candidate; onClose(): void }) {
  const valueOf = (memberId: string) => candidate.votes.find((vote) => vote.memberId === memberId)?.value ?? null
  // Votes of people who left stay counted: they show greyed out as "Name (left)".
  const former = (reaction: Reaction) => candidate.votes.filter((vote) => vote.value === reaction && !view.members.some((member) => member.id === vote.memberId))
    .map((vote) => ({ id: vote.memberId, name: personLabel(view, vote.memberId), color: pendingMemberColor, former: true }))
  const columns: { key: Reaction | 'none'; label: string; members: { id: string; name: string; color: string; former?: boolean }[] }[] = [
    ...reactionOrder.map((reaction) => ({
      key: reaction, label: reactionStyles[reaction].label,
      members: [...view.members.filter((member) => valueOf(member.id) === reaction)
        .map((member) => ({ id: member.id, name: member.name, color: memberColor(view.members, member.id) })), ...former(reaction)],
    })),
    { key: 'none', label: reactionPending.label, members: view.members.filter((member) => !valueOf(member.id))
      .map((member) => ({ id: member.id, name: member.name, color: pendingMemberColor })) },
  ]
  const { scrim, panel, onLayout, close } = useSheetMotion(onClose)
  const wide = useWide()
  // Wide: a centred dialog over the whole window (names beside the avatars) instead of a bottom sheet.
  if (wide) return <Modal transparent animationType="fade" visible onRequestClose={onClose}>
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Hide votes" onPress={onClose}
        style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: p.scrim }} />
      <FadeIn y={10} accessibilityViewIsModal style={{ width: '100%', maxWidth: 600, borderWidth: stroke, borderColor: p.ink, borderRadius: 18, backgroundColor: p.card,
        paddingTop: 16, paddingBottom: 20, paddingHorizontal: 18, gap: 16, boxShadow: popoverShadow }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Heading size={20}>Votes · {candidate.label}</Heading>
          <IconButton icon="close" variant="ghost" size={36} iconSize={18} strokeWidth={2.2} accessibilityLabel="Hide votes" onPress={onClose} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {columns.map((column) => <View key={column.key} accessible accessibilityLabel={`${column.label}: ${column.members.length ? column.members.map((member) => member.name).join(', ') : 'nobody'}`}
            style={{ flex: 1, minWidth: 0, gap: 10, padding: 8, borderRadius: 12, backgroundColor: p.bg }}>
            <View style={{ alignItems: 'center', gap: 4 }}>
              {column.key === 'none'
                ? <View style={{ width: 30, height: 30, borderRadius: 15, borderWidth: stroke, borderStyle: 'dashed', borderColor: reactionPending.ring, alignItems: 'center', justifyContent: 'center' }}>
                  <Svg width={15} height={15} viewBox="0 0 24 24"><Path d={reactionPending.d} stroke={reactionPending.ring} strokeWidth={reactionPending.strokeWidth} strokeLinecap="round" /></Svg>
                </View>
                : <ReactionGlyph reaction={column.key} size={30} />}
              <Mono size={14}>{column.members.length}</Mono>
              <Meta>{column.label}</Meta>
            </View>
            {column.members.map((member) => <View key={member.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: member.former ? 0.6 : 1 }}>
              <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: member.color, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={[font('body', 700), { color: p.onaccent, fontSize: 12 }]}>{member.name.trim()[0]?.toUpperCase() ?? '?'}</Text>
              </View>
              <Text numberOfLines={1} style={[font('body', 500), { flex: 1, minWidth: 0, fontSize: 13, color: p.ink }]}>{member.name}</Text>
            </View>)}
          </View>)}
        </View>
      </FadeIn>
    </View>
  </Modal>
  return <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 60 }}>
    <Animated.View style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, scrim]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Hide votes" onPress={close}
        style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: p.scrim }} />
    </Animated.View>
    <Animated.View accessibilityViewIsModal onLayout={onLayout} style={[{ position: 'absolute', left: 10, right: 10, bottom: 18, paddingVertical: 16, paddingHorizontal: 6,
      borderWidth: stroke, borderColor: p.ink, borderRadius: 18, backgroundColor: p.card, flexDirection: 'row', gap: 4 }, panel]}>
      {columns.map((column) => <View key={column.key} accessible accessibilityLabel={`${column.label}: ${column.members.length ? column.members.map((member) => member.name).join(', ') : 'nobody'}`}
        style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 8 }}>
        <View style={{ alignItems: 'center', gap: 4 }}>
          {column.key === 'none'
            ? <View style={{ width: 30, height: 30, borderRadius: 15, borderWidth: stroke, borderStyle: 'dashed', borderColor: reactionPending.ring, alignItems: 'center', justifyContent: 'center' }}>
              <Svg width={15} height={15} viewBox="0 0 24 24"><Path d={reactionPending.d} stroke={reactionPending.ring} strokeWidth={reactionPending.strokeWidth} strokeLinecap="round" /></Svg>
            </View>
            : <ReactionGlyph reaction={column.key} size={30} />}
          <Mono size={14}>{column.members.length}</Mono>
        </View>
        {column.members.map((member) => <View key={member.id} accessible accessibilityLabel={member.name} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: member.color, alignItems: 'center', justifyContent: 'center', opacity: member.former ? 0.6 : 1 }}>
          <Text style={[font('body', 700), { color: p.onaccent, fontSize: 14 }]}>{member.name.trim()[0]?.toUpperCase() ?? '?'}</Text>
        </View>)}
      </View>)}
    </Animated.View>
  </View>
}

export async function launchSafeLink(url: string, onError: (message: string) => void) {
  try {
    // https only, with one exception: the Apple Maps link built from a place's coordinates (see platform/navigate.ts), on iOS.
    if (Platform.OS === 'ios' && isAppleMapsUrl(url)) await Linking.openURL(url)
    else await openExternal(url)
  }
  catch (err) { onError(err instanceof Error ? err.message : 'Could not open this link.') }
}

