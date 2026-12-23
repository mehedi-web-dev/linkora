const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable, PassThrough } = require('node:stream');
const { MongoClient } = require('mongodb');
const mongo = require('../db/mongo');
const serverlessHandler = require('../api/index');
const { app } = require('../index');
const { parseAllowedOrigins } = require('../middleware/cors');
const { getRefreshCookieOptions } = require('../utils/jwt');

function invokeHandler(handlerFn, method, url, { body, headers = {} } = {}) {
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
      status(code) {
        this.statusCode = code;
        return this;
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

    Promise.resolve(handlerFn(req, res)).catch(reject);
  });
}

describe('Vercel Serverless, CORS & Cookie Setup', () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    await mongo.closeDatabaseConnection();
  });

  afterEach(async () => {
    mock.restoreAll();
    await mongo.closeDatabaseConnection();
    process.env = { ...originalEnv };
  });

  it('has valid vercel.json rewrite pointing to /api/index.js', () => {
    const raw = fs.readFileSync(
      path.join(__dirname, '..', 'vercel.json'),
      'utf8'
    );
    const config = JSON.parse(raw);
    assert.equal(config.version, 2);
    assert.ok(Array.isArray(config.rewrites));
    assert.deepEqual(config.rewrites[0], {
      source: '/(.*)',
      destination: '/api/index.js',
    });
  });

  it('connects MongoDB on cold start and reuses cached connection on warm invocations', async () => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
    process.env.DB_NAME = 'linkora';

    const fakeDb = {
      command: mock.fn(async () => ({ ok: 1 })),
    };
    const connectSpy = mock.method(MongoClient.prototype, 'connect', async function () {
      return this;
    });
    mock.method(MongoClient.prototype, 'db', () => fakeDb);
    mock.method(MongoClient.prototype, 'close', async () => {});

    // Cold start
    const res1 = await invokeHandler(serverlessHandler, 'GET', '/health');
    assert.equal(res1.status, 200);
    assert.equal(res1.body.status, 'ok');
    assert.equal(connectSpy.mock.callCount(), 1);

    // Warm invocation reuses cached connection
    const res2 = await invokeHandler(serverlessHandler, 'GET', '/');
    assert.equal(res2.status, 200);
    assert.equal(res2.body.message, 'linkora-server is running');
    assert.equal(connectSpy.mock.callCount(), 1);
  });

  it('handles MongoDB connection failure gracefully in serverless handler', async () => {
    delete process.env.MONGODB_URI;
    delete process.env.DB_NAME;

    const res = await invokeHandler(serverlessHandler, 'GET', '/health');
    assert.equal(res.status, 503);
    assert.equal(res.body.status, 'degraded');
  });

  it('enforces CORS_ORIGIN allowlist with credentials and OPTIONS preflight without wildcard', async () => {
    process.env.CORS_ORIGIN =
      'https://linkora.vercel.app, http://localhost:3001, *';

    const parsed = parseAllowedOrigins(process.env.CORS_ORIGIN);
    assert.equal(parsed.has('*'), false);
    assert.equal(parsed.has('https://linkora.vercel.app'), true);
    assert.equal(parsed.has('http://localhost:3001'), true);

    const preflightAllowed = await invokeHandler(app, 'OPTIONS', '/api/auth/login', {
      headers: { Origin: 'https://linkora.vercel.app' },
    });
    assert.equal(preflightAllowed.status, 204);
    assert.equal(
      preflightAllowed.headers['access-control-allow-origin'],
      'https://linkora.vercel.app'
    );
    assert.equal(
      preflightAllowed.headers['access-control-allow-credentials'],
      'true'
    );
    assert.match(preflightAllowed.headers['access-control-allow-methods'], /POST/);

    const disallowed = await invokeHandler(app, 'GET', '/', {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(disallowed.status, 200);
    assert.equal(disallowed.headers['access-control-allow-origin'], undefined);
    assert.equal(
      disallowed.headers['access-control-allow-credentials'],
      undefined
    );
  });

  it('configures refresh cookie SameSite securely for same-site and cross-origin deployments', () => {
    // Development
    process.env.NODE_ENV = 'development';
    delete process.env.CORS_ORIGIN;
    delete process.env.COOKIE_SAME_SITE;
    const devOpts = getRefreshCookieOptions();
    assert.equal(devOpts.sameSite, 'lax');
    assert.equal(devOpts.secure, false);

    // Same-site production
    process.env.NODE_ENV = 'production';
    const sameSiteProd = getRefreshCookieOptions();
    assert.equal(sameSiteProd.sameSite, 'strict');
    assert.equal(sameSiteProd.secure, true);

    // Cross-origin production (CORS_ORIGIN configured)
    process.env.CORS_ORIGIN = 'https://linkora.vercel.app';
    const crossOriginProd = getRefreshCookieOptions();
    assert.equal(crossOriginProd.sameSite, 'none');
    assert.equal(crossOriginProd.secure, true);

    // Explicit COOKIE_SAME_SITE override
    process.env.COOKIE_SAME_SITE = 'lax';
    const overrideProd = getRefreshCookieOptions();
    assert.equal(overrideProd.sameSite, 'lax');
    assert.equal(overrideProd.secure, true);
  });
});
