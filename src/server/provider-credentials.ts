import { inArray } from "drizzle-orm";

import { db } from "@/server/db";
import { apiConfigs, providerCredentials } from "@/server/db/schema";
import { decryptSecret, encryptSecret } from "@/server/secret-crypto";

/** Shared provider credentials are the source of truth. `legacyApiKey` is a transition fallback only. */
export async function resolveProviderApiKey(
  provider: string,
  legacyApiKey = "",
): Promise<string> {
  const key = provider.trim();
  if (!key) return legacyApiKey.trim();
  const [credential] = await db
    .select({ apiKeyCipher: providerCredentials.apiKeyCipher })
    .from(providerCredentials)
    .where(inArray(providerCredentials.provider, [key]))
    .limit(1);
  if (credential) return decryptSecret(credential.apiKeyCipher);
  return legacyApiKey.trim();
}

export async function resolveProviderApiKeys(providers: string[]): Promise<Map<string, string>> {
  const normalized = [...new Set(providers.map((provider) => provider.trim()).filter(Boolean))];
  if (!normalized.length) return new Map();
  const rows = await db
    .select({ provider: providerCredentials.provider, apiKeyCipher: providerCredentials.apiKeyCipher })
    .from(providerCredentials)
    .where(inArray(providerCredentials.provider, normalized));
  return new Map(rows.map((row) => [row.provider, decryptSecret(row.apiKeyCipher)]));
}

export async function providerCredentialProviders(providers: string[]): Promise<Set<string>> {
  const normalized = [...new Set(providers.map((provider) => provider.trim()).filter(Boolean))];
  if (!normalized.length) return new Set();
  const rows = await db
    .select({ provider: providerCredentials.provider })
    .from(providerCredentials)
    .where(inArray(providerCredentials.provider, normalized));
  return new Set(rows.map((row) => row.provider));
}

/** Save one encrypted key per provider and erase copied plaintext keys from model rows. */
export async function saveProviderApiKeys(providers: string[], apiKey: string): Promise<void> {
  const normalized = [...new Set(providers.map((provider) => provider.trim()).filter(Boolean))];
  const value = apiKey.trim();
  if (!normalized.length) throw new Error("请选择至少一个服务商");
  if (!value) throw new Error("请填写 API Key");
  const cipher = encryptSecret(value);
  await db.transaction(async (tx) => {
    for (const provider of normalized) {
      await tx
        .insert(providerCredentials)
        .values({ provider, apiKeyCipher: cipher, updateTime: new Date() })
        .onConflictDoUpdate({
          target: providerCredentials.provider,
          set: { apiKeyCipher: cipher, updateTime: new Date() },
        });
    }
    await tx.update(apiConfigs).set({ apiKey: "", updateTime: new Date() }).where(inArray(apiConfigs.provider, normalized));
  });
}

/** Backfill helper used by the explicit migration script; conflicting legacy values are rejected. */
export async function backfillProviderCredentials(): Promise<{
  migratedProviders: number;
  clearedModels: number;
  conflicts: string[];
}> {
  const rows = await db.select({ provider: apiConfigs.provider, apiKey: apiConfigs.apiKey }).from(apiConfigs);
  const groups = new Map<string, Set<string>>();
  for (const row of rows) {
    const provider = row.provider.trim();
    const key = row.apiKey.trim();
    if (!provider || !key) continue;
    const keys = groups.get(provider) ?? new Set<string>();
    keys.add(key);
    groups.set(provider, keys);
  }
  const conflicts = [...groups.entries()].filter(([, keys]) => keys.size > 1).map(([provider]) => provider);
  if (conflicts.length) return { migratedProviders: 0, clearedModels: 0, conflicts };

  let migratedProviders = 0;
  const providers = [...groups.entries()].filter(([, keys]) => keys.size === 1);
  await db.transaction(async (tx) => {
    for (const [provider, keys] of providers) {
      const apiKey = [...keys][0];
      const [existing] = await tx
        .select({ provider: providerCredentials.provider })
        .from(providerCredentials)
        .where(inArray(providerCredentials.provider, [provider]))
        .limit(1);
      if (!existing) {
        await tx.insert(providerCredentials).values({ provider, apiKeyCipher: encryptSecret(apiKey) });
        migratedProviders += 1;
      }
      await tx.update(apiConfigs).set({ apiKey: "", updateTime: new Date() }).where(inArray(apiConfigs.provider, [provider]));
    }
  });
  return { migratedProviders, clearedModels: providers.length, conflicts: [] };
}
