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

describe('Reactions & Comments API', () => {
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

  it('requires authentication on reaction and comment endpoints', async () => {
    const postId = new ObjectId().toString();
    const r1 = await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      body: { type: 'Like' },
    });
    assert.equal(r1.status, 401);

    const c1 = await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      body: { content: 'Nice!' },
    });
    assert.equal(c1.status, 401);
  });

  it('adds, updates, prevents duplicates, and removes reactions', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const postRes = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Reaction test post', visibility: 'public' },
    });
    const postId = postRes.body.post.id;

    // Invalid reaction type rejected
    const badReact = await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Clap' },
    });
    assert.equal(badReact.status, 400);

    // Bob adds Like
    const addLike = await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Like' },
    });
    assert.equal(addLike.status, 201);
    assert.equal(addLike.body.reactionCount, 1);
    assert.equal(addLike.body.reactionCounts.like, 1);
    assert.equal(addLike.body.userReaction, 'like');

    // Bob updates to Love (no duplicate created)
    const updateLove = await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Love' },
    });
    assert.equal(updateLove.status, 200);
    assert.equal(updateLove.body.reactionCount, 1);
    assert.equal(updateLove.body.reactionCounts.like, 0);
    assert.equal(updateLove.body.reactionCounts.love, 1);
    assert.equal(updateLove.body.userReaction, 'love');
    assert.equal(reactionsCol.docs.length, 1);

    // Alice adds Haha
    await invokeApp(app, 'POST', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { type: 'Haha' },
    });

    // Feed reflects reaction counts and userReaction
    const feed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(feed.body.posts[0].reactionCount, 2);
    assert.equal(feed.body.posts[0].reactionCounts.love, 1);
    assert.equal(feed.body.posts[0].reactionCounts.haha, 1);
    assert.equal(feed.body.posts[0].userReaction, 'love');

    // Bob removes reaction
    const del = await invokeApp(app, 'DELETE', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(del.status, 200);
    assert.equal(del.body.reactionCount, 1);
    assert.equal(del.body.userReaction, null);
  });

  it('supports comments, nested replies, editing, and deletion with ownership checks', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const postRes = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Comment test post', visibility: 'public' },
    });
    const postId = postRes.body.post.id;

    // Top-level comment by Alice
    const c1 = await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'First comment!' },
    });
    assert.equal(c1.status, 201);
    const parentId = c1.body.comment.id;

    // Nested reply by Bob
    const reply = await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Nice reply!', parentId },
    });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.comment.parentId, parentId);

    // Bob cannot edit Alice's comment
    const badEdit = await invokeApp(
      app,
      'PATCH',
      `/api/posts/${postId}/comments/${parentId}`,
      {
        headers: { Authorization: `Bearer ${bob.accessToken}` },
        body: { content: 'Hacked' },
      }
    );
    assert.equal(badEdit.status, 403);

    // Bob can edit his own reply
    const goodEdit = await invokeApp(
      app,
      'PATCH',
      `/api/posts/${postId}/comments/${reply.body.comment.id}`,
      {
        headers: { Authorization: `Bearer ${bob.accessToken}` },
        body: { content: 'Edited reply!' },
      }
    );
    assert.equal(goodEdit.status, 200);
    assert.equal(goodEdit.body.comment.content, 'Edited reply!');

    // List comments returns nested tree + post GET includes commentCount
    const list = await invokeApp(app, 'GET', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(list.status, 200);
    assert.equal(list.body.commentCount, 2);
    assert.equal(list.body.comments.length, 1);
    assert.equal(list.body.comments[0].replies.length, 1);
    assert.equal(list.body.comments[0].replies[0].content, 'Edited reply!');

    const postGet = await invokeApp(app, 'GET', `/api/posts/${postId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(postGet.body.post.commentCount, 2);

    // Bob cannot delete Alice's comment
    const badDel = await invokeApp(
      app,
      'DELETE',
      `/api/posts/${postId}/comments/${parentId}`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(badDel.status, 403);

    // Alice deletes parent comment (cascades to nested reply)
    const goodDel = await invokeApp(
      app,
      'DELETE',
      `/api/posts/${postId}/comments/${parentId}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(goodDel.status, 200);
    assert.equal(goodDel.body.deletedCount, 2);
    assert.equal(commentsCol.docs.length, 0);
  });

  it('enforces post visibility permissions on reactions and comments', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const privatePost = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Secret', visibility: 'private' },
    });
    const privateId = privatePost.body.post.id;

    const bobReact = await invokeApp(app, 'PUT', `/api/posts/${privateId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Sad' },
    });
    assert.equal(bobReact.status, 403);

    const bobComment = await invokeApp(app, 'POST', `/api/posts/${privateId}/comments`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Can I see this?' },
    });
    assert.equal(bobComment.status, 403);

    const friendsPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Friends only', visibility: 'friends' },
    });
    const friendsId = friendsPost.body.post.id;

    const nonFriendReact = await invokeApp(app, 'PUT', `/api/posts/${friendsId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Wow' },
    });
    assert.equal(nonFriendReact.status, 403);
  });

  it('creates expected MongoDB indexes on reactions and comments collections', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const postRes = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Indexes', visibility: 'public' },
    });
    const postId = postRes.body.post.id;

    await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { type: 'Angry' },
    });
    await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Index comment' },
    });

    assert.equal(
      reactionsCol.indexes.some(
        (i) => i.spec.postId === 1 && i.spec.userId === 1 && i.opts.unique === true
      ),
      true
    );
    assert.equal(
      commentsCol.indexes.some((i) => i.spec.postId === 1 && i.spec.createdAt === 1),
      true
    );
    assert.equal(
      commentsCol.indexes.some((i) => i.spec.parentId === 1 && i.spec.createdAt === 1),
      true
    );
  });
});
