const { ObjectId } = require('mongodb');
const {
  getFriendshipsCollection,
  getPostsCollection,
  getReactionsCollection,
  getCommentsCollection,
  toUserObjectId,
} = require('./users');

const REACTION_TYPES = ['like', 'love', 'haha', 'wow', 'sad', 'angry'];
const REACTION_TYPE_SET = new Set(REACTION_TYPES);

function buildPairKey(idA, idB) {
  return [String(idA), String(idB)].sort().join(':');
}

function emptyReactionCounts() {
  return {
    like: 0,
    love: 0,
    haha: 0,
    wow: 0,
    sad: 0,
    angry: 0,
  };
}

function emptyEngagement() {
  return {
    reactionCount: 0,
    reactionCounts: emptyReactionCounts(),
    userReaction: null,
    commentCount: 0,
  };
}

/**
 * Verify that postId is valid, the post exists, and the user has permission to view it.
 * @returns {Promise<{ post?: object, status?: number, error?: string }>}
 */
async function checkPostAccess(postId, meId) {
  if (!ObjectId.isValid(postId)) {
    return { status: 400, error: 'Invalid post ID' };
  }

  const postsCol = await getPostsCollection();
  const post = await postsCol.findOne({ _id: toUserObjectId(postId) });
  if (!post) {
    return { status: 404, error: 'Post not found' };
  }

  const isOwner = String(post.authorId) === String(meId);
  if (!isOwner) {
    if (post.visibility === 'private') {
      return { status: 403, error: 'Forbidden: this post is private' };
    }
    if (post.visibility === 'friends') {
      const friendshipsCol = await getFriendshipsCollection();
      const friendship = await friendshipsCol.findOne({
        pairKey: buildPairKey(meId, post.authorId),
        status: 'accepted',
      });
      if (!friendship) {
        return {
          status: 403,
          error: 'Forbidden: this post is visible to friends only',
        };
      }
    }
  }

  return { post };
}

/**
 * Fetch reaction and comment counts (plus current user's reaction) for a list of post IDs.
 * @param {string[]} postIds
 * @param {string} meId
 * @returns {Promise<Map<string, ReturnType<typeof emptyEngagement>>>}
 */
async function getEngagementMap(postIds, meId) {
  const map = new Map();
  if (postIds.length === 0) {
    return map;
  }

  const uniquePostIds = Array.from(new Set(postIds.map(String)));
  for (const id of uniquePostIds) {
    map.set(id, emptyEngagement());
  }

  const reactionsCol = await getReactionsCollection();
  const commentsCol = await getCommentsCollection();

  const [reactionDocs, commentDocs] = await Promise.all([
    reactionsCol.find({ postId: { $in: uniquePostIds } }).toArray(),
    commentsCol.find({ postId: { $in: uniquePostIds } }).toArray(),
  ]);

  for (const r of reactionDocs) {
    const entry = map.get(String(r.postId));
    if (!entry) continue;
    if (REACTION_TYPE_SET.has(r.type)) {
      entry.reactionCounts[r.type] += 1;
      entry.reactionCount += 1;
    }
    if (String(r.userId) === String(meId)) {
      entry.userReaction = r.type;
    }
  }

  for (const c of commentDocs) {
    const entry = map.get(String(c.postId));
    if (!entry) continue;
    entry.commentCount += 1;
  }

  return map;
}

module.exports = {
  REACTION_TYPES,
  REACTION_TYPE_SET,
  buildPairKey,
  emptyEngagement,
  checkPostAccess,
  getEngagementMap,
};
