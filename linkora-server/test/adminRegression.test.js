const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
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
  if (condition instanceof RegExp) {
    return typeof value === 'string' && condition.test(value);
  }
  if (
    condition &&
    typeof condition === 'object' &&
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date) &&
    !Array.isArray(condition)
  ) {
    if ('$gte' in condition) {
      if (value === undefined || comparableValue(value) < comparableValue(condition.$gte)) {
        return false;
      }
    }
    if ('$lte' in condition) {
      if (value === undefined || comparableValue(value) > comparableValue(condition.$lte)) {
        return false;
      }
    }
    if ('$in' in condition) {
      const targets = condition.$in.map(String);
      if (Array.isArray(value)) return value.some((v) => targets.includes(String(v)));
      return targets.includes(String(value));
    }
    return true;
  }
  if (condition instanceof ObjectId || value instanceof ObjectId) {
    return String(value) === String(condition);
  }
  return comparableValue(value) === comparableValue(condition);
}

function matchesFilter(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!condition.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const value = getNested(doc, key);
    if (!matchesCondition(value, condition)) return false;
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!projection) return { ...doc };
  const entries = Object.entries(projection);
  const hasInclusion = entries.some(([, v]) => v === 1);
  if (hasInclusion) {
    const clone = { _id: doc._id };
    for (const [k, v] of entries) {
      if (v === 1 && k in doc) clone[k] = doc[k];
    }
    return clone;
  }
  const clone = { ...doc };
  for (const [k, v] of entries) {
    if (v === 0) delete clone[k];
  }
  return clone;
}

function createMemoryCollection(initialDocs = []) {
  const docs = initialDocs.map((d) => ({ ...d }));

  return {
    async createIndex() {
      return 'ok';
    },
    async findOne(filter = {}, options = {}) {
      const found = docs.find((d) => matchesFilter(d, filter));
      return found ? applyProjection(found, options.projection) : null;
    },
    find(filter = {}, options = {}) {
      let result = docs
        .filter((d) => matchesFilter(d, filter))
        .map((d) => applyProjection(d, options.projection));
      return {
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const va = comparableValue(getNested(a, field)) ?? 0;
              const vb = comparableValue(getNested(b, field)) ?? 0;
              if (va < vb) return dir === -1 ? 1 : -1;
              if (va > vb) return dir === -1 ? -1 : 1;
            }
            return 0;
          });
          return this;
        },
        skip(n) {
          result = result.slice(n);
          return this;
        },
        limit(n) {
          result = result.slice(0, n);
          return this;
        },
        async toArray() {
          return result;
        },
      };
    },
    async countDocuments(filter = {}) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
    async insertOne(doc) {
      const _id = doc._id || new ObjectId();
      const stored = { ...doc, _id };
      docs.push(stored);
      return { acknowledged: true, insertedId: _id };
    },
    async updateOne(filter, update, options = {}) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) {
        if (options.upsert) {
          const created = { ...(filter || {}), ...(update.$set || {}) };
          docs.push(created);
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0 };
      }
      const target = { ...docs[idx] };
      if (update.$set) Object.assign(target, update.$set);
      docs[idx] = target;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
    async deleteMany(filter) {
      let deletedCount = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesFilter(docs[i], filter)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}

function createMemoryDb(seed = {}) {
  const collections = new Map();
  for (const [name, docs] of Object.entries(seed)) {
    collections.set(name, createMemoryCollection(docs));
  }
  return {
    async command() {
      return { ok: 1 };
    },
    collection(name) {
      if (!collections.has(name)) {
        collections.set(name, createMemoryCollection());
      }
      return collections.get(name);
    },
  };
}

