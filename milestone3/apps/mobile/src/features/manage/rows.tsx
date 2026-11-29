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
