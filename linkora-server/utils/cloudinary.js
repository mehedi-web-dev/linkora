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

module.exports = {
  APPROVED_PURPOSES,
  PURPOSE_RESOURCE_TYPES,
  getCloudinaryConfig,
  buildUserUploadFolder,
  getAllowedFormatsFor,
  signCloudinaryParams,
};
