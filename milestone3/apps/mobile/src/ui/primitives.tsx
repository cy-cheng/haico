import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type AccessibilityState, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { font, type BodyWeight, type MonoWeight, type TitleWeight } from './fonts'
import { Icon, type IconName } from './icons'
import { categories, categoryOf, p, type Category, type CategoryKey } from './tokens'

export {
  p, shadow, categories, categoryOf, pinColors, groupColors, memberColors, memberColor, pendingMemberColor, initialOf,
  reactionOrder, reactionStyles, reactionPending, reactionCounts, modeColors, fontFamilies,
  type Category, type CategoryKey,
} from './tokens'
export { Icon, iconPaths, modeIcon, type IconName, type IconProps } from './icons'
export { font, useWaymarkFonts, type BodyWeight, type MonoWeight, type TitleWeight } from './fonts'

/** Border width used by every card, button and pill in the design. */
export const stroke = 1.5

export const common = StyleSheet.create({
  column: { gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rule: { borderBottomWidth: 1, borderColor: p.line },
  grow: { flex: 1, minWidth: 0 },
  rail: { flexShrink: 0, width: '100%', maxWidth: 660, alignSelf: 'center' },
  screen: { flex: 1, width: '100%', maxWidth: 660, alignSelf: 'center' },
  panel: { borderRadius: 14, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card, padding: 14, gap: 8 },
  error: { backgroundColor: p.warnBg, color: p.warnInk, padding: 12, borderRadius: 12, fontSize: 14, lineHeight: 20, ...font('body', 500) },
  input: {
    borderWidth: stroke, borderColor: p.ink, minHeight: 46, color: p.ink, backgroundColor: p.card, borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, ...font('body', 400),
  },
})

// ---------------------------------------------------------------------------------------------------------------
// Text

type TextBase = { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }

/** Fraunces display title (tab headers 24–26, place name 28, pushed-screen title 22). */
export function Title({ children, size = 26, weight = 700, style, numberOfLines }: TextBase & { size?: number; weight?: TitleWeight }) {
  return <Text accessibilityRole="header" numberOfLines={numberOfLines}
    style={[font('title', weight), { color: p.ink, fontSize: size, lineHeight: Math.round(size * 1.18) }, style]}>{children}</Text>
}

/** Fraunces section heading. */
export function Heading({ children, size = 18, weight = 700, style, numberOfLines }: TextBase & { size?: number; weight?: TitleWeight }) {
  return <Text accessibilityRole="header" numberOfLines={numberOfLines}
    style={[font('title', weight), { color: p.ink, fontSize: size, lineHeight: Math.round(size * 1.28) }, style]}>{children}</Text>
}

/** Noto Sans body text. Use `weight`, not fontWeight. */
export function Copy({ children, muted = false, weight = 400, size = 14.5, color, style, numberOfLines }: TextBase & {
  muted?: boolean; weight?: BodyWeight; size?: number; color?: string;
}) {
  return <Text numberOfLines={numberOfLines}
    style={[font('body', weight), { color: color ?? (muted ? p.muted : p.ink), fontSize: size, lineHeight: Math.round(size * 1.5) }, style]}>{children}</Text>
}

/** Secondary line (sources, areas, captions): Noto Sans 12.5 in the soft ink. */
export function Meta({ children, weight = 400, color = p.soft, style, numberOfLines }: TextBase & { weight?: BodyWeight; color?: string }) {
  return <Text numberOfLines={numberOfLines} style={[font('body', weight), { fontSize: 12.5, color, lineHeight: 18 }, style]}>{children}</Text>
}

/** IBM Plex Mono for times, dates, counts and DAY labels. */
export function Mono({ children, size = 12.5, weight = 500, color = p.ink, letterSpacing, style, numberOfLines }: TextBase & {
  size?: number; weight?: MonoWeight; color?: string; letterSpacing?: number;
}) {
  return <Text numberOfLines={numberOfLines}
    style={[font('mono', weight), { fontSize: size, color, letterSpacing, lineHeight: Math.round(size * 1.4) }, style]}>{children}</Text>
}

// ---------------------------------------------------------------------------------------------------------------
// Buttons

export type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonProps = {
  label: string; onPress: () => void
  /** primary: accent fill · secondary: white with ink border (default) · quiet: text only · danger: red outline. */
  kind?: ButtonKind
  /** md draws a 44px pill; sm draws a 34px pill. The touch target is always at least 44px. */
  size?: 'md' | 'sm'
  /** Exact visual height when the design uses another pill (36, 40, 42, 48). */
  height?: number
  disabled?: boolean
  /** Toggle state (day chips, filters): accent fill with ink border. */
  selected?: boolean
  icon?: IconName; iconRight?: IconName; iconSize?: number
  /** Take an equal share of the row (flex: 1). */
  grow?: boolean
  accessibilityLabel?: string; accessibilityHint?: string
  style?: StyleProp<ViewStyle>
}

const tones: Record<ButtonKind | 'selected', { bg: string; fg: string; border?: string; weight: BodyWeight }> = {
  primary: { bg: p.accent, fg: p.onaccent, weight: 700 },
  secondary: { bg: p.card, fg: p.ink, border: p.ink, weight: 500 },
  quiet: { bg: 'transparent', fg: p.link, weight: 700 },
  danger: { bg: p.card, fg: p.warn, border: p.warn, weight: 500 },
  selected: { bg: p.accent, fg: p.onaccent, border: p.ink, weight: 700 },
}

export function Button({
  label, onPress, kind = 'secondary', size = 'md', height, disabled = false, selected, icon, iconRight, iconSize, grow,
  accessibilityLabel, accessibilityHint, style,
}: ButtonProps) {
  const tone = tones[selected ? 'selected' : kind]
  const visual = height ?? (size === 'sm' ? 34 : 44)
  const small = visual < 40
  const glyph = iconSize ?? (small ? 14 : 16)
  return <Pressable
    accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled, ...(selected !== undefined ? { selected } : {}) }}
    onPress={onPress} disabled={disabled}
    style={({ pressed }) => [{ minHeight: 44, justifyContent: 'center', flexShrink: 1, opacity: disabled ? 0.45 : pressed ? 0.72 : 1 },
      grow ? { flex: 1, flexBasis: 0 } : null, style]}>
    <View style={{
      minHeight: visual, borderRadius: visual / 2, borderWidth: tone.border ? stroke : 0, borderColor: tone.border,
      backgroundColor: tone.bg, paddingHorizontal: kind === 'quiet' && !selected ? 8 : small ? 14 : 16, paddingVertical: 4,
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    }}>
      {!!icon && <Icon name={icon} size={glyph} color={tone.fg} />}
      <Text numberOfLines={2} style={[font('body', tone.weight), { color: tone.fg, fontSize: small ? 13.5 : visual >= 48 ? 15 : 14, textAlign: 'center', flexShrink: 1 }]}>{label}</Text>
      {!!iconRight && <Icon name={iconRight} size={glyph} color={tone.fg} />}
    </View>
  </Pressable>
}

