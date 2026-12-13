import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replayFetch } from '../model/fixtures.js'
import { createGooglePlaces } from './index.js'
import {
  closedHours, tamsuiHours, tamsuiSearch, placesFixtureNow, replayPlaceDetails, replayTextSearch,
  riversideSearch, unknownHours,
} from './fixtures.js'

const timezone = 'Asia/Taipei'
const day2 = '2026-11-21'
const point = (day: number, hour: number, minute = 0) => ({ date: { year: 2026, month: 11, day }, hour, minute })

test('Google Places keeps identically named locations separate and preserves missing coordinates', async () => {
  const replay = replayFetch(tamsuiSearch, riversideSearch)
  const places = createGooglePlaces({ fetch: (url, init) => {
    const mask = new Headers(init.headers).get('x-goog-fieldmask')
    assert.ok(mask?.includes('places.id'))
    assert.ok(mask?.includes('places.location'))
    assert.equal(JSON.parse(String(init.body)).textQuery.trim(), JSON.parse(String(init.body)).textQuery)
    return replay(url, init)
  } })
  assert.deepEqual(await places.searchPlaces('taipei', '  Tamsui Old Street '), [{
    id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', name: 'Tamsui Old Street', city: 'New Taipei City', address: 'Tamsui District, New Taipei, Taiwan',
    coordinates: { lat: 25.1689, lng: 121.4441 },
  }])
  assert.deepEqual(await places.searchPlaces('taipei', 'Riverside café'), [
    { id: 'place-riverside-newtaipei', name: 'Riverside café', city: 'New Taipei City', address: 'Danshui Riverside, New Taipei, Taiwan',
      coordinates: { lat: 25.1675, lng: 121.4430 } },
    { id: 'place-riverside-taipei', name: 'Riverside café', city: 'Taipei City', address: 'Datong District, Taipei, Taiwan',
      coordinates: null },
  ])
})

const component = (longText: string, types: string[], shortText = longText) => ({ longText, shortText, types: [...types, 'political'] })
const searchWith = (id: string, addressComponents: unknown[]) => replayTextSearch({ places: [{
  id, displayName: { text: 'Somewhere' }, formattedAddress: 'An address', addressComponents, location: { latitude: 1, longitude: 2 },
}] })
const cityOf = async (id: string, addressComponents: unknown[]) =>
  (await createGooglePlaces({ fetch: replayFetch(searchWith(id, addressComponents)) }).searchPlaces('t', 'somewhere'))[0]?.city

test('the city of a Taiwan place is the city or county, not the village or district Google puts at level 3', async () => {
  const taiwan = component('Taiwan', ['country'], 'TW')
  // The reported bug: a village (level 3) inside Tamsui District, New Taipei City.
  assert.equal(await cityOf('liming', [component('Liming Village', ['administrative_area_level_3']), component('Tamsui District', ['administrative_area_level_2']),
    component('New Taipei City', ['administrative_area_level_1']), taiwan]), 'New Taipei City')
  // Taipei: the district is level 3 and there may be no level 2 at all.
  assert.equal(await cityOf('xinyi', [component('Xinyi District', ['administrative_area_level_3']), component('Taipei City', ['administrative_area_level_1']), taiwan]), 'Taipei City')
  // A county, where Google also reports a locality for the town.
  assert.equal(await cityOf('hualien', [component('Hualien City', ['locality']), component('Hualien County', ['administrative_area_level_1']), taiwan]), 'Hualien County')
  // Without level 1 the next larger name still beats nothing, and the country's own name is never a city.
  assert.equal(await cityOf('no-l1', [component('Tamsui District', ['administrative_area_level_2']), taiwan]), 'Tamsui District')
  assert.equal(await cityOf('only-country', [component('Taiwan', ['administrative_area_level_1']), taiwan]), undefined)
})

