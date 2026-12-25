const { ObjectId } = require('mongodb');
const { getDb } = require('../db/mongo');

let emailIndexEnsured = false;
let friendshipIndexesEnsured = false;
const postIndexesEnsuredDbs = new WeakSet();
const reactionIndexesEnsuredDbs = new WeakSet();
const commentIndexesEnsuredDbs = new WeakSet();
const storyIndexesEnsuredDbs = new WeakSet();
const groupIndexesEnsuredDbs = new WeakSet();
const groupMemberIndexesEnsuredDbs = new WeakSet();
const notificationIndexesEnsuredDbs = new WeakSet();
const conversationIndexesEnsuredDbs = new WeakSet();
const messageIndexesEnsuredDbs = new WeakSet();
const uploadIndexesEnsuredDbs = new WeakSet();
const adminAuditLogIndexesEnsuredDbs = new WeakSet();
const reportIndexesEnsuredDbs = new WeakSet();
const adminAccountIndexesEnsuredDbs = new WeakSet();

async function getUsersCollection() {
  const db = getDb();
  const users = db.collection('users');
  if (!emailIndexEnsured && typeof users.createIndex === 'function') {
    await users.createIndex({ email: 1 }, { unique: true });
    emailIndexEnsured = true;
  }
  return users;
}

async function getFriendshipsCollection() {
  const db = getDb();
  const friendships = db.collection('friendships');
  if (
    !friendshipIndexesEnsured &&
    typeof friendships.createIndex === 'function'
  ) {
    await friendships.createIndex({ pairKey: 1 }, { unique: true });
    await friendships.createIndex({ requesterId: 1, status: 1 });
    await friendships.createIndex({ recipientId: 1, status: 1 });
    friendshipIndexesEnsured = true;
  }
  return friendships;
}

async function getPostsCollection() {
  const db = getDb();
  const posts = db.collection('posts');
  if (
    !postIndexesEnsuredDbs.has(db) &&
    typeof posts.createIndex === 'function'
  ) {
    await posts.createIndex({ createdAt: -1 });
    await posts.createIndex({ authorId: 1, createdAt: -1 });
    await posts.createIndex({ visibility: 1, createdAt: -1 });
    postIndexesEnsuredDbs.add(db);
  }
  return posts;
}

async function getReactionsCollection() {
  const db = getDb();
  const reactions = db.collection('reactions');
  if (
    !reactionIndexesEnsuredDbs.has(db) &&
    typeof reactions.createIndex === 'function'
  ) {
    await reactions.createIndex({ postId: 1, userId: 1 }, { unique: true });
    await reactions.createIndex({ postId: 1, type: 1 });
    reactionIndexesEnsuredDbs.add(db);
  }
  return reactions;
}

async function getCommentsCollection() {
  const db = getDb();
  const comments = db.collection('comments');
  if (
    !commentIndexesEnsuredDbs.has(db) &&
    typeof comments.createIndex === 'function'
  ) {
    await comments.createIndex({ postId: 1, createdAt: 1 });
    await comments.createIndex({ parentId: 1, createdAt: 1 });
    commentIndexesEnsuredDbs.add(db);
  }
  return comments;
}

async function getStoriesCollection() {
  const db = getDb();
  const stories = db.collection('stories');
  if (
    !storyIndexesEnsuredDbs.has(db) &&
    typeof stories.createIndex === 'function'
  ) {
    await stories.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await stories.createIndex({ authorId: 1, expiresAt: -1, createdAt: -1 });
    storyIndexesEnsuredDbs.add(db);
  }
  return stories;
}

async function getGroupsCollection() {
  const db = getDb();
  const groups = db.collection('groups');
  if (
    !groupIndexesEnsuredDbs.has(db) &&
    typeof groups.createIndex === 'function'
  ) {
    await groups.createIndex({ name: 1 });
    await groups.createIndex({ privacy: 1, createdAt: -1 });
    await groups.createIndex({ creatorId: 1 });
    groupIndexesEnsuredDbs.add(db);
  }
  return groups;
}

async function getGroupMembersCollection() {
  const db = getDb();
  const members = db.collection('groupMembers');
  if (
    !groupMemberIndexesEnsuredDbs.has(db) &&
    typeof members.createIndex === 'function'
  ) {
    await members.createIndex({ groupId: 1, userId: 1 }, { unique: true });
    await members.createIndex({ groupId: 1, status: 1, role: 1 });
    await members.createIndex({ userId: 1, status: 1 });
    groupMemberIndexesEnsuredDbs.add(db);
  }
  return members;
}

async function getNotificationsCollection() {
  const db = getDb();
  const notifications = db.collection('notifications');
  if (
    !notificationIndexesEnsuredDbs.has(db) &&
    typeof notifications.createIndex === 'function'
  ) {
    await notifications.createIndex({ recipientId: 1, createdAt: -1 });
    await notifications.createIndex({ recipientId: 1, isRead: 1, createdAt: -1 });
    notificationIndexesEnsuredDbs.add(db);
  }
  return notifications;
}

