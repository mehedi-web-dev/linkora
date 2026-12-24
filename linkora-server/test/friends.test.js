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

function matchesCondition(value, condition) {
  if (condition instanceof RegExp) {
    return typeof value === 'string' && condition.test(value);
  }
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof ObjectId)) {
    if ('$ne' in condition) {
      return String(value) !== String(condition.$ne);
    }
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    if ('$nin' in condition) {
      return !condition.$nin.some((item) => String(item) === String(value));
    }
  }
  return String(value) === String(condition);
}

function matchesQuery(doc, query = {}) {
  for (const [key, val] of Object.entries(query)) {
    if (key === '$or') {
      if (!val.some((sub) => matchesQuery(doc, sub))) {
        return false;
      }
      continue;
    }
    if (!matchesCondition(doc[key], val)) {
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
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          results.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field] ?? 0;
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field] ?? 0;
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
      const _id = new ObjectId();
      docs.push({ ...doc, _id });
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const index = docs.findIndex((doc) => matchesQuery(doc, query));
      if (index === -1) return { matchedCount: 0, modifiedCount: 0 };
      docs[index] = { ...docs[index], ...(update.$set || {}) };
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(query) {
      const index = docs.findIndex((doc) => matchesQuery(doc, query));
      if (index === -1) return { deletedCount: 0 };
      docs.splice(index, 1);
      return { deletedCount: 1 };
    },
  };
}

