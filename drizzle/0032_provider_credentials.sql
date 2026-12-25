-- Store one encrypted upstream API key per provider instead of copying it into each model config.
CREATE TABLE IF NOT EXISTS "provider_credentials" (
  "provider" varchar(64) PRIMARY KEY,
  "api_key_cipher" text NOT NULL,
  "update_time" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE "provider_credentials" ENABLE ROW LEVEL SECURITY;
