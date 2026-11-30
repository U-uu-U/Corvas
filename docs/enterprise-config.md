# Enterprise CONFIG (`vids.ravenhash.org`)

## Overview & Architecture

The Enterprise Model CONFIG service runs alongside Sub2API on `154.12.57.162` (`vids.ravenhash.org`) to give the enterprise Flow Canvas workspace its own isolated, operator-managed model catalog without touching the personal CONFIG service (`artconfig.ravenhash.org` on `45.58.184.163`) or requiring upstream API keys inside CONFIG.

```text
Upstream Supplier Sites (third-party, e.g. xingapi.top / ai.linshuai.cc)
   └─(Operator configures channel/account & pricing in Sub2API admin; direct sync to CONFIG blocked)
        ▼
Enterprise Sub2API (`154.12.57.162`, PostgreSQL `sub2api`, group_id = 2)
   └─(SECURITY DEFINER snapshot function `canvas_config.snapshot(bigint[])`, executed by `canvas_config_ro`)
        ▼
Enterprise CONFIG Service (`configserver`, `CONFIG_MODE=enterprise`, `127.0.0.1:8088`)
   ├─ Public read-only catalog: `https://vids.ravenhash.org/config`
   └─ Prefixed Admin UI: `https://vids.ravenhash.org/canvas-config/admin`
```

Key design boundaries:
- **Upstream suppliers cannot publish directly to CONFIG**: `third-party` / unregistered site probes in personal CONFIG only preview discovered models (`#siteSyncBtn` hidden; backend `POST /admin/site-sources/sync` rejects `'third-party'` with HTTP 400). Models must enter Personal New API or Enterprise Sub2API first.
- **Enterprise vs Personal separation**: `CONFIG_MODE=enterprise` exposes a dedicated 3-tab admin shell (`模型与渠道`, `企业站同步`, `版本与审计`), skips personal New API pollers/error-analysis workers, and blocks `POST /admin/site-sources/sync`.

## PostgreSQL Read-Only Snapshot Function (Why Not Views)

SQL definition: `configserver/deploy/enterprise/canvas-config-snapshot.sql`.

- Instead of creating `CREATE VIEW` objects over Sub2API's `public.*` tables—which would register column dependencies in `pg_depend` and can block `ALTER TABLE` during future Sub2API upgrades—the enterprise integration uses a single `STABLE SECURITY DEFINER` PL/pgSQL function: `canvas_config.snapshot(p_group_ids bigint[])`.
- **Ownership & Grants**:
  - Schema `canvas_config` and function `canvas_config.snapshot(bigint[])` are owned by `sub2api` (table owner).
  - `REVOKE ALL ON FUNCTION canvas_config.snapshot(bigint[]) FROM PUBLIC;`
  - Dedicated least-privilege role `canvas_config_ro` (`LOGIN`, no superuser/DDL, cannot `SELECT` from `public.accounts` or other `public.*` tables) receives only `CONNECT ON DATABASE sub2api`, `USAGE ON SCHEMA canvas_config`, and `EXECUTE ON FUNCTION canvas_config.snapshot(bigint[])`.
  - The function reads `public.groups`, `public.accounts` + `public.account_groups` (projecting **only** `credentials->'model_mapping'` — never raw API keys, base URLs, or cookies), `public.channels` + `public.channel_groups`, and `public.channel_model_pricing` + `public.channel_pricing_intervals`.
- **Sub2API Upgrade Note**: The `canvas_config.snapshot` function survives normal Sub2API schema migrations without blocking `ALTER TABLE`. If a future Sub2API release renames any of the referenced columns, re-apply updated SQL from `canvas-config-snapshot.sql` as `postgres`/`sub2api`.

## Environment Variables (`CONFIG_MODE=enterprise`)

