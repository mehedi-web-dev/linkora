const express = require('express');
const bcrypt = require('bcryptjs');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  toUserObjectId,
  handleRouteError,
} = require('../utils/users');
const {
  REFRESH_COOKIE_NAME,
  getRefreshCookieOptions,
} = require('../utils/jwt');
const { deleteUserAccount } = require('../utils/accountDeletion');

const router = express.Router();

/**
 * DELETE /api/users/me
 * Permanently delete the currently authenticated user's account and associated data.
 * Requires explicit confirmation ("DELETE") and password re-authentication.
 */
router.delete('/me', authenticate, async (req, res) => {
  try {
    const meId = String(req.user.id);
    const body = req.body || {};

    if (body.userId !== undefined && String(body.userId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: you can only delete your own account',
      });
    }

    if (body.confirmation !== 'DELETE') {
      return res.status(400).json({
        error: 'Explicit confirmation ("DELETE") is required',
      });
    }

    if (typeof body.password !== 'string' || body.password.length === 0) {
      return res.status(400).json({
        error: 'Current password is required to delete your account',
      });
    }

    const usersCol = await getUsersCollection();
    const user = await usersCol.findOne({ _id: toUserObjectId(meId) });
    if (!user) {
      return res.status(404).json({ error: 'Account not found or already deleted' });
    }

    if (typeof user.passwordHash !== 'string') {
      return res.status(401).json({ error: 'Invalid password' });
    }

    const passwordMatches = await bcrypt.compare(body.password, user.passwordHash);
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid password' });
    }

    const cleanup = await deleteUserAccount(user);

    const { maxAge, ...clearOptions } = getRefreshCookieOptions();
    res.clearCookie(REFRESH_COOKIE_NAME, clearOptions);

    return res.json({
      message: 'Account permanently deleted',
      cleanup,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
