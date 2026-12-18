import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import type { Place } from '@waymark/contracts'
import { testDatabase } from '../db/index.js'
import { isPublicAddress } from './address.js'
import {
  checkTarget, createLinkFetcher, LinkFetchError, nodeTransport, safeLookup, type FetchedPage, type LinkFetcher, type RawRequest, type RawResponse, type Resolve, type Transport,
} from './fetch.js'
import { clean, decodeEntities, extractPage } from './html.js'
import { isGoogleHost, isMapsLink, parseMapsUrl, pickPlace, resemblesQuery, resolveMapsLink } from './maps.js'
import { createPreviewReader, fetchPreview, mergePreview, previewTtlMs } from './preview.js'
import { linkPreviewMigration } from './schema.js'
import { migrate } from '../db/index.js'

// ---- Addresses

test('only public internet addresses pass', () => {
  for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(address), true, address)
  }
  for (const address of [
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '127.0.0.1', '127.8.9.10', '169.254.169.254', '169.254.0.1', '172.16.0.1', '172.31.255.255',
    '192.168.0.1', '192.168.255.255', '100.64.0.1', '100.127.255.255', '192.0.0.8', '192.0.2.1', '198.18.0.1', '198.51.100.9', '203.0.113.5',
    '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.1.2.3',
    '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '64:ff9b:1::1', '2001:db8::1', '2001::1', '2002:7f00:1::1',
    '2002:a9fe:a9fe::', '100::1', '[::1]', 'not an address', '', '1.2.3', '256.1.1.1',
  ]) assert.equal(isPublicAddress(address), false, address)
})

// ---- URLs

test('a URL must be plain http(s) on the default port without credentials, and must not point inside', () => {
  const refused = [
    'ftp://example.com/', 'file:///etc/passwd', 'gopher://example.com/', 'javascript:alert(1)',
    'http://user@example.com/', 'http://user:pw@example.com/', 'https://:pw@example.com/',
    'http://example.com:8080/', 'https://example.com:8443/', 'http://example.com:443/', 'https://example.com:80/', 'http://example.com:22/',
    'http://127.0.0.1/', 'http://127.0.0.1:80/', 'http://[::1]/', 'http://0.0.0.0/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://127.1/',
    'http://169.254.169.254/latest/meta-data/', 'http://10.1.2.3/', 'http://192.168.1.1/', 'http://172.20.0.1/', 'http://100.100.100.200/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://224.0.0.1/', 'http://255.255.255.255/',
    'http://localhost/', 'http://LOCALHOST./', 'http://app.localhost/', 'http://printer.local/', 'http://metadata.google.internal/', 'http://intranet/',
  ]
  for (const link of refused) assert.throws(() => checkTarget(new URL(link)), LinkFetchError, link)
  for (const link of ['http://example.com/', 'https://example.com/a?b=c#d', 'https://www.instagram.com/p/abc/', 'http://8.8.8.8/', 'https://[2606:4700:4700::1111]/', 'https://xn--fiq228c.example/']) {
    assert.doesNotThrow(() => checkTarget(new URL(link)), link)
  }
})

// ---- The fetcher, with canned DNS and canned responses

type Route = { status?: number; headers?: Record<string, string>; body?: string | Buffer }
const html = (body: string): Route => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body })
const redirect = (location: string, status = 302): Route => ({ status, headers: { location } })

