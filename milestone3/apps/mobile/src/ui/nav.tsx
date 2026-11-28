import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { font } from './fonts'
import { Icon, type IconName } from './icons'
import { IconButton, Title, stroke } from './primitives'
import { p, shadow } from './tokens'

export type TabItem<T extends string> = { id: T; label: string; icon: IconName }

/** Bottom navigation (#13, TabBar.dc.html): 66px card bar, 1.5px ink top border, hl2 pill behind the active icon. */
export function TabBar<T extends string>({ tabs, active, onSelect }: {
  tabs: readonly TabItem<T>[]; active: T; onSelect(id: T): void;
}) {
  const insets = useSafeAreaInsets()
  return <View style={{ backgroundColor: p.card, borderTopWidth: stroke, borderColor: p.ink, paddingBottom: insets.bottom }}>
    <View accessibilityRole="tablist" style={{ height: 66, flexDirection: 'row', width: '100%', maxWidth: 660, alignSelf: 'center' }}>
      {tabs.map(({ id, label, icon }) => {
        const on = id === active
        return <Pressable key={id} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={() => onSelect(id)}
          style={({ pressed }) => ({ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3, opacity: pressed ? 0.66 : 1 })}>
          <View style={{ width: 52, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? p.hl2 : 'transparent' }}>
            <Icon name={icon} size={20} color={p.ink} strokeWidth={2} />
          </View>
          <Text style={[font('body', on ? 700 : 500), { color: p.ink, fontSize: 11, letterSpacing: 0.3, lineHeight: 15 }]}>{label}</Text>
        </Pressable>
      })}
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
  return <View style={[{
    position: 'absolute', left: 0, right: 0, bottom: 0, height: 72, paddingHorizontal: 14, paddingVertical: 10,
    flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', pointerEvents: 'box-none', zIndex: 20,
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
