import { describe, expect, it } from "vitest";

import {
  estimateWorkflowPoints,
  workflowNodePoints,
  WORKFLOW_BILLING_SCENES,
} from "@/server/workflow-billing";

const noMatrix = new Map<string, number>();

describe("workflowNodePoints", () => {
  it("uses billing_matrix values and falls back per scene", () => {
    expect(workflowNodePoints("image_generate", noMatrix)).toBe(
      WORKFLOW_BILLING_SCENES.image_generate.fallback,
    );
    const matrix = new Map([["image_generate", 12]]);
    expect(workflowNodePoints("image_generate", matrix)).toBe(12);
  });

  it("does not charge local-only nodes", () => {
    expect(workflowNodePoints("image_crop", noMatrix)).toBe(0);
    expect(workflowNodePoints("text_preview", noMatrix)).toBe(0);
  });

  it("skips video generation without a provider", () => {
    expect(workflowNodePoints("video_generate", noMatrix, {})).toBe(0);
    expect(workflowNodePoints("video_generate", noMatrix, { provider: "  " })).toBe(0);
    expect(workflowNodePoints("video_generate", noMatrix, { provider: "aliyun_pixverse" })).toBe(
      WORKFLOW_BILLING_SCENES.video_generate.fallback,
    );
  });
});

describe("estimateWorkflowPoints", () => {
  it("only counts the ancestor closure of the target", () => {
    const nodes = [
      { id: 1, type: "upload_image" },
      { id: 2, type: "image_understand" },
      { id: 3, type: "image_generate" },
    ];
    const edges = [
      { sourceNodeId: 1, targetNodeId: 2 },
      { sourceNodeId: 1, targetNodeId: 3 },
    ];
    expect(
      estimateWorkflowPoints(nodes, edges, noMatrix, [2]),
    ).toBe(WORKFLOW_BILLING_SCENES.image_understand.fallback);
    expect(estimateWorkflowPoints(nodes, edges, noMatrix)).toBe(
      WORKFLOW_BILLING_SCENES.image_understand.fallback +
        WORKFLOW_BILLING_SCENES.image_generate.fallback,
    );
  });

  it("multiplies loop downstream nodes by the loop count", () => {
    const nodes = [
      { id: 1, type: "prompt" },
      { id: 2, type: "loop", meta: { count: 3 } },
      { id: 3, type: "llm_text" },
    ];
    const edges = [
      { sourceNodeId: 1, targetNodeId: 2 },
      { sourceNodeId: 2, targetNodeId: 3 },
    ];
    expect(estimateWorkflowPoints(nodes, edges, noMatrix, [3])).toBe(
      WORKFLOW_BILLING_SCENES.llm_text.fallback * 3,
    );
  });

  it("does not charge video nodes that stay on the local placeholder", () => {
    const nodes = [
      { id: 1, type: "upload_image" },
      { id: 2, type: "video_generate", meta: {} },
    ];
    const edges = [{ sourceNodeId: 1, targetNodeId: 2 }];
    expect(estimateWorkflowPoints(nodes, edges, noMatrix, [2])).toBe(0);
    nodes[1] = { id: 2, type: "video_generate", meta: { provider: "duomi_jimeng" } };
    expect(estimateWorkflowPoints(nodes, edges, noMatrix, [2])).toBe(
      WORKFLOW_BILLING_SCENES.video_generate.fallback,
    );
  });
});
