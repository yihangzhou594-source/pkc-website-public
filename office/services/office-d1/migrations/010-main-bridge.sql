-- Empty short-lived SSO challenge state. No stored upstream access or refresh tokens.
CREATE TABLE IF NOT EXISTS oa_main_bridge_challenges (
 state_hash TEXT PRIMARY KEY,
 nonce_hash TEXT NOT NULL,
 audience TEXT NOT NULL CHECK(audience='pkc.example.invalid-to-oa'),
 view TEXT NOT NULL CHECK(view IN('home','matches','documents')),
 expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_main_bridge_expiry ON oa_main_bridge_challenges(expires_at);