// A transport that behaves like the real one where it matters: the connection goes through the lookup it was handed, so a name that
// resolves somewhere forbidden never gets a response.
function fakeNetwork(routes: Record<string, Route>, dns: Record<string, string[]> = {}) {
  const requested: string[] = []
  const lookups: string[] = []
  const resolve: Resolve = async host => {
    lookups.push(host)
    return (dns[host] ?? ['93.184.216.34']).map(address => ({ address, family: address.includes(':') ? 6 : 4 }))
  }
  const transport: Transport = async (request: RawRequest): Promise<RawResponse> => {
    if (!/^[\d.]+$|^\[/.test(request.url.hostname)) {
      await new Promise<void>((done, fail) => request.lookup(request.url.hostname, {}, error => error ? fail(error) : done()))
    }
    requested.push(request.url.href)
    const route = routes[request.url.href]
    if (!route) throw new Error('no route for ' + request.url.href)
    const status = route.status ?? 200
    const headers = route.headers ?? {}
    const body = request.wantBody(status, headers) ? Buffer.from(route.body ?? '').subarray(0, request.maxBytes) : Buffer.alloc(0)
    return { status, headers, body, truncated: request.wantBody(status, headers) && Buffer.from(route.body ?? '').length > request.maxBytes }
  }
  return { fetcher: createLinkFetcher({ resolve, transport }), requested, lookups }
}

const failure = (reason: string) => (error: unknown) => error instanceof LinkFetchError && error.reason === reason

test('a page is fetched, decoded and returned', async () => {
  const net = fakeNetwork({ 'https://example.com/a': html('<title>Hi</title>') })
  const page = await net.fetcher('https://example.com/a')
  assert.equal(page.status, 200)
  assert.equal(page.text, '<title>Hi</title>')
  assert.deepEqual(net.lookups, ['example.com'])
})

test('a name that resolves to a private address is refused, however the answer is mixed in', async () => {
  for (const answer of [['10.0.0.5'], ['127.0.0.1'], ['169.254.169.254'], ['::1'], ['93.184.216.34', '192.168.1.10'], ['::ffff:10.0.0.1'], []]) {
    const net = fakeNetwork({ 'https://rebind.example/': html('secret') }, { 'rebind.example': answer })
    await assert.rejects(net.fetcher('https://rebind.example/'), (error: unknown) => error instanceof LinkFetchError && ['blocked_address', 'dns'].includes(error.reason), answer.join())
    assert.deepEqual(net.requested, [], 'nothing was fetched: ' + answer.join())
  }
})

test('the lookup hands out only addresses it checked, and answers in the shape the socket asks for', async () => {
  const lookup = safeLookup(async () => [{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }])
  const answer = (options: unknown) => new Promise<unknown[]>((done, fail) => lookup('x.example', options, (error, ...rest) => error ? fail(error) : done(rest)))
  assert.deepEqual(await answer({}), ['93.184.216.34', 4])
  assert.deepEqual(await answer({ family: 6 }), ['2606:2800:220:1::1', 6])
  assert.deepEqual(await answer({ all: true }), [[{ address: '93.184.216.34', family: 4 }, { address: '2606:2800:220:1::1', family: 6 }]])
  const blocked: boolean[] = []
  const bad = safeLookup(async () => [{ address: '10.0.0.1', family: 4 }], () => blocked.push(true))
  await new Promise<void>(done => bad('x.example', { all: true }, error => { assert.ok(error instanceof LinkFetchError); done() }))
  assert.deepEqual(blocked, [true])
  const down = safeLookup(async () => { throw new Error('ENOTFOUND') })
  await new Promise<void>(done => down('x.example', {}, error => { assert.equal((error as LinkFetchError).reason, 'dns'); done() }))
})

test('a name is resolved once per connection, so there is no second answer to swap in', async () => {
  const net = fakeNetwork({ 'https://example.com/': html('ok') })
  await net.fetcher('https://example.com/')
  assert.deepEqual(net.lookups, ['example.com'])
})

test('a redirect to the cloud metadata address, a private address or a blocked port is refused before anything is fetched from it', async () => {
  for (const target of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://[::1]/', 'http://10.0.0.1/admin', 'https://example.com:8443/', 'http://user:pw@example.com/', 'file:///etc/passwd', 'http://localhost/']) {
    const net = fakeNetwork({ 'https://example.com/start': redirect(target) })
    await assert.rejects(net.fetcher('https://example.com/start'), LinkFetchError, target)
    assert.deepEqual(net.requested, ['https://example.com/start'], 'only the first hop was requested: ' + target)
  }
})

test('a redirect to a name that resolves privately is refused at that hop', async () => {
  const net = fakeNetwork({ 'https://example.com/start': redirect('https://internal.example/x'), 'https://internal.example/x': html('secret') }, { 'internal.example': ['10.9.9.9'] })
  await assert.rejects(net.fetcher('https://example.com/start'), failure('blocked_address'))
  assert.deepEqual(net.requested, ['https://example.com/start'])
})

test('redirects are followed, relative ones included, up to the limit', async () => {
  const net = fakeNetwork({
    'https://a.example/1': redirect('/2', 301), 'https://a.example/2': redirect('https://b.example/3', 307), 'https://b.example/3': redirect('4', 308),
    'https://b.example/4': html('end'), 'https://b.example/5': redirect('/6'), 'https://b.example/6': redirect('/7'),
  })
  const page = await net.fetcher('https://a.example/1')
  assert.equal(page.url, 'https://b.example/4')
  assert.equal(page.text, 'end')
  assert.equal(net.requested.length, 4, 'three redirects and the page')
  const chain = fakeNetwork({ 'https://c.example/0': redirect('/1'), 'https://c.example/1': redirect('/2'), 'https://c.example/2': redirect('/3'), 'https://c.example/3': redirect('/4'), 'https://c.example/4': html('x') })
  await assert.rejects(chain.fetcher('https://c.example/0'), failure('too_many_redirects'))
  assert.equal((await chain.fetcher('https://c.example/0', { maxRedirects: 4 })).text, 'x')
  await assert.rejects(fakeNetwork({ 'https://c.example/0': { status: 302 } }).fetcher('https://c.example/0'), failure('bad_redirect'))
})

test('only html or json is read, and failures are reported by their reason', async () => {
  const net = fakeNetwork({
    'https://e.example/img': { status: 200, headers: { 'content-type': 'image/png' }, body: 'PNG' },
    'https://e.example/json': { status: 200, headers: { 'content-type': 'application/json' }, body: '{"a":1}' },
    'https://e.example/404': { status: 404, headers: { 'content-type': 'text/html' }, body: 'nope' },
    'https://e.example/pdf': { status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF' },
  })
  await assert.rejects(net.fetcher('https://e.example/img'), failure('content_type'))
  await assert.rejects(net.fetcher('https://e.example/pdf'), failure('content_type'))
  await assert.rejects(net.fetcher('https://e.example/404'), (error: unknown) => error instanceof LinkFetchError && error.reason === 'http' && error.status === 404)
  await assert.rejects(net.fetcher('https://e.example/json'), failure('content_type'), 'json is only read when asked for')
  assert.equal((await net.fetcher('https://e.example/json', { accept: 'json' })).text, '{"a":1}')
  assert.equal((await net.fetcher('https://e.example/img', { accept: 'none' })).text, '', 'redirect-only mode reads no body')
})

test('the body is cut at the size limit and the request has a deadline', async () => {
  const big = html('<title>' + 'x'.repeat(5000) + '</title>')
  const page = await fakeNetwork({ 'https://big.example/': big }).fetcher('https://big.example/', { maxBytes: 100 })
  assert.equal(page.text.length, 100)
  assert.equal(page.truncated, true)
  const hang: Transport = request => new Promise((_resolve, reject) => request.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  const slow = createLinkFetcher({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], transport: hang })
  const started = Date.now()
  await assert.rejects(slow('https://slow.example/', { timeoutMs: 60 }), failure('timeout'))
  assert.ok(Date.now() - started < 1500)
  const controller = new AbortController()
  const cancelled = slow('https://slow.example/', { signal: controller.signal })
  controller.abort()
  await assert.rejects(cancelled, failure('timeout'))
})

test('a request carries a generic user agent and nothing that identifies a user, a trip or a login', async () => {
  const seen: Record<string, string>[] = []
  const transport: Transport = async request => {
    seen.push(request.headers)
    return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x'), truncated: false }
  }
  await createLinkFetcher({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], transport })('https://example.com/')
  assert.equal(seen[0]['user-agent'], 'Mozilla/5.0 (compatible; LinkPreview/1.0)')
  assert.deepEqual(Object.keys(seen[0]).sort(), ['accept', 'accept-encoding', 'accept-language', 'user-agent'])
})

test('the real transport reads, decompresses and limits a response, and the real fetcher refuses a loopback name before connecting', async t => {
  const server: Server = createServer((req, res) => {
    if (req.url === '/gzip') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' })
      res.end(gzipSync('<title>Zipped</title>'))
    } else if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('y'.repeat(2_000_000))
    } else if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://169.254.169.254/' })
      res.end('moved')
    } else if (req.url === '/bomb') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })
      res.end(gzipSync(Buffer.alloc(50_000_000, 'a')))
    } else {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('plain')
    }
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  t.after(() => { server.close() })
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ask = (path: string, extra: Partial<RawRequest> = {}) => nodeTransport({
    url: new URL(base + path), headers: {}, lookup: (() => {}) as never, signal: AbortSignal.timeout(5000), maxBytes: 512 * 1024, wantBody: () => true, ...extra,
  })
  const zipped = await ask('/gzip')
  assert.equal(Buffer.from(zipped.body).toString(), '<title>Zipped</title>')
  const big = await ask('/big', { maxBytes: 1000 })
  assert.equal(big.body.length, 1000)
  assert.equal(big.truncated, true)
  const bomb = await ask('/bomb', { maxBytes: 10_000 })
  assert.equal(bomb.body.length, 10_000, 'a compressed body is limited after it is decompressed')
  const skipped = await ask('/big', { wantBody: () => false })
  assert.equal(skipped.body.length, 0)
  const moved = await ask('/redirect')
  assert.equal(moved.status, 302)
  assert.equal(moved.headers.location, 'http://169.254.169.254/')

  // The real fetcher with the real transport: a name that resolves to loopback never connects (an attempt would fail as a network error).
  const real = createLinkFetcher({ resolve: async () => [{ address: '127.0.0.1', family: 4 }] })
  await assert.rejects(real('http://loopback.example/'), failure('blocked_address'))
  await assert.rejects(real('https://loopback.example/'), failure('blocked_address'))
  await assert.rejects(real('http://127.0.0.1/'), failure('blocked_address'))
})

