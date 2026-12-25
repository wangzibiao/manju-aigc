"use client";

import { useParams } from "next/navigation";

import { WorkflowCanvas } from "@/components/sites/projects/workflow-canvas";

export default function Page() {
  const params = useParams<{ id: string }>();
  return <WorkflowCanvas projectId={Number(params.id)} />;
}
