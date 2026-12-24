const crypto = require('node:crypto');

const APPROVED_PURPOSES = new Set(['avatar', 'cover', 'post', 'story']);
const PURPOSE_RESOURCE_TYPES = {
  avatar: new Set(['image']),
  cover: new Set(['image']),
  post: new Set(['image', 'video']),
  story: new Set(['image', 'video']),
};

const ALLOWED_FORMATS = {
  avatar: ['jpg', 'jpeg', 'png', 'webp'],
  cover: ['jpg', 'jpeg', 'png', 'webp'],
  post_image: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  story_image: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
  video: ['mp4', 'webm', 'mov'],
};

function getCloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }

  return { cloudName, apiKey, apiSecret };
}

function buildUserUploadFolder(userId, purpose) {
  return `linkora/users/${String(userId)}/${purpose}`;
}

function getAllowedFormatsFor(purpose, resourceType) {
  if (resourceType === 'video') {
    return ALLOWED_FORMATS.video;
  }
  if (purpose === 'avatar' || purpose === 'cover') {
    return ALLOWED_FORMATS[purpose];
  }
  return ALLOWED_FORMATS[`${purpose}_image`] || ALLOWED_FORMATS.post_image;
}

/**
 * Generate a Cloudinary SHA-1 signature for sorted upload parameters.
 */
function signCloudinaryParams(params, apiSecret) {
  const serialized = Object.keys(params)
    .filter(
      (key) =>
        params[key] !== undefined &&
        params[key] !== null &&
        params[key] !== ''
    )
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');

  return crypto
    .createHash('sha1')
    .update(`${serialized}${apiSecret}`)
    .digest('hex');
}

/**
 * Parse a Cloudinary delivery URL into { cloudName, resourceType, publicId, ownerId, purpose }.
 * Returns null if the URL is not a Cloudinary asset URL for this app's user folders.
 */
function extractCloudinaryAssetFromUrl(rawUrl, expectedCloudName) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.hostname !== 'res.cloudinary.com') {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  // Expected: /<cloudName>/<resourceType>/upload/(v<digits>/)?linkora/users/<userId>/<purpose>/<assetKey>(.<ext>)?
  if (segments.length < 5 || segments[2] !== 'upload') {
    return null;
  }

  const cloudName = segments[0];
  if (expectedCloudName && cloudName !== expectedCloudName) {
    return null;
  }

  const resourceType = segments[1];
  if (resourceType !== 'image' && resourceType !== 'video') {
    return null;
  }

  let rest = segments.slice(3);
  if (rest[0] && /^v\d+$/.test(rest[0])) {
    rest = rest.slice(1);
  }

  if (rest.length < 5 || rest[0] !== 'linkora' || rest[1] !== 'users') {
    return null;
  }

  const ownerId = rest[2];
  const purpose = rest[3];
  const lastSegment = rest[rest.length - 1];
  const strippedLast = lastSegment.replace(/\.[^.]+$/, '');
  const publicIdParts = [...rest.slice(0, -1), strippedLast];
  const publicId = publicIdParts.join('/');

  return {
    cloudName,
    resourceType,
    publicId,
    ownerId,
    purpose,
  };
}

/**
 * Destroy an asset on Cloudinary via the authenticated REST destroy endpoint.
 */
async function destroyCloudinaryAsset({ publicId, resourceType = 'image' }) {
  const config = getCloudinaryConfig();
  if (!config) {
    return {
      ok: false,
      retryable: true,
      error: 'Cloudinary upload service is not configured',
    };
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams(
    { public_id: publicId, timestamp },
    config.apiSecret
  );

  const form = new URLSearchParams({
    public_id: publicId,
    api_key: config.apiKey,
    timestamp: String(timestamp),
    signature,
  });

  try {
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${config.cloudName}/${resourceType}/destroy`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      }
    );

    const data = await res.json().catch(() => ({}));
    if (res.ok && (data.result === 'ok' || data.result === 'not found')) {
      return { ok: true, result: data.result };
    }

    return {
      ok: false,
      retryable: true,
      error:
        data?.error?.message ||
        `Cloudinary destroy failed with status ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      retryable: true,
      error: err?.message || 'Network error calling Cloudinary destroy',
    };
  }
}

module.exports = {
  APPROVED_PURPOSES,
  PURPOSE_RESOURCE_TYPES,
  getCloudinaryConfig,
  buildUserUploadFolder,
  getAllowedFormatsFor,
  signCloudinaryParams,
  extractCloudinaryAssetFromUrl,
  destroyCloudinaryAsset,
};
