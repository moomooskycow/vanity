-- Times are milliseconds since 1970. look is the cover, and art the picture on it or '' (both ink/look.js). live_* is what visitors see, and NULL when a piece is not public.
CREATE TABLE pieces (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  look INTEGER NOT NULL DEFAULT 0,
  art TEXT NOT NULL DEFAULT '',
  rev INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  slug TEXT,
  live_title TEXT,
  live_body TEXT,
  live_look INTEGER,
  live_art TEXT,
  live_rev INTEGER,
  first_live_at INTEGER,
  live_at INTEGER,
  deleted_at INTEGER
) STRICT;
CREATE INDEX pieces_by_edit ON pieces (updated_at);
CREATE INDEX pieces_by_release ON pieces (first_live_at) WHERE live_rev IS NOT NULL;

-- Every address a piece has had. A row is never removed, so an old link never leads to another piece.
CREATE TABLE slugs (
  slug TEXT PRIMARY KEY,
  piece_id TEXT NOT NULL REFERENCES pieces (id)
) STRICT;

-- parts: one bit for each copy (PARTS in writing/store.js), added together as they arrive.
CREATE TABLE media (
  hash TEXT PRIMARY KEY,
  type TEXT,
  size INTEGER,
  facts TEXT,
  parts INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

-- The only files visitors can fetch, and which copies of them. A picture shown in a style does not give away the original.
CREATE TABLE live_media (
  hash TEXT NOT NULL REFERENCES media (hash),
  piece_id TEXT NOT NULL REFERENCES pieces (id),
  parts INTEGER NOT NULL,
  PRIMARY KEY (hash, piece_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX live_media_by_piece ON live_media (piece_id);
