import { useState, type ReactNode } from 'react'
import { Image, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Line, Path, Rect } from 'react-native-svg'
import type { Candidate, Reaction, TripView } from '@waymark/contracts'
import { font } from './fonts'
import { useWide } from './layout'
import { SlideIn } from './motion'
import type { PressState } from './hover'
import { CategoryChip, IconButton, Mono, stroke } from './primitives'
import { categories, categoryOf, p, reactionCounts, shadow, reactionOrder, reactionStyles, type Category, type CategoryKey } from './tokens'

type Votes = Record<Reaction, number> | readonly { value: Reaction }[]
const countsOf = (votes: Votes) => Array.isArray(votes) ? reactionCounts(votes) : votes as Record<Reaction, number>

/** One reaction as a coloured circle with its glyph (heart, check, minus, cross). */
export function ReactionGlyph({ reaction, size = 22 }: { reaction: Reaction; size?: number }) {
  const style = reactionStyles[reaction]
  const glyph = Math.round(size * 0.55)
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: style.bg, alignItems: 'center', justifyContent: 'center' }}>
    <Svg width={glyph} height={glyph} viewBox="0 0 24 24" accessible={false}>
      <Path d={style.d} fill={style.fill} stroke={style.glyph} strokeWidth={style.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  </View>
}

/** Reaction glyphs with mono counts. sm: 22px circles (place card); md: 26px (place details vote bar). */
export function ReactionCounts({ votes, size = 'sm', style }: { votes: Votes; size?: 'sm' | 'md'; style?: StyleProp<ViewStyle> }) {
  const counts = countsOf(votes)
  const label = reactionOrder.map((reaction) => `${reactionStyles[reaction].label} ${counts[reaction]}`).join(', ')
  return <View accessible accessibilityLabel={label} style={[{ flexDirection: 'row', alignItems: 'center', gap: size === 'sm' ? 10 : 14 }, style]}>
    {reactionOrder.map((reaction) => <View key={reaction} style={{ flexDirection: 'row', alignItems: 'center', gap: size === 'sm' ? 4 : 6 }}>
      <ReactionGlyph reaction={reaction} size={size === 'sm' ? 22 : 26} />
      <Mono size={size === 'sm' ? 13 : 15}>{counts[reaction]}</Mono>
    </View>)}
  </View>
}

/** Category-tinted striped tile, the design's placeholder for a place photo. */
export function StripeTile({ category = 'other', width, height, direction = 'up', stripe = 6, reverse = false }: {
  category?: CategoryKey | Category; width: number; height: number
  /** 'up' = "/" stripes (CSS 135deg), 'down' = "\" stripes (CSS 45deg). */ direction?: 'up' | 'down'
  stripe?: number; /** Swap the two tints. */ reverse?: boolean
}) {
  const cat = typeof category === 'string' ? categories[category] : category
  const [a, b] = reverse ? [cat.tint[1], cat.tint[0]] : cat.tint
  const step = stripe * 2 * Math.SQRT2
  const span = width + height
  const lines: number[] = []
  for (let c = -span; c <= span * 2; c += step) lines.push(c)
  return <Svg width={width} height={height} accessible={false}>
    <Rect width={width} height={height} fill={b} />
    {lines.map((c) => direction === 'up'
      ? <Line key={c} x1={c} y1={0} x2={c - span} y2={span} stroke={a} strokeWidth={stripe} />
      : <Line key={c} x1={c} y1={0} x2={c + span} y2={span} stroke={a} strokeWidth={stripe} />)}
  </Svg>
}

/** Place photo: the shared post's thumbnail when there is one, otherwise the striped tile. */
export function PlaceThumbnail({ uri, category, size = 76, radius = 10, style }: {
  uri?: string | null; category?: CategoryKey | Category; size?: number; radius?: number; style?: StyleProp<ViewStyle>;
}) {
  const [failed, setFailed] = useState(false)
  return <View style={[{ width: size, height: size, borderRadius: radius, borderWidth: 1, borderColor: p.line2, overflow: 'hidden', backgroundColor: p.card2 }, style]}>
    {uri && !failed
      ? <Image source={{ uri }} accessibilityIgnoresInvertColors style={{ width: '100%', height: '100%' }} resizeMode="cover" onError={() => setFailed(true)} />
      : <StripeTile category={category} width={size} height={size} />}
  </View>
}

