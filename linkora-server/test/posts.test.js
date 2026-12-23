const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const mongo = require('../db/mongo');
const { app } = require('../index');

function invokeApp(expressApp, method, url, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = new Readable({ read() {} });
    if (payload !== null) {
      req.push(payload);
    }
    req.push(null);
    req.method = method;
    req.url = url;
    req.headers = {
      ...(payload !== null
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(payload)),
          }
        : {}),
      ...Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])
      ),
    };
    req.socket = new PassThrough();

    const resHeaders = {};
    let rawBody = '';

    const res = {
      statusCode: 200,
      setHeader(name, value) {
        resHeaders[name.toLowerCase()] = value;
      },
      getHeader(name) {
        return resHeaders[name.toLowerCase()];
      },
      removeHeader(name) {
        delete resHeaders[name.toLowerCase()];
      },
      writeHead(code) {
        this.statusCode = code;
      },
      write(chunk) {
        rawBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      },
      end(chunk) {
        if (chunk) {
          this.write(chunk);
        }
        try {
          resolve({
            status: this.statusCode,
            headers: resHeaders,
            body: rawBody ? JSON.parse(rawBody) : null,
          });
        } catch (err) {
          reject(err);
        }
      },
    };

    expressApp(req, res, reject);
  });
}

function matchesCondition(value, condition) {
  if (condition instanceof RegExp) {
    return typeof value === 'string' && condition.test(value);
  }
  if (
    condition &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId)
  ) {
    if ('$ne' in condition) {
      return String(value) !== String(condition.$ne);
    }
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    if ('$nin' in condition) {
      return !condition.$nin.some((item) => String(item) === String(value));
    }
  }
  return String(value) === String(condition);
}

function matchesQuery(doc, query = {}) {
  for (const [key, val] of Object.entries(query)) {
    if (key === '$or') {
      if (!val.some((sub) => matchesQuery(doc, sub))) {
        return false;
      }
      continue;
    }
    if (key === '$and') {
      if (!val.every((sub) => matchesQuery(doc, sub))) {
        return false;
      }
      continue;
    }
    if (!matchesCondition(doc[key], val)) {
      return false;
    }
  }
  return true;
}

