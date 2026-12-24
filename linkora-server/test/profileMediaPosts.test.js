const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const mongo = require('../db/mongo');
const { signAccessToken } = require('../utils/jwt');
const { app } = require('../index');

function invokeApp(expressApp, method, url, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = new Readable({ read() {} });
    if (payload !== null) req.push(payload);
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
        if (chunk) this.write(chunk);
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

function getNested(doc, path) {
  return path.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), doc);
}

function matchesCondition(value, condition) {
  if (
    condition &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date)
  ) {
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    return true;
  }
  if (value instanceof ObjectId || condition instanceof ObjectId) {
    return String(value) === String(condition);
  }
  return value === condition;
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') {
      return condition.some((sub) => matchesQuery(doc, sub));
    }
    return matchesCondition(getNested(doc, key), condition);
  });
}

function createInMemoryCollection(initial = []) {
  const docs = initial.map((d) => ({ ...d }));
  return {
    docs,
    async createIndex() {
      return 'ok';
    },
    async countDocuments(query = {}) {
      return docs.filter((d) => matchesQuery(d, query)).length;
    },
    async findOne(query = {}, options = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
      if (!found) return null;
      if (options.projection && options.projection.passwordHash === 0) {
        const { passwordHash: _, ...rest } = found;
        return rest;
      }
      return { ...found };
    },
    find(query = {}) {
      let results = docs.filter((d) => matchesQuery(d, query)).map((d) => ({ ...d }));
      const cursor = {
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          results.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = getNested(a, field) ?? 0;
              const bv = getNested(b, field) ?? 0;
              if (av < bv) return dir < 0 ? 1 : -1;
              if (av > bv) return dir < 0 ? -1 : 1;
            }
            return 0;
          });
          return cursor;
        },
        skip(n) {
          results = results.slice(n);
          return cursor;
        },
        limit(n) {
          results = results.slice(0, n);
          return cursor;
        },
        async toArray() {
          return results;
        },
      };
      return cursor;
    },
    async insertOne(doc) {
      const _id = doc._id || new ObjectId();
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const target = { ...docs[idx] };
      if (update.$set) Object.assign(target, update.$set);
      docs[idx] = target;
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
}

describe('Automatic Profile & Cover Photo Feed Posts (Phase 7F)', () => {
  const originalEnv = { ...process.env };
  let collections;
  let aliceOid;
  let bobOid;
  let aliceToken;
  let bobToken;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';

    aliceOid = new ObjectId();
    bobOid = new ObjectId();

    collections = {
      users: createInMemoryCollection([
        {
          _id: aliceOid,
          name: 'Alice',
          email: 'alice@example.com',
          avatarUrl: '',
          coverUrl: '',
          createdAt: new Date(),
        },
        {
          _id: bobOid,
          name: 'Bob',
          email: 'bob@example.com',
          avatarUrl: '',
          coverUrl: '',
          createdAt: new Date(),
        },
      ]),
      posts: createInMemoryCollection(),
      friendships: createInMemoryCollection(),
      reactions: createInMemoryCollection(),
      comments: createInMemoryCollection(),
    };

    const fakeDb = {
      command: async () => ({ ok: 1 }),
      collection(name) {
        if (!collections[name]) {
          collections[name] = createInMemoryCollection();
        }
        return collections[name];
      },
    };

    mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    mock.method(MongoClient.prototype, 'close', async () => {});

    await mongo.connectToDatabase();
    aliceToken = signAccessToken({ _id: aliceOid, email: 'alice@example.com' });
    bobToken = signAccessToken({ _id: bobOid, email: 'bob@example.com' });
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('creates feed posts for profile and cover updates and renders them in GET /api/posts/feed', async () => {
    const avatarUrl = 'https://res.cloudinary.com/demo/image/upload/v1/av1.jpg';
    const coverUrl = 'https://res.cloudinary.com/demo/image/upload/v1/cov1.jpg';

    const avRes = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { avatarUrl },
    });
    assert.equal(avRes.status, 200);
    assert.equal(avRes.body.user.avatarUrl, avatarUrl);

    const covRes = await invokeApp(app, 'PATCH', `/api/profile/${aliceOid}`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { coverUrl },
    });
    assert.equal(covRes.status, 200);
    assert.equal(covRes.body.user.coverUrl, coverUrl);

    const feedRes = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(feedRes.status, 200);
    assert.equal(feedRes.body.posts.length, 2);

    const postTypes = feedRes.body.posts.map((p) => p.postType);
    assert.ok(postTypes.includes('profile_picture_update'));
    assert.ok(postTypes.includes('cover_photo_update'));

    const avPost = feedRes.body.posts.find(
      (p) => p.postType === 'profile_picture_update'
    );
    assert.equal(avPost.media.url, avatarUrl);
    assert.equal(avPost.media.type, 'image');
    assert.equal(avPost.visibility, 'public');
    assert.equal(avPost.authorId, String(aliceOid));

    const covPost = feedRes.body.posts.find(
      (p) => p.postType === 'cover_photo_update'
    );
    assert.equal(covPost.media.url, coverUrl);
    assert.equal(covPost.media.type, 'image');
  });

  it('prevents duplicate posts on repeated requests and skips unrelated or failed updates', async () => {
    const avatarUrl = 'https://res.cloudinary.com/demo/image/upload/v1/av1.jpg';

    // 1. First update creates 1 post
    await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { avatarUrl },
    });
    assert.equal(collections.posts.docs.length, 1);

    // 2. Repeated request with same avatarUrl does not duplicate
    await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { avatarUrl },
    });
    assert.equal(collections.posts.docs.length, 1);

    // 3. Unrelated profile edits do not create posts
    const bioRes = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { name: 'Alice Updated', bio: 'New bio', headline: 'Engineer' },
    });
    assert.equal(bioRes.status, 200);
    assert.equal(collections.posts.docs.length, 1);

    // 4. Clearing avatarUrl does not create a post
    const clearRes = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { avatarUrl: '' },
    });
    assert.equal(clearRes.status, 200);
    assert.equal(collections.posts.docs.length, 1);

    // 5. Invalid URL (400) and unauthorized user (403) do not create posts
    const badRes = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: { coverUrl: 'not-a-valid-url' },
    });
    assert.equal(badRes.status, 400);
    assert.equal(collections.posts.docs.length, 1);

    const forbiddenRes = await invokeApp(app, 'PATCH', `/api/profile/${aliceOid}`, {
      headers: { Authorization: `Bearer ${bobToken}` },
      body: { avatarUrl: 'https://res.cloudinary.com/demo/image/upload/v1/hack.jpg' },
    });
    assert.equal(forbiddenRes.status, 403);
    assert.equal(collections.posts.docs.length, 1);
  });
});
