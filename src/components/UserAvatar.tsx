"use client";

import { useState } from "react";
import type { User } from "@/lib/auth-types";

function getInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  if (!source) return "L";
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function UserAvatar({
  user,
  size = "md",
}: {
  user: Pick<User, "name" | "email" | "avatarUrl">;
  size?: "sm" | "md";
}) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(user.avatarUrl) && !failed;
  const initials = getInitials(user.name, user.email);
  const dimensions = size === "sm" ? "h-10 w-10 text-xs" : "h-12 w-12 text-sm";

  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[.08] bg-zinc-900 font-semibold text-white dark:border-white/[.145] dark:bg-zinc-100 dark:text-zinc-950 ${dimensions}`}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={user.avatarUrl}
          alt={user.name || user.email}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}
