import type { Metadata } from "next";
import "./admin.css";

export const metadata: Metadata = {
  title: "运营管理后台",
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
