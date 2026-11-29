import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate } from '@waymark/contracts'
import { replayFetch } from '../model/fixtures.js'
import { categoryOfPlace, tagFromPlace } from './categories.js'
import { raoheSearch, stationSearch } from './fixtures.js'
import { createGooglePlaces } from './index.js'

const named = (name: string, primaryType?: string, types?: string[]) => ({ name, ...(primaryType && { primaryType }), ...(types && { types }) })

test('Google types map to the categories the app understands', () => {
  assert.equal(categoryOfPlace(named('Ay-Chung', 'restaurant', ['restaurant', 'food'])), 'Food')
  assert.equal(categoryOfPlace(named('Ramen Nagi', 'ramen_restaurant', ['ramen_restaurant', 'point_of_interest'])), 'Food')
  assert.equal(categoryOfPlace(named('Somewhere', undefined, ['cafe', 'food'])), 'Food')
  assert.equal(categoryOfPlace(named('Longshan Temple', 'buddhist_temple', ['buddhist_temple', 'place_of_worship', 'tourist_attraction'])), 'Sights')
  assert.equal(categoryOfPlace(named('Palace Museum', 'museum', ['museum', 'tourist_attraction'])), 'Sights')
  assert.equal(categoryOfPlace(named('Taipei Main Station', 'train_station', ['train_station', 'transit_station'])), 'Transit')
  assert.equal(categoryOfPlace(named('Taoyuan', 'international_airport', ['airport'])), 'Transit')
  assert.equal(categoryOfPlace(named('Ximen Hotel', 'hotel', ['hotel', 'lodging'])), 'Stay')
  assert.equal(categoryOfPlace(named('Eslite', 'shopping_mall', ['shopping_mall', 'book_store'])), 'Shopping')
  assert.equal(categoryOfPlace(named('Shilin Market', 'market', ['market'])), 'Shopping')
  assert.equal(categoryOfPlace(named('Corner shop', 'convenience_store')), 'Shopping')
})

test('the primary type decides, the order of the other types breaks ties, and a night market is somewhere to eat', () => {
  // A hotel with a restaurant is a place to stay; a station with a shop in it is still a station.
  assert.equal(categoryOfPlace(named('Grand', 'hotel', ['restaurant', 'hotel'])), 'Stay')
  assert.equal(categoryOfPlace(named('Taipei Main Station', undefined, ['transit_station', 'store'])), 'Transit')
  // Google files a night market under market (shopping); by name, and by its own type, it is Food.
  assert.equal(categoryOfPlace(named('Raohe Street Night Market', 'market', ['market', 'tourist_attraction', 'food'])), 'Food')
  assert.equal(categoryOfPlace(named('饒河街觀光夜市', 'market')), 'Food')
  assert.equal(categoryOfPlace(named('Somewhere', 'night_market')), 'Food')
})

test('a type that means nothing here leaves the place untagged', () => {
  assert.equal(categoryOfPlace(named('Some office', 'corporate_office', ['point_of_interest', 'establishment'])), undefined)
  assert.equal(categoryOfPlace(named('No types at all')), undefined)
})

const candidate = (tags?: string[]): Candidate => ({ id: 'c', label: 'x', state: 'unresolved', place: null, choices: [], sourceIds: [], votes: [], ...(tags && { tags }) })

test('tags that are already on a candidate are kept; the importer placeholder marker does not count as a category', () => {
  const place = { id: 'p', name: 'Taipei Main Station', coordinates: null, primaryType: 'train_station' }
  const fresh = candidate()
  tagFromPlace(fresh, place)
  assert.deepEqual(fresh.tags, ['Transit'])
  const extracted = candidate(['Food', 'Late night'])
  tagFromPlace(extracted, place)
  assert.deepEqual(extracted.tags, ['Food', 'Late night'])
  const shared = candidate(['shared-post'])
  tagFromPlace(shared, place)
  assert.deepEqual(shared.tags, ['shared-post', 'Transit'])
  const unknown = candidate()
  tagFromPlace(unknown, { id: 'q', name: 'Some office', coordinates: null, primaryType: 'corporate_office' })
  assert.equal(unknown.tags, undefined)
  tagFromPlace(unknown, null)
  assert.equal(unknown.tags, undefined)
})

test('the search asks for primaryType and types (both Text Search Pro fields) and keeps them on the place', async () => {
  const replay = replayFetch(raoheSearch, stationSearch)
  const masks: string[] = []
  const places = createGooglePlaces({ fetch: (url, init) => {
    masks.push(new Headers(init.headers).get('x-goog-fieldmask') ?? '')
    return replay(url, init)
  } })
  const [raohe] = await places.searchPlaces('taipei', 'Raohe Night Market')
  assert.equal(raohe.primaryType, 'market')
  assert.deepEqual(raohe.types, ['market', 'tourist_attraction', 'food', 'point_of_interest', 'establishment'])
  assert.equal(raohe.city, 'Taipei City')
  const [station] = await places.searchPlaces('taipei', 'Taipei Main Station')
  assert.equal(station.primaryType, 'train_station')
  for (const mask of masks) {
    assert.ok(mask.includes('places.primaryType') && mask.includes('places.types'), mask)
    // Nothing from the Enterprise tier (opening hours, rating, contact details) is requested by a search.
    assert.doesNotMatch(mask, /openingHours|rating|phone|website|reviews|priceLevel/i)
  }
})
