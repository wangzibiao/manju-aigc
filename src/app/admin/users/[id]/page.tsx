import { AdminApp } from "@/components/sites/admin/AdminApp";

export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const userId = Number(id);

  return (
    <AdminApp
      initialTab="userDetail"
      initialUserId={Number.isInteger(userId) && userId > 0 ? userId : undefined}
    />
  );
}
