import { Platform, useWindowDimensions } from 'react-native'

/** Window width (px) from which the web build switches to the wide-screen layout. Native apps never do. */
export const wideBreakpoint = 1024

/** Sidebar and docked panel widths for the wide layout. */
export const wide = { sidebar: 232, panel: 400, content: 880 } as const

/** True on web when the window is at least `wideBreakpoint` wide; always false on iOS and Android. */
export function useWide() {
  const { width } = useWindowDimensions()
  return Platform.OS === 'web' && width >= wideBreakpoint
}
