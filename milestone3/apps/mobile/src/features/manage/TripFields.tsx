import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Heading, Input, Meta, font, p } from '../../ui/primitives'
import { formatOffset, utcOffsetMinutes } from '../../ui/timezones'
import { describeRange, isRealDate } from './dates'
import { deviceTimezone, transportChoices, type TripForm } from './create-trip'
import { DateRangeSheet, PickerField, TimeZoneSheet } from './pickers'
import { card, Row } from './rows'

/** The time zone as the form shows it: "Europe/Paris · UTC+1" (the offset on the trip's first day). */
export function zoneText(zone: string, firstDate: string) {
  const at = isRealDate(firstDate) ? Date.parse(`${firstDate}T12:00:00Z`) : Date.now()
  const offset = zone ? utcOffsetMinutes(zone, at) : null
  return offset === null ? zone : `${zone} · ${formatOffset(offset)}`
}

/**
 * The pickers behind the date and time-zone fields. `sheets` must be rendered at the screen's root (outside any ScrollView), because
 * a Sheet covers its parent; `openDates` and `openZone` go to <TripFields>.
 */
export function useTripPickers(form: TripForm, set: (field: keyof TripForm) => (value: string) => void) {
  const [open, setOpen] = useState<'dates' | 'zone' | null>(null)
  const sheets: ReactNode = <>
    {open === 'dates' && <DateRangeSheet first={form.firstDate} last={form.lastDate} onClose={() => setOpen(null)}
      onApply={(first, last) => { set('firstDate')(first); set('lastDate')(last) }} />}
    {open === 'zone' && <TimeZoneSheet value={form.timezone} device={deviceTimezone()} onClose={() => setOpen(null)} onPick={set('timezone')}
      at={isRealDate(form.firstDate) ? Date.parse(`${form.firstDate}T12:00:00Z`) : Date.now()} />}
  </>
  return { sheets, openDates: () => setOpen('dates'), openZone: () => setOpen('zone') }
}

/**
 * The fields shared by Create trip and Edit trip: name, dates (calendar), time zone (search), then the optional details.
 * Plain Manage rows (56px, muted label on the left).
 */
export function TripFields({ form, set, disabled, openDates, openZone, dateHint }: {
  form: TripForm; set: (field: keyof TripForm) => (value: string) => void; disabled?: boolean
  openDates(): void; openZone(): void
  /** What the chosen dates will do (edit only). */ dateHint?: string | null
}) {
  const field = (label: string, accessibilityLabel: string, value: keyof TripForm, props: Partial<Parameters<typeof Input>[0]> = {}, last = false) =>
    <Row label={label} last={last}>
      <Input accessibilityLabel={accessibilityLabel} value={form[value]} onChangeText={set(value)} editable={!disabled}
        style={{ flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 8 }} {...props} />
    </Row>
  const dates = isRealDate(form.firstDate) && isRealDate(form.lastDate) ? describeRange(form.firstDate, form.lastDate) : ''
  return <>
    <View style={card}>
      {field('Name', 'Trip name', 'name', { placeholder: 'e.g. Summer in Lisbon', autoCapitalize: 'sentences', maxLength: 100 })}
      <Row label="Dates" top={!!dateHint}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PickerField accessibilityLabel="Trip dates" value={dates} placeholder="Choose dates" icon="calendar" disabled={disabled} onPress={openDates} />
          {!!dateHint && <Meta style={{ paddingBottom: 6 }}>{dateHint}</Meta>}
        </View>
      </Row>
      <Row label="Time zone" last>
        <PickerField accessibilityLabel="Time zone" value={form.timezone ? zoneText(form.timezone, form.firstDate) : ''} placeholder="Choose a time zone" icon="globe" disabled={disabled} onPress={openZone} />
      </Row>
    </View>

    <Heading size={16}>Optional</Heading>
    <View style={card}>
      {field('Cities', 'Cities, separated by commas', 'cities', { placeholder: 'e.g. Lisbon, Porto', maxLength: 400 })}
      {field('Stay', 'Where you are staying', 'stay', { placeholder: 'e.g. Hotel near the station', maxLength: 200 })}
      {field('Flights', 'Flights', 'flights', { placeholder: 'e.g. Arrive 10:30', maxLength: 200 })}
      {field('Pace', 'Pace, separated by commas', 'pace', { placeholder: 'e.g. Relaxed, Foodie', maxLength: 400 })}
      <Row label="Travel" last top>
        <View accessibilityRole="radiogroup" accessibilityLabel="How the group gets around" style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingVertical: 8 }}>
          {transportChoices.map(({ mode, label }) => {
            const on = form.transport === mode
            return <Pressable key={mode} accessibilityRole="radio" accessibilityState={{ checked: on, disabled }} accessibilityLabel={label} disabled={disabled}
              onPress={() => set('transport')(mode)}
              style={({ pressed }) => ({ minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1.5, justifyContent: 'center',
                borderColor: on ? p.ink : p.line2, backgroundColor: on ? p.hl : 'transparent', opacity: pressed ? 0.7 : 1 })}>
              <Text style={[font('body', on ? 700 : 500), { fontSize: 13.5, color: p.ink }]}>{label}</Text>
            </Pressable>
          })}
        </View>
      </Row>
    </View>
    <Meta color={p.soft}>Separate cities and pace words with commas. You can leave these empty. Travel times between stops follow how you get around.</Meta>
  </>
}
