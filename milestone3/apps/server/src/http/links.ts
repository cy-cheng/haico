import type { ServerConfig } from '../config.js'

const idPattern = /^[A-Za-z0-9_.:-]{1,128}$/

// `/trips/new` is the create-trip page, so "new" is never a trip ID: it cannot be opened, joined or reached as a proposal path.
export const newTripSegment = 'new'

export function validLinkId(id: string): boolean {
  return idPattern.test(id) && id !== '.' && id !== '..' && id !== newTripSegment
}

// Discord channel and guild IDs in a create-trip link. Same alphabet the create route accepts for a channel.
const discordIdPattern = /^[A-Za-z0-9_-]{1,64}$/
export const validDiscordId = (id: string) => discordIdPattern.test(id)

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

// The query of a create-trip link, in the order the app and the bot both write it: guild (optional), then channel.
export function newTripQuery(target: { guildId?: string; channelId: string }): string {
  return (target.guildId ? `guild=${encodeURIComponent(target.guildId)}&` : '') + `channel=${encodeURIComponent(target.channelId)}`
}

// What a Discord card link opens in a browser: a button for phones that have the app and install steps for those that do not.
// A join link carries the trip's invite token: `/trips/{t}?join=1&invite={token}`, the same query in the `waymark://` form. A link from before
// invites (no token) keeps `join=1`, so the app tries to join and tells the person the link is no longer valid.
export function joinQuery(invite?: string): string {
  return 'join=1' + (invite ? `&invite=${encodeURIComponent(invite)}` : '')
}

export function openInAppPage(config: ServerConfig, target: { tripId: string; proposalId?: string; join: boolean; invite?: string }, webApp = false): string {
  const path = `trips/${encodeURIComponent(target.tripId)}` + (target.proposalId ? `/proposals/${encodeURIComponent(target.proposalId)}` : '')
  const what = target.proposalId ? 'a proposed change to your trip' : target.join ? 'an invitation to join a trip' : 'your trip'
  const query = target.join ? joinQuery(target.invite) : ''
  const web = webApp ? `${config.publicUrl}/${path}?${query ? query + '&' : ''}web=1` : undefined
  return installPage(config, `waymark://${path}${query ? '?' + query : ''}`, what, 'the trip’s channel', web)
}

// What the "create the trip in the app" link opens: the same page, with the Discord channel carried into the app.
export function newTripPage(config: ServerConfig, target: { guildId?: string; channelId: string }, webApp = false): string {
  const web = webApp ? `${config.publicUrl}/trips/new?${newTripQuery(target)}&web=1` : undefined
  return installPage(config, `waymark://trips/new?${newTripQuery(target)}`, 'the new trip form for your Discord channel', 'the channel', web)
}

// `webUrl` is set when this server also serves the web app: the page then offers the browser as well.
function installPage(config: ServerConfig, deepLink: string, what: string, channel: string, webUrl?: string): string {
  const { androidInstallUrl, iosInstallUrl } = config.appLinks
  const link = (url: string | null, label: string) => url ? `<a href="${escapeHtml(url)}">${label}</a>` : label
  return page('Open in Waymark', `
<h1>Open in Waymark</h1>
<p>This link goes to ${what}. Waymark is a test build, so it is not in the App Store or Google Play.</p>
<a class="button" href="${escapeHtml(deepLink)}">Open in the app</a>${webUrl ? `
<p>Or <a href="${escapeHtml(webUrl)}">continue in your browser</a> and sign in with Discord there.</p>` : ''}
<h2>Do not have the app yet?</h2>
<ol>
<li><strong>Android.</strong> ${link(androidInstallUrl, 'Download the test APK')}${androidInstallUrl ? '' : ' (ask the trip organizer for the link)'}, open the file and allow installing from this source when asked.</li>
<li><strong>iPhone.</strong> ${link(iosInstallUrl, 'Open the install link')}${iosInstallUrl ? '' : ' (ask the trip organizer for the link)'} in Safari. Your iPhone must be registered with the team first. On iOS 16 and later, turn on Developer Mode in Settings, Privacy &amp; Security.</li>
<li>Come back to this page and tap <strong>Open in the app</strong>. Sign in with the Discord account that can read ${channel}.</li>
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