type PairSpec = { label: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }

/** Equal-width primary + secondary pair (Apply / Keep original). */
export function ButtonPair({ primary, secondary, disabled = false, height = 44, style }: {
  primary: PairSpec; secondary: PairSpec; disabled?: boolean; height?: number; style?: StyleProp<ViewStyle>;
}) {
  return <View style={[{ flexDirection: 'row', gap: 8 }, style]}>
    <Button grow kind="primary" height={height} {...primary} disabled={disabled || primary.disabled} />
    <Button grow kind="secondary" height={height} {...secondary} disabled={disabled || secondary.disabled} />
  </View>
}

/** Outlined pill with a leading icon (e.g. "Trip memory" with the history icon). */
export function PillLink({ label, icon, onPress, disabled, selected, accessibilityLabel, style }: {
  label: string; icon: IconName; onPress: () => void; disabled?: boolean; selected?: boolean; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  return <Button label={label} icon={icon} iconSize={16} height={36} kind="secondary" onPress={onPress} disabled={disabled}
    selected={selected} accessibilityLabel={accessibilityLabel} style={style} />
}

/** Inline accent link with a trailing icon (e.g. "Google Maps ↗"). */
export function TextLink({ label, onPress, icon = 'external', accessibilityLabel, style }: {
  label: string; onPress: () => void; icon?: IconName | null; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  return <Pressable accessibilityRole="link" accessibilityLabel={accessibilityLabel} onPress={onPress}
    style={({ pressed }) => [{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: pressed ? 0.6 : 1 }, style]}>
    <Text style={[font('body', 700), { color: p.link, fontSize: 14 }]}>{label}</Text>
    {!!icon && <Icon name={icon} size={14} color={p.link} />}
  </Pressable>
}

export type IconButtonVariant = 'outline' | 'accent' | 'ghost' | 'danger'

/** Round icon button. `size` is the drawn circle; the touch target is never smaller than 44px. */
export function IconButton({
  icon, onPress, accessibilityLabel, variant = 'outline', size = 44, iconSize, color, strokeWidth, active = false, badge,
  disabled = false, accessibilityState, style,
}: {
  icon: IconName; onPress: () => void; accessibilityLabel: string; variant?: IconButtonVariant; size?: number; iconSize?: number;
  color?: string; strokeWidth?: number
  /** Pressed/open state (popover open, filter applied): accent fill. */
  active?: boolean
  /** A number draws the mono count badge (Transit filter); 'dot' draws the red filtered dot (Map filter). */
  badge?: number | 'dot' | null
  disabled?: boolean; accessibilityState?: AccessibilityState; style?: StyleProp<ViewStyle>;
}) {
  const filled = active || variant === 'accent'
  const fg = color ?? (filled ? p.onaccent : variant === 'danger' ? p.warn : p.ink)
  const border = variant === 'outline' ? p.ink : variant === 'danger' ? p.warn : undefined
  const target = Math.max(44, size)
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} disabled={disabled}
    accessibilityState={{ disabled, ...accessibilityState }}
    style={({ pressed }) => [{ width: target, height: target, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }, style]}>
    <View style={{
      width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
      backgroundColor: filled ? p.accent : variant === 'ghost' ? 'transparent' : p.card,
      borderWidth: border ? stroke : 0, borderColor: active && border ? p.ink : border,
    }}>
      <Icon name={icon} size={iconSize ?? Math.round(size * 0.45)} color={fg} strokeWidth={strokeWidth} />
      {badge === 'dot' && <View style={{ position: 'absolute', right: 4, top: 4, width: 10, height: 10, borderRadius: 5, backgroundColor: categories.food.pin, borderWidth: 2, borderColor: p.card }} />}
      {typeof badge === 'number' && <View style={{
        position: 'absolute', right: -4, top: -4, minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10,
        backgroundColor: p.accent, borderWidth: 2, borderColor: p.bg, alignItems: 'center', justifyContent: 'center',
      }}><Mono size={11} color={p.onaccent} style={{ lineHeight: 14 }}>{badge}</Mono></View>}
    </View>
  </Pressable>
}

// ---------------------------------------------------------------------------------------------------------------
// Inputs

export function Input({ style, ...props }: TextInputProps) {
  return <TextInput placeholderTextColor={p.placeholder} {...props} style={[common.input, style]} />
}

/** 44px search pill with a leading search icon (Map top bar, place search sheets). */
export function SearchPill({ containerStyle, style, icon = 'search', ...props }: TextInputProps & { containerStyle?: StyleProp<ViewStyle>; icon?: IconName }) {
  return <View style={[{
    minHeight: 44, borderRadius: 22, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card,
    paddingLeft: 14, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 8,
  }, containerStyle]}>
    <Icon name={icon} size={18} />
    <TextInput placeholderTextColor={p.muted} returnKeyType="search" {...props}
      style={[font('body', 400), { flex: 1, minWidth: 0, minHeight: 40, fontSize: 14, color: p.ink, paddingVertical: 0, outlineWidth: 0 }, style]} />
  </View>
}

/** Chat composer: 48px pill input with a round accent send button. */
export function Composer({ value, onChangeText, onSend, placeholder = 'Message AI', accessibilityLabel, sendLabel = 'Send', disabled = false, sendDisabled, inputProps, style }: {
  value: string; onChangeText(text: string): void; onSend(): void; placeholder?: string; accessibilityLabel?: string; sendLabel?: string
  /** Disables typing and sending (e.g. while a request runs). */ disabled?: boolean
  /** Defaults to "nothing typed". */ sendDisabled?: boolean
  inputProps?: Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder'>; style?: StyleProp<ViewStyle>;
}) {
  const blocked = disabled || (sendDisabled ?? !value.trim())
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 10, borderTopWidth: 1, borderColor: p.line, backgroundColor: p.bg }, style]}>
    <View style={{ flex: 1, minWidth: 0, minHeight: 48, borderRadius: 24, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card, paddingHorizontal: 16, justifyContent: 'center' }}>
      <TextInput accessibilityLabel={accessibilityLabel ?? placeholder} value={value} onChangeText={onChangeText} placeholder={placeholder}
        placeholderTextColor={p.placeholder} editable={!disabled} returnKeyType="send"
        onSubmitEditing={() => { if (!blocked) onSend() }} {...inputProps}
        style={[font('body', 400), { minHeight: 40, fontSize: 15, color: p.ink, paddingVertical: 0, outlineWidth: 0 }, inputProps?.style]} />
    </View>
    <IconButton icon="send" variant="accent" size={48} iconSize={20} accessibilityLabel={sendLabel} onPress={onSend} disabled={blocked} />
  </View>
}

