import type {
  AdminAnalyticsResponse,
  AdminAuditLogsResponse,
  AdminAuthResponse,
  AdminCommentsResponse,
  AdminDashboardStatsResponse,
  AdminGroupDetailResponse,
  AdminGroupsResponse,
  AdminMeResponse,
  AdminPostDetailResponse,
  AdminPostsResponse,
  AdminReportItem,
  AdminReportsResponse,
  AdminUserResponse,
  AdminUsersResponse,
  AuthResponse,
  ChatMessage,
  CommentItem,
  CommentsListResponse,
  Conversation,
  CreateConversationPayload,
  CreateGroupPayload,
  CreatePostPayload,
  CreateStoryPayload,
  FeedResponse,
  FriendRequestItem,
  FriendsOverviewResponse,
  FriendSuggestionsResponse,
  Group,
  GroupJoinRequest,
  GroupMember,
  GroupRole,
  LoginPayload,
  MeResponse,
  MessagesPageResponse,
  NotificationItem,
  NotificationsListResponse,
  PlatformSettingsPatch,
  PlatformSettingsResponse,
  Post,
  ProfileUpdatePayload,
  ReactionSummary,
  ReactionType,
  RefreshResponse,
  RegisterPayload,
  Story,
  StoryViewer,
  UpdateGroupPayload,
  UpdatePostPayload,
  UploadSignatureRequest,
  UploadSignatureResponse,
  UserSearchResult,
} from "./auth-types";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function setOnUnauthorized(callback: (() => void) | null): void {
  onUnauthorizedCallback = callback;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Silently refreshes the in-memory access token using the HttpOnly refreshToken cookie.
 * Concurrent calls share the same in-flight request to avoid race conditions.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch("/api/auth/refresh", {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        setAccessToken(null);
        return null;
      }

      const data = (await res.json()) as RefreshResponse;
      setAccessToken(data.accessToken);
      return data.accessToken;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  skipRefresh?: boolean;
}

/**
 * Fetch wrapper that attaches the in-memory Bearer token, sends HttpOnly cookies,
 * and transparently retries once after refreshing on 401 responses.
 */
export async function apiFetch<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { skipAuth = false, skipRefresh = false, headers, ...rest } = options;

  const buildHeaders = (token: string | null): Headers => {
    const merged = new Headers(headers);
    if (!merged.has("Content-Type") && rest.body !== undefined) {
      merged.set("Content-Type", "application/json");
    }
    if (!skipAuth && token) {
      merged.set("Authorization", `Bearer ${token}`);
    }
    return merged;
  };

  let res = await fetch(path, {
    ...rest,
    credentials: "include",
    headers: buildHeaders(inMemoryAccessToken),
  });

  if (res.status === 401 && !skipAuth && !skipRefresh) {
    const nextToken = await refreshAccessToken();
    if (nextToken) {
      res = await fetch(path, {
        ...rest,
        credentials: "include",
        headers: buildHeaders(nextToken),
      });
    } else if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  const data = await parseJsonSafe(res);

  if (!res.ok) {
    const message =
      (data && typeof data.error === "string" && data.error) ||
      `Request failed with status ${res.status}`;
    throw new ApiError(message, res.status);
  }

  return data as T;
}

export const authApi = {
  register(payload: RegisterPayload) {
    return apiFetch<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  login(payload: LoginPayload) {
    return apiFetch<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });
  },

  logout() {
    return apiFetch<{ message: string }>("/api/auth/logout", {
      method: "POST",
      skipAuth: true,
      skipRefresh: true,
    });
  },

  me() {
    return apiFetch<MeResponse>("/api/auth/me", {
      method: "GET",
    });
  },
};

