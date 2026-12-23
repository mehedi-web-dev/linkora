import type { NotificationItem } from "./auth-types";

export function getNotificationHref(notification: NotificationItem): string {
  switch (notification.type) {
    case "friend_request":
    case "friend_request_accepted":
    case "friend_request_rejected":
      return "/friends";
    case "post_reaction":
    case "post_comment":
    case "comment_reply":
      return "/home";
    case "group_join_request":
    case "group_request_approved":
    case "group_request_rejected":
    case "group_role_changed":
    case "group_member_removed":
      return notification.entityId
        ? `/groups/${notification.entityId}`
        : "/groups";
    case "new_message":
      return notification.entityId
        ? `/messages?conversation=${encodeURIComponent(notification.entityId)}`
        : "/messages";
    default:
      return "/notifications";
  }
}

export function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
