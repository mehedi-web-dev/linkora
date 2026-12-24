const crypto = require('node:crypto');
const express = require('express');
const { handleRouteError } = require('../utils/users');
const { runScheduledMediaCleanup } = require('../utils/mediaLifecycle');

const router = express.Router();

function isValidCronSecret(authHeader, expectedSecret) {
  if (!authHeader || typeof authHeader !== 'string') {
    return false;
  }
  const prefix = 'Bearer ';
  if (!authHeader.startsWith(prefix)) {
    return false;
  }
  const provided = authHeader.slice(prefix.length).trim();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedSecret, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * GET /api/internal/cron/media-cleanup
 * Scheduled internal endpoint authenticated exclusively via CRON_SECRET.
 */
router.get('/media-cleanup', async (req, res) => {
  try {
    const cronSecret = process.env.CRON_SECRET?.trim();
    if (!cronSecret) {
      return res.status(503).json({ error: 'Cron service is not configured' });
    }

    if (!isValidCronSecret(req.headers.authorization, cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const batchSize =
      req.query.batchSize !== undefined ? Number(req.query.batchSize) : 25;
    const summary = await runScheduledMediaCleanup({ batchSize });

    console.log('[cron:media-cleanup]', JSON.stringify(summary));
    return res.json({ status: 'ok', summary });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
