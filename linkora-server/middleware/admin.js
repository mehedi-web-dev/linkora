const {
  getUsersCollection,
  toUserObjectId,
  formatUser,
  handleRouteError,
} = require('../utils/users');

const ADMIN_ROLES = ['admin', 'super_admin'];
const SUPER_ADMIN_ROLES = ['super_admin'];

function requireRole(...allowedRoles) {
  return async function roleMiddleware(req, res, next) {
    try {
      if (!req.user || !req.user.id) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      let liveUser = req.liveUser;
      if (!liveUser) {
        const users = await getUsersCollection();
        const userId = toUserObjectId(req.user.id);
        const user = await users.findOne(
          { _id: userId },
          { projection: { passwordHash: 0 } }
        );

        if (!user) {
          return res.status(401).json({ error: 'User not found' });
        }

        if (user.status === 'suspended') {
          return res.status(403).json({ error: 'Account is suspended' });
        }

        liveUser = formatUser(user);
      } else if (liveUser.status === 'suspended') {
        return res.status(403).json({ error: 'Account is suspended' });
      }

      const userRole = liveUser.role || 'user';
      if (!allowedRoles.includes(userRole)) {
        return res
          .status(403)
          .json({ error: 'Forbidden: insufficient permissions' });
      }

      req.adminUser = liveUser;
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
