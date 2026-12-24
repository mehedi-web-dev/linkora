const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUsersCollection,
  getPostsCollection,
  getReportsCollection,
  toUserObjectId,
  handleRouteError,
} = require('../utils/users');

const router = express.Router();

const ALLOWED_TARGET_TYPES = ['post', 'user'];
const ALLOWED_REPORT_REASONS = [
  'spam',
  'harassment',
  'hate_speech',
  'misinformation',
  'inappropriate',
  'other',
];
const MAX_DETAILS_LENGTH = 500;

function formatReport(doc) {
  return {
    id: String(doc._id),
    reporterId: String(doc.reporterId),
    targetType: doc.targetType,
    targetId: String(doc.targetId),
    reason: doc.reason,
    details: doc.details || '',
    status: doc.status || 'pending',
    reviewedBy: doc.reviewedBy ? String(doc.reviewedBy) : null,
    reviewedAt: doc.reviewedAt || null,
    resolutionNote: doc.resolutionNote || '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt || doc.createdAt,
  };
}

router.use(authenticate);

router.post('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const body = req.body || {};

    const targetType =
      typeof body.targetType === 'string' ? body.targetType.trim() : '';
    const targetId =
      typeof body.targetId === 'string' ? body.targetId.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const details =
      typeof body.details === 'string' ? body.details.trim() : '';

    if (!ALLOWED_TARGET_TYPES.includes(targetType)) {
      return res
        .status(400)
        .json({ error: 'targetType must be "post" or "user"' });
    }

    if (!ObjectId.isValid(targetId)) {
      return res.status(400).json({ error: 'Invalid targetId' });
    }

    if (!ALLOWED_REPORT_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Invalid report reason' });
    }

    if (details.length > MAX_DETAILS_LENGTH) {
      return res.status(400).json({
        error: `details must be at most ${MAX_DETAILS_LENGTH} characters`,
      });
    }

    if (targetType === 'user' && targetId === meId) {
      return res.status(400).json({ error: 'You cannot report yourself' });
    }

    if (targetType === 'post') {
      const posts = await getPostsCollection();
      const post = await posts.findOne({ _id: toUserObjectId(targetId) });
      if (!post) {
        return res.status(404).json({ error: 'Post not found' });
      }
      if (String(post.authorId) === meId) {
        return res
          .status(400)
          .json({ error: 'You cannot report your own post' });
      }
    } else {
      const users = await getUsersCollection();
      const targetUser = await users.findOne(
        { _id: toUserObjectId(targetId) },
        { projection: { passwordHash: 0 } }
      );
      if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
      }
    }

    const reports = await getReportsCollection();
    const existing = await reports.findOne({
      reporterId: toUserObjectId(meId),
      targetType,
      targetId: toUserObjectId(targetId),
      status: 'pending',
    });

    if (existing) {
      return res
        .status(409)
        .json({ error: 'You already have a pending report for this target' });
    }

    const now = new Date();
    const doc = {
      reporterId: toUserObjectId(meId),
      targetType,
      targetId: toUserObjectId(targetId),
      reason,
      details,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      resolutionNote: '',
      createdAt: now,
      updatedAt: now,
    };

    const result = await reports.insertOne(doc);
    return res.status(201).json({
      report: formatReport({ ...doc, _id: result.insertedId }),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
module.exports.formatReport = formatReport;
