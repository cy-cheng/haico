import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import type { TripView } from '@waymark/contracts'
import { runCommand } from '../review/service.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { shiftDates } from '../trip/shift.js'
import { isDemoTrip, listTrips, migrate, openDatabase, readTrip, saveTrip, seedDemo, testDatabase, transaction } from './index.js'

test('a seeded file reopens with its version, sources and membership intact', t => {
  const dir = mkdtempSync(join(tmpdir(), 'waymark-db-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'nested', 'test.sqlite')
  const fixture = JSON.parse(readFileSync(new URL('../../../../fixtures/trip-view.json', import.meta.url), 'utf8'))
  const first = openDatabase(path)
  try {
    assert.equal(seedDemo(first), true)
    assert.deepEqual(readTrip(first, 'taipei'), fixture)
    assert.equal(isDemoTrip(first), true)
    const updated = readTrip(first, 'taipei')!
    updated.collection = 'paused'
    saveTrip(first, updated)
  } finally {
    first.close()
  }
  const second = openDatabase(path)
  try {
    assert.equal(seedDemo(second), false)
    const saved = readTrip(second, 'taipei')!
    assert.equal(saved.collection, 'paused')
    assert.deepEqual(saved.accepted, fixture.accepted)
    assert.deepEqual(saved.memory.sources, fixture.memory.sources)
    assert.deepEqual(listTrips(second, 'mia'), [fixture.trip])
    assert.deepEqual(listTrips(second, 'visitor'), [])
  } finally {
    second.close()
  }
})

test('migrations are atomic, immutable and replayable', t => {
  const db = testDatabase()
  t.after(() => db.close())
  const migration = { id: 'test-1', sql: 'CREATE TABLE replay_test(value TEXT)' }
  migrate(db, [migration])
  migrate(db, [migration])
  assert.throws(() => migrate(db, [{ ...migration, sql: 'SELECT 10' }]), /changed/)
  assert.throws(() => migrate(db, [{ id: 'test-bad', sql: 'CREATE TABLE scratch(n); SELECT * FROM missing' }]))
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'scratch'").get(), undefined)
  assert.equal(db.prepare("SELECT id FROM migrations WHERE id = 'test-bad'").get(), undefined)
  const add = db.prepare('INSERT INTO replay_test(value) VALUES (?)')
  transaction(db, () => {
    add.run('outer')
    assert.throws(() => transaction(db, () => { add.run('inner'); throw new Error('abort inner') }))
    add.run('kept')
  })
  assert.deepEqual(db.prepare('SELECT value FROM replay_test ORDER BY rowid').all().map(row => row.value), ['outer', 'kept'])
})

test('demo seeding preserves colliding user trips and isolated test connections', t => {
  const source = testDatabase()
  const user = testDatabase()
  t.after(() => { source.close(); user.close() })
  seedDemo(source)
  const ownTrip = readTrip(source, 'taipei')!
  ownTrip.trip.name = 'My real trip'
  saveTrip(user, ownTrip)
  assert.equal(seedDemo(user), false)
  assert.equal(isDemoTrip(user), false)
  assert.equal(readTrip(user, 'taipei')?.trip.name, 'My real trip')
  assert.equal(readTrip(source, 'taipei')?.trip.name, 'Taipei Fall Trip')
})

const fixtureTrip = () => JSON.parse(readFileSync(new URL('../../../../fixtures/trip-view.json', import.meta.url), 'utf8')) as TripView
const allTimes = (view: TripView, itinerary = view.accepted!.itinerary) => itinerary.days.flatMap(day => [day.date, day.departAt,
  ...[...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])].flatMap(stop => [stop.start, stop.end])])

test('the demo seed can move the sample trip to other dates, with every date and time consistent and message times left alone', () => {
  const db = testDatabase()
  const fixture = fixtureTrip()
  assert.equal(seedDemo(db, { startDate: '2026-12-13' }), true)
  seedReviewDemo(db, { startDate: '2026-12-13' })
  const view = readTrip(db, 'taipei')!
  assert.deepEqual([view.trip.firstDate, view.trip.lastDate], ['2026-12-13', '2026-12-15'])
  assert.deepEqual(view.accepted!.itinerary.days.map(day => day.date), ['2026-12-13', '2026-12-14', '2026-12-15'])
  // Every itinerary time is the fixture's, 23 days later, on the same wall clock and in the same zone.
  assert.deepEqual(allTimes(view), allTimes(fixture).map(time => shiftDates(time, 23, 'Asia/Taipei')))
  assert.equal(view.accepted!.itinerary.days[0]!.departAt, '2026-12-13T10:00:00+08:00')
  assert.deepEqual(view.memory.sources.filter(source => source.id !== 'm3'), fixture.memory.sources, 'when people wrote does not move')
  assert.equal(view.memory.sources.find(source => source.id === 'm3')!.at, '2026-11-19T21:02:00+08:00')
  assert.deepEqual(view.memory.summaries, fixture.memory.summaries)
  // The pending change p7 moved with the trip, so it still builds on the same base and applies cleanly.
  const [p7] = view.pending
  assert.equal(p7!.id, 'p7')
  assert.deepEqual(p7!.base, { planVersion: 1, memoryRevision: 4 })
  assert.equal(p7!.preview.days[2]!.departAt, '2026-12-15T11:00:00+08:00')
  assert.deepEqual(p7!.preview.days[2]!.stops.map(stop => stop.id), ['sLunch', 'sMeet'])
  // Differences speak of days and trip-local clock times, so moving the trip leaves them as they were.
  assert.deepEqual(p7!.differences, ['Day 3 departure 08:30 → 11:00', 'Day 3 · Remove Chiang Kai-shek Memorial Hall'])
  const applied = runCommand(db, 'taipei', 'alex', 'k', { kind: 'decide', proposalId: 'p7', action: 'apply' })
  assert.equal(applied.accepted!.version, 2)
  assert.equal(applied.accepted!.itinerary.days[2]!.departAt, '2026-12-15T11:00:00+08:00')
  db.close()
})

