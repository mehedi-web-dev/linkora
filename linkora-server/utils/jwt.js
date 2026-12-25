const jwt = require('jsonwebtoken');

const REFRESH_COOKIE_NAME = 'refreshToken';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getRequiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} environment variable is not set`);
  }
  return value;
}

/**
 * Sign a short-lived JWT access token for a user.
 * @param {{ _id: unknown, email: string }} user
 * @returns {string}
 */
function signAccessToken(user) {
  const secret = getRequiredEnv('JWT_ACCESS_SECRET');
  const expiresIn = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
  return jwt.sign(
    { sub: String(user._id), email: user.email },
    secret,
    { expiresIn }
  );
}

/**
 * Sign a long-lived JWT refresh token for a user.
 * @param {{ _id: unknown }} user
 * @returns {string}
 */
function signRefreshToken(user) {
  const secret = getRequiredEnv('JWT_REFRESH_SECRET');
  const expiresIn = process.env.JWT_REFRESH_EXPIRES_IN || '7d';
  return jwt.sign(
    { sub: String(user._id) },
    secret,
    { expiresIn }
  );
}

/**
 * Verify a JWT access token and return its decoded payload.
 * @param {string} token
 * @returns {import('jsonwebtoken').JwtPayload}
 */
function verifyAccessToken(token) {
  const payload = jwt.verify(token, getRequiredEnv('JWT_ACCESS_SECRET'));
  if (
    payload &&
    (payload.aud === 'linkora-admin' ||
      (typeof payload.tokenType === 'string' &&
        payload.tokenType.startsWith('admin_')))
  ) {
    throw new Error('Invalid token scope');
  }
  return payload;
}

/**
 * Verify a JWT refresh token and return its decoded payload.
 * @param {string} token
 * @returns {import('jsonwebtoken').JwtPayload}
 */
function verifyRefreshToken(token) {
  const payload = jwt.verify(token, getRequiredEnv('JWT_REFRESH_SECRET'));
  if (
    payload &&
    (payload.aud === 'linkora-admin' ||
      (typeof payload.tokenType === 'string' &&
        payload.tokenType.startsWith('admin_')))
  ) {
    throw new Error('Invalid token scope');
  }
  return payload;
}

/**
 * Cookie options for the HttpOnly refresh token cookie.
 * @returns {import('express').CookieOptions}
 */
function getRefreshCookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  const hasCrossOriginCors = Boolean(
    process.env.CORS_ORIGIN &&
      process.env.CORS_ORIGIN.split(',')
        .map((s) => s.trim())
        .some((s) => s.length > 0 && s !== '*')
  );

  const explicitSameSite = process.env.COOKIE_SAME_SITE
    ? process.env.COOKIE_SAME_SITE.trim().toLowerCase()
    : null;

  let sameSite = isProduction ? 'strict' : 'lax';
  if (explicitSameSite && ['strict', 'lax', 'none'].includes(explicitSameSite)) {
    sameSite = explicitSameSite;
  } else if (isProduction && hasCrossOriginCors) {
    sameSite = 'none';
  }

  return {
    httpOnly: true,
    secure: isProduction || sameSite === 'none',
    sameSite,
    path: '/api/auth',
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  };
}

/**
 * Parse a Cookie header string into a key-value map.
 * @param {string | undefined} cookieHeader
 * @returns {Record<string, string>}
 */
function parseCookies(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return {};
  }

  return cookieHeader.split(';').reduce((acc, part) => {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) {
      return acc;
    }
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    let val = rawVal;
    try {
      val = decodeURIComponent(rawVal);
    } catch {
      val = rawVal;
    }
    if (key) {
      acc[key] = val;
    }
    return acc;
  }, {});
}

module.exports = {
  REFRESH_COOKIE_NAME,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  getRefreshCookieOptions,
  parseCookies,
};