// ---- HTML

test('meta tags, the title and JSON-LD places are read, entities decoded and lengths clipped', () => {
  const page = `<!doctype html><html><head>
    <meta charset="utf-8">
    <title>Fallback &amp; title</title>
    <meta property="og:title" content="Tamsui Old Street &#8211; Eat &amp; Walk">
    <meta property='og:description' content="Fish balls, a&#x20;riverside walk
      and the best ice cream.">
    <meta property="og:site_name" content="Taipei Guide">
    <meta name="description" content="meta description">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Restaurant","name":"Din Tai Fung &amp; Co","address":{"@type":"PostalAddress","streetAddress":"No. 194, Section 2, Xinyi Rd","addressLocality":"Taipei","postalCode":"106","addressCountry":"TW"},"geo":{"@type":"GeoCoordinates","latitude":"25.0334","longitude":121.5295}}</script>
    <script type="application/ld+json">{ not json</script>
    <script type="application/ld+json">{"@graph":[{"@type":["Thing","TouristAttraction"],"name":"Elephant Mountain","geo":{"latitude":25.0273,"longitude":121.5707}},{"@type":"Person","name":"Nobody"},{"@type":"Article","name":"A blog"}]}</script>
    </head><body><h1>x</h1></body></html>`
  const info = extractPage(page)
  assert.equal(info.title, 'Tamsui Old Street – Eat & Walk')
  assert.equal(info.description, 'Fish balls, a riverside walk and the best ice cream.')
  assert.equal(info.siteName, 'Taipei Guide')
  assert.deepEqual(info.places, [
    { name: 'Din Tai Fung & Co', address: 'No. 194, Section 2, Xinyi Rd, Taipei, 106, TW', lat: 25.0334, lng: 121.5295 },
    { name: 'Elephant Mountain', lat: 25.0273, lng: 121.5707 },
  ])
  assert.deepEqual(extractPage('<title> Just a title </title>'), { title: 'Just a title', places: [] })
  assert.equal(extractPage('<meta name="twitter:title" content="T"><meta name="twitter:description" content="D">').description, 'D')
  assert.equal(extractPage('<meta name="description" content="only this">').description, 'only this')
  const long = extractPage(`<meta property="og:title" content="${'a'.repeat(500)}"><meta property="og:description" content="${'b'.repeat(5000)}">`)
  assert.equal(long.title!.length, 200)
  assert.equal(long.description!.length, 600)
  assert.ok(long.title!.endsWith('…'))
  assert.deepEqual(extractPage('<scr'), { places: [] }, 'a page cut off mid-tag still reads')
  assert.equal(decodeEntities('&lt;b&gt; &#128512; &#xD800; &unknown; &#0;'), '<b> 😀  &unknown; ')
  assert.equal(clean('  a\u0000b \n\t c<script>x</script>', 50), 'a b c x')
})

