-- Notice emails. A notice is one email per recipient for a domain or certificate
-- threshold: a certificate whose renewal is overdue (then 3 days before it expires), a domain
-- expiring (30, then 7 days ahead), name servers changed, or DNSSEC broken. Notices never open
-- incidents, so they have a log of their own, counted with alerts under the daily cap. Rows are
-- created as 'pending' and sent by the monitoring cycle. Recipient addresses are never stored.
CREATE TABLE notice_log (
  -- Also the Resend idempotency key: notice/<notice key>/<recipient slot>.
  id                  TEXT    NOT NULL PRIMARY KEY,
  -- Which threshold, such as certificate/www.example.com/2027-03-03T12:00:00.000Z/overdue.
  notice_key          TEXT    NOT NULL,
  kind                TEXT    NOT NULL
    CHECK (kind IN ('certificate', 'domain_expiring', 'name_servers', 'dnssec')),
  -- JSON: what the email says, as read when the notice was raised, so a retried send is identical.
  payload             TEXT    NOT NULL,
  recipient_slot      INTEGER NOT NULL CHECK (recipient_slot >= 0),
  recipient_label     TEXT,
  status              TEXT    NOT NULL CHECK (status IN ('pending', 'sent', 'failed', 'suppressed')),
  attempts            INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at          TEXT    NOT NULL,
  attempted_at        TEXT,
  sent_at             TEXT,
  provider_message_id TEXT,
  failure_code        TEXT,
  delivered_at        TEXT,
  opened_at           TEXT,
  bounced_at          TEXT,
  CHECK ((status = 'sent') = (sent_at IS NOT NULL))
) WITHOUT ROWID;

CREATE INDEX notice_log_pending ON notice_log (created_at) WHERE status = 'pending';
CREATE INDEX notice_log_sent ON notice_log (sent_at) WHERE status = 'sent';
CREATE INDEX notice_log_by_created_at ON notice_log (created_at);
CREATE INDEX notice_log_by_message ON notice_log (provider_message_id)
  WHERE provider_message_id IS NOT NULL;

-- When a domain's DNSSEC state was first read as it is now, so a break is noticed once.
ALTER TABLE domains ADD COLUMN dnssec_since TEXT;
