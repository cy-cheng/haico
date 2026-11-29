import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../config.js'
import { testConfig, testServer } from './test-support.js'

const fingerprint = Array.from({ length: 32 }, (_, i) => (i * 7 % 256).toString(16).padStart(2, '0').toUpperCase()).join(':')

test('a trip link opens an install page with an open-in-app button for the same trip', async t => {
  const api = testServer(t, { config: testConfig({ appLinks: {
    ...testConfig().appLinks, androidInstallUrl: 'https://downloads.example.test/waymark.apk', iosInstallUrl: 'https://install.example.test/ios',
  } }) })
  const page = await api.app.inject({ url: '/trips/taipei-1' })
  assert.equal(page.statusCode, 200)
  assert.match(page.headers['content-type'] as string, /^text\/html/)
  assert.match(page.headers['content-security-policy'] as string, /default-src 'none'/)
  assert.match(page.body, /href="waymark:\/\/trips\/taipei-1"/)
  assert.match(page.body, /href="https:\/\/downloads\.example\.test\/waymark\.apk"/)
  assert.match(page.body, /href="https:\/\/install\.example\.test\/ios"/)
  assert.match(page.body, /Developer Mode/)

  const proposal = await api.app.inject({ url: '/trips/taipei-1/proposals/p7' })
  assert.match(proposal.body, /href="waymark:\/\/trips\/taipei-1\/proposals\/p7"/)
  const invite = await api.app.inject({ url: '/trips/taipei-1?join=1' })
  assert.match(invite.body, /href="waymark:\/\/trips\/taipei-1\?join=1"/)
  assert.doesNotMatch((await api.app.inject({ url: '/trips/taipei-1?join=0&x=1' })).body, /join=1/)
  // The page needs no session and reveals nothing: an unknown trip gets the same page.
  assert.equal((await api.app.inject({ url: '/trips/does-not-exist' })).statusCode, 200)

  for (const url of ['/trips/..', '/trips/a%20b', '/trips/a%3Cb', '/trips/' + 'x'.repeat(129), '/trips/a/proposals/..', '/trips/a/proposals/b%2Fc']) {
    assert.equal((await api.app.inject({ url })).statusCode, 404, url)
  }
  const escaped = await api.app.inject({ url: '/trips/a%22onmouseover%3D1' })
  assert.equal(escaped.statusCode, 404)
})

test('the create-trip link opens an install page that carries the guild and channel into the app', async t => {
  const api = testServer(t, { config: testConfig({ appLinks: { ...testConfig().appLinks, androidInstallUrl: 'https://downloads.example.test/waymark.apk' } }) })
  const page = await api.app.inject({ url: '/trips/new?guild=600000000000000001&channel=700000000000000002' })
  assert.equal(page.statusCode, 200)
  assert.match(page.headers['content-type'] as string, /^text\/html/)
  assert.match(page.headers['content-security-policy'] as string, /default-src 'none'/)
  assert.match(page.body, /href="waymark:\/\/trips\/new\?guild=600000000000000001&amp;channel=700000000000000002"/)
  assert.match(page.body, /new trip form/)
  assert.match(page.body, /href="https:\/\/downloads\.example\.test\/waymark\.apk"/)
  // The guild is optional, the channel is not, and nothing else gets through.
  assert.match((await api.app.inject({ url: '/trips/new?channel=c-1' })).body, /href="waymark:\/\/trips\/new\?channel=c-1"/)
  for (const url of [
    '/trips/new', '/trips/new?guild=1', '/trips/new?channel=', '/trips/new?channel=a%20b', '/trips/new?channel=a%3Cb', `/trips/new?channel=${'x'.repeat(65)}`,
    '/trips/new?guild=a%22b&channel=1', '/trips/new?channel=1&channel=2', '/trips/new?guild=1&guild=2&channel=1',
  ]) assert.equal((await api.app.inject({ url })).statusCode, 404, url)
  const injected = await api.app.inject({ url: '/trips/new?channel=1&x=%22onmouseover%3D1' })
  assert.doesNotMatch(injected.body, /onmouseover/)
})