// ---- Google Maps URLs

test('Google Maps URLs are recognised, and other Google pages are not', () => {
  for (const link of [
    'https://maps.app.goo.gl/AbC123xyz', 'https://goo.gl/maps/AbC123', 'https://g.co/kgs/abc123', 'https://www.google.com/maps/place/Taipei+101/@25.03,121.56,17z',
    'https://google.com/maps?q=ramen', 'https://maps.google.com/?q=ramen', 'https://maps.google.com.tw/maps?q=ramen', 'https://www.google.com.tw/maps/place/x',
    'https://www.google.co.uk/maps/@51.5,-0.12,14z', 'https://www.google.de/maps/search/kaffee', 'http://maps.google.co.jp/maps?q=x',
  ]) assert.equal(isMapsLink(link), true, link)
  for (const link of [
    'https://www.google.com/search?q=maps', 'https://docs.google.com/maps/x', 'https://goo.gl/abc', 'https://g.co/abc', 'https://evil.example/maps/place/x',
    'https://google.com.evil.example/maps/place/x', 'https://notgoogle.com/maps/place/x', 'https://maps.google.evil.example/?q=x', 'ftp://maps.google.com/?q=x', 'nonsense',
  ]) assert.equal(isMapsLink(link), false, link)
  for (const host of ['google.com', 'www.google.com', 'maps.google.co.uk', 'goo.gl', 'maps.app.goo.gl', 'g.co', 'consent.google.com.tw']) assert.equal(isGoogleHost(new URL('https://' + host)), true, host)
  for (const host of ['evil.example', 'google.com.evil.example', 'notgoogle.com', 'goo.gl.evil.example', 'g.co.evil.example', 'googleusercontent.com', 'evilgoogle.com']) assert.equal(isGoogleHost(new URL('https://' + host)), false, host)
})

