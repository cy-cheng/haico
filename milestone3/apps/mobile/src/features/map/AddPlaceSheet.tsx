import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { MemoryEdit, Place, TripView } from '@waymark/contracts'
import { Button, Chip, Copy, ErrorText, Heading, Icon, IconButton, Meta, SearchPill, font, p, stroke } from '../../ui/primitives'
import { Sheet, useSheetClose } from '../trip/Sheet'
import { addPlaceEdit, resultState } from './excluded'

type Props = {
  view: TripView
  /** The server can search places (capabilities.placeSearch). Without it the sheet explains what is missing. */
  canSearch: boolean
  onSearch?(query: string): Promise<Place[]>
  /** Saves the chosen result (`edit_memory` `add_place`). May return a promise that resolves false when it failed. */
  onAdd(edit: MemoryEdit): void | Promise<boolean | void>
  /** Search for this text as soon as the sheet opens ("Search for 'x'" from an empty list). */
  initialQuery?: string
  busy?: boolean
  onClose(): void
}

/** Add a place by hand: search Google through the server and save the chosen result to the trip. */
export function AddPlaceSheet(props: Props) {
  return <Sheet onClose={props.onClose}><AddPlaceBody {...props} /></Sheet>
}

type Search = { state: 'idle' } | { state: 'loading' } | { state: 'error'; message: string } | { state: 'done'; query: string; results: Place[] }

function AddPlaceBody({ view, canSearch, onSearch, onAdd, initialQuery = '', busy = false }: Props) {
  const close = useSheetClose()
  const [query, setQuery] = useState(initialQuery)
  const [search, setSearch] = useState<Search>({ state: 'idle' })
  const [choice, setChoice] = useState('')
  const [adding, setAdding] = useState(false)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const available = canSearch && !!onSearch

  async function run(text = query) {
    const q = text.trim()
    if (!q || !onSearch) return
    setSearch({ state: 'loading' })
    setChoice('')
    setFailed(false)
    try {
      const results = await onSearch(q)
      if (alive.current) setSearch({ state: 'done', query: q, results })
    } catch (err) {
      if (alive.current) setSearch({ state: 'error', message: err instanceof Error ? err.message : 'Place search failed.' })
    }
  }
  useEffect(() => { if (available && initialQuery.trim()) void run(initialQuery) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const results = search.state === 'done' ? search.results : []
  const chosen = results.find((place) => place.id === choice)
  const chosenState = chosen ? resultState(view, chosen) : null

  async function add() {
    if (!chosen) return
    setAdding(true)
    setFailed(false)
    try {
      const done = await onAdd(addPlaceEdit(chosen))
      if (!alive.current) return
      if (done === false) setFailed(true)
      else close()
    } finally {
      if (alive.current) setAdding(false)
    }
  }

  return <View style={{ gap: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Add a place</Heading>
      <IconButton icon="close" variant="ghost" size={36} accessibilityLabel="Close" onPress={close} />
    </View>
    {!available ? <View style={{ gap: 10 }}>
      <View accessibilityRole="alert" style={{ gap: 6, padding: 12, borderRadius: 12, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card2 }}>
        <Copy weight={700}>Adding places needs the server’s Google Places key</Copy>
        <Copy muted size={13.5}>This server has no Google Places key, so Waymark cannot look places up. Whoever runs it can add one (GOOGLE_PLACES_API_KEY).</Copy>
      </View>
      <Copy size={13.5}>Until then, share a link to the place in the Discord channel. Waymark picks up shared links and places them here.</Copy>
      <Button kind="primary" height={48} label="Got it" onPress={close} />
    </View> : <>
      <SearchPill accessibilityLabel="Search for a place" placeholder="Name or address, e.g. a café or a landmark" value={query} onChangeText={(text) => { setQuery(text); setFailed(false) }}
        onSubmitEditing={() => void run()} autoFocus={!initialQuery} autoCapitalize="none" />
      <Button label={search.state === 'loading' ? 'Searching…' : 'Search places'} disabled={search.state === 'loading' || !query.trim()} onPress={() => void run()} />
      {search.state === 'error' && <View style={{ gap: 4 }}>
        <ErrorText message={search.message} />
        <Button kind="quiet" label="Try again" onPress={() => void run()} style={{ alignSelf: 'flex-start' }} />
      </View>}
      {search.state === 'done' && results.length === 0 && <Copy muted size={13.5}>No matches for “{search.query}”. Try the name with the city, or an address.</Copy>}
      {results.length > 0 && <ScrollView style={{ maxHeight: 280, flexGrow: 0 }} contentContainerStyle={{ gap: 6 }} keyboardShouldPersistTaps="handled">
        {results.map((place) => {
          const state = resultState(view, place)
          const on = place.id === choice
          return <Pressable key={place.id} accessibilityRole="radio" accessibilityState={{ selected: on }}
            accessibilityLabel={`${place.name}${place.address ? `, ${place.address}` : ''}${state.kind === 'saved' ? ', already saved' : state.kind === 'excluded' ? ', excluded' : ''}`}
            onPress={() => { setChoice(place.id); setFailed(false) }}
            style={({ pressed }) => ({
              minHeight: 52, paddingHorizontal: on ? 11.5 : 12, paddingVertical: 6, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
              borderWidth: on ? 2 : 1, borderColor: on ? p.ink : p.line2, backgroundColor: on ? p.hl : p.card, opacity: pressed ? 0.75 : 1,
            })}>
            <Icon name="pin" size={18} color={on ? p.accent : p.soft} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[font('body', 700), { fontSize: 14.5, color: p.ink }]}>{place.name}</Text>
              {!!(place.address || place.city) && <Meta numberOfLines={1}>{[place.city, place.address].filter(Boolean).join(' · ')}</Meta>}
            </View>
            {state.kind === 'saved' && <Chip label="Saved" bg={p.tealBg} fg={p.tealInk} />}
            {state.kind === 'excluded' && <Chip label="Excluded" bg={p.warnBg} fg={p.warnInk} />}
            {on && <Icon name="check" size={18} color={p.accent} strokeWidth={2.6} />}
          </Pressable>
        })}
      </ScrollView>}
      {chosenState?.kind === 'saved' && <Meta>This place is already saved to the trip.</Meta>}
      {chosenState?.kind === 'excluded' && <Meta>This place was excluded. Adding it brings it back.</Meta>}
      {failed && <ErrorText message="That did not go through. The reason is shown at the top of the screen. Try again." />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button grow height={48} label="Cancel" onPress={close} />
        <Button grow height={48} kind="primary" label={adding ? 'Adding…' : chosenState?.kind === 'excluded' ? 'Restore to trip' : 'Add to trip'}
          disabled={busy || adding || !chosen || chosenState?.kind === 'saved'} onPress={() => void add()} />
      </View>
    </>}
  </View>
}
