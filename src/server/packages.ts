import { db } from "@/server/db";
import { packageExtras } from "@/server/db/schema";
import { recordAudit } from "@/server/audit";
import { localPackages } from "@/server/payments";

export type PackageExtra = {
  packageId: number;
  bonusPoints: number;
  validDays: number;
  recommended: boolean;
  channelPriceCents: number;
  updateBy: string;
  updateTime: string;
};

function toExtra(row: typeof packageExtras.$inferSelect): PackageExtra {
  return {
    packageId: row.packageId,
    bonusPoints: row.bonusPoints,
    validDays: row.validDays,
    recommended: row.recommended,
    channelPriceCents: row.channelPriceCents,
    updateBy: row.updateBy,
    updateTime: row.updateTime.toISOString(),
  };
}

export async function listPackageExtras(): Promise<PackageExtra[]> {
  const rows = await db.select().from(packageExtras);
  return rows.map(toExtra);
}

export async function adminPackageList() {
  return localPackages(true);
}

export async function savePackageExtra(
  adminId: string,
  input: {
    packageId: number;
    bonusPoints: number;
    validDays: number;
    recommended: boolean;
    channelPriceCents: number;
  },
): Promise<PackageExtra> {
  if (!Number.isInteger(input.packageId) || input.packageId <= 0) throw new Error("套餐 ID 错误");
  const bonusPoints = Math.max(0, Math.round(input.bonusPoints));
  const validDays = Math.max(0, Math.round(input.validDays));
  const channelPriceCents = Math.max(0, Math.round(input.channelPriceCents));

  const now = new Date();
  const [row] = await db
    .insert(packageExtras)
    .values({
      packageId: input.packageId,
      bonusPoints,
      validDays,
      recommended: input.recommended,
      channelPriceCents,
      updateBy: adminId,
    })
    .onConflictDoUpdate({
      target: packageExtras.packageId,
      set: {
        bonusPoints,
        validDays,
        recommended: input.recommended,
        channelPriceCents,
        updateBy: adminId,
        updateTime: now,
      },
    })
    .returning();

  await recordAudit({
    adminId,
    action: "package.extras.update",
    targetType: "package",
    targetId: String(input.packageId),
    after: { bonusPoints, validDays, recommended: input.recommended, channelPriceCents },
  });

  if (!row) throw new Error("保存套餐扩展失败");
  return toExtra(row);
}

/** 前台套餐：本地套餐 + 本地扩展。 */
export async function publicPackages() {
  return localPackages(false);
}
