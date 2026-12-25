const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const bcrypt = require('bcryptjs');
const { connectToDatabase, closeDatabaseConnection } = require('../db/mongo');
const { getAdminAccountsCollection } = require('../utils/users');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 10;
const BCRYPT_SALT_ROUNDS = 12;

function promptText(question, { silent = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    if (silent && process.stdout.isTTY) {
      rl._writeToOutput = function writeMuted(stringToWrite) {
        if (stringToWrite.includes(question)) {
          rl.output.write(question);
        }
      };
    }

    rl.question(question, (answer) => {
      if (silent && process.stdout.isTTY) {
        process.stdout.write('\n');
      }
      rl.close();
      resolve(answer);
    });
  });
}

async function provisionInitialSuperAdmin({
  email,
  password,
  name,
  hashRounds = BCRYPT_SALT_ROUNDS,
} = {}) {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const trimmedName = typeof name === 'string' && name.trim() ? name.trim() : 'Super Admin';

  if (!EMAIL_REGEX.test(normalizedEmail)) {
    throw new Error('A valid email address is required');
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
    );
  }

  const adminAccounts = await getAdminAccountsCollection();
  const existingSuperCount = await adminAccounts.countDocuments({
    role: 'super_admin',
  });
  if (existingSuperCount > 0) {
    throw new Error('Initial super_admin account has already been provisioned');
  }

  const existingByEmail = await adminAccounts.findOne({ email: normalizedEmail });
  if (existingByEmail) {
    throw new Error('An admin account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(password, hashRounds);
  const now = new Date();
  const doc = {
    name: trimmedName,
    email: normalizedEmail,
    passwordHash,
    role: 'super_admin',
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  const result = await adminAccounts.insertOne(doc);
  return {
    id: String(result.insertedId),
    email: normalizedEmail,
    name: trimmedName,
    role: 'super_admin',
    status: 'active',
  };
}

async function runCli() {
  const envPath = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath);
  }

  let email = process.env.INITIAL_SUPER_ADMIN_EMAIL || '';
  let password = process.env.INITIAL_SUPER_ADMIN_PASSWORD || '';
  let name = process.env.INITIAL_SUPER_ADMIN_NAME || '';

  if (!email) {
    email = await promptText('Initial Super Admin email: ');
  }
  if (!name) {
    name = await promptText('Initial Super Admin name (optional): ');
  }
  if (!password) {
    password = await promptText('Initial Super Admin password (min 10 chars): ', {
      silent: true,
    });
  }

  await connectToDatabase();
  try {
    const created = await provisionInitialSuperAdmin({ email, password, name });
    console.log(
      `Provisioned initial super_admin account (${created.email}, id=${created.id}).`
    );
  } finally {
    await closeDatabaseConnection();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(`Provisioning failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  provisionInitialSuperAdmin,
  MIN_PASSWORD_LENGTH,
};
