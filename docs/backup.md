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

## Without local PostgreSQL tools (Docker dev database)

`pg_dump` and `pg_restore` also exist inside the `akashic-db` container, so no local install is needed:

```powershell
docker exec akashic-db pg_dump -U akashic --format=custom --no-owner -f /tmp/akashic.dump akashic_records
docker cp akashic-db:/tmp/akashic.dump backups/akashic.dump
```

Test restore into a scratch database (the `vector` extension must exist before restoring):

```powershell
docker exec akashic-db psql -U akashic -d postgres -c "CREATE DATABASE akashic_restore_check;"
docker exec akashic-db psql -U akashic -d akashic_restore_check -c "CREATE EXTENSION IF NOT EXISTS vector;"
docker exec akashic-db pg_restore -U akashic --no-owner -d akashic_restore_check /tmp/akashic.dump
docker exec akashic-db psql -U akashic -d postgres -c "DROP DATABASE akashic_restore_check;"
```

Compare row counts between the source and restored databases before dropping the scratch one. (In Git Bash, set `MSYS_NO_PATHCONV=1` so `/tmp/...` is not rewritten.)

## Policy

- Back up before every production migration.
- Perform a test restore into a scratch database at least once before deployment and record the date here.
- Backups contain user data (emails, password hashes, libraries): store them privately, never commit them.
- Last verified restore: **2026-12-15**, local Docker dev database. A custom-format dump was restored into a scratch database and matched the source (titles, genres, title-genre links, users and both applied migrations); the `vector` extension was created first. This verifies the procedure only; repeat it against the real deployment database before the first release.