export const profileApi = {
  getMe() {
    return apiFetch<MeResponse>("/api/profile/me", {
      method: "GET",
    });
  },

  getById(id: string) {
    return apiFetch<MeResponse>(`/api/profile/${encodeURIComponent(id)}`, {
      method: "GET",
    });
  },

  updateById(id: string, payload: ProfileUpdatePayload) {
    return apiFetch<MeResponse>(`/api/profile/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
};

export const friendsApi = {
  getOverview() {
    return apiFetch<FriendsOverviewResponse>("/api/friends", {
      method: "GET",
    });
  },

  searchUsers(query: string) {
    return apiFetch<{ users: UserSearchResult[] }>(
      `/api/friends/search?q=${encodeURIComponent(query)}`,
      { method: "GET" }
    );
  },

  getSuggestions(page = 1, limit = 10) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch<FriendSuggestionsResponse>(
      `/api/friends/suggestions?${params.toString()}`,
      { method: "GET" }
    );
  },

  sendRequest(recipientId: string) {
    return apiFetch<{ request: FriendRequestItem }>("/api/friends/requests", {
      method: "POST",
      body: JSON.stringify({ recipientId }),
    });
  },

  acceptRequest(requestId: string) {
    return apiFetch<{ message: string }>(
      `/api/friends/requests/${encodeURIComponent(requestId)}/accept`,
      { method: "POST" }
    );
  },

  rejectRequest(requestId: string) {
    return apiFetch<{ message: string }>(
      `/api/friends/requests/${encodeURIComponent(requestId)}/reject`,
      { method: "POST" }
    );
  },

  cancelRequest(requestId: string) {
    return apiFetch<{ message: string }>(
      `/api/friends/requests/${encodeURIComponent(requestId)}`,
      { method: "DELETE" }
    );
  },

  unfriend(friendUserId: string) {
    return apiFetch<{ message: string }>(
      `/api/friends/${encodeURIComponent(friendUserId)}`,
      { method: "DELETE" }
    );
  },
};

export const postsApi = {
  getFeed(page = 1, limit = 10, authorId?: string) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    if (authorId) {
      params.set("authorId", authorId);
    }
    return apiFetch<FeedResponse>(`/api/posts/feed?${params.toString()}`, {
      method: "GET",
    });
  },

  create(payload: CreatePostPayload) {
    return apiFetch<{ post: Post }>("/api/posts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  update(postId: string, payload: UpdatePostPayload) {
    return apiFetch<{ post: Post }>(
      `/api/posts/${encodeURIComponent(postId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    );
  },

  remove(postId: string) {
    return apiFetch<{ message: string }>(
      `/api/posts/${encodeURIComponent(postId)}`,
      { method: "DELETE" }
    );
  },
};

export const reactionsApi = {
  get(postId: string) {
    return apiFetch<ReactionSummary>(
      `/api/posts/${encodeURIComponent(postId)}/reactions`,
      { method: "GET" }
    );
  },

  set(postId: string, type: ReactionType) {
    return apiFetch<ReactionSummary>(
      `/api/posts/${encodeURIComponent(postId)}/reactions`,
      {
        method: "PUT",
        body: JSON.stringify({ type }),
      }
    );
  },

  remove(postId: string) {
    return apiFetch<ReactionSummary>(
      `/api/posts/${encodeURIComponent(postId)}/reactions`,
      { method: "DELETE" }
    );
  },
};

export const commentsApi = {
  list(postId: string) {
    return apiFetch<CommentsListResponse>(
      `/api/posts/${encodeURIComponent(postId)}/comments`,
      { method: "GET" }
    );
  },

  create(postId: string, content: string, parentId?: string | null) {
    return apiFetch<{ comment: CommentItem }>(
      `/api/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: "POST",
        body: JSON.stringify({
          content,
          ...(parentId ? { parentId } : {}),
        }),
      }
    );
  },

  update(postId: string, commentId: string, content: string) {
    return apiFetch<{ comment: CommentItem }>(
      `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(
        commentId
      )}`,
      {
        method: "PATCH",
        body: JSON.stringify({ content }),
      }
    );
  },

  remove(postId: string, commentId: string) {
    return apiFetch<{ message: string; deletedCount: number }>(
      `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(
        commentId
      )}`,
      { method: "DELETE" }
    );
  },
};

export const storiesApi = {
  getFeed() {
    return apiFetch<{ stories: Story[] }>("/api/stories/feed", {
      method: "GET",
    });
  },

  create(payload: CreateStoryPayload) {
    return apiFetch<{ story: Story }>("/api/stories", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  markViewed(storyId: string) {
    return apiFetch<{ story: Story }>(
      `/api/stories/${encodeURIComponent(storyId)}/view`,
      { method: "POST" }
    );
  },

  getViewers(storyId: string) {
    return apiFetch<{ viewerCount: number; viewers: StoryViewer[] }>(
      `/api/stories/${encodeURIComponent(storyId)}/viewers`,
      { method: "GET" }
    );
  },

  remove(storyId: string) {
    return apiFetch<{ message: string }>(
      `/api/stories/${encodeURIComponent(storyId)}`,
      { method: "DELETE" }
    );
  },
};

export const groupsApi = {
  getMyGroups() {
    return apiFetch<{ groups: Group[] }>("/api/groups/me", {
      method: "GET",
    });
  },

  search(query = "") {
    const params = new URLSearchParams();
    if (query.trim()) {
      params.set("q", query.trim());
    }
    const qs = params.toString();
    return apiFetch<{ groups: Group[] }>(
      `/api/groups/search${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  getById(id: string) {
    return apiFetch<{ group: Group }>(
      `/api/groups/${encodeURIComponent(id)}`,
      { method: "GET" }
    );
  },

  create(payload: CreateGroupPayload) {
    return apiFetch<{ group: Group }>("/api/groups", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  update(id: string, payload: UpdateGroupPayload) {
    return apiFetch<{ group: Group }>(
      `/api/groups/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    );
  },

  remove(id: string) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },

  join(id: string) {
    return apiFetch<{
      message: string;
      membership: {
        groupId: string;
        userId: string;
        role: GroupRole;
        status: "accepted" | "pending";
      };
    }>(`/api/groups/${encodeURIComponent(id)}/join`, {
      method: "POST",
    });
  },

  leave(id: string) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(id)}/leave`,
      { method: "POST" }
    );
  },

  getMembers(id: string) {
    return apiFetch<{ members: GroupMember[] }>(
      `/api/groups/${encodeURIComponent(id)}/members`,
      { method: "GET" }
    );
  },

  getRequests(id: string) {
    return apiFetch<{ requests: GroupJoinRequest[] }>(
      `/api/groups/${encodeURIComponent(id)}/requests`,
      { method: "GET" }
    );
  },

  approveRequest(groupId: string, userId: string) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(
        groupId
      )}/requests/${encodeURIComponent(userId)}/approve`,
      { method: "POST" }
    );
  },

  rejectRequest(groupId: string, userId: string) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(
        groupId
      )}/requests/${encodeURIComponent(userId)}/reject`,
      { method: "POST" }
    );
  },

  updateMemberRole(
    groupId: string,
    userId: string,
    role: Exclude<GroupRole, "owner">
  ) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(
        groupId
      )}/members/${encodeURIComponent(userId)}/role`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }
    );
  },

  removeMember(groupId: string, userId: string) {
    return apiFetch<{ message: string }>(
      `/api/groups/${encodeURIComponent(
        groupId
      )}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" }
    );
  },
};

