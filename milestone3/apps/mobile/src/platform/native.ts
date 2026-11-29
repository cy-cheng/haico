import { Platform } from 'react-native'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import type { Entropy, KeyValue, LoginDeps } from './auth'
import { sha256 } from './sha256'
import { browserStorages, createWebStore } from './webstore'

// The phone side of auth.ts: Keychain or Keystore through expo-secure-store, and expo-crypto for random bytes and SHA-256.
// Web has no secure store: see webstore.ts (the session in localStorage, the sign-in attempt in sessionStorage).

const memory = new Map<string, string>()
const webStore = createWebStore(browserStorages)

const phoneStore: KeyValue = {
  async get(key) {
    try { return await SecureStore.getItemAsync(key) } catch { return memory.get(key) ?? null }
  },
  async set(key, value) {
    try { await SecureStore.setItemAsync(key, value); memory.delete(key) } catch { memory.set(key, value) }
  },
  async remove(key) {
    memory.delete(key)
    try { await SecureStore.deleteItemAsync(key) } catch { /* nothing stored */ }
  },
}

export const deviceStore: KeyValue = Platform.OS === 'web' ? webStore : phoneStore

export const deviceEntropy: Entropy = {
  randomBytes: (count) => Crypto.getRandomBytes(count),
  sha256: async (data) => {
    // crypto.subtle only exists on https pages and localhost; a web build on plain http over a private network hashes in script instead.
    if (Platform.OS === 'web' && !globalThis.crypto?.subtle) return sha256(data)
    return new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as BufferSource))
  },
}

const pageOrigin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : undefined

export const loginDeps: LoginDeps = {
  store: deviceStore,
  entropy: deviceEntropy,
  ...(pageOrigin && { webOrigin: pageOrigin }),
  openAuth: (url, redirect) => WebBrowser.openAuthSessionAsync(url, redirect),
}