test('without a start date the seed keeps the fixture dates, which the tests that read the fixture rely on', () => {
  const db = testDatabase()
  seedDemo(db)
  seedReviewDemo(db)
  const view = readTrip(db, 'taipei')!
  assert.deepEqual(view.trip, fixtureTrip().trip)
  assert.equal(view.pending[0]!.preview.days[2]!.departAt, '2026-11-22T11:00:00+08:00')
  db.close()
})

test('npm run seed:demo starts the sample trip N days from today and prints the dates it used', () => {
  const dir = mkdtempSync(join(tmpdir(), 'waymark-seed-'))
  try {
    const script = fileURLToPath(new URL('./seed-demo.ts', import.meta.url))
    const run = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', script, ...args],
      { env: { ...process.env, WAYMARK_DB_PATH: join(dir, 'demo.sqlite') }, encoding: 'utf8' })
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const inDays = (n: number) => new Date(Date.parse(today + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)
    const first = run()
    assert.equal(first.status, 0, first.stderr)
    assert.match(first.stdout, new RegExp(`Trip dates: ${inDays(14)} to ${inDays(16)} \\(Asia/Taipei\\), starting 14 days from today`))
    const db = openDatabase(join(dir, 'demo.sqlite'))
    assert.equal(readTrip(db, 'taipei')!.trip.firstDate, inDays(14))
    db.close()
    assert.notEqual(run('--days', 'soon').status, 0)
    const again = run('--days', '30')
    assert.match(again.stdout, /already had the demo/)
    assert.match(again.stdout, new RegExp(`Trip dates: ${inDays(14)} to ${inDays(16)}`), 'it reports the dates in the file, not the ones asked for')
    const fixed = spawnSync(process.execPath, ['--import', 'tsx', script, '--start', '2027-01-05'],
      { env: { ...process.env, WAYMARK_DB_PATH: join(dir, 'other.sqlite') }, encoding: 'utf8' })
    assert.match(fixed.stdout, /Trip dates: 2027-01-05 to 2027-01-07/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the sample trip carries what the offline demo shows: a category and the group votes on every place, and one set of city names', () => {
  const db = testDatabase()
  try {
    seedDemo(db)
    const view = readTrip(db, 'taipei')!
    const categories = new Set(['Food', 'Sights', 'Transit', 'Stay', 'Shopping'])
    for (const candidate of view.memory.candidates) {
      assert.ok(candidate.tags?.length && candidate.tags.every(tag => categories.has(tag)), candidate.id + ' has a category tag')
    }
    const tags = Object.fromEntries(view.memory.candidates.map(candidate => [candidate.id, candidate.tags![0]]))
    assert.deepEqual([tags.tamsui, tags.lunch, tags.station, tags.longshan], ['Food', 'Food', 'Transit', 'Sights'])
    // Votes in member order (Mia, Alex, Ben, Yuki); a member who has not voted yet is simply absent.
    const votes = (id: string) => view.memory.candidates.find(candidate => candidate.id === id)!.votes
    assert.deepEqual(votes('wharf'), [{ memberId: 'mia', value: 'heart' }, { memberId: 'alex', value: 'heart' }, { memberId: 'ben', value: 'check' }])
    assert.equal(votes('longshan').find(vote => vote.memberId === 'alex')?.value, 'minus')
    assert.deepEqual(votes('station'), [])
    // The places use the names Google gives Taiwan cities (see places/index.ts), so a place added live joins the same city filter.
    assert.deepEqual(view.trip.details?.cities, ['Taipei City', 'New Taipei City'])
    const cities = new Set(view.memory.candidates.map(candidate => candidate.place?.city))
    assert.deepEqual([...cities].sort(), ['New Taipei City', 'Taipei City'])
  } finally {
    db.close()
  }
})
