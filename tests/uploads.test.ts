import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { db } from "@/server/db";
import { storageObjects } from "@/server/db/schema";
import {
  deleteObject,
  presignGetUrl,
  publicObjectUrl,
  putObject,
  type StorageConfig,
} from "@/server/object-store";
import {
  absoluteMediaUrl,
  cleanupExpiredObjects,
  deleteStoredMedia,
  migrateLocalUploadsToS3,
  storageRedirectUrl,
  uploadToStorage,
} from "@/server/storage";
import { uploadMedia } from "@/server/uploads";

let tempRoot = "";
let fakeS3: ReturnType<typeof createServer>;
let s3Base = "";
let lastRequest = { method: "", url: "", headers: {} as Record<string, unknown>, body: "" };
let s3Status = 200;

function s3Handler(req: IncomingMessage, res: ServerResponse): void {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => {
    lastRequest = {
      method: req.method ?? "",
      url: req.url ?? "",
      headers: req.headers,
      body: Buffer.concat(chunks).toString("latin1"),
    };
    res.writeHead(s3Status, { "content-type": "application/xml" });
    res.end(s3Status === 200 ? "" : "<Error/>");
  });
}

function s3Config(overrides: Partial<StorageConfig> = {}): StorageConfig {
  return {
    enabled: true,
    endpoint: s3Base,
    region: "us-east-1",
    bucket: "bucket",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "secret-example",
    forcePathStyle: true,
    publicBaseUrl: "",
    keyPrefix: "pfx",
    signedUrlTtl: 3600,
    originalRetentionDays: 90,
    finalRetentionDays: 0,
    ...overrides,
  };
}

beforeAll(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "manju-storage-"));
  process.env.MEDIA_DIR = tempRoot;
  process.env.STORAGE_LOCAL_ONLY = "1";
  process.env.PUBLIC_BASE_URL = "http://media.test";
  fakeS3 = createServer(s3Handler);
  await new Promise<void>((resolve) => fakeS3.listen(0, "127.0.0.1", resolve));
  s3Base = `http://127.0.0.1:${(fakeS3.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    fakeS3.close((error) => (error ? reject(error) : resolve())),
  );
  await rm(tempRoot, { recursive: true, force: true });
  delete process.env.MEDIA_DIR;
  delete process.env.STORAGE_LOCAL_ONLY;
  delete process.env.PUBLIC_BASE_URL;
});

const createdKeys: string[] = [];

afterEach(async () => {
  for (const key of createdKeys) {
    await db.delete(storageObjects).where(eq(storageObjects.key, key));
  }
  createdKeys.length = 0;
});

describe("本地磁盘回退", () => {
  it("S3 未配置时落本地，返回站内短地址并记录台账", async () => {
    const stored = await uploadToStorage(
      new File([Buffer.from("hello")], "demo.png", { type: "image/png" }),
      { folder: "zz_local", userId: null },
    );
    createdKeys.push(stored.key);

    expect(stored.backend).toBe("local");
    expect(stored.url).toBe(`/api/media/${stored.key}`);
    expect(await readFile(path.join(tempRoot, stored.key), "utf8")).toBe("hello");

    const [row] = await db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.key, stored.key));
    expect(row.backend).toBe("local");
    expect(row.size).toBe(5);
    expect(row.kind).toBe("final");
    expect(row.expiresAt).toBeNull();
  });

  it("指定 original 时按原始文件保留天数记到期", async () => {
    const stored = await uploadToStorage(
      new File([Buffer.from("ref")], "ref.png", { type: "image/png" }),
      { folder: "zz_orig", kind: "original" },
    );
    createdKeys.push(stored.key);

    const [row] = await db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.key, stored.key));
    expect(row.kind).toBe("original");
    expect(row.expiresAt).toBeInstanceOf(Date);
    expect((row.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
  });

  it("无公开基址时把本地对象转存为临时公网地址", async () => {
    const stored = await uploadToStorage(
      new File([Buffer.from("tmp")], "tmp.png", { type: "image/png" }),
      { folder: "zz_tmp" },
    );
    createdKeys.push(stored.key);

    delete process.env.PUBLIC_BASE_URL;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ downloadLink: "https://d.tmpfile.link/x/tmp.png" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    try {
      expect(await absoluteMediaUrl(stored.url)).toBe("https://d.tmpfile.link/x/tmp.png");
    } finally {
      process.env.PUBLIC_BASE_URL = "http://media.test";
      vi.unstubAllGlobals();
    }
  });

  it("绝对地址优先使用 PUBLIC_BASE_URL；本地对象没有签名跳转", async () => {
    const stored = await uploadToStorage(
      new File([Buffer.from("img")], "abs.png", { type: "image/png" }),
      { folder: "zz_abs" },
    );
    createdKeys.push(stored.key);

    expect(await absoluteMediaUrl(stored.url)).toBe(`http://media.test${stored.url}`);
    expect(await storageRedirectUrl(stored.key)).toBeNull();
  });

  it("删除会移除本地文件并把台账置为 deleted", async () => {
    const stored = await uploadToStorage(
      new File([Buffer.from("bye")], "bye.png", { type: "image/png" }),
      { folder: "zz_del" },
    );
    createdKeys.push(stored.key);

    await deleteStoredMedia(stored.url);
    await expect(stat(path.join(tempRoot, stored.key))).rejects.toThrow();
    const [row] = await db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.key, stored.key));
    expect(row.status).toBe("deleted");
  });

  it("uploadMedia 返回可被供应商拉取的绝对地址", async () => {
    const result = await uploadMedia(
      new File([Buffer.from("abc")], "sample.png", { type: "image/png" }),
    );
    const key = result.url.replace("http://media.test/api/media/", "");
    createdKeys.push(key);
    expect(result.url.startsWith("http://media.test/api/media/uploads/")).toBe(true);
    expect(result.size).toBe(3);
    const [row] = await db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.key, key));
    expect(row.kind).toBe("original");
  });

  it("拒绝超过 100MB、空文件和图片/视频/音频以外的类型", async () => {
    const fake = { size: 101 * 1024 * 1024, type: "video/mp4", name: "big.mp4" } as unknown as File;
    await expect(uploadMedia(fake)).rejects.toThrow("100MB");
    await expect(
      uploadMedia(new File([Buffer.from("x")], "doc.pdf", { type: "application/pdf" })),
    ).rejects.toThrow("仅支持");
  });
});

