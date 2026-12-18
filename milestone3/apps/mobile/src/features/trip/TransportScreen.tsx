import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import type { Leg, Mode, RouteOption, TravelMode } from '@waymark/contracts'
import { MapCanvas, type MapPin, type MapSegment } from '../../ui/MapCanvas'
import {
  Button, Copy, ErrorText, Icon, IconButton, Mono, Title, categoryOf, font, modeColors, modeIcon, openExternal, p, stroke,
} from '../../ui/primitives'
import { ScreenHeader } from '../../ui/nav'
import { useWide, wide } from '../../ui/layout'
import { LegChips } from './ItineraryList'
import { durationText, fareText, modeLabels, type Segment } from './model'
import { allWayModes, groupByWay, legWay, mapsMode, wayIcon, wayLabel, wayOf, ways, type Way } from './travel-modes'

// Transport (#9, Transit.dc.html). A leg is travelled one way, the one Waymark picked or a member chose; the screen shows that way first and,
// below it, every other way to go (walk, public transport, scooter, car, bike), each with its fastest route. Picking one is one tap, and
// "use for the whole trip" turns it into the trip's travel mode. There is no filter to set first.

const dashes: Record<Mode, string | undefined> = { rail: undefined, bus: '10 7', walk: '1 9', taxi: '10 7', bike: '1 9', drive: '10 7', scooter: '6 6' }
const mainMode = (option: RouteOption): Mode => option.steps.find((step) => step.mode !== 'walk')?.mode ?? option.steps[0]?.mode ?? 'walk'
const fareOf = (option: RouteOption) => fareText(option.fare) ?? (option.steps.every((step) => step.mode === 'walk') ? 'Free' : null)