function createInMemoryCollection(docs = []) {
  const indexes = [];
  return {
    docs,
    indexes,
    async createIndex(spec, opts = {}) {
      indexes.push({ spec, opts });
      return Object.keys(spec).join('_');
    },
    async countDocuments(query = {}) {
      return docs.filter((d) => matchesQuery(d, query)).length;
    },
    find(query = {}, options = {}) {
      let result = docs.filter((d) => matchesQuery(d, query));
      const cursor = {
        sort(sortSpec) {
          const [[field, dir]] = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            return dir < 0 ? bv - av : av - bv;
          });
          return cursor;
        },
        skip(n) {
          result = result.slice(n);
          return cursor;
        },
        limit(n) {
          result = result.slice(0, n);
          return cursor;
        },
        async toArray() {
          return result.map((doc) => {
            if (options.projection && options.projection.passwordHash === 0) {
              const { passwordHash, ...rest } = doc;
              return rest;
            }
            return { ...doc };
          });
        },
      };
      return cursor;
    },
    async findOne(query, options = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
      if (!found) {
        return null;
      }
      if (options.projection && options.projection.passwordHash === 0) {
        const { passwordHash, ...rest } = found;
        return rest;
      }
      return { ...found };
    },
    async insertOne(doc) {
      const _id = new ObjectId();
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const found = docs.find((d) => matchesQuery(d, query));
      if (!found) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (update.$set) {
        Object.assign(found, update.$set);
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(query) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) {
        return { deletedCount: 0 };
      }
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
    async deleteMany(query) {
      let deletedCount = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesQuery(docs[i], query)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}

describe('News Feed & Post Management API', () => {
  let usersCol;
  let friendshipsCol;
  let postsCol;
  let reactionsCol;
  let commentsCol;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCol = createInMemoryCollection();
    friendshipsCol = createInMemoryCollection();
    postsCol = createInMemoryCollection();
    reactionsCol = createInMemoryCollection();
    commentsCol = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCol;
        if (name === 'friendships') return friendshipsCol;
        if (name === 'posts') return postsCol;
        if (name === 'reactions') return reactionsCol;
        if (name === 'comments') return commentsCol;
        throw new Error(`Unexpected collection: ${name}`);
      }),
    };

    mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    mock.method(MongoClient.prototype, 'close', async () => {});

    await mongo.connectToDatabase();
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  async function registerUser(name, email) {
    const res = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name, email, password: 'password123' },
    });
    assert.equal(res.status, 201);
    return res.body;
  }

  it('enforces JWT authentication on posts endpoints', async () => {
    const feedRes = await invokeApp(app, 'GET', '/api/posts/feed');
    assert.equal(feedRes.status, 401);

    const createRes = await invokeApp(app, 'POST', '/api/posts', {
      body: { content: 'Hello' },
    });
    assert.equal(createRes.status, 401);
  });

  it('creates text, image, and video posts and validates inputs', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const emptyPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: '   ' },
    });
    assert.equal(emptyPost.status, 400);

    const badVis = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: 'Hi', visibility: 'everyone' },
    });
    assert.equal(badVis.status, 400);

    const badUrl = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: {
        content: 'Photo',
        media: { type: 'image', url: 'javascript:alert(1)' },
      },
    });
    assert.equal(badUrl.status, 400);

    const textPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: 'Hello Linkora!', visibility: 'public' },
    });
    assert.equal(textPost.status, 201);
    assert.equal(textPost.body.post.content, 'Hello Linkora!');
    assert.equal(textPost.body.post.media, null);
    assert.equal(textPost.body.post.visibility, 'public');

    const imagePost = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: {
        content: 'Sunset',
        media: {
          type: 'image',
          url: 'https://cdn.example.com/sunset.jpg',
          width: 1200,
          height: 800,
        },
        visibility: 'friends',
      },
    });
    assert.equal(imagePost.status, 201);
    assert.equal(imagePost.body.post.media.type, 'image');
    assert.equal(imagePost.body.post.media.width, 1200);

    const videoPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: {
        media: {
          type: 'video',
          url: 'https://cdn.example.com/clip.mp4',
          thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
          duration: 42,
        },
        visibility: 'private',
      },
    });
    assert.equal(videoPost.status, 201);
    assert.equal(videoPost.body.post.media.type, 'video');
    assert.equal(videoPost.body.post.media.duration, 42);
    assert.equal(videoPost.body.post.visibility, 'private');
  });

  it('enforces visibility and builds personalized feed from accepted friendships', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    // Alice and Bob become accepted friends
    const reqRes = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${reqRes.body.request.requestId}/accept`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );

    // Bob creates public, friends, and private posts
    const bobPublic = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Bob public', visibility: 'public' },
    });
    const bobFriends = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Bob friends only', visibility: 'friends' },
    });
    const bobPrivate = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Bob private', visibility: 'private' },
    });

    // Alice (friend) sees Bob's public + friends, not private
    const aliceFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceFeed.status, 200);
    const aliceIds = aliceFeed.body.posts.map((p) => p.id);
    assert.ok(aliceIds.includes(bobPublic.body.post.id));
    assert.ok(aliceIds.includes(bobFriends.body.post.id));
    assert.ok(!aliceIds.includes(bobPrivate.body.post.id));

    // Carol (stranger) sees only Bob's public post
    const carolFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    const carolIds = carolFeed.body.posts.map((p) => p.id);
    assert.ok(carolIds.includes(bobPublic.body.post.id));
    assert.ok(!carolIds.includes(bobFriends.body.post.id));
    assert.ok(!carolIds.includes(bobPrivate.body.post.id));

    // Direct GET /api/posts/:id checks
    const carolFriendsPost = await invokeApp(
      app,
      'GET',
      `/api/posts/${bobFriends.body.post.id}`,
      { headers: { Authorization: `Bearer ${carol.accessToken}` } }
    );
    assert.equal(carolFriendsPost.status, 403);

    const alicePrivatePost = await invokeApp(
      app,
      'GET',
      `/api/posts/${bobPrivate.body.post.id}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(alicePrivatePost.status, 403);

    const bobOwnPrivate = await invokeApp(
      app,
      'GET',
      `/api/posts/${bobPrivate.body.post.id}`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(bobOwnPrivate.status, 200);
  });

  it('paginates and sorts feed chronologically newest-first', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    for (let i = 1; i <= 5; i += 1) {
      const res = await invokeApp(app, 'POST', '/api/posts', {
        headers: auth,
        body: { content: `Post ${i}` },
      });
      // Assign deterministic timestamps so chronological order is unambiguous
      postsCol.docs[i - 1].createdAt = new Date(1000 * i);
      assert.equal(res.status, 201);
    }

    const page1 = await invokeApp(app, 'GET', '/api/posts/feed?page=1&limit=2', {
      headers: auth,
    });
    assert.equal(page1.status, 200);
    assert.deepEqual(
      page1.body.posts.map((p) => p.content),
      ['Post 5', 'Post 4']
    );
    assert.deepEqual(page1.body.pagination, {
      page: 1,
      limit: 2,
      total: 5,
      totalPages: 3,
      hasMore: true,
    });

    const page3 = await invokeApp(app, 'GET', '/api/posts/feed?page=3&limit=2', {
      headers: auth,
    });
    assert.deepEqual(
      page3.body.posts.map((p) => p.content),
      ['Post 1']
    );
    assert.equal(page3.body.pagination.hasMore, false);
  });

  it('enforces post ownership on update and delete', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const created = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Original text', visibility: 'public' },
    });
    const postId = created.body.post.id;

    // Non-owner cannot edit or delete
    const bobEdit = await invokeApp(app, 'PATCH', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Hacked' },
    });
    assert.equal(bobEdit.status, 403);

    const bobDelete = await invokeApp(app, 'DELETE', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobDelete.status, 403);

    // Owner can edit
    const aliceEdit = await invokeApp(app, 'PATCH', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Updated text', visibility: 'friends' },
    });
    assert.equal(aliceEdit.status, 200);
    assert.equal(aliceEdit.body.post.content, 'Updated text');
    assert.equal(aliceEdit.body.post.visibility, 'friends');

    // Owner can delete
    const aliceDelete = await invokeApp(app, 'DELETE', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceDelete.status, 200);

    const afterDelete = await invokeApp(app, 'GET', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(afterDelete.status, 404);
  });

  it('creates expected MongoDB indexes on posts collection', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Index check' },
    });

    assert.equal(
      postsCol.indexes.some((i) => i.spec.createdAt === -1 && Object.keys(i.spec).length === 1),
      true
    );
    assert.equal(
      postsCol.indexes.some((i) => i.spec.authorId === 1 && i.spec.createdAt === -1),
      true
    );
    assert.equal(
      postsCol.indexes.some((i) => i.spec.visibility === 1 && i.spec.createdAt === -1),
      true
    );
  });

  it('batch-loads reactionCount, reactionCounts, commentCount, and userReaction on feed without N+1 queries', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const cara = await registerUser('Cara', 'cara@example.com');

    // Make Alice and Bob friends; Cara is not friends with Alice
    const fReq = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${fReq.body.request.requestId}/accept`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );

    // Create 3 posts: p1 (public, engaged), p2 (friends, empty engagement), p3 (private to Alice)
    const p1 = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Public engaged post', visibility: 'public' },
    });
    await new Promise((r) => setTimeout(r, 5));
    const p2 = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Friends empty post', visibility: 'friends' },
    });
    await new Promise((r) => setTimeout(r, 5));
    await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Private post', visibility: 'private' },
    });

    const p1Id = p1.body.post.id;
    const p2Id = p2.body.post.id;

    // Bob reacts with love, Cara reacts with like, Alice comments twice on p1
    await invokeApp(app, 'PUT', `/api/posts/${p1Id}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'love' },
    });
    await invokeApp(app, 'PUT', `/api/posts/${p1Id}/reactions`, {
      headers: { Authorization: `Bearer ${cara.accessToken}` },
      body: { type: 'like' },
    });
    await invokeApp(app, 'POST', `/api/posts/${p1Id}/comments`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'First comment' },
    });
    await invokeApp(app, 'POST', `/api/posts/${p1Id}/comments`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Second comment' },
    });

    // Spy on reactionsCol.find and commentsCol.find to ensure single batch query each
    const reactFindSpy = mock.method(reactionsCol, 'find');
    const commentFindSpy = mock.method(commentsCol, 'find');

    // Bob's feed sees p2 (friends) and p1 (public), but not p3 (private)
    const bobFeed = await invokeApp(app, 'GET', '/api/posts/feed?page=1&limit=10', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobFeed.status, 200);
    assert.equal(bobFeed.body.posts.length, 2);
    assert.equal(reactFindSpy.mock.callCount(), 1);
    assert.equal(commentFindSpy.mock.callCount(), 1);

    const bobP2 = bobFeed.body.posts.find((p) => p.id === p2Id);
    assert.equal(bobP2.reactionCount, 0);
    assert.equal(bobP2.commentCount, 0);
    assert.equal(bobP2.userReaction, null);
    assert.deepEqual(bobP2.reactionCounts, {
      like: 0,
      love: 0,
      haha: 0,
      wow: 0,
      sad: 0,
      angry: 0,
    });

    const bobP1 = bobFeed.body.posts.find((p) => p.id === p1Id);
    assert.equal(bobP1.reactionCount, 2);
    assert.equal(bobP1.reactionCounts.love, 1);
    assert.equal(bobP1.reactionCounts.like, 1);
    assert.equal(bobP1.userReaction, 'love');
    assert.equal(bobP1.commentCount, 2);

    // Cara (non-friend) only sees p1 (public), with her own userReaction
    const caraFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { Authorization: `Bearer ${cara.accessToken}` },
    });
    assert.equal(caraFeed.status, 200);
    assert.equal(caraFeed.body.posts.length, 1);
    assert.equal(caraFeed.body.posts[0].id, p1Id);
    assert.equal(caraFeed.body.posts[0].userReaction, 'like');
  });
});
