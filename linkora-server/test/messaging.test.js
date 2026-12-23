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
  if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof ObjectId)) {
    if ('$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
  }
  if (Array.isArray(value)) {
    return value.some((item) => String(item) === String(condition));
  }
  return String(value) === String(condition);
}

function matchesQuery(doc, query = {}) {
  for (const [key, val] of Object.entries(query)) {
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
    async countDocuments(query = {}) {
      return docs.filter((doc) => matchesQuery(doc, query)).length;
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
        skip(n) {
          results = results.slice(n);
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

describe('Chat & Messaging System API', () => {
  let usersCollection;
  let conversationsCollection;
  let messagesCollection;
  let notificationsCollection;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCollection = createInMemoryCollection();
    conversationsCollection = createInMemoryCollection();
    messagesCollection = createInMemoryCollection();
    notificationsCollection = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCollection;
        if (name === 'conversations') return conversationsCollection;
        if (name === 'messages') return messagesCollection;
        if (name === 'notifications') return notificationsCollection;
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

  it('requires JWT authentication on conversation and message endpoints', async () => {
    const convId = new ObjectId().toString();
    const msgId = new ObjectId().toString();

    assert.equal((await invokeApp(app, 'GET', '/api/conversations')).status, 401);
    assert.equal(
      (
        await invokeApp(app, 'POST', '/api/conversations', {
          body: { participantId: new ObjectId().toString() },
        })
      ).status,
      401
    );
    assert.equal(
      (await invokeApp(app, 'GET', `/api/conversations/${convId}`)).status,
      401
    );
    assert.equal(
      (await invokeApp(app, 'GET', `/api/conversations/${convId}/messages`))
        .status,
      401
    );
    assert.equal(
      (
        await invokeApp(app, 'POST', `/api/conversations/${convId}/messages`, {
          body: { content: 'Hi' },
        })
      ).status,
      401
    );
    assert.equal(
      (
        await invokeApp(app, 'PATCH', `/api/messages/${msgId}`, {
          body: { content: 'Edit' },
        })
      ).status,
      401
    );
    assert.equal(
      (await invokeApp(app, 'DELETE', `/api/messages/${msgId}`)).status,
      401
    );
    assert.equal(
      (await invokeApp(app, 'PATCH', `/api/conversations/${convId}/read`)).status,
      401
    );
  });

  it('creates or retrieves direct conversations, prevents duplicates/self, and supports group conversations', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const cara = await registerUser('Cara', 'cara@example.com');

    // Self-conversation rejected
    const selfRes = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { participantId: alice.user.id },
    });
    assert.equal(selfRes.status, 400);

    // Create direct conversation Alice <-> Bob
    const c1 = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { participantId: bob.user.id },
    });
    assert.equal(c1.status, 201);
    assert.equal(c1.body.created, true);
    assert.equal(c1.body.conversation.type, 'direct');

    // Retrieving again from Bob returns existing conversation (no duplicate)
    const c2 = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { participantId: alice.user.id },
    });
    assert.equal(c2.status, 200);
    assert.equal(c2.body.created, false);
    assert.equal(c2.body.conversation.id, c1.body.conversation.id);

    // Create group conversation
    const groupRes = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: {
        type: 'group',
        name: 'Core Team',
        participantIds: [bob.user.id, cara.user.id],
      },
    });
    assert.equal(groupRes.status, 201);
    assert.equal(groupRes.body.conversation.type, 'group');
    assert.equal(groupRes.body.conversation.name, 'Core Team');
    assert.equal(groupRes.body.conversation.participantIds.length, 3);
  });

  it('enforces participant authorization on conversations and messages', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const eve = await registerUser('Eve', 'eve@example.com');

    const conv = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { participantId: bob.user.id },
    });
    const convId = conv.body.conversation.id;

    // Eve cannot view, read, or send in Alice <-> Bob conversation
    assert.equal(
      (
        await invokeApp(app, 'GET', `/api/conversations/${convId}`, {
          headers: { Authorization: `Bearer ${eve.accessToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApp(app, 'GET', `/api/conversations/${convId}/messages`, {
          headers: { Authorization: `Bearer ${eve.accessToken}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApp(app, 'POST', `/api/conversations/${convId}/messages`, {
          headers: { Authorization: `Bearer ${eve.accessToken}` },
          body: { content: 'Spying' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApp(app, 'PATCH', `/api/conversations/${convId}/read`, {
          headers: { Authorization: `Bearer ${eve.accessToken}` },
        })
      ).status,
      403
    );
  });

  it('handles sending, replies, pagination, delivery/read status, notifications, edit, and delete', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const conv = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { participantId: bob.user.id },
    });
    const convId = conv.body.conversation.id;

    // Alice sends 3 messages (3rd replies to 1st)
    const m1 = await invokeApp(app, 'POST', `/api/conversations/${convId}/messages`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'First message' },
    });
    assert.equal(m1.status, 201);
    assert.equal(m1.body.message.status, 'sent');

    await new Promise((r) => setTimeout(r, 5));
    const m2 = await invokeApp(app, 'POST', `/api/conversations/${convId}/messages`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { content: 'Second message' },
    });
    assert.equal(m2.status, 201);

    await new Promise((r) => setTimeout(r, 5));
    const m3 = await invokeApp(app, 'POST', `/api/conversations/${convId}/messages`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: {
        content: 'Reply to first',
        replyToId: m1.body.message.id,
      },
    });
    assert.equal(m3.status, 201);
    assert.equal(m3.body.message.replyToId, m1.body.message.id);
    assert.equal(m3.body.message.replyTo.content, 'First message');

    // Bob received 3 new_message notifications (none for Alice)
    assert.equal(notificationsCollection.docs.length, 3);
    assert.equal(
      notificationsCollection.docs.every(
        (n) => n.recipientId === bob.user.id && n.type === 'new_message'
      ),
      true
    );

    // Bob lists conversations -> unreadCount = 3
    const bobConvs = await invokeApp(app, 'GET', '/api/conversations', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobConvs.body.conversations[0].unreadCount, 3);
    assert.equal(
      bobConvs.body.conversations[0].lastMessage.content,
      'Reply to first'
    );

    // Pagination: limit=2, order=newest -> 2 messages + hasMore=true, status becomes delivered
    const page1 = await invokeApp(
      app,
      'GET',
      `/api/conversations/${convId}/messages?page=1&limit=2&order=newest`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.body.messages.length, 2);
    assert.equal(page1.body.pagination.hasMore, true);
    assert.equal(page1.body.messages[0].status, 'delivered');

    // Bob marks conversation as read
    const readRes = await invokeApp(
      app,
      'PATCH',
      `/api/conversations/${convId}/read`,
      { headers: { Authorization: `Bearer ${bob.accessToken}` } }
    );
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.modifiedCount, 3);

    const bobConvsAfterRead = await invokeApp(app, 'GET', '/api/conversations', {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobConvsAfterRead.body.conversations[0].unreadCount, 0);

    // Bob cannot edit or delete Alice's message
    assert.equal(
      (
        await invokeApp(app, 'PATCH', `/api/messages/${m3.body.message.id}`, {
          headers: { Authorization: `Bearer ${bob.accessToken}` },
          body: { content: 'Tampered' },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await invokeApp(app, 'DELETE', `/api/messages/${m3.body.message.id}`, {
          headers: { Authorization: `Bearer ${bob.accessToken}` },
        })
      ).status,
      403
    );

    // Alice edits m3 -> lastMessage updates
    const editRes = await invokeApp(
      app,
      'PATCH',
      `/api/messages/${m3.body.message.id}`,
      {
        headers: { Authorization: `Bearer ${alice.accessToken}` },
        body: { content: 'Edited reply' },
      }
    );
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.message.isEdited, true);

    const convAfterEdit = await invokeApp(app, 'GET', `/api/conversations/${convId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(convAfterEdit.body.conversation.lastMessage.content, 'Edited reply');

    // Alice deletes m3 -> lastMessage falls back to m2
    const delRes = await invokeApp(
      app,
      'DELETE',
      `/api/messages/${m3.body.message.id}`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(delRes.status, 200);

    const convAfterDel = await invokeApp(app, 'GET', `/api/conversations/${convId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(convAfterDel.body.conversation.lastMessage.content, 'Second message');
  });

  it('creates expected MongoDB indexes on conversations and messages collections', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const conv = await invokeApp(app, 'POST', '/api/conversations', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { participantId: bob.user.id },
    });
    await invokeApp(
      app,
      'POST',
      `/api/conversations/${conv.body.conversation.id}/messages`,
      {
        headers: { Authorization: `Bearer ${alice.accessToken}` },
        body: { content: 'Index check' },
      }
    );

    assert.equal(
      conversationsCollection.indexes.some(
        (idx) => idx.spec.directKey === 1 && idx.opts?.unique === true
      ),
      true
    );
    assert.equal(
      conversationsCollection.indexes.some(
        (idx) => idx.spec.participants === 1 && idx.spec.updatedAt === -1
      ),
      true
    );
    assert.equal(
      messagesCollection.indexes.some(
        (idx) => idx.spec.conversationId === 1 && idx.spec.createdAt === -1
      ),
      true
    );
  });
});
