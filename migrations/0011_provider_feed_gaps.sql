-- When each provider status feed went unread for longer than 15 minutes, so an incident can say
-- which feeds infrared couldn't read while it was happening, rather than claim that no provider
-- reported anything. A gap starts at the feed's last good read and ends at the next one; shorter
-- gaps, when the feed never read Unknown, aren't recorded. The gap still open lives in system_state
-- ("provider_feeds"), with the time each feed was first read. Kept 90 days, like provider events.
CREATE TABLE provider_feed_gaps (
  provider    TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  ended_at    TEXT NOT NULL,
  PRIMARY KEY (provider, started_at)
) WITHOUT ROWID;

CREATE INDEX provider_feed_gaps_by_end ON provider_feed_gaps (ended_at);
