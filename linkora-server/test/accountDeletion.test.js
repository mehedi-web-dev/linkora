const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const mongo = require('../db/mongo');
const { signAccessToken, signRefreshToken } = require('../utils/jwt');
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
  if (
    condition &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date)
  ) {
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    if ('$ne' in condition) {
      return String(value) !== String(condition.$ne);
    }
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => String(item) === String(condition));
  }
  if (value instanceof ObjectId || condition instanceof ObjectId) {
    return String(value) === String(condition);
  }
  return comparableValue(value) === comparableValue(condition);
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') {
      return condition.some((sub) => matchesQuery(doc, sub));
    }
    if (key === '$and') {
      return condition.every((sub) => matchesQuery(doc, sub));
    }
    return matchesCondition(getNested(doc, key), condition);
  });
}

function createInMemoryCollection(initial = []) {
  const docs = initial.map((d) => ({ ...d }));

  return {
    docs,
    async createIndex() {
      return 'ok';
    },
    async findOne(query = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
      return found ? { ...found } : null;
    },
    find(query = {}) {
      let results = docs.filter((d) => matchesQuery(d, query)).map((d) => ({ ...d }));
      const cursor = {
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          results.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = comparableValue(getNested(a, field)) ?? 0;
              const bv = comparableValue(getNested(b, field)) ?? 0;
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
      const _id = doc._id || new ObjectId();
      const stored = { ...doc, _id };
      docs.push(stored);
      return { insertedId: _id };
    },
    async updateOne(query, update) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const target = { ...docs[idx] };
      if (update.$set) Object.assign(target, update.$set);
      docs[idx] = target;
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
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesQuery(docs[i], query)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
}

async function setupMockDb(seed = {}) {
  const names = [
    'users',
    'friendships',
    'posts',
    'reactions',
    'comments',
    'stories',
    'groups',
    'groupMembers',
    'notifications',
    'conversations',
    'messages',
    'uploads',
  ];
  const collections = {};
  for (const name of names) {
    collections[name] = createInMemoryCollection(seed[name] || []);
  }

  const fakeDb = {
    async command() {
      return { ok: 1 };
    },
    collection(name) {
      if (!collections[name]) {
        collections[name] = createInMemoryCollection();
      }
      return collections[name];
    },
  };

  mock.method(MongoClient.prototype, 'connect', async function connect() {
    return this;
  });
  mock.method(MongoClient.prototype, 'db', () => fakeDb);
  mock.method(MongoClient.prototype, 'close', async () => {});

  await mongo.connectToDatabase();
  return collections;
}

describe('Permanent Account Deletion API (DELETE /api/users/me)', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-1234567890';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-1234567890';
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = 'demo-key';
    process.env.CLOUDINARY_API_SECRET = 'demo-secret';
  });

  afterEach(async () => {
    mock.restoreAll();
    global.fetch = originalFetch;
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('rejects unauthenticated requests with 401', async () => {
    await setupMockDb();
    const res = await invokeApp(app, 'DELETE', '/api/users/me', {
      body: { confirmation: 'DELETE', password: 'Password123!' },
    });
    assert.equal(res.status, 401);
  });

  it('rejects attempts to target another userId, missing confirmation, or wrong password', async () => {
    const meOid = new ObjectId();
    const otherOid = new ObjectId();
    const passwordHash = await bcrypt.hash('Password123!', 10);

    await setupMockDb({
      users: [
        {
          _id: meOid,
          name: 'Alice',
          email: 'alice@example.com',
          passwordHash,
        },
        {
          _id: otherOid,
          name: 'Bob',
          email: 'bob@example.com',
          passwordHash,
        },
      ],
    });

    const token = signAccessToken({ _id: meOid, email: 'alice@example.com' });

    const crossUserRes = await invokeApp(app, 'DELETE', '/api/users/me', {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        userId: String(otherOid),
        confirmation: 'DELETE',
        password: 'Password123!',
      },
    });
    assert.equal(crossUserRes.status, 403);

    const badConfirmRes = await invokeApp(app, 'DELETE', '/api/users/me', {
      headers: { Authorization: `Bearer ${token}` },
      body: { confirmation: 'yes', password: 'Password123!' },
    });
    assert.equal(badConfirmRes.status, 400);

    const badPassRes = await invokeApp(app, 'DELETE', '/api/users/me', {
      headers: { Authorization: `Bearer ${token}` },
      body: { confirmation: 'DELETE', password: 'WrongPassword' },
    });
    assert.equal(badPassRes.status, 401);
  });

  it('permanently deletes user data, transfers/deletes groups, preserves others data, protects shared media, and handles repeat calls', async () => {
    const aliceOid = new ObjectId();
    const bobOid = new ObjectId();
    const aliceId = String(aliceOid);
    const bobId = String(bobOid);
    const passwordHash = await bcrypt.hash('Password123!', 10);

    const aliceAvatarUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${aliceId}/avatar/av1.jpg`;
    const alicePostUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${aliceId}/post/p1.jpg`;
    const sharedStoryUrl = `https://res.cloudinary.com/demo-cloud/image/upload/v1/linkora/users/${aliceId}/story/shared1.jpg`;

    const alicePostOid = new ObjectId();
    const bobPostOid = new ObjectId();
    const sharedGroupOid = new ObjectId();
    const soloGroupOid = new ObjectId();
    const convOid = new ObjectId();
    const bobMsgOid = new ObjectId();
    const aliceMsgOid = new ObjectId();

    const cols = await setupMockDb({
      users: [
        {
          _id: aliceOid,
          name: 'Alice',
          email: 'alice@example.com',
          passwordHash,
          avatarUrl: aliceAvatarUrl,
        },
        {
          _id: bobOid,
          name: 'Bob',
          email: 'bob@example.com',
          passwordHash,
        },
      ],
      posts: [
        {
          _id: alicePostOid,
          authorId: aliceId,
          content: 'Alice post',
          media: { type: 'image', url: alicePostUrl },
        },
        {
          _id: bobPostOid,
          authorId: bobId,
          content: 'Bob post referencing shared story image',
          media: { type: 'image', url: sharedStoryUrl },
        },
      ],
      reactions: [
        { _id: new ObjectId(), postId: String(alicePostOid), userId: bobId, type: 'like' },
        { _id: new ObjectId(), postId: String(bobPostOid), userId: aliceId, type: 'love' },
      ],
      comments: [
        { _id: new ObjectId(), postId: String(alicePostOid), authorId: bobId, content: 'Nice' },
        { _id: new ObjectId(), postId: String(bobPostOid), authorId: aliceId, content: 'Cool' },
      ],
      stories: [
        {
          _id: new ObjectId(),
          authorId: aliceOid,
          mediaUrl: sharedStoryUrl,
          mediaType: 'image',
        },
      ],
      friendships: [
        { _id: new ObjectId(), requesterId: aliceOid, recipientId: bobOid, status: 'accepted' },
      ],
      notifications: [
        { _id: new ObjectId(), recipientId: bobId, actorId: aliceId, message: 'From Alice' },
        { _id: new ObjectId(), recipientId: bobId, actorId: bobId, message: 'Bob independent' },
      ],
      groups: [
        { _id: sharedGroupOid, name: 'Shared Group', creatorId: aliceOid },
        { _id: soloGroupOid, name: 'Solo Group', creatorId: aliceOid },
      ],
      groupMembers: [
        { _id: new ObjectId(), groupId: String(sharedGroupOid), userId: aliceId, role: 'owner', status: 'accepted' },
        { _id: new ObjectId(), groupId: String(sharedGroupOid), userId: bobId, role: 'admin', status: 'accepted' },
        { _id: new ObjectId(), groupId: String(soloGroupOid), userId: aliceId, role: 'owner', status: 'accepted' },
      ],
      conversations: [
        {
          _id: convOid,
          type: 'direct',
          participants: [aliceId, bobId],
          lastMessage: {
            messageId: String(aliceMsgOid),
            senderId: aliceId,
            content: 'Bye Bob',
            createdAt: new Date(),
          },
        },
      ],
      messages: [
        { _id: bobMsgOid, conversationId: String(convOid), senderId: bobId, content: 'Hi Alice', createdAt: new Date(1000) },
        { _id: aliceMsgOid, conversationId: String(convOid), senderId: aliceId, content: 'Bye Bob', createdAt: new Date(2000) },
      ],
      uploads: [
        {
          _id: new ObjectId(),
          ownerId: aliceId,
          purpose: 'avatar',
          resourceType: 'image',
          publicId: `linkora/users/${aliceId}/avatar/av1`,
          status: 'signed',
        },
        {
          _id: new ObjectId(),
          ownerId: aliceId,
          purpose: 'post',
          resourceType: 'image',
          publicId: `linkora/users/${aliceId}/post/p1`,
          status: 'signed',
        },
        {
          _id: new ObjectId(),
          ownerId: aliceId,
          purpose: 'story',
          resourceType: 'image',
          publicId: `linkora/users/${aliceId}/story/shared1`,
          status: 'signed',
        },
      ],
    });

    const destroyedPublicIds = [];
    global.fetch = async (_url, options) => {
      const params = new URLSearchParams(options.body.toString());
      destroyedPublicIds.push(params.get('public_id'));
      return {
        ok: true,
        status: 200,
        async json() {
          return { result: 'ok' };
        },
      };
    };

    const accessToken = signAccessToken({ _id: aliceOid, email: 'alice@example.com' });
    const refreshToken = signRefreshToken({ _id: aliceOid, email: 'alice@example.com' });

    const res = await invokeApp(app, 'DELETE', '/api/users/me', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Cookie: `refreshToken=${refreshToken}`,
      },
      body: { confirmation: 'DELETE', password: 'Password123!' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.message, 'Account permanently deleted');
    const setCookie = Array.isArray(res.headers['set-cookie'])
      ? res.headers['set-cookie'][0]
      : res.headers['set-cookie'];
    assert.match(setCookie, /refreshToken=;/);

    // User & authored data removed; Bob's data preserved
    assert.equal(cols.users.docs.length, 1);
    assert.equal(String(cols.users.docs[0]._id), bobId);
    assert.equal(cols.posts.docs.length, 1);
    assert.equal(String(cols.posts.docs[0]._id), String(bobPostOid));
    assert.equal(cols.reactions.docs.length, 0);
    assert.equal(cols.comments.docs.length, 0);
    assert.equal(cols.stories.docs.length, 0);
    assert.equal(cols.friendships.docs.length, 0);
    assert.equal(cols.notifications.docs.length, 1);
    assert.equal(cols.notifications.docs[0].message, 'Bob independent');

    // Shared group transferred to Bob; solo group deleted
    assert.equal(cols.groups.docs.length, 1);
    assert.equal(String(cols.groups.docs[0]._id), String(sharedGroupOid));
    assert.equal(cols.groupMembers.docs.length, 1);
    assert.equal(cols.groupMembers.docs[0].userId, bobId);
    assert.equal(cols.groupMembers.docs[0].role, 'owner');

    // Bob's message preserved; Alice's message deleted; conversation lastMessage updated to Bob's
    assert.equal(cols.messages.docs.length, 1);
    assert.equal(String(cols.messages.docs[0]._id), String(bobMsgOid));
    assert.equal(cols.conversations.docs.length, 1);
    assert.deepEqual(cols.conversations.docs[0].participants, [bobId]);
    assert.equal(cols.conversations.docs[0].lastMessage.content, 'Hi Alice');

    // Shared Cloudinary asset protected; non-shared assets destroyed
    assert.deepEqual(destroyedPublicIds.sort(), [
      `linkora/users/${aliceId}/avatar/av1`,
      `linkora/users/${aliceId}/post/p1`,
    ]);

    // Repeated deletion with old access token is revoked (401); refresh returns 401
    const repeatRes = await invokeApp(app, 'DELETE', '/api/users/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
      body: { confirmation: 'DELETE', password: 'Password123!' },
    });
    assert.equal(repeatRes.status, 401);

    const refreshRes = await invokeApp(app, 'POST', '/api/auth/refresh', {
      headers: { Cookie: `refreshToken=${refreshToken}` },
    });
    assert.equal(refreshRes.status, 401);
  });
});