export const notificationsApi = {
  list(page = 1, limit = 20) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });
    return apiFetch<NotificationsListResponse>(
      `/api/notifications?${params.toString()}`,
      { method: "GET" }
    );
  },

  getUnreadCount() {
    return apiFetch<{ unreadCount: number }>("/api/notifications/unread-count", {
      method: "GET",
    });
  },

  markRead(id: string) {
    return apiFetch<{ notification: NotificationItem }>(
      `/api/notifications/${encodeURIComponent(id)}/read`,
      { method: "PATCH" }
    );
  },

  markAllRead() {
    return apiFetch<{ message: string; modifiedCount: number }>(
      "/api/notifications/read-all",
      { method: "PATCH" }
    );
  },

  remove(id: string) {
    return apiFetch<{ message: string }>(
      `/api/notifications/${encodeURIComponent(id)}`,
      { method: "DELETE" }
    );
  },
};

export const conversationsApi = {
  list() {
    return apiFetch<{ conversations: Conversation[] }>("/api/conversations", {
      method: "GET",
    });
  },

  create(payload: CreateConversationPayload) {
    return apiFetch<{ conversation: Conversation; created: boolean }>(
      "/api/conversations",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },

  getById(id: string) {
    return apiFetch<{ conversation: Conversation }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      { method: "GET" }
    );
  },

  getMessages(
    conversationId: string,
    page = 1,
    limit = 30,
    order: "newest" | "oldest" = "newest"
  ) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
      order,
    });
    return apiFetch<MessagesPageResponse>(
      `/api/conversations/${encodeURIComponent(
        conversationId
      )}/messages?${params.toString()}`,
      { method: "GET" }
    );
  },

  sendMessage(
    conversationId: string,
    content: string,
    replyToId?: string | null
  ) {
    return apiFetch<{ message: ChatMessage }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: "POST",
        body: JSON.stringify({
          content,
          ...(replyToId ? { replyToId } : {}),
        }),
      }
    );
  },

  markRead(conversationId: string) {
    return apiFetch<{ message: string; modifiedCount: number }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/read`,
      { method: "PATCH" }
    );
  },
};

export const messagesApi = {
  update(messageId: string, content: string) {
    return apiFetch<{ message: ChatMessage }>(
      `/api/messages/${encodeURIComponent(messageId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ content }),
      }
    );
  },

  remove(messageId: string) {
    return apiFetch<{ message: string }>(
      `/api/messages/${encodeURIComponent(messageId)}`,
      { method: "DELETE" }
    );
  },
};

