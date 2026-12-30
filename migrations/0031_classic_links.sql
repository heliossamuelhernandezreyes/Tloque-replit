-- An editorial cross-reference never changes the imported byline or its provenance.
CREATE TABLE IF NOT EXISTS classic_links (
  profile_key text NOT NULL,
  book_id integer NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  created_by integer NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_key, book_id)
);
CREATE INDEX IF NOT EXISTS classic_links_by_book ON classic_links(book_id);
