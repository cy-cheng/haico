// Server settings read once from the environment. Handlers receive this object and never read process.env.
export type ServerConfig = {
  host: string
  port: number
  // Public HTTPS origin (no path). It is the OAuth redirect host, the base of every shared link and the Origin browsers may use.
  publicUrl: string
  // Extra browser Origins allowed by the CORS check, for example an Expo web preview.
  allowedOrigins: string[]
  // Accept loopback browser Origins (Expo web on this machine).
  allowLocalOrigins: boolean
  // Issue the in-memory demo tokens and skip Discord channel checks. For local preview and tests only.
  devSessions: boolean
  // `personaBots`: Discord user IDs of extra bot accounts whose messages count as members' (test guilds only, see discord/README.md).
  discord: { clientId: string | null; clientSecret: string | null; botToken: string | null; personaBots?: string[] }
  // A directory with the Expo web export (index.html, _expo/, assets/). When set, the server also serves the web app from the public origin.
  webDir: string | null
  // HMAC key for signed calendar links. Null means the server keeps a random one in SQLite.
  signingSecret: string | null
  appLinks: {
    appleTeamId: string | null
    iosBundleId: string
    androidPackage: string
    androidFingerprints: string[]
    androidInstallUrl: string | null
    iosInstallUrl: string | null
  }
}

type Env = Record<string, string | undefined>

const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

function text(env: Env, name: string): string | null {
  const value = env[name]?.trim()
  return value ? value : null
}

function list(env: Env, name: string): string[] {
  return (text(env, name) ?? '').split(',').map(item => item.trim()).filter(Boolean)
}

function flag(env: Env, name: string): boolean | null {
  const value = text(env, name)
  if (value === null) return null
  if (['1', 'true', 'yes'].includes(value.toLowerCase())) return true
  if (['0', 'false', 'no'].includes(value.toLowerCase())) return false
  throw new Error(name + ' must be 1 or 0.')
}

function origin(value: string, name: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(name + ' must be an origin such as https://waymark.example.com.')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(name + ' must be an http(s) origin without credentials, path, query or fragment.')
  }
  return url.origin
}

function personaBots(env: Env): string[] {
  const ids = list(env, 'WAYMARK_TEST_PERSONA_BOTS')
  for (const id of ids) if (!/^\d{1,25}$/.test(id)) throw new Error('WAYMARK_TEST_PERSONA_BOTS needs comma-separated Discord user IDs (digits only).')
  return [...new Set(ids)]
}

export function loadConfig(env: Env = process.env): ServerConfig {
  const host = text(env, 'WAYMARK_HOST') ?? '127.0.0.1'
  // PORT is the name hosting platforms inject.
  const rawPort = text(env, 'WAYMARK_PORT') ?? text(env, 'PORT') ?? '3000'
  const port = /^\d{1,5}$/.test(rawPort) ? Number(rawPort) : NaN
  if (!Number.isInteger(port) || port > 65535) throw new Error('WAYMARK_PORT must be a port number from 0 to 65535.')
  const configuredUrl = text(env, 'WAYMARK_PUBLIC_URL')
  const local = loopback.has(host) && !configuredUrl
  const bound = ['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host === '::1' ? '[::1]' : host
  const publicUrl = origin(configuredUrl ?? `http://${bound}:${port}`, 'WAYMARK_PUBLIC_URL')
  const fingerprints = list(env, 'WAYMARK_ANDROID_SHA256_FINGERPRINTS').map(item => item.toUpperCase())
  for (const fingerprint of fingerprints) {
    if (!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint)) {
      throw new Error('WAYMARK_ANDROID_SHA256_FINGERPRINTS needs colon-separated SHA-256 fingerprints.')
    }
  }
  return {
    host, port, publicUrl,
    allowedOrigins: list(env, 'WAYMARK_ALLOWED_ORIGINS').map(item => origin(item, 'WAYMARK_ALLOWED_ORIGINS')),
    allowLocalOrigins: local,
    // Demo tokens default on only for a loopback server with no public URL. A public host must opt in explicitly.
    devSessions: flag(env, 'WAYMARK_DEV_SESSIONS') ?? local,
    discord: {
      clientId: text(env, 'DISCORD_CLIENT_ID'), clientSecret: text(env, 'DISCORD_CLIENT_SECRET'),
      botToken: text(env, 'DISCORD_BOT_TOKEN'), personaBots: personaBots(env),
    },
    webDir: text(env, 'WAYMARK_WEB_DIR'),
    signingSecret: text(env, 'WAYMARK_SIGNING_SECRET'),
    appLinks: {
      appleTeamId: text(env, 'APPLE_TEAM_ID'),
      iosBundleId: text(env, 'WAYMARK_IOS_BUNDLE_ID') ?? 'org.waymark.trip',
      androidPackage: text(env, 'WAYMARK_ANDROID_PACKAGE') ?? 'org.waymark.trip',
      androidFingerprints: fingerprints,
      androidInstallUrl: text(env, 'WAYMARK_ANDROID_INSTALL_URL'),
      iosInstallUrl: text(env, 'WAYMARK_IOS_INSTALL_URL'),
    },
  }
}

export function localConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return { ...loadConfig({}), ...overrides }
}
