import { AdminApp } from "@/components/sites/admin/AdminApp";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const params = await searchParams;
  return <AdminApp initialTab={params.tab} />;
}
