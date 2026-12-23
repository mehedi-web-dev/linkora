const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { MongoClient } = require('mongodb');
const mongo = require('../db/mongo');
const { app } = require('../index');

function invokeApp(expressApp, method, url) {
  return new Promise((resolve, reject) => {
    const req = new Readable({ read() {} });
    req.push(null);
    req.method = method;
    req.url = url;
    req.headers = {};
    req.socket = {};

    const headers = {};
    let body = '';

    const res = {
      statusCode: 200,
      setHeader(name, value) {
        headers[name.toLowerCase()] = value;
      },
      getHeader(name) {
        return headers[name.toLowerCase()];
      },
      removeHeader(name) {
        delete headers[name.toLowerCase()];
      },
      writeHead(code) {
        this.statusCode = code;
      },
      write(chunk) {
        body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      },
      end(chunk) {
        if (chunk) {
          this.write(chunk);
        }
        try {
          resolve({
            status: this.statusCode,
            body: body ? JSON.parse(body) : null,
          });
        } catch (err) {
          reject(err);
        }
      },
    };

    expressApp(req, res, reject);
  });
}

describe('db/mongo', () => {
  const originalUri = process.env.MONGODB_URI;
  const originalDbName = process.env.DB_NAME;

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env.MONGODB_URI = originalUri;
    process.env.DB_NAME = originalDbName;
  });

  it('throws when MONGODB_URI is missing', async () => {
    delete process.env.MONGODB_URI;
    process.env.DB_NAME = 'linkora';

    await assert.rejects(() => mongo.connectToDatabase(), {
      message: 'MONGODB_URI environment variable is not set',
    });
  });

  it('throws when DB_NAME is missing', async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    delete process.env.DB_NAME;

    await assert.rejects(() => mongo.connectToDatabase(), {
      message: 'DB_NAME environment variable is not set',
    });
  });

  it('throws from getDb() before connecting', () => {
    assert.throws(() => mongo.getDb(), {
      message: 'Database not connected. Call connectToDatabase() first.',
    });
  });

  it('reports disconnected health before connecting', async () => {
    const health = await mongo.checkDatabaseHealth();
    assert.deepEqual(health, {
      connected: false,
      error: 'Database not connected',
    });
  });

  it('connects, reuses connection, checks health, and closes cleanly', async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
    };

    const connectMock = mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    const closeMock = mock.method(MongoClient.prototype, 'close', async () => {});

    const first = await mongo.connectToDatabase();
    const second = await mongo.connectToDatabase();

    assert.equal(connectMock.mock.callCount(), 1);
    assert.equal(first.db, fakeDb);
    assert.equal(second.db, fakeDb);
    assert.equal(mongo.getDb(), fakeDb);

    const health = await mongo.checkDatabaseHealth();
    assert.deepEqual(health, { connected: true });

    await mongo.closeDatabaseConnection();
    assert.equal(closeMock.mock.callCount(), 1);
  });

  it('handles ping failure in checkDatabaseHealth()', async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';

    let shouldFail = false;
    const fakeDb = {
      command: mock.fn(async () => {
        if (shouldFail) {
          throw new Error('topology closed');
        }
        return { ok: 1 };
      }),
    };

    mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    mock.method(MongoClient.prototype, 'close', async () => {});

    await mongo.connectToDatabase();
    shouldFail = true;

    const health = await mongo.checkDatabaseHealth();
    assert.deepEqual(health, {
      connected: false,
      error: 'topology closed',
    });
  });
});

describe('Express endpoints', () => {
  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
  });

  it('GET / returns running message', async () => {
    const res = await invokeApp(app, 'GET', '/');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { message: 'linkora-server is running' });
  });

  it('GET /health returns 503 when MongoDB is disconnected', async () => {
    const res = await invokeApp(app, 'GET', '/health');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'degraded');
    assert.equal(res.body.database, 'disconnected');
    assert.equal(typeof res.body.error, 'string');
  });

  it('GET /health returns 200 when MongoDB is connected', async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
    };

    mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    mock.method(MongoClient.prototype, 'close', async () => {});

    await mongo.connectToDatabase();

    const res = await invokeApp(app, 'GET', '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      status: 'ok',
      database: 'connected',
    });
  });
});
