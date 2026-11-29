import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { Candidate } from '@waymark/contracts'
import { Button, CategoryChip, Icon, Meta, Mono, categoryOf, font, p, stroke } from '../../ui/primitives'

/**
 * Places that were removed from the trip, collapsed under a header ("Excluded · 2"). Each has Restore, which brings the place back as a
 * candidate (resolved if it has a place, else waiting for a match). Renders nothing when none are excluded.
 */
export function ExcludedList({ places, busy = false, onRestore, defaultOpen = false, boxed = false }: {
  places: readonly Candidate[]; busy?: boolean; onRestore?(candidate: Candidate): void; defaultOpen?: boolean
  /** Draw it as its own card (Trip memory) instead of a rule-topped section at the end of a list (Map). */ boxed?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  if (!places.length) return null
  const side = boxed ? 14 : 16
  return <View style={boxed ? { borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card, overflow: 'hidden' } : { borderTopWidth: 1, borderColor: p.line }}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Excluded places, ${places.length}`} onPress={() => setOpen(!open)}
      style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: side, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.7 : 1 })}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} color={p.muted} />
      <Text style={[font('body', 700), { flex: 1, fontSize: 14, color: p.soft }]}>Excluded</Text>
      <Mono size={13} color={p.soft}>{places.length}</Mono>
    </Pressable>
    {open && <View style={{ paddingBottom: 8 }}>
      {places.map((entry) => <View key={entry.id} style={{ minHeight: 56, paddingHorizontal: side, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={[font('body', 500), { fontSize: 14.5, color: p.muted, textDecorationLine: 'line-through' }]}>{entry.label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <CategoryChip category={categoryOf(entry.tags)} size="sm" />
            {!!entry.place?.city && <Meta numberOfLines={1}>{entry.place.city}</Meta>}
          </View>
        </View>
        {!!onRestore && <Button size="sm" label="Restore" accessibilityLabel={`Restore ${entry.label}`} disabled={busy} onPress={() => onRestore(entry)} />}
      </View>)}
    </View>}
  </View>
}
