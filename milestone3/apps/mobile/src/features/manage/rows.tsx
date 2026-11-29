import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { font, p, stroke } from '../../ui/primitives'

export const card = { borderWidth: stroke, borderColor: p.ink, borderRadius: 14, backgroundColor: p.card, overflow: 'hidden' as const }

/** Basics row: 56px, muted label column on the left. */
export function Row({ label, last = false, top = false, children }: { label: string; last?: boolean; /** Align to the top, for rows that grow (a form field with a hint). */ top?: boolean; children: ReactNode }) {
  return <View style={{
    minHeight: 56, paddingVertical: 8, paddingHorizontal: 14, flexDirection: 'row', alignItems: top ? 'flex-start' : 'center', gap: 10,
    borderBottomWidth: last ? 0 : 1, borderColor: p.line,
  }}>
    <Text style={[font('body', 400), { width: 70, fontSize: 13, color: p.muted, paddingTop: top ? 14 : 0 }]}>{label}</Text>
    {children}
  </View>
}

/** A small rounded label: a role, a city, a pace word. */
export function Pill({ label, bg, border, color = p.ink, weight = 400, size = 13 }: {
  label: string; bg?: string; border?: string; color?: string; weight?: 400 | 700; size?: number;
}) {
  return <View style={{ paddingVertical: 2, paddingHorizontal: 10, borderRadius: 12, backgroundColor: bg, borderWidth: border ? 1 : 0, borderColor: border }}>
    <Text style={[font('body', weight), { fontSize: size, color, lineHeight: Math.round(size * 1.45) }]}>{label}</Text>
  </View>
}