// ---------------------------------------------------------------------------------------------------------------
// Chips, avatars, cards

const chipSizes = {
  sm: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 9, fontSize: 11 },
  md: { paddingHorizontal: 8, paddingVertical: 1, borderRadius: 10, fontSize: 12 },
  lg: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, fontSize: 12.5 },
} as const

/** Small rounded label. Filled when `bg` is given; outlined (line2 border, soft text) otherwise. */
export function Chip({ label, bg, fg, border, dashed = false, size = 'md', weight, icon, dot, style }: {
  label: string; bg?: string; fg?: string; border?: string; dashed?: boolean; size?: keyof typeof chipSizes; weight?: BodyWeight
  icon?: IconName; /** Leading colour dot (group legend, status). */ dot?: string; style?: StyleProp<ViewStyle>;
}) {
  const { fontSize, ...box } = chipSizes[size]
  const outlined = !bg
  const color = fg ?? (outlined ? p.soft : p.ink)
  return <View style={[box, {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: bg ?? 'transparent',
    borderWidth: outlined || border ? (border ? stroke : 1) : 0, borderColor: border ?? p.line2, borderStyle: dashed ? 'dashed' : 'solid',
  }, style]}>
    {!!dot && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} />}
    {!!icon && <Icon name={icon} size={fontSize + 1} color={color} />}
    <Text numberOfLines={1} style={[font('body', weight ?? (outlined ? 400 : 700)), { fontSize, color, lineHeight: Math.round(fontSize * 1.45) }]}>{label}</Text>
  </View>
}

