import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { localDate } from '../planner/time.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { addDays, daysBetween } from '../trip/shift.js'
import { defaultDatabasePath, demoShiftDays, isDemoTrip, openDatabase, readDemoFixture, readTrip, seedDemo, transaction } from './index.js'

const usage = 'Usage: npm run seed:demo -- [--fresh] [--days N | --start YYYY-MM-DD]'
const args = process.argv.slice(2)
let fresh = false
let startsIn = 14
let startDate: string | null = null
for (let i = 0; i < args.length; i++) {
  const arg = args[i]!
  if (arg === '--fresh') fresh = true
  else if (arg === '--days' && /^\d{1,4}$/.test(args[i + 1] ?? '')) startsIn = Number(args[++i])
  else if (arg === '--start' && /^\d{4}-\d{2}-\d{2}$/.test(args[i + 1] ?? '')) startDate = args[++i]!
  else throw new Error(usage)
}

const fixture = readDemoFixture()
// The sample trip starts N days from today (in the trip's own time zone), so its days are always ahead: the Routes adapter only
// answers for departures from a week back to about 100 days ahead.
const first = startDate ?? addDays(localDate(new Date().toISOString(), fixture.trip.timezone), startsIn)
const options = { startDate: first }
const last = addDays(first, daysBetween(fixture.trip.firstDate, fixture.trip.lastDate))

const path = fresh
  ? join(mkdtempSync(join(tmpdir(), 'waymark-demo-')), 'waymark.sqlite')
  : resolve(process.env.WAYMARK_DB_PATH || defaultDatabasePath)
const db = openDatabase(path)
try {
  const outcome = transaction(db, () => {
    const inserted = seedDemo(db, options)
    if (!isDemoTrip(db)) return 'foreign' as const
    // A demo that is already there keeps the dates it has; the review change must match them.
    seedReviewDemo(db, inserted ? options : { startDate: readTrip(db, 'taipei')!.trip.firstDate })
    return inserted ? 'new' as const : 'existing' as const
  })
  if (outcome === 'foreign') {
    console.log('A trip already uses the demo ID or channel. Use --fresh for a separate database.')
  } else {
    console.log('Taipei Fall Trip demo available.')
    const trip = readTrip(db, 'taipei')!.trip
    const today = localDate(new Date().toISOString(), trip.timezone)
    console.log('Trip dates: %s to %s (%s), starting %d days from today (%s).', trip.firstDate, trip.lastDate, trip.timezone, daysBetween(today, trip.firstDate), today)
    if (outcome === 'new') console.log('The accepted itinerary and the Day 3 change p7 use these dates (%d days after the fixture\'s).', demoShiftDays(options))
    else console.log('This database already had the demo, so its trip and decisions were kept. Use --fresh for a new copy dated from today.')
  }
  console.log('Database:', path)
} finally {
  db.close()
}
