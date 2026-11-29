import type { Migration } from '../db/index.js'

// What the server learned from a linked page, so that Re-analyze and a second import of the same link do not fetch it again.
// Keyed by URL alone: the content is a public web page and holds nothing about a trip or a member. A row with `ok = 0` records
// that the page could not be read, and is kept only briefly.
export const linkPreviewMigration: Migration = {
  id: 'link-previews-v1',
  sql: `
    CREATE TABLE link_previews (
      url TEXT PRIMARY KEY NOT NULL,
      fetched_at INTEGER NOT NULL,
      ok INTEGER NOT NULL CHECK (ok IN (0, 1)),
      payload TEXT CHECK (payload IS NULL OR json_valid(payload))
    ) STRICT;
  `,
}
