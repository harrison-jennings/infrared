-- Supports daily retention cleanup of notification metadata by age.
CREATE INDEX notification_log_by_created_at ON notification_log (created_at);
