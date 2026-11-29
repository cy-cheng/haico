import type { KeyValue } from './auth'

// Where the browser keeps what the app saves. expo-secure-store does not exist on web, so this maps the app's keys onto web storage:
//   - the session token and the last-opened trip survive a closed tab: localStorage;
//   - the PKCE verifier, state and the link waiting for a sign-in belong to one tab and one sign-in attempt: sessionStorage.
// Every read and write is wrapped, because storage throws in private windows or with site data blocked; a copy in memory keeps the
// current page working (it just is not remembered).

/** Keys that outlive the tab. Everything else stays in sessionStorage. */
const persistent = new Set(['waymark.session', 'waymark.lastTrip'])

export type WebStorages = { local: () => Storage | null; session: () => Storage | null }

export function createWebStore(storages: WebStorages): KeyValue {
  const memory = new Map<string, string>()
  const pick = (key: string) => {
    try { return persistent.has(key) ? storages.local() : storages.session() } catch { return null }
  }
  return {
    async get(key) {
      try {
        const stored = pick(key)?.getItem(key)
        if (stored != null) return stored
      } catch { /* blocked storage: fall through to memory */ }
      return memory.get(key) ?? null
    },
    async set(key, value) {
      memory.set(key, value)
      try { pick(key)?.setItem(key, value) } catch { /* private mode: kept in memory only */ }
    },
    async remove(key) {
      memory.delete(key)
      try { pick(key)?.removeItem(key) } catch { /* nothing stored */ }
    },
  }
}

/** The page's own storages, or null where the browser refuses them (accessing the property itself can throw). */
export const browserStorages: WebStorages = {
  local: () => { try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null } },
  session: () => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage } catch { return null } },
}
