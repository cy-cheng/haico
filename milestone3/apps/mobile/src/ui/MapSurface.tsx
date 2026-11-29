// Metro never loads this file: the web build uses MapSurface.web.tsx and the iOS/Android builds MapSurface.native.tsx.
// It exists so TypeScript (and tools that do not know platform extensions) can resolve `./MapSurface`.
export { MapSurface } from './MapSurface.native'