describe('Friends & Social Connections API', () => {
  let usersCollection;
  let friendshipsCollection;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCollection = createInMemoryCollection();
    friendshipsCollection = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCollection;
        if (name === 'friendships') return friendshipsCollection;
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

  it('requires authentication on all friends endpoints', async () => {
    const res1 = await invokeApp(app, 'GET', '/api/friends');
    assert.equal(res1.status, 401);

    const res2 = await invokeApp(app, 'GET', '/api/friends/search?q=alice');
    assert.equal(res2.status, 401);

    const res3 = await invokeApp(app, 'GET', '/api/friends/suggestions');
    assert.equal(res3.status, 401);

    const res4 = await invokeApp(app, 'POST', '/api/friends/requests', {
      body: { recipientId: new ObjectId().toString() },
    });
    assert.equal(res4.status, 401);
  });

  it('prevents self-friend requests and duplicate requests in either direction', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    // Self-request
    const selfRes = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: alice.user.id },
    });
    assert.equal(selfRes.status, 400);

    // Alice sends to Bob
    const first = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    assert.equal(first.status, 201);

    // Duplicate Alice -> Bob
    const dup1 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    assert.equal(dup1.status, 409);

    // Reverse duplicate Bob -> Alice while pending
    const dup2 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { recipientId: alice.user.id },
    });
    assert.equal(dup2.status, 409);
  });

  it('enforces authorization and handles accept, reject, cancel, and unfriend', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const cara = await registerUser('Cara', 'cara@example.com');

    // Alice -> Bob
    const req1 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    const reqId = req1.body.request.requestId;

    // Alice (sender) cannot accept her own sent request
    const senderAccept = await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${reqId}/accept`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(senderAccept.status, 403);

    // Cara (third party) cannot reject or cancel
    const thirdPartyReject = await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${reqId}/reject`,
      { headers: { Authorization: `Bearer ${cara.accessToken}` } }
    );
    assert.equal(thirdPartyReject.status, 403);

    const thirdPartyCancel = await invokeApp(
      app,
      'DELETE',
      `/api/friends/requests/${reqId}`,
      { headers: { Authorization: `Bearer ${cara.accessToken}` } }
    );
    assert.equal(thirdPartyCancel.status, 403);

    // Bob accepts Alice's request
    const acceptRes = await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${reqId}/accept`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(acceptRes.status, 200);

    // Both see each other in friends list
    const aliceOverview = await invokeApp(app, 'GET', '/api/friends', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(aliceOverview.body.friends.length, 1);
    assert.equal(aliceOverview.body.friends[0].user.id, bob.user.id);

    // Alice unfriends Bob
    const unfriendRes = await invokeApp(
      app,
      'DELETE',
      `/api/friends/${bob.user.id}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(unfriendRes.status, 200);

    const afterUnfriend = await invokeApp(app, 'GET', '/api/friends', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(afterUnfriend.body.friends.length, 0);

    // Alice -> Cara, then Alice cancels
    const req2 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: cara.user.id },
    });
    const cancelRes = await invokeApp(
      app,
      'DELETE',
      `/api/friends/requests/${req2.body.request.requestId}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(cancelRes.status, 200);

    // Cara -> Alice, then Alice rejects
    const req3 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${cara.accessToken}` },
      body: { recipientId: alice.user.id },
    });
    const rejectRes = await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${req3.body.request.requestId}/reject`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(rejectRes.status, 200);
  });

  it('supports user search and People You May Know with mutual friend counts', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const cara = await registerUser('Cara', 'cara@example.com');

    // Search for "bob" as Alice
    const searchRes = await invokeApp(
      app,
      'GET',
      '/api/friends/search?q=bob',
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.users.length, 1);
    assert.equal(searchRes.body.users[0].user.id, bob.user.id);
    assert.equal(searchRes.body.users[0].relationshipStatus, 'none');

    // Alice <-> Bob become friends, Bob <-> Cara become friends
    const r1 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${r1.body.request.requestId}/accept`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );

    const r2 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { recipientId: cara.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${r2.body.request.requestId}/accept`,
      { headers: { Authorization: `Bearer ${cara.accessToken}` } }
    );

    // Suggestions for Alice should include Cara with 1 mutual friend (Bob), and exclude Bob
    const suggRes = await invokeApp(app, 'GET', '/api/friends/suggestions', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(suggRes.status, 200);
    assert.equal(suggRes.body.suggestions.length, 1);
    assert.equal(suggRes.body.suggestions[0].user.id, cara.user.id);
    assert.equal(suggRes.body.suggestions[0].mutualFriendsCount, 1);
  });

  it('suggests newly registered users prioritized by recency, paginates, hides email, and excludes self/friends/pending', async () => {
    const existing = await registerUser('Existing User', 'existing@example.com');
    const u1 = await registerUser('Older User', 'older@example.com');
    // Ensure distinct timestamps so recency order is deterministic
    usersCollection.docs[1].createdAt = new Date(Date.now() - 60_000);
    const u2 = await registerUser('Mid User', 'mid@example.com');
    usersCollection.docs[2].createdAt = new Date(Date.now() - 30_000);
    const newest = await registerUser('Brand New User', 'newbie@example.com');

    // Page 1 (limit=2) for existing user should list newest first, without email or self
    const page1 = await invokeApp(
      app,
      'GET',
      '/api/friends/suggestions?page=1&limit=2',
      { headers: { Authorization: `Bearer ${existing.accessToken}` } }
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.body.suggestions.length, 2);
    assert.equal(page1.body.suggestions[0].user.id, newest.user.id);
    assert.equal(page1.body.suggestions[1].user.id, u2.user.id);
    assert.equal(page1.body.suggestions[0].user.email, '');
    assert.equal(page1.body.suggestions[0].user.passwordHash, undefined);
    assert.equal(page1.body.pagination.total, 3);
    assert.equal(page1.body.pagination.hasMore, true);

    // Page 2 (limit=2) should return the remaining older user without duplicates
    const page2 = await invokeApp(
      app,
      'GET',
      '/api/friends/suggestions?page=2&limit=2',
      { headers: { Authorization: `Bearer ${existing.accessToken}` } }
    );
    assert.equal(page2.status, 200);
    assert.equal(page2.body.suggestions.length, 1);
    assert.equal(page2.body.suggestions[0].user.id, u1.user.id);
    assert.equal(page2.body.pagination.hasMore, false);

    // Brand New User should not see itself in its own suggestions
    const selfSugg = await invokeApp(app, 'GET', '/api/friends/suggestions', {
      headers: { Authorization: `Bearer ${newest.accessToken}` },
    });
    assert.equal(selfSugg.status, 200);
    assert.ok(
      selfSugg.body.suggestions.every((s) => s.user.id !== newest.user.id)
    );

    // Pending outgoing request excludes target from suggestions
    await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${existing.accessToken}` },
      body: { recipientId: newest.user.id },
    });
    const afterReq = await invokeApp(app, 'GET', '/api/friends/suggestions', {
      headers: { Authorization: `Bearer ${existing.accessToken}` },
    });
    assert.ok(
      afterReq.body.suggestions.every((s) => s.user.id !== newest.user.id)
    );

    // Search still finds the user with outgoing_pending status
    const searchRes = await invokeApp(
      app,
      'GET',
      '/api/friends/search?q=Brand%20New',
      { headers: { Authorization: `Bearer ${existing.accessToken}` } }
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.users.length, 1);
    assert.equal(searchRes.body.users[0].user.id, newest.user.id);
    assert.equal(searchRes.body.users[0].relationshipStatus, 'outgoing_pending');
  });
});
