# Linkora Admin Authentication & Provisioning

Linkora administrators authenticate against the dedicated `adminAccounts` MongoDB collection using separate JWT secrets and cookies (`/api/admin/auth/*`), completely isolated from regular user accounts (`users`).

## Environment Variables

Configure separate admin JWT secrets in `linkora-server/.env`:

```env
ADMIN_JWT_ACCESS_SECRET=<random-secret-different-from-user-secret>
ADMIN_JWT_REFRESH_SECRET=<random-secret-different-from-user-secret>
ADMIN_JWT_ACCESS_EXPIRES_IN=15m
ADMIN_JWT_REFRESH_EXPIRES_IN=7d
```

## Provisioning the First `super_admin`

Run the one-time CLI provisioning script from `linkora-server`:

```bash
node scripts/provisionSuperAdmin.js
```

You can provide credentials interactively (password input is muted on TTY) or via environment variables:

```bash
INITIAL_SUPER_ADMIN_EMAIL=admin@yourdomain.com \
INITIAL_SUPER_ADMIN_PASSWORD="StrongPassword123!" \
INITIAL_SUPER_ADMIN_NAME="Platform Owner" \
node scripts/provisionSuperAdmin.js
```

Notes:
- Public registration of admin accounts is disabled.
- The script refuses to run if any `super_admin` account already exists in `adminAccounts`.
- Passwords must be at least 10 characters and are hashed with `bcryptjs`.
