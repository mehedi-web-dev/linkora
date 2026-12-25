const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const mongo = require('../db/mongo');
const { signAccessToken } = require('../utils/jwt');
const {
  ADMIN_REFRESH_COOKIE_NAME,
  signAdminAccessToken,
  signAdminRefreshToken,
} = require('../utils/adminJwt');
const { resetAdminLoginRateLimit } = require('../routes/adminAuth');
const { provisionInitialSuperAdmin } = require('../scripts/provisionSuperAdmin');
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

function matchesFilter(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    const value = doc[key];
    if (condition instanceof ObjectId || value instanceof ObjectId) {
      if (String(value) !== String(condition)) return false;
      continue;
    }
    if (value !== condition) return false;
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!projection) return { ...doc };
  const clone = { ...doc };
  for (const [k, v] of Object.entries(projection)) {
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

describe('Separate Admin Authentication System (Phase 8K)', () => {
  const originalEnv = { ...process.env };
  let db;
  let superAdmin;
  let ordinaryAdmin;
  let suspendedAdmin;
  let regularUser;

  beforeEach(async () => {
    resetAdminLoginRateLimit();
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'user-access-secret-32-chars-minimum';
    process.env.JWT_REFRESH_SECRET = 'user-refresh-secret-32-chars-minimum';
    process.env.ADMIN_JWT_ACCESS_SECRET = 'admin-access-secret-32-chars-minimum';
    process.env.ADMIN_JWT_REFRESH_SECRET = 'admin-refresh-secret-32-chars-minimum';

    const now = new Date();
    const passwordHash = await bcrypt.hash('AdminPass123!', 4);

    superAdmin = {
      _id: new ObjectId(),
      name: 'Root Super Admin',
      email: 'super@admin.linkora.test',
      passwordHash,
      role: 'super_admin',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    ordinaryAdmin = {
      _id: new ObjectId(),
      name: 'Mod Admin',
      email: 'mod@admin.linkora.test',
      passwordHash,
      role: 'admin',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    suspendedAdmin = {
      _id: new ObjectId(),
      name: 'Suspended Admin',
      email: 'suspended@admin.linkora.test',
      passwordHash,
      role: 'admin',
      status: 'suspended',
      createdAt: now,
      updatedAt: now,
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
      adminAccounts: [superAdmin, ordinaryAdmin, suspendedAdmin],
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
    resetAdminLoginRateLimit();
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('authenticates admin and super_admin via /api/admin/auth/login with HttpOnly cookie and rejects regular users', async () => {
    const loginRes = await invokeApp(app, 'POST', '/api/admin/auth/login', {
      body: { email: ordinaryAdmin.email, password: 'AdminPass123!' },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.admin.email, ordinaryAdmin.email);
    assert.equal(loginRes.body.admin.role, 'admin');
    assert.equal(loginRes.body.admin.passwordHash, undefined);
    assert.ok(loginRes.body.accessToken);
    const setCookie = String(loginRes.headers['set-cookie'] || '');
    assert.ok(setCookie.includes(`${ADMIN_REFRESH_COOKIE_NAME}=`));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('Path=/api/admin/auth'));

    // Regular user cannot sign in via admin login
    const userAttempt = await invokeApp(app, 'POST', '/api/admin/auth/login', {
      body: { email: regularUser.email, password: 'AdminPass123!' },
    });
    assert.equal(userAttempt.status, 401);

    // Admin account cannot sign in via regular user login
    const adminOnUserLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: superAdmin.email, password: 'AdminPass123!' },
    });
    assert.equal(adminOnUserLogin.status, 401);
  });

  it('enforces strict cross-token isolation between admin and regular user JWTs', async () => {
    const userToken = signAccessToken(regularUser);
    const adminToken = signAdminAccessToken(ordinaryAdmin);

    const userOnAdminMe = await invokeApp(app, 'GET', '/api/admin/auth/me', {
      headers: { authorization: `Bearer ${userToken}` },
    });
    assert.equal(userOnAdminMe.status, 401);

    const adminOnUserMe = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminOnUserMe.status, 401);

    const validAdminMe = await invokeApp(app, 'GET', '/api/admin/auth/me', {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(validAdminMe.status, 200);
    assert.equal(validAdminMe.body.admin.email, ordinaryAdmin.email);
  });

  it('immediately revokes suspended and deleted admin tokens and rejects suspended refresh/login', async () => {
    const suspendedLogin = await invokeApp(app, 'POST', '/api/admin/auth/login', {
      body: { email: suspendedAdmin.email, password: 'AdminPass123!' },
    });
    assert.equal(suspendedLogin.status, 403);

    const suspendedAccess = signAdminAccessToken(suspendedAdmin);
    const suspendedMe = await invokeApp(app, 'GET', '/api/admin/auth/me', {
      headers: { authorization: `Bearer ${suspendedAccess}` },
    });
    assert.equal(suspendedMe.status, 403);

    const suspendedRefresh = signAdminRefreshToken(suspendedAdmin);
    const suspendedRefreshRes = await invokeApp(app, 'POST', '/api/admin/auth/refresh', {
      headers: { cookie: `${ADMIN_REFRESH_COOKIE_NAME}=${suspendedRefresh}` },
    });
    assert.equal(suspendedRefreshRes.status, 403);

    // Delete ordinaryAdmin -> existing access & refresh tokens immediately rejected
    const adminAccess = signAdminAccessToken(ordinaryAdmin);
    const adminRefresh = signAdminRefreshToken(ordinaryAdmin);
    await db.collection('adminAccounts').deleteOne({ _id: ordinaryAdmin._id });

    const deletedMe = await invokeApp(app, 'GET', '/api/admin/auth/me', {
      headers: { authorization: `Bearer ${adminAccess}` },
    });
    assert.equal(deletedMe.status, 401);

    const deletedRefresh = await invokeApp(app, 'POST', '/api/admin/auth/refresh', {
      headers: { cookie: `${ADMIN_REFRESH_COOKIE_NAME}=${adminRefresh}` },
    });
    assert.equal(deletedRefresh.status, 401);
  });

  it('refreshes active admin tokens and clears adminRefreshToken on logout', async () => {
    const refreshToken = signAdminRefreshToken(superAdmin);
    const refreshRes = await invokeApp(app, 'POST', '/api/admin/auth/refresh', {
      headers: { cookie: `${ADMIN_REFRESH_COOKIE_NAME}=${refreshToken}` },
    });
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.body.accessToken);

    const logoutRes = await invokeApp(app, 'POST', '/api/admin/auth/logout');
    assert.equal(logoutRes.status, 200);
    const setCookie = String(logoutRes.headers['set-cookie'] || '');
    assert.ok(setCookie.includes(`${ADMIN_REFRESH_COOKIE_NAME}=;`));
  });

  it('applies login rate limiting on repeated failed admin login attempts', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await invokeApp(app, 'POST', '/api/admin/auth/login', {
        body: { email: ordinaryAdmin.email, password: 'WrongPassword!' },
      });
      assert.equal(res.status, 401);
    }

    const blocked = await invokeApp(app, 'POST', '/api/admin/auth/login', {
      body: { email: ordinaryAdmin.email, password: 'AdminPass123!' },
    });
    assert.equal(blocked.status, 429);
  });

  it('provisions initial super_admin once and prevents duplicate provisioning', async () => {
    const freshDb = createMemoryDb({ adminAccounts: [] });
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    mock.method(MongoClient.prototype, 'connect', async function connect() {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => freshDb);
    mock.method(MongoClient.prototype, 'close', async () => {});
    await mongo.connectToDatabase();

    const created = await provisionInitialSuperAdmin({
      email: 'founder@linkora.test',
      password: 'VeryStrongPassword123!',
      name: 'Founder',
      hashRounds: 4,
    });
    assert.equal(created.email, 'founder@linkora.test');
    assert.equal(created.role, 'super_admin');
    assert.equal(created.status, 'active');

    await assert.rejects(
      () =>
        provisionInitialSuperAdmin({
          email: 'second@linkora.test',
          password: 'VeryStrongPassword123!',
          hashRounds: 4,
        }),
      /already been provisioned/i
    );
  });
});
