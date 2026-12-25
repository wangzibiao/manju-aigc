import { redirect } from "next/navigation";

import { ConsoleShell } from "@/components/layout/console-shell";
import { EcomGalleryTool, ImageComposeTool } from "@/components/sites/manju/ImageTools";
import { ToolWorkbench } from "@/components/sites/manju/ToolWorkbench";
import { ViralVideoTool } from "@/components/sites/manju/ViralVideoTool";
import { findLegacyScenario, legacyRedirectEnabled } from "@/server/scenarios/legacy";

function ToolBody({ tool, prompt }: { tool: string; prompt: string }) {
  if (tool === "image_swap") return <ImageComposeTool mode="image_swap" />;
  if (tool === "item_replace") return <ImageComposeTool mode="item_replace" />;
  if (tool === "ecom_gallery") return <EcomGalleryTool />;
  if (tool === "viral_video") return <ViralVideoTool />;
  return <ToolWorkbench key={`${tool}-${prompt}`} tool={tool} initialPrompt={prompt} />;
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ tool: string }>;
  searchParams: Promise<{ prompt?: string | string[] }>;
}) {
  const { tool } = await params;
  const query = await searchParams;
  const prompt = typeof query.prompt === "string" ? query.prompt.slice(0, 2000) : "";

  if (legacyRedirectEnabled()) {
    const match = await findLegacyScenario(`/console/tools/${tool}`).catch(() => null);
    if (match) redirect(`/console/scenarios/${match.scenarioSlug}`);
  }

  return (
    <ConsoleShell tool={tool}>
      <ToolBody tool={tool} prompt={prompt} />
    </ConsoleShell>
  );
}
