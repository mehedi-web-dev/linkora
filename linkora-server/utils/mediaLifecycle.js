const {
  getUsersCollection,
  getPostsCollection,
  getStoriesCollection,
  getUploadsCollection,
} = require('./users');
const {
  getCloudinaryConfig,
  extractCloudinaryAssetFromUrl,
  destroyCloudinaryAsset,
} = require('./cloudinary');

const MAX_CLEANUP_ATTEMPTS = 5;

async function safeGetCollection(getter) {
  try {
    return await getter();
  } catch {
    return null;
  }
}

function matchesUrlOrPublicId(storedUrl, targetUrl, targetPublicId, cloudName) {
  if (!storedUrl) return false;
  if (targetUrl && storedUrl === targetUrl) return true;
  if (!targetPublicId) return false;
  const parsed = extractCloudinaryAssetFromUrl(storedUrl, cloudName);
  return Boolean(parsed && parsed.publicId === targetPublicId);
}

/**
 * Check if a media URL or publicId is still referenced by any user profile, post, or story
 * (excluding the record currently being updated or deleted).
 */
async function isAssetReferencedElsewhere(url, exclude = {}) {
  if (!url) return false;

  const config = getCloudinaryConfig();
  const parsedTarget = extractCloudinaryAssetFromUrl(url, config?.cloudName);
  const targetPublicId = exclude.publicId || parsedTarget?.publicId || null;

  const [usersCol, postsCol, storiesCol] = await Promise.all([
    safeGetCollection(getUsersCollection),
    safeGetCollection(getPostsCollection),
    safeGetCollection(getStoriesCollection),
  ]);

  if (usersCol && typeof usersCol.find === 'function') {
    const allUsers = await usersCol.find({}).toArray();
    for (const u of allUsers) {
      const avatarMatch = matchesUrlOrPublicId(
        u.avatarUrl,
        url,
        targetPublicId,
        config?.cloudName
      );
      const coverMatch = matchesUrlOrPublicId(
        u.coverUrl,
        url,
        targetPublicId,
        config?.cloudName
      );
      if (!avatarMatch && !coverMatch) continue;

      if (!exclude.userId || String(u._id) !== String(exclude.userId)) {
        return true;
      }
      if (exclude.profileField === 'avatarUrl' && coverMatch) {
        return true;
      }
      if (exclude.profileField === 'coverUrl' && avatarMatch) {
        return true;
      }
    }
  }

  if (postsCol && typeof postsCol.find === 'function') {
    const allPosts = await postsCol.find({}).toArray();
    for (const p of allPosts) {
      if (
        p.media &&
        matchesUrlOrPublicId(
          p.media.url,
          url,
          targetPublicId,
          config?.cloudName
        )
      ) {
        const isOwnAutoProfilePost =
          exclude.userId &&
          exclude.profileField &&
          String(p.authorId) === String(exclude.userId) &&
          (p.postType === 'profile_picture_update' ||
            p.postType === 'cover_photo_update');
        if (isOwnAutoProfilePost) {
          continue;
        }
        if (!exclude.postId || String(p._id) !== String(exclude.postId)) {
          return true;
        }
      }
    }
  }

  if (storiesCol && typeof storiesCol.find === 'function') {
    const allStories = await storiesCol.find({}).toArray();
    for (const s of allStories) {
      if (
        matchesUrlOrPublicId(
          s.mediaUrl,
          url,
          targetPublicId,
          config?.cloudName
        )
      ) {
        if (!exclude.storyId || String(s._id) !== String(exclude.storyId)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Safely clean up a replaced or deleted Cloudinary media asset.
 * Enforces owner + purpose isolation, shared-reference protection, and failure retry tracking.
 */
async function cleanupMediaAsset({
  url,
  ownerId,
  expectedPurpose,
  exclude = {},
}) {
  const config = getCloudinaryConfig();
  const parsed = extractCloudinaryAssetFromUrl(url, config?.cloudName);
  if (!parsed) {
    return { skipped: true, reason: 'not_cloudinary_asset' };
  }

  if (String(parsed.ownerId) !== String(ownerId)) {
    return { skipped: true, reason: 'ownership_mismatch' };
  }

  if (expectedPurpose && parsed.purpose !== expectedPurpose) {
    return { skipped: true, reason: 'purpose_mismatch' };
  }

  const uploadsCol = await safeGetCollection(getUploadsCollection);
  let trackedRecord = null;
  if (uploadsCol) {
    trackedRecord = await uploadsCol.findOne({ publicId: parsed.publicId });
    if (
      trackedRecord &&
      String(trackedRecord.ownerId) !== String(ownerId)
    ) {
      return { skipped: true, reason: 'ownership_mismatch' };
    }
  }

  const stillReferenced = await isAssetReferencedElsewhere(url, exclude);
  if (stillReferenced) {
    return { skipped: true, reason: 'shared_reference' };
  }

  const destroyResult = await destroyCloudinaryAsset({
    publicId: parsed.publicId,
    resourceType: parsed.resourceType,
  });

  const now = new Date();
  if (uploadsCol) {
    if (destroyResult.ok) {
      if (trackedRecord) {
        await uploadsCol.updateOne(
          { _id: trackedRecord._id },
          {
            $set: {
              status: 'deleted',
              deletedAt: now,
              lastCleanupError: null,
            },
          }
        );
      }
    } else {
      const nextAttempts = (trackedRecord?.cleanupAttempts || 0) + 1;
      if (trackedRecord) {
        await uploadsCol.updateOne(
          { _id: trackedRecord._id },
          {
            $set: {
              status: 'cleanup_failed',
              cleanupAttempts: nextAttempts,
              lastCleanupError: destroyResult.error,
              lastCleanupAttemptAt: now,
            },
          }
        );
      } else {
        await uploadsCol.insertOne({
          ownerId: String(ownerId),
          purpose: parsed.purpose,
          resourceType: parsed.resourceType,
          folder: `linkora/users/${parsed.ownerId}/${parsed.purpose}`,
          publicId: parsed.publicId,
          status: 'cleanup_failed',
          cleanupAttempts: 1,
          lastCleanupError: destroyResult.error,
          lastCleanupAttemptAt: now,
          createdAt: now,
        });
      }
    }
  }

  return destroyResult.ok
    ? { cleaned: true, publicId: parsed.publicId }
    : {
        cleaned: false,
        reason: 'cloudinary_destroy_failed',
        error: destroyResult.error,
      };
}

/**
 * Identify unreferenced 'signed' uploads owned by a user (orphaned uploads).
 */
async function findOrphanedUploads(ownerId, { minAgeMs = 0 } = {}) {
  const uploadsCol = await getUploadsCollection();
  const docs = await uploadsCol
    .find({ ownerId: String(ownerId), status: 'signed' })
    .toArray();

  const cutoff = Date.now() - minAgeMs;
  const config = getCloudinaryConfig();
  const cloudName = config?.cloudName || 'demo-cloud';
  const orphans = [];

  for (const doc of docs) {
    const createdMs = new Date(doc.createdAt).getTime();
    if (minAgeMs > 0 && createdMs > cutoff) {
      continue;
    }
    const candidateUrl = `https://res.cloudinary.com/${cloudName}/${doc.resourceType}/upload/${doc.publicId}`;
    const referenced = await isAssetReferencedElsewhere(candidateUrl);
    if (!referenced) {
      orphans.push(doc);
    }
  }

  return orphans;
}

/**
 * Retry failed cleanup records for a specific owner or across all owners (in batches).
 */
async function retryFailedCleanupsBatch({
  ownerId = null,
  limit = 25,
  excludePublicIds = null,
} = {}) {
  const uploadsCol = await getUploadsCollection();
  const query = {
    status: 'cleanup_failed',
    ...(ownerId ? { ownerId: String(ownerId) } : {}),
  };

  const failedDocs = await uploadsCol.find(query).limit(limit).toArray();

  const results = [];
  for (const doc of failedDocs) {
    if (excludePublicIds && excludePublicIds.has(doc.publicId)) {
      continue;
    }
    if ((doc.cleanupAttempts || 0) >= MAX_CLEANUP_ATTEMPTS) {
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'max_attempts_reached',
      });
      continue;
    }

    const config = getCloudinaryConfig();
    const cloudName = config?.cloudName || 'demo-cloud';
    const candidateUrl = `https://res.cloudinary.com/${cloudName}/${doc.resourceType}/upload/${doc.publicId}`;
    const stillReferenced = await isAssetReferencedElsewhere(candidateUrl);
    if (stillReferenced) {
      await uploadsCol.updateOne(
        { _id: doc._id },
        { $set: { status: 'active', lastCleanupError: null } }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'skipped_shared_reference',
      });
      continue;
    }

    const destroyRes = await destroyCloudinaryAsset({
      publicId: doc.publicId,
      resourceType: doc.resourceType,
    });

    const now = new Date();
    if (destroyRes.ok) {
      await uploadsCol.updateOne(
        { _id: doc._id },
        {
          $set: {
            status: 'deleted',
            deletedAt: now,
            lastCleanupError: null,
          },
        }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'deleted',
      });
    } else {
      await uploadsCol.updateOne(
        { _id: doc._id },
        {
          $set: {
            cleanupAttempts: (doc.cleanupAttempts || 0) + 1,
            lastCleanupError: destroyRes.error,
            lastCleanupAttemptAt: now,
          },
        }
      );
      results.push({
        id: String(doc._id),
        publicId: doc.publicId,
        status: 'cleanup_failed',
        error: destroyRes.error,
      });
    }
  }

  return results;
}

async function retryFailedCleanups(ownerId) {
  return retryFailedCleanupsBatch({ ownerId, limit: 50 });
}

const STORY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Scheduled batch cleanup for expired stories, orphaned post-TTL story uploads,
 * and failed Cloudinary cleanup retries. Idempotent and bounded by batchSize.
 */
async function runScheduledMediaCleanup({ batchSize = 25 } = {}) {
  const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || 25, 100));
  const now = new Date();
  const storyCutoff = new Date(now.getTime() - STORY_TTL_MS);

  const summary = {
    processed: 0,
    deleted: 0,
    skipped: 0,
    failed: 0,
    remaining: 0,
  };

  const storiesCol = await safeGetCollection(getStoriesCollection);
  const uploadsCol = await safeGetCollection(getUploadsCollection);
  const handledPublicIds = new Set();
  const config = getCloudinaryConfig();

  // 1. Clean up expired story documents before MongoDB TTL removes them
  if (storiesCol) {
    const expiredStories = await storiesCol
      .find({ expiresAt: { $lte: now } })
      .limit(safeBatchSize)
      .toArray();

    for (const story of expiredStories) {
      summary.processed += 1;
      await storiesCol.deleteOne({ _id: story._id });

      if (!story.mediaUrl) {
        summary.skipped += 1;
        continue;
      }

      const parsed = extractCloudinaryAssetFromUrl(
        story.mediaUrl,
        config?.cloudName
      );
      if (parsed?.publicId) {
        handledPublicIds.add(parsed.publicId);
      }

      const res = await cleanupMediaAsset({
        url: story.mediaUrl,
        ownerId: String(story.authorId),
        expectedPurpose: 'story',
        exclude: { storyId: String(story._id) },
      });

      if (res.cleaned) {
        summary.deleted += 1;
      } else if (res.skipped) {
        summary.skipped += 1;
      } else {
        summary.failed += 1;
      }
    }
  }

  // 2. Clean up post-TTL story uploads older than 24h that are still 'signed'
  if (uploadsCol && summary.processed < safeBatchSize) {
    const remainingBudget = safeBatchSize - summary.processed;
    const candidateStoryUploads = await uploadsCol
      .find({ purpose: 'story', status: 'signed' })
      .limit(remainingBudget)
      .toArray();

    const cloudName = config?.cloudName || 'demo-cloud';

    for (const doc of candidateStoryUploads) {
      if (handledPublicIds.has(doc.publicId)) {
        continue;
      }
      const createdMs = new Date(doc.createdAt).getTime();
      if (createdMs > storyCutoff.getTime()) {
        continue;
      }
      handledPublicIds.add(doc.publicId);
      summary.processed += 1;
      const candidateUrl = `https://res.cloudinary.com/${cloudName}/${doc.resourceType}/upload/${doc.publicId}`;
      const res = await cleanupMediaAsset({
        url: candidateUrl,
        ownerId: String(doc.ownerId),
        expectedPurpose: 'story',
      });

      if (res.cleaned) {
        summary.deleted += 1;
      } else if (res.skipped) {
        summary.skipped += 1;
      } else {
        summary.failed += 1;
      }
    }
  }

  // 3. Retry previously failed cleanups
  if (uploadsCol && summary.processed < safeBatchSize) {
    const retryBudget = safeBatchSize - summary.processed;
    const retryResults = await retryFailedCleanupsBatch({
      limit: retryBudget,
      excludePublicIds: handledPublicIds,
    });
    for (const r of retryResults) {
      summary.processed += 1;
      if (r.status === 'deleted') {
        summary.deleted += 1;
      } else if (
        r.status === 'skipped_shared_reference' ||
        r.status === 'max_attempts_reached'
      ) {
        summary.skipped += 1;
      } else {
        summary.failed += 1;
      }
    }
  }

  // 4. Compute remaining eligible items
  let remainingCount = 0;
  if (storiesCol && typeof storiesCol.countDocuments === 'function') {
    remainingCount += await storiesCol.countDocuments({
      expiresAt: { $lte: now },
    });
  } else if (storiesCol) {
    const leftStories = await storiesCol.find({ expiresAt: { $lte: now } }).toArray();
    remainingCount += leftStories.length;
  }

  if (uploadsCol) {
    const remainingFailed = await uploadsCol
      .find({ status: 'cleanup_failed' })
      .toArray();
    remainingCount += remainingFailed.filter(
      (d) => (d.cleanupAttempts || 0) < MAX_CLEANUP_ATTEMPTS
    ).length;

    const remainingStorySigned = await uploadsCol
      .find({ purpose: 'story', status: 'signed' })
      .toArray();
    remainingCount += remainingStorySigned.filter(
      (d) => new Date(d.createdAt).getTime() <= storyCutoff.getTime()
    ).length;
  }

  summary.remaining = remainingCount;
  return summary;
}

module.exports = {
  MAX_CLEANUP_ATTEMPTS,
  isAssetReferencedElsewhere,
  cleanupMediaAsset,
  findOrphanedUploads,
  retryFailedCleanups,
  retryFailedCleanupsBatch,
  runScheduledMediaCleanup,
};
