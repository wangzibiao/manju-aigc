#!/usr/bin/env node
/**
 * 把本地运行中的站点快照成可发布的静态演示站（dist/）。
 * 用法：先启动 dev/生产服务（默认 http://127.0.0.1:3000），再执行
 *   node scripts/capture-static-demo.mjs
 * 可用 DEMO_BASE 覆盖源地址。
 *
 * 只保留公开营销页；去掉全部脚本、登录态与动态接口依赖，
 * 其余内部链接在演示站内指向对应页面，未收录的页面点击时提示。
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.DEMO_BASE || "http://127.0.0.1:3000").replace(/\/+$/, "");
const OUT = path.join(root, "dist");
/** 浏览器渲染后的 DOM（由 Playwright 打开本地站点后导出到 .tmp-demo/） */
const CAPTURE = path.join(root, ".tmp-demo");

const ROUTES = [
  { src: "/", out: "index.html" },
  { src: "/douyin", out: "douyin.html" },
  { src: "/xiaohongshu", out: "xiaohongshu.html" },
  { src: "/help", out: "help.html" },
  { src: "/tutorial", out: "tutorial.html" },
  { src: "/download", out: "download.html" },
  { src: "/inspirations", out: "inspirations.html" },
  { src: "/cases", out: "cases.html" },
];

/** 站内可跳转的页面 */
const PAGE_MAP = new Map(ROUTES.map((r) => [r.src, r.out === "index.html" ? "/" : `/${r.out}`]));

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";

async function fetchChecked(url, label) {
  const res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow" });
  if (!res.ok) throw new Error(`${label} 请求失败：${res.status} ${url}`);
  return res;
}

async function fetchText(url, label) {
  return (await fetchChecked(url, label)).text();
}

async function fetchBuffer(url, label) {
  return Buffer.from(await (await fetchChecked(url, label)).arrayBuffer());
}

const cssCache = new Map();
const imageCache = new Map();

function safeName(url) {
  const u = new URL(url, BASE);
  const base = decodeURIComponent(path.basename(u.pathname)) || "asset";
  const stem = base.replace(/\.[^.]+$/, "") || base;
  const clean = stem.replace(/[^\w.\-\u4e00-\u9fa5]+/g, "_").slice(-80);
  const hash = createHash("sha1").update(u.pathname + u.search).digest("hex").slice(0, 8);
  return `${hash}-${clean}`;
}

/** 本地化 CSS，保留 /_next/... 绝对路径（站点部署在域名根目录）。 */
async function localizeCss(href) {
  if (cssCache.has(href)) return;
  const rel = href.replace(/^\//, "");
  const target = path.join(OUT, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, await fetchBuffer(`${BASE}${href}`, "CSS"));
  cssCache.set(href, true);
}

/** 把任意图片地址下载到 dist/media 下，返回站内路径。 */
async function localizeImage(url, group) {
  const absolute = new URL(url, BASE).toString();
  if (imageCache.has(absolute)) return imageCache.get(absolute);
  const ext = (() => {
    const p = new URL(absolute).pathname;
    const m = /\.(jpe?g|png|webp|gif|svg|avif|mp4|webm)$/i.exec(p);
    return m ? m[1].toLowerCase() : "jpg";
  })();
  const name = `${safeName(absolute)}.${ext}`;
  const rel = `media/${group}/${name}`;
  const target = path.join(OUT, rel);
  await mkdir(path.dirname(target), { recursive: true });
  try {
    await writeFile(target, await fetchBuffer(absolute, "图片"));
  } catch (error) {
    console.warn(`[demo] 图片下载失败，已跳过：${absolute}（${error.message}）`);
    return null;
  }
  const local = `/${rel}`;
  imageCache.set(absolute, local);
  return local;
}

function stripRuntime(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*rel="(?:preload|modulepreload)"[^>]*as="script"[^>]*>/gi, "")
    .replace(/<link\b[^>]*rel="modulepreload"[^>]*>/gi, "")
    .replace(/<next-route-announcer\b[^>]*>[\s\S]*?<\/next-route-announcer>/gi, "")
    .replace(/<div hidden=""><!--\$--><!--\/\$--><\/div>/g, "")
    .replace(/\sdisabled=""/g, "")
    .replace(/\saria-disabled="true"/g, "");
}

