import { useMemo, useState } from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'
import { Button, Copy, Heading, Icon, IconButton, Meta, Mono, SearchPill, font, formatDate, p, stroke } from '../../ui/primitives'
import { Sheet, useSheetClose } from '../trip/Sheet'
import { allZones, commonZones, filterZones, zoneOption, zoneTitle, type ZoneOption } from '../../ui/timezones'
import {
  addMonths, cellState, describeRange, isRealDate, monthGrid, monthOf, monthTitle, rangeHint, resolveRange, tapDate, type Month, type Range,
} from './dates'

/** Today's date on this device, as YYYY-MM-DD. */
export function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const weekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/**
 * Calendar for a trip's dates, in a Sheet: a month grid with previous / next month, tap the first day and then the last. Works the same
 * on every platform (no native date picker). `onApply` gets the first and last day.
 */
export function DateRangeSheet({ first, last, onApply, onClose }: {
  first: string; last: string; onApply(first: string, last: string): void; onClose(): void
}) {
  const known = isRealDate(first) && isRealDate(last)
  return <Sheet onClose={onClose}>
    <DateRangeBody initial={known ? { start: first, end: last } : { start: null, end: null }} month={monthOf(known ? first : todayIso())} onApply={onApply} />
  </Sheet>
}

function DateRangeBody({ initial, month: startMonth, onApply }: { initial: Range; month: Month; onApply(first: string, last: string): void }) {
  const close = useSheetClose()
  const [range, setRange] = useState<Range>(initial)
  const [month, setMonth] = useState<Month>(startMonth)
  const today = todayIso()
  const picked = resolveRange(range)
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Trip dates</Heading>
      <IconButton icon="close" variant="ghost" size={36} accessibilityLabel="Close" onPress={close} />
    </View>
    <View accessibilityLiveRegion="polite"><Copy muted size={13.5}>{rangeHint(range)}</Copy></View>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <IconButton icon="chevronLeft" variant="ghost" size={40} iconSize={22} accessibilityLabel="Previous month" onPress={() => setMonth(addMonths(month, -1))} />
      <Heading size={17} style={{ flex: 1, textAlign: 'center' }}>{monthTitle(month)}</Heading>
      <IconButton icon="chevronRight" variant="ghost" size={40} iconSize={22} accessibilityLabel="Next month" onPress={() => setMonth(addMonths(month, 1))} />
    </View>
    <View style={{ flexDirection: 'row' }}>
      {weekdays.map((letter, index) => <Text key={index} style={[font('mono', 500), { flex: 1, textAlign: 'center', fontSize: 12, color: p.muted }]}>{letter}</Text>)}
    </View>
    <View style={{ gap: 2 }}>
      {monthGrid(month).map((week) => <View key={week[0].date} style={{ flexDirection: 'row' }}>
        {week.map((cell) => {
          const state = cellState(range, cell.date)
          const selected = state === 'start' || state === 'end' || state === 'only'
          const inside = state === 'inside'
          return <Pressable key={cell.date} accessibilityRole="button" accessibilityState={{ selected: selected || inside }}
            accessibilityLabel={`${formatDate(cell.date)}${state === 'start' ? ', first day' : state === 'end' ? ', last day' : state === 'only' ? ', selected' : ''}`}
            onPress={() => { setRange(tapDate(range, cell.date)); if (!cell.inMonth) setMonth(monthOf(cell.date)) }}
            style={({ pressed }) => ({
              flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1,
              backgroundColor: inside ? p.hl : 'transparent',
              borderTopLeftRadius: state === 'start' ? 22 : 0, borderBottomLeftRadius: state === 'start' ? 22 : 0,
              borderTopRightRadius: state === 'end' ? 22 : 0, borderBottomRightRadius: state === 'end' ? 22 : 0,
              ...(state === 'start' || state === 'end' ? { backgroundColor: p.hl } : null),
            })}>
            <View style={{
              width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: selected ? p.accent : 'transparent', borderWidth: cell.date === today && !selected ? stroke : 0, borderColor: p.ink,
            }}>
              <Text style={[font('mono', 500), { fontSize: 14.5, color: selected ? p.onaccent : cell.inMonth ? p.ink : p.line2 }]}>{cell.day}</Text>
            </View>
          </Pressable>
        })}
      </View>)}
    </View>
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
      <Button grow label="Cancel" onPress={close} />
      <Button grow kind="primary" label={picked ? 'Use these dates' : 'Choose dates'} disabled={!picked}
        accessibilityLabel={picked ? `Use ${describeRange(picked.first, picked.last)}` : 'Choose dates'}
        onPress={() => { if (picked) { onApply(picked.first, picked.last); close() } }} />
    </View>
  </View>
}

