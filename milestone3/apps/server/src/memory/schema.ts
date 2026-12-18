import type { Migration } from '../db/index.js'

// Memory itself (sources, candidates, summaries, revision) lives in the trip snapshot. These tables hold what the snapshot
// cannot: when each collection epoch began, the original media of each collected message (for Re-analyze), and the Google
// places the server has shown to this trip (so `resolve` can bind a place the client picked from a search).
export const memoryMigration: Migration = {
  id: 'memory-v1',
  sql: `
    CREATE TABLE memory_collections (
      trip_id TEXT NOT NULL, epoch INTEGER NOT NULL, started_at INTEGER NOT NULL,
      scope TEXT NOT NULL CHECK (json_valid(scope)),
      PRIMARY KEY (trip_id, epoch)
    ) STRICT;
    CREATE TABLE memory_sources (
      trip_id TEXT NOT NULL, source_id TEXT NOT NULL, epoch INTEGER NOT NULL,
      media TEXT NOT NULL CHECK (json_valid(media)),
      transcript TEXT,
      PRIMARY KEY (trip_id, source_id)
    ) STRICT;
    CREATE TABLE memory_places (
      trip_id TEXT NOT NULL, place_id TEXT NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (trip_id, place_id)
    ) STRICT;
  `,
}

// The words a member used for a place ("士林官邸") next to the name Google gave it ("Chiang Kai-Shek Shilin Residence"), so the same
// words in the next message find the place already saved instead of searching again. Kept per place ID, so a merge or a switch of
// branch does not lose them.
export const memoryAliasMigration: Migration = {
  id: 'memory-aliases-v1',
  sql: `
    CREATE TABLE memory_aliases (
      trip_id TEXT NOT NULL, place_id TEXT NOT NULL, alias TEXT NOT NULL,
      PRIMARY KEY (trip_id, place_id, alias)
    ) STRICT;
  `,
}
