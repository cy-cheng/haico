import { Platform } from 'react-native'
import { Directory, File, Paths } from 'expo-file-system'
import type { CacheStorage } from './offline'
import { webCacheStorage } from './offline'

// Where the offline copy (offline.ts) lives: JSON files under the app's document directory on a phone, localStorage on the web. Both
// are removed on sign-out. Names the cache uses are letters, digits, `-` and `_` only, so they are safe as file names.

/** JSON files in `<documents>/waymark-cache/`. */
export function fileCacheStorage(): CacheStorage {
  const folder = () => new Directory(Paths.document, 'waymark-cache')
  const file = (name: string) => new File(folder(), `${name}.json`)
  return {
    read: async (name) => {
      try { const entry = file(name); return entry.exists ? await entry.text() : null } catch { return null }
    },
    write: async (name, text) => {
      const directory = folder()
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true })
      const entry = file(name)
      if (!entry.exists) entry.create()
      entry.write(text)
    },
    remove: async (name) => { try { const entry = file(name); if (entry.exists) entry.delete() } catch { /* nothing saved */ } },
    clear: async () => { try { const directory = folder(); if (directory.exists) directory.delete() } catch { /* nothing saved */ } },
  }
}

export const deviceCacheStorage: CacheStorage = Platform.OS === 'web' ? webCacheStorage() : fileCacheStorage()
