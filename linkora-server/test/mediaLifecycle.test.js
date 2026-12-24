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

function getNested(doc, path) {
  return path.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), doc);
}

function matchesCondition(value, condition) {
  if (
    condition &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId)
  ) {
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    if ('$gt' in condition) {
      return new Date(value) > new Date(condition.$gt);
    }
  }
  return String(value) === String(condition);
}

function matchesQuery(doc, query = {}) {
  for (const [key, val] of Object.entries(query)) {
    if (key === '$or') {
      if (!val.some((sub) => matchesQuery(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getNested(doc, key), val)) {
      return false;
    }
  }
  return true;
}

function createInMemoryCollection() {
  const docs = [];
  return {
    docs,
    async createIndex() {
      return 'idx';
    },
    async findOne(query, options = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
      if (!found) return null;
      if (options.projection && options.projection.passwordHash === 0) {
        const { passwordHash: _, ...rest } = found;
        return rest;
      }
      return { ...found };
    },
    find(query = {}, options = {}) {
      let results = docs.filter((d) => matchesQuery(d, query)).map((d) => {
        if (options.projection && options.projection.passwordHash === 0) {
          const { passwordHash: _, ...rest } = d;
          return rest;
        }
        return { ...d };
      });
      const cursor = {
        sort(spec) {
          const [[field, dir]] = Object.entries(spec);
          results.sort((a, b) => {
            const av = new Date(a[field]).getTime();
            const bv = new Date(b[field]).getTime();
            return dir === -1 ? bv - av : av - bv;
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
      const _id = new ObjectId();
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      docs[idx] = { ...docs[idx], ...(update.$set || {}) };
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
      for (let i = docs.length - 1; i >= 0; i--) {
        if (matchesQuery(docs[i], query)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}

describe('Cloudinary Media Lifecycle & Security', () => {
  let collections;
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-api-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-api-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    collections = new Map();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (!collections.has(name)) {
          collections.set(name, createInMemoryCollection());
        }
        return collections.get(name);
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
    global.fetch = originalFetch;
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

  function buildCloudinaryUrl(userId, purpose, assetKey, resourceType = 'image') {
    const ext = resourceType === 'video' ? 'mp4' : 'png';
    return `https://res.cloudinary.com/demo-cloud/${resourceType}/upload/v1700000000/linkora/users/${userId}/${purpose}/${assetKey}.${ext}`;
  }

  it('cleans up replaced avatar and cover assets while preserving new ones', async () => {
    const destroyCalls = [];
    global.fetch = async (url, init) => {
      destroyCalls.push({ url, body: init?.body });
      return { ok: true, status: 200, json: async () => ({ result: 'ok' }) };
    };

    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const sig1 = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'avatar', resourceType: 'image' },
    });
    const oldAvatarUrl = buildCloudinaryUrl(alice.user.id, 'avatar', sig1.body.publicId);

    const sig2 = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'avatar', resourceType: 'image' },
    });
    const newAvatarUrl = buildCloudinaryUrl(alice.user.id, 'avatar', sig2.body.publicId);

    await invokeApp(app, 'PATCH', `/api/profile/${alice.user.id}`, {
      headers: auth,
      body: { avatarUrl: oldAvatarUrl },
    });
    assert.equal(destroyCalls.length, 0);

    // Replace avatar -> oldAvatarUrl is destroyed
    await invokeApp(app, 'PATCH', `/api/profile/${alice.user.id}`, {
      headers: auth,
      body: { avatarUrl: newAvatarUrl },
    });
    assert.equal(destroyCalls.length, 1);
    assert.match(destroyCalls[0].body, new RegExp(sig1.body.publicId));
    assert.equal(collections.get('uploads').docs[0].status, 'deleted');
    assert.equal(collections.get('uploads').docs[1].status, 'signed');
  });

  it('cleans up post and story media on deletion and protects shared references', async () => {
    const destroyCalls = [];
    global.fetch = async (url, init) => {
      destroyCalls.push({ url, body: init?.body });
      return { ok: true, status: 200, json: async () => ({ result: 'ok' }) };
    };

    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const sigPost = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'post', resourceType: 'image' },
    });
    const sharedUrl = buildCloudinaryUrl(alice.user.id, 'post', sigPost.body.publicId);

    // Create two posts referencing the same Cloudinary URL
    const p1 = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: 'Post 1', media: { type: 'image', url: sharedUrl } },
    });
    const p2 = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: 'Post 2', media: { type: 'image', url: sharedUrl } },
    });

    // Deleting p1 must NOT destroy sharedUrl because p2 still references it
    const del1 = await invokeApp(app, 'DELETE', `/api/posts/${p1.body.post.id}`, {
      headers: auth,
    });
    assert.equal(del1.status, 200);
    assert.equal(destroyCalls.length, 0);

    // Direct upload deletion while p2 references it returns 409 Conflict
    const conflictDel = await invokeApp(
      app,
      'DELETE',
      `/api/uploads/${sigPost.body.uploadId}`,
      { headers: auth }
    );
    assert.equal(conflictDel.status, 409);

    // Deleting p2 now destroys sharedUrl
    const del2 = await invokeApp(app, 'DELETE', `/api/posts/${p2.body.post.id}`, {
      headers: auth,
    });
    assert.equal(del2.status, 200);
    assert.equal(destroyCalls.length, 1);

    // Story creation and deletion cleans up story media
    const sigStory = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'story', resourceType: 'video' },
    });
    const storyUrl = buildCloudinaryUrl(
      alice.user.id,
      'story',
      sigStory.body.publicId,
      'video'
    );
    const storyRes = await invokeApp(app, 'POST', '/api/stories', {
      headers: auth,
      body: { mediaType: 'video', mediaUrl: storyUrl },
    });
    const delStory = await invokeApp(
      app,
      'DELETE',
      `/api/stories/${storyRes.body.story.id}`,
      { headers: auth }
    );
    assert.equal(delStory.status, 200);
    assert.equal(destroyCalls.length, 2);
    assert.match(destroyCalls[1].url, /\/video\/destroy$/);
  });

  it('prevents cross-user and cross-purpose asset deletion', async () => {
    const destroyCalls = [];
    global.fetch = async (url, init) => {
      destroyCalls.push({ url, body: init?.body });
      return { ok: true, status: 200, json: async () => ({ result: 'ok' }) };
    };

    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const sigAlice = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { purpose: 'post', resourceType: 'image' },
    });
    const alicePostUrl = buildCloudinaryUrl(alice.user.id, 'post', sigAlice.body.publicId);

    // Bob cannot delete Alice's upload
    const bobDelUpload = await invokeApp(
      app,
      'DELETE',
      `/api/uploads/${sigAlice.body.uploadId}`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(bobDelUpload.status, 403);

    // If Bob somehow puts Alice's URL on his post and deletes it, cleanup is blocked
    const bobPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Spoofed media', media: { type: 'image', url: alicePostUrl } },
    });
    await invokeApp(app, 'DELETE', `/api/posts/${bobPost.body.post.id}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(destroyCalls.length, 0);

    // Cross-purpose: Alice uses a 'post' URL as her 'avatar' and replaces it -> must not delete 'post' asset
    await invokeApp(app, 'PATCH', `/api/profile/${alice.user.id}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { avatarUrl: alicePostUrl },
    });
    await invokeApp(app, 'PATCH', `/api/profile/${alice.user.id}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { avatarUrl: '' },
    });
    assert.equal(destroyCalls.length, 0);
  });

  it('tracks Cloudinary API failures, supports retry, and identifies orphaned uploads', async () => {
    let shouldFail = true;
    global.fetch = async () => {
      if (shouldFail) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: { message: 'Cloudinary outage' } }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ result: 'ok' }) };
    };

    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const sig1 = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'post', resourceType: 'image' },
    });
    const postUrl = buildCloudinaryUrl(alice.user.id, 'post', sig1.body.publicId);

    // Orphaned signed upload (unused) is reported
    const sigOrphan = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'avatar', resourceType: 'image' },
    });
    const orphansRes = await invokeApp(app, 'GET', '/api/uploads/orphans', {
      headers: auth,
    });
    assert.equal(orphansRes.status, 200);
    assert.equal(orphansRes.body.orphans.length, 2);

    // Create post with sig1, then delete post while Cloudinary is failing
    const postRes = await invokeApp(app, 'POST', '/api/posts', {
      headers: auth,
      body: { content: 'Will fail cleanup', media: { type: 'image', url: postUrl } },
    });
    const delPost = await invokeApp(app, 'DELETE', `/api/posts/${postRes.body.post.id}`, {
      headers: auth,
    });
    // Primary DB deletion still succeeds cleanly
    assert.equal(delPost.status, 200);

    const tracked = collections
      .get('uploads')
      .docs.find((d) => String(d._id) === sig1.body.uploadId);
    assert.equal(tracked.status, 'cleanup_failed');
    assert.equal(tracked.cleanupAttempts, 1);

    // Direct upload delete returns 502 while Cloudinary fails
    const directFail = await invokeApp(
      app,
      'DELETE',
      `/api/uploads/${sigOrphan.body.uploadId}`,
      { headers: auth }
    );
    assert.equal(directFail.status, 502);

    // Recover Cloudinary and retry failed cleanups
    shouldFail = false;
    const retryRes = await invokeApp(
      app,
      'POST',
      '/api/uploads/cleanup/retry',
      { headers: auth }
    );
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.results.length, 2);
    assert.equal(
      retryRes.body.results.every((r) => r.status === 'deleted'),
      true
    );
  });
});
