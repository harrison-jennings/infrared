-- Alert email delivery log. Rows are created as 'pending' in the same batch as the incident change
-- that causes them (an outbox), then delivered after that batch commits. Recipient addresses are
-- never stored: a row refers to its recipient by position in the configured recipient list.

CREATE TABLE notification_log (
  -- Also the Resend idempotency key: incident-<event>/<incident ID>/<recipient slot>.
  id                  TEXT    NOT NULL PRIMARY KEY,
  incident_id         TEXT    NOT NULL,
  event_type          TEXT    NOT NULL CHECK (event_type IN ('opened', 'recovered')),
  recipient_slot      INTEGER NOT NULL CHECK (recipient_slot >= 0),
  status              TEXT    NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'suppressed')),
  attempts            INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at          TEXT    NOT NULL,
  attempted_at        TEXT,
  sent_at             TEXT,
  provider_message_id TEXT,
  failure_code        TEXT,
  CHECK ((status = 'sent') = (sent_at IS NOT NULL))
) WITHOUT ROWID;

CREATE INDEX notification_log_by_incident ON notification_log (incident_id);

-- Small partial indexes for the delivery queue and the daily cap.
CREATE INDEX notification_log_pending ON notification_log (created_at) WHERE status = 'pending';
CREATE INDEX notification_log_sent ON notification_log (sent_at) WHERE status = 'sent';
