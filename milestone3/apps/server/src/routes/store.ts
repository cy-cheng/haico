import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { RouteOption } from '@waymark/contracts'
import { transaction, type Migration } from '../db/index.js'

// Route options the app was shown. `choose_route` names one by ID, so the server must remember what each ID meant.
export const routesMigration: Migration = {
  id: 'routes-v1',
  sql: `
    CREATE TABLE route_options (
      trip_id TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
      from_stop_id TEXT NOT NULL, to_stop_id TEXT NOT NULL, depart_at TEXT NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (trip_id, id)
    ) STRICT;
  `,
}

export type StoredRouteOption = {
  option: RouteOption; version: number; fromStopId: string; toStopId: string; departAt: string
}

// The ID binds the adapter's option to one accepted version, one leg and one departure time.
export function boundOptionId(version: number, fromStopId: string, toStopId: string, departAt: string, adapterId: string): string {
  return 'ro-' + createHash('sha256').update(JSON.stringify([version, fromStopId, toStopId, departAt, adapterId])).digest('hex').slice(0, 20)
}

export function saveRouteOptions(db: DatabaseSync, tripId: string, bound: Omit<StoredRouteOption, 'option'> & { options: RouteOption[] }): void {
  const insert = db.prepare(`INSERT INTO route_options VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(trip_id, id) DO UPDATE SET payload = excluded.payload`)
  transaction(db, () => {
    for (const option of bound.options) {
      insert.run(tripId, option.id, bound.version, bound.fromStopId, bound.toStopId, bound.departAt, JSON.stringify(option))
    }
  })
}

export function findRouteOption(db: DatabaseSync, tripId: string, id: string): StoredRouteOption | null {
  const row = db.prepare('SELECT version, from_stop_id, to_stop_id, depart_at, payload FROM route_options WHERE trip_id = ? AND id = ?').get(tripId, id)
  return row ? {
    option: JSON.parse(String(row.payload)) as RouteOption, version: Number(row.version),
    fromStopId: String(row.from_stop_id), toStopId: String(row.to_stop_id), departAt: String(row.depart_at),
  } : null
}
