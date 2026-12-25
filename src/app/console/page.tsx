import { redirect } from "next/navigation";

import { ConsoleApp } from "@/components/sites/manju/ConsoleApp";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tool?: string; mode?: string; type?: string; category?: string; tab?: string }>;
}) {
  const params = await searchParams;

  if (params.mode === "comic") {
    const query = params.category ? `?category=${encodeURIComponent(params.category)}` : "";
    redirect(`/console/comic${query}`);
  }

  if (params.tool) {
    if (params.tool === "records") {
      redirect(params.tab ? `/console/records?type=${encodeURIComponent(params.tab)}` : "/console/records");
    }
    redirect(`/console/tools/${encodeURIComponent(params.tool)}`);
  }

  return <ConsoleApp tab={params.tab} />;
}
