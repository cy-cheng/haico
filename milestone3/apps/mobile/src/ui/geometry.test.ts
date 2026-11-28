import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityLabels, lineBox, pointBefore, project, spread, type Frame } from './geometry'
import { categoryOf, memberColor, reactionCounts } from './tokens'

const frame: Frame = { width: 390, height: 600, insets: { top: 40, right: 30, bottom: 40, left: 30 } }
const inside = (point: { x: number; y: number }) => point.x >= frame.insets.left - 1e-6 && point.x <= frame.width - frame.insets.right + 1e-6
  && point.y >= frame.insets.top - 1e-6 && point.y <= frame.height - frame.insets.bottom + 1e-6

test('project keeps north up and every point inside the inner box', () => {
  const kyoto = { lat: 35.0116, lng: 135.7681 }
  const osaka = { lat: 34.6937, lng: 135.5023 }
  const [k, o] = project([kyoto, osaka], frame)
  assert.ok(k.y < o.y, 'Kyoto is drawn above Osaka')
  assert.ok(k.x > o.x, 'Kyoto is drawn east of Osaka')
  assert.ok(inside(k) && inside(o))
})

test('project centres a single point', () => {
  const [only] = project([{ lat: 34.69, lng: 135.5 }], frame)
  assert.deepEqual(only, { x: 195, y: 300 })
})

test('spread separates overlapping pins and keeps them inside the box', () => {
  const crowd = [{ x: 100, y: 100 }, { x: 100, y: 100 }, { x: 104, y: 101 }, { x: 31, y: 41 }, { x: 32, y: 40 }]
  const out = spread(crowd, 30, frame)
  for (let i = 0; i < out.length; i += 1) {
    assert.ok(inside(out[i]), `point ${i} stays inside`)
    for (let j = i + 1; j < out.length; j += 1) {
      assert.ok(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y) >= 29.5, `points ${i} and ${j} are at least 30px apart`)
    }
  }
})

test('spread leaves well separated pins where they are', () => {
  const points = [{ x: 60, y: 80 }, { x: 200, y: 300 }, { x: 320, y: 500 }]
  assert.deepEqual(spread(points, 30, frame), points)
})

test('city labels sit beyond each city, away from the other city', () => {
  const labels = cityLabels([
    { x: 250, y: 100, city: 'Kyoto' }, { x: 270, y: 140, city: 'Kyoto' },
    { x: 120, y: 420, city: 'Osaka' }, { x: 140, y: 480, city: 'Osaka' },
  ], frame)
  const kyoto = labels.find((label) => label.text === 'Kyoto')!
  const osaka = labels.find((label) => label.text === 'Osaka')!
  assert.ok(kyoto.y < 100)
  assert.ok(osaka.y > 480)
  assert.deepEqual(cityLabels([{ x: 1, y: 1, city: 'Osaka' }], frame), [])
})

test('line helpers measure a segment and step back from its end', () => {
  const box = lineBox({ x: 0, y: 0 }, { x: 30, y: 40 })
  assert.equal(box.length, 50)
  assert.equal(box.cx, 15)
  assert.deepEqual(pointBefore({ x: 0, y: 0 }, { x: 30, y: 40 }, 10), { x: 24, y: 32 })
})

test('categories come from candidate tags', () => {
  assert.equal(categoryOf(['Food']).key, 'food')
  assert.equal(categoryOf(['Sights']).label, 'Sights')
  assert.equal(categoryOf(['shopping']).key, 'shop')
  const transit = categoryOf(['Transit'])
  assert.equal(transit.key, 'other')
  assert.equal(transit.label, 'Transit')
  assert.equal(categoryOf(undefined).key, 'other')
})

test('member colours follow trip member order and reactions are counted', () => {
  const members = [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }]
  assert.equal(memberColor(members, 'mia'), '#b93a22')
  assert.equal(memberColor(members, 'alex'), '#2a4bb0')
  assert.match(memberColor(members, 'stranger'), /^#[0-9a-f]{6}$/)
  assert.deepEqual(reactionCounts([{ value: 'heart' }, { value: 'heart' }, { value: 'cross' }]), { heart: 2, check: 0, minus: 0, cross: 1 })
})
