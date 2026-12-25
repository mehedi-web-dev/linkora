const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { getRefreshCookieOptions, parseCookies } = require('./jwt');

const ADMIN_REFRESH_COOKIE_NAME = 'adminRefreshToken';
const ADMIN_AUDIENCE = 'linkora-admin';

function getAdminSecret(primaryEnvName, fallbackEnvName, domainLabel) {
  const direct = process.env[primaryEnvName];
  if (direct) return direct;

  const fallbackBase = process.env[fallbackEnvName];
  if (fallbackBase) {
    return crypto
      .createHmac('sha256', fallbackBase)
      .update(domainLabel)
      .digest('hex');
  }

  throw new Error(`${primaryEnvName} environment variable is not set`);
}

function signAdminAccessToken(admin) {
  const secret = getAdminSecret(
    'ADMIN_JWT_ACCESS_SECRET',
    'JWT_ACCESS_SECRET',
    'linkora-admin-access-v1'
  );
  const expiresIn = process.env.ADMIN_JWT_ACCESS_EXPIRES_IN || '15m';
  return jwt.sign(
    {
      sub: String(admin._id),
      email: admin.email,
      role: admin.role === 'super_admin' ? 'super_admin' : 'admin',
      tokenType: 'admin_access',
    },
    secret,
    { expiresIn, audience: ADMIN_AUDIENCE }
  );
}

function signAdminRefreshToken(admin) {
  const secret = getAdminSecret(
    'ADMIN_JWT_REFRESH_SECRET',
    'JWT_REFRESH_SECRET',
    'linkora-admin-refresh-v1'
  );
  const expiresIn = process.env.ADMIN_JWT_REFRESH_EXPIRES_IN || '7d';
  return jwt.sign(
    {
      sub: String(admin._id),
      tokenType: 'admin_refresh',
    },
    secret,
    { expiresIn, audience: ADMIN_AUDIENCE }
  );
}

function verifyAdminAccessToken(token) {
  const secret = getAdminSecret(
    'ADMIN_JWT_ACCESS_SECRET',
    'JWT_ACCESS_SECRET',
    'linkora-admin-access-v1'
  );
  const payload = jwt.verify(token, secret, { audience: ADMIN_AUDIENCE });
  if (!payload || payload.tokenType !== 'admin_access' || !payload.sub) {
    throw new Error('Invalid admin access token');
  }
  return payload;
}

function verifyAdminRefreshToken(token) {
  const secret = getAdminSecret(
    'ADMIN_JWT_REFRESH_SECRET',
    'JWT_REFRESH_SECRET',
    'linkora-admin-refresh-v1'
  );
  const payload = jwt.verify(token, secret, { audience: ADMIN_AUDIENCE });
  if (!payload || payload.tokenType !== 'admin_refresh' || !payload.sub) {
    throw new Error('Invalid admin refresh token');
  }
  return payload;
}

function getAdminRefreshCookieOptions() {
  const base = getRefreshCookieOptions();
  return {
    ...base,
    path: '/api/admin/auth',
  };
}

module.exports = {
  ADMIN_REFRESH_COOKIE_NAME,
  signAdminAccessToken,
  signAdminRefreshToken,
  verifyAdminAccessToken,
  verifyAdminRefreshToken,
  getAdminRefreshCookieOptions,
  parseCookies,
};
