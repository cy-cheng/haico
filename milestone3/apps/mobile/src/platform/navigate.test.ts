import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appleMapsUrl, googleDirectionsUrl, googleMapsUrl, isAppleMapsUrl } from './navigate'

const tamsui = { id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', name: 'Tamsui Old Street', address: 'Zhongzheng Rd, Tamsui District', coordinates: { lat: 25.1677, lng: 121.4455 } }

test('Google Maps opens the pin by coordinates and place ID', () => {
  assert.equal(googleMapsUrl(tamsui), 'https://www.google.com/maps/search/?api=1&query=25.1677,121.4455&query_place_id=ChIJkf3MYFilQjQRxSE-z1AbDKQ')
})

test('a place id that is not a Google one is left out, and a place without coordinates is searched by name', () => {
  assert.equal(googleMapsUrl({ ...tamsui, id: 'place-cafe' }), 'https://www.google.com/maps/search/?api=1&query=25.1677,121.4455')
  assert.equal(googleMapsUrl({ ...tamsui, coordinates: null, city: 'New Taipei' }),
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Tamsui Old Street Zhongzheng Rd, Tamsui District New Taipei')}`)
  assert.equal(googleMapsUrl({ ...tamsui, coordinates: { lat: 120, lng: 0 } }).includes('query=Tamsui'), true)
})

test('directions go to the coordinates by transit, with the place ID when there is one', () => {
  assert.equal(googleDirectionsUrl(tamsui), 'https://www.google.com/maps/dir/?api=1&destination=25.1677,121.4455&destination_place_id=ChIJkf3MYFilQjQRxSE-z1AbDKQ&travelmode=transit')
  assert.equal(googleDirectionsUrl({ ...tamsui, id: 'x' }), 'https://www.google.com/maps/dir/?api=1&destination=25.1677,121.4455&travelmode=transit')
  assert.equal(googleDirectionsUrl({ ...tamsui, coordinates: null }), null)
})

test('Apple Maps takes the coordinates and the name, and only that link shape is accepted', () => {
  const url = appleMapsUrl({ ...tamsui, name: 'Café & Bar (sample)' })
  assert.equal(url, 'maps://?ll=25.1677,121.4455&q=Caf%C3%A9%20%26%20Bar%20(sample)')
  assert.equal(isAppleMapsUrl(url!), true)
  assert.equal(appleMapsUrl({ ...tamsui, coordinates: null }), null)
  for (const bad of ['maps://?ll=1,2&q=x&saddr=evil', 'maps://evil?ll=1,2&q=x', 'http://maps.apple.com/', 'maps://?ll=1,2&q=a b', 'javascript:alert(1)']) assert.equal(isAppleMapsUrl(bad), false)
})
