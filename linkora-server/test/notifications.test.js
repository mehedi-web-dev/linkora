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
  if (
    condition &&
    typeof condition === 'object' &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date)
  ) {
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
    if (key === '$and') {
      if (!val.every((sub) => matchesQuery(doc, sub))) {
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

function createInMemoryCollection(docs = []) {
  const indexes = [];
  return {
    docs,
    indexes,
    async createIndex(spec, opts = {}) {
      indexes.push({ spec, opts });
      return Object.keys(spec).join('_');
    },
    async countDocuments(query = {}) {
      return docs.filter((d) => matchesQuery(d, query)).length;
    },
    find(query = {}, options = {}) {
      let result = docs.filter((d) => matchesQuery(d, query));
      const cursor = {
        sort(sortSpec) {
          const [[field, dir]] = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            return dir < 0 ? bv - av : av - bv;
          });
          return cursor;
        },
        skip(n) {
          result = result.slice(n);
          return cursor;
        },
        limit(n) {
          result = result.slice(0, n);
          return cursor;
        },
        async toArray() {
          return result.map((doc) => {
            if (options.projection && options.projection.passwordHash === 0) {
              const { passwordHash, ...rest } = doc;
              return rest;
            }
            return { ...doc };
          });
        },
      };
      return cursor;
    },
    async findOne(query, options = {}) {
      const found = docs.find((d) => matchesQuery(d, query));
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
    async updateOne(query, update) {
      const found = docs.find((d) => matchesQuery(d, query));
      if (!found) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (update.$set) {
        Object.assign(found, update.$set);
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(query, update) {
      let modifiedCount = 0;
      for (const doc of docs) {
        if (matchesQuery(doc, query)) {
          if (update.$set) {
            Object.assign(doc, update.$set);
          }
          modifiedCount += 1;
        }
      }
      return { matchedCount: modifiedCount, modifiedCount };
    },
    async deleteOne(query) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) {
        return { deletedCount: 0 };
      }
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
  };
}

describe('Notifications System API', () => {
  let usersCol;
  let friendshipsCol;
  let postsCol;
  let reactionsCol;
  let commentsCol;
  let groupsCol;
  let groupMembersCol;
  let notificationsCol;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCol = createInMemoryCollection();
    friendshipsCol = createInMemoryCollection();
    postsCol = createInMemoryCollection();
    reactionsCol = createInMemoryCollection();
    commentsCol = createInMemoryCollection();
    groupsCol = createInMemoryCollection();
    groupMembersCol = createInMemoryCollection();
    notificationsCol = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCol;
        if (name === 'friendships') return friendshipsCol;
        if (name === 'posts') return postsCol;
        if (name === 'reactions') return reactionsCol;
        if (name === 'comments') return commentsCol;
        if (name === 'groups') return groupsCol;
        if (name === 'groupMembers') return groupMembersCol;
        if (name === 'notifications') return notificationsCol;
        throw new Error(`Unexpected collection: ${name}`);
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

  it('requires JWT authentication on notification endpoints', async () => {
    const list = await invokeApp(app, 'GET', '/api/notifications');
    assert.equal(list.status, 401);

    const count = await invokeApp(app, 'GET', '/api/notifications/unread-count');
    assert.equal(count.status, 401);

    const readAll = await invokeApp(app, 'PATCH', '/api/notifications/read-all');
    assert.equal(readAll.status, 401);
  });

  it('creates notifications for friend requests, reactions, comments, and replies', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    // Friend request received -> accepted
    const fr = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${fr.body.request.requestId}/accept`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );

    // Friend request received -> rejected
    const fr2 = await invokeApp(app, 'POST', '/api/friends/requests', {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
      body: { recipientId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/friends/requests/${fr2.body.request.requestId}/reject`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );

    // Post reaction, comment, and reply
    const post = await invokeApp(app, 'POST', '/api/posts', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Hello world', visibility: 'public' },
    });
    const postId = post.body.post.id;

    // Self-reaction should NOT notify Alice
    await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { type: 'Like' },
    });

    // Bob reacts and comments
    await invokeApp(app, 'PUT', `/api/posts/${postId}/reactions`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { type: 'Love' },
    });
    const c1 = await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { content: 'Great post!' },
    });

    // Alice replies to Bob's comment -> notifies Bob
    await invokeApp(app, 'POST', `/api/posts/${postId}/comments`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Thanks Bob!', parentId: c1.body.comment.id },
    });

    const aliceNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    const aliceTypes = aliceNotifs.body.notifications.map((n) => n.type);
    assert.ok(aliceTypes.includes('friend_request_accepted'));
    assert.ok(aliceTypes.includes('post_reaction'));
    assert.ok(aliceTypes.includes('post_comment'));

    const bobNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    const bobTypes = bobNotifs.body.notifications.map((n) => n.type);
    assert.ok(bobTypes.includes('friend_request'));
    assert.ok(bobTypes.includes('comment_reply'));

    const carolNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    assert.ok(
      carolNotifs.body.notifications.some((n) => n.type === 'friend_request_rejected')
    );
  });

  it('creates notifications for group join requests, approvals, rejections, role changes, and removals', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    const group = await invokeApp(app, 'POST', '/api/groups', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { name: 'Core Team', privacy: 'private' },
    });
    const groupId = group.body.group.id;

    // Bob and Carol request to join -> notifies owner Alice
    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });

    // Alice approves Bob, changes Bob's role, removes Bob, and rejects Carol
    await invokeApp(app, 'POST', `/api/groups/${groupId}/requests/${bob.user.id}/approve`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    await invokeApp(app, 'PATCH', `/api/groups/${groupId}/members/${bob.user.id}/role`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { role: 'moderator' },
    });
    await invokeApp(app, 'DELETE', `/api/groups/${groupId}/members/${bob.user.id}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    await invokeApp(app, 'POST', `/api/groups/${groupId}/requests/${carol.user.id}/reject`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });

    const aliceNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(
      aliceNotifs.body.notifications.filter((n) => n.type === 'group_join_request').length,
      2
    );

    const bobNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    const bobTypes = bobNotifs.body.notifications.map((n) => n.type);
    assert.ok(bobTypes.includes('group_request_approved'));
    assert.ok(bobTypes.includes('group_role_changed'));
    assert.ok(bobTypes.includes('group_member_removed'));

    const carolNotifs = await invokeApp(app, 'GET', '/api/notifications', {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    assert.ok(
      carolNotifs.body.notifications.some((n) => n.type === 'group_request_rejected')
    );
  });

  it('supports pagination, unread-count, mark read, read-all, delete, and ownership checks', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    // Create 3 notifications for Alice with deterministic timestamps
    for (let i = 1; i <= 3; i += 1) {
      notificationsCol.docs.push({
        _id: new ObjectId(),
        recipientId: alice.user.id,
        actorId: bob.user.id,
        type: 'post_comment',
        entityId: new ObjectId().toString(),
        message: `Notification ${i}`,
        isRead: false,
        createdAt: new Date(1000 * i),
      });
    }

    const unread = await invokeApp(app, 'GET', '/api/notifications/unread-count', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(unread.status, 200);
    assert.equal(unread.body.unreadCount, 3);

    // Pagination page 1 & page 2
    const page1 = await invokeApp(app, 'GET', '/api/notifications?page=1&limit=2', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(page1.status, 200);
    assert.deepEqual(
      page1.body.notifications.map((n) => n.message),
      ['Notification 3', 'Notification 2']
    );
    assert.deepEqual(page1.body.pagination, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasMore: true,
    });

    const firstId = page1.body.notifications[0].id;

    // Ownership check: Bob cannot mark Alice's notification read or delete it
    const bobRead = await invokeApp(app, 'PATCH', `/api/notifications/${firstId}/read`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobRead.status, 403);

    const bobDelete = await invokeApp(app, 'DELETE', `/api/notifications/${firstId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobDelete.status, 403);

    // Alice marks one read
    const markOne = await invokeApp(app, 'PATCH', `/api/notifications/${firstId}/read`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(markOne.status, 200);
    assert.equal(markOne.body.notification.isRead, true);

    const unreadAfterOne = await invokeApp(app, 'GET', '/api/notifications/unread-count', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(unreadAfterOne.body.unreadCount, 2);

    // Alice marks all read
    const markAll = await invokeApp(app, 'PATCH', '/api/notifications/read-all', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(markAll.status, 200);
    assert.equal(markAll.body.modifiedCount, 2);

    // Alice deletes one
    const delOne = await invokeApp(app, 'DELETE', `/api/notifications/${firstId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(delOne.status, 200);
    assert.equal(notificationsCol.docs.length, 2);
  });

  it('creates expected MongoDB indexes on notifications collection', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    await invokeApp(app, 'GET', '/api/notifications/unread-count', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });

    assert.equal(
      notificationsCol.indexes.some(
        (i) => i.spec.recipientId === 1 && i.spec.createdAt === -1
      ),
      true
    );
    assert.equal(
      notificationsCol.indexes.some(
        (i) =>
          i.spec.recipientId === 1 && i.spec.isRead === 1 && i.spec.createdAt === -1
      ),
      true
    );
  });
});
