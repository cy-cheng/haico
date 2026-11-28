import type { ServerConfig } from '../config.js'

const idPattern = /^[A-Za-z0-9_.:-]{1,128}$/

export function validLinkId(id: string): boolean {
  return idPattern.test(id) && id !== '.' && id !== '..'
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

export const pageSecurityHeaders = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fbf8f3;--fg:#241f1a;--muted:#6b6258;--accent:#1f6f5c;--line:#e3dccf}
@media (prefers-color-scheme:dark){:root{--bg:#171512;--fg:#f1ece4;--muted:#a79d90;--accent:#5cc1a6;--line:#332e27}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:30rem;margin:0 auto;padding:2.5rem 1rem}
h1{font-size:1.5rem;margin:0 0 .5rem}h2{font-size:1rem;margin:2rem 0 .5rem}
p,li{color:var(--muted)}ol{padding-left:1.25rem}
a.button{display:block;text-align:center;background:var(--accent);color:var(--bg);text-decoration:none;font-weight:600;padding:.8rem 1rem;border-radius:.6rem;margin:1.25rem 0}
a{color:var(--accent)}code{background:var(--line);padding:.1rem .3rem;border-radius:.25rem}
</style></head><body><main>${body}</main></body></html>`
}

// What a Discord card link opens in a browser: a button for phones that have the app and install steps for those that do not.
export function openInAppPage(config: ServerConfig, target: { tripId: string; proposalId?: string; join: boolean }): string {
  const path = `trips/${encodeURIComponent(target.tripId)}` + (target.proposalId ? `/proposals/${encodeURIComponent(target.proposalId)}` : '')
  const deepLink = `waymark://${path}${target.join ? '?join=1' : ''}`
  const what = target.proposalId ? 'a proposed change to your trip' : target.join ? 'an invitation to join a trip' : 'your trip'
  const { androidInstallUrl, iosInstallUrl } = config.appLinks
  const link = (url: string | null, label: string) => url ? `<a href="${escapeHtml(url)}">${label}</a>` : label
  return page('Open in Waymark', `
<h1>Open in Waymark</h1>
<p>This link goes to ${what}. Waymark is a test build, so it is not in the App Store or Google Play.</p>
<a class="button" href="${escapeHtml(deepLink)}">Open in the app</a>
<h2>Do not have the app yet?</h2>
<ol>
<li><strong>Android.</strong> ${link(androidInstallUrl, 'Download the test APK')}${androidInstallUrl ? '' : ' (ask the trip organizer for the link)'}, open the file and allow installing from this source when asked.</li>
<li><strong>iPhone.</strong> ${link(iosInstallUrl, 'Open the install link')}${iosInstallUrl ? '' : ' (ask the trip organizer for the link)'} in Safari. Your iPhone must be registered with the team first. On iOS 16 and later, turn on Developer Mode in Settings, Privacy &amp; Security.</li>
<li>Come back to this page and tap <strong>Open in the app</strong>. Sign in with the Discord account that can read the trip’s channel.</li>
</ol>`)
}

export function appleAppSiteAssociation(config: ServerConfig) {
  const { appleTeamId, iosBundleId } = config.appLinks
  return {
    applinks: {
      details: [{
        appIDs: [`${appleTeamId ?? 'REPLACE_WITH_APPLE_TEAM_ID'}.${iosBundleId}`],
        components: [{ '/': '/trips/*' }],
      }],
    },
  }
}

export function assetLinks(config: ServerConfig) {
  const { androidPackage, androidFingerprints } = config.appLinks
  return [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app', package_name: androidPackage,
      sha256_cert_fingerprints: androidFingerprints.length ? androidFingerprints : ['REPLACE_WITH_SIGNING_CERT_SHA256_FINGERPRINT'],
    },
  }]
}

export function missingLinkSettings(config: ServerConfig): string[] {
  return [
    ...(config.appLinks.appleTeamId ? [] : ['APPLE_TEAM_ID']),
    ...(config.appLinks.androidFingerprints.length ? [] : ['WAYMARK_ANDROID_SHA256_FINGERPRINTS']),
  ]
}
