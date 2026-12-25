const express = require('express');
const bcrypt = require('bcryptjs');
const { authenticateAdmin } = require('../middleware/adminAuth');
const {
  getAdminAccountsCollection,
  toUserObjectId,
  formatAdminAccount,
  handleRouteError,
} = require('../utils/users');
const {
  ADMIN_REFRESH_COOKIE_NAME,
  signAdminAccessToken,
  signAdminRefreshToken,
  verifyAdminRefreshToken,
  getAdminRefreshCookieOptions,
  parseCookies,
} = require('../utils/adminJwt');

const router = express.Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;
const loginAttempts = new Map();

function getRateLimitKey(req, normalizedEmail) {
  const ip =
    (req.headers && req.headers['x-forwarded-for']) ||
    (req.socket && req.socket.remoteAddress) ||
    'unknown';
  return `${String(ip).split(',')[0].trim()}:${normalizedEmail}`;
}

function checkLoginRateLimit(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }
  if (entry.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return { allowed: false };
  }
  entry.count += 1;
  return { allowed: true };
}

function resetAdminLoginRateLimit() {
  loginAttempts.clear();
}

function issueAdminAuthTokens(res, adminDoc) {
  const accessToken = signAdminAccessToken(adminDoc);
  const refreshToken = signAdminRefreshToken(adminDoc);
  res.cookie(
    ADMIN_REFRESH_COOKIE_NAME,
    refreshToken,
    getAdminRefreshCookieOptions()
  );
  return accessToken;
}

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (typeof password !== 'string' || password.length === 0) {
      return res.status(400).json({ error: 'Password is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const rateKey = getRateLimitKey(req, normalizedEmail);
    const rateCheck = checkLoginRateLimit(rateKey);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: 'Too many login attempts. Please try again later.',
      });
    }

    const adminAccounts = await getAdminAccountsCollection();
    const adminDoc = await adminAccounts.findOne({ email: normalizedEmail });

    if (!adminDoc || typeof adminDoc.passwordHash !== 'string') {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(password, adminDoc.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (adminDoc.status === 'suspended') {
      return res.status(403).json({ error: 'Admin account is suspended' });
    }

    if (adminDoc.role !== 'admin' && adminDoc.role !== 'super_admin') {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    loginAttempts.delete(rateKey);
    const accessToken = issueAdminAuthTokens(res, adminDoc);
    return res.json({
      admin: formatAdminAccount(adminDoc),
      accessToken,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[ADMIN_REFRESH_COOKIE_NAME];

    if (!token) {
      return res.status(401).json({ error: 'Admin refresh token required' });
    }

    let payload;
    try {
      payload = verifyAdminRefreshToken(token);
    } catch {
      return res
        .status(401)
        .json({ error: 'Invalid or expired admin refresh token' });
    }

    const adminAccounts = await getAdminAccountsCollection();
    const adminDoc = await adminAccounts.findOne({
      _id: toUserObjectId(payload.sub),
    });

    if (!adminDoc) {
      return res.status(401).json({ error: 'Admin account not found' });
    }

    if (adminDoc.status === 'suspended') {
      return res.status(403).json({ error: 'Admin account is suspended' });
    }

    if (adminDoc.role !== 'admin' && adminDoc.role !== 'super_admin') {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    const accessToken = issueAdminAuthTokens(res, adminDoc);
    return res.json({ accessToken });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.post('/logout', (req, res) => {
  const { maxAge, ...clearOptions } = getAdminRefreshCookieOptions();
  res.clearCookie(ADMIN_REFRESH_COOKIE_NAME, clearOptions);
  return res.json({ message: 'Logged out' });
});

router.get('/me', authenticateAdmin, (req, res) => {
  return res.json({ admin: req.adminUser });
});

module.exports = router;
module.exports.resetAdminLoginRateLimit = resetAdminLoginRateLimit;