test('outside Taiwan the city is still the locality, then the postal town, then the larger areas', async () => {
  const japan = component('Japan', ['country'], 'JP')
  const kyoto = [component('Higashiyama Ward', ['sublocality_level_1']), component('Kyoto', ['locality']), component('Kyoto Prefecture', ['administrative_area_level_1']), japan]
  assert.equal(await cityOf('kyoto', kyoto), 'Kyoto')
  assert.equal(await cityOf('osaka', [component('Osaka', ['locality']), component('Chuo Ward', ['administrative_area_level_3']), component('Osaka Prefecture', ['administrative_area_level_1']), japan]), 'Osaka')
  // Level 3 was the old fallback and still comes before the larger areas.
  assert.equal(await cityOf('rural', [component('Nakano Town', ['administrative_area_level_3']), component('Nagano Prefecture', ['administrative_area_level_1']), japan]), 'Nakano Town')
  assert.equal(await cityOf('uk', [component('Bath', ['postal_town']), component('England', ['administrative_area_level_1']), component('United Kingdom', ['country'], 'GB')]), 'Bath')
  assert.equal(await cityOf('state', [component('Wyoming', ['administrative_area_level_1']), component('United States', ['country'], 'US')]), 'Wyoming')
  assert.equal(await cityOf('none', []), undefined)
})

test('an empty search is not an upstream or response-format failure', async () => {
  const places = createGooglePlaces({ fetch: replayFetch(
    replayTextSearch({}), replayTextSearch({ places: [{ name: 'not a place result' }] }),
    replayTextSearch({ error: { status: 'RESOURCE_EXHAUSTED' } }, 429),
  ) })
  assert.deepEqual(await places.searchPlaces('taipei', ''), [])
  assert.deepEqual(await places.searchPlaces('taipei', 'No matching place'), [])
  await assert.rejects(places.searchPlaces('taipei', 'Malformed result'), { code: 'UPSTREAM_UNAVAILABLE', reason: 'invalid_response' })
  await assert.rejects(places.searchPlaces('taipei', 'Throttled'), { code: 'UPSTREAM_UNAVAILABLE', httpStatus: 429 })
})

test('facts report dated hours, confirmed closure, and unavailable hours as distinct values', async () => {
  const places = createGooglePlaces({ now: placesFixtureNow,
    fetch: replayFetch(tamsuiHours, tamsuiHours, unknownHours, closedHours, tamsuiHours) })
  assert.deepEqual(await places.facts('ChIJkf3MYFilQjQRxSE-z1AbDKQ', day2, timezone), { placeId: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ',
    openingIntervals: [{ start: '2026-11-21T01:00:00.000Z', end: '2026-11-21T09:00:00.000Z' }] })
  assert.deepEqual((await places.facts('ChIJkf3MYFilQjQRxSE-z1AbDKQ', '2026-11-22', timezone)).openingIntervals, [])
  assert.equal((await places.facts('place-riverside-newtaipei', day2, timezone)).openingIntervals, null)
  assert.deepEqual((await places.facts('place-riverside-taipei', day2, timezone)).openingIntervals, [])
  assert.equal((await places.facts('ChIJkf3MYFilQjQRxSE-z1AbDKQ', '2026-11-26', timezone)).openingIntervals, null)
})

test('an overnight period is clipped to the requested day, even when the trip uses a different timezone', async () => {
  const nightHours = replayPlaceDetails('night', { id: 'night', timeZone: { id: 'Asia/Taipei' },
    currentOpeningHours: { periods: [{ open: point(20, 22), close: point(21, 3, 30) }] } })
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: replayFetch(nightHours, nightHours, nightHours) })
  assert.deepEqual((await places.facts('night', day2, timezone)).openingIntervals, [
    { start: '2026-11-20T16:00:00.000Z', end: '2026-11-20T19:30:00.000Z' },
  ])
  assert.deepEqual((await places.facts('night', '2026-11-20', 'UTC')).openingIntervals, [
    { start: '2026-11-20T14:00:00.000Z', end: '2026-11-20T19:30:00.000Z' },
  ])
  assert.equal((await places.facts('night', '2026-11-25', 'UTC')).openingIntervals, null)
})

