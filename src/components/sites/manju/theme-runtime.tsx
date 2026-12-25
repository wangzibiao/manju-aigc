"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const VISITOR_KEY = "mj_visitor_id";

type ThemePayload = {
  theme: {
    id: number;
    name: string;
    version: number;
    tokens: {
      primaryColor: string;
      secondaryColor: string;
      gradientStart: string;
      gradientEnd: string;
      pageBg: string;
      radius: string;
    };
  } | null;
};

type TenantPayload = {
  tenant: {
    host: string;
    agentId: string;
    brandName: string;
    browserTitle: string;
  } | null;
};

function visitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const value =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(VISITOR_KEY, value);
    return value;
  } catch {
    return "";
  }
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** amount > 0 向白色混合，amount < 0 向黑色混合 */
function mixShade(hex: string, amount: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const target = amount >= 0 ? 255 : 0;
  const ratio = Math.min(1, Math.abs(amount));
  const channels = rgb.map((channel) => Math.round(channel + (target - channel) * ratio));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

const THEME_VARIABLES = [
  "--site-primary",
  "--site-primary-strong",
  "--site-primary-soft",
  "--site-secondary",
  "--site-secondary-soft",
  "--site-gradient-start",
  "--site-gradient-end",
  "--site-page-bg",
  "--site-radius",
  "--brand",
  "--brand-strong",
  "--brand-soft",
  "--info",
  "--info-soft",
  "--ai",
  "--ai-soft",
  "--tool-bg",
  "--radius",
  "--primary",
  "--secondary",
] as const;

function clearTheme(root: HTMLElement) {
  for (const name of THEME_VARIABLES) root.style.removeProperty(name);
  delete root.dataset.siteTheme;
}

function applyTheme(root: HTMLElement, tokens: NonNullable<ThemePayload["theme"]>["tokens"], version: number) {
  const primary = tokens.primaryColor || "#ff6a00";
  const secondary = tokens.secondaryColor || "#7c3aed";
  const primaryStrong = mixShade(primary, -0.14);
  const primarySoft = mixShade(primary, 0.9);
  const secondarySoft = mixShade(secondary, 0.88);

  const values: Record<(typeof THEME_VARIABLES)[number], string> = {
    "--site-primary": primary,
    "--site-primary-strong": primaryStrong,
    "--site-primary-soft": primarySoft,
    "--site-secondary": secondary,
    "--site-secondary-soft": secondarySoft,
    "--site-gradient-start": tokens.gradientStart,
    "--site-gradient-end": tokens.gradientEnd,
    "--site-page-bg": tokens.pageBg,
    "--site-radius": tokens.radius,
    "--brand": primary,
    "--brand-strong": primaryStrong,
    "--brand-soft": primarySoft,
    "--info": secondary,
    "--info-soft": secondarySoft,
    "--ai": secondary,
    "--ai-soft": secondarySoft,
    "--tool-bg": tokens.pageBg,
    "--radius": tokens.radius,
    "--primary": primary,
    "--secondary": secondary,
  };
  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
  root.dataset.siteTheme = `v${version}`;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", primary);
}

/**
 * 前台主题/租户运行时：
 * - 按 Host 解析品牌，覆盖浏览器标题；
 * - 读取灰度命中的主题令牌，写入站点设计令牌与 CSS 变量；
 * 未命中任何版本时恢复默认视觉。
 */
export function ThemeRuntime() {
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      let agentId = "";
      try {
        const response = await fetch("/api/tenant/resolve", { cache: "no-store" });
        const payload = (await response.json()) as { data?: TenantPayload };
        const tenant = payload.data?.tenant ?? null;
        if (!cancelled && tenant) {
          agentId = tenant.agentId;
          document.documentElement.dataset.tenant = tenant.host;
          if (tenant.browserTitle || tenant.brandName) {
            document.title = tenant.browserTitle || tenant.brandName;
          }
        }
      } catch {
        // 租户解析失败时使用默认站点
      }

      try {
        const params = new URLSearchParams({ visitor: visitorId(), agent: agentId });
        const response = await fetch(`/api/theme?${params.toString()}`, { cache: "no-store" });
        const payload = (await response.json()) as { data?: ThemePayload };
        const theme = payload.data?.theme ?? null;
        if (cancelled) return;
        const root = document.documentElement;
        if (!theme) {
          clearTheme(root);
          return;
        }
        applyTheme(root, theme.tokens, theme.version);
      } catch {
        // 主题读取失败时保持默认视觉
      }
    };

    const onThemeUpdated = () => {
      void run();
    };

    void run();
    window.addEventListener("site-theme-updated", onThemeUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener("site-theme-updated", onThemeUpdated);
    };
  }, [pathname]);

  return null;
}
