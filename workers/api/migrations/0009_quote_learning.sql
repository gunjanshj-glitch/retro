-- What the agency changed on each quote it sent, so the next quotation for the same or an overlapping
-- trip can move towards it (packages/core/atlas/engine/learning.ts).
--
-- One row per request: a newer sent revision replaces the row for its request, so a quote revised three
-- times counts once, at its final form. `record` is a LearningRecord (JSON) and carries no names, emails
-- or request ids: it is what the planner fetches. Flights and hotels are never in it.
CREATE TABLE IF NOT EXISTS quote_learning (
  id          TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL,
  request_id  TEXT NOT NULL REFERENCES quotation_request(id),
  revision_id TEXT NOT NULL,
  created_by  TEXT,
  -- Sorted unique place ids joined by ',' (a trip's identity for matching and listing).
  place_key   TEXT NOT NULL,
  record      TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_learning_request ON quote_learning (request_id);
CREATE INDEX IF NOT EXISTS idx_learning_created ON quote_learning (created_at DESC);
