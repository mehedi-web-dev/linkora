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
    if ('$exists' in condition) {
      const exists = value !== undefined;
      if (exists !== Boolean(condition.$exists)) return false;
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

  if (Array.isArray(value)) {
    return value.some((item) => String(item) === String(condition));
  }
  if (condition instanceof ObjectId || value instanceof ObjectId) {
    return String(value) === String(condition);
  }
  return comparableValue(value) === comparableValue(condition);
}

function matchesFilter(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!condition.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!condition.every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const value = getNested(doc, key);
    if (!matchesCondition(value, condition)) return false;
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!projection) return { ...doc };
  const clone = { ...doc };
  for (const [k, v] of Object.entries(projection)) {
    if (v === 0) {
      delete clone[k];
    }
  }
  return clone;
}

function createMemoryCollection(initialDocs = []) {
  const docs = initialDocs.map((d) => ({ ...d }));

  return {
    _docs: docs,
    async createIndex() {
      return 'ok';
    },
    async findOne(filter = {}, options = {}) {
      const found = docs.find((d) => matchesFilter(d, filter));
      return found ? applyProjection(found, options.projection) : null;
    },
    find(filter = {}, options = {}) {
      let result = docs
        .filter((d) => matchesFilter(d, filter))
        .map((d) => applyProjection(d, options.projection));
      let skipCount = 0;
      let limitCount = Infinity;

      const cursor = {
        sort(sortSpec = {}) {
          const entries = Object.entries(sortSpec);
          result = [...result].sort((a, b) => {
            for (const [field, dir] of entries) {
              const va = comparableValue(getNested(a, field)) ?? 0;
              const vb = comparableValue(getNested(b, field)) ?? 0;
              if (va < vb) return dir === -1 ? 1 : -1;
              if (va > vb) return dir === -1 ? -1 : 1;
            }
            return 0;
          });
          return cursor;
        },
        skip(n) {
          skipCount = n;
          return cursor;
        },
        limit(n) {
          limitCount = n;
          return cursor;
        },
        async toArray() {
          return result.slice(skipCount, skipCount + limitCount);
        },
      };
      return cursor;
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
    async deleteMany(filter) {
      let deletedCount = 0;
      for (let i = docs.length - 1; i >= 0; i -= 1) {
        if (matchesFilter(docs[i], filter)) {
          docs.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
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

describe('Admin Content Moderation & Reports API (Phase 8C)', () => {
  const originalEnv = { ...process.env };
  let db;
  let adminUser;
  let alice;
  let bob;
  let post1;
  let post2;
  let commentRoot;
  let commentReply;
  let unrelatedComment;
  let group1;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = 'mongodb://localhost:27017/linkora_test';
    process.env.DB_NAME = 'linkora_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-key-32-characters';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-key-32-characters';

    const now = new Date();
    const passwordHash = await bcrypt.hash('Password123!', 4);

    adminUser = {
      _id: new ObjectId(),
      name: 'Mod Admin',
      email: 'mod@linkora.test',
      passwordHash,
      role: 'admin',
      status: 'active',
      createdAt: now,
    };
    alice = {
      _id: new ObjectId(),
      name: 'Alice Author',
      email: 'alice@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: now,
    };
    bob = {
      _id: new ObjectId(),
      name: 'Bob Reporter',
      email: 'bob@linkora.test',
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: now,
    };

    post1 = {
      _id: new ObjectId(),
      authorId: String(alice._id),
      content: 'Spam promo post to moderate',
      visibility: 'public',
      createdAt: new Date(now.getTime() - 10000),
      updatedAt: new Date(now.getTime() - 10000),
    };
    post2 = {
      _id: new ObjectId(),
      authorId: String(bob._id),
      content: 'Normal friendly update',
      visibility: 'friends',
      createdAt: now,
      updatedAt: now,
    };

    commentRoot = {
      _id: new ObjectId(),
      postId: String(post1._id),
      authorId: String(bob._id),
      parentId: null,
      content: 'Root comment on post1',
      createdAt: now,
    };
    commentReply = {
      _id: new ObjectId(),
      postId: String(post1._id),
      authorId: String(alice._id),
      parentId: String(commentRoot._id),
      content: 'Nested reply on root comment',
      createdAt: now,
    };
    unrelatedComment = {
      _id: new ObjectId(),
      postId: String(post2._id),
      authorId: String(bob._id),
      parentId: null,
      content: 'Unrelated comment on post2',
      createdAt: now,
    };

    group1 = {
      _id: new ObjectId(),
      name: 'Engineering Hub',
      description: 'Backend and frontend builders',
      privacy: 'public',
      creatorId: String(alice._id),
      createdAt: now,
    };

    db = createMemoryDb({
      adminAccounts: [adminUser],
      users: [alice, bob],
      posts: [post1, post2],
      reactions: [
        { _id: new ObjectId(), postId: String(post1._id), userId: String(bob._id), type: 'like' },
      ],
      comments: [commentRoot, commentReply, unrelatedComment],
      groups: [group1],
      groupMembers: [
        { _id: new ObjectId(), groupId: String(group1._id), userId: String(alice._id), role: 'owner', status: 'approved' },
        { _id: new ObjectId(), groupId: String(group1._id), userId: String(bob._id), role: 'member', status: 'pending' },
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

  it('denies unauthenticated and regular user access to moderation endpoints', async () => {
    const unauth = await invokeApp(app, 'GET', '/api/admin/posts');
    assert.equal(unauth.status, 401);

    const userToken = signAccessToken(alice);
    for (const [method, url] of [
      ['GET', '/api/admin/posts'],
      ['GET', `/api/admin/posts/${post1._id}`],
      ['DELETE', `/api/admin/posts/${post1._id}`],
      ['GET', '/api/admin/comments'],
      ['DELETE', `/api/admin/comments/${commentRoot._id}`],
      ['GET', '/api/admin/groups'],
      ['GET', `/api/admin/groups/${group1._id}`],
      ['GET', '/api/admin/reports'],
    ]) {
      const res = await invokeApp(app, method, url, {
        headers: { authorization: `Bearer ${userToken}` },
      });
      assert.equal(res.status, 401, `Expected 401 for ${method} ${url}`);
    }
  });

  it('lists, searches, inspects, and deletes posts with cascade cleanup and audit logging', async () => {
    const adminToken = signAdminAccessToken(adminUser);

    const listRes = await invokeApp(
      app,
      'GET',
      '/api/admin/posts?search=Spam&page=1&limit=10',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.posts.length, 1);
    assert.equal(listRes.body.posts[0].author.email, 'alice@linkora.test');
    assert.equal(listRes.body.posts[0].author.passwordHash, undefined);

    const detailRes = await invokeApp(
      app,
      'GET',
      `/api/admin/posts/${post1._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.post.reactionCount, 1);
    assert.equal(detailRes.body.post.commentCount, 2);

    const delRes = await invokeApp(
      app,
      'DELETE',
      `/api/admin/posts/${post1._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(delRes.status, 200);

    // Unrelated post2 and its comment remain intact
    const remainingPosts = await db.collection('posts').find({}).toArray();
    assert.equal(remainingPosts.length, 1);
    assert.equal(String(remainingPosts[0]._id), String(post2._id));

    const remainingComments = await db.collection('comments').find({}).toArray();
    assert.equal(remainingComments.length, 1);
    assert.equal(String(remainingComments[0]._id), String(unrelatedComment._id));

    const logs = await db.collection('adminAuditLogs').find({ action: 'post.delete' }).toArray();
    assert.equal(logs.length, 1);
    assert.equal(String(logs[0].targetId), String(post1._id));
  });

  it('lists comments with post/author info and cascade-deletes replies with audit logging', async () => {
    const adminToken = signAdminAccessToken(adminUser);

    const listRes = await invokeApp(
      app,
      'GET',
      `/api/admin/comments?postId=${post1._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.comments.length, 2);
    assert.ok(listRes.body.comments[0].author);
    assert.equal(listRes.body.comments[0].post.id, String(post1._id));

    const delRes = await invokeApp(
      app,
      'DELETE',
      `/api/admin/comments/${commentRoot._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.deletedCount, 2);

    const remaining = await db.collection('comments').find({}).toArray();
    assert.equal(remaining.length, 1);
    assert.equal(String(remaining[0]._id), String(unrelatedComment._id));

    const logs = await db.collection('adminAuditLogs').find({ action: 'comment.delete' }).toArray();
    assert.equal(logs.length, 1);
    assert.equal(logs[0].metadata.deletedCount, 2);
  });

  it('retrieves groups with member counts, pending request counts, and creator info', async () => {
    const adminToken = signAdminAccessToken(adminUser);

    const listRes = await invokeApp(
      app,
      'GET',
      '/api/admin/groups?search=Engineering',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.groups.length, 1);
    assert.equal(listRes.body.groups[0].memberCount, 1);
    assert.equal(listRes.body.groups[0].creator.email, 'alice@linkora.test');
    assert.equal(listRes.body.groups[0].creator.passwordHash, undefined);

    const detailRes = await invokeApp(
      app,
      'GET',
      `/api/admin/groups/${group1._id}`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.group.memberCount, 1);
    assert.equal(detailRes.body.group.pendingRequestCount, 1);
  });

  it('handles user report submission, duplicate prevention, and admin resolve/dismiss workflows', async () => {
    const bobToken = signAccessToken(bob);
    const aliceToken = signAccessToken(alice);
    const adminToken = signAdminAccessToken(adminUser);

    // Self-report rejected
    const selfReport = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${bobToken}` },
      body: { targetType: 'user', targetId: String(bob._id), reason: 'spam' },
    });
    assert.equal(selfReport.status, 400);

    // Own post report rejected
    const ownPostReport = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${aliceToken}` },
      body: { targetType: 'post', targetId: String(post1._id), reason: 'spam' },
    });
    assert.equal(ownPostReport.status, 400);

    // Valid post report by Bob
    const createPostReport = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${bobToken}` },
      body: {
        targetType: 'post',
        targetId: String(post1._id),
        reason: 'spam',
        details: 'Unsolicited promotional link',
      },
    });
    assert.equal(createPostReport.status, 201);
    const reportId = createPostReport.body.report.id;

    // Duplicate pending report rejected
    const dupReport = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${bobToken}` },
      body: { targetType: 'post', targetId: String(post1._id), reason: 'spam' },
    });
    assert.equal(dupReport.status, 409);

    // Valid user report by Bob against Alice
    const createUserReport = await invokeApp(app, 'POST', '/api/reports', {
      headers: { authorization: `Bearer ${bobToken}` },
      body: { targetType: 'user', targetId: String(alice._id), reason: 'harassment' },
    });
    assert.equal(createUserReport.status, 201);
    const userReportId = createUserReport.body.report.id;

    // Admin lists pending reports
    const listReports = await invokeApp(
      app,
      'GET',
      '/api/admin/reports?status=pending',
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(listReports.status, 200);
    assert.equal(listReports.body.reports.length, 2);

    // Resolve first report
    const resolveRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/reports/${reportId}/resolve`,
      {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { resolutionNote: 'Removed spam post' },
      }
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.report.status, 'resolved');

    // Re-resolving rejected
    const doubleResolve = await invokeApp(
      app,
      'PATCH',
      `/api/admin/reports/${reportId}/dismiss`,
      { headers: { authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(doubleResolve.status, 400);

    // Dismiss second report
    const dismissRes = await invokeApp(
      app,
      'PATCH',
      `/api/admin/reports/${userReportId}/dismiss`,
      {
        headers: { authorization: `Bearer ${adminToken}` },
        body: { resolutionNote: 'No policy violation found' },
      }
    );
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.body.report.status, 'dismissed');

    const logs = await db
      .collection('adminAuditLogs')
      .find({ action: { $in: ['report.resolve', 'report.dismiss'] } })
      .toArray();
    assert.equal(logs.length, 2);
  });
});
