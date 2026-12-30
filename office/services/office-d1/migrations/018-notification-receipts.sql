-- Private, version-scoped read receipts; not legal service or business approval.
CREATE TABLE IF NOT EXISTS oa_notification_receipts (
 recipient_key TEXT NOT NULL CHECK(length(recipient_key)=64),
 item_key TEXT NOT NULL CHECK(length(item_key)=64),
 seen_at TEXT NOT NULL,
 PRIMARY KEY(recipient_key,item_key)
) WITHOUT ROWID;
