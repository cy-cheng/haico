/** Pressable state on react-native-web: `hovered` and `focused` exist there (and are undefined on native). */
export type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean }
