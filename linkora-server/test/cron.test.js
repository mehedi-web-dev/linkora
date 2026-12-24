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

function getNested(doc, path) {
  return path.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), doc);
}

function comparableValue(v) {
  return v instanceof Date ? v.getTime() : v;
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
    if ('$ne' in condition) {
      return String(value) !== String(condition.$ne);
    }
    if ('$lte' in condition && !(comparableValue(value) <= comparableValue(condition.$lte))) {
      return false;
    }
    if ('$lt' in condition && !(comparableValue(value) < comparableValue(condition.$lt))) {
      return false;
    }
    if ('$gte' in condition && !(comparableValue(value) >= comparableValue(condition.$gte))) {
      return false;
    }
    if ('$gt' in condition && !(comparableValue(value) > comparableValue(condition.$gt))) {
      return false;
    }
    return true;
  }
  if (value instanceof ObjectId || condition instanceof ObjectId) {
    return String(value) === String(condition);
  }
  return comparableValue(value) === comparableValue(condition);
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') {
      return condition.some((sub) => matchesQuery(doc, sub));
    }
    if (key === '$and') {
      return condition.every((sub) => matchesQuery(doc, sub));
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
    async findOne(query = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
      return found ? { ...found } : null;
    },
    find(query = {}) {
      let results = docs.filter((d) => matchesQuery(d, query)).map((d) => ({ ...d }));
      const cursor = {
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          results.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = comparableValue(getNested(a, field)) ?? 0;
              const bv = comparableValue(getNested(b, field)) ?? 0;
              if (av < bv) return dir < 0 ? 1 : -1;
              if (av > bv) return dir < 0 ? -1 : 1;
            }
            return 0;
          });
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
      const stored = { ...doc, _id };
      docs.push(stored);
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const target = { ...docs[idx] };
      if (update.$set) {
        Object.assign(target, update.$set);
      }
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
          target[k] = (target[k] || 0) + v;
        }
      }
      docs[idx] = target;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(query) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) return { deletedCount: 0 };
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

async function setupMockDb(seed = {}) {
  const collections = {
    users: createInMemoryCollection(seed.users),
    posts: createInMemoryCollection(seed.posts),
    stories: createInMemoryCollection(seed.stories),
    uploads: createInMemoryCollection(seed.uploads),
  };

  const fakeDb = {
    async command() {
      return { ok: 1 };
    },
    collection(name) {
      if (!collections[name]) {
        collections[name] = createInMemoryCollection();
      }
      return collections[name];
    },
  };

  mock.method(MongoClient.prototype, 'connect', async function connect() {
    return this;
  });
  mock.method(MongoClient.prototype, 'db', () => fakeDb);
  mock.method(MongoClient.prototype, 'close', async () => {});

  await mongo.connectToDatabase();
  return collections;
}

