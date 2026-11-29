import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { Button, common, font, Icon, p, StatusDot, stroke } from './primitives'

/**
 * "Offline · showing the copy from 2:32 PM": the trip on screen is the saved copy and cannot be changed until the server answers again.
 * It sits above the screen, in the same column as the other banners (the caller passes that column's style).
 */
export function OfflineBanner({ since, onRetry, retrying = false, style }: { since: string; onRetry?(): void; retrying?: boolean; style?: StyleProp<ViewStyle> }) {
  return <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[{ paddingTop: 8 }, style, { alignItems: 'stretch' }]}>
    <View style={{ borderRadius: 12, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card2, paddingVertical: 9, paddingHorizontal: 12, gap: 2 }}>
      <View style={[common.between, { gap: 8 }]}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <StatusDot color={p.idle} size={9} />
          <Text style={[font('body', 700), { flex: 1, fontSize: 13.5, lineHeight: 19, color: p.ink }]}>Offline · showing the copy from {since}</Text>
        </View>
        {!!onRetry && <Button label={retrying ? 'Trying…' : 'Try again'} kind="quiet" height={32} onPress={onRetry} disabled={retrying} />}
      </View>
      <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.soft, paddingLeft: 17 }]}>Read-only until you are back online: changes, chat and place search wait.</Text>
    </View>
  </View>
}

/**
 * "Archived · read only": shown on every tab of an archived trip. The organizer gets Unarchive. Same column and look as the offline banner.
 */
export function ArchivedBanner({ onUnarchive, busy = false, style }: { onUnarchive?(): void; busy?: boolean; style?: StyleProp<ViewStyle> }) {
  return <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[{ paddingTop: 8 }, style, { alignItems: 'stretch' }]}>
    <View style={{ borderRadius: 12, borderWidth: stroke, borderColor: p.ink, backgroundColor: p.card2, paddingVertical: 9, paddingHorizontal: 12, gap: 2 }}>
      <View style={[common.between, { gap: 8 }]}>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="blocked" size={16} color={p.ink} />
          <Text style={[font('body', 700), { flex: 1, fontSize: 13.5, lineHeight: 19, color: p.ink }]}>Archived · read only</Text>
        </View>
        {!!onUnarchive && <Button label="Unarchive" kind="quiet" height={32} onPress={onUnarchive} disabled={busy} accessibilityLabel="Unarchive this trip" />}
      </View>
      <Text style={[font('body', 400), { fontSize: 12.5, lineHeight: 17, color: p.soft, paddingLeft: 24 }]}>
        {onUnarchive ? 'Collecting has stopped and nothing can be changed. Unarchive to plan again.' : 'Collecting has stopped and nothing can be changed. The organizer can unarchive the trip.'}
      </Text>
    </View>
  </View>
}

/** "Times in Asia/Taipei", one quiet line for a phone whose clock is not the trip's. */
export function TimeZoneStrip({ note, style }: { note: string; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ paddingTop: 6, paddingBottom: 6 }, style]}>
    <Text accessibilityLabel={note} style={[font('body', 500), { fontSize: 12.5, color: p.soft }]}>{note}</Text>
  </View>
}
