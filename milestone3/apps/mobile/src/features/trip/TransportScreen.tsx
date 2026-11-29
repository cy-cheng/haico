import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import type { Mode, RouteOption } from '@waymark/contracts'
import { MapBackdrop } from '../../ui/MapCanvas'
import {
  Button, Copy, ErrorText, Icon, IconButton, Mono, Title, categoryOf, font, modeColors, modeIcon, openExternal, p, stroke,
} from '../../ui/primitives'
import { ScreenHeader } from '../../ui/nav'
import { useWide, wide } from '../../ui/layout'
import { LegChips } from './ItineraryList'
import { durationText, fareText, modeLabels, type Segment } from './model'
import { Sheet, SheetDone } from './Sheet'

// Transport (#9, Transit.dc.html): route strip, radio rows with collapsible steps, Google Maps + Use, mode filter sheet.

const allModes: readonly Mode[] = ['rail', 'bus', 'walk', 'taxi', 'bike', 'drive']
const dashes: Record<Mode, string | undefined> = { rail: undefined, bus: '10 7', walk: '1 9', taxi: '10 7', bike: '1 9', drive: '10 7' }
const filterLabel = (mode: Mode) => mode === 'rail' ? 'Rail' : modeLabels[mode]
const mainMode = (option: RouteOption): Mode => option.steps.find((step) => step.mode !== 'walk')?.mode ?? option.steps[0]?.mode ?? 'walk'

export function TransportScreen({ segment, busy, onLoad, onUse, onBack, onExternal }: {
  segment: Segment; busy: boolean; onLoad(modes: Mode[]): Promise<RouteOption[]>; onUse(option: RouteOption): void
  onBack(): void
  /** Opens an https link (Google Maps). Defaults to the system browser. */ onExternal?(url: string): void
}) {
  const [modes, setModes] = useState<Mode[]>(['rail', 'bus'])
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
  const maps = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromLabel)}&destination=${encodeURIComponent(toLabel)}&travelmode=transit`
  const closeFilter = () => {
    if (filter && (filter.length !== modes.length || filter.some((mode) => !modes.includes(mode)))) setModes(allModes.filter((mode) => filter.includes(mode)))
    setFilter(null)
  }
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
      onPress={() => onExternal ? onExternal(maps) : void openExternal(maps).catch(() => undefined)} />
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
          <WideRouteMap route={route} fromLabel={fromLabel} toLabel={toLabel} fromTags={segment.fromTags} toTags={segment.toTags} />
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

    <View accessible accessibilityLabel={`Route map from ${fromLabel} to ${toLabel}`} style={{ height: 180, borderTopWidth: stroke, borderBottomWidth: stroke, borderColor: p.ink, overflow: 'hidden', backgroundColor: p.mapbg }}>
      <MapBackdrop variant="strip" />
      <Svg width="100%" height="100%" viewBox="0 0 390 180" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, top: 0 }} accessible={false}>
        <Path d="M82 50 C 130 50, 140 112, 205 110 S 280 150, 306 142" fill="none" stroke={route ? modeColors[route] : p.draft} strokeWidth={4.5}
          strokeLinecap="round" strokeLinejoin="round" strokeDasharray={route ? dashes[route] : undefined} />
      </Svg>
      <StripPin left="21%" top={51} color={categoryOf(segment.fromTags).pin} label={fromLabel} side="right" />
      <StripPin left="78.5%" top={142} color={categoryOf(segment.toTags).pin} label={toLabel} side="left" />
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

function StripPin({ left, top, color, label, side }: { left: `${number}%`; top: number; color: string; label: string; side: 'left' | 'right' }) {
  return <View style={{ position: 'absolute', left, top: top - 11, marginLeft: -11, width: 22, height: 22, pointerEvents: 'none' }}>
    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: color, borderWidth: 2, borderColor: p.card, boxShadow: `0 0 0 1.5px ${p.ink}` }} />
    <View style={[{ position: 'absolute', top: side === 'right' ? -1 : 17 }, side === 'right' ? { left: 26 } : { right: 4 }]}>
      <Text numberOfLines={1} style={[font('body', 700), { backgroundColor: p.ink, color: p.bg, fontSize: 12, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' }]}>{label}</Text>
    </View>
  </View>
}

/** The route map of the wide layout: the strip map drawn into a 320px card, the line and pins scaled to the measured size so strokes stay even. */
function WideRouteMap({ route, fromLabel, toLabel, fromTags, toTags }: { route: Mode | null; fromLabel: string; toLabel: string; fromTags?: readonly string[] | null; toTags?: readonly string[] | null }) {
  const [size, setSize] = useState({ w: 380, h: 320 })
  const x = (value: number) => Math.round(value / 390 * size.w * 10) / 10
  const y = (value: number) => Math.round(value / 180 * size.h * 10) / 10
  const path = `M${x(82)} ${y(50)} C ${x(130)} ${y(50)}, ${x(140)} ${y(112)}, ${x(205)} ${y(110)} S ${x(280)} ${y(150)}, ${x(306)} ${y(142)}`
  return <View accessible accessibilityLabel={`Route map from ${fromLabel} to ${toLabel}`}
    onLayout={(event) => setSize({ w: event.nativeEvent.layout.width, h: event.nativeEvent.layout.height })}
    style={{ height: 320, borderWidth: stroke, borderColor: p.ink, borderRadius: 16, overflow: 'hidden', backgroundColor: p.mapbg }}>
    <MapBackdrop variant="strip" />
    <Svg width={size.w} height={size.h} style={{ position: 'absolute', left: 0, top: 0 }} accessible={false}>
      <Path d={path} fill="none" stroke={route ? modeColors[route] : p.draft} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={route ? dashes[route] : undefined} />
    </Svg>
    <StripPin left="21%" top={y(51)} color={categoryOf(fromTags).pin} label={fromLabel} side="right" />
    <StripPin left="78.5%" top={y(142)} color={categoryOf(toTags).pin} label={toLabel} side="left" />
  </View>
}
