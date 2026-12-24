const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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

function matchesQuery(doc, query = {}) {
  for (const [key, val] of Object.entries(query)) {
    if (String(doc[key]) !== String(val)) {
      return false;
    }
  }
  return true;
}

function createInMemoryCollection() {
  const docs = [];
  return {
    docs,
    indexes: [],
    async createIndex(spec, opts) {
      this.indexes.push({ spec, opts });
      return 'idx';
    },
    async findOne(query, options = {}) {
      const found = docs.find((doc) => matchesQuery(doc, query));
      if (!found) return null;
      if (options.projection && options.projection.passwordHash === 0) {
        const { passwordHash: _, ...rest } = found;
        return rest;
      }
      return { ...found };
    },
    find(query = {}, options = {}) {
      let results = docs.filter((doc) => matchesQuery(doc, query)).map((doc) => {
        if (options.projection && options.projection.passwordHash === 0) {
          const { passwordHash: _, ...rest } = doc;
          return rest;
        }
        return { ...doc };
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
      const idx = docs.findIndex((doc) => matchesQuery(doc, query));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      docs[idx] = { ...docs[idx], ...(update.$set || {}) };
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(query) {
      const idx = docs.findIndex((doc) => matchesQuery(doc, query));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
  };
}

describe('Cloudinary Upload Signature & Ownership API', () => {
  let usersCollection;
  let uploadsCollection;
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-api-key';
    process.env.CLOUDINARY_API_SECRET = 'super-secret-do-not-leak';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCollection = createInMemoryCollection();
    uploadsCollection = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCollection;
        if (name === 'uploads') return uploadsCollection;
        throw new Error(`Unexpected collection ${name}`);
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

  it('requires JWT authentication on upload endpoints', async () => {
    assert.equal(
      (
        await invokeApp(app, 'POST', '/api/uploads/signature', {
          body: { purpose: 'avatar', resourceType: 'image' },
        })
      ).status,
      401
    );
    assert.equal((await invokeApp(app, 'GET', '/api/uploads')).status, 401);
    assert.equal(
      (
        await invokeApp(
          app,
          'DELETE',
          `/api/uploads/${new ObjectId().toString()}`
        )
      ).status,
      401
    );
  });

  it('generates valid signed parameters restricted to user folder without leaking secret', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');

    const res = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { purpose: 'avatar', resourceType: 'image', format: 'png' },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.cloudName, 'demo-cloud');
    assert.equal(res.body.apiKey, 'demo-api-key');
    assert.equal(res.body.apiSecret, undefined);
    assert.equal(res.body.CLOUDINARY_API_SECRET, undefined);
    assert.equal(res.body.folder, `linkora/users/${alice.user.id}/avatar`);
    assert.equal(res.body.resourceType, 'image');
    assert.equal(
      res.body.uploadUrl,
      'https://api.cloudinary.com/v1_1/demo-cloud/image/upload'
    );

    // Verify exact Cloudinary SHA-1 signature
    const expectedToSign = `allowed_formats=${res.body.allowedFormats.join(
      ','
    )}&folder=${res.body.folder}&public_id=${res.body.publicId}&timestamp=${
      res.body.timestamp
    }super-secret-do-not-leak`;
    const expectedSig = crypto
      .createHash('sha1')
      .update(expectedToSign)
      .digest('hex');
    assert.equal(res.body.signature, expectedSig);

    // Verify video is allowed for story/post
    const videoRes = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { purpose: 'story', resourceType: 'video', format: 'mp4' },
    });
    assert.equal(videoRes.status, 201);
    assert.equal(videoRes.body.folder, `linkora/users/${alice.user.id}/story`);
  });

  it('rejects invalid purposes, disallowed resource types, invalid formats, and missing config', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const badPurpose = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'system', resourceType: 'image' },
    });
    assert.equal(badPurpose.status, 400);

    const videoForAvatar = await invokeApp(
      app,
      'POST',
      '/api/uploads/signature',
      {
        headers: auth,
        body: { purpose: 'avatar', resourceType: 'video' },
      }
    );
    assert.equal(videoForAvatar.status, 400);

    const badFormat = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: auth,
      body: { purpose: 'post', resourceType: 'image', format: 'exe' },
    });
    assert.equal(badFormat.status, 400);

    delete process.env.CLOUDINARY_API_SECRET;
    const unconfigured = await invokeApp(
      app,
      'POST',
      '/api/uploads/signature',
      {
        headers: auth,
        body: { purpose: 'post', resourceType: 'image' },
      }
    );
    assert.equal(unconfigured.status, 503);
  });

  it('enforces ownership on folder targeting and tracked asset deletion', async () => {
    global.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ result: 'ok' }),
    });
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    // Bob cannot request a signature for Alice's userId or folder
    const spoofUserId = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { purpose: 'avatar', userId: alice.user.id },
    });
    assert.equal(spoofUserId.status, 403);

    const spoofFolder = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: {
        purpose: 'avatar',
        folder: `linkora/users/${alice.user.id}/avatar`,
      },
    });
    assert.equal(spoofFolder.status, 403);

    // Alice creates an upload record
    const created = await invokeApp(app, 'POST', '/api/uploads/signature', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { purpose: 'cover', resourceType: 'image' },
    });
    assert.equal(created.status, 201);
    const uploadId = created.body.uploadId;

    // Bob cannot delete Alice's upload record
    const bobDelete = await invokeApp(
      app,
      'DELETE',
      `/api/uploads/${uploadId}`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(bobDelete.status, 403);

    // Alice can list and delete her own upload record
    const aliceList = await invokeApp(app, 'GET', '/api/uploads', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceList.status, 200);
    assert.equal(aliceList.body.uploads.length, 1);

    const aliceDelete = await invokeApp(
      app,
      'DELETE',
      `/api/uploads/${uploadId}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(aliceDelete.status, 200);

    // Verify indexes
    assert.equal(
      uploadsCollection.indexes.some(
        (idx) => idx.spec.ownerId === 1 && idx.spec.createdAt === -1
      ),
      true
    );
    assert.equal(
      uploadsCollection.indexes.some(
        (idx) => idx.spec.publicId === 1 && idx.opts?.unique === true
      ),
      true
    );
  });
});