test('"new" is the create page and never a trip ID', async t => {
  const api = testServer(t)
  for (const url of ['/trips/new/proposals/p1', '/trips/new/', '/trips/new?join=1']) assert.equal((await api.app.inject({ url })).statusCode, 404, url)
  // The page for a real trip named like its neighbours still works.
  assert.equal((await api.app.inject({ url: '/trips/newark' })).statusCode, 200)
  assert.equal((await api.app.inject({ url: '/trips/taipei-1/proposals/new' })).statusCode, 404)
})

test('without install URLs the page tells testers to ask the organizer', async t => {
  const api = testServer(t)
  const page = await api.app.inject({ url: '/trips/taipei-1' })
  assert.match(page.body, /ask the trip organizer/)
  assert.doesNotMatch(page.body, /<a href="undefined|href="null/)
})

test('every link the server hands out can be read by the mobile app', async t => {
  const api = testServer(t)
  for (const path of ['/trips/taipei', '/trips/taipei/proposals/p7', '/trips/taipei?join=1', '/trips/3c9d5a0e-1b2f-4f6e-8a77-0123456789ab/proposals/p-1']) {
    assert.equal((await api.app.inject({ url: path })).statusCode, 200, path)
    // The path rule in apps/mobile/src/platform/destination.ts, applied to our HTTPS and waymark:// forms.
    const url = new URL('https://waymark.example.test' + path)
    assert.match(url.pathname, /^\/trips\/([^/]+)(?:\/proposals\/([^/]+))?\/?$/)
    assert.ok(['', '?join=1'].includes(url.search))
    const button = /href="(waymark:[^"]+)"/.exec((await api.app.inject({ url: path })).body)![1]
    assert.equal(button, 'waymark://' + path.slice(1))
  }
})

test('the app-link files are generated from the environment', async t => {
  const api = testServer(t, { config: loadConfig({
    WAYMARK_PUBLIC_URL: 'https://waymark.example.test', APPLE_TEAM_ID: 'ABCDE12345', WAYMARK_IOS_BUNDLE_ID: 'org.waymark.trip',
    WAYMARK_ANDROID_PACKAGE: 'org.waymark.trip', WAYMARK_ANDROID_SHA256_FINGERPRINTS: fingerprint.toLowerCase(),
  }) })
  const apple = await api.app.inject({ url: '/.well-known/apple-app-site-association' })
  assert.equal(apple.statusCode, 200)
  assert.match(apple.headers['content-type'] as string, /^application\/json/)
  assert.deepEqual(apple.json(), { applinks: { details: [{ appIDs: ['ABCDE12345.org.waymark.trip'], components: [{ '/': '/trips/*' }] }] } })
  const android = await api.app.inject({ url: '/.well-known/assetlinks.json' })
  assert.deepEqual(android.json(), [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'org.waymark.trip', sha256_cert_fingerprints: [fingerprint] },
  }])
  assert.equal(apple.headers['set-cookie'], undefined)
})

test('the app-link files carry visible placeholders until team ID and fingerprint are set', async t => {
  const api = testServer(t)
  const apple = (await api.app.inject({ url: '/.well-known/apple-app-site-association' })).json()
  assert.deepEqual(apple.applinks.details[0].appIDs, ['REPLACE_WITH_APPLE_TEAM_ID.org.waymark.trip'])
  const android = (await api.app.inject({ url: '/.well-known/assetlinks.json' })).json()
  assert.deepEqual(android[0].target.sha256_cert_fingerprints, ['REPLACE_WITH_SIGNING_CERT_SHA256_FINGERPRINT'])
})

