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

function matchesFilter(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!condition.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const value = getNested(doc, key);
    if (condition instanceof ObjectId || value instanceof ObjectId) {
      if (String(value) !== String(condition)) return false;
      continue;
    }
    if (
      condition &&
      typeof condition === 'object' &&
      '$in' in condition
    ) {
      const targets = condition.$in.map(String);
      if (!targets.includes(String(value))) return false;
      continue;
    }
    if (value !== condition) return false;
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
        sort() {
          return this;
        },
        skip() {
          return this;
        },
        limit() {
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

describe('Admin Platform Settings & Configuration API (Phase 8G)', () => {
  const originalEnv = { ...process.env };
  let db;
  let superAdminUser;
  let adminUser;
  let regularUser;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-32-characters';
    process.env.CRON_SECRET = 'test-cron-secret';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';

    const now = new Date();
    const passwordHash = await bcrypt.hash('Password123!', 4);

    superAdminUser = {
      _id: new ObjectId(),
      name: 'Super Admin',
      email: 'super@linkora.test',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      createdAt: now,
    };
    adminUser = {
      _id: new ObjectId(),
      name: 'Platform Admin',
      email: 'admin@linkora.test',
      passwordHash,
      role: 'admin',
      status: 'active',
      createdAt: now,
    };
    regularUser = {
      _id: new ObjectId(),
      name: 'Regular User',
      email: 'user@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: now,
    };

    db = createMemoryDb({
      adminAccounts: [superAdminUser, adminUser],
      users: [regularUser],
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

  it('enforces admin authorization and returns defaults without secrets', async () => {
    const unauth = await invokeApp(app, 'GET', '/api/admin/settings');
    assert.equal(unauth.status, 401);

    const userToken = signAccessToken(regularUser);
    const forbidden = await invokeApp(app, 'GET', '/api/admin/settings', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(forbidden.status, 401);

    const adminToken = signAdminAccessToken(adminUser);
    const res = await invokeApp(app, 'GET', '/api/admin/settings', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.settings.platformName, 'Linkora');
    assert.equal(res.body.settings.registrationEnabled, true);
    assert.equal(res.body.settings.maintenanceMode, false);
    assert.equal(res.body.settings.limits.maxPostLength, 2000);
    assert.equal(res.body.settings.limits.maxUploadSizeMb, 10);

    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes('test-access-secret'));
    assert.ok(!serialized.includes('demo-secret'));
    assert.ok(!serialized.includes('mongodb://'));
  });

  it('validates settings inputs and restricts sensitive settings to super_admin', async () => {
    const adminToken = signAdminAccessToken(adminUser);
    const superToken = signAdminAccessToken(superAdminUser);

    // Unknown field rejected
    const unknownRes = await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { jwtSecret: 'hack' },
    });
    assert.equal(unknownRes.status, 400);

    // Ordinary admin cannot modify maintenanceMode, registrationEnabled, or limits
    for (const sensitiveBody of [
      { maintenanceMode: true },
      { registrationEnabled: false },
      { limits: { maxPostLength: 500 } },
    ]) {
      const denied = await invokeApp(app, 'PATCH', '/api/admin/settings', {
        headers: { authorization: `Bearer ${adminToken}` },
        body: sensitiveBody,
      });
      assert.equal(denied.status, 403);
    }

    // Ordinary admin CAN update branding and announcement
    const brandingRes = await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        platformName: 'Linkora Pro',
        announcement: {
          enabled: true,
          title: 'Welcome',
          message: 'Scheduled update tonight',
        },
        defaultPostVisibility: 'friends',
      },
    });
    assert.equal(brandingRes.status, 200);
    assert.equal(brandingRes.body.settings.platformName, 'Linkora Pro');
    assert.equal(brandingRes.body.settings.announcement.enabled, true);
    assert.equal(brandingRes.body.settings.defaultPostVisibility, 'friends');

    // Audit log recorded
    const logs = await db
      .collection('adminAuditLogs')
      .find({ action: 'settings.update' })
      .toArray();
    assert.equal(logs.length, 1);
    assert.deepEqual(logs[0].metadata.changedFields, [
      'platformName',
      'defaultPostVisibility',
      'announcement',
    ]);
  });

  it('enforces registrationEnabled setting on POST /api/auth/register', async () => {
    const superToken = signAdminAccessToken(superAdminUser);

    const disableRes = await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { registrationEnabled: false },
    });
    assert.equal(disableRes.status, 200);

    const blockedReg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        name: 'Blocked User',
        email: 'blocked@linkora.test',
        password: 'Password123!',
      },
    });
    assert.equal(blockedReg.status, 403);
    assert.match(blockedReg.body.error, /disabled/i);

    // Re-enable registration
    await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { registrationEnabled: true },
    });

    const allowedReg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        name: 'Allowed User',
        email: 'allowed@linkora.test',
        password: 'Password123!',
      },
    });
    assert.equal(allowedReg.status, 201);
  });

  it('enforces maintenance mode for regular users while preserving health, cron, and admin access', async () => {
    const superToken = signAdminAccessToken(superAdminUser);
    const adminToken = signAdminAccessToken(adminUser);
    const userToken = signAccessToken(regularUser);

    await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: { maintenanceMode: true },
    });

    // Regular user blocked on social APIs
    const userFeed = await invokeApp(app, 'GET', '/api/posts/feed', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(userFeed.status, 503);
    assert.equal(userFeed.body.maintenanceMode, true);

    // Health check still works
    const health = await invokeApp(app, 'GET', '/health');
    assert.equal(health.status, 200);

    // Cron still works
    const cronRes = await invokeApp(app, 'GET', '/api/internal/cron/media-cleanup', {
      headers: { authorization: 'Bearer test-cron-secret' },
    });
    assert.equal(cronRes.status, 200);

    // Admin APIs still work
    const adminSettings = await invokeApp(app, 'GET', '/api/admin/settings', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminSettings.status, 200);
  });

  it('applies configured post length, default visibility, and upload size limits', async () => {
    const superToken = signAdminAccessToken(superAdminUser);
    const userToken = signAccessToken(regularUser);

    await invokeApp(app, 'PATCH', '/api/admin/settings', {
      headers: { authorization: `Bearer ${superToken}` },
      body: {
        defaultPostVisibility: 'friends',
        limits: { maxPostLength: 100, maxUploadSizeMb: 2 },
      },
    });

    const tooLongPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: { authorization: `Bearer ${userToken}` },
      body: { content: 'a'.repeat(120) },
    });
    assert.equal(tooLongPost.status, 400);

    const validPost = await invokeApp(app, 'POST', '/api/posts', {
      headers: { authorization: `Bearer ${userToken}` },
      body: { content: 'Short post using default visibility' },
    });
    assert.equal(validPost.status, 201);
    assert.equal(validPost.body.post.visibility, 'friends');

    const oversizedUpload = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { authorization: `Bearer ${userToken}` },
      body: {
        purpose: 'post',
        resourceType: 'image',
        fileSizeBytes: 3 * 1024 * 1024,
      },
    });
    assert.equal(oversizedUpload.status, 400);
  });
});
