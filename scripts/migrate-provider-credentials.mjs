import { createCipheriv, randomBytes } from "node:crypto";
import nextEnv from "@next/env";
import postgres from "postgres";

nextEnv.loadEnvConfig(process.cwd());

const apply = process.argv.includes("--apply");
const connectionString = process.env.DATABASE_URL;
const secret = (process.env.PAYMENT_CONFIG_SECRET || "").trim();

if (!connectionString) throw new Error("DATABASE_URL is required");
if (apply && !secret) throw new Error("Set PAYMENT_CONFIG_SECRET (32-byte base64) before applying");

function encrypt(value) {
  const key = Buffer.from(secret, "base64");
  if (key.length !== 32) throw new Error("Credential encryption key must decode to exactly 32 bytes");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ciphertext.toString("base64")].join(":");
}

const sql = postgres(connectionString, { prepare: false, max: 1, connect_timeout: 10 });
try {
  if (apply) {
    await sql`create table if not exists provider_credentials (
      provider varchar(64) primary key,
      api_key_cipher text not null,
      update_time timestamptz not null default now()
    )`;
    await sql`alter table provider_credentials enable row level security`;
  }
  const [table] = await sql`select to_regclass('public.provider_credentials') as name`;
  const [legacyRows, existingRows] = await Promise.all([
    sql`select provider, api_key from api_configs where trim(api_key) <> '' order by provider, id`,
    table?.name ? sql`select provider from provider_credentials` : Promise.resolve([]),
  ]);
  const existing = new Set(existingRows.map((row) => row.provider));
  const grouped = new Map();
  for (const row of legacyRows) {
    const keys = grouped.get(row.provider) ?? new Set();
    keys.add(row.api_key.trim());
    grouped.set(row.provider, keys);
  }
  const conflicts = [...grouped.entries()]
    .filter(([provider, keys]) => !existing.has(provider) && keys.size > 1)
    .map(([provider]) => provider);
  if (conflicts.length) {
    throw new Error(`Different legacy API Keys exist for provider(s): ${conflicts.join(", ")}. Unify each provider key in the admin UI, then rerun.`);
  }
  const pending = [...grouped.entries()].filter(([provider]) => !existing.has(provider));
  const legacyProviders = [...grouped.keys()];
  console.log(`${apply ? "Apply" : "Dry run"}: ${pending.length} provider key(s) to encrypt; ${legacyProviders.length} provider(s) with legacy model keys.`);
  if (legacyProviders.length) console.log(`Providers: ${legacyProviders.join(", ")}`);
  if (!apply) {
    console.log("Review the list above, then rerun with --apply to encrypt shared keys and clear plaintext api_configs.api_key values.");
    process.exitCode = 0;
  } else {
    await sql.begin(async (tx) => {
      for (const [provider, keys] of pending) {
        const [apiKey] = [...keys];
        await tx`insert into provider_credentials (provider, api_key_cipher, update_time) values (${provider}, ${encrypt(apiKey)}, now()) on conflict (provider) do nothing`;
      }
      if (legacyProviders.length) {
        await tx`update api_configs set api_key = '', update_time = now() where provider = any(${legacyProviders})`;
      }
    });
    console.log(`Migrated ${pending.length} provider credential(s) and cleared legacy plaintext keys for ${legacyProviders.length} provider(s).`);
    const [security] = await sql`
      select c.relrowsecurity as rls_enabled
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'provider_credentials'
    `;
    if (!security?.rls_enabled) throw new Error("provider_credentials RLS is not enabled");
    console.log("provider_credentials RLS: enabled");
  }
} finally {
  await sql.end({ timeout: 5 });
}