test('a Google Maps URL gives its name, place ID and coordinates in all the shapes it comes in', () => {
  const taipei101 = 'https://www.google.com/maps/place/Taipei+101/@25.0339639,121.5644722,17z/data=!3m1!4b1!4m6!3m5!1s0x3442abb6c4d8d8c7:0x6bcb4f5e9d1a2a8e!8m2!3d25.0339639!4d121.5644722!16zL20vMDJ6bTJq'
  assert.deepEqual(parseMapsUrl(taipei101), { name: 'Taipei 101', at: { lat: 25.0339639, lng: 121.5644722 }, exact: true, fid: '0x3442abb6c4d8d8c7:0x6bcb4f5e9d1a2a8e' })
  // The place's own location wins over the middle of the map the link was copied from.
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/Café+Bleu/@25.04,121.5,15z/data=!4m5!3m4!1s0x1:0x2!8m2!3d25.0412!4d121.5101'),
    { name: 'Café Bleu', at: { lat: 25.0412, lng: 121.5101 }, exact: true, fid: '0x1:0x2' })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/%E5%8F%B0%E5%8C%97101/@25.0339,121.5645,17z'), { name: '台北101', at: { lat: 25.0339, lng: 121.5645 } })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/Din+Tai+Fung+(Xinyi+Branch)/@25.0334,121.5295,17z/data=!4m2!3m1!1sChIJN1t_tDeuEmsRUsoyG83frY4'),
    { name: 'Din Tai Fung (Xinyi Branch)', at: { lat: 25.0334, lng: 121.5295 }, placeId: 'ChIJN1t_tDeuEmsRUsoyG83frY4' })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/A%26B+Caf%C3%A9%2FBar/@-33.86,151.21,17z'), { name: 'A&B Café/Bar', at: { lat: -33.86, lng: 151.21 } })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/25.0339639,121.5644722'), { at: { lat: 25.0339639, lng: 121.5644722 }, exact: true })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/search/ramen+near+taipei+main+station/@25.04,121.51,15z'), { name: 'ramen near taipei main station', at: { lat: 25.04, lng: 121.51 } })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/search/?api=1&query=Raohe+Street+Night+Market&query_place_id=ChIJ-raohe-night-market'), { name: 'Raohe Street Night Market', placeId: 'ChIJ-raohe-night-market' })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/search/?api=1&query=25.0508%2C121.5775'), { at: { lat: 25.0508, lng: 121.5775 }, exact: true })
  assert.deepEqual(parseMapsUrl('https://maps.google.com/?q=Tamsui+Old+Street&ll=25.1689,121.4441&z=17'), { name: 'Tamsui Old Street', at: { lat: 25.1689, lng: 121.4441 }, exact: true })
  assert.deepEqual(parseMapsUrl('https://maps.google.com/maps?q=25.1689,121.4441'), { at: { lat: 25.1689, lng: 121.4441 }, exact: true })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps?q=place_id:ChIJkf3MYFilQjQRxSE-z1AbDKQ'), { placeId: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ' })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps?cid=7733512340198737349'), { cid: '7733512340198737349' })
  assert.deepEqual(parseMapsUrl('https://maps.google.com/?ftid=0x3442ac:0x9d2f'), { fid: '0x3442ac:0x9d2f' })
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/@25.0339,121.5645,14z'), { at: { lat: 25.0339, lng: 121.5645 } })
  assert.deepEqual(parseMapsUrl('https://www.google.com.tw/maps/place/%E9%BC%8E%E6%B3%B0%E8%B1%90/data=!4m2!3m1!1s0x3442a9:0xabc'), { name: '鼎泰豐', fid: '0x3442a9:0xabc' })
  assert.deepEqual(parseMapsUrl('https://maps.app.goo.gl/AbC123xyz'), {}, 'a short link says nothing by itself')
  assert.equal(parseMapsUrl('https://example.com/maps/place/x'), null)
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps/place/Bad%ZZname/@95,200,17z'), { name: 'Bad%ZZname' }, 'out-of-range coordinates are dropped, bad escapes survive')
  assert.deepEqual(parseMapsUrl('https://www.google.com/maps?q=place_id:short'), {}, 'a malformed place ID is not kept')
})

