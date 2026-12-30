-- Alert email: the label of the recipient each email went to, and delivery events reported by
-- Resend's webhooks. Addresses are still never stored; a label is a name such as "Personal inbox".

ALTER TABLE notification_log ADD COLUMN recipient_label TEXT;

-- When Resend reported the email delivered, first opened, or bounced. Each is set once.
ALTER TABLE notification_log ADD COLUMN delivered_at TEXT;
ALTER TABLE notification_log ADD COLUMN opened_at TEXT;
ALTER TABLE notification_log ADD COLUMN bounced_at TEXT;

-- Webhooks find an email by the ID Resend gave it when it was sent.
CREATE INDEX notification_log_by_message ON notification_log (provider_message_id)
  WHERE provider_message_id IS NOT NULL;
