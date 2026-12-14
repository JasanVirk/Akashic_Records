# Database backup procedure

Required before the first deployment (plan §14).

## Take a backup

Requires `pg_dump` (PostgreSQL client tools) and `DATABASE_URL` in the environment.

```powershell
./scripts/backup-db.ps1
```

Writes a timestamped custom-format dump to `backups/` (git-ignored). For a hosted database use the provider's automated backups in addition, and confirm retention limits.

## Restore

```powershell
pg_restore --clean --if-exists --no-owner -d $env:DATABASE_URL backups/<file>.dump
```

## Policy

- Back up before every production migration.
- Perform a test restore into a scratch database at least once before deployment and record the date here.
- Backups contain user data (emails, password hashes, libraries): store them privately, never commit them.
- Last verified restore: _not yet performed_.
