/**
 * Parse comma-separated CORS_ORIGIN values, ignoring wildcards when credentials are enabled.
 * @param {string | undefined} rawOrigins
 * @returns {Set<string>}
 */
function parseAllowedOrigins(rawOrigins) {
  if (!rawOrigins || typeof rawOrigins !== 'string') {
    return new Set();
  }

  return new Set(
    rawOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0 && origin !== '*')
  );
}

/**
 * Express middleware enforcing explicit CORS_ORIGIN allowlist with credentials
 * and handling OPTIONS preflight requests.
 */
function corsMiddleware(req, res, next) {
  const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGIN);
  const requestOrigin = req.headers.origin;

  if (requestOrigin && allowedOrigins.has(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET,POST,PUT,PATCH,DELETE,OPTIONS'
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type,Authorization'
    );
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  return next();
}

module.exports = {
  parseAllowedOrigins,
  corsMiddleware,
};
