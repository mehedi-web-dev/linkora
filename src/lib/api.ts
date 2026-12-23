import type {
  AuthResponse,
  LoginPayload,
  MeResponse,
  ProfileUpdatePayload,
  RefreshResponse,
  RegisterPayload,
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
