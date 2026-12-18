import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { Mode, RouteOption, TravelMode } from '@waymark/contracts'
import { MapCanvas, type MapPin, type MapSegment } from '../../ui/MapCanvas'
import {
  Button, Copy, ErrorText, Icon, IconButton, Mono, Title, categoryOf, font, modeColors, modeIcon, openExternal, p, stroke,
} from '../../ui/primitives'
import { ScreenHeader } from '../../ui/nav'
import { useWide, wide } from '../../ui/layout'
import { LegChips } from './ItineraryList'
import { durationText, fareText, modeLabels, type Segment } from './model'
import { startModes, travelOfModes } from './travel-modes'
import { Sheet, SheetDone } from './Sheet'

// Transport (#9, Transit.dc.html): route strip, radio rows with collapsible steps, Google Maps + Use, mode filter sheet.

const allModes: readonly Mode[] = ['rail', 'bus', 'walk', 'taxi', 'bike', 'drive']
const dashes: Record<Mode, string | undefined> = { rail: undefined, bus: '10 7', walk: '1 9', taxi: '10 7', bike: '1 9', drive: '10 7' }
const filterLabel = (mode: Mode) => mode === 'rail' ? 'Rail' : modeLabels[mode]
const mainMode = (option: RouteOption): Mode => option.steps.find((step) => step.mode !== 'walk')?.mode ?? option.steps[0]?.mode ?? 'walk'

const mapsMode = (modes: readonly Mode[]) => modes.length === 1 && modes[0] === 'drive' ? 'driving' : modes.length === 1 && modes[0] === 'walk' ? 'walking'
  : modes.length === 1 && modes[0] === 'bike' ? 'bicycling' : 'transit'

