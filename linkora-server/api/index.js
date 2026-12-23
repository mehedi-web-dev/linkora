const { app } = require('../index');
const { connectToDatabase } = require('../db/mongo');

/**
 * Vercel serverless entrypoint.
 * Ensures MongoDB is connected on cold starts and reuses cached connections on warm invocations.
 */
async function handler(req, res) {
  try {
    await connectToDatabase();
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
  }

  return app(req, res);
}

module.exports = handler;
module.exports.app = app;
