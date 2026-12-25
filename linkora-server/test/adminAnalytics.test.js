const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const mongo = require('../db/mongo');
const { signAccessToken } = require('../utils/jwt');
const { signAdminAccessToken } = require('../utils/adminJwt');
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
      const targets = condition.$in.map((x) => String(x));
      if (Array.isArray(value)) {
        return value.some((v) => targets.includes(String(v)));
      }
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
      const result = docs
        .filter((d) => matchesFilter(d, filter))
        .map((d) => applyProjection(d, options.projection));
      return {
        async toArray() {
          return result;
        },
      };
    },
    async countDocuments(filter = {}) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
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

describe('Admin Analytics & Platform Insights API (Phase 8E)', () => {
  const originalEnv = { ...process.env };
  let db;
  let adminUser;
  let regularUser;
  let secondUser;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-32-characters';

    const now = new Date();
    const daysAgo = (n) => new Date(now.getTime() - n * 86400000);
    const passwordHash = await bcrypt.hash('Password123!', 4);

    adminUser = {
      _id: new ObjectId(),
      name: 'Analytics Admin',
      email: 'admin@linkora.test',
      passwordHash,
      role: 'admin',
      status: 'active',
      createdAt: daysAgo(12),
    };
    regularUser = {
      _id: new ObjectId(),
      name: 'Alice Creator',
      email: 'alice@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: daysAgo(2),
    };
    secondUser = {
      _id: new ObjectId(),
      name: 'Bob Suspended',
      email: 'bob@linkora.test',
      passwordHash,
      role: 'user',
      status: 'suspended',
      createdAt: daysAgo(2),
    };

    const groupPublicId = new ObjectId();
    const groupPrivateId = new ObjectId();

    db = createMemoryDb({
      adminAccounts: [adminUser],
      users: [adminUser, regularUser, secondUser],
      posts: [
        { _id: new ObjectId(), authorId: String(regularUser._id), content: 'P1', createdAt: daysAgo(1) },
        { _id: new ObjectId(), authorId: String(regularUser._id), content: 'P2', createdAt: daysAgo(2) },
        { _id: new ObjectId(), authorId: String(secondUser._id), content: 'P3', createdAt: daysAgo(20) },
      ],
      comments: [
        { _id: new ObjectId(), authorId: String(regularUser._id), postId: 'p1', content: 'C1', createdAt: daysAgo(1) },
      ],
      reactions: [
        { _id: new ObjectId(), userId: String(secondUser._id), postId: 'p1', type: 'like', createdAt: daysAgo(1) },
        { _id: new ObjectId(), userId: String(adminUser._id), postId: 'p1', type: 'love', createdAt: daysAgo(1) },
      ],
      groups: [
        { _id: groupPublicId, name: 'Public Builders', privacy: 'public', creatorId: String(regularUser._id), createdAt: daysAgo(3) },
        { _id: groupPrivateId, name: 'Private Club', privacy: 'private', creatorId: String(adminUser._id), createdAt: daysAgo(25) },
      ],
      groupMembers: [
        { _id: new ObjectId(), groupId: String(groupPublicId), userId: String(regularUser._id), status: 'approved', createdAt: daysAgo(3) },
        { _id: new ObjectId(), groupId: String(groupPublicId), userId: String(adminUser._id), status: 'approved', createdAt: daysAgo(2) },
        { _id: new ObjectId(), groupId: String(groupPrivateId), userId: String(adminUser._id), status: 'approved', createdAt: daysAgo(25) },
      ],
      messages: [
        { _id: new ObjectId(), conversationId: 'c1', senderId: String(regularUser._id), content: 'Hi', createdAt: daysAgo(1) },
      ],
      conversations: [
        { _id: new ObjectId(), type: 'direct', createdAt: daysAgo(5), updatedAt: daysAgo(1) },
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

  it('enforces admin authorization on GET /api/admin/analytics', async () => {
    const unauth = await invokeApp(app, 'GET', '/api/admin/analytics');
    assert.equal(unauth.status, 401);

    const userToken = signAccessToken(regularUser);
    const forbidden = await invokeApp(app, 'GET', '/api/admin/analytics', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(forbidden.status, 401);
  });

  it('rejects invalid periods and invalid custom date ranges', async () => {
    const adminToken = signAdminAccessToken(adminUser);

    for (const query of [
      '?period=999d',
      '?startDate=2026-12-01',
      '?startDate=not-a-date&endDate=2026-12-10',
      '?startDate=2026-12-20&endDate=2026-12-01',
      '?startDate=2020-01-01&endDate=2026-12-01',
    ]) {
      const res = await invokeApp(app, 'GET', `/api/admin/analytics${query}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(res.status, 400, `Expected 400 for ${query}`);
    }
  });

  it('returns default 30d analytics with accurate user, content, engagement, group, and timeSeries sections without exposing private fields', async () => {
    const adminToken = signAdminAccessToken(adminUser);
    const res = await invokeApp(app, 'GET', '/api/admin/analytics', {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.period.key, '30d');
    assert.equal(res.body.period.days, 30);

    assert.equal(res.body.overview.totalUsers, 3);
    assert.equal(res.body.overview.activeUsers, 2);
    assert.equal(res.body.overview.suspendedUsers, 1);
    assert.equal(res.body.overview.totalPosts, 3);
    assert.equal(res.body.overview.totalComments, 1);
    assert.equal(res.body.overview.totalReactions, 2);
    assert.equal(res.body.overview.totalGroups, 2);
    assert.equal(res.body.overview.totalMessages, 1);

    assert.equal(res.body.users.newInPeriod, 3);
    assert.equal(res.body.users.dailyTrend.length, 30);
    assert.ok(res.body.users.weeklyTrend.length >= 4);
    assert.ok(res.body.users.monthlyTrend.length >= 1);

    assert.equal(res.body.groups.publicCount, 1);
    assert.equal(res.body.groups.privateCount, 1);
    assert.equal(res.body.groups.newInPeriod, 2);
    assert.equal(res.body.groups.newMembershipsInPeriod, 3);

    assert.equal(res.body.engagement.mostActiveUsers[0].id, String(regularUser._id));
    assert.equal(res.body.engagement.mostActiveUsers[0].totalActivity, 3);
    assert.equal(res.body.engagement.mostActiveUsers[0].email, undefined);
    assert.equal(res.body.engagement.mostActiveUsers[0].passwordHash, undefined);
    assert.equal(res.body.engagement.mostActiveGroups[0].name, 'Public Builders');
    assert.equal(res.body.engagement.mostActiveGroups[0].memberCount, 2);
    assert.equal(res.body.timeSeries.length, 30);
  });

  it('calculates growth percentage and custom date ranges accurately', async () => {
    const adminToken = signAdminAccessToken(adminUser);

    // 7d period: 2 users created 2 days ago vs 1 admin created 12 days ago (in prev 7d: 8..14 days ago) => +100%
    const res7d = await invokeApp(app, 'GET', '/api/admin/analytics?period=7d', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res7d.status, 200);
    assert.equal(res7d.body.users.newInPeriod, 2);
    assert.equal(res7d.body.users.previousPeriodNew, 1);
    assert.equal(res7d.body.users.growthPercent, 100);

    const today = new Date().toISOString().slice(0, 10);
    const customRes = await invokeApp(
      app,
      'GET',
      `/api/admin/analytics?startDate=${today}&endDate=${today}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(customRes.status, 200);
    assert.equal(customRes.body.period.isCustom, true);
    assert.equal(customRes.body.period.days, 1);
    assert.equal(customRes.body.timeSeries.length, 1);
  });

  it('handles empty content/group collections gracefully', async () => {
    const emptyDb = createMemoryDb({
      adminAccounts: [adminUser],
      users: [adminUser],
    });
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    mock.method(MongoClient.prototype, 'connect', async function connect() {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => emptyDb);
    mock.method(MongoClient.prototype, 'close', async () => {});
    await mongo.connectToDatabase();

    const adminToken = signAdminAccessToken(adminUser);
    const res = await invokeApp(app, 'GET', '/api/admin/analytics?period=7d', {
      headers: { authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.overview.totalPosts, 0);
    assert.equal(res.body.engagement.averageReactionsPerPost, 0);
    assert.equal(res.body.engagement.averageCommentsPerPost, 0);
    assert.deepEqual(res.body.engagement.mostActiveUsers, []);
    assert.deepEqual(res.body.engagement.mostActiveGroups, []);
  });
});
