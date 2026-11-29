import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { loadConfig } from '../config.js'
import { testConfig, testServer } from './test-support.js'

// A stand-in for `expo export --platform web`: index.html, a hashed bundle, assets and a file outside the web directory.
function webExport(t: TestContext) {
  const parent = mkdtempSync(join(tmpdir(), 'waymark-web-'))
  const dir = join(parent, 'web')
  for (const folder of ['_expo/static/js/web', 'assets/fonts']) mkdirSync(join(dir, folder), { recursive: true })
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body><div id="root"></div><script src="/_expo/static/js/web/entry-abc123.js"></script></body></html>')
  writeFileSync(join(dir, '_expo/static/js/web/entry-abc123.js'), 'console.log("waymark web")')
  writeFileSync(join(dir, 'assets/fonts/Inter.ttf'), Buffer.from([0, 1, 0, 0]))
  writeFileSync(join(dir, 'assets/logo.png'), Buffer.from([137, 80, 78, 71]))
  writeFileSync(join(dir, 'favicon.ico'), Buffer.from([0, 0, 1, 0]))
  writeFileSync(join(dir, 'metadata.json'), '{"version":1}')
  writeFileSync(join(parent, 'secret.txt'), 'TOP SECRET')
  const api = testServer(t, { config: testConfig({ webDir: dir }) })
  return { ...api, dir }
}

test('with WAYMARK_WEB_DIR set the server serves the export with content types and cache headers', async t => {
  const api = webExport(t)
  const index = await api.app.inject({ url: '/' })
  assert.equal(index.statusCode, 200)
  assert.equal(index.headers['content-type'], 'text/html; charset=utf-8')
  assert.equal(index.headers['cache-control'], 'no-cache', 'index.html is revalidated so a new export is picked up')
  assert.equal(index.headers['x-content-type-options'], 'nosniff')
  assert.match(index.body, /id="root"/)

  const bundle = await api.app.inject({ url: '/_expo/static/js/web/entry-abc123.js' })
  assert.equal(bundle.headers['content-type'], 'text/javascript; charset=utf-8')
  assert.equal(bundle.headers['cache-control'], 'public, max-age=31536000, immutable')
  assert.equal(bundle.body, 'console.log("waymark web")')
  const types: Record<string, string> = { '/assets/fonts/Inter.ttf': 'font/ttf', '/assets/logo.png': 'image/png', '/favicon.ico': 'image/x-icon', '/metadata.json': 'application/json; charset=utf-8' }
  for (const [url, type] of Object.entries(types)) assert.equal((await api.app.inject({ url })).headers['content-type'], type, url)
  assert.equal((await api.app.inject({ url: '/favicon.ico' })).headers['cache-control'], 'no-cache')

  // A file the browser already has answers 304.
  const etag = String(bundle.headers.etag)
  const cached = await api.app.inject({ url: '/_expo/static/js/web/entry-abc123.js', headers: { 'if-none-match': etag } })
  assert.equal(cached.statusCode, 304)
  assert.equal(cached.body, '')
  const head = await api.app.inject({ method: 'HEAD', url: '/_expo/static/js/web/entry-abc123.js' })
  assert.equal(head.statusCode, 200)
  assert.equal(head.headers['content-length'], '26')
  assert.equal(head.body, '')
})