describe('Scheduled Media Cleanup Cron (Phase 4H)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';
    process.env.CRON_SECRET = 'super-secret-cron-token';
  });

  afterEach(async () => {
    mock.restoreAll();
    global.fetch = originalFetch;
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('returns 503 when CRON_SECRET is not configured', async () => {
    delete process.env.CRON_SECRET;
    await setupMockDb();

    const res = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer anything' },
    });

    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'Cron service is not configured');
  });

  it('rejects missing, invalid, and ordinary user JWT authorization with 401', async () => {
    await setupMockDb();

    const missingRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup');
    assert.equal(missingRes.status, 401);

    const invalidRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer wrong-secret' },
    });
    assert.equal(invalidRes.status, 401);

    const userToken = signAccessToken({ sub: new ObjectId().toString(), email: 'user@example.com' });
    const userRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(userRes.status, 401);
  });

  it('cleans up pre-TTL expired stories and post-TTL story uploads while preserving active stories', async () => {
    const userId = new ObjectId().toString();
    const now = Date.now();
    const expiredStoryUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/expired1.jpg`;
    const activeStoryUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/active1.jpg`;
    const postTtlStoryUrl = `https://res.cloudinary.com/demo-cloud/video/upload/v1/linkora/users/${userId}/story/postttl1.mp4`;

    const collections = await setupMockDb({
      stories: [
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: expiredStoryUrl,
          mediaType: 'image',
          expiresAt: new Date(now - 60 * 60 * 1000),
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: activeStoryUrl,
          mediaType: 'image',
          expiresAt: new Date(now + 12 * 60 * 60 * 1000),
          createdAt: new Date(now - 12 * 60 * 60 * 1000),
        },
      ],
      uploads: [
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'story',
          resourceType: 'image',
          publicId: `linkora/users/${userId}/story/expired1`,
          status: 'signed',
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'story',
          resourceType: 'image',
          publicId: `linkora/users/${userId}/story/active1`,
          status: 'signed',
          createdAt: new Date(now - 12 * 60 * 60 * 1000),
        },
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'story',
          resourceType: 'video',
          publicId: `linkora/users/${userId}/story/postttl1`,
          status: 'signed',
          createdAt: new Date(now - 26 * 60 * 60 * 1000),
        },
      ],
    });

    const destroyedPublicIds = [];
    global.fetch = async (_url, options) => {
      const params = new URLSearchParams(options.body.toString());
      destroyedPublicIds.push(params.get('public_id'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { result: 'ok' };
        },
      };
    };

    const res = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.summary.processed, 2);
    assert.equal(res.body.summary.deleted, 2);
    assert.equal(res.body.summary.failed, 0);
    assert.equal(res.body.summary.remaining, 0);

    assert.deepEqual(destroyedPublicIds.sort(), [
      `linkora/users/${userId}/story/expired1`,
      `linkora/users/${userId}/story/postttl1`,
    ]);
    assert.equal(collections.stories.docs.length, 1);
    assert.equal(collections.stories.docs[0].mediaUrl, activeStoryUrl);
  });

  it('protects shared media referenced by another active post or story', async () => {
    const userId = new ObjectId().toString();
    const now = Date.now();
    const sharedUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/shared1.jpg`;

    const collections = await setupMockDb({
      stories: [
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: sharedUrl,
          mediaType: 'image',
          expiresAt: new Date(now - 10 * 60 * 1000),
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
      ],
      posts: [
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          media: { url: sharedUrl, type: 'image' },
          text: 'Kept in feed',
        },
      ],
      uploads: [
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'story',
          resourceType: 'image',
          publicId: `linkora/users/${userId}/story/shared1`,
          status: 'signed',
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
      ],
    });

    let fetchCalls = 0;
    global.fetch = async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, async json() { return { result: 'ok' }; } };
    };

    const res = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(res.status, 200);
    assert.equal(fetchCalls, 0);
    assert.equal(res.body.summary.skipped, 1);
    assert.equal(res.body.summary.deleted, 0);
    assert.equal(collections.stories.docs.length, 0);
  });

  it('retries failed cleanups up to MAX_CLEANUP_ATTEMPTS and ignores exhausted records', async () => {
    const userId = new ObjectId().toString();
    const retryableId = `linkora/users/${userId}/post/retry1`;
    const exhaustedId = `linkora/users/${userId}/post/exhausted1`;

    const collections = await setupMockDb({
      uploads: [
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'post',
          resourceType: 'image',
          publicId: retryableId,
          status: 'cleanup_failed',
          cleanupAttempts: 2,
          updatedAt: new Date(),
        },
        {
          _id: new ObjectId(),
          ownerId: userId,
          purpose: 'post',
          resourceType: 'image',
          publicId: exhaustedId,
          status: 'cleanup_failed',
          cleanupAttempts: 5,
          updatedAt: new Date(),
        },
      ],
    });

    const destroyed = [];
    global.fetch = async (_url, options) => {
      const params = new URLSearchParams(options.body.toString());
      destroyed.push(params.get('public_id'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { result: 'ok' };
        },
      };
    };

    const res = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(res.status, 200);
    assert.deepEqual(destroyed, [retryableId]);
    assert.equal(res.body.summary.deleted, 1);
    assert.equal(res.body.summary.remaining, 0);

    const retryDoc = collections.uploads.docs.find((d) => d.publicId === retryableId);
    const exhaustedDoc = collections.uploads.docs.find((d) => d.publicId === exhaustedId);
    assert.equal(retryDoc.status, 'deleted');
    assert.equal(exhaustedDoc.status, 'cleanup_failed');
  });

  it('processes records in batches and reports remaining count accurately', async () => {
    const userId = new ObjectId().toString();
    const now = Date.now();
    const stories = [1, 2, 3].map((i) => ({
      _id: new ObjectId(),
      authorId: new ObjectId(userId),
      mediaUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/batch${i}.jpg`,
      mediaType: 'image',
      expiresAt: new Date(now - i * 60 * 1000),
      createdAt: new Date(now - 25 * 60 * 60 * 1000),
    }));
    await setupMockDb({ stories });

    global.fetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return { result: 'ok' };
      },
    });

    const first = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup?batchSize=2', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(first.status, 200);
    assert.equal(first.body.summary.processed, 2);
    assert.equal(first.body.summary.deleted, 2);
    assert.equal(first.body.summary.remaining, 1);

    const second = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup?batchSize=2', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(second.status, 200);
    assert.equal(second.body.summary.processed, 1);
    assert.equal(second.body.summary.deleted, 1);
    assert.equal(second.body.summary.remaining, 0);

    // Idempotent third run
    const third = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup?batchSize=2', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(third.status, 200);
    assert.equal(third.body.summary.processed, 0);
    assert.equal(third.body.summary.deleted, 0);
    assert.equal(third.body.summary.remaining, 0);
  });

  it('handles missing Cloudinary config and partial Cloudinary failures gracefully', async () => {
    const userId = new ObjectId().toString();
    const now = Date.now();
    const url1 = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/fail1.jpg`;
    const url2 = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${userId}/story/ok2.jpg`;

    // Case 1: Missing Cloudinary secret
    delete process.env.CLOUDINARY_API_SECRET;
    const colMissing = await setupMockDb({
      stories: [
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: url1,
          mediaType: 'image',
          expiresAt: new Date(now - 60 * 1000),
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
      ],
    });

    const missingCfgRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(missingCfgRes.status, 200);
    assert.equal(missingCfgRes.body.summary.processed, 1);
    assert.equal(missingCfgRes.body.summary.failed, 1);
    assert.equal(colMissing.uploads.docs[0].status, 'cleanup_failed');

    // Case 2: Partial failure (one 500, one 200)
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';
    await setupMockDb({
      stories: [
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: url1,
          mediaType: 'image',
          expiresAt: new Date(now - 120 * 1000),
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
        {
          _id: new ObjectId(),
          authorId: new ObjectId(userId),
          mediaUrl: url2,
          mediaType: 'image',
          expiresAt: new Date(now - 60 * 1000),
          createdAt: new Date(now - 25 * 60 * 60 * 1000),
        },
      ],
    });

    global.fetch = async (_url, options) => {
      const params = new URLSearchParams(options.body.toString());
      if (params.get('public_id').endsWith('/fail1')) {
        return {
          ok: false,
          status: 500,
          async json() {
            return { error: { message: 'Temporary error' } };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { result: 'ok' };
        },
      };
    };

    const partialRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer super-secret-cron-token' },
    });

    assert.equal(partialRes.status, 200);
    assert.equal(partialRes.body.summary.processed, 2);
    assert.equal(partialRes.body.summary.deleted, 1);
    assert.equal(partialRes.body.summary.failed, 1);
    assert.equal(partialRes.body.summary.remaining, 1);
  });
});