describe('Admin Integration & Security Regression Suite (Phase 8I)', () => {
  const originalEnv = { ...process.env };
  let db;
  let superAdmin;
  let suspendedAdmin;
  let alice;
  let bob;
  let post1;
  let post2;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-32-characters';

    const now = new Date();
    const passwordHash = await bcrypt.hash('Password123!', 4);

    superAdmin = {
      _id: new ObjectId(),
      name: 'Super Admin',
      email: 'super@linkora.test',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      createdAt: now,
    };
    suspendedAdmin = {
      _id: new ObjectId(),
      name: 'Suspended Admin',
      email: 'suspended-admin@linkora.test',
      passwordHash,
      role: 'admin',
      status: 'suspended',
      createdAt: now,
    };
    alice = {
      _id: new ObjectId(),
      name: 'Alice',
      email: 'alice@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: now,
    };
    bob = {
      _id: new ObjectId(),
      name: 'Bob',
      email: 'bob@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: now,
    };

    post1 = {
      _id: new ObjectId(),
      authorId: String(alice._id),
      content: 'Reported spam post',
      visibility: 'public',
      createdAt: now,
      updatedAt: now,
    };
    post2 = {
      _id: new ObjectId(),
      authorId: String(bob._id),
      content: 'Clean post',
      visibility: 'public',
      createdAt: now,
      updatedAt: now,
    };

    db = createMemoryDb({
      users: [superAdmin, suspendedAdmin, alice, bob],
      posts: [post1, post2],
      comments: [
        { _id: new ObjectId(), postId: String(post1._id), authorId: String(bob._id), content: 'Spam!', createdAt: now },
      ],
    });

    mock.method(MongoClient.prototype, 'connect', async function connect() {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => db);
    mock.method(MongoClient.prototype, 'close', async () => {});
    await mongo.connectToDatabase();
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('blocks suspended admin tokens on admin routes and during maintenance mode', async () => {
    const suspendedToken = signAccessToken(suspendedAdmin);
    const superToken = signAccessToken(superAdmin);

    const adminRes = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${suspendedToken}` },
    });
    assert.equal(adminRes.status, 403);

    await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { maintenanceMode: true },
    });

    const feedBlocked = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { authorization: `Bearer ${suspendedToken}` },
    });
    assert.equal(feedBlocked.status, 503);

    const healthTrailingSlash = await invokeApp(app, 'GET', '/health/');
    assert.equal(healthTrailingSlash.status, 200);
  });

  it('rejects empty nested announcement and limits objects on PATCH /api/admin/settings', async () => {
    const superToken = signAccessToken(superAdmin);

    const emptyAnn = await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { announcement: {} },
    });
    assert.equal(emptyAnn.status, 400);

    const emptyLimits = await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { limits: {} },
    });
    assert.equal(emptyLimits.status, 400);
  });

  it('runs cross-module workflow: report -> resolve -> delete post -> analytics & audit logs reflect changes', async () => {
    const bobToken = signAccessToken(bob);
    const superToken = signAccessToken(superAdmin);

    // 1. Bob reports Alice's post
    const reportRes = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${bobToken}` },
      body: {
        targetType: 'post',
        targetId: String(post1._id),
        reason: 'spam',
      },
    });
    assert.equal(reportRes.status, 201);
    const reportId = reportRes.body.report.id;

    // 2. Super admin resolves report
    const resolveRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/reports/${reportId}/resolve`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { resolutionNote: 'Confirmed spam' },
      }
    );
    assert.equal(resolveRes.status, 200);

    // 3. Super admin deletes reported post
    const delPostRes = await invokeApp(
      app,
      'DELETE',
      `/api/admin/posts/${post1._id}`,
      { headers: { authorization: `Bearer ${superToken}` } }
    );
    assert.equal(delPostRes.status, 200);

    // 4. Analytics reflects 1 remaining post and 0 remaining comments
    const analyticsRes = await invokeApp(
      app,
      'GET',
      '/api/admin/analytics?period=7d',
      { headers: { authorization: `Bearer ${superToken}` } }
    );
    assert.equal(analyticsRes.status, 200);
    assert.equal(analyticsRes.body.overview.totalPosts, 1);
    assert.equal(analyticsRes.body.overview.totalComments, 0);

    // 5. Audit logs contain both report.resolve and post.delete
    const logsRes = await invokeApp(app, 'GET', '/api/admin/audit-logs', {
      headers: { authorization: `Bearer ${superToken}` },
    });
    assert.equal(logsRes.status, 200);
    const actions = logsRes.body.logs.map((l) => l.action);
    assert.ok(actions.includes('report.resolve'));
    assert.ok(actions.includes('post.delete'));
  });

  it('immediately revokes previously issued access tokens for suspended and deleted regular users while allowing active users', async () => {
    const aliceToken = signAccessToken(alice);
    const bobToken = signAccessToken(bob);
    const superToken = signAccessToken(superAdmin);

    // 1. Active user can access /api/auth/me and /api/posts/feed
    const activeFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(activeFeed.status, 200);

    // 2. Super admin suspends Alice -> Alice's existing accessToken is immediately rejected (403)
    const suspendRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${alice._id}/suspend`,
      { headers: { authorization: `Bearer ${superToken}` } }
    );
    assert.equal(suspendRes.status, 200);

    const suspendedFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(suspendedFeed.status, 403);

    const suspendedMe = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(suspendedMe.status, 403);

    // 3. Super admin deletes Bob -> Bob's existing accessToken is immediately rejected (401)
    const delBob = await invokeApp(
      app,
      'DELETE',
      `/api/admin/users/${bob._id}`,
      { headers: { authorization: `Bearer ${superToken}` } }
    );
    assert.equal(delBob.status, 200);

    const deletedMe = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { authorization: `Bearer ${bobToken}` },
    });
    assert.equal(deletedMe.status, 401);
  });

  it('immediately enforces live role changes for existing access tokens', async () => {
    const aliceToken = signAccessToken(alice);
    const superToken = signAccessToken(superAdmin);

    // Alice initially denied
    const initialAdmin = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(initialAdmin.status, 403);

    // Promote Alice to admin -> existing token now grants access
    const promote = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${alice._id}/role`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { role: 'admin' },
      }
    );
    assert.equal(promote.status, 200);

    const promotedAdmin = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(promotedAdmin.status, 200);

    // Demote Alice back to user -> existing token immediately denied again
    const demote = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${alice._id}/role`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { role: 'user' },
      }
    );
    assert.equal(demote.status, 200);

    const demotedAdmin = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(demotedAdmin.status, 403);
  });
});