test('routes of the web app fall back to index.html, a missing file is a 404, and the server’s own paths keep winning', async t => {
  const api = webExport(t)
  for (const url of ['/auth/callback?state=abc&code=def', '/settings/profile', '/trips/abc/map', '/trips/abc/proposals/p7/extra']) {
    const response = await api.app.inject({ url })
    assert.equal(response.statusCode, 200, url)
    assert.match(response.body, /id="root"/, url)
  }
  const missing = await api.app.inject({ url: '/assets/missing.png' })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'NOT_FOUND')
  assert.equal((await api.app.inject({ url: '/nope.js' })).statusCode, 404)
  // Only GET and HEAD: anything else is the API's JSON 404.
  assert.equal((await api.app.inject({ method: 'POST', url: '/auth/callback' })).json().error.code, 'NOT_FOUND')

  // The API, the health check, the well-known files and signed calendar links are never answered with the web app.
  assert.deepEqual((await api.app.inject({ url: '/health' })).json(), { status: 'ok' })
  const caps = await api.app.inject({ url: '/api/v1/capabilities' })
  assert.equal(caps.headers['cache-control'], 'no-store')
  assert.equal(typeof caps.json().planner, 'boolean')
  for (const url of ['/api/v1/nope', '/api/nope', '/api', '/health/x', '/.well-known/nothing', '/calendar']) {
    const response = await api.app.inject({ url })
    assert.equal(response.statusCode, 404, url)
    assert.equal(response.json().error.code, 'NOT_FOUND', url)
  }
  assert.equal((await api.app.inject({ url: '/.well-known/assetlinks.json' })).statusCode, 200)
  assert.equal((await api.app.inject({ url: '/calendar/t.ics' })).statusCode, 401)
  assert.equal((await api.app.inject({ url: '/api/v1/me' })).statusCode, 401)
})

test('a trip link page still wins; the web app takes the same path only when asked with web=1', async t => {
  const api = webExport(t)
  const page = await api.app.inject({ url: '/trips/abc?join=1' })
  assert.equal(page.statusCode, 200)
  assert.match(page.body, /Open in the app/)
  assert.match(page.body, /href="https:\/\/waymark\.example\.test\/trips\/abc\?join=1&amp;web=1"/)
  assert.match(String(page.headers['content-security-policy']), /default-src 'none'/)
  const web = await api.app.inject({ url: '/trips/abc?join=1&web=1' })
  assert.match(web.body, /id="root"/)
  assert.equal(web.headers['content-security-policy'], undefined)
  const proposal = await api.app.inject({ url: '/trips/abc/proposals/p7' })
  assert.match(proposal.body, /waymark:\/\/trips\/abc\/proposals\/p7/)
  assert.match((await api.app.inject({ url: '/trips/abc/proposals/p7?web=1' })).body, /id="root"/)
  const create = await api.app.inject({ url: '/trips/new?guild=1&channel=2' })
  assert.match(create.body, /waymark:\/\/trips\/new\?guild=1&amp;channel=2|waymark:\/\/trips\/new\?guild=1&channel=2/)
  assert.match(create.body, /continue in your browser/)
  assert.match((await api.app.inject({ url: '/trips/new?guild=1&channel=2&web=1' })).body, /id="root"/)
})

test('a request cannot read outside the web directory', async t => {
  const api = webExport(t)
  for (const url of ['/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/..%5csecret.txt', '/%00', '/assets/%2e%2e/%2e%2e/secret.txt',
    '/assets/fonts/../../../secret.txt', '/%252e%252e/secret.txt']) {
    const response = await api.app.inject({ url })
    assert.ok(!response.body.includes('TOP SECRET'), url)
    assert.notEqual(response.statusCode, 500, url)
  }
  // A directory serves its index.html if it has one, and is a route of the app otherwise.
  assert.match((await api.app.inject({ url: '/assets' })).body, /id="root"/)
})

test('without WAYMARK_WEB_DIR nothing changes: unknown paths are JSON 404 and link pages offer no browser', async t => {
  const api = testServer(t)
  const root = await api.app.inject({ url: '/' })
  assert.equal(root.statusCode, 404)
  assert.equal(root.json().error.code, 'NOT_FOUND')
  assert.equal((await api.app.inject({ url: '/auth/callback' })).statusCode, 404)
  const page = await api.app.inject({ url: '/trips/abc?web=1' })
  assert.match(page.body, /Open in the app/)
  assert.doesNotMatch(page.body, /in your browser/)
})

test('WAYMARK_WEB_DIR is read from the environment, and a directory without index.html is refused at start', () => {
  assert.equal(loadConfig({}).webDir, null)
  assert.equal(loadConfig({ WAYMARK_WEB_DIR: '  ' }).webDir, null)
  assert.equal(loadConfig({ WAYMARK_WEB_DIR: '/app/web' }).webDir, '/app/web')
  const empty = mkdtempSync(join(tmpdir(), 'waymark-empty-'))
  assert.throws(() => testServer({ after() {} } as unknown as TestContext, { config: testConfig({ webDir: empty }) }), /index\.html/)
})
