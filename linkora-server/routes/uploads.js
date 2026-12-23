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
} = require('../utils/cloudinary');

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
        createdAt: doc.createdAt,
      })),
    });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

/**
 * DELETE /api/uploads/:id
 * Delete an owned upload tracking record (owner only).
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

    await uploadsCol.deleteOne({ _id: asset._id });
    return res.json({ message: 'Upload asset record deleted' });
  } catch (err) {
    return handleRouteError(res, err);
  }
});

module.exports = router;
