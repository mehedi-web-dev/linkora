const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const mongo = require('../db/mongo');
const {
  REFRESH_COOKIE_NAME,
  signAccessToken,
  signRefreshToken,
} = require('../utils/jwt');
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
    if ('$exists' in condition) {
      const exists = value !== undefined;
      if (exists !== Boolean(condition.$exists)) return false;
    }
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
      const targets = condition.$in.map((x) => String(x));
      if (Array.isArray(value)) {
        return value.some((v) => targets.includes(String(v)));
      }
      return targets.includes(String(value));
    }
    return true;
  }

  if (Array.isArray(value)) {
    return value.some((item) => String(item) === String(condition));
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
    if (key === '$and') {
      if (!condition.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const value = getNested(doc, key);
    if (!matchesCondition(value, condition)) return false;
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!projection) return { ...doc };
  const clone = { ...doc };
  for (const [k, v] of Object.entries(projection)) {
    if (v === 0) {
      delete clone[k];
    }
  }
  return clone;
}

function createMemoryCollection(initialDocs = []) {
  const docs = initialDocs.map((d) => ({ ...d }));

  return {
    _docs: docs,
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
      let skipCount = 0;
      let limitCount = Infinity;

      const cursor = {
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
          return cursor;
        },
        skip(n) {
          skipCount = n;
          return cursor;
        },
        limit(n) {
          limitCount = n;
          return cursor;
        },
        async toArray() {
          return result.slice(skipCount, skipCount + limitCount);
        },
      };
      return cursor;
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
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const target = { ...docs[idx] };
      if (update.$set) {
        Object.assign(target, update.$set);
      }
      if (update.$unset) {
        for (const key of Object.keys(update.$unset)) {
          delete target[key];
        }
      }
      docs[idx] = target;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(filter, update) {
      let modifiedCount = 0;
      for (let i = 0; i < docs.length; i += 1) {
        if (matchesFilter(docs[i], filter)) {
          const target = { ...docs[i] };
          if (update.$set) Object.assign(target, update.$set);
          if (update.$pull) {
            for (const [field, val] of Object.entries(update.$pull)) {
              if (Array.isArray(target[field])) {
                target[field] = target[field].filter((x) => String(x) !== String(val));
              }
            }
          }
          docs[i] = target;
          modifiedCount += 1;
        }
      }
      return { matchedCount: modifiedCount, modifiedCount };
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

describe('Admin System & RBAC', () => {
  const originalEnv = { ...process.env };
  let db;
  let superAdminUser;
  let adminUser;
  let regularUser;
  let secondUser;
  let suspendedUser;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-32-characters';

    const now = new Date();
    const passwordHash = await bcrypt.hash('Password123!', 4);

    superAdminUser = {
      _id: new ObjectId(),
      name: 'Super Admin',
      email: 'super@linkora.test',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      createdAt: new Date(now.getTime() - 2 * 86400000),
    };
    adminUser = {
      _id: new ObjectId(),
      name: 'Platform Admin',
      email: 'admin@linkora.test',
      passwordHash,
      role: 'admin',
      status: 'active',
      createdAt: new Date(now.getTime() - 3 * 86400000),
    };
    regularUser = {
      _id: new ObjectId(),
      name: 'Alice Regular',
      email: 'alice@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: new Date(now.getTime() - 1 * 86400000),
    };
    secondUser = {
      _id: new ObjectId(),
      name: 'Bob Member',
      email: 'bob@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: new Date(now.getTime() - 10 * 86400000),
    };
    suspendedUser = {
      _id: new ObjectId(),
      name: 'Suspended Carol',
      email: 'carol@linkora.test',
      passwordHash,
      role: 'user',
      status: 'suspended',
      createdAt: new Date(now.getTime() - 20 * 86400000),
    };

    db = createMemoryDb({
      users: [superAdminUser, adminUser, regularUser, secondUser, suspendedUser],
      posts: [
        { _id: new ObjectId(), authorId: regularUser._id, content: 'Hello', createdAt: now },
        { _id: new ObjectId(), authorId: secondUser._id, content: 'World', createdAt: new Date(now.getTime() - 15 * 86400000) },
      ],
      comments: [
        { _id: new ObjectId(), authorId: regularUser._id, content: 'Nice!', createdAt: now },
      ],
      groups: [
        { _id: new ObjectId(), name: 'Devs', creatorId: regularUser._id, createdAt: now },
      ],
      messages: [
        { _id: new ObjectId(), senderId: regularUser._id, content: 'Hi Bob', createdAt: now },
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

  it('defaults new registrations to role user and status active, ignoring client role/status', async () => {
    const res = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        name: 'Hacker',
        email: 'hacker@linkora.test',
        password: 'Password123!',
        role: 'super_admin',
        status: 'suspended',
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'user');
    assert.equal(res.body.user.status, 'active');
  });

  it('rejects suspended users on login and refresh', async () => {
    const loginRes = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: suspendedUser.email, password: 'Password123!' },
    });
    assert.equal(loginRes.status, 403);
    assert.match(loginRes.body.error, /suspended/i);

    const refreshToken = signRefreshToken(suspendedUser);
    const refreshRes = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { cookie: `${REFRESH_COOKIE_NAME}=${refreshToken}` },
    });
    assert.equal(refreshRes.status, 403);
  });

  it('enforces authentication and RBAC on admin endpoints', async () => {
    const unauth = await invokeApp(app, 'GET', '/api/admin/dashboard/stats');
    assert.equal(unauth.status, 401);

    const userToken = signAccessToken(regularUser);
    const forbidden = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(forbidden.status, 403);

    const adminToken = signAccessToken(adminUser);
    const allowed = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(allowed.status, 200);
  });

  it('returns accurate dashboard statistics and growth metrics without password hashes', async () => {
    const adminToken = signAccessToken(adminUser);
    const res = await invokeApp(app, 'GET', '/api/admin/dashboard/stats', {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.stats.totalUsers, 5);
    assert.equal(res.body.stats.activeUsers, 4);
    assert.equal(res.body.stats.suspendedUsers, 1);
    assert.equal(res.body.stats.totalPosts, 2);
    assert.equal(res.body.stats.totalComments, 1);
    assert.equal(res.body.stats.totalGroups, 1);
    assert.equal(res.body.stats.totalMessages, 1);
    assert.equal(res.body.growth.newUsersLast7Days, 3);
    assert.equal(res.body.growth.newUsersLast30Days, 5);
    assert.equal(res.body.growth.newPostsLast7Days, 1);
    assert.ok(Array.isArray(res.body.growth.dailyRegistrations));
    assert.equal(res.body.recentRegistrations.length, 5);
    for (const u of res.body.recentRegistrations) {
      assert.equal(u.passwordHash, undefined);
    }
  });

  it('lists, searches, filters, and inspects users with pagination', async () => {
    const adminToken = signAccessToken(adminUser);

    const searchRes = await invokeApp(
      app,
      'GET',
      '/api/admin/users?search=alice&page=1&limit=10',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.users.length, 1);
    assert.equal(searchRes.body.users[0].email, 'alice@linkora.test');
    assert.equal(searchRes.body.users[0].passwordHash, undefined);
    assert.equal(searchRes.body.pagination.total, 1);

    const statusRes = await invokeApp(
      app,
      'GET',
      '/api/admin/users?status=suspended',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.users.length, 1);
    assert.equal(statusRes.body.users[0].email, 'carol@linkora.test');

    const detailRes = await invokeApp(
      app,
      'GET',
      `/api/admin/users/${regularUser._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.user.id, String(regularUser._id));
    assert.equal(detailRes.body.user.passwordHash, undefined);
  });

  it('suspends and reactivates users, protects super_admin and self, and logs audit events', async () => {
    const adminToken = signAccessToken(adminUser);

    const selfSuspend = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${adminUser._id}/suspend`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(selfSuspend.status, 400);

    const superSuspend = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${superAdminUser._id}/suspend`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(superSuspend.status, 403);

    const suspendRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/suspend`,
      {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { reason: 'Policy violation' },
      }
    );
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.body.user.status, 'suspended');

    const reactivateRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/reactivate`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(reactivateRes.status, 200);
    assert.equal(reactivateRes.body.user.status, 'active');

    const logsRes = await invokeApp(app, 'GET', '/api/admin/audit-logs', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(logsRes.status, 200);
    assert.equal(logsRes.body.logs.length, 2);
    const suspendLog = logsRes.body.logs.find((l) => l.action === 'user.suspend');
    const reactivateLog = logsRes.body.logs.find(
      (l) => l.action === 'user.reactivate'
    );
    assert.ok(suspendLog);
    assert.ok(reactivateLog);
    assert.equal(suspendLog.metadata.reason, 'Policy violation');
  });

  it('allows only super_admin to grant/revoke admin role and protects super_admin accounts', async () => {
    const adminToken = signAccessToken(adminUser);
    const superToken = signAccessToken(superAdminUser);

    const adminAttempt = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/role`,
      {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { role: 'admin' },
      }
    );
    assert.equal(adminAttempt.status, 403);

    const promoteRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/role`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { role: 'admin' },
      }
    );
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.body.user.role, 'admin');

    const invalidRole = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/role`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { role: 'super_admin' },
      }
    );
    assert.equal(invalidRole.status, 400);

    const demoteRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/users/${regularUser._id}/role`,
      {
        headers: { authorization: `Bearer ${superToken}` },
        body: { role: 'user' },
      }
    );
    assert.equal(demoteRes.status, 200);
    assert.equal(demoteRes.body.user.role, 'user');
  });

  it('deletes user accounts safely via accountDeletion and protects super_admin and self', async () => {
    const adminToken = signAccessToken(adminUser);

    const selfDelete = await invokeApp(
      app,
      'DELETE',
      `/api/admin/users/${adminUser._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(selfDelete.status, 400);

    const superDelete = await invokeApp(
      app,
      'DELETE',
      `/api/admin/users/${superAdminUser._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(superDelete.status, 403);

    const deleteRes = await invokeApp(
      app,
      'DELETE',
      `/api/admin/users/${regularUser._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.message, 'User account permanently deleted');

    const deletedLookup = await invokeApp(
      app,
      'GET',
      `/api/admin/users/${regularUser._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(deletedLookup.status, 404);

    const logsRes = await invokeApp(
      app,
      'GET',
      '/api/admin/audit-logs?action=user.delete',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(logsRes.status, 200);
    assert.equal(logsRes.body.logs.length, 1);
    assert.equal(logsRes.body.logs[0].targetId, String(regularUser._id));
  });
});