/** Category chip from candidate tags (Food / Sights / Shops / Stay, or the tag itself for anything else). */
export function CategoryChip({ tags, category, size = 'md', style }: {
  tags?: readonly string[] | null; category?: CategoryKey | Category; size?: keyof typeof chipSizes; style?: StyleProp<ViewStyle>;
}) {
  const cat = typeof category === 'string' ? categories[category] : category ?? categoryOf(tags)
  return <Chip label={cat.label} bg={cat.bg} fg={cat.fg} size={size} style={style} />
}

export function StatusDot({ color = p.teal, size = 8 }: { color?: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
}

/** Member initial in a coloured circle. `confirmed` adds the green check badge; `ring` adds a white ring for stacks. */
export function Avatar({ name, color, size = 36, confirmed = false, ring = false, style }: {
  name: string; color: string; size?: number; confirmed?: boolean; ring?: boolean; style?: StyleProp<ViewStyle>;
}) {
  return <View accessible accessibilityLabel={confirmed ? `${name}, confirmed` : name} style={[{
    width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center',
    borderWidth: ring ? 2 : 0, borderColor: p.card,
  }, style]}>
    <Text style={[font('body', 700), { color: p.onaccent, fontSize: Math.round(size * 0.42) }]}>{(name.trim()[0] ?? '?').toUpperCase()}</Text>
    {confirmed && <View style={{
      position: 'absolute', right: -4, bottom: -4, width: 14, height: 14, borderRadius: 7, borderWidth: stroke, borderColor: p.card,
      backgroundColor: p.confirm, alignItems: 'center', justifyContent: 'center',
    }}><Icon name="check" size={8} color={p.onaccent} strokeWidth={4} /></View>}
  </View>
}

/** Card: white, 1.5px ink border, 14px radius. */
export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[common.panel, style]}>{children}</View>
}