test('the browser Origin check accepts the public origin and listed origins, and refuses the rest', async t => {
  const api = testServer(t, { config: testConfig({ allowedOrigins: ['https://preview.example.test'] }) })
  const read = (origin?: string) => api.app.inject({ url: '/health', headers: origin ? { origin } : {} })
  assert.equal((await read()).statusCode, 200, 'native apps send no Origin')
  const same = await read('https://waymark.example.test')
  assert.equal(same.statusCode, 200)
  assert.equal(same.headers['access-control-allow-origin'], 'https://waymark.example.test')
  assert.equal((await read('https://preview.example.test')).statusCode, 200)
  for (const origin of ['https://evil.example.test', 'http://waymark.example.test', 'http://localhost:8081', 'null']) {
    const refused = await read(origin)
    assert.equal(refused.statusCode, 403, origin)
    assert.equal(refused.json().error.code, 'FORBIDDEN')
  }
  const preflight = await api.app.inject({ method: 'OPTIONS', url: '/api/v1/trips', headers: { origin: 'https://waymark.example.test' } })
  assert.equal(preflight.statusCode, 204)
  assert.match(String(preflight.headers['access-control-allow-headers']), /Idempotency-Key/)

  const local = testServer(t, { config: loadConfig({}) })
  assert.equal((await local.app.inject({ url: '/health', headers: { origin: 'http://localhost:8081' } })).statusCode, 200)
  assert.equal((await local.app.inject({ url: '/health', headers: { origin: 'https://evil.example.test' } })).statusCode, 403)
})

test('configuration keeps the local defaults, reads host and port, and defaults demo tokens off for a public host', () => {
  const local = loadConfig({})
  assert.deepEqual([local.host, local.port, local.publicUrl, local.devSessions, local.allowLocalOrigins], ['127.0.0.1', 3000, 'http://127.0.0.1:3000', true, true])
  const hosted = loadConfig({ WAYMARK_HOST: '0.0.0.0', PORT: '8080', WAYMARK_PUBLIC_URL: 'https://waymark.example.test' })
  assert.deepEqual([hosted.host, hosted.port, hosted.publicUrl, hosted.devSessions, hosted.allowLocalOrigins], ['0.0.0.0', 8080, 'https://waymark.example.test', false, false])
  assert.equal(loadConfig({ WAYMARK_PORT: '9000', PORT: '8080' }).port, 9000)
  assert.equal(loadConfig({ WAYMARK_HOST: '0.0.0.0', WAYMARK_DEV_SESSIONS: '1' }).devSessions, true)
  assert.equal(loadConfig({ WAYMARK_PUBLIC_URL: 'https://x.example.test/', WAYMARK_DEV_SESSIONS: '0' }).devSessions, false)
  for (const env of [
    { WAYMARK_PORT: 'abc' }, { WAYMARK_PORT: '70000' }, { WAYMARK_PUBLIC_URL: 'https://x.example.test/path' }, { WAYMARK_PUBLIC_URL: 'nonsense' },
    { WAYMARK_ANDROID_SHA256_FINGERPRINTS: 'AA:BB' }, { WAYMARK_DEV_SESSIONS: 'maybe' }, { WAYMARK_ALLOWED_ORIGINS: 'https://x.example.test/a' },
  ]) {
    assert.throws(() => loadConfig(env), Error, JSON.stringify(env))
  }
})

test('health, unknown routes and malformed bodies keep their JSON answers', async t => {
  const api = testServer(t)
  assert.deepEqual((await api.app.inject({ url: '/health' })).json(), { status: 'ok' })
  assert.equal((await api.app.inject({ url: '/nothing' })).json().error.code, 'NOT_FOUND')
  const bad = await api.app.inject({ method: 'POST', url: '/api/v1/auth/mobile/exchange', headers: { 'content-type': 'application/json' }, payload: '{nope' })
  assert.equal(bad.statusCode, 400)
  assert.equal(bad.json().error.code, 'INVALID_INPUT')
  const empty = await api.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { 'content-type': 'application/json' } })
  assert.equal(empty.statusCode, 401, 'an empty JSON body is read as no body')
})
