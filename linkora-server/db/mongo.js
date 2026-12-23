const { MongoClient } = require('mongodb');

let client = null;
let db = null;
let connectPromise = null;

/**
 * Connect to MongoDB using MONGODB_URI and DB_NAME environment variables.
 * Reuses the existing connection if already established.
 * @returns {Promise<{ client: MongoClient, db: import('mongodb').Db }>}
 */
async function connectToDatabase() {
  if (db && client) {
    return { client, db };
  }

  if (connectPromise) {
    return connectPromise;
  }

  const uri = process.env.MONGODB_URI;
  const dbName = process.env.DB_NAME;

  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not set');
  }
  if (!dbName) {
    throw new Error('DB_NAME environment variable is not set');
  }

  connectPromise = (async () => {
    const newClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
    });

    try {
      await newClient.connect();
      const newDb = newClient.db(dbName);
      await newDb.command({ ping: 1 });

      client = newClient;
      db = newDb;
      return { client, db };
    } catch (err) {
      await newClient.close().catch(() => {});
      client = null;
      db = null;
      throw err;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

/**
 * Return the active Db instance.
 * @returns {import('mongodb').Db}
 */
function getDb() {
  if (!db) {
    throw new Error('Database not connected. Call connectToDatabase() first.');
  }
  return db;
}

/**
 * Check MongoDB connectivity by issuing a ping command.
 * @returns {Promise<{ connected: boolean, error?: string }>}
 */
async function checkDatabaseHealth() {
  if (!db) {
    return { connected: false, error: 'Database not connected' };
  }

  try {
    await db.command({ ping: 1 });
    return { connected: true };
  } catch (err) {
    return { connected: false, error: err.message };
  }
}

/**
 * Close the MongoDB client connection and reset cached state.
 * @returns {Promise<void>}
 */
async function closeDatabaseConnection() {
  if (client) {
    await client.close();
  }
  client = null;
  db = null;
  connectPromise = null;
}

module.exports = {
  connectToDatabase,
  getDb,
  checkDatabaseHealth,
  closeDatabaseConnection,
};