test('Google’s clipped 24-hour record includes the end of the last covered day', async () => {
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: replayFetch(replayPlaceDetails('always', {
    id: 'always', timeZone: { id: timezone }, currentOpeningHours: { periods: [
      { open: { ...point(19, 0), truncated: true }, close: { ...point(25, 23, 59), truncated: true } },
    ] },
  })) })
  assert.deepEqual((await places.facts('always', '2026-11-25', timezone)).openingIntervals, [
    { start: '2026-11-24T16:00:00.000Z', end: '2026-11-25T16:00:00.000Z' },
  ])
})

test('a known DST transition shifts the opening time without drifting the date', async () => {
  const places = createGooglePlaces({ now: () => new Date('2026-10-31T18:00:00Z'),
    fetch: replayFetch(replayPlaceDetails('cafe', { id: 'cafe', timeZone: { id: 'America/New_York' },
      currentOpeningHours: { periods: [{ open: point(1, 0), close: point(1, 4) }] },
    })) })
  assert.deepEqual((await places.facts('cafe', '2026-11-01', 'America/New_York')).openingIntervals, [
    { start: '2026-11-01T04:00:00.000Z', end: '2026-11-01T09:00:00.000Z' },
  ])
})

test('missing periods or a malformed period stay unknown, while HTTP and mismatched IDs are errors', async () => {
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: replayFetch(
    replayPlaceDetails('cafe', { id: 'cafe', timeZone: { id: timezone }, currentOpeningHours: { openNow: false } }),
    replayPlaceDetails('cafe', { id: 'cafe', timeZone: { id: timezone },
      currentOpeningHours: { periods: [{ open: point(21, 9) }] } }),
    replayPlaceDetails('cafe', { error: { status: 'UNAVAILABLE' } }, 503),
    replayPlaceDetails('cafe', { id: 'another-cafe' }),
  ) })
  assert.equal((await places.facts('cafe', day2, timezone)).openingIntervals, null)
  assert.equal((await places.facts('cafe', day2, timezone)).openingIntervals, null)
  await assert.rejects(places.facts('cafe', day2, timezone), { code: 'UPSTREAM_UNAVAILABLE', httpStatus: 503 })
  await assert.rejects(places.facts('cafe', day2, timezone), { code: 'UPSTREAM_UNAVAILABLE', reason: 'invalid_response' })
})

// Weekly hours as Google sends them: a day (0 is Sunday) and a time, no date.
const weekly = (open: [number, number, number], close?: [number, number, number]) => ({
  open: { day: open[0], hour: open[1], minute: open[2] }, ...(close && { close: { day: close[0], hour: close[1], minute: close[2] } }),
})

test('beyond the seven days of dated hours, the usual weekly hours answer and say so', async () => {
  const kit = (...details: Record<string, unknown>[]) => replayFetch(...details.map((detail, index) => replayPlaceDetails(`weekly${index}`, { id: `weekly${index}`, timeZone: { id: timezone }, ...detail })))
  const masks: (string | null)[] = []
  const fetch = kit(
    // Closed Mondays; Saturday 18:00 to Sunday 02:00 crosses midnight.
    { regularOpeningHours: { periods: [weekly([2, 9, 0], [2, 17, 0]), weekly([6, 18, 0], [0, 2, 0])] } },
    { regularOpeningHours: { periods: [weekly([2, 9, 0], [2, 17, 0]), weekly([6, 18, 0], [0, 2, 0])] } },
    { regularOpeningHours: { periods: [weekly([2, 9, 0], [2, 17, 0]), weekly([6, 18, 0], [0, 2, 0])] } },
    { regularOpeningHours: { periods: [weekly([0, 0, 0])] } },
    { regularOpeningHours: { periods: [weekly([2, 9, 0], [2, 17, 0])] }, businessStatus: 'CLOSED_TEMPORARILY' },
    { regularOpeningHours: { periods: [weekly([2, 9, 0])] } },
  )
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: (url, init) => { masks.push(new Headers(init.headers).get('x-goog-fieldmask')); return fetch(url, init) } })
  // 2026-12-22 is a Tuesday, 30 days ahead: open 09:00 to 17:00 Taipei time.
  assert.deepEqual(await places.facts('weekly0', '2026-12-22', timezone), { placeId: 'weekly0', regularHours: true,
    openingIntervals: [{ start: '2026-12-22T01:00:00.000Z', end: '2026-12-22T09:00:00.000Z' }] })
  assert.ok(masks[0]?.includes('regularOpeningHours.periods') && masks[0].includes('currentOpeningHours.periods'))
  // A Monday has no period: closed.
  assert.deepEqual((await places.facts('weekly1', '2026-12-21', timezone)).openingIntervals, [])
  // Saturday night crosses midnight: the Sunday 2026-12-27 holds its tail, 00:00 to 02:00, and Saturday its start, 18:00 to the end of the day.
  const sunday = await places.facts('weekly2', '2026-12-27', timezone)
  assert.deepEqual(sunday.openingIntervals, [{ start: '2026-12-26T16:00:00.000Z', end: '2026-12-26T18:00:00.000Z' }])
  // A 24-hour place is one period from Sunday 00:00 with no close: open the whole date.
  assert.deepEqual(await places.facts('weekly3', '2026-12-23', timezone), { placeId: 'weekly3', regularHours: true,
    openingIntervals: [{ start: '2026-12-22T16:00:00.000Z', end: '2026-12-23T16:00:00.000Z' }] })
  // A temporary closure is not in the weekly pattern, and a period without a close is malformed: both stay unknown.
  assert.deepEqual(await places.facts('weekly4', '2026-12-22', timezone), { placeId: 'weekly4', openingIntervals: null })
  assert.deepEqual(await places.facts('weekly5', '2026-12-22', timezone), { placeId: 'weekly5', openingIntervals: null })
})

