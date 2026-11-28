import { Platform, type TextStyle } from 'react-native'
import { useFonts } from 'expo-font'
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold'
import { Fraunces_700Bold } from '@expo-google-fonts/fraunces/700Bold'
import { NotoSans_400Regular } from '@expo-google-fonts/noto-sans/400Regular'
import { NotoSans_500Medium } from '@expo-google-fonts/noto-sans/500Medium'
import { NotoSans_700Bold } from '@expo-google-fonts/noto-sans/700Bold'
import { IBMPlexMono_400Regular } from '@expo-google-fonts/ibm-plex-mono/400Regular'
import { IBMPlexMono_500Medium } from '@expo-google-fonts/ibm-plex-mono/500Medium'
import { fontFamilies } from './tokens'

const files = {
  [fontFamilies.title[600]]: Fraunces_600SemiBold,
  [fontFamilies.title[700]]: Fraunces_700Bold,
  [fontFamilies.body[400]]: NotoSans_400Regular,
  [fontFamilies.body[500]]: NotoSans_500Medium,
  [fontFamilies.body[700]]: NotoSans_700Bold,
  [fontFamilies.mono[400]]: IBMPlexMono_400Regular,
  [fontFamilies.mono[500]]: IBMPlexMono_500Medium,
}

/** Loads the bundled design fonts. Ready is also true after a load error, so the app falls back to system fonts. */
export function useWaymarkFonts() {
  const [loaded, error] = useFonts(files)
  return loaded || !!error
}

export type FontKind = keyof typeof fontFamilies
export type TitleWeight = keyof typeof fontFamilies.title
export type BodyWeight = keyof typeof fontFamilies.body
export type MonoWeight = keyof typeof fontFamilies.mono

const fallback: Record<FontKind, string> = {
  title: 'Georgia, "Noto Serif", serif',
  body: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'ui-monospace, Menlo, monospace',
}

/**
 * Text style for a design font. Each weight is its own family, so do not combine this with fontWeight
 * (Android and web would synthesise a second, heavier bold).
 */
export function font(kind: 'title', weight?: TitleWeight): TextStyle
export function font(kind: 'body', weight?: BodyWeight): TextStyle
export function font(kind: 'mono', weight?: MonoWeight): TextStyle
export function font(kind: FontKind, weight?: number): TextStyle {
  const table = fontFamilies[kind] as Record<number, string>
  const family = table[weight ?? (kind === 'title' ? 700 : kind === 'mono' ? 500 : 400)] ?? Object.values(table)[0]
  return { fontFamily: Platform.OS === 'web' ? `${family}, ${fallback[kind]}` : family }
}
