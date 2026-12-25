const { getPlatformSettingsCollection } = require('./users');

const SETTINGS_DOC_ID = 'global';

const DEFAULT_PLATFORM_SETTINGS = Object.freeze({
  platformName: 'Linkora',
  brandingTagline: 'Connect, share, and collaborate securely.',
  registrationEnabled: true,
  maintenanceMode: false,
  announcement: {
    enabled: false,
    title: '',
    message: '',
  },
  defaultPostVisibility: 'public',
  limits: {
    maxPostLength: 2000,
    maxUploadSizeMb: 10,
  },
});

const ALLOWED_VISIBILITIES = new Set(['public', 'friends', 'private']);
const ALLOWED_TOP_KEYS = new Set([
  'platformName',
  'brandingTagline',
  'registrationEnabled',
  'maintenanceMode',
  'announcement',
  'defaultPostVisibility',
  'limits',
]);
const SUPER_ADMIN_ONLY_KEYS = new Set([
  'registrationEnabled',
  'maintenanceMode',
  'limits',
]);
const ALLOWED_ANNOUNCEMENT_KEYS = new Set(['enabled', 'title', 'message']);
const ALLOWED_LIMIT_KEYS = new Set(['maxPostLength', 'maxUploadSizeMb']);

function normalizeSettings(doc) {
  const source = doc && typeof doc === 'object' ? doc : {};
  const announcement =
    source.announcement && typeof source.announcement === 'object'
      ? source.announcement
      : {};
  const limits =
    source.limits && typeof source.limits === 'object' ? source.limits : {};

  return {
    platformName:
      typeof source.platformName === 'string' && source.platformName.trim()
        ? source.platformName.trim()
        : DEFAULT_PLATFORM_SETTINGS.platformName,
    brandingTagline:
      typeof source.brandingTagline === 'string'
        ? source.brandingTagline
        : DEFAULT_PLATFORM_SETTINGS.brandingTagline,
    registrationEnabled:
      typeof source.registrationEnabled === 'boolean'
        ? source.registrationEnabled
        : DEFAULT_PLATFORM_SETTINGS.registrationEnabled,
    maintenanceMode:
      typeof source.maintenanceMode === 'boolean'
        ? source.maintenanceMode
        : DEFAULT_PLATFORM_SETTINGS.maintenanceMode,
    announcement: {
      enabled:
        typeof announcement.enabled === 'boolean'
          ? announcement.enabled
          : DEFAULT_PLATFORM_SETTINGS.announcement.enabled,
      title:
        typeof announcement.title === 'string'
          ? announcement.title
          : DEFAULT_PLATFORM_SETTINGS.announcement.title,
      message:
        typeof announcement.message === 'string'
          ? announcement.message
          : DEFAULT_PLATFORM_SETTINGS.announcement.message,
    },
    defaultPostVisibility: ALLOWED_VISIBILITIES.has(source.defaultPostVisibility)
      ? source.defaultPostVisibility
      : DEFAULT_PLATFORM_SETTINGS.defaultPostVisibility,
    limits: {
      maxPostLength:
        Number.isInteger(limits.maxPostLength) &&
        limits.maxPostLength >= 100 &&
        limits.maxPostLength <= 10000
          ? limits.maxPostLength
          : DEFAULT_PLATFORM_SETTINGS.limits.maxPostLength,
      maxUploadSizeMb:
        Number.isInteger(limits.maxUploadSizeMb) &&
        limits.maxUploadSizeMb >= 1 &&
        limits.maxUploadSizeMb <= 100
          ? limits.maxUploadSizeMb
          : DEFAULT_PLATFORM_SETTINGS.limits.maxUploadSizeMb,
    },
    updatedAt: source.updatedAt || null,
    updatedBy: source.updatedBy ? String(source.updatedBy) : null,
  };
}

async function getPlatformSettings({ throwOnDbError = false } = {}) {
  try {
    const col = getPlatformSettingsCollection();
    if (!col || typeof col.findOne !== 'function') {
      return normalizeSettings(null);
    }
    const doc = await col.findOne({ _id: SETTINGS_DOC_ID });
    return normalizeSettings(doc);
  } catch (err) {
    if (!throwOnDbError) {
      return normalizeSettings(null);
    }
    throw err;
  }
}

