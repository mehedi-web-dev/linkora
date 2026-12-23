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
        const { passwordHash: _, ...rest } = found;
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
      const index = docs.findIndex((doc) => String(doc._id) === String(query._id));
      if (index === -1) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      docs[index] = {
        ...docs[index],
        ...(update.$set || {}),
      };
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
}

describe('User Profile API', () => {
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
      collection: mock.fn(() => usersCollection),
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

  it('requires authentication for profile endpoints', async () => {
    const me = await invokeApp(app, 'GET', '/api/profile/me');
    assert.equal(me.status, 401);

    const patchMe = await invokeApp(app, 'PATCH', '/api/profile/me', {
      body: { bio: 'Hello' },
    });
    assert.equal(patchMe.status, 401);

    const fakeId = new ObjectId().toString();
    const byId = await invokeApp(app, 'GET', `/api/profile/${fakeId}`);
    assert.equal(byId.status, 401);
  });

  it('allows viewing and updating own profile with valid fields and URLs', async () => {
    const reg = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Alice', email: 'alice@example.com', password: 'password123' },
    });
    const token = reg.body.accessToken;
    const userId = reg.body.user.id;

    const patchRes = await invokeApp(app, 'PATCH', `/api/profile/${userId}`, {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        name: 'Alice Wonder',
        headline: 'Full-stack Engineer',
        bio: 'Building Linkora.',
        location: 'Dhaka',
        website: 'https://linkora.dev',
        avatarUrl: 'https://example.com/avatar.png',
        coverUrl: 'https://example.com/cover.jpg',
      },
    });

    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.user.name, 'Alice Wonder');
    assert.equal(patchRes.body.user.headline, 'Full-stack Engineer');
    assert.equal(patchRes.body.user.bio, 'Building Linkora.');
    assert.equal(patchRes.body.user.location, 'Dhaka');
    assert.equal(patchRes.body.user.website, 'https://linkora.dev');
    assert.equal(patchRes.body.user.avatarUrl, 'https://example.com/avatar.png');
    assert.equal(patchRes.body.user.coverUrl, 'https://example.com/cover.jpg');
    assert.equal(patchRes.body.user.passwordHash, undefined);

    const meRes = await invokeApp(app, 'GET', '/api/profile/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.bio, 'Building Linkora.');
  });

  it('enforces ownership checks when editing another user profile', async () => {
    const alice = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Alice', email: 'alice@example.com', password: 'password123' },
    });
    const bob = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Bob', email: 'bob@example.com', password: 'password123' },
    });

    // Alice can view Bob's profile
    const viewBob = await invokeApp(app, 'GET', `/api/profile/${bob.body.user.id}`, {
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
    });
    assert.equal(viewBob.status, 200);
    assert.equal(viewBob.body.user.name, 'Bob');

    // Alice cannot edit Bob's profile
    const editBob = await invokeApp(app, 'PATCH', `/api/profile/${bob.body.user.id}`, {
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
      body: { bio: 'Hacked' },
    });
    assert.equal(editBob.status, 403);
  });

  it('rejects invalid URLs, invalid IDs, and unknown users', async () => {
    const alice = await invokeApp(app, 'POST', '/api/auth/register', {
      body: { name: 'Alice', email: 'alice@example.com', password: 'password123' },
    });
    const token = alice.body.accessToken;

    const badAvatar = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${token}` },
      body: { avatarUrl: 'javascript:alert(1)' },
    });
    assert.equal(badAvatar.status, 400);

    const badCover = await invokeApp(app, 'PATCH', '/api/profile/me', {
      headers: { Authorization: `Bearer ${token}` },
      body: { coverUrl: 'not-a-url' },
    });
    assert.equal(badCover.status, 400);

    const badId = await invokeApp(app, 'GET', '/api/profile/not-an-object-id', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(badId.status, 400);

    const missingId = new ObjectId().toString();
    const notFound = await invokeApp(app, 'GET', `/api/profile/${missingId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(notFound.status, 404);
  });
});