async function transformPage(route) {
  let raw;
  try {
    raw = await readFile(path.join(CAPTURE, route.out), "utf8");
  } catch {
    console.warn(`[demo] 未找到渲染快照 .tmp-demo/${route.out}，回退到服务端 HTML`);
    raw = await fetchText(`${BASE}${route.src}`, `页面 ${route.src}`);
  }
  let html = stripRuntime(raw);

  // CSS
  const cssHrefs = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/gi)].map(
    (m) => m[1],
  );
  for (const href of cssHrefs) {
    if (href.startsWith("/_next/")) await localizeCss(href.split("?")[0]);
  }

  // favicon
  if (html.includes("/favicon.ico")) {
    try {
      const buf = await fetchBuffer(`${BASE}/favicon.ico`, "favicon");
      await writeFile(path.join(OUT, "favicon.ico"), buf);
    } catch {
      /* 忽略 */
    }
    html = html.replace(/href="\/favicon\.ico[^"]*"/gi, 'href="/favicon.ico"');
  }

  // 图片：接口媒体、外部站外图，统一落到 /media
  const imgSources = [...html.matchAll(/\ssrc="([^"]+)"/gi)].map((m) => m[1]);
  for (const src of new Set(imgSources)) {
    let group = null;
    if (src.startsWith("/api/media/")) group = "api";
    else if (/^https?:\/\//i.test(src)) group = "external";
    if (!group) continue;
    const local = await localizeImage(src, group);
    if (local) {
      html = html.replaceAll(`src="${src}"`, `src="${local}"`);
      // 顺带处理 srcset 中同一地址
      html = html.replaceAll(src, local);
    }
  }

  // 链接：演示站内页面直达，其余功能页拦截
  html = html.replace(/href="([^"]*)"/gi, (whole, href) => {
    if (
      href.startsWith("#") ||
      href.startsWith("mailto:") ||
      href.startsWith("tel:") ||
      href.startsWith("/_next/") ||
      href.startsWith("/sites/") ||
      href.startsWith("/media/") ||
      href === "/favicon.ico"
    ) {
      return whole;
    }
    if (PAGE_MAP.has(href)) return `href="${PAGE_MAP.get(href)}"`;
    if (/^https?:\/\//i.test(href)) return `${whole} target="_blank" rel="noopener noreferrer"`;
    if (href.startsWith("/")) return `href="#" data-demo-link="${href}"`;
    return whole;
  });

  // 演示说明
  html = html.replace(
    /<head>/i,
    `<head><meta name="robots" content="noindex,nofollow"/>`,
  );
  html = html.replace(/<\/body>/i, `${demoUi()}</body>`);
  return html;
}

function demoUi() {
  return `
<style>
  #demo-badge{position:fixed;left:16px;bottom:16px;z-index:9999;display:flex;align-items:center;gap:8px;
    padding:8px 12px;border-radius:999px;font:500 12px/1.4 Inter,"Microsoft YaHei",Arial,sans-serif;
    color:#e9ddff;background:rgba(20,16,42,.9);border:1px solid rgba(205,176,255,.28);
    box-shadow:0 10px 30px rgba(0,0,0,.35);backdrop-filter:blur(8px)}
  #demo-badge b{color:#f0abfc;font-weight:600}
  #demo-close{margin-left:2px;cursor:pointer;color:#9d92b8;background:none;border:0;font-size:14px;line-height:1;padding:0}
  #demo-mask{position:fixed;inset:0;z-index:10000;display:none;align-items:center;justify-content:center;
    background:rgba(5,4,14,.6);backdrop-filter:blur(3px);padding:20px}
  #demo-mask.open{display:flex}
  #demo-card{width:100%;max-width:380px;border-radius:18px;padding:26px 24px 20px;text-align:center;
    color:#f8f5ff;background:#171331;border:1px solid rgba(205,176,255,.22);box-shadow:0 24px 60px rgba(0,0,0,.5);
    font:400 14px/1.7 Inter,"Microsoft YaHei",Arial,sans-serif}
  #demo-card h3{margin:0 0 8px;font-size:17px;font-weight:600;color:#fff}
  #demo-card p{margin:0 0 6px;color:#b9b0cf}
  #demo-card small{color:#867d9d;font-size:12px}
  #demo-card button{margin-top:16px;width:100%;height:40px;border:0;border-radius:10px;cursor:pointer;
    color:#fff;font-size:14px;background:linear-gradient(100deg,#d946ef,#a855f7)}
</style>
<div id="demo-badge"><span>静态演示版</span><b>交互功能需在正式站点使用</b><button id="demo-close" aria-label="关闭提示">×</button></div>
<div id="demo-mask" role="dialog" aria-modal="true" aria-label="演示提示">
  <div id="demo-card">
    <h3>静态演示页面</h3>
    <p>这里展示的是页面视觉与内容，登录、解析、生成、购买等操作需要连接后端服务，演示站不提供这些功能。</p>
    <small>如需完整功能，请访问正式部署的站点。</small>
    <button type="button" id="demo-ok">我知道了</button>
  </div>
</div>
<script>
(function(){
  var mask=document.getElementById('demo-mask');
  function open(){mask.classList.add('open')}
  function close(){mask.classList.remove('open')}
  document.getElementById('demo-ok').addEventListener('click',close);
  mask.addEventListener('click',function(e){if(e.target===mask)close()});
  document.getElementById('demo-close').addEventListener('click',function(){
    var b=document.getElementById('demo-badge'); if(b) b.style.display='none';
  });
  document.addEventListener('click',function(e){
    var a=e.target.closest?e.target.closest('a[data-demo-link]'):null;
    if(a){e.preventDefault();open();return}
    var btn=e.target.closest?e.target.closest('button:not(#demo-ok):not(#demo-close)'):null;
    if(btn && !btn.closest('#demo-card')){e.preventDefault();open()}
  },true);
  document.addEventListener('submit',function(e){e.preventDefault();open()},true);
})();
</script>`;
}

async function main() {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });

  for (const route of ROUTES) {
    const html = await transformPage(route);
    const target = path.join(OUT, route.out);
    await writeFile(target, html, "utf8");
    console.log(`[demo] ${route.src} -> dist/${route.out} (${(html.length / 1024).toFixed(1)} KB)`);
  }

  // 站点静态资源（logo、模板图等）
  await cp(path.join(root, "public", "sites"), path.join(OUT, "sites"), { recursive: true });

  console.log("[demo] 完成：dist/ 可直接作为静态站点发布");
}

main().catch((error) => {
  console.error("[demo] 失败：", error);
  process.exit(1);
});
