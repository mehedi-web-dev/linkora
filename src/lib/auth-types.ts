export interface User {
  id: string;
  name: string;
  email: string;
  bio: string;
  headline: string;
  location: string;
  website: string;
  avatarUrl: string;
  coverUrl: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ProfileUpdatePayload {
  name?: string;
  headline?: string;
  bio?: string;
  location?: string;
  website?: string;
  avatarUrl?: string;
  coverUrl?: string;
}

export type RelationshipStatus =
  | "none"
  | "friends"
  | "outgoing_pending"
  | "incoming_pending";

export interface FriendConnection {
  friendshipId: string;
  user: User;
  connectedAt: string;
}

export interface FriendRequestItem {
  requestId: string;
  user: User;
  createdAt: string;
}

export interface FriendsOverviewResponse {
  friends: FriendConnection[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
}

export interface UserSearchResult {
  user: User;
  relationshipStatus: RelationshipStatus;
  requestId: string | null;
}

export interface FriendSuggestion {
  user: User;
  mutualFriendsCount: number;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export interface RefreshResponse {
  accessToken: string;
}

export interface MeResponse {
  user: User;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  name?: string;
  email: string;
  password: string;
}
