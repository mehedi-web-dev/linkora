const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongo = require('../db/mongo');
const { app } = require('../index');
const { getRefreshCookieOptions, parseCookies } = require('../utils/jwt');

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

function createInMemoryUsersCollection() {
  const docs = [];
  return {
    docs,
    async createIndex() {
      return 'email_1';
    },
    async findOne(query, options = {}) {
      const found = docs.find((doc) => {
        if (query.email !== undefined) {
          return doc.email === query.email;
        }
        if (query._id !== undefined) {
          return String(doc._id) === String(query._id);
        }
        return false;
      });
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
  };
}

describe('JWT Auth API', () => {
  let usersCollection;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCollection = createInMemoryUsersCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        assert.equal(name, 'users');
        return usersCollection;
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

  it('rejects invalid registration inputs', async () => {
    const badEmail = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Alice', email: 'not-an-email', password: 'password123' },
    });
    assert.equal(badEmail.status, 400);

    const shortPw = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Alice', email: 'alice@example.com', password: '123' },
    });
    assert.equal(shortPw.status, 400);
  });

  it('registers a user, hashes password, sets HttpOnly refresh cookie, and rejects duplicates', async () => {
    const res = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        name: 'Alice',
        email: 'Alice@Example.com',
        password: 'password123',
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, 'alice@example.com');
    assert.equal(res.body.user.name, 'Alice');
    assert.equal(res.body.user.passwordHash, undefined);
    assert.equal(typeof res.body.accessToken, 'string');

    const setCookie = res.headers['set-cookie'];
    const cookieStr = Array.isArray(setCookie) ? setCookie.join('; ') : String(setCookie);
    assert.match(cookieStr, /refreshToken=/);
    assert.match(cookieStr, /HttpOnly/);

    const storedUser = usersCollection.docs[0];
    assert.notEqual(storedUser.passwordHash, 'password123');
    assert.equal(await bcrypt.compare('password123', storedUser.passwordHash), true);

    const dup = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        name: 'Alice 2',
        email: 'alice@example.com',
        password: 'password123',
      },
    });
    assert.equal(dup.status, 409);
  });

  it('logs in with valid credentials and rejects invalid credentials', async () => {
    await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Bob', email: 'bob@example.com', password: 'password123' },
    });

    const badPw = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'bob@example.com', password: 'wrong-password' },
    });
    assert.equal(badPw.status, 401);

    const ok = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'bob@example.com', password: 'password123' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.email, 'bob@example.com');
    assert.equal(typeof ok.body.accessToken, 'string');
    assert.ok(ok.headers['set-cookie']);
  });

  it('protects /api/auth/me and returns user profile with valid token', async () => {
    const unauth = await invokeApp(app, 'GET', '/api/auth/me');
    assert.equal(unauth.status, 401);

    const invalid = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { Authorization: 'Bearer invalid.token.here' },
    });
    assert.equal(invalid.status, 401);

    const reg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Cara', email: 'cara@example.com', password: 'password123' },
    });

    const me = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { Authorization: `Bearer ${reg.body.accessToken}` },
    });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'cara@example.com');
    assert.equal(me.body.user.name, 'Cara');
    assert.equal(me.body.user.passwordHash, undefined);
  });

  it('refreshes access token using HttpOnly refresh cookie', async () => {
    const reg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Dan', email: 'dan@example.com', password: 'password123' },
    });

    const setCookie = reg.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    const cookiePair = rawCookie.split(';')[0];

    const refreshed = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { Cookie: cookiePair },
    });
    assert.equal(refreshed.status, 200);
    assert.equal(typeof refreshed.body.accessToken, 'string');
  });

  it('uses secure cookie settings in production', () => {
    process.env.NODE_ENV = 'production';
    const opts = getRefreshCookieOptions();
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.secure, true);
    assert.equal(opts.sameSite, 'strict');
  });

  it('returns 401 instead of 500 for missing/malformed refresh cookies and missing passwordHash', async () => {
    const missingCookie = await invokeApp(app, 'POST', '/api/auth/refresh');
    assert.equal(missingCookie.status, 401);

    const malformedCookie = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { Cookie: 'refreshToken=%E0%A4%A' },
    });
    assert.equal(malformedCookie.status, 401);

    // User record without passwordHash should return 401, not throw 500
    await usersCollection.insertOne({
      name: 'Legacy',
      email: 'legacy@example.com',
      createdAt: new Date(),
    });
    const legacyLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'legacy@example.com', password: 'password123' },
    });
    assert.equal(legacyLogin.status, 401);
  });

  it('rejects refresh tokens missing subject and expired access/refresh tokens with 401', async () => {
    const tokenWithoutSub = jwt.sign(
      { email: 'nosub@example.com' },
      process.env.JWT_REFRESH_SECRET,
      { expiresIn: '7d' }
    );
    const noSubRes = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { Cookie: `refreshToken=${tokenWithoutSub}` },
    });
    assert.equal(noSubRes.status, 401);

    const expiredRefresh = jwt.sign(
      { sub: new ObjectId().toString(), email: 'exp@example.com' },
      process.env.JWT_REFRESH_SECRET,
      { expiresIn: -10 }
    );
    const expRefreshRes = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { Cookie: `refreshToken=${expiredRefresh}` },
    });
    assert.equal(expRefreshRes.status, 401);

    const expiredAccess = jwt.sign(
      { sub: new ObjectId().toString(), email: 'exp@example.com' },
      process.env.JWT_ACCESS_SECRET,
      { expiresIn: -10 }
    );
    const expAccessRes = await invokeApp(app, 'GET', '/api/auth/me', {
      headers: { Authorization: `Bearer ${expiredAccess}` },
    });
    assert.equal(expAccessRes.status, 401);
  });

  it('parses cookies safely, clears session on logout, and handles concurrent refresh requests', async () => {
    const parsed = parseCookies('a=1; b=hello%20world; bad=%E0%A4%A');
    assert.equal(parsed.a, '1');
    assert.equal(parsed.b, 'hello world');
    assert.equal(parsed.bad, '%E0%A4%A');

    const reg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Eve', email: 'eve@example.com', password: 'password123' },
    });
    const rawCookie = Array.isArray(reg.headers['set-cookie'])
      ? reg.headers['set-cookie'][0]
      : reg.headers['set-cookie'];
    const cookiePair = rawCookie.split(';')[0];

    const [r1, r2] = await Promise.all([
      invokeApp(app, 'POST', '/api/auth/refresh', { headers: { Cookie: cookiePair } }),
      invokeApp(app, 'POST', '/api/auth/refresh', { headers: { Cookie: cookiePair } }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(typeof r1.body.accessToken, 'string');
    assert.equal(typeof r2.body.accessToken, 'string');

    const logoutRes = await invokeApp(app, 'POST', '/api/auth/logout', {
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    const clearCookie = Array.isArray(logoutRes.headers['set-cookie'])
      ? logoutRes.headers['set-cookie'][0]
      : logoutRes.headers['set-cookie'];
    assert.match(clearCookie, /refreshToken=;/);

    const postLogoutRefresh = await invokeApp(app, 'POST', '/api/auth/refresh');
    assert.equal(postLogoutRefresh.status, 401);
  });
});