test('a short Maps link is followed through Google hosts only, five hops at most', async () => {
  const long = 'https://www.google.com/maps/place/Tamsui+Old+Street/@25.1689,121.4441,17z/data=!3d25.1689!4d121.4441'
  const net = fakeNetwork({ 'https://maps.app.goo.gl/abc': redirect(long), [long]: html('<html>consent</html>') })
  assert.deepEqual(await resolveMapsLink('https://maps.app.goo.gl/abc', net.fetcher), { name: 'Tamsui Old Street', at: { lat: 25.1689, lng: 121.4441 }, exact: true })
  assert.deepEqual(net.requested, ['https://maps.app.goo.gl/abc', long], 'the final page is reached without reading its body')

  // Through another Google host and a consent wall that wraps the real link.
  const consent = 'https://consent.google.com/m?continue=' + encodeURIComponent(long) + '&gl=TW'
  const wrapped = fakeNetwork({ 'https://goo.gl/maps/xyz': redirect('https://maps.google.com/maps?foo=1'), 'https://maps.google.com/maps?foo=1': redirect(consent), [consent]: html('x') })
  assert.equal((await resolveMapsLink('https://goo.gl/maps/xyz', wrapped.fetcher))?.name, 'Tamsui Old Street')

  // A redirect to anything that is not Google ends the lookup, and that host is never contacted.
  for (const target of ['https://evil.example/x', 'https://google.com.evil.example/x', 'http://169.254.169.254/', 'https://www.googleusercontent.com/x']) {
    const refused = fakeNetwork({ 'https://maps.app.goo.gl/bad': redirect(target), [target]: html('x') })
    assert.equal(await resolveMapsLink('https://maps.app.goo.gl/bad', refused.fetcher), null, target)
    assert.deepEqual(refused.requested, ['https://maps.app.goo.gl/bad'], target)
  }

  const hops: Record<string, Route> = {}
  for (let index = 0; index < 8; index++) hops[`https://maps.app.goo.gl/h${index}`] = redirect(`https://maps.app.goo.gl/h${index + 1}`)
  hops['https://maps.app.goo.gl/h5'] = redirect(long)
  hops[long] = html('x')
  assert.equal(await resolveMapsLink('https://maps.app.goo.gl/h1', fakeNetwork(hops).fetcher).then(ref => ref?.name), 'Tamsui Old Street', 'five hops are allowed')
  assert.equal(await resolveMapsLink('https://maps.app.goo.gl/h0', fakeNetwork(hops).fetcher), null, 'six are not')

  // A long link needs no network at all; a link that cannot be followed is not an error.
  const never: LinkFetcher = async () => { throw new Error('no network expected') }
  assert.equal((await resolveMapsLink(long, never))?.name, 'Tamsui Old Street')
  assert.equal(await resolveMapsLink('https://maps.app.goo.gl/zzz', async () => { throw new LinkFetchError('timeout') }), null)
  assert.equal(await resolveMapsLink('https://example.com/', never), null)
  const timeouts: (number | undefined)[] = []
  await resolveMapsLink('https://maps.app.goo.gl/q', async (_url, options) => { timeouts.push(options?.timeoutMs, options?.maxRedirects); return { url: long } as FetchedPage })
  assert.deepEqual(timeouts, [6000, 5])
})

