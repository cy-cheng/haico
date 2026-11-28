import type { ConfigContext, ExpoConfig } from 'expo/config'

// app.json holds the fixed settings. This file adds what depends on where the server is hosted: the HTTPS domain that opens
// trip links in the app. Set EXPO_PUBLIC_WAYMARK_URL (for example https://waymark.example.com) when you build. Without it the
// app is still reachable through waymark:// links, but https links open the browser.
export default ({ config }: ConfigContext): ExpoConfig => {
  const raw = process.env.EXPO_PUBLIC_WAYMARK_URL?.trim()
  let host: string | null = null
  if (raw) {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw new Error('EXPO_PUBLIC_WAYMARK_URL must be an https origin such as https://waymark.example.com.')
    }
    host = url.host
  }
  return {
    ...config,
    name: config.name ?? 'Waymark',
    slug: config.slug ?? 'waymark',
    ios: {
      ...config.ios,
      // Apple fetches https://<host>/.well-known/apple-app-site-association (served by the Waymark server, APPLE_TEAM_ID).
      ...(host && { associatedDomains: ['applinks:' + host] }),
    },
    android: {
      ...config.android,
      // Android verifies https://<host>/.well-known/assetlinks.json (served by the Waymark server, WAYMARK_ANDROID_SHA256_FINGERPRINTS).
      ...(host && { intentFilters: [{
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host, pathPrefix: '/trips' }],
        category: ['BROWSABLE', 'DEFAULT'],
      }] }),
    },
  }
}
