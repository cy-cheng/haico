import type { ReplayStep } from '../model/fixtures.js'
import { ROUTES_URL } from './index.js'

// Synthetic computeRoutes responses in Google's wire shape. The lines, stops and fares are made up for replay tests.
export const routesFixtureNow = () => new Date('2026-11-19T12:00:00Z')

export function replayRoutes(body: unknown, status?: number): ReplayStep {
  return { url: ROUTES_URL, method: 'POST', body, status }
}

const walk = (seconds: number, text: string) => ({ travelMode: 'WALK', staticDuration: `${seconds}s`, navigationInstruction: { instructions: text } })
const ride = (seconds: number, vehicle: string, line: string, from: string, to: string) => ({
  travelMode: 'TRANSIT', staticDuration: `${seconds}s`,
  transitDetails: { stopDetails: { departureStop: { name: from }, arrivalStop: { name: to } }, headsign: to, stopCount: 3,
    transitLine: { name: line + ' Line', nameShort: line, vehicle: { type: vehicle, name: { text: vehicle === 'BUS' ? 'Bus' : 'Subway' } } } },
})

// Two alternatives: a subway ride with a known fare, and a bus plus a transfer with no fare.
export const transitRoutes = replayRoutes({ routes: [
  { duration: '1260s', staticDuration: '1260s', travelAdvisory: { transitFare: { currencyCode: 'TWD', units: '25' } },
    legs: [{ steps: [walk(240, 'Walk to Taipei Main Station'), ride(780, 'SUBWAY', 'BL', 'Taipei Main Station', 'Ximen'), walk(120, 'Walk to the temple'), walk(120, 'Turn left')] }] },
  { duration: '1800s', legs: [{ steps: [ride(900, 'BUS', '208', 'Taipei Main Station', 'Ximen'), ride(600, 'BUS', '307', 'Ximen', 'Longshan Temple'), walk(300, 'Walk')] }] },
] })

export const walkRoute = replayRoutes({ routes: [
  { duration: '1110s', legs: [{ steps: [walk(600, 'Head east'), walk(510, 'Turn right onto Dihua Street')] }] },
] })

// Google answers 200 with an empty object when it has no route, which is how bicycling looks in many regions.
export const noRoute = replayRoutes({})

export const driveRoute = replayRoutes({ routes: [{ duration: '420s', legs: [{ steps: [{ travelMode: 'DRIVE', staticDuration: '420s' }] }] }] })

export const routesUnavailable = replayRoutes({ error: { status: 'UNAVAILABLE' } }, 503)