export const uploadsApi = {
  getSignature(payload: UploadSignatureRequest) {
    return apiFetch<UploadSignatureResponse>("/api/uploads/signature", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
};

export const usersApi = {
  deleteMe(payload: { password: string; confirmation: "DELETE" }) {
    return apiFetch<{ message: string }>("/api/users/me", {
      method: "DELETE",
      body: JSON.stringify(payload),
    });
  },
};

// ============================================================================
// Isolated Admin Authentication & API Layer
// ============================================================================

let inMemoryAdminAccessToken: string | null = null;
let adminRefreshPromise: Promise<string | null> | null = null;
let onAdminUnauthorizedCallback: (() => void) | null = null;

export function setAdminAccessToken(token: string | null): void {
  inMemoryAdminAccessToken = token;
}

export function setOnAdminUnauthorized(callback: (() => void) | null): void {
  onAdminUnauthorizedCallback = callback;
}

export async function refreshAdminAccessToken(): Promise<string | null> {
  if (adminRefreshPromise) {
    return adminRefreshPromise;
  }

  adminRefreshPromise = (async () => {
    try {
      const res = await fetch("/api/admin/auth/refresh", {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        setAdminAccessToken(null);
        return null;
      }

      const data = (await res.json()) as RefreshResponse;
      setAdminAccessToken(data.accessToken);
      return data.accessToken;
    } catch {
      setAdminAccessToken(null);
      return null;
    } finally {
      adminRefreshPromise = null;
    }
  })();

  return adminRefreshPromise;
}

export async function adminApiFetch<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { skipAuth = false, skipRefresh = false, headers, ...rest } = options;

  const buildHeaders = (token: string | null): Headers => {
    const merged = new Headers(headers);
    if (!merged.has("Content-Type") && rest.body !== undefined) {
      merged.set("Content-Type", "application/json");
    }
    if (!skipAuth && token) {
      merged.set("Authorization", `Bearer ${token}`);
    }
    return merged;
  };

  let res = await fetch(path, {
    ...rest,
    credentials: "include",
    headers: buildHeaders(inMemoryAdminAccessToken),
  });

  if (res.status === 401 && !skipAuth && !skipRefresh) {
    const nextToken = await refreshAdminAccessToken();
    if (nextToken) {
      res = await fetch(path, {
        ...rest,
        credentials: "include",
        headers: buildHeaders(nextToken),
      });
    } else if (onAdminUnauthorizedCallback) {
      onAdminUnauthorizedCallback();
    }
  }

  const data = await parseJsonSafe(res);

  if (!res.ok) {
    if (res.status === 401 && onAdminUnauthorizedCallback) {
      onAdminUnauthorizedCallback();
    }
    const message =
      (data && typeof data.error === "string" && data.error) ||
      `Request failed with status ${res.status}`;
    throw new ApiError(message, res.status);
  }

  return data as T;
}

export const adminAuthApi = {
  async login(payload: LoginPayload): Promise<AdminAuthResponse> {
    const res = await adminApiFetch<AdminAuthResponse>("/api/admin/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuth: true,
      skipRefresh: true,
    });
    setAdminAccessToken(res.accessToken);
    return res;
  },

  refresh() {
    return refreshAdminAccessToken();
  },

  async logout(): Promise<{ message: string }> {
    try {
      return await adminApiFetch<{ message: string }>("/api/admin/auth/logout", {
        method: "POST",
        skipAuth: true,
        skipRefresh: true,
      });
    } finally {
      setAdminAccessToken(null);
    }
  },

  me() {
    return adminApiFetch<AdminMeResponse>("/api/admin/auth/me", {
      method: "GET",
    });
  },
};

export const adminApi = {
  getDashboardStats() {
    return adminApiFetch<AdminDashboardStatsResponse>("/api/admin/dashboard/stats", {
      method: "GET",
    });
  },

  getUsers(params?: {
    page?: number;
    limit?: number;
    search?: string;
    role?: string;
    status?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.search) sp.set("search", params.search);
    if (params?.role) sp.set("role", params.role);
    if (params?.status) sp.set("status", params.status);
    const qs = sp.toString();
    return adminApiFetch<AdminUsersResponse>(`/api/admin/users${qs ? `?${qs}` : ""}`, {
      method: "GET",
    });
  },

  getUserById(userId: string) {
    return adminApiFetch<AdminUserResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}`,
      { method: "GET" }
    );
  },

  suspendUser(userId: string, reason?: string) {
    return adminApiFetch<AdminUserResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/suspend`,
      {
        method: "PATCH",
        body: JSON.stringify(reason ? { reason } : {}),
      }
    );
  },

  reactivateUser(userId: string) {
    return adminApiFetch<AdminUserResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/reactivate`,
      { method: "PATCH" }
    );
  },

  updateUserRole(userId: string, role: "user" | "admin") {
    return adminApiFetch<AdminUserResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/role`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }
    );
  },

  deleteUser(userId: string) {
    return adminApiFetch<{ message: string; summary?: Record<string, unknown> }>(
      `/api/admin/users/${encodeURIComponent(userId)}`,
      { method: "DELETE" }
    );
  },

  getAuditLogs(params?: {
    page?: number;
    limit?: number;
    action?: string;
    adminId?: string;
    targetId?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.action) sp.set("action", params.action);
    if (params?.adminId) sp.set("adminId", params.adminId);
    if (params?.targetId) sp.set("targetId", params.targetId);
    const qs = sp.toString();
    return adminApiFetch<AdminAuditLogsResponse>(
      `/api/admin/audit-logs${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  getPosts(params?: {
    page?: number;
    limit?: number;
    search?: string;
    authorId?: string;
    visibility?: string;
    sort?: "newest" | "oldest";
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.search) sp.set("search", params.search);
    if (params?.authorId) sp.set("authorId", params.authorId);
    if (params?.visibility) sp.set("visibility", params.visibility);
    if (params?.sort) sp.set("sort", params.sort);
    const qs = sp.toString();
    return adminApiFetch<AdminPostsResponse>(
      `/api/admin/posts${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  getPostById(postId: string) {
    return adminApiFetch<AdminPostDetailResponse>(
      `/api/admin/posts/${encodeURIComponent(postId)}`,
      { method: "GET" }
    );
  },

  deletePost(postId: string) {
    return adminApiFetch<{ message: string }>(
      `/api/admin/posts/${encodeURIComponent(postId)}`,
      { method: "DELETE" }
    );
  },

  getComments(params?: {
    page?: number;
    limit?: number;
    search?: string;
    postId?: string;
    authorId?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.search) sp.set("search", params.search);
    if (params?.postId) sp.set("postId", params.postId);
    if (params?.authorId) sp.set("authorId", params.authorId);
    const qs = sp.toString();
    return adminApiFetch<AdminCommentsResponse>(
      `/api/admin/comments${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  deleteComment(commentId: string) {
    return adminApiFetch<{ message: string; deletedCount: number }>(
      `/api/admin/comments/${encodeURIComponent(commentId)}`,
      { method: "DELETE" }
    );
  },

  getGroups(params?: {
    page?: number;
    limit?: number;
    search?: string;
    privacy?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.search) sp.set("search", params.search);
    if (params?.privacy) sp.set("privacy", params.privacy);
    const qs = sp.toString();
    return adminApiFetch<AdminGroupsResponse>(
      `/api/admin/groups${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  getGroupById(groupId: string) {
    return adminApiFetch<AdminGroupDetailResponse>(
      `/api/admin/groups/${encodeURIComponent(groupId)}`,
      { method: "GET" }
    );
  },

  getReports(params?: {
    page?: number;
    limit?: number;
    status?: string;
    targetType?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.page) sp.set("page", String(params.page));
    if (params?.limit) sp.set("limit", String(params.limit));
    if (params?.status) sp.set("status", params.status);
    if (params?.targetType) sp.set("targetType", params.targetType);
    const qs = sp.toString();
    return adminApiFetch<AdminReportsResponse>(
      `/api/admin/reports${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  resolveReport(reportId: string, resolutionNote?: string) {
    return adminApiFetch<{ report: AdminReportItem }>(
      `/api/admin/reports/${encodeURIComponent(reportId)}/resolve`,
      {
        method: "PATCH",
        body: JSON.stringify(
          resolutionNote ? { resolutionNote } : {}
        ),
      }
    );
  },

  dismissReport(reportId: string, resolutionNote?: string) {
    return adminApiFetch<{ report: AdminReportItem }>(
      `/api/admin/reports/${encodeURIComponent(reportId)}/dismiss`,
      {
        method: "PATCH",
        body: JSON.stringify(
          resolutionNote ? { resolutionNote } : {}
        ),
      }
    );
  },

  getAnalytics(params?: {
    period?: "7d" | "30d" | "90d" | "12m";
    startDate?: string;
    endDate?: string;
  }) {
    const sp = new URLSearchParams();
    if (params?.startDate && params?.endDate) {
      sp.set("startDate", params.startDate);
      sp.set("endDate", params.endDate);
    } else if (params?.period) {
      sp.set("period", params.period);
    }
    const qs = sp.toString();
    return adminApiFetch<AdminAnalyticsResponse>(
      `/api/admin/analytics${qs ? `?${qs}` : ""}`,
      { method: "GET" }
    );
  },

  getSettings() {
    return adminApiFetch<PlatformSettingsResponse>("/api/admin/settings", {
      method: "GET",
    });
  },

  updateSettings(payload: PlatformSettingsPatch) {
    return adminApiFetch<PlatformSettingsResponse>("/api/admin/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
};
