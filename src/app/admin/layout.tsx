"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { AdminAuthProvider } from "@/context/AdminAuthContext";
import { AdminGuestRoute, AdminRoute } from "@/components/RouteGuards";
import { AdminShell } from "@/components/admin/AdminShell";

function AdminLayoutGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/admin/login") {
    return <AdminGuestRoute>{children}</AdminGuestRoute>;
  }
  return (
    <AdminRoute>
      <AdminShell>{children}</AdminShell>
    </AdminRoute>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AdminAuthProvider>
      <AdminLayoutGate>{children}</AdminLayoutGate>
    </AdminAuthProvider>
  );
}
