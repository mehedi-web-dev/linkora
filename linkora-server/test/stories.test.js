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
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date)
  ) {
    if ('$gt' in condition) {
      const av = value instanceof Date ? value.getTime() : value;
      const bv = condition.$gt instanceof Date ? condition.$gt.getTime() : condition.$gt;
      return av > bv;
    }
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
      if (update.$push) {
        for (const [field, val] of Object.entries(update.$push)) {
          if (!Array.isArray(found[field])) {
            found[field] = [];
          }
          found[field].push(val);
        }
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
  };
}

describe('Stories API', () => {
  let usersCol;
  let friendshipsCol;
  let storiesCol;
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
    storiesCol = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCol;
        if (name === 'friendships') return friendshipsCol;
        if (name === 'stories') return storiesCol;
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

  it('requires JWT authentication on stories endpoints', async () => {
    const feedRes = await invokeApp(app, 'GET', '/api/stories/feed');
    assert.equal(feedRes.status, 401);

    const createRes = await invokeApp(app, 'POST', '/api/stories', {
      body: { mediaType: 'image', mediaUrl: 'https://cdn.example.com/s.jpg' },
    });
    assert.equal(createRes.status, 401);
  });

  it('creates image/video stories with 24h expiration and validates inputs', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const badUrl = await invokeApp(app, 'POST', '/api/stories', {
      headers: auth,
      body: { mediaType: 'image', mediaUrl: 'ftp://bad.example.com/s.jpg' },
    });
    assert.equal(badUrl.status, 400);

    const badType = await invokeApp(app, 'POST', '/api/stories', {
      headers: auth,
      body: { mediaType: 'audio', mediaUrl: 'https://cdn.example.com/a.mp3' },
    });
    assert.equal(badType.status, 400);

    const imgStory = await invokeApp(app, 'POST', '/api/stories', {
      headers: auth,
      body: {
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/story.jpg',
        caption: 'Morning coffee',
      },
    });
    assert.equal(imgStory.status, 201);
    assert.equal(imgStory.body.story.mediaType, 'image');
    assert.equal(imgStory.body.story.visibility, 'friends');

    const createdMs = new Date(imgStory.body.story.createdAt).getTime();
    const expiresMs = new Date(imgStory.body.story.expiresAt).getTime();
    assert.equal(expiresMs - createdMs, 24 * 60 * 60 * 1000);

    const vidStory = await invokeApp(app, 'POST', '/api/stories', {
      headers: auth,
      body: {
        mediaType: 'video',
        mediaUrl: 'https://cdn.example.com/story.mp4',
        visibility: 'public',
      },
    });
    assert.equal(vidStory.status, 201);
    assert.equal(vidStory.body.story.mediaType, 'video');
  });

  it('serves active stories feed from accepted friends and filters expired stories', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    // Alice and Bob become friends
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

    const activeBob = await invokeApp(app, 'POST', '/api/stories', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: {
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/active.jpg',
        visibility: 'friends',
      },
    });

    const expiredBob = await invokeApp(app, 'POST', '/api/stories', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: {
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/expired.jpg',
        visibility: 'friends',
      },
    });
    // Force second story to be expired
    storiesCol.docs[1].expiresAt = new Date(Date.now() - 1000);

    // Alice sees only Bob's active story
    const aliceFeed = await invokeApp(app, 'GET', '/api/stories/feed', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceFeed.status, 200);
    assert.equal(aliceFeed.body.stories.length, 1);
    assert.equal(aliceFeed.body.stories[0].id, activeBob.body.story.id);

    // Carol (stranger) sees neither
    const carolFeed = await invokeApp(app, 'GET', '/api/stories/feed', {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    assert.equal(carolFeed.body.stories.length, 0);

    // Direct view of expired story returns 404
    const expiredView = await invokeApp(
      app,
      'GET',
      `/api/stories/${expiredBob.body.story.id}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(expiredView.status, 404);
  });

  it('tracks unique story viewers, enforces viewer-list ownership, and supports owner-only delete', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    // Alice and Bob become friends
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

    const created = await invokeApp(app, 'POST', '/api/stories', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: {
        mediaType: 'image',
        mediaUrl: 'https://cdn.example.com/viewers.jpg',
        visibility: 'friends',
      },
    });
    const storyId = created.body.story.id;

    // Non-friend Carol cannot view friends-only story
    const carolView = await invokeApp(app, 'GET', `/api/stories/${storyId}`, {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    assert.equal(carolView.status, 403);

    // Friend Bob views twice -> tracked once
    const bobView1 = await invokeApp(app, 'GET', `/api/stories/${storyId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobView1.status, 200);
    assert.equal(bobView1.body.story.viewedByMe, true);
    assert.equal(bobView1.body.story.viewerCount, 1);
    assert.equal(bobView1.body.story.viewers, undefined);

    await invokeApp(app, 'POST', `/api/stories/${storyId}/view`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });

    // Bob cannot access /viewers (owner only)
    const bobViewers = await invokeApp(app, 'GET', `/api/stories/${storyId}/viewers`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobViewers.status, 403);

    // Alice sees 1 unique viewer (Bob)
    const aliceViewers = await invokeApp(app, 'GET', `/api/stories/${storyId}/viewers`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceViewers.status, 200);
    assert.equal(aliceViewers.body.viewerCount, 1);
    assert.equal(aliceViewers.body.viewers[0].userId, bob.user.id);

    // Bob cannot delete Alice's story
    const bobDelete = await invokeApp(app, 'DELETE', `/api/stories/${storyId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobDelete.status, 403);

    // Alice deletes her story
    const aliceDelete = await invokeApp(app, 'DELETE', `/api/stories/${storyId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceDelete.status, 200);
  });

  it('creates MongoDB TTL index on expiresAt and author/expiry index', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    await invokeApp(app, 'POST', '/api/stories', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { mediaType: 'image', mediaUrl: 'https://cdn.example.com/ttl.jpg' },
    });

    assert.equal(
      storiesCol.indexes.some(
        (i) => i.spec.expiresAt === 1 && i.opts.expireAfterSeconds === 0
      ),
      true
    );
    assert.equal(
      storiesCol.indexes.some(
        (i) => i.spec.authorId === 1 && i.spec.expiresAt === -1 && i.spec.createdAt === -1
      ),
      true
    );
  });
});
