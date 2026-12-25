const { verifyAdminAccessToken } = require('../utils/adminJwt');
const {
  getAdminAccountsCollection,
  toUserObjectId,
  formatAdminAccount,
  handleRouteError,
} = require('../utils/users');

async function authenticateAdmin(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Admin authorization token required' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Admin authorization token required' });
  }

  let payload;
  try {
    payload = verifyAdminAccessToken(token);
  } catch {
    return res
      .status(401)
      .json({ error: 'Invalid or expired admin access token' });
  }

  try {
    const adminAccounts = await getAdminAccountsCollection();
    const adminDoc = await adminAccounts.findOne(
      { _id: toUserObjectId(payload.sub) },
      { projection: { passwordHash: 0 } }
    );

    if (!adminDoc) {
      return res.status(401).json({ error: 'Admin account not found' });
    }

    if (adminDoc.status === 'suspended') {
      return res.status(403).json({ error: 'Admin account is suspended' });
    }

    if (adminDoc.role !== 'admin' && adminDoc.role !== 'super_admin') {
      return res
        .status(403)
        .json({ error: 'Forbidden: insufficient permissions' });
    }

    const formatted = formatAdminAccount(adminDoc);
    req.adminUser = formatted;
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

module.exports = { authenticateAdmin };