export function TransportScreen({ segment, busy, current, travel, onLoad, onUse, onTravel, onBack, onExternal }: {
  segment: Segment; busy: boolean
  /** The leg as the plan has it now: its route (Waymark's pick or a member's) and minutes. */ current?: Leg | null
  onLoad(modes: Mode[]): Promise<RouteOption[]>; onUse(option: RouteOption): void
  /** The trip's travel mode, `TripInfo.details.transport`. */ travel?: TravelMode
  /** Switches how the whole trip travels (the `set_travel` command): every leg, not only this one. */
  onTravel?(travel: TravelMode): void
  onBack(): void
  /** Opens an https link (Google Maps). Defaults to the system browser. */ onExternal?(url: string): void
}) {
  const [options, setOptions] = useState<RouteOption[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [repeat, setRepeat] = useState(0)
  const [pick, setPick] = useState<string | null>(null)
  const [open, setOpen] = useState<Way | null>(null)
  const [nowOpen, setNowOpen] = useState(false)
  const isWide = useWide()
  useEffect(() => {
    let live = true
    setOptions(null)
    setError('')
    setLoading(true)
    onLoad(allWayModes).then((results) => { if (live) setOptions(results) })
      .catch((err) => { if (live) setError(err instanceof Error ? err.message : 'Could not load transport.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [repeat, onLoad])
  const groups = options ? groupByWay(options) : []
  const missing = options ? ways.filter(({ way }) => !groups.some((group) => group.way === way)) : []
  const chosen = options?.find((option) => option.id === pick) ?? null
  // The way the leg is travelled now, only once it has a route: a leg with none has no way yet, whatever mode it is drawn with.
  const nowWay = current?.route ? legWay(current) : null
  const tripWay = travel ?? 'transit'
  const chosenWay = chosen ? wayOf(chosen) : null
  const fromLabel = segment.fromLabel ?? segment.title.split(' → ')[0] ?? segment.title
  const toLabel = segment.toLabel ?? segment.title.split(' → ')[1] ?? ''
  const shown = chosen ?? current?.route ?? null
  const route = shown ? mainMode(shown) : null
  const maps = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromLabel)}&destination=${encodeURIComponent(toLabel)}&travelmode=${mapsMode(chosenWay ?? nowWay)}`
  const openLink = (url: string) => onExternal ? onExternal(url) : void openExternal(url).catch(() => undefined)
  const choose = (option: RouteOption) => { setPick(option.id); setOpen(wayOf(option)) }

  const now = <View style={{ gap: 8 }}>
    <Mono size={11} color={p.muted} letterSpacing={0.6}>NOW</Mono>
    <View style={{ borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card, overflow: 'hidden' }}>
      {current?.route ? <>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: nowOpen }}
          accessibilityLabel={`Now: ${wayLabel(nowWay ?? 'transit')}, ${durationText(current.route.minutes)}. ${nowOpen ? 'Hide' : 'Show'} the steps`}
          onPress={() => setNowOpen((value) => !value)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, minHeight: 64 }}>
          <WayBadge way={nowWay ?? 'transit'} />
          <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <Text style={[font('body', 700), { fontSize: 15, color: p.ink }]}>{wayLabel(nowWay ?? 'transit')}</Text>
              <Mono size={17}>{durationText(current.route.minutes)}</Mono>
              {!!fareOf(current.route) && <Text style={[font('body', 400), { fontSize: 13, color: p.soft }]}>{fareOf(current.route)}</Text>}
            </View>
            <LegChips legs={current.route.steps} />
            <Text style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>
              {current.auto ? 'Picked by Waymark: the fastest way for how the trip travels' : 'Chosen by someone in the group'}
            </Text>
            {current.minutes === null && current.route.minutes !== null && <Text style={[font('body', 700), { fontSize: 12.5, color: p.warnInk }]}>
              Takes longer than the time the plan leaves for it</Text>}
          </View>
          <Icon name={nowOpen ? 'chevronUp' : 'chevronDown'} size={20} color={p.soft} strokeWidth={2.2} />
        </Pressable>
        {nowOpen && <Steps option={current.route} />}
      </> : <View style={{ padding: 14, gap: 4 }}>
        <Text style={[font('body', 700), { fontSize: 15, color: p.ink }]}>No way picked yet</Text>
        <Copy muted size={13}>{current?.minutes != null ? `About ${durationText(current.minutes)}. ` : ''}Pick one of the ways below.</Copy>
      </View>}
    </View>
  </View>

  const list = <View style={{ gap: 10 }}>
    <Mono size={11} color={p.muted} letterSpacing={0.6}>{current?.route ? 'OTHER WAYS TO GO' : 'WAYS TO GO'}</Mono>
    {loading && <Copy muted>Looking up every way to go…</Copy>}
    {!!error && <View style={{ gap: 6 }}><ErrorText message={error} /><Button label="Retry transport" onPress={() => setRepeat((value) => value + 1)} style={{ alignSelf: 'flex-start' }} /></View>}
    {!loading && !error && options?.length === 0 && <View style={{
      minHeight: 100, borderWidth: stroke, borderStyle: 'dashed', borderColor: p.line2, borderRadius: 14,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    }}>
      <Icon name="blocked" size={20} color={p.muted} />
      <Text style={[font('body', 400), { fontSize: 14, color: p.muted }]}>No routes found</Text>
    </View>}
    {groups.map(({ way, options: found }) => {
      const best = found[0]
      const picked = found.some((option) => option.id === pick)
      const expanded = open === way
      const notes = [way === nowWay ? 'The way now' : null, way === tripWay ? 'How the trip travels' : null, found.length > 1 ? `${found.length} routes` : null]
        .filter((note): note is string => !!note)
      return <View key={way} style={{
        borderWidth: picked ? 2 : 1, borderColor: picked ? p.ink : p.line2, borderRadius: 14, backgroundColor: picked ? p.hl : p.card, overflow: 'hidden',
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 64 }}>
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: picked }}
            accessibilityLabel={`${wayLabel(way)}, ${durationText(best.minutes)}${way === nowWay ? ', the way now' : ''}`}
            onPress={() => choose(picked && chosen ? chosen : best)} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 12, paddingVertical: 10 }}>
            <WayBadge way={way} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <Text style={[font('body', 700), { fontSize: 15, color: p.ink }]}>{wayLabel(way)}</Text>
                <Mono size={16}>{durationText(best.minutes)}</Mono>
                {!!fareOf(best) && <Text style={[font('body', 400), { fontSize: 13, color: p.soft }]}>{fareOf(best)}</Text>}
              </View>
              {!!notes.length && <Text style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>{notes.join(' · ')}</Text>}
            </View>
          </Pressable>
          <IconButton icon={expanded ? 'chevronUp' : 'chevronDown'} variant="ghost" size={44} iconSize={22} strokeWidth={2.2}
            accessibilityLabel={expanded ? `Hide ${wayLabel(way)} routes` : `Show ${wayLabel(way)} routes`} accessibilityState={{ expanded }}
            onPress={() => setOpen(expanded ? null : way)} />
        </View>
        {/* One route: its steps. Several (trains and buses): a choice among them, the picked one with its steps. */}
        {expanded && found.length === 1 && <Steps option={best} />}
        {expanded && found.length > 1 && <View style={{ borderTopWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
          {found.map((option, index) => {
            const selected = option.id === pick
            const transfers = option.transfers === null ? '' : option.transfers > 0 ? `Transfers ${option.transfers}` : ''
            return <View key={option.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: p.line }}>
              <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }}
                accessibilityLabel={`${durationText(option.minutes)}${fareOf(option) ? `, ${fareOf(option)}` : ''}${transfers ? `, ${transfers}` : ''}`}
                onPress={() => setPick(option.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: p.ink, backgroundColor: selected ? p.accent : p.card, alignItems: 'center', justifyContent: 'center' }}>
                  {selected && <Icon name="check" size={12} color={p.onaccent} strokeWidth={3.4} />}
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                    <Mono size={15}>{durationText(option.minutes)}</Mono>
                    {!!transfers && <Mono size={12} weight={400} color={p.muted}>{transfers}</Mono>}
                  </View>
                  <LegChips legs={option.steps} />
                  {option.estimated && <EstimateNote option={option} onExternal={openLink} />}
                </View>
              </Pressable>
              {selected && <Steps option={option} />}
            </View>
          })}
        </View>}
      </View>
    })}
    {!loading && !error && !!options?.length && missing.length > 0 && <Copy muted size={13}>
      {`No route by ${missing.map(({ label }) => label.toLowerCase()).join(', ')} here.`}</Copy>}
    {!!chosen && !!chosenWay && chosenWay !== tripWay && !!onTravel && <View style={{ gap: 4, paddingTop: 4 }}>
      <Button label={`${wayLabel(chosenWay)} for the whole trip`} icon={wayIcon(chosenWay) === 'rail' ? 'train' : modeIcon(wayIcon(chosenWay))}
        accessibilityLabel={`Use ${wayLabel(chosenWay).toLowerCase()} for every leg of the trip`} disabled={busy}
        onPress={() => onTravel(chosenWay)} style={{ alignSelf: 'flex-start' }} />
      <Copy muted size={12.5}>Every leg of the trip is worked out again this way. A way someone chose that still fits stays.</Copy>
    </View>}
  </View>

  const results = <>{now}{list}</>
  const actions = <>
    <Button grow height={46} label="Google Maps" icon="external" accessibilityLabel="Open in Google Maps"
      onPress={() => openLink(maps)} />
    <Button grow height={46} kind="primary" label="Use for this leg" accessibilityLabel="Use this route for this leg" disabled={busy || !chosen} onPress={() => { if (chosen) onUse(chosen) }} />
  </>

  // Wide: the ways on the left, the route map and the Google Maps / Use buttons on the right.
  if (isWide) return <View style={{ flex: 1, width: '100%' }}>
    <View style={{ width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 8 }}>
      <ScreenHeader title={`${fromLabel} → ${toLabel}`} onBack={onBack} backLabel="Back to itinerary" />
    </View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ width: '100%', maxWidth: wide.content + 32, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 24 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 18 }}>{results}</View>
        <View style={{ width: 380, gap: 12 }}>
          <View style={{ height: 320, borderWidth: stroke, borderColor: p.ink, borderRadius: 16, overflow: 'hidden', backgroundColor: p.mapbg }}>
            <RouteMap segment={segment} route={route} fromLabel={fromLabel} toLabel={toLabel} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>{actions}</View>
        </View>
      </View>
    </ScrollView>
  </View>

  return <View style={{ flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' }}>
    <View style={{ height: 56, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center' }}>
      <IconButton icon="chevronLeft" variant="ghost" size={44} iconSize={24} strokeWidth={2.2} accessibilityLabel="Back to itinerary" onPress={onBack} />
    </View>

    <View style={{ height: 160, borderTopWidth: stroke, borderBottomWidth: stroke, borderColor: p.ink, overflow: 'hidden', backgroundColor: p.mapbg }}>
      <RouteMap segment={segment} route={route} fromLabel={fromLabel} toLabel={toLabel} insets={{ top: -8, bottom: -16 }} />
    </View>

    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 12, gap: 18 }}>
      <Title size={21}>{`${fromLabel} → ${toLabel}`}</Title>
      {results}
    </ScrollView>

    <View style={{ paddingTop: 10, paddingHorizontal: 16, paddingBottom: 16, flexDirection: 'row', gap: 8, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.bg }}>
      {actions}
    </View>
  </View>
}

/** A way's icon on its colour. */
function WayBadge({ way }: { way: Way }) {
  const icon = wayIcon(way)
  return <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: modeColors[icon], alignItems: 'center', justifyContent: 'center' }}>
    <Icon name={modeIcon(icon)} size={19} color={p.onaccent} strokeWidth={2.1} />
  </View>
}

/** A route's steps, one per line, joined by a rail. */
function Steps({ option }: { option: RouteOption }) {
  return <View style={{ paddingTop: 12, paddingRight: 14, paddingBottom: 4, paddingLeft: 16, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.card }}>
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
