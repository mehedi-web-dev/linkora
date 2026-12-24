const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const {
  connectToDatabase,
  checkDatabaseHealth,
  closeDatabaseConnection,
} = require('./db/mongo');
const { corsMiddleware } = require('./middleware/cors');
const { maintenanceMiddleware } = require('./middleware/maintenance');
const authRoutes = require('./routes/auth');
const profileRoutes = require('./routes/profile');
const friendsRoutes = require('./routes/friends');
const postsRoutes = require('./routes/posts');
const engagementRoutes = require('./routes/engagement');
const storiesRoutes = require('./routes/stories');
const groupsRoutes = require('./routes/groups');
const notificationsRoutes = require('./routes/notifications');
const conversationsRoutes = require('./routes/conversations');
const messagesRoutes = require('./routes/messages');
const uploadsRoutes = require('./routes/uploads');
const cronRoutes = require('./routes/cron');
const usersRoutes = require('./routes/users');
const adminRoutes = require('./routes/admin');
const reportsRoutes = require('./routes/reports');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  process.loadEnvFile(envPath);
}

const app = express();
const PORT = process.env.PORT || 4000;

app.use(corsMiddleware);
app.use(express.json());
app.use(maintenanceMiddleware);
app.use('/api/auth', authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/friends', friendsRoutes);
app.use('/api/posts', engagementRoutes);
app.use('/api/posts', postsRoutes);
app.use('/api/stories', storiesRoutes);
app.use('/api/groups', groupsRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/conversations', conversationsRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/uploads', uploadsRoutes);
app.use('/api/internal/cron', cronRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/reports', reportsRoutes);

app.get('/', (req, res) => {
  res.json({ message: 'linkora-server is running' });
});

app.get('/health', async (req, res) => {
  const dbHealth = await checkDatabaseHealth();

  if (dbHealth.connected) {
    return res.json({
      status: 'ok',
      database: 'connected',
    });
  }

  return res.status(503).json({
    status: 'degraded',
    database: 'disconnected',
    error: dbHealth.error,
  });
});

async function startServer() {
  try {
    await connectToDatabase();
    console.log(`Connected to MongoDB database "${process.env.DB_NAME}"`);
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
  }

  const server = app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });

  const shutdown = async () => {
    await closeDatabaseConnection().catch((err) => {
      console.error('Error closing MongoDB connection:', err.message);
    });
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
