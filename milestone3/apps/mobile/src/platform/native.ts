import { Platform } from 'react-native'
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import * as WebBrowser from 'expo-web-browser'
import type { Entropy, KeyValue, LoginDeps } from './auth'

// The phone side of auth.ts: Keychain or Keystore through expo-secure-store, and expo-crypto for random bytes and SHA-256.
// Web has no secure store. It uses sessionStorage (gone when the tab closes) and falls back to memory.

const memory = new Map<string, string>()

function webStorage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

export const deviceStore: KeyValue = {
  async get(key) {
    if (Platform.OS === 'web') {
      try { return webStorage()?.getItem(key) ?? memory.get(key) ?? null } catch { return memory.get(key) ?? null }
    }
    try { return await SecureStore.getItemAsync(key) } catch { return memory.get(key) ?? null }
  },
  async set(key, value) {
    if (Platform.OS === 'web') {
      try { webStorage()?.setItem(key, value) } catch { /* private mode: keep it in memory */ }
      memory.set(key, value)
      return
    }
    try { await SecureStore.setItemAsync(key, value); memory.delete(key) } catch { memory.set(key, value) }
  },
  async remove(key) {
    memory.delete(key)
    if (Platform.OS === 'web') {
      try { webStorage()?.removeItem(key) } catch { /* nothing stored */ }
      return
    }
    try { await SecureStore.deleteItemAsync(key) } catch { /* nothing stored */ }
  },
}

export const deviceEntropy: Entropy = {
  randomBytes: (count) => Crypto.getRandomBytes(count),
  sha256: async (data) => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data as BufferSource)),
}

export const loginDeps: LoginDeps = {
  store: deviceStore,
  entropy: deviceEntropy,
  openAuth: (url, redirect) => WebBrowser.openAuthSessionAsync(url, redirect),
}
