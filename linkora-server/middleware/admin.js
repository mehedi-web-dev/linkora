const {
  getAdminAccountsCollection,
  toUserObjectId,
  formatAdminAccount,
  handleRouteError,
} = require('../utils/users');

const ADMIN_ROLES = ['admin', 'super_admin'];
const SUPER_ADMIN_ROLES = ['super_admin'];

function requireRole(...allowedRoles) {
  return async function roleMiddleware(req, res, next) {
    try {
      let adminUser = req.adminUser;

      if (!adminUser) {
        if (!req.user || !req.user.id) {
          return res.status(401).json({ error: 'Admin authentication required' });
        }

        const adminAccounts = await getAdminAccountsCollection();
        const adminDoc = await adminAccounts.findOne(
          { _id: toUserObjectId(req.user.id) },
          { projection: { passwordHash: 0 } }
        );

        if (!adminDoc) {
          return res.status(401).json({ error: 'Admin account not found' });
        }

        if (adminDoc.status === 'suspended') {
          return res.status(403).json({ error: 'Admin account is suspended' });
        }

        adminUser = formatAdminAccount(adminDoc);
      } else if (adminUser.status === 'suspended') {
        return res.status(403).json({ error: 'Admin account is suspended' });
      }

      if (!allowedRoles.includes(adminUser.role)) {
        return res
          .status(403)
          .json({ error: 'Forbidden: insufficient permissions' });
      }

      req.adminUser = adminUser;
      return next();
    } catch (err) {
      return handleRouteError(res, err);
    }
  };
}

const requireAdmin = requireRole(...ADMIN_ROLES);
const requireSuperAdmin = requireRole(...SUPER_ADMIN_ROLES);

module.exports = {
  ADMIN_ROLES,
  SUPER_ADMIN_ROLES,
  requireRole,
  requireAdmin,
  requireSuperAdmin,
};
