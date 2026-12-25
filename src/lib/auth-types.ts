export type UserRole = "user" | "admin" | "super_admin";
export type UserStatus = "active" | "suspended";

export interface User {
  id: string;
  name: string;
  email: string;
  role?: UserRole;
  status?: UserStatus;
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

export interface FriendSuggestionsResponse {
  suggestions: FriendSuggestion[];
  pagination?: PostPagination;
}

export type PostVisibility = "public" | "friends" | "private";
export type PostMediaType = "image" | "video";

export interface PostMedia {
  type: PostMediaType;
  url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface Post {
  id: string;
  authorId: string;
  author: User | null;
  content: string;
  media: PostMedia | null;
  visibility: PostVisibility;
  reactionCount?: number;
  reactionCounts?: ReactionCounts;
  userReaction?: ReactionType | null;
  commentCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PostPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface FeedResponse {
  posts: Post[];
  pagination: PostPagination;
}

export interface CreatePostPayload {
  content?: string;
  visibility?: PostVisibility;
  media?: PostMedia | null;
}

export interface UpdatePostPayload {
  content?: string;
  visibility?: PostVisibility;
  media?: PostMedia | null;
}

export type ReactionType = "like" | "love" | "haha" | "wow" | "sad" | "angry";

export type ReactionCounts = Record<ReactionType, number>;

export interface ReactionSummary {
  reactionCount: number;
  reactionCounts: ReactionCounts;
  userReaction: ReactionType | null;
}

export interface CommentItem {
  id: string;
  postId: string;
  authorId: string;
  author: User | null;
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
  replies: CommentItem[];
}

export interface CommentsListResponse {
  comments: CommentItem[];
  commentCount: number;
}

export type StoryVisibility = "friends" | "public" | "private";

export interface StoryViewer {
  userId: string;
  user: User | null;
  viewedAt: string;
}

export interface Story {
  id: string;
  authorId: string;
  author: User | null;
  mediaType: PostMediaType;
  mediaUrl: string;
  caption: string;
  visibility: StoryVisibility;
  viewerCount: number;
  viewedByMe: boolean;
  createdAt: string;
  expiresAt: string;
  viewers?: StoryViewer[];
}

export interface CreateStoryPayload {
  mediaType: PostMediaType;
  mediaUrl: string;
  caption?: string;
  visibility?: StoryVisibility;
}

export type GroupPrivacy = "public" | "private";
export type GroupRole = "owner" | "admin" | "moderator" | "member";
export type GroupMembershipStatus = "none" | "pending" | "accepted";

export interface Group {
  id: string;
  name: string;
  description: string;
  avatar: string;
  cover: string;
  privacy: GroupPrivacy;
  creatorId: string;
  creator: User | null;
  memberCount: number;
  myRole: GroupRole | null;
  membershipStatus: GroupMembershipStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateGroupPayload {
  name: string;
  description?: string;
  avatar?: string;
  cover?: string;
  privacy?: GroupPrivacy;
}

export type UpdateGroupPayload = Partial<CreateGroupPayload>;

export interface GroupMember {
  userId: string;
  user: User | null;
  role: GroupRole;
  joinedAt: string;
}

export interface GroupJoinRequest {
  requestId: string;
  userId: string;
  user: User | null;
  requestedAt: string;
}

export type NotificationType =
  | "friend_request"
  | "friend_request_accepted"
  | "friend_request_rejected"
  | "post_reaction"
  | "post_comment"
  | "comment_reply"
  | "group_join_request"
  | "group_request_approved"
  | "group_request_rejected"
  | "group_role_changed"
  | "group_member_removed"
  | "new_message";

export interface NotificationItem {
  id: string;
  recipientId: string;
  actorId: string;
  actor: User | null;
  type: NotificationType;
  entityId: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationsListResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  pagination: PostPagination;
}

export type ConversationType = "direct" | "group";
export type MessageStatus = "sent" | "delivered" | "read";

export interface LastMessageSummary {
  messageId: string;
  senderId: string;
  content: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  type: ConversationType;
  name: string;
  participantIds: string[];
  participants: User[];
  createdBy: string;
  lastMessage: LastMessageSummary | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MessageReplyRef {
  id: string;
  senderId: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  sender: User | null;
  content: string;
  replyToId: string | null;
  replyTo: MessageReplyRef | null;
  status: MessageStatus;
  deliveredTo: string[];
  readBy: string[];
  isEdited: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessagesPageResponse {
  messages: ChatMessage[];
  pagination: PostPagination;
}

export interface CreateConversationPayload {
  type?: ConversationType;
  participantId?: string;
  name?: string;
  participantIds?: string[];
}

export type UploadPurpose = "avatar" | "cover" | "post" | "story";

export interface UploadSignatureRequest {
  purpose: UploadPurpose;
  resourceType?: PostMediaType;
  format?: string;
}

export interface UploadSignatureResponse {
  uploadId: string;
  cloudName: string;
  apiKey: string;
  signature: string;
  timestamp: number;
  folder: string;
  publicId: string;
  fullPublicId: string;
  resourceType: PostMediaType;
  purpose: UploadPurpose;
  allowedFormats: string[];
  uploadUrl: string;
}

export interface UploadedMediaResult {
  url: string;
  publicId: string;
  resourceType: PostMediaType;
  format: string;
  width?: number;
  height?: number;
  bytes?: number;
  purpose: UploadPurpose;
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

export type AdminRole = "admin" | "super_admin";

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  status: UserStatus;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminAuthResponse {
  admin: AdminAccount;
  accessToken: string;
}

export interface AdminMeResponse {
  admin: AdminAccount;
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

export interface AdminDailyRegistrationPoint {
  date: string;
  count: number;
}

export interface AdminDashboardStatsResponse {
  stats: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    totalPosts: number;
    totalComments: number;
    totalGroups: number;
    totalMessages: number;
  };
  growth: {
    newUsersLast7Days: number;
    newUsersLast30Days: number;
    newPostsLast7Days: number;
    dailyRegistrations: AdminDailyRegistrationPoint[];
  };
  recentRegistrations: User[];
}

export interface AdminUsersResponse {
  users: User[];
  pagination: PostPagination;
}

export interface AdminUserResponse {
  user: User;
}

export interface AdminAuditLogItem {
  id: string;
  adminId: string;
  action: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminAuditLogsResponse {
  logs: AdminAuditLogItem[];
  pagination: PostPagination;
}

export interface AdminPostItem {
  id: string;
  authorId: string;
  author: User | null;
  content: string;
  media: PostMedia | null;
  visibility: PostVisibility;
  postType?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPostsResponse {
  posts: AdminPostItem[];
  pagination: PostPagination;
}

export interface AdminPostDetail extends AdminPostItem {
  reactionCount: number;
  commentCount: number;
}

export interface AdminPostDetailResponse {
  post: AdminPostDetail;
}

export interface AdminCommentPostContext {
  id: string;
  authorId: string;
  content: string;
  visibility: PostVisibility;
}

export interface AdminCommentItem {
  id: string;
  postId: string;
  authorId: string;
  author: User | null;
  post: AdminCommentPostContext | null;
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCommentsResponse {
  comments: AdminCommentItem[];
  pagination: PostPagination;
}

export interface AdminGroupItem {
  id: string;
  name: string;
  description: string;
  privacy: GroupPrivacy;
  status: string;
  creatorId: string;
  creator: User | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminGroupsResponse {
  groups: AdminGroupItem[];
  pagination: PostPagination;
}

export interface AdminGroupDetail extends AdminGroupItem {
  avatarUrl: string;
  coverUrl: string;
  pendingRequestCount: number;
}

export interface AdminGroupDetailResponse {
  group: AdminGroupDetail;
}

export type ReportTargetType = "post" | "user";
export type ReportStatus = "pending" | "resolved" | "dismissed";
export type ReportReason =
  | "spam"
  | "harassment"
  | "hate_speech"
  | "misinformation"
  | "inappropriate"
  | "other";

export interface AdminReportPostTarget {
  id: string;
  authorId: string;
  content: string;
}

export interface AdminReportItem {
  id: string;
  reporterId: string;
  reporter: User | null;
  targetType: ReportTargetType;
  targetId: string;
  target: User | AdminReportPostTarget | null;
  reason: ReportReason | string;
  details: string;
  status: ReportStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  resolutionNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminReportsResponse {
  reports: AdminReportItem[];
  pagination: PostPagination;
}

export type AnalyticsPeriodPreset = "7d" | "30d" | "90d" | "12m";

export interface AnalyticsDatePoint {
  date: string;
  count: number;
}

export interface AnalyticsActiveUser {
  id: string;
  name: string;
  avatarUrl: string;
  postsCount: number;
  commentsCount: number;
  totalActivity: number;
}

export interface AnalyticsActiveGroup {
  id: string;
  name: string;
  privacy: GroupPrivacy | string;
  memberCount: number;
}

export interface AnalyticsTimeSeriesPoint {
  date: string;
  users: number;
  posts: number;
  comments: number;
  reactions: number;
  groups: number;
  messages: number;
}

export interface AdminAnalyticsResponse {
  period: {
    key: AnalyticsPeriodPreset | "custom";
    startDate: string;
    endDate: string;
    days: number;
    isCustom: boolean;
  };
  overview: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    totalPosts: number;
    totalComments: number;
    totalReactions: number;
    totalGroups: number;
    totalMessages: number;
    totalConversations: number;
  };
  users: {
    total: number;
    active: number;
    suspended: number;
    newInPeriod: number;
    previousPeriodNew: number;
    growthPercent: number;
    dailyTrend: AnalyticsDatePoint[];
    weeklyTrend: Array<{ week: string; count: number }>;
    monthlyTrend: Array<{ month: string; count: number }>;
  };
  content: {
    totalPosts: number;
    totalComments: number;
    totalReactions: number;
    postsInPeriod: number;
    commentsInPeriod: number;
    reactionsInPeriod: number;
    dailyPostsTrend: AnalyticsDatePoint[];
    dailyCommentsTrend: AnalyticsDatePoint[];
    dailyReactionsTrend: AnalyticsDatePoint[];
  };
  engagement: {
    totalMessages: number;
    messagesInPeriod: number;
    totalConversations: number;
    activeConversationsInPeriod: number;
    averageReactionsPerPost: number;
    averageCommentsPerPost: number;
    mostActiveUsers: AnalyticsActiveUser[];
    mostActiveGroups: AnalyticsActiveGroup[];
  };
  groups: {
    total: number;
    publicCount: number;
    privateCount: number;
    newInPeriod: number;
    newMembershipsInPeriod: number;
    creationTrend: AnalyticsDatePoint[];
    membershipGrowthTrend: AnalyticsDatePoint[];
  };
  timeSeries: AnalyticsTimeSeriesPoint[];
}

export interface PlatformSettings {
  platformName: string;
  brandingTagline: string;
  registrationEnabled: boolean;
  maintenanceMode: boolean;
  announcement: {
    enabled: boolean;
    title: string;
    message: string;
  };
  defaultPostVisibility: PostVisibility;
  limits: {
    maxPostLength: number;
    maxUploadSizeMb: number;
  };
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface PlatformSettingsResponse {
  settings: PlatformSettings;
}

export interface PlatformSettingsPatch {
  platformName?: string;
  brandingTagline?: string;
  registrationEnabled?: boolean;
  maintenanceMode?: boolean;
  announcement?: {
    enabled?: boolean;
    title?: string;
    message?: string;
  };
  defaultPostVisibility?: PostVisibility;
  limits?: {
    maxPostLength?: number;
    maxUploadSizeMb?: number;
  };
}
