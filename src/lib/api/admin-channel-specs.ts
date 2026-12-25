import type { ChannelSpec, ChannelSpecOverride } from "@/lib/channel-specs";

import { localAdminRequest } from "./admin";

export type ChannelSpecData = {
  items: ChannelSpec[];
};

export async function fetchChannelSpecs(): Promise<ChannelSpecData> {
  return localAdminRequest<ChannelSpecData>("/api/admin/channel-specs");
}

export async function updateChannelSpec(
  id: string,
  patch: ChannelSpecOverride,
): Promise<ChannelSpec> {
  return localAdminRequest<ChannelSpec>("/api/admin/channel-specs", {
    method: "PATCH",
    body: { id, patch },
  });
}
