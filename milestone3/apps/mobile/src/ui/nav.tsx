import { useEffect, useState, type ReactNode } from 'react'
import { Platform, Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { font } from './fonts'
import { Icon, type IconName } from './icons'
import { IconButton, StatusDot, Title, stroke } from './primitives'
import { wide } from './layout'
import { p, shadow } from './tokens'

export type TabItem<T extends string> = {
  id: T; label: string; icon: IconName
  /** A count badge on the icon (proposals waiting for review). Hidden at 0. */ badge?: number
  /** A small dot on the icon: something needs this person, but it is not a count. */ dot?: boolean
  /** What the badge or dot means, for screen readers ("2 changes waiting for review"). */ attention?: string
}

/** The count badge or dot drawn on a tab's icon: `anchor` is the icon's box. */
function TabMark({ badge, dot }: { badge?: number; dot?: boolean }) {
  const count = badge && badge > 0 ? badge : 0
  return <>
    {count > 0 && <View pointerEvents="none" style={{ position: 'absolute', top: -5, right: -9, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: p.accent,
      borderWidth: 1.5, borderColor: p.card, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={[font('body', 700), { color: p.onaccent, fontSize: 10.5, lineHeight: 13 }]}>{count > 9 ? '9+' : count}</Text>
    </View>}
    {!!dot && <View pointerEvents="none" style={[{ position: 'absolute', top: -2, width: 10, height: 10, borderRadius: 5, backgroundColor: p.accent, borderWidth: 1.5, borderColor: p.card },
      count > 0 ? { left: -6 } : { right: -4 }]} />}
  </>
}

const tabLabel = (tab: TabItem<string>) => tab.attention && ((tab.badge ?? 0) > 0 || tab.dot) ? `${tab.label}, ${tab.attention}` : tab.label

/** Bottom navigation (#13, TabBar.dc.html): 66px card bar, 1.5px ink top border, hl2 pill behind the active icon. */
export function TabBar<T extends string>({ tabs, active, onSelect }: {
  tabs: readonly TabItem<T>[]; active: T; onSelect(id: T): void;
}) {
  const insets = useSafeAreaInsets()
  return <View style={{ backgroundColor: p.card, borderTopWidth: stroke, borderColor: p.ink, paddingBottom: insets.bottom }}>
    <View accessibilityRole="tablist" style={{ height: 66, flexDirection: 'row', width: '100%', maxWidth: 660, alignSelf: 'center' }}>
      {tabs.map((tab) => {
        const { id, label, icon } = tab
        const on = id === active
        return <Pressable key={id} accessibilityRole="tab" accessibilityLabel={tabLabel(tab)} accessibilityState={{ selected: on }} onPress={() => onSelect(id)}
          style={({ pressed }) => ({ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, opacity: pressed ? 0.66 : 1 })}>
          <View style={{ width: 52, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? p.hl2 : 'transparent' }}>
            <View><Icon name={icon} size={20} color={p.ink} strokeWidth={2} /><TabMark badge={tab.badge} dot={tab.dot} /></View>
          </View>
          <Text style={[font('body', on ? 700 : 500), { color: p.ink, fontSize: 11, letterSpacing: 0.3, lineHeight: 15 }]}>{label}</Text>
        </Pressable>
      })}
    </View>
  </View>
}

/** react-native-web adds `hovered` and `focused` to the Pressable state; the native types do not know them. */
export type WebPressState = { pressed: boolean; hovered?: boolean; focused?: boolean }

/** Keyboard focus ring for the desktop layout: only for keyboard focus, never after a mouse click. Installed once. */
let focusRing = false
export function useFocusRing() {
  useEffect(() => {
    if (Platform.OS !== 'web' || focusRing || typeof document === 'undefined') return
    focusRing = true
    const style = document.createElement('style')
    style.textContent = `[tabindex]:focus-visible, a:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid ${p.accent}; outline-offset: 2px; }`
    document.head.appendChild(style)
  }, [])
}

/**
 * Wide-screen navigation (web, 1024px and up): a card sidebar with the wordmark, the open trip with "Switch trip", the four tabs as 44px rows
 * (hl2 pill behind the active one) and the connection state with the sign-out control at the bottom.
 */
export function Sidebar<T extends string>({ tabs, active, onSelect, tripName, tripDates, tripMeta, past = false, timeNote, onSwitchTrip, connection, offline, updated, refreshing = false, onRefresh, exitLabel, onExit }: {
  tabs: readonly TabItem<T>[]; active: T; onSelect(id: T): void
  tripName: string; tripDates: string
  /** "3 members · #channel" under the dates. */ tripMeta?: string
  /** The trip is over: marked "Past trip". */ past?: boolean
  /** "Times in Asia/Taipei", when this device's clock differs from the trip's. */ timeNote?: string | null
  onSwitchTrip?(): void
  /** The connection line; `offline` greys its dot (the offline demo, or no connection). */ connection: string; offline: boolean
  /** "Updated 2:32 PM": when the trip was last read from the server. */ updated?: string
  /** The web has no pull to refresh: this is its Refresh link, shown next to `updated`. */ onRefresh?(): void; refreshing?: boolean
  exitLabel?: string; onExit?(): void
}) {
  useFocusRing()
  return <View style={{ width: wide.sidebar, flexShrink: 0, backgroundColor: p.card, borderRightWidth: stroke, borderColor: p.ink, paddingTop: 22, paddingBottom: 16, paddingHorizontal: 14 }}>
    <View style={{ paddingHorizontal: 8, paddingBottom: 18 }}><Title size={26}>Waymark</Title></View>
    <View accessible accessibilityLabel={`Open trip: ${tripName}, ${tripDates}${tripMeta ? `, ${tripMeta}` : ''}${past ? ', past trip' : ''}`} style={{ marginHorizontal: 4, marginBottom: 18, padding: 12, borderRadius: 12, backgroundColor: p.bg, borderWidth: 1, borderColor: p.line, gap: 2 }}>
      <Text numberOfLines={2} style={[font('body', 700), { fontSize: 14.5, lineHeight: 19, color: p.ink }]}>{tripName}</Text>
      <Text numberOfLines={1} style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>{tripDates}</Text>
      {!!tripMeta && <Text numberOfLines={2} style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>{tripMeta}</Text>}
      {!!timeNote && <Text numberOfLines={2} style={[font('body', 500), { fontSize: 12.5, color: p.soft }]}>{timeNote}</Text>}
      {past && <View style={{ alignSelf: 'flex-start', marginTop: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, borderWidth: 1, borderColor: p.line2 }}>
        <Text style={[font('body', 700), { fontSize: 11, letterSpacing: 0.3, color: p.soft }]}>Past trip</Text>
      </View>}
      {!!onSwitchTrip && <Pressable accessibilityRole="button" accessibilityLabel="Switch trip" onPress={onSwitchTrip}
        style={(state: WebPressState) => ({ alignSelf: 'flex-start', minHeight: 28, marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 4, cursor: 'pointer' as never, opacity: state.pressed ? 0.6 : 1 })}>
        {(state: WebPressState) => <>
          <Icon name="refresh" size={13} color={p.link} />
          <Text style={[font('body', 700), { fontSize: 12.5, color: p.link, textDecorationLine: state.hovered ? 'underline' : 'none' }]}>Switch trip</Text>
        </>}
      </Pressable>}
    </View>
    <View accessibilityRole="tablist" style={{ gap: 4 }}>
      {tabs.map((tab) => {
        const { id, label, icon } = tab
        const on = id === active
        return <Pressable key={id} accessibilityRole="tab" accessibilityLabel={tabLabel(tab)} accessibilityState={{ selected: on }} onPress={() => onSelect(id)}
          style={(state: WebPressState) => ({
            height: 44, borderRadius: 22, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, cursor: 'pointer' as never,
            backgroundColor: on ? p.hl2 : state.hovered ? p.bg : 'transparent', opacity: state.pressed ? 0.7 : 1,
          })}>
          <View><Icon name={icon} size={20} color={p.ink} strokeWidth={2} /><TabMark dot={tab.dot} /></View>
          <Text style={[font('body', on ? 700 : 500), { color: p.ink, fontSize: 14.5, flex: 1 }]}>{label}</Text>
          {(tab.badge ?? 0) > 0 && <View style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={[font('body', 700), { color: p.onaccent, fontSize: 11.5, lineHeight: 15 }]}>{tab.badge! > 99 ? '99+' : tab.badge}</Text>
          </View>}
        </Pressable>
      })}
    </View>
    <View style={{ flex: 1 }} />
    <View style={{ gap: 8, paddingHorizontal: 8, borderTopWidth: 1, borderColor: p.line, paddingTop: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <StatusDot color={offline ? p.muted : p.teal} />
        <Text style={[font('body', 500), { fontSize: 12.5, color: p.soft }]}>{connection}</Text>
      </View>
      {(!!updated || !!onRefresh) && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {!!updated && <Text accessibilityLiveRegion="polite" style={[font('body', 400), { fontSize: 12.5, color: p.muted }]}>Updated {updated}</Text>}
        {!!onRefresh && <Pressable accessibilityRole="button" accessibilityLabel={refreshing ? 'Refreshing' : 'Refresh trip'} accessibilityState={{ busy: refreshing, disabled: refreshing }}
          onPress={onRefresh} disabled={refreshing}
          style={(state: WebPressState) => ({ minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 4, cursor: 'pointer' as never, opacity: refreshing ? 0.5 : state.pressed ? 0.6 : 1 })}>
          {(state: WebPressState) => <>
            <Icon name="refresh" size={13} color={p.link} />
            <Text style={[font('body', 700), { fontSize: 12.5, color: p.link, textDecorationLine: state.hovered && !refreshing ? 'underline' : 'none' }]}>{refreshing ? 'Refreshing…' : 'Refresh'}</Text>
          </>}
        </Pressable>}
      </View>}
      {!!onExit && <Pressable accessibilityRole="button" onPress={onExit}
        style={(state: WebPressState) => ({ alignSelf: 'flex-start', minHeight: 28, justifyContent: 'center', cursor: 'pointer' as never, opacity: state.pressed ? 0.6 : 1 })}>
        {(state: WebPressState) => <Text style={[font('body', 700), { fontSize: 12.5, color: p.link, textDecorationLine: state.hovered ? 'underline' : 'none' }]}>{exitLabel ?? 'Disconnect test session'}</Text>}
      </Pressable>}
    </View>
  </View>
}

/** Header for pushed screens (F8): 44px icon-only back chevron inline with a 22px Fraunces title, optional right slot. */
export function ScreenHeader({ title, onBack, backLabel = 'Back', right, style }: {
  title: string; onBack(): void; backLabel?: string; right?: ReactNode; style?: StyleProp<ViewStyle>;
}) {
  return <View style={[{ minHeight: 56, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }, style]}>
    <IconButton icon="chevronLeft" variant="ghost" size={44} iconSize={24} strokeWidth={2.2} accessibilityLabel={backLabel} onPress={onBack} />
    <View style={{ flex: 1, minWidth: 0 }}><Title size={22} numberOfLines={1}>{title}</Title></View>
    {right}
  </View>
}

/**
 * Floating "Ask AI" button (#14, AskBar.dc.html). Place it inside the screen body, above the TabBar: it pins itself
 * to the bottom-right and expands in place into an input with collapse and send. `onSubmit` receives the trimmed
 * text, which may be empty (the caller can still open the chat with its context). Render with `hidden` while a
 * sheet or card covers the bottom of the screen.
 */
export function AskBar({ onSubmit, hidden = false, placeholder = 'Ask AI…', disabled = false, style }: {
  onSubmit(text: string): void; hidden?: boolean; placeholder?: string; disabled?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  useEffect(() => { if (hidden) setOpen(false) }, [hidden])
  if (hidden) return null
  const send = () => {
    if (disabled) return
    const value = text.trim()
    setText('')
    setOpen(false)
    onSubmit(value)
  }
  // The band spans the screen bottom but only its button or input may take touches, so controls under it (the Map tab's
  // "N places" pill) stay tappable. react-native-web honours the prop form here, not the style form.
  return <View pointerEvents="box-none" style={[{
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 72, paddingHorizontal: 14, paddingVertical: 10,
    flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', zIndex: 20,
  }, style]}>
    {open ? <View style={{
      flex: 1, minWidth: 0, height: 52, borderRadius: 26, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card,
      paddingHorizontal: 2, flexDirection: 'row', alignItems: 'center', boxShadow: shadow(6, 18, 0.18),
    }}>
      <IconButton icon="spark" variant="accent" size={40} iconSize={19} accessibilityLabel="Collapse" onPress={() => setOpen(false)} />
      <TextInput autoFocus accessibilityLabel="Ask AI" value={text} onChangeText={setText} placeholder={placeholder}
        placeholderTextColor={p.placeholder} returnKeyType="send" onSubmitEditing={send} editable={!disabled}
        style={[font('body', 400), { flex: 1, minWidth: 0, height: 40, fontSize: 15, color: p.ink, paddingVertical: 0, paddingHorizontal: 4, outlineWidth: 0 }]} />
      <IconButton icon="send" variant="outline" size={40} iconSize={17} accessibilityLabel="Send" onPress={send} disabled={disabled} />
    </View>
      : <Pressable accessibilityRole="button" accessibilityLabel="Ask AI" onPress={() => setOpen(true)} disabled={disabled}
        style={({ pressed }) => ({
          width: 52, height: 52, borderRadius: 26, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center',
          boxShadow: shadow(6, 18, 0.28), opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        })}>
        <Icon name="sparkle" size={24} color={p.onaccent} />
      </Pressable>}
  </View>
}
