const { verifyAccessToken } = require('../utils/jwt');
const {
  getUsersCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');

/**
 * Express middleware that verifies a Bearer JWT access token,
 * validates live account existence and active status against MongoDB,
 * and attaches the authenticated user payload to req.user and req.liveUser.
 */
async function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }

  if (!payload || !payload.sub) {
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }

  try {
    const users = await getUsersCollection();
    const user = await users.findOne(
      { _id: toUserObjectId(payload.sub) },
      { projection: { passwordHash: 0 } }
    );

    if (!user) {
      return res.status(401).json({ error: 'User not found' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ error: 'Account is suspended' });
    }

    const formatted = formatUser(user);
    req.liveUser = formatted;
    req.user = {
      id: formatted.id,
      email: formatted.email,
      role: formatted.role,
      status: formatted.status,
    };
    return next();
  } catch (err) {
    return handleRouteError(res, err);
  }
}

module.exports = { authenticate };
