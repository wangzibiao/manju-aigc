import type { CapabilityKind, CapabilityRegistryItem } from "@/lib/capability-manifest";

import { localAdminRequest } from "./admin";

export type CapabilityRegistryData = {
  items: CapabilityRegistryItem[];
};

export async function fetchCapabilityRegistry(): Promise<CapabilityRegistryData> {
  return localAdminRequest<CapabilityRegistryData>("/api/admin/capabilities");
}

export async function updateCapabilityRegistry(input: {
  kind: CapabilityKind;
  id: string;
  enabled?: boolean;
  points?: number;
}): Promise<CapabilityRegistryItem> {
  return localAdminRequest<CapabilityRegistryItem>("/api/admin/capabilities", {
    method: "PATCH",
    body: input,
  });
}
