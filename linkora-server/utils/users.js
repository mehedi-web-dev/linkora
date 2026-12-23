const { ObjectId } = require('mongodb');
const { getDb } = require('../db/mongo');

let emailIndexEnsured = false;
let friendshipIndexesEnsured = false;
const postIndexesEnsuredDbs = new WeakSet();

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

function toUserObjectId(id) {
  return ObjectId.isValid(id) ? new ObjectId(id) : id;
}

function formatUser(user) {
  return {
    id: String(user._id),
    name: user.name || '',
    email: user.email,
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
  toUserObjectId,
  formatUser,
  handleRouteError,
};
