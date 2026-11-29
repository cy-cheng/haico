import assert from 'node:assert/strict'
import test from 'node:test'
import { createGooglePlaces } from '../places/index.js'
import { createGoogleRoutes } from '../routes/index.js'
import { routesFromEnv } from '../routes/env.js'
import { adaptersFromEnv, downloadMedia, isDiscordMediaUrl } from './adapters.js'

test('only Discord attachment hosts can be downloaded, whatever the hostname looks like', async () => {
  for (const url of [
    'https://cdn.discordapp.com/attachments/1/2/voice.ogg', 'https://media.discordapp.net/attachments/1/2/pic.png?ex=1',
  ]) assert.equal(isDiscordMediaUrl(url), true, url)
  for (const url of [
    'http://cdn.discordapp.com/a.ogg', 'https://cdn.discordapp.com.evil.example/a.ogg', 'https://evil.example/cdn.discordapp.com',
    'https://user:pw@cdn.discordapp.com/a.ogg', 'https://cdn.discordapp.com:8443/a.ogg', 'https://example.com/a.ogg',
    'https://169.254.169.254/latest/meta-data', 'https://metadata.google.internal/', 'https://discordapp.com/a.ogg', 'not a url',
  ]) assert.equal(isDiscordMediaUrl(url), false, url)

  const fetched: string[] = []
  const download = downloadMedia((async (url: URL) => { fetched.push(String(url)); return new Response(Uint8Array.of(1, 2)) }) as never)
  assert.deepEqual([...await download('https://cdn.discordapp.com/a.ogg', new AbortController().signal)], [1, 2])
  await assert.rejects(download('https://example.com/a.ogg', new AbortController().signal), /Discord/)
  assert.deepEqual(fetched, ['https://cdn.discordapp.com/a.ogg'], 'nothing was fetched for the refused host')
})

test('Places and Routes calls carry a timeout signal', async () => {
  const signals: (AbortSignal | null | undefined)[] = []
  const reply = (body: unknown) => async (_url: string, init: RequestInit) => { signals.push(init.signal); return Response.json(body) }
  await createGooglePlaces({ fetch: reply({ places: [] }) }).searchPlaces('t', 'ramen')
  await createGooglePlaces({ fetch: reply({ id: 'p1', currentOpeningHours: { periods: [] } }) }).facts('p1', '2026-12-01', 'Asia/Taipei').catch(() => {})
  await createGoogleRoutes({ fetch: reply({}) }).options('a', 'b', new Date().toISOString(), ['walk'] as never).catch(() => {})
  assert.ok(signals.length >= 3, 'search, facts and a route request were all made')
  for (const signal of signals) assert.ok(signal instanceof AbortSignal, 'every provider call has a deadline')
})

test('Places and Routes can use separate Google keys, each falling back to the shared one', async () => {
  const keys: Record<string, string | null> = {}
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const host = new URL(String(url)).host
    keys[host] = new Headers(init?.headers).get('x-goog-api-key')
    return Response.json(host.startsWith('places') ? { places: [] } : {})
  }) as typeof fetch
  const observe = () => {}
  const call = async (env: Record<string, string>) => {
    for (const key of Object.keys(keys)) delete keys[key]
    await adaptersFromEnv(env, fetcher).places?.(observe).searchPlaces('t', 'ramen')
    await routesFromEnv(env, fetcher)?.(observe).options('a', 'b', new Date().toISOString(), ['walk'] as never).catch(() => {})
    return { places: keys['places.googleapis.com'] ?? null, routes: keys['routes.googleapis.com'] ?? null }
  }
  assert.deepEqual(await call({ GOOGLE_PLACES_API_KEY: 'places-key', GOOGLE_ROUTES_API_KEY: 'routes-key' }), { places: 'places-key', routes: 'routes-key' })
  assert.deepEqual(await call({ GOOGLE_MAPS_API_KEY: 'shared' }), { places: 'shared', routes: 'shared' })
  assert.deepEqual(await call({ GOOGLE_MAPS_API_KEY: 'shared', GOOGLE_ROUTES_API_KEY: ' ' }), { places: 'shared', routes: 'shared' })
  assert.deepEqual(await call({ GOOGLE_PLACES_API_KEY: 'places-key' }), { places: 'places-key', routes: null })
  assert.equal(routesFromEnv({ GOOGLE_PLACES_API_KEY: 'places-key' }, fetcher), null, 'a Places-only key leaves routes off')
})