export type PlaceCardProps = {
  title: string
  tags?: readonly string[] | null
  category?: CategoryKey | Category
  /** "Taipei · Datong" style line next to the chip. */
  area?: string | null
  thumbnailUrl?: string | null
  votes: Votes
  onOpen(): void
  onClose(): void
  /** Round action buttons pinned bottom-right (e.g. Save, Remove). */
  actions?: ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Collapsed place sheet (#15, PlaceSheet.dc.html "mini"): a bottom card over the map with thumbnail, name,
 * category chip, area and reaction counts. Tapping the card calls `onOpen`; × calls `onClose`. Position it
 * yourself (usually absolute, left/right 0, bottom 0 of the map) and hide the AskBar while it is shown.
 */
export function PlaceCard({ title, tags, category, area, thumbnailUrl, votes, onOpen, onClose, actions, style }: PlaceCardProps) {
  const cat = typeof category === 'string' ? categories[category] : category ?? categoryOf(tags)
  const wide = useWide()
  // Wide screens: a floating card (full border and radius, no drag handle) rather than a bottom sheet.
  return <SlideIn style={[wide ? {
    backgroundColor: p.card, borderWidth: stroke, borderColor: p.ink, borderRadius: 16, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 14,
    boxShadow: shadow(8, 22, 0.18),
  } : {
    backgroundColor: p.card, borderTopWidth: stroke, borderColor: p.ink, borderTopLeftRadius: 18, borderTopRightRadius: 18,
    paddingHorizontal: 14, paddingBottom: 14, boxShadow: shadow(-8, 24, 0.14),
  }, style]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}, open place details`} onPress={onOpen}
      style={({ pressed, hovered }: PressState) => ({ opacity: pressed ? 0.8 : wide && hovered ? 0.88 : 1 })}>
      {!wide && <View style={{ height: 22, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: p.line2 }} />
      </View>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <PlaceThumbnail uri={thumbnailUrl} category={cat} />
        <View style={{ flex: 1, minWidth: 0, gap: 6, paddingRight: 30, paddingBottom: actions ? 40 : 0 }}>
          <Text numberOfLines={2} style={[font('body', 700), { fontSize: 18, lineHeight: 22, color: p.ink }]}>{title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <CategoryChip category={cat} />
            {!!area && <Text numberOfLines={1} style={[font('body', 400), { fontSize: 12.5, color: p.soft, flexShrink: 1 }]}>{area}</Text>}
          </View>
          <ReactionCounts votes={votes} />
        </View>
      </View>
    </Pressable>
    {!!actions && <View style={{ position: 'absolute', right: 12, bottom: 12, flexDirection: 'row', gap: 4 }}>{actions}</View>}
    <IconButton icon="close" variant="ghost" size={36} iconSize={18} strokeWidth={2.2} accessibilityLabel="Close" onPress={onClose}
      style={{ position: 'absolute', right: 4, top: wide ? 8 : 6 }} />
  </SlideIn>
}

/** PlaceCard props for a trip-memory candidate (thumbnail from its first shared post, else the place's photo; area from the place's city). */
export function placeCardProps(candidate: Candidate, view: TripView): Omit<PlaceCardProps, 'onOpen' | 'onClose'> {
  const thumbnailUrl = candidate.sourceIds
    .map((id) => view.memory.sources.find((source) => source.id === id)?.sharedPost?.thumbnailUrl)
    .find((url): url is string => !!url) ?? candidate.photoUrl ?? null
  const area = candidate.place?.city ?? (candidate.state === 'unresolved' ? 'Needs details' : null)
  return { title: candidate.label, tags: candidate.tags, area, thumbnailUrl, votes: candidate.votes }
}
