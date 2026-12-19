import assert from 'node:assert/strict'
import test from 'node:test'
import { levelOf, splitLevels } from './levels'

const place = (primaryType?: string, types?: string[]) => ({ id: 'g', name: 'X', coordinates: null, primaryType, types })

test('a stored level wins; otherwise the place types decide', () => {
  assert.equal(levelOf({ level: 'area', place: place('locality') }), 'area')
  assert.equal(levelOf({ place: place('locality', ['locality', 'political']) }), 'city')
  assert.equal(levelOf({ place: place('neighborhood', ['neighborhood', 'political']) }), 'area')
  assert.equal(levelOf({ place: place('buddhist_temple', ['tourist_attraction', 'point_of_interest']) }), 'place')
  assert.equal(levelOf({ place: null }), 'place')
})

test('splitLevels keeps the order inside each group', () => {
  const list = [
    { id: 'a', place: place('locality') }, { id: 'b', place: place('cafe') },
    { id: 'c', place: place('sublocality_level_1') }, { id: 'd', place: place('administrative_area_level_2') }, { id: 'e', place: null },
  ]
  const found = splitLevels(list)
  assert.deepEqual(found.cities.map(item => item.id), ['a', 'd'])
  assert.deepEqual(found.areas.map(item => item.id), ['c'])
  assert.deepEqual(found.places.map(item => item.id), ['b', 'e'])
})
