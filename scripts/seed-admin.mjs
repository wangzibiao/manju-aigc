import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";

import postgres from "postgres";

const scrypt = promisify(scryptCallback);

process.loadEnvFile?.(".env.local");

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("缺少 DATABASE_URL，请在 .env.local 中配置");
  process.exit(1);
}

const username = (process.env.ADMIN_USERNAME || "admin").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || "admin123456";

const salt = randomBytes(16).toString("hex");
const derived = await scrypt(password, salt, 64);
const passwordHash = `scrypt$${salt}$${derived.toString("hex")}`;

const sql = postgres(connectionString, { prepare: false, max: 1 });

try {
  await sql`
    insert into admin_accounts (admin_id, username, password_hash, role, status)
    values (${username}, ${username}, ${passwordHash}, 'super_admin', 1)
    on conflict (admin_id) do update set
      username = excluded.username,
      password_hash = excluded.password_hash,
      role = 'super_admin',
      status = 1,
      update_time = now()
  `;

  const [{ count }] = await sql`select count(*)::int as count from packages`;
  if (Number(count) === 0) {
    await sql`
      insert into packages (name, points, price, remark, sort, status) values
        ('体验包', 100, 990, '适合新手体验', 10, 1),
        ('标准包', 500, 3990, '日常创作首选', 20, 1),
        ('专业包', 2000, 12900, '高频创作者', 30, 1)
    `;
    console.log("已写入默认套餐 3 条");
  }

  console.log(`管理员已就绪：${username}`);
} finally {
  await sql.end({ timeout: 5 });
}