test('the place a link meant is picked from search results by distance and name, or left to the group', () => {
  const place = (id: string, name: string, lat: number, lng: number): Place => ({ id, name, coordinates: { lat, lng } })
  const here = { lat: 25.0339, lng: 121.5645 }
  const a = place('a', 'Taipei 101', 25.03396, 121.56447)
  const b = place('b', 'Taipei 101 Mall', 25.0345, 121.5650)
  const far = place('c', 'Taipei 101', 25.1, 121.6)
  assert.deepEqual(pickPlace([far, b, a], 'Taipei 101', here, true), { kind: 'place', place: a })
  // Exact coordinates and nothing by that name: the only result that close is the place.
  assert.deepEqual(pickPlace([far, place('d', '台北101', 25.03391, 121.56451)], 'Taipei 101', here, true), { kind: 'place', place: place('d', '台北101', 25.03391, 121.56451) })
  // Two close results and neither has the name: the group chooses.
  assert.equal(pickPlace([place('e', 'Shop A', 25.03392, 121.56452), place('f', 'Shop B', 25.03393, 121.56453)], 'Taipei 101', here, true)?.kind, 'unresolved')
  // Only the middle of a map: the nearest result with the name, within 3 km.
  assert.deepEqual(pickPlace([far, a], 'Taipei 101', { lat: 25.04, lng: 121.57 }, false), { kind: 'place', place: a })
  assert.equal(pickPlace([far], 'Taipei 101', here, false)?.kind, 'unresolved')
  // No coordinates: one match is the place, and of several with the name (branches, neighbours) Google's first is taken.
  assert.deepEqual(pickPlace([a, b], 'Taipei 101 Mall', undefined, undefined), { kind: 'place', place: b })
  assert.deepEqual(pickPlace([a, far], 'Taipei 101', undefined, undefined), { kind: 'place', place: a })
  assert.equal(pickPlace([b], 'Shilin Night Market', undefined, undefined)?.kind, 'unresolved')
  assert.equal(pickPlace([], 'x', here, true), null)
})

test('a link that names the place in English is matched to the single Google result next to the middle of its map', () => {
  const place = (id: string, name: string, lat: number, lng: number): Place => ({ id, name, coordinates: { lat, lng } })
  // https://www.google.com/maps/place/Elephant+Mountain/@25.0272,121.5765,17z: only the middle of the map, and Google names the place 象山.
  const middle = { lat: 25.0272, lng: 121.5765 }
  const mountain = place('xiangshan', '象山', 25.027223, 121.576499)
  const cafe = place('cafe', 'Hilltop Cafe', 25.0273, 121.5767)
  const faraway = place('far', 'Taipei 101', 25.0340, 121.5645)
  assert.deepEqual(pickPlace([mountain], 'Elephant Mountain', middle, false), { kind: 'place', place: mountain })
  assert.deepEqual(pickPlace([faraway, mountain], 'Elephant Mountain', middle, false), { kind: 'place', place: mountain }, 'a far result does not make it ambiguous')
  // Two results close by, or none close by: the group chooses.
  assert.equal(pickPlace([mountain, cafe], 'Elephant Mountain', middle, false)?.kind, 'unresolved')
  assert.equal(pickPlace([faraway], 'Elephant Mountain', middle, false)?.kind, 'unresolved')
  assert.equal(pickPlace([place('edge', '象山步道', 25.0320, 121.5765)], 'Elephant Mountain', middle, false)?.kind, 'unresolved', 'about 500 m away is not next to it')
  // A result with the right name still wins over a nearer one that has another.
  const named = place('named', 'Elephant Mountain Trail', 25.0290, 121.5780)
  assert.deepEqual(pickPlace([cafe, named], 'Elephant Mountain', middle, false), { kind: 'place', place: named })
})

// ---- Previews

test('a preview comes from YouTube and TikTok oEmbed where that works, and from the page otherwise', async () => {
  const net = fakeNetwork({
    'https://www.youtube.com/oembed?url=https%3A%2F%2Fyoutu.be%2Fabc&format=json': { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ title: 'Taipei food crawl: 10 stalls', author_name: 'Eats', provider_name: 'YouTube' }) },
    'https://www.tiktok.com/oembed?url=https%3A%2F%2Fwww.tiktok.com%2F%40x%2Fvideo%2F1': { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'best beef noodle #taipei', author_name: 'x' }) },
    'https://www.instagram.com/p/abc/': html('<meta property="og:title" content="Eats on Instagram"><meta property="og:description" content="Raohe Night Market, 5 stalls to try">'),
    'https://youtu.be/broken': html('<meta property="og:title" content="Fallback title">'),
    'https://www.youtube.com/oembed?url=https%3A%2F%2Fyoutu.be%2Fbroken&format=json': { status: 404, headers: { 'content-type': 'text/html' }, body: '' },
    'https://empty.example/': html('<html><body>nothing</body></html>'),
    'https://wall.example/': html('<title>Instagram</title><meta property="og:site_name" content="Instagram">'),
  })
  assert.deepEqual(await fetchPreview('https://youtu.be/abc', net.fetcher), { title: 'Taipei food crawl: 10 stalls', author: 'Eats', siteName: 'YouTube', places: [] })
  assert.deepEqual(await fetchPreview('https://www.tiktok.com/@x/video/1', net.fetcher), { title: 'best beef noodle #taipei', author: 'x', places: [] })
  assert.deepEqual(await fetchPreview('https://www.instagram.com/p/abc/', net.fetcher), { title: 'Eats on Instagram', description: 'Raohe Night Market, 5 stalls to try', places: [] })
  assert.equal((await fetchPreview('https://youtu.be/broken', net.fetcher))?.title, 'Fallback title', 'a failed oEmbed falls back to the page')
  assert.equal(await fetchPreview('https://empty.example/', net.fetcher), null)
  assert.equal(await fetchPreview('https://wall.example/', net.fetcher), null, 'a login wall\'s own name is not a preview')
  assert.equal(await fetchPreview('http://127.0.0.1/', net.fetcher), null, 'a refused address is just a missing preview')
  assert.equal(await fetchPreview('not a url', net.fetcher), null)
})