export function TransportScreen({ segment, busy, onLoad, onUse, onBack, onExternal, travel, shared, onShared, onTravel }: {
  segment: Segment; busy: boolean; onLoad(modes: Mode[]): Promise<RouteOption[]>; onUse(option: RouteOption): void
  /** The trip's travel mode, `TripInfo.details.transport`. */ travel?: TravelMode
  /** The filter last chosen on any leg in this session; every leg opens with it, so a choice is not made again leg by leg. */
  shared?: readonly Mode[] | null
  onShared?(modes: Mode[]): void
  /** Switches how the whole trip travels (the `set_travel` command): every leg, not only this one. */
  onTravel?(travel: TravelMode): void
  onBack(): void
  /** Opens an https link (Google Maps). Defaults to the system browser. */ onExternal?(url: string): void
}) {
  const [modes, setModes] = useState<Mode[]>(() => shared?.length ? [...shared] : startModes(travel))
  // On by default: a group that drives wants every leg by car, not this one only.
  const [everyLeg, setEveryLeg] = useState(true)
  const [filter, setFilter] = useState<Mode[] | null>(null)
  const [options, setOptions] = useState<RouteOption[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [repeat, setRepeat] = useState(0)
  const [pick, setPick] = useState<string | null>(null)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const isWide = useWide()
  useEffect(() => {
    let live = true
    setOptions(null)
    setError('')
    if (!modes.length) { setOptions([]); setLoading(false); return }
    setLoading(true)
    onLoad(modes).then((results) => {
      if (!live) return
      setOptions(results)
      // The first option is the recommended one: pre-select it and show its steps.
      setPick((current) => results.some((option) => option.id === current) ? current : results[0]?.id ?? null)
      if (results[0]) setOpen((current) => Object.keys(current).length ? current : { [results[0].id]: true })
    }).catch((err) => { if (live) setError(err instanceof Error ? err.message : 'Could not load transport.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [modes, repeat, onLoad])
  const chosen = options?.find((option) => option.id === pick) ?? null
  const fromLabel = segment.fromLabel ?? segment.title.split(' → ')[0] ?? segment.title
  const toLabel = segment.toLabel ?? segment.title.split(' → ')[1] ?? ''
  const route = chosen ? mainMode(chosen) : null
  const maps = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromLabel)}&destination=${encodeURIComponent(toLabel)}&travelmode=${mapsMode(modes)}`
  const closeFilter = () => {
    if (filter && (filter.length !== modes.length || filter.some((mode) => !modes.includes(mode)))) {
      const next = allModes.filter((mode) => filter.includes(mode))
      setModes(next)
      onShared?.(next)
      const whole = travelOfModes(next)
      if (everyLeg && whole && whole !== (travel ?? 'transit')) onTravel?.(whole)
    }
    setFilter(null)
  }
  const openLink = (url: string) => onExternal ? onExternal(url) : void openExternal(url).catch(() => undefined)
  const results = <>
    {loading && <Copy muted>Looking up transport options…</Copy>}
    {!!error && <View style={{ gap: 6 }}><ErrorText message={error} /><Button label="Retry transport" onPress={() => setRepeat((value) => value + 1)} style={{ alignSelf: 'flex-start' }} /></View>}
    {!loading && !error && options?.length === 0 && <View style={{
      minHeight: 120, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.line2, borderRadius: 14,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    }}>
      <Icon name="blocked" size={20} color={p.muted} />
      <Text style={[font('body', 400), { fontSize: 14, color: p.muted }]}>No matching routes</Text>
    </View>}
    {options?.map((option, index) => {
      const selected = option.id === pick
      const expanded = !!open[option.id]
      const fare = fareText(option.fare) ?? (option.steps.every((step) => step.mode === 'walk') ? 'Free' : 'Fare not available')
      const transfers = option.transfers === null ? 'Transfers ?' : option.transfers > 0 ? `Transfers ${option.transfers}` : ''
      return <View key={option.id} style={{
        borderWidth: selected ? 2 : 1, borderColor: selected ? p.ink : p.line2, borderRadius: 14, backgroundColor: selected ? p.hl : p.card, overflow: 'hidden',
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 76 }}>
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }}
            accessibilityLabel={`${durationText(option.minutes)}, ${fare}${transfers ? `, ${transfers}` : ''}${index === 0 ? ', recommended' : ''}`}
            onPress={() => setPick(option.id)} style={{ width: 52, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: p.ink, backgroundColor: selected ? p.accent : p.card, alignItems: 'center', justifyContent: 'center' }}>
              {selected && <Icon name="check" size={14} color={p.onaccent} strokeWidth={3.4} />}
            </View>
          </Pressable>
          <Pressable accessible={false} onPress={() => setPick(option.id)} style={{ flex: 1, minWidth: 0, gap: 7, paddingVertical: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <Mono size={19}>{durationText(option.minutes)}</Mono>
              <Text style={[font('body', 400), { fontSize: 13, color: p.soft }]}>{fare}</Text>
              {!!transfers && <Mono size={12} weight={400} color={p.muted}>{transfers}</Mono>}
              {index === 0 && <Icon name="spark" size={15} color={modeColors.rail} strokeWidth={2.2} style={{ alignSelf: 'center' }} />}
            </View>
            <LegChips legs={option.steps} />
            {option.estimated && <EstimateNote option={option} onExternal={openLink} />}
          </Pressable>
          <IconButton icon={expanded ? 'chevronUp' : 'chevronDown'} variant="ghost" size={44} iconSize={22} strokeWidth={2.2}
            accessibilityLabel={expanded ? 'Hide route details' : 'Show route details'} accessibilityState={{ expanded }}
            onPress={() => setOpen((current) => ({ ...current, [option.id]: !expanded }))} />
        </View>
        {expanded && <View style={{ paddingTop: 12, paddingRight: 14, paddingBottom: 4, paddingLeft: 16, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
          {option.steps.map((step, position) => <View key={position} style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ width: 24, alignItems: 'center' }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: modeColors[step.mode], alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={modeIcon(step.mode)} size={13} color={p.onaccent} strokeWidth={2.2} />
              </View>
              <View style={{ flex: 1, width: 2, backgroundColor: position === option.steps.length - 1 ? 'transparent' : p.rail }} />
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingTop: 2, paddingBottom: 14, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text style={[font('body', 700), { flex: 1, fontSize: 14.5, color: p.ink }]}>{step.label}</Text>
              <Mono size={12} weight={400} color={p.soft}>{step.minutes == null ? modeLabels[step.mode] : durationText(step.minutes)}</Mono>
            </View>
          </View>)}
        </View>}
      </View>
    })}
  </>
  const actions = <>
    <Button grow height={46} label="Google Maps" icon="external" accessibilityLabel="Open in Google Maps"
      onPress={() => openLink(maps)} />
    <Button grow height={46} kind="primary" label="Use" accessibilityLabel="Use this route" disabled={busy || !chosen} onPress={() => { if (chosen) onUse(chosen) }} />
  </>
  const filterSheet = filter && <Sheet onClose={closeFilter} closeLabel="Close filter">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {allModes.map((mode) => {
          const on = filter.includes(mode)
          return <Pressable key={mode} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={filterLabel(mode)}
            onPress={() => setFilter((current) => current && (current.includes(mode) ? current.filter((entry) => entry !== mode) : [...current, mode]))}
            style={({ pressed }) => ({
              flexBasis: '30%', flexGrow: 1, height: 84, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? p.ink : p.line2,
              backgroundColor: on ? p.hl : p.bg, alignItems: 'center', justifyContent: 'center', gap: 8, opacity: pressed ? 0.75 : 1,
            })}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: modeColors[mode], alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={modeIcon(mode)} size={19} color={p.onaccent} strokeWidth={2.1} />
            </View>
            <Text style={[font('body', 700), { fontSize: 14, color: p.ink }]}>{filterLabel(mode)}</Text>
            {on && <View style={{ position: 'absolute', right: 8, top: 8, width: 18, height: 18, borderRadius: 9, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={11} color={p.onaccent} strokeWidth={3.6} />
            </View>}
          </Pressable>
        })}
      </View>
      {!!onTravel && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: everyLeg }} accessibilityLabel="Use for every leg of the trip"
        onPress={() => setEveryLeg((value) => !value)}
        style={({ pressed }) => ({ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, opacity: pressed ? 0.7 : 1 })}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: p.ink, backgroundColor: everyLeg ? p.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
          {everyLeg && <Icon name="check" size={13} color={p.onaccent} strokeWidth={3.4} />}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[font('body', 700), { fontSize: 14, color: p.ink }]}>Use for every leg of the trip</Text>
          <Text style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>Car, walking, bike or public transport becomes the trip's way of getting around, and every travel time is worked out again.</Text>
        </View>
      </Pressable>}
      <SheetDone style={{ marginTop: 14 }} />
    </Sheet>
  const filterButton = <IconButton icon="filter" variant="outline" size={44} iconSize={20} badge={modes.length} accessibilityLabel={`Filter transport, ${modes.length} modes`} onPress={() => setFilter(modes)} />

  // Wide: the route options on the left, the route map and the Google Maps / Use buttons on the right.
  if (isWide) return <View style={{ flex: 1, width: '100%' }}>
    <View style={{ width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 8 }}>
      <ScreenHeader title={`${fromLabel} → ${toLabel}`} onBack={onBack} backLabel="Back to itinerary" right={filterButton} />
    </View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 24 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 12 }}>{results}</View>
        <View style={{ width: 380, gap: 12 }}>
          <View style={{ height: 320, borderWidth: stroke, borderColor: p.ink, borderRadius: 16, overflow: 'hidden', backgroundColor: p.mapbg }}>
            <RouteMap segment={segment} route={route} fromLabel={fromLabel} toLabel={toLabel} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>{actions}</View>
        </View>
      </View>
    </ScrollView>
    {filterSheet}
  </View>

  return <View style={{ flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' }}>
    <View style={{ height: 56, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <IconButton icon="chevronLeft" variant="ghost" size={44} iconSize={24} strokeWidth={2.2} accessibilityLabel="Back to itinerary" onPress={onBack} />
      {filterButton}
    </View>

    <View style={{ height: 180, borderTopWidth: stroke, borderBottomWidth: stroke, borderColor: p.ink, overflow: 'hidden', backgroundColor: p.mapbg }}>
      <RouteMap segment={segment} route={route} fromLabel={fromLabel} toLabel={toLabel} insets={{ top: -8, bottom: -16 }} />
    </View>

    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12, gap: 12 }}>
      <Title size={21}>{`${fromLabel} → ${toLabel}`}</Title>
      {results}
    </ScrollView>

    <View style={{ paddingTop: 10, paddingHorizontal: 16, paddingBottom: 16, flexDirection: 'row', gap: 8, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.bg }}>
      {actions}
    </View>

    {filterSheet}
  </View>
}

/**
 * A short muted line on an estimated option: Google's typical-week answer, or a rough figure read from the web. The pages of a web
 * estimate follow as links (https only, which is all the app opens), because the member may want to check the times.
 */
function EstimateNote({ option, onExternal }: { option: RouteOption; onExternal(url: string): void }) {
  const web = option.basis === 'web'
  const muted = [font('body', 400), { fontSize: 12, color: p.muted }]
  return <Text style={muted}>
    {/* A web answer the model gave without citing a page says so, rather than claiming sources it does not show. */}
    {web ? (option.sources?.length ? 'Rough estimate from web sources' : 'Rough estimate, no source found') : 'Typical-week estimate'}
    {web && !!option.sources?.length && ' · '}
    {web && option.sources?.map((source, index) => {
      const title = source.title.length > 36 ? source.title.slice(0, 35) + '…' : source.title
      const link = source.url.startsWith('https://')
      return <Text key={source.url}>
        {index > 0 && ', '}
        {link ? <Text accessibilityRole="link" accessibilityLabel={`Open source: ${source.title}`} onPress={() => onExternal(source.url)}
          style={{ textDecorationLine: 'underline' }}>{title}</Text> : title}
      </Text>
    })}
  </Text>
}

/** The two ends of the leg as named pins on the real map, joined by a line in the chosen route's colour and dash pattern. */
function RouteMap({ segment, route, fromLabel, toLabel, insets }: {
  segment: Segment; route: Mode | null; fromLabel: string; toLabel: string; insets?: { top?: number; bottom?: number }
}) {
  const ends: MapPin[] = [
    ...(segment.fromAt ? [{ id: 'from', label: fromLabel, ...segment.fromAt, category: categoryOf(segment.fromTags).key, named: true }] : []),
    ...(segment.toAt ? [{ id: 'to', label: toLabel, ...segment.toAt, category: categoryOf(segment.toTags).key, named: true }] : []),
  ]
  const line: MapSegment[] = ends.length === 2 ? [{ id: 'leg', from: 'from', to: 'to', color: route ? modeColors[route] : p.draft, dash: route ? dashes[route] ?? null : null, width: 4.5 }] : []
  return <MapCanvas pins={ends} segments={line} showArrows={false} insets={insets} accessibilityLabel={`Route map from ${fromLabel} to ${toLabel}`}>
    {ends.length < 2 && <View style={{ position: 'absolute', left: 16, right: 16, bottom: 12, alignItems: 'center', pointerEvents: 'none' }}>
      <Copy muted>The map needs a location for both stops.</Copy>
    </View>}
  </MapCanvas>
}