function validateSettingsPatch(body, { isSuperAdmin = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, error: 'Request body must be a JSON object' };
  }

  const keys = Object.keys(body);
  if (keys.length === 0) {
    return { status: 400, error: 'At least one setting field is required' };
  }

  for (const key of keys) {
    if (!ALLOWED_TOP_KEYS.has(key)) {
      return {
        status: 400,
        error: `Unknown or unsupported setting: ${key}`,
      };
    }
    if (!isSuperAdmin && SUPER_ADMIN_ONLY_KEYS.has(key)) {
      return {
        status: 403,
        error: `Forbidden: only super admins can modify ${key}`,
      };
    }
  }

  const patch = {};
  const changedFields = [];

  if ('platformName' in body) {
    if (typeof body.platformName !== 'string') {
      return { status: 400, error: 'platformName must be a string' };
    }
    const trimmed = body.platformName.trim();
    if (trimmed.length < 2 || trimmed.length > 60) {
      return {
        status: 400,
        error: 'platformName must be between 2 and 60 characters',
      };
    }
    patch.platformName = trimmed;
    changedFields.push('platformName');
  }

  if ('brandingTagline' in body) {
    if (typeof body.brandingTagline !== 'string') {
      return { status: 400, error: 'brandingTagline must be a string' };
    }
    const trimmed = body.brandingTagline.trim();
    if (trimmed.length > 160) {
      return {
        status: 400,
        error: 'brandingTagline must be at most 160 characters',
      };
    }
    patch.brandingTagline = trimmed;
    changedFields.push('brandingTagline');
  }

  if ('registrationEnabled' in body) {
    if (typeof body.registrationEnabled !== 'boolean') {
      return { status: 400, error: 'registrationEnabled must be a boolean' };
    }
    patch.registrationEnabled = body.registrationEnabled;
    changedFields.push('registrationEnabled');
  }

  if ('maintenanceMode' in body) {
    if (typeof body.maintenanceMode !== 'boolean') {
      return { status: 400, error: 'maintenanceMode must be a boolean' };
    }
    patch.maintenanceMode = body.maintenanceMode;
    changedFields.push('maintenanceMode');
  }

  if ('defaultPostVisibility' in body) {
    if (!ALLOWED_VISIBILITIES.has(body.defaultPostVisibility)) {
      return {
        status: 400,
        error: 'defaultPostVisibility must be public, friends, or private',
      };
    }
    patch.defaultPostVisibility = body.defaultPostVisibility;
    changedFields.push('defaultPostVisibility');
  }

  if ('announcement' in body) {
    const raw = body.announcement;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { status: 400, error: 'announcement must be an object' };
    }
    if (Object.keys(raw).length === 0) {
      return {
        status: 400,
        error: 'At least one announcement field is required',
      };
    }
    for (const k of Object.keys(raw)) {
      if (!ALLOWED_ANNOUNCEMENT_KEYS.has(k)) {
        return {
          status: 400,
          error: `Unknown announcement field: ${k}`,
        };
      }
    }
    patch.announcement = {};
    if ('enabled' in raw) {
      if (typeof raw.enabled !== 'boolean') {
        return { status: 400, error: 'announcement.enabled must be a boolean' };
      }
      patch.announcement.enabled = raw.enabled;
    }
    if ('title' in raw) {
      if (typeof raw.title !== 'string' || raw.title.trim().length > 120) {
        return {
          status: 400,
          error: 'announcement.title must be a string up to 120 characters',
        };
      }
      patch.announcement.title = raw.title.trim();
    }
    if ('message' in raw) {
      if (typeof raw.message !== 'string' || raw.message.trim().length > 500) {
        return {
          status: 400,
          error: 'announcement.message must be a string up to 500 characters',
        };
      }
      patch.announcement.message = raw.message.trim();
    }
    changedFields.push('announcement');
  }

  if ('limits' in body) {
    const raw = body.limits;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { status: 400, error: 'limits must be an object' };
    }
    if (Object.keys(raw).length === 0) {
      return {
        status: 400,
        error: 'At least one limits field is required',
      };
    }
    for (const k of Object.keys(raw)) {
      if (!ALLOWED_LIMIT_KEYS.has(k)) {
        return { status: 400, error: `Unknown limits field: ${k}` };
      }
    }
    patch.limits = {};
    if ('maxPostLength' in raw) {
      if (
        !Number.isInteger(raw.maxPostLength) ||
        raw.maxPostLength < 100 ||
        raw.maxPostLength > 10000
      ) {
        return {
          status: 400,
          error: 'limits.maxPostLength must be an integer between 100 and 10000',
        };
      }
      patch.limits.maxPostLength = raw.maxPostLength;
    }
    if ('maxUploadSizeMb' in raw) {
      if (
        !Number.isInteger(raw.maxUploadSizeMb) ||
        raw.maxUploadSizeMb < 1 ||
        raw.maxUploadSizeMb > 100
      ) {
        return {
          status: 400,
          error: 'limits.maxUploadSizeMb must be an integer between 1 and 100',
        };
      }
      patch.limits.maxUploadSizeMb = raw.maxUploadSizeMb;
    }
    changedFields.push('limits');
  }

  return { patch, changedFields };
}

module.exports = {
  SETTINGS_DOC_ID,
  DEFAULT_PLATFORM_SETTINGS,
  normalizeSettings,
  getPlatformSettings,
  validateSettingsPatch,
};
