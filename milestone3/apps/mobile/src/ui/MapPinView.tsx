import { Pressable, Text, View } from 'react-native'
import { font } from './fonts'
import { Icon } from './icons'
import type { SurfacePin } from './mapTypes'
import { p } from './tokens'

/** Tap target around every pin. */
export const pinHit = 44

/** Distance from the pin's centre up to the bottom of its name bubble. */
export const labelLift = (pin: Pick<SurfacePin, 'diameter' | 'ringWidth'>) => pin.diameter / 2 + pin.ringWidth + 5

/**
 * The pin: category-coloured disc with a white edge, inside a group-colour (or ink) ring, 44px tap target around it.
 * With `onPress` it is a button; without, a plain view (native markers take their taps from the Marker itself).
 */
export function PinDot({ pin, onPress }: { pin: SurfacePin; onPress?(): void }) {
  const disc = pin.cluster ? <ClusterDisc pin={pin} count={pin.cluster.ids.length} /> : <View style={{
    width: pin.diameter + pin.ringWidth * 2, height: pin.diameter + pin.ringWidth * 2, borderRadius: pin.diameter, backgroundColor: pin.ringColor,
    alignItems: 'center', justifyContent: 'center',
  }}>
    <View style={{ width: pin.diameter, height: pin.diameter, borderRadius: pin.diameter / 2, borderWidth: 2, borderColor: p.card, backgroundColor: pin.fill, alignItems: 'center', justifyContent: 'center' }}>
      {pin.ai && <Icon name="spark" size={13} color={p.onaccent} strokeWidth={2.4} />}
    </View>
  </View>
  const box = { width: pinHit, height: pinHit, alignItems: 'center', justifyContent: 'center' } as const
  const label = { accessibilityRole: 'button', accessibilityLabel: pin.label, accessibilityState: { selected: pin.selected } } as const
  if (!onPress) return <View accessible {...label} style={[box, { opacity: pin.opacity }]}>{disc}</View>
  return <Pressable {...label} onPress={onPress} style={({ pressed }) => ({ ...box, opacity: pin.opacity * (pressed ? 0.75 : 1) })}>{disc}</Pressable>
}

/** A bubble standing for several overlapping pins: white disc with the count, ringed in their shared colour (ink when mixed). */
function ClusterDisc({ pin, count }: { pin: SurfacePin; count: number }) {
  return <View style={{
    width: pin.diameter, height: pin.diameter, borderRadius: pin.diameter / 2, borderWidth: pin.ringWidth, borderColor: pin.ringColor,
    backgroundColor: pin.fill, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2,
  }}>
    <Text style={[font('body', 700), { fontSize: count > 99 ? 11.5 : 13.5, color: p.ink }]}>{count > 99 ? '99+' : count}</Text>
  </View>
}

/** Name bubble above a selected pin. */
export function PinLabel({ text }: { text: string }) {
  return <View style={{ pointerEvents: 'none' }}>
    <Text numberOfLines={1} style={[font('body', 700), { backgroundColor: p.ink, color: p.bg, fontSize: 12.5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden', maxWidth: 220 }]}>{text}</Text>
  </View>
}
