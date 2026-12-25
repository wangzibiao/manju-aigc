"use client";

import Link from "next/link";
import { assetUrl } from "@/lib/api";
import { useSite } from "./providers";

export function BrandLogo({
  tone = "dark",
  subtitle,
}: {
  tone?: "dark" | "light";
  subtitle?: string;
}) {
  const { config } = useSite();
  const logo = config.logo_url ? assetUrl(config.logo_url) : "/sites/manju/logo.png";
  const brand = config.brand_name || "屾哥漫剧带货";

  return (
    <Link href="/console" className="flex items-center gap-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={logo}
        alt={brand}
        className="h-10 w-10 rounded-full object-cover ring-1 ring-black/10"
      />
      <span className="flex flex-col leading-tight">
        <strong
          className={`whitespace-nowrap text-[17px] font-bold tracking-tight ${
            tone === "dark" ? "text-white" : "text-ink-strong"
          }`}
        >
          {brand}
        </strong>
        {subtitle ? (
          <span
            className={`hidden text-[11px] sm:block ${
              tone === "dark" ? "text-[#b9b0cf]" : "text-ink-muted"
            }`}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
