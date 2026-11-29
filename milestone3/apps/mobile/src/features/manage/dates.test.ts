import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, addMonths, cellState, daysBetween, describeRange, isRealDate, monthGrid, monthOf, rangeHint, resolveRange, tapDate, tripLength } from './dates'

test('real dates only', () => {
  assert.ok(isRealDate('2026-02-28'))
  assert.ok(isRealDate('2028-02-29'))
  assert.ok(!isRealDate('2026-02-29'))
  assert.ok(!isRealDate('2026-2-3'))
  assert.ok(!isRealDate('12/05/2026'))
})

test('day arithmetic crosses months and years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(daysBetween('2026-12-05', '2026-12-07'), 2)
  assert.equal(tripLength('2026-12-05', '2026-12-07'), 3)
  assert.equal(tripLength('2026-12-05', '2026-12-05'), 1)
})

test('months step across the year edge', () => {
  assert.deepEqual(addMonths({ year: 2026, month: 12 }, 1), { year: 2027, month: 1 })
  assert.deepEqual(addMonths({ year: 2026, month: 1 }, -1), { year: 2025, month: 12 })
  assert.deepEqual(addMonths({ year: 2026, month: 3 }, 24), { year: 2028, month: 3 })
  assert.deepEqual(monthOf('2026-11-29'), { year: 2026, month: 11 })
})

test('the month grid is whole weeks starting on Sunday', () => {
  const grid = monthGrid({ year: 2026, month: 11 }) // Nov 1 2026 is a Sunday
  assert.equal(grid.length, 5)
  assert.ok(grid.every((week) => week.length === 7))
  assert.equal(grid[0][0].date, '2026-11-01')
  assert.ok(grid[0][0].inMonth)
  assert.equal(grid[4][1].date, '2026-11-30')
  assert.equal(grid[4][2].date, '2026-12-01')
  assert.ok(!grid[4][2].inMonth)
  const december = monthGrid({ year: 2026, month: 12 }) // starts on a Tuesday
  assert.equal(december[0][0].date, '2026-11-29')
  assert.ok(!december[0][0].inMonth)
  assert.equal(december[0][2].date, '2026-12-01')
  assert.equal(december.flat().filter((cell) => cell.inMonth).length, 31)
  assert.equal(monthGrid({ year: 2026, month: 2 }).length, 4) // 28 days from a Sunday
  assert.equal(monthGrid({ year: 2024, month: 3 }).length, 6)
})

test('taps build a range: start, end, earlier day, restart', () => {
  let range = tapDate({ start: null, end: null }, '2026-12-05')
  assert.deepEqual(range, { start: '2026-12-05', end: null })
  range = tapDate(range, '2026-12-07')
  assert.deepEqual(range, { start: '2026-12-05', end: '2026-12-07' })
  assert.deepEqual(tapDate(range, '2026-12-20'), { start: '2026-12-20', end: null }, 'a tap after a complete range starts over')
  assert.deepEqual(tapDate({ start: '2026-12-05', end: null }, '2026-12-02'), { start: '2026-12-02', end: null }, 'an earlier day moves the start')
  assert.deepEqual(tapDate({ start: '2026-12-05', end: null }, '2026-12-05'), { start: '2026-12-05', end: '2026-12-05' }, 'the same day twice is a one-day trip')
})

test('a trip cannot be longer than 90 days', () => {
  assert.deepEqual(tapDate({ start: '2026-12-01', end: null }, '2027-02-28'), { start: '2026-12-01', end: '2027-02-28' }) // 90 days exactly
  assert.deepEqual(tapDate({ start: '2026-12-01', end: null }, '2027-03-01'), { start: '2027-03-01', end: null })
})

test('a lone first tap resolves to a one-day trip', () => {
  assert.equal(resolveRange({ start: null, end: null }), null)
  assert.deepEqual(resolveRange({ start: '2026-12-05', end: null }), { first: '2026-12-05', last: '2026-12-05' })
  assert.deepEqual(resolveRange({ start: '2026-12-05', end: '2026-12-08' }), { first: '2026-12-05', last: '2026-12-08' })
})

test('cells say where they sit in the range', () => {
  const range = { start: '2026-12-05', end: '2026-12-08' }
  assert.equal(cellState(range, '2026-12-05'), 'start')
  assert.equal(cellState(range, '2026-12-06'), 'inside')
  assert.equal(cellState(range, '2026-12-08'), 'end')
  assert.equal(cellState(range, '2026-12-09'), 'none')
  assert.equal(cellState({ start: '2026-12-05', end: null }, '2026-12-05'), 'only')
  assert.equal(cellState({ start: '2026-12-05', end: '2026-12-05' }, '2026-12-05'), 'only')
  assert.equal(cellState({ start: null, end: null }, '2026-12-05'), 'none')
})

test('the range reads aloud with its length', () => {
  assert.equal(describeRange('2026-12-05', '2026-12-07'), 'Dec 5 – Dec 7, 2026 · 3 days')
  assert.equal(describeRange('2026-12-05', '2026-12-05'), 'Dec 5, 2026 · 1 day')
  assert.equal(describeRange('2026-12-30', '2027-01-02'), 'Dec 30, 2026 – Jan 2, 2027 · 4 days')
  assert.equal(describeRange('', ''), 'Choose dates')
  assert.match(rangeHint({ start: null, end: null }), /first day/)
  assert.match(rangeHint({ start: '2026-12-05', end: null }), /last day/)
  assert.match(rangeHint({ start: '2026-12-05', end: '2026-12-07' }), /3 days/)
})
