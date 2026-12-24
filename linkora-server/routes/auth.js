const express = require('express');
const bcrypt = require('bcryptjs');
const { authenticate } = require('../middleware/auth');
const { getPlatformSettings } = require('../utils/platformSettings');
const {
  getUsersCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');
const {
  REFRESH_COOKIE_NAME,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  getRefreshCookieOptions,
  parseCookies,
} = require('../utils/jwt');

const router = express.Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_SALT_ROUNDS = 10;

function issueAuthTokens(res, user) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());
  return accessToken;
}

router.post('/register', async (req, res) => {
  try {
    const settings = await getPlatformSettings();
    if (!settings.registrationEnabled) {
      return res
        .status(403)
        .json({ error: 'User registration is currently disabled' });
    }

    const { name, email, password } = req.body || {};

    if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }
    if (name !== undefined && typeof name !== 'string') {
      return res.status(400).json({ error: 'Name must be a string' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const trimmedName = typeof name === 'string' ? name.trim() : '';

    const users = await getUsersCollection();
    const existing = await users.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ error: 'Email is already registered' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
    const newUser = {
      name: trimmedName,
      email: normalizedEmail,
      passwordHash,
      role: 'user',
      status: 'active',
      createdAt: new Date(),
    };

    const result = await users.insertOne(newUser);
    const createdUser = { ...newUser, _id: result.insertedId };
    const accessToken = issueAuthTokens(res, createdUser);

    return res.status(201).json({
      user: formatUser(createdUser),
      accessToken,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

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
    const users = await getUsersCollection();
    const user = await users.findOne({ email: normalizedEmail });

    if (!user || typeof user.passwordHash !== 'string') {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Account is suspended' });
    }

    const accessToken = issueAuthTokens(res, user);
    return res.json({
      user: formatUser(user),
      accessToken,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[REFRESH_COOKIE_NAME];

    if (!token) {
      return res.status(401).json({ error: 'Refresh token required' });
    }

    let payload;
    try {
      payload = verifyRefreshToken(token);
    } catch {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    if (!payload || !payload.sub) {
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    const users = await getUsersCollection();
    const userId = toUserObjectId(payload.sub);
    const user = await users.findOne({ _id: userId });

    if (!user) {
      return res.status(401).json({ error: 'User not found' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Account is suspended' });
    }

    const accessToken = issueAuthTokens(res, user);
    return res.json({ accessToken });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

router.post('/logout', (req, res) => {
  const { maxAge, ...clearOptions } = getRefreshCookieOptions();
  res.clearCookie(REFRESH_COOKIE_NAME, clearOptions);
  return res.json({ message: 'Logged out' });
});

router.get('/me', authenticate, async (req, res) => {
  try {
    const users = await getUsersCollection();
    const userId = toUserObjectId(req.user.id);
    const user = await users.findOne(
      { _id: userId },
      { projection: { passwordHash: 0 } }
    );

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    return res.json({ user: formatUser(user) });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
