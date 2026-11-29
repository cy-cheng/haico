import type { ReplayStep } from '../model/fixtures.js'
import { PLACES_BASE_URL } from './index.js'

export const placesFixtureNow = () => new Date('2026-11-19T12:00:00Z')

export function replayTextSearch(body: unknown, status?: number): ReplayStep {
  return { url: `${PLACES_BASE_URL}:searchText`, method: 'POST', body, status }
}

export function replayPlaceDetails(id: string, body: unknown, status?: number): ReplayStep {
  return { url: `${PLACES_BASE_URL}/${encodeURIComponent(id)}`, method: 'GET', body, status }
}

export const tamsuiSearch = replayTextSearch({ places: [{
  id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', displayName: { text: 'Tamsui Old Street', languageCode: 'en' },
  formattedAddress: 'Tamsui District, New Taipei, Taiwan',
  addressComponents: [{ longText: 'New Taipei', types: ['locality', 'political'] }],
  location: { latitude: 25.1689, longitude: 121.4441 },
}] })

export const riversideSearch = replayTextSearch({ places: [
  { id: 'place-riverside-newtaipei', displayName: { text: 'Riverside café' }, formattedAddress: 'Danshui Riverside, New Taipei, Taiwan',
    addressComponents: [{ longText: 'New Taipei', types: ['locality', 'political'] }],
    location: { latitude: 25.1675, longitude: 121.4430 } },
  { id: 'place-riverside-taipei', displayName: { text: 'Riverside café' }, formattedAddress: 'Datong District, Taipei, Taiwan',
    addressComponents: [{ longText: 'Taipei', types: ['locality', 'political'] }] },
] })

export const tamsuiHours = replayPlaceDetails('ChIJkf3MYFilQjQRxSE-z1AbDKQ', {
  id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', businessStatus: 'OPERATIONAL', timeZone: { id: 'Asia/Taipei' },
  currentOpeningHours: { periods: [{
    open: { date: { year: 2026, month: 11, day: 21 }, day: 6, hour: 9, minute: 0 },
    close: { date: { year: 2026, month: 11, day: 21 }, day: 6, hour: 17, minute: 0 },
  }] },
})

export const unknownHours = replayPlaceDetails('place-riverside-newtaipei', {
  id: 'place-riverside-newtaipei', businessStatus: 'OPERATIONAL', timeZone: { id: 'Asia/Taipei' },
})

export const closedHours = replayPlaceDetails('place-riverside-taipei', {
  id: 'place-riverside-taipei', timeZone: { id: 'Asia/Taipei' }, businessStatus: 'CLOSED_TEMPORARILY',
  currentOpeningHours: { periods: [] },
})