describe("S3 兼容签名（本地假服务）", () => {
  it("PUT 使用 path-style、签名头和 payload hash", async () => {
    s3Status = 200;
    const fullKey = await putObject(
      s3Config(),
      "a/b.png",
      new Uint8Array(Buffer.from("payload")),
      "image/png",
    );
    expect(fullKey).toBe("pfx/a/b.png");
    expect(lastRequest.method).toBe("PUT");
    expect(lastRequest.url).toBe("/bucket/pfx/a/b.png");
    expect(lastRequest.body).toBe("payload");
    expect(lastRequest.headers["content-type"]).toBe("image/png");
    expect(String(lastRequest.headers.authorization)).toContain(
      "Credential=AKIDEXAMPLE/",
    );
    expect(String(lastRequest.headers.authorization)).toContain("/s3/aws4_request");
    expect(String(lastRequest.headers["x-amz-content-sha256"])).toMatch(/^[0-9a-f]{64}$/);
  });

  it("虚拟主机风格不带 bucket 路径，publicBaseUrl 直接拼公开地址", async () => {
    const config = s3Config({ forcePathStyle: false, endpoint: "https://s3.example.com" });
    expect(presignGetUrl(config, "a/b.png")).toContain(
      "https://bucket.s3.example.com/pfx/a/b.png?",
    );
    expect(
      publicObjectUrl(s3Config({ publicBaseUrl: "https://cdn.example.com" }), "a/b.png"),
    ).toBe("https://cdn.example.com/pfx/a/b.png");
  });

  it("预签名包含有效期和签名，删除 404 视为成功", async () => {
    const signed = presignGetUrl(s3Config(), "a/b.png", 600);
    expect(signed).toContain("/bucket/pfx/a/b.png?");
    expect(signed).toContain("X-Amz-Expires=600");
    expect(signed).toContain("X-Amz-Signature=");

    s3Status = 404;
    await expect(deleteObject(s3Config(), "a/b.png")).resolves.toBeUndefined();
    expect(lastRequest.method).toBe("DELETE");
  });

  it("上传失败抛出带状态码的错误", async () => {
    s3Status = 500;
    await expect(
      putObject(s3Config(), "err.png", new Uint8Array(Buffer.from("x")), "image/png"),
    ).rejects.toThrow("HTTP 500");
    s3Status = 200;
  });
});

describe("存量迁移与到期清理", () => {
  it("迁移默认 dry-run，未配置 S3 时拒绝真实迁移", async () => {
    const key = "zz_migrate/legacy.png";
    await mkdir(path.join(tempRoot, "zz_migrate"), { recursive: true });
    await writeFile(path.join(tempRoot, key), "legacy");

    const dry = await migrateLocalUploadsToS3({ limit: 100 });
    expect(dry.dryRun).toBe(true);
    expect(dry.keys).toContain(key);
    expect(dry.migrated).toBe(0);

    const real = await migrateLocalUploadsToS3({ dryRun: false, limit: 100 });
    expect(real.ready).toBe(false);
    expect(real.errors[0]).toContain("未就绪");
    await rm(path.join(tempRoot, "zz_migrate"), { recursive: true, force: true });
  });

  it("清理到期对象会删文件并标记 deleted", async () => {
    const key = "zz_expire/old.png";
    await mkdir(path.join(tempRoot, "zz_expire"), { recursive: true });
    await writeFile(path.join(tempRoot, key), "old");
    await db.insert(storageObjects).values({
      key,
      backend: "local",
      folder: "zz_expire",
      fileName: "old.png",
      contentType: "image/png",
      size: 3,
      url: `/api/media/${key}`,
      kind: "original",
      expiresAt: new Date(Date.now() - 60_000),
    });
    createdKeys.push(key);

    const result = await cleanupExpiredObjects({ limit: 50 });
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(result.failed).toBe(0);
    await expect(stat(path.join(tempRoot, key))).rejects.toThrow();
    const [row] = await db
      .select()
      .from(storageObjects)
      .where(eq(storageObjects.key, key));
    expect(row.status).toBe("deleted");
  });
});