type ZoneRow = { kind: 'head'; key: string; title: string } | { kind: 'zone'; key: string; option: ZoneOption }

/**
 * Searchable time-zone list in a Sheet. `at` (ms) is the moment whose UTC offset is shown, so a trip in July shows the summer offset.
 * With nothing typed it lists this device's zone and the common ones first, then every zone the runtime knows.
 */
export function TimeZoneSheet({ value, at, device, onPick, onClose }: { value: string; at: number; device: string; onPick(zone: string): void; onClose(): void }) {
  return <Sheet onClose={onClose}><ZoneBody value={value} at={at} device={device} onPick={onPick} /></Sheet>
}

function ZoneBody({ value, at, device, onPick }: { value: string; at: number; device: string; onPick(zone: string): void }) {
  const close = useSheetClose()
  const [query, setQuery] = useState('')
  const options = useMemo(() => allZones().map((zone) => zoneOption(zone, at)).filter((option) => option.offset !== null), [at])
  const rows = useMemo<ZoneRow[]>(() => {
    if (query.trim()) return filterZones(options, query).slice(0, 80).map((option) => ({ kind: 'zone', key: option.zone, option }))
    const byName = new Map(options.map((option) => [option.zone, option]))
    const first = [...new Set([device, value, ...commonZones])].flatMap((zone) => byName.get(zone) ?? [])
    const shown = new Set(first.map((option) => option.zone))
    return [
      { kind: 'head', key: 'h-common', title: 'This device and common zones' } as ZoneRow,
      ...first.map((option) => ({ kind: 'zone', key: `c-${option.zone}`, option }) as ZoneRow),
      { kind: 'head', key: 'h-all', title: 'All time zones' } as ZoneRow,
      ...options.filter((option) => !shown.has(option.zone)).map((option) => ({ kind: 'zone', key: option.zone, option }) as ZoneRow),
    ]
  }, [options, query, device, value])
  const typed = query.trim()
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Heading style={{ flex: 1 }}>Time zone</Heading>
      <IconButton icon="close" variant="ghost" size={36} accessibilityLabel="Close" onPress={close} />
    </View>
    <SearchPill accessibilityLabel="Search time zones" placeholder="City or region, e.g. Tokyo or UTC+9" value={query} onChangeText={setQuery} autoCapitalize="none" autoCorrect={false} />
    {!!typed && rows.length === 0 && <Copy muted size={13.5}>No time zone matches “{typed}”. Try a city or region such as Paris or Pacific.</Copy>}
    <FlatList data={rows} keyExtractor={(row) => row.key} style={{ maxHeight: 360, flexGrow: 0 }} keyboardShouldPersistTaps="handled"
      initialNumToRender={24} maxToRenderPerBatch={40} windowSize={7}
      renderItem={({ item }) => item.kind === 'head'
        ? <Mono size={11} color={p.muted} letterSpacing={0.6} style={{ paddingTop: 10, paddingBottom: 4 }}>{item.title.toUpperCase()}</Mono>
        : <ZoneRowView option={item.option} selected={item.option.zone === value} device={item.option.zone === device} onPress={() => { onPick(item.option.zone); close() }} />} />
    {!typed && <Meta>Type to search the full list.</Meta>}
  </View>
}

function ZoneRowView({ option, selected, device, onPress }: { option: ZoneOption; selected: boolean; device: boolean; onPress(): void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${option.zone}, ${option.offsetLabel}${device ? ', this device' : ''}`} accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => ({
      minHeight: 48, paddingHorizontal: 10, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 8,
      backgroundColor: selected ? p.hl : pressed ? p.bg : 'transparent',
    })}>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={[font('body', selected ? 700 : 500), { fontSize: 14.5, color: p.ink }]}>{zoneTitle(option.zone)}</Text>
      {device && <Meta>This device</Meta>}
    </View>
    <Mono size={13} color={p.soft}>{option.offsetLabel}</Mono>
    {selected && <Icon name="check" size={16} strokeWidth={3} />}
  </Pressable>
}

/** A form value that opens a picker: label text on the left, an icon on the right. */
export function PickerField({ value, placeholder, icon, accessibilityLabel, disabled, onPress }: {
  value: string; placeholder: string; icon: 'calendar' | 'globe'; accessibilityLabel: string; disabled?: boolean; onPress(): void
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`${accessibilityLabel}: ${value || placeholder}`} accessibilityHint="Opens a picker" disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: disabled ? 0.5 : pressed ? 0.7 : 1 })}>
    <Text numberOfLines={2} style={[font('body', value ? 500 : 400), { flex: 1, minWidth: 0, fontSize: 15, color: value ? p.ink : p.placeholder }]}>{value || placeholder}</Text>
    <Icon name={icon} size={18} color={p.soft} />
  </Pressable>
}

