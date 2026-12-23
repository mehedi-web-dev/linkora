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
    async deleteOne(query) {
      const idx = docs.findIndex((d) => matchesQuery(d, query));
      if (idx === -1) {
        return { deletedCount: 0 };
      }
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

describe('Groups & Communities API', () => {
  let usersCol;
  let groupsCol;
  let groupMembersCol;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
    process.env.NODE_ENV = 'test';

    await mongo.closeDatabaseConnection();
    usersCol = createInMemoryCollection();
    groupsCol = createInMemoryCollection();
    groupMembersCol = createInMemoryCollection();

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
      collection: mock.fn((name) => {
        if (name === 'users') return usersCol;
        if (name === 'groups') return groupsCol;
        if (name === 'groupMembers') return groupMembersCol;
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

  it('requires JWT authentication on groups endpoints', async () => {
    const listRes = await invokeApp(app, 'GET', '/api/groups');
    assert.equal(listRes.status, 401);

    const createRes = await invokeApp(app, 'POST', '/api/groups', {
      body: { name: 'Developers' },
    });
    assert.equal(createRes.status, 401);
  });

  it('creates groups, validates fields, searches, and lists current user groups', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const auth = { Authorization: `Bearer ${alice.accessToken}` };

    const shortName = await invokeApp(app, 'POST', '/api/groups', {
      headers: auth,
      body: { name: 'A' },
    });
    assert.equal(shortName.status, 400);

    const badPrivacy = await invokeApp(app, 'POST', '/api/groups', {
      headers: auth,
      body: { name: 'NodeJS', privacy: 'secret' },
    });
    assert.equal(badPrivacy.status, 400);

    const badAvatar = await invokeApp(app, 'POST', '/api/groups', {
      headers: auth,
      body: { name: 'NodeJS', avatar: 'javascript:alert(1)' },
    });
    assert.equal(badAvatar.status, 400);

    const created = await invokeApp(app, 'POST', '/api/groups', {
      headers: auth,
      body: {
        name: 'TypeScript Builders',
        description: 'Community for TS & Node developers',
        avatar: 'https://cdn.example.com/avatar.png',
        cover: 'https://cdn.example.com/cover.png',
        privacy: 'public',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.group.name, 'TypeScript Builders');
    assert.equal(created.body.group.myRole, 'owner');
    assert.equal(created.body.group.memberCount, 1);

    const myGroups = await invokeApp(app, 'GET', '/api/groups/me', { headers: auth });
    assert.equal(myGroups.status, 200);
    assert.equal(myGroups.body.groups.length, 1);

    const search = await invokeApp(app, 'GET', '/api/groups/search?q=TypeScript', {
      headers: auth,
    });
    assert.equal(search.status, 200);
    assert.equal(search.body.groups.length, 1);
  });

  it('handles public group join, duplicate prevention, leave, and owner leave guard', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const created = await invokeApp(app, 'POST', '/api/groups', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { name: 'Public Devs', privacy: 'public' },
    });
    const groupId = created.body.group.id;

    // Owner cannot leave
    const ownerLeave = await invokeApp(app, 'POST', `/api/groups/${groupId}/leave`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(ownerLeave.status, 400);

    // Bob joins public group
    const bobJoin = await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobJoin.status, 201);
    assert.equal(bobJoin.body.membership.status, 'accepted');

    // Duplicate join rejected
    const dupJoin = await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(dupJoin.status, 409);

    // Bob leaves
    const bobLeave = await invokeApp(app, 'POST', `/api/groups/${groupId}/leave`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobLeave.status, 200);
  });

  it('handles private group join requests, privacy checks, and approve/reject flows', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');

    const created = await invokeApp(app, 'POST', '/api/groups', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { name: 'Private Founders', privacy: 'private' },
    });
    const groupId = created.body.group.id;

    // Non-member cannot view private group members
    const deniedMembers = await invokeApp(app, 'GET', `/api/groups/${groupId}/members`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(deniedMembers.status, 403);

    // Bob and Carol request to join
    const bobReq = await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobReq.status, 202);
    assert.equal(bobReq.body.membership.status, 'pending');

    // Duplicate request rejected
    const dupReq = await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(dupReq.status, 409);

    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });

    // Non-moderator cannot list or approve requests
    const bobListReqs = await invokeApp(app, 'GET', `/api/groups/${groupId}/requests`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(bobListReqs.status, 403);

    // Alice approves Bob and rejects Carol
    const approveBob = await invokeApp(
      app,
      'POST',
      `/api/groups/${groupId}/requests/${bob.user.id}/approve`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(approveBob.status, 200);

    const rejectCarol = await invokeApp(
      app,
      'POST',
      `/api/groups/${groupId}/requests/${carol.user.id}/reject`,
      { headers: { Authorization: `Bearer ${alice.accessToken}` } }
    );
    assert.equal(rejectCarol.status, 200);

    // Now Bob can view private group members
    const membersRes = await invokeApp(app, 'GET', `/api/groups/${groupId}/members`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(membersRes.status, 200);
    assert.equal(membersRes.body.members.length, 2);
  });

  it('enforces role-based permissions and ownership checks across update, roles, remove, and delete', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');
    const carol = await registerUser('Carol', 'carol@example.com');
    const dave = await registerUser('Dave', 'dave@example.com');

    const created = await invokeApp(app, 'POST', '/api/groups', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { name: 'Role Hierarchy Group', privacy: 'public' },
    });
    const groupId = created.body.group.id;

    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
    });
    await invokeApp(app, 'POST', `/api/groups/${groupId}/join`, {
      headers: { Authorization: `Bearer ${dave.accessToken}` },
    });

    // Owner promotes Bob to admin and Carol to moderator
    const makeAdmin = await invokeApp(
      app,
      'PATCH',
      `/api/groups/${groupId}/members/${bob.user.id}/role`,
      {
        headers: { Authorization: `Bearer ${alice.accessToken}` },
        body: { role: 'admin' },
      }
    );
    assert.equal(makeAdmin.status, 200);

    const makeMod = await invokeApp(
      app,
      'PATCH',
      `/api/groups/${groupId}/members/${carol.user.id}/role`,
      {
        headers: { Authorization: `Bearer ${bob.accessToken}` },
        body: { role: 'moderator' },
      }
    );
    assert.equal(makeMod.status, 200);

    // Moderator cannot update group settings
    const modUpdate = await invokeApp(app, 'PATCH', `/api/groups/${groupId}`, {
      headers: { Authorization: `Bearer ${carol.accessToken}` },
      body: { description: 'Mod edit' },
    });
    assert.equal(modUpdate.status, 403);

    // Admin can update group settings
    const adminUpdate = await invokeApp(app, 'PATCH', `/api/groups/${groupId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
      body: { description: 'Updated by admin' },
    });
    assert.equal(adminUpdate.status, 200);
    assert.equal(adminUpdate.body.group.description, 'Updated by admin');

    // Moderator cannot remove admin, but can remove member Dave
    const modRemoveAdmin = await invokeApp(
      app,
      'DELETE',
      `/api/groups/${groupId}/members/${bob.user.id}`,
      { headers: { Authorization: `Bearer ${carol.accessToken}` } }
    );
    assert.equal(modRemoveAdmin.status, 403);

    const modRemoveMember = await invokeApp(
      app,
      'DELETE',
      `/api/groups/${groupId}/members/${dave.user.id}`,
      { headers: { Authorization: `Bearer ${carol.accessToken}` } }
    );
    assert.equal(modRemoveMember.status, 200);

    // Admin cannot delete group (owner only)
    const adminDelete = await invokeApp(app, 'DELETE', `/api/groups/${groupId}`, {
      headers: { Authorization: `Bearer ${bob.accessToken}` },
    });
    assert.equal(adminDelete.status, 403);

    // Owner deletes group
    const ownerDelete = await invokeApp(app, 'DELETE', `/api/groups/${groupId}`, {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
    });
    assert.equal(ownerDelete.status, 200);
    assert.equal(groupMembersCol.docs.length, 0);
  });

  it('creates expected MongoDB indexes on groups and groupMembers collections', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    await invokeApp(app, 'POST', '/api/groups', {
      headers: { Authorization: `Bearer ${alice.accessToken}` },
      body: { name: 'Indexed Group' },
    });

    assert.equal(groupsCol.indexes.some((i) => i.spec.name === 1), true);
    assert.equal(
      groupsCol.indexes.some((i) => i.spec.privacy === 1 && i.spec.createdAt === -1),
      true
    );
    assert.equal(groupsCol.indexes.some((i) => i.spec.creatorId === 1), true);

    assert.equal(
      groupMembersCol.indexes.some(
        (i) => i.spec.groupId === 1 && i.spec.userId === 1 && i.opts.unique === true
      ),
      true
    );
    assert.equal(
      groupMembersCol.indexes.some(
        (i) => i.spec.groupId === 1 && i.spec.status === 1 && i.spec.role === 1
      ),
      true
    );
    assert.equal(
      groupMembersCol.indexes.some((i) => i.spec.userId === 1 && i.spec.status === 1),
      true
    );
  });
});