async function getConversationsCollection() {
  const db = getDb();
  const conversations = db.collection('conversations');
  if (
    !conversationIndexesEnsuredDbs.has(db) &&
    typeof conversations.createIndex === 'function'
  ) {
    await conversations.createIndex(
      { directKey: 1 },
      { unique: true, sparse: true }
    );
    await conversations.createIndex({ participants: 1, updatedAt: -1 });
    await conversations.createIndex({ type: 1, updatedAt: -1 });
    conversationIndexesEnsuredDbs.add(db);
  }
  return conversations;
}

async function getMessagesCollection() {
  const db = getDb();
  const messages = db.collection('messages');
  if (
    !messageIndexesEnsuredDbs.has(db) &&
    typeof messages.createIndex === 'function'
  ) {
    await messages.createIndex({ conversationId: 1, createdAt: -1 });
    await messages.createIndex({ senderId: 1, createdAt: -1 });
    messageIndexesEnsuredDbs.add(db);
  }
  return messages;
}

async function getUploadsCollection() {
  const db = getDb();
  const uploads = db.collection('uploads');
  if (
    !uploadIndexesEnsuredDbs.has(db) &&
    typeof uploads.createIndex === 'function'
  ) {
    await uploads.createIndex({ ownerId: 1, createdAt: -1 });
    await uploads.createIndex({ publicId: 1 }, { unique: true, sparse: true });
    await uploads.createIndex({ status: 1, purpose: 1, createdAt: 1 });
    uploadIndexesEnsuredDbs.add(db);
  }
  return uploads;
}

async function getAdminAuditLogsCollection() {
  const db = getDb();
  const logs = db.collection('adminAuditLogs');
  if (
    !adminAuditLogIndexesEnsuredDbs.has(db) &&
    typeof logs.createIndex === 'function'
  ) {
    await logs.createIndex({ createdAt: -1 });
    await logs.createIndex({ adminId: 1, createdAt: -1 });
    await logs.createIndex({ targetId: 1, createdAt: -1 });
    adminAuditLogIndexesEnsuredDbs.add(db);
  }
  return logs;
}

async function getReportsCollection() {
  const db = getDb();
  const reports = db.collection('reports');
  if (
    !reportIndexesEnsuredDbs.has(db) &&
    typeof reports.createIndex === 'function'
  ) {
    await reports.createIndex({ status: 1, createdAt: -1 });
    await reports.createIndex({ targetType: 1, targetId: 1 });
    await reports.createIndex({ reporterId: 1, targetType: 1, targetId: 1 });
    await reports.createIndex({ createdAt: -1 });
    reportIndexesEnsuredDbs.add(db);
  }
  return reports;
}

function getPlatformSettingsCollection() {
  const db = getDb();
  return db.collection('platformSettings');
}

async function getAdminAccountsCollection() {
  const db = getDb();
  const adminAccounts = db.collection('adminAccounts');
  if (
    !adminAccountIndexesEnsuredDbs.has(db) &&
    typeof adminAccounts.createIndex === 'function'
  ) {
    await adminAccounts.createIndex({ email: 1 }, { unique: true });
    adminAccountIndexesEnsuredDbs.add(db);
  }
  return adminAccounts;
}

function formatAdminAccount(admin) {
  return {
    id: String(admin._id),
    name: admin.name || '',
    email: admin.email,
    role: admin.role === 'super_admin' ? 'super_admin' : 'admin',
    status: admin.status === 'suspended' ? 'suspended' : 'active',
    createdAt: admin.createdAt,
    updatedAt: admin.updatedAt || admin.createdAt,
  };
}

function toUserObjectId(id) {
  return ObjectId.isValid(id) ? new ObjectId(id) : id;
}

function formatUser(user) {
  return {
    id: String(user._id),
    name: user.name || '',
    email: user.email,
    role: user.role || 'user',
    status: user.status || 'active',
    bio: user.bio || '',
    headline: user.headline || '',
    location: user.location || '',
    website: user.website || '',
    avatarUrl: user.avatarUrl || '',
    coverUrl: user.coverUrl || '',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt || user.createdAt,
  };
}

function handleRouteError(res, err) {
  if (err && err.code === 11000) {
    return res.status(409).json({ error: 'Email is already registered' });
  }
  if (err && err.message && err.message.startsWith('Database not connected')) {
    return res.status(503).json({ error: 'Database unavailable' });
  }
  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = {
  getUsersCollection,
  getFriendshipsCollection,
  getPostsCollection,
  getReactionsCollection,
  getCommentsCollection,
  getStoriesCollection,
  getGroupsCollection,
  getGroupMembersCollection,
  getNotificationsCollection,
  getConversationsCollection,
  getMessagesCollection,
  getUploadsCollection,
  getAdminAuditLogsCollection,
  getReportsCollection,
  getPlatformSettingsCollection,
  getAdminAccountsCollection,
  toUserObjectId,
  formatUser,
  formatAdminAccount,
  handleRouteError,
};
