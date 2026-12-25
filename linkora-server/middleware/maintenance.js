const { verifyAdminAccessToken } = require('../utils/adminJwt');
const { getPlatformSettings } = require('../utils/platformSettings');
const { getAdminAccountsCollection, toUserObjectId } = require('../utils/users');

const EXEMPT_EXACT_PATHS = new Set([
  '/',
  '/health',
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/me',
]);

const EXEMPT_PREFIXES = ['/api/admin', '/api/internal/cron'];

async function isActiveAdminRequest(req) {
  const authHeader = req.headers && req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return false;
  }

  const token = authHeader.slice(7).trim();
  if (!token) return false;

  let payload;
  try {
    payload = verifyAdminAccessToken(token);
  } catch {
    return false;
  }

  if (!payload || !payload.sub) return false;

  try {
    const adminAccounts = await getAdminAccountsCollection();
    const adminDoc = await adminAccounts.findOne(
      { _id: toUserObjectId(payload.sub) },
      { projection: { role: 1, status: 1 } }
    );
    if (!adminDoc || adminDoc.status === 'suspended') return false;
    return adminDoc.role === 'admin' || adminDoc.role === 'super_admin';
  } catch {
    return false;
  }
}

async function maintenanceMiddleware(req, res, next) {
  const rawPath = req.path || req.url || '';
  const reqPath =
    rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  if (
    EXEMPT_EXACT_PATHS.has(reqPath) ||
    EXEMPT_PREFIXES.some((prefix) => reqPath.startsWith(prefix))
  ) {
    return next();
  }

  try {
    const settings = await getPlatformSettings();
    if (!settings.maintenanceMode) {
      return next();
    }

    const adminAllowed = await isActiveAdminRequest(req);
    if (adminAllowed) {
      return next();
    }

    return res.status(503).json({
      error: 'Platform is currently under maintenance. Please try again later.',
      maintenanceMode: true,
    });
  } catch {
    return next();
  }
}

module.exports = { maintenanceMiddleware };