export function Page({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <ScrollView contentContainerStyle={[{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 22, gap: 14 }, style]}
    keyboardShouldPersistTaps="handled" style={common.screen}>{children}</ScrollView>
}

/**
 * Pull-to-refresh for a ScrollView of server data: `<ScrollView refreshControl={control}>`. `control` is undefined without `onRefresh`
 * (and does nothing on web, where the app also re-reads the trip every few seconds). A failure lands in `error` for the screen to show.
 */
export function useRefresh(onRefresh?: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const run = useCallback(async () => {
    if (!onRefresh) return
    setRefreshing(true)
    setError('')
    try { await onRefresh() }
    catch (err) { if (alive.current) setError(err instanceof Error ? err.message : 'Could not refresh. Try again.') }
    finally { if (alive.current) setRefreshing(false) }
  }, [onRefresh])
  const control = onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={() => void run()} tintColor={p.accent} colors={[p.accent]} /> : undefined
  return { control, error }
}

/** A short boxed note with an icon: a refusal (warn), something worth a look (amber) or plain information (info). */
export function Notice({ tone = 'warn', icon, children, accessibilityLabel, style }: {
  tone?: 'warn' | 'amber' | 'info'; icon?: IconName | null; children: ReactNode; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const look = tone === 'warn' ? { bg: p.warnBg, border: p.warn, fg: p.warnInk } : tone === 'amber' ? { bg: categories.shop.bg, border: p.amber, fg: categories.shop.fg } : { bg: p.card2, border: p.line2, fg: p.ink }
  const glyph = icon === undefined ? (tone === 'info' ? null : 'warning') : icon
  return <View accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel} accessibilityRole={tone === 'warn' ? 'alert' : undefined} style={[{
    flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: look.border, backgroundColor: look.bg,
  }, style]}>
    {!!glyph && <View style={{ paddingTop: 1 }}><Icon name={glyph} size={16} color={look.fg} strokeWidth={2.2} /></View>}
    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>{children}</View>
  </View>
}

export function ErrorText({ message }: { message: string }) {
  return <Text accessibilityRole="alert" style={common.error}>{message}</Text>
}

// ---------------------------------------------------------------------------------------------------------------
// Formatting and platform helpers

export const formatDate = (date: string) => new Intl.DateTimeFormat('en-US', {
  weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
}).format(new Date(`${date}T00:00:00Z`))
export const formatTime = (iso: string) => iso.slice(11, 16)
export const formatSourceDate = (iso: string, timezone: string) => new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone,
}).format(new Date(iso))

export function dateRange(first: string, last: string) {
  const dates: string[] = []
  for (let date = new Date(`${first}T00:00:00Z`); date.toISOString().slice(0, 10) <= last && dates.length < 366; date.setUTCDate(date.getUTCDate() + 1)) {
    dates.push(date.toISOString().slice(0, 10))
  }
  return dates
}

export function localTripTime(date: string, time: string, timeZone: string) {
  const wall = Date.parse(`${date}T${time}:00Z`)
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
  function zoneOffset(instant: number) {
    const clock = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]))
    return Math.round((Date.parse(`${clock.year}-${clock.month}-${clock.day}T${clock.hour}:${clock.minute}:${clock.second}Z`) - instant) / 60_000)
  }
  const offset = zoneOffset(wall - zoneOffset(wall) * 60_000)
  const minutes = Math.abs(offset)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date}T${time}:00${offset >= 0 ? '+' : '-'}${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

export async function openExternal(url: string) {
  if (new URL(url).protocol !== 'https:') throw new Error('This source does not have an HTTPS link.')
  await Linking.openURL(url)
}

export async function shareCalendar(contents: string, filename: string) {
  if (Platform.OS === 'web') {
    const href = URL.createObjectURL(new Blob([contents], { type: 'text/calendar' }))
    const link = document.createElement('a')
    link.href = href
    link.download = filename
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(href), 1_000)
    return
  }
  if (!await Sharing.isAvailableAsync()) throw new Error('This device cannot share calendar files.')
  const file = new File(Paths.cache, filename)
  file.write(contents)
  await Sharing.shareAsync(file.uri, { mimeType: 'text/calendar', UTI: 'com.apple.ical.ics' })
}