| Variable | Enterprise Production Value | Purpose |
| --- | --- | --- |
| `CONFIG_HOST` | `127.0.0.1` | Loopback bind address behind Caddy |
| `CONFIG_PORT` | `8088` | Enterprise CONFIG port (Sub2API stays on `8080`) |
| `CONFIG_MODE` | `enterprise` | Enables `/admin/enterprise-source*` and 3-tab UI |
| `CONFIG_BASE_PATH` | `/canvas-config` | Mounts UI, forms, static assets, and cookie `Path=/canvas-config` without shifting `/config` |
| `CONFIG_DATA_DIR` | `/var/lib/canvas-config` | Stores versions, `admin.json`, `sub2api-db.json`, `enterprise-templates.json`, sync state |
| `CONFIG_SEED_PATH` | `/var/lib/canvas-config/enterprise-seed.json` | Empty catalog seed (`models: []`) scoped to `vids.ravenhash.org` |
| `CONFIG_PUBLIC_ORIGIN` | `https://vids.ravenhash.org` | Public origin for UI links and SameSite/Origin checks |
| `CONFIG_COOKIE_SECURE` | `1` | Enforce `Secure` session cookies behind TLS proxy |
| `CONFIG_SUB2API_HOST` | `vids.ravenhash.org` | Target host attached to synced model entries |
| `CONFIG_SUB2API_GROUP_IDS` | `3` | Comma-separated active Sub2API enterprise/intermediary group IDs to sync (`2` remains wholesale) |
| `CONFIG_SUB2API_CURRENCY` | `CNY` | Pricing currency attached to synced Sub2API entries (`CNY` or `USD`) |
| `CONFIG_SUB2API_SYNC_INTERVAL_MS` | `60000` | Background polling interval in ms (auto-syncs Sub2API changes without manual clicks) |
| `CONFIG_SUB2API_DB_FILE` | _(default `<dataDir>/sub2api-db.json`)_ | `{ host, port, database, user, password }` (`0600`, never exposed via HTTP/state) |
| `CONFIG_TEMPLATES_PATH` | _(default `<dataDir>/enterprise-templates.json`)_ | Media parameter templates generated via `configserver/make-enterprise-seed.mjs` |
| `CONFIG_SUB2API_FIXTURE` | _(local dev/preview only)_ | Optional JSON snapshot path overriding PostgreSQL `psql` execution |

## Paths, Systemd Service & Caddy Routing (Live on `154.12.57.162`)

- Runtime & app paths on `154.12.57.162`:
  - Node.js runtime: `/srv/canvas-config/runtime` (`v24.14.0`, linux-x64 SHA256-verified)
  - Deployed `configserver` app: `/srv/canvas-config/app` (`validator: "schema"`)
  - Service account: `canvasconfig` (nologin system user)
  - State/secrets directory (`0700` `canvasconfig:canvasconfig`): `/var/lib/canvas-config/`
  - Admin password receipt (`0600` `root:root`): `/root/canvas-config-admin-password.txt`
- Systemd unit (`configserver/deploy/enterprise/canvas-config.service`): `canvas-config.service` (`enabled`, listening on `127.0.0.1:8088`), hardening enabled (`NoNewPrivileges=yes`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/canvas-config`, `PrivateTmp=yes`).
- Caddy (`configserver/deploy/enterprise/Caddyfile.snippet` inside `vids.ravenhash.org` block before catch-all `handle {}` in `/etc/caddy/Caddyfile`): routes `/config`, `/config/*`, `/canvas-config`, and `/canvas-config/*` to `127.0.0.1:8088` without stripping `/canvas-config`, while leaving `/` and `/api/*` untouched on Sub2API `:8080`.
- Deployment preserved active `sub2api.service` and `postgresql.service` processes with zero restarts.

## Operations & Maintenance

### Sync Workflow
1. Log in at `https://vids.ravenhash.org/canvas-config/admin` (`username: admin`, password from `/root/canvas-config-admin-password.txt`).
2. Open the **企业站同步** tab and click **从企业站同步到 CONFIG** (or `POST /canvas-config/admin/enterprise-source/sync` with session cookie + CSRF header).
3. Sync pulls `canvas_config.snapshot(ARRAY[2]::bigint[])` via `psql` (`PGPASSWORD` passed by env only), maps Sub2API pricing & active `modelMapping` keys, matches media templates (`seedance-2.5` etc.), marks unmatched new media models `catalog.enabled = false` for safety, sets `catalog.enabled = false` (without touching `presentation.visible`) on models removed from Sub2API, validates against `model-config.schema.json` with `ajv`, and publishes if non-volatile fields changed.

### Rotating Passwords
- **Admin console password**: Run on `154.12.57.162`:
  ```bash
  CONFIG_DATA_DIR=/var/lib/canvas-config /srv/canvas-config/runtime/bin/node /srv/canvas-config/app/server.mjs --hash-password
  chown canvasconfig:canvasconfig /var/lib/canvas-config/admin.json && chmod 600 /var/lib/canvas-config/admin.json
  systemctl restart canvas-config
  ```
- **PostgreSQL `canvas_config_ro` password**: Update PostgreSQL role password via `runuser -u postgres -- psql`, update `"password"` in `/var/lib/canvas-config/sub2api-db.json` (`0600`), and `systemctl restart canvas-config` (sync queries read `sub2api-db.json`).

### Canvas & Sub2API Menu Integration
- **Enterprise Flow Canvas remote CONFIG URL**: `https://vids.ravenhash.org/config`
- **Adding a Sub2API `自定义菜单` entry for operators**:
  1. Log in to Sub2API admin (`https://vids.ravenhash.org/admin`).
  2. Open **系统设置 → 自定义菜单 (Custom Menu Items)** and add an external/admin link pointing to `https://vids.ravenhash.org/canvas-config/admin` (label e.g. `企业 CONFIG 管理`).
