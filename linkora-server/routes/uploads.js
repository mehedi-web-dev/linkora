const crypto = require('node:crypto');
const express = require('express');
const { ObjectId } = require('mongodb');
const { authenticate } = require('../middleware/auth');
const {
  getUploadsCollection,
  toUserObjectId,
  handleRouteError,
} = require('../utils/users');
const {
  APPROVED_PURPOSES,
  PURPOSE_RESOURCE_TYPES,
  getCloudinaryConfig,
  buildUserUploadFolder,
  getAllowedFormatsFor,
  signCloudinaryParams,
  destroyCloudinaryAsset,
} = require('../utils/cloudinary');
const {
  isAssetReferencedElsewhere,
  findOrphanedUploads,
  retryFailedCleanups,
} = require('../utils/mediaLifecycle');
const { getPlatformSettings } = require('../utils/platformSettings');

const router = express.Router();

router.use(authenticate);

/**
 * POST /api/uploads/signature
 * Generate a server-signed Cloudinary upload payload restricted to the user's own folder.
 */
router.post('/signature', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const body = req.body || {};
    const { purpose, resourceType = 'image', format } = body;

    if (typeof purpose !== 'string' || !APPROVED_PURPOSES.has(purpose)) {
      return res.status(400).json({
        error: 'purpose must be one of: avatar, cover, post, story',
      });
    }

    if (
      body.userId !== undefined &&
      String(body.userId) !== meId
    ) {
      return res.status(403).json({
        error: 'Forbidden: cannot generate upload signature for another user',
      });
    }

    const expectedFolder = buildUserUploadFolder(meId, purpose);
    if (
      body.folder !== undefined &&
      String(body.folder).trim() !== expectedFolder
    ) {
      return res.status(403).json({
        error: 'Forbidden: upload folder is restricted to your own user directory',
      });
    }

    if (
      typeof resourceType !== 'string' ||
      !PURPOSE_RESOURCE_TYPES[purpose].has(resourceType)
    ) {
      return res.status(400).json({
        error: `resourceType "${resourceType}" is not allowed for purpose "${purpose}"`,
      });
    }

    const allowedFormats = getAllowedFormatsFor(purpose, resourceType);
    if (format !== undefined) {
      if (
        typeof format !== 'string' ||
        !allowedFormats.includes(format.trim().toLowerCase())
      ) {
        return res.status(400).json({
          error: `format must be one of: ${allowedFormats.join(', ')}`,
        });
      }
    }

    const settings = await getPlatformSettings();
    const maxUploadSizeBytes = settings.limits.maxUploadSizeMb * 1024 * 1024;
    if (body.fileSizeBytes !== undefined) {
      const size = Number(body.fileSizeBytes);
      if (!Number.isFinite(size) || size <= 0) {
        return res.status(400).json({ error: 'fileSizeBytes must be a positive number' });
      }
      if (size > maxUploadSizeBytes) {
        return res.status(400).json({
          error: `File exceeds maximum allowed upload size of ${settings.limits.maxUploadSizeMb} MB`,
        });
      }
    }

    const config = getCloudinaryConfig();
    if (!config) {
      return res.status(503).json({
        error: 'Cloudinary upload service is not configured',
      });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const assetKey = crypto.randomUUID();
    const publicId = `${expectedFolder}/${assetKey}`;
    const allowedFormatsParam = allowedFormats.join(',');

    const paramsToSign = {
      allowed_formats: allowedFormatsParam,
      folder: expectedFolder,
      public_id: assetKey,
      timestamp,
    };

    const signature = signCloudinaryParams(paramsToSign, config.apiSecret);

    const uploadsCol = await getUploadsCollection();
    const now = new Date();
    const uploadRecord = {
      ownerId: meId,
      purpose,
      resourceType,
      folder: expectedFolder,
      publicId,
      status: 'signed',
      createdAt: now,
    };
    const insertResult = await uploadsCol.insertOne(uploadRecord);

    return res.status(201).json({
      uploadId: String(insertResult.insertedId),
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      signature,
      timestamp,
      folder: expectedFolder,
      publicId: assetKey,
      fullPublicId: publicId,
      resourceType,
      purpose,
      allowedFormats,
      maxUploadSizeBytes,
      uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudName}/${resourceType}/upload`,
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/uploads
 * List tracked upload assets owned by the authenticated user.
 */
router.get('/', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const uploadsCol = await getUploadsCollection();
    const docs = await uploadsCol
      .find({ ownerId: meId })
      .sort({ createdAt: -1 })
      .limit(50)
      .toArray();

    return res.json({
      uploads: docs.map((doc) => ({
        id: String(doc._id),
        ownerId: String(doc.ownerId),
        purpose: doc.purpose,
        resourceType: doc.resourceType,
        folder: doc.folder,
        publicId: doc.publicId,
        status: doc.status,
        cleanupAttempts: doc.cleanupAttempts || 0,
        lastCleanupError: doc.lastCleanupError || null,
        createdAt: doc.createdAt,
      })),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * GET /api/uploads/orphans
 * Identify unreferenced signed uploads owned by the authenticated user.
 */
router.get('/orphans', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const minAgeMinutes = Number(req.query.minAgeMinutes);
    const minAgeMs =
      Number.isFinite(minAgeMinutes) && minAgeMinutes >= 0
        ? minAgeMinutes * 60 * 1000
        : 0;

    const orphans = await findOrphanedUploads(meId, { minAgeMs });
    return res.json({
      orphans: orphans.map((doc) => ({
        id: String(doc._id),
        purpose: doc.purpose,
        resourceType: doc.resourceType,
        folder: doc.folder,
        publicId: doc.publicId,
        createdAt: doc.createdAt,
      })),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * POST /api/uploads/cleanup/retry
 * Retry previously failed Cloudinary cleanup operations for the authenticated user.
 */
router.post('/cleanup/retry', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const results = await retryFailedCleanups(meId);
    return res.json({ results });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/uploads/:id
 * Delete an owned upload asset from Cloudinary and remove its tracking record.
 */
router.delete('/:id', async (req, res) => {
  try {
    const meId = String(req.user.id);
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ error: 'Invalid upload ID' });
    }

    const uploadsCol = await getUploadsCollection();
    const asset = await uploadsCol.findOne({ _id: toUserObjectId(id) });
    if (!asset) {
      return res.status(404).json({ error: 'Upload asset not found' });
    }

    if (String(asset.ownerId) !== meId) {
      return res.status(403).json({
        error: 'Forbidden: you can only delete your own upload assets',
      });
    }

    const expectedPrefix = `${buildUserUploadFolder(meId, asset.purpose)}/`;
    if (
      !APPROVED_PURPOSES.has(asset.purpose) ||
      typeof asset.publicId !== 'string' ||
      !asset.publicId.startsWith(expectedPrefix)
    ) {
      return res.status(403).json({
        error: 'Forbidden: asset path does not match your user purpose folder',
      });
    }

    const config = getCloudinaryConfig();
    if (config) {
      const candidateUrl = `https://res.cloudinary.com/${config.cloudName}/${asset.resourceType}/upload/${asset.publicId}`;
      const stillReferenced = await isAssetReferencedElsewhere(candidateUrl);
      if (stillReferenced) {
        return res.status(409).json({
          error: 'Asset is still referenced by an active profile, post, or story',
        });
      }

      const destroyRes = await destroyCloudinaryAsset({
        publicId: asset.publicId,
        resourceType: asset.resourceType,
      });

      if (!destroyRes.ok) {
        await uploadsCol.updateOne(
          { _id: asset._id },
          {
            $set: {
              status: 'cleanup_failed',
              cleanupAttempts: (asset.cleanupAttempts || 0) + 1,
              lastCleanupError: destroyRes.error,
              lastCleanupAttemptAt: new Date(),
            },
          }
        );
        return res.status(502).json({
          error: destroyRes.error,
          cleanupStatus: 'cleanup_failed',
        });
      }
    }

    await uploadsCol.deleteOne({ _id: asset._id });
    return res.json({ message: 'Upload asset record deleted' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