test('the Saturday night period also reaches its own Saturday, and the date in the place zone decides the weekday', async () => {
  const hoursFor = (id: string) => replayPlaceDetails(id, { id, timeZone: { id: timezone },
    regularOpeningHours: { periods: [weekly([6, 18, 0], [0, 2, 0])] } })
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: replayFetch(hoursFor('night1'), hoursFor('night2')) })
  assert.deepEqual((await places.facts('night1', '2026-12-26', timezone)).openingIntervals, [{ start: '2026-12-26T10:00:00.000Z', end: '2026-12-26T16:00:00.000Z' }])
  // The trip is in UTC but the place is in Taipei: 2026-12-26 UTC runs 08:00 to 24:00 Taipei time on Saturday and then 00:00 to 08:00 Sunday.
  assert.deepEqual((await places.facts('night2', '2026-12-26', 'UTC')).openingIntervals, [{ start: '2026-12-26T10:00:00.000Z', end: '2026-12-26T18:00:00.000Z' }])
})

test('dated hours are still preferred inside their seven days, holiday closure included, and the weekly hours stay out of it', async () => {
  const both = (id: string, current: unknown) => replayPlaceDetails(id, { id, timeZone: { id: timezone }, currentOpeningHours: current,
    regularOpeningHours: { periods: [weekly([6, 9, 0], [6, 17, 0])] } })
  const places = createGooglePlaces({ now: placesFixtureNow, fetch: replayFetch(
    // 2026-11-21 is a Saturday: the dated hours say 10:00 to 12:00 (not the usual 09:00 to 17:00).
    both('dated', { periods: [{ open: { ...point(21, 10), day: 6 }, close: { ...point(21, 12), day: 6 } }] }),
    // A holiday: the dated hours are empty although the usual Saturday is open.
    both('holiday', { periods: [] }),
    both('later', { periods: [{ open: { ...point(21, 10), day: 6 }, close: { ...point(21, 12), day: 6 } }] }),
  ) })
  assert.deepEqual(await places.facts('dated', day2, timezone), { placeId: 'dated', openingIntervals: [{ start: '2026-11-21T02:00:00.000Z', end: '2026-11-21T04:00:00.000Z' }] })
  assert.deepEqual(await places.facts('holiday', day2, timezone), { placeId: 'holiday', openingIntervals: [] })
  // Saturday 2026-11-28 is past the dated hours: the usual 09:00 to 17:00.
  assert.deepEqual(await places.facts('later', '2026-11-28', timezone), { placeId: 'later', regularHours: true,
    openingIntervals: [{ start: '2026-11-28T01:00:00.000Z', end: '2026-11-28T09:00:00.000Z' }] })
})