test('previews are fetched in parallel, three at most, cached by URL, and a failure is remembered only briefly', async () => {
  const db = testDatabase()
  migrate(db, [linkPreviewMigration])
  let clock = 1_000_000
  const calls: string[] = []
  const fetcher: LinkFetcher = async url => {
    calls.push(url)
    if (url.includes('broken')) throw new LinkFetchError('http', 500)
    await new Promise(done => setTimeout(done, 20))
    return { url, status: 200, contentType: 'text/html', truncated: false, text: `<meta property="og:title" content="Title of ${url.split('/').pop()}">` }
  }
  const read = createPreviewReader({ db, fetcher, now: () => clock })
  const first = await read(['https://a.example/one#frag', 'https://a.example/two', 'https://a.example/broken', 'https://a.example/four'])
  assert.deepEqual([...first.keys()], ['https://a.example/one#frag', 'https://a.example/two'])
  assert.equal(first.get('https://a.example/one#frag')?.title, 'Title of one')
  assert.deepEqual(calls.sort(), ['https://a.example/broken', 'https://a.example/one', 'https://a.example/two'], 'the fourth link is not fetched, and the fragment is not sent')
  assert.equal((db.prepare('SELECT count(*) AS n FROM link_previews').get() as { n: number }).n, 3)

  calls.length = 0
  await read(['https://a.example/one', 'https://a.example/two'])
  assert.deepEqual(calls, [], 'a second read of the same links does not fetch')
  clock += 20 * 60_000
  await read(['https://a.example/broken'])
  assert.deepEqual(calls, ['https://a.example/broken'], 'a failure is tried again after a quarter of an hour')
  calls.length = 0
  clock += previewTtlMs
  await read(['https://a.example/one'])
  assert.deepEqual(calls, ['https://a.example/one'], 'a page is read again after the time to live')
  assert.equal((db.prepare('SELECT count(*) AS n FROM link_previews').get() as { n: number }).n, 2, 'expired rows are dropped, the recent one stays')
  const columns = db.prepare('PRAGMA table_info(link_previews)').all().map(column => column.name)
  assert.deepEqual(columns, ['url', 'fetched_at', 'ok', 'payload'], 'the cache holds nothing about a trip or a member')

  const stalled = createPreviewReader({ db, fetcher: (_url, options) => new Promise((_done, fail) => options?.signal?.addEventListener('abort', () => fail(new LinkFetchError('timeout')))) })
  const controller = new AbortController()
  const pending = stalled(['https://slow.example/x'], controller.signal)
  controller.abort()
  assert.equal((await pending).size, 0)
  assert.equal(db.prepare('SELECT 1 FROM link_previews WHERE url = ?').get('https://slow.example/x'), undefined, 'a cancelled fetch is not remembered as a failure')
})

test('Discord preview text wins over the fetched page, and a link with neither has no preview', () => {
  assert.deepEqual(mergePreview({ title: 'From Discord' }, { title: 'From page', description: 'Page text', places: [{ name: 'P' }] }),
    { title: 'From Discord', description: 'Page text', places: [{ name: 'P' }] })
  assert.equal(mergePreview({}, undefined), null)
  assert.equal(mergePreview(undefined, { places: [] }), null)
})

test('a result resembles a query when its name holds the place part of it, in either order of words', () => {
  assert.ok(resemblesQuery('Danshui Riverside Café', 'riverside'))
  assert.ok(resemblesQuery('Starbucks Xinyi', 'Starbucks near Taipei 101'))
  assert.ok(resemblesQuery('星巴克 信義門市', '台北101附近的星巴克'))
  assert.ok(!resemblesQuery('Agrioz Cafe', '橘之鄉蜜餞形象館'))
  assert.ok(!resemblesQuery('Agrioz Cafe', ''))
})
