import { useRef, useState } from 'react'
import { Platform, Text, View, type GestureResponderEvent } from 'react-native'
import { font, Mono, p, shadow, stroke } from '../../ui/primitives'
import { railAt, railStopAt, type RailSegment } from './model'

const clamp = (value: number) => Math.max(0, Math.min(1, value))
const webDrag = Platform.OS === 'web' ? ({ touchAction: 'none', cursor: 'ns-resize', userSelect: 'none' } as object) : {}

/**
 * Left timeline rail over the Trip map (#3): start and end times, proportional bars coloured by category; touching blocks join flat, the split is one capsule striped by group.
 * Tap opens the list; drag shows a scrub line with a tooltip and, on release, selects the stop under it.
 */
export function TimelineRail({ rail, start, end, onOpenList, onPick }: {
  rail: readonly RailSegment[]; start: string; end: string; onOpenList(): void; onPick(stopId: string): void;
}) {
  const [scrub, setScrub] = useState<number | null>(null)
  const drag = useRef({ top: 0, height: 1, y0: 0, moved: false })
  const fraction = (event: GestureResponderEvent) => clamp((event.nativeEvent.pageY - drag.current.top) / drag.current.height)
  const tip = scrub === null ? null : railAt(rail, scrub)
  return <View style={{
    position: 'absolute', left: 8, top: 10, bottom: 10, width: 44, zIndex: 12, paddingVertical: 8, gap: 6, alignItems: 'center',
    borderWidth: stroke, borderColor: p.ink, borderRadius: 16, backgroundColor: p.card, boxShadow: shadow(4, 14, 0.16),
  }}>
    <Mono size={10}>{start}</Mono>
    <View accessible accessibilityRole="button" accessibilityLabel="Timeline" accessibilityHint="Opens the itinerary list. Drag to find a stop on the map."
      onAccessibilityTap={onOpenList}
      onLayout={(event) => { drag.current.height = Math.max(1, event.nativeEvent.layout.height) }}
      onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        drag.current.top = event.nativeEvent.pageY - event.nativeEvent.locationY
        drag.current.y0 = event.nativeEvent.pageY
        drag.current.moved = false
      }}
      onResponderMove={(event) => {
        if (Math.abs(event.nativeEvent.pageY - drag.current.y0) > 4) drag.current.moved = true
        if (drag.current.moved) setScrub(fraction(event))
      }}
      onResponderRelease={(event) => {
        const moved = drag.current.moved
        drag.current.moved = false
        setScrub(null)
        if (!moved) return onOpenList()
        const stopId = railStopAt(rail, fraction(event))
        if (stopId) onPick(stopId)
      }}
      onResponderTerminate={() => { drag.current.moved = false; setScrub(null) }}
      style={[{ flex: 1, minHeight: 0, width: '100%' }, webDrag]}>
      <View style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, pointerEvents: 'none' }}>
        {rail.map((segment) => {
          const radius = segment.bar.width / 2
          return <View key={segment.key} style={{ flex: segment.f, minHeight: 0, alignItems: 'center' }}>
            <View style={{
              flex: 1, width: segment.bar.width, flexDirection: 'row', overflow: 'hidden',
              borderTopLeftRadius: segment.capTop ? radius : 0, borderTopRightRadius: segment.capTop ? radius : 0,
              borderBottomLeftRadius: segment.capBottom ? radius : 0, borderBottomRightRadius: segment.capBottom ? radius : 0,
              borderTopWidth: segment.seam ? 1 : 0, borderTopColor: p.card,
            }}>
              {segment.bar.colors.map((color, index) => <View key={index} style={{ flex: 1, backgroundColor: color }} />)}
            </View>
          </View>
        })}
      </View>
      {scrub !== null && <View style={{ position: 'absolute', left: -6, right: -6, top: `${scrub * 100}%`, height: 3, marginTop: -1, borderRadius: 2, backgroundColor: p.ink, pointerEvents: 'none' }}>
        {!!tip?.text && <View style={{ position: 'absolute', left: 58, top: -13, pointerEvents: 'none' }}>
          <Text numberOfLines={1} style={[font('body', 700), { backgroundColor: p.ink, color: p.bg, fontSize: 13, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, overflow: 'hidden' }]}>{tip.text}</Text>
        </View>}
      </View>}
    </View>
    <Mono size={10}>{end}</Mono>
  </View>
}
