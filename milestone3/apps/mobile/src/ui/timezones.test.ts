import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allZones, commonZones, filterZones, formatOffset, isKnownZone, utcOffsetMinutes, zoneOption, zoneTitle } from './timezones'

test('offsets are formatted the way people say them', () => {
  assert.equal(formatOffset(480), 'UTC+8')
  assert.equal(formatOffset(-300), 'UTC−5')
  assert.equal(formatOffset(330), 'UTC+5:30')
  assert.equal(formatOffset(-210), 'UTC−3:30')
  assert.equal(formatOffset(0), 'UTC')
})

test('the offset of a zone follows daylight saving at the given instant', () => {
  const winter = Date.parse('2026-01-15T12:00:00Z')
  const summer = Date.parse('2026-07-15T12:00:00Z')
  assert.equal(utcOffsetMinutes('Asia/Taipei', winter), 480)
  assert.equal(utcOffsetMinutes('Asia/Taipei', summer), 480)
  assert.equal(utcOffsetMinutes('Europe/London', winter), 0)
  assert.equal(utcOffsetMinutes('Europe/London', summer), 60)
  assert.equal(utcOffsetMinutes('America/New_York', winter), -300)
  assert.equal(utcOffsetMinutes('America/New_York', summer), -240)
  assert.equal(utcOffsetMinutes('Asia/Kolkata', winter), 330)
  assert.equal(utcOffsetMinutes('Mars/Base', winter), null)
  assert.equal(zoneOption('Asia/Tokyo', winter).offsetLabel, 'UTC+9')
  assert.equal(zoneOption('Mars/Base', winter).offsetLabel, '')
})

test('the list has every common zone the app promises, UTC and no duplicates', () => {
  const zones = allZones()
  for (const zone of ['Asia/Taipei', 'Asia/Tokyo', 'Asia/Seoul', 'Asia/Hong_Kong', 'Asia/Singapore', 'Asia/Bangkok', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC']) {
    assert.ok(zones.includes(zone), zone)
  }
  assert.equal(new Set(zones).size, zones.length)
  assert.ok(commonZones.every(isKnownZone), 'the curated fallback only names real zones')
})

test('search matches names, spaces for underscores and offsets', () => {
  const at = Date.parse('2026-01-15T12:00:00Z')
  const options = ['Asia/Tokyo', 'Asia/Hong_Kong', 'Asia/Taipei', 'Europe/London', 'America/New_York', 'Asia/Kolkata'].map((zone) => zoneOption(zone, at))
  const names = (query: string) => filterZones(options, query).map((option) => option.zone)
  assert.deepEqual(names(''), options.map((option) => option.zone))
  assert.deepEqual(names('tokyo'), ['Asia/Tokyo'])
  assert.deepEqual(names('hong kong'), ['Asia/Hong_Kong'])
  assert.deepEqual(names('new york'), ['America/New_York'])
  assert.deepEqual(names('utc+9'), ['Asia/Tokyo'])
  assert.deepEqual(names('+5:30'), ['Asia/Kolkata'])
  assert.deepEqual(names('asia ta'), ['Asia/Taipei'])
  assert.deepEqual(names('atlantis'), [])
  assert.equal(names('asia').length, 4)
})

test('titles read well', () => {
  assert.equal(zoneTitle('America/Argentina/Buenos_Aires'), 'America / Argentina / Buenos Aires')
})
