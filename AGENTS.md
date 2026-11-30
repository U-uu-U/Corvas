# Repository Workflow

- Follow `CONTRIBUTING.md` for branch ownership, integration, and release rules.
- Use `dev` for ongoing development once the team creates it. Integrate verified changes into `master` through a pull request.
- Preserve collaborator changes and uncommitted work. Do not mix unrelated changes into a commit.
- Reuse an existing appropriate integration PR rather than opening another long-lived release branch.
- Do not create release tags or trigger Windows/macOS packaging unless the user requests a release. Both platform packages must use the same source commit.

# Relay Accounting

- Both art and cart now use CNY accounting. Art migrated from USD at 6.75 on 2026-09-24, including user wallets, token quotas, prices, and historical ledger amounts. See `docs/art-cny-migration.md`; older deployment notes describe the pre-migration USD state and must not be used as current conversion instructions.

# CONFIG Operations

- As of 2026-10-25, ai New API and CONFIG run on `45.58.184.163:22` (debian, cloud SSH key, sudo -n). CONFIG remains `/srv/flow-config`, port 8087. `154.12.57.46` and `154.12.57.162` are retired origins/proxies with stale data. See `docs/newapi-site-migration.md`; do not run historical deployment scripts against those databases. Do not interrupt active server requests or generation jobs during deployment.
- As of 2026-10-31, ai New API is the only active built-in canvas login site. Art and cart are retired from active UI/catalog only; preserve historical credentials/tasks and existing release-download infrastructure. CONFIG r76 archives art-exclusive entries and removes art from shared bindings while retaining empty retired-host scopes and independent third-party routes. See `docs/newapi-site-migration.md`. The 2026-10-25 backend fixes are still staged on disk but not loaded into the running service; do not claim they are live or restart active services without a draining plan.
- As of 2026-11-02, CONFIG r79 and New API channel 128 expose `sd2.5-sss` at CNY 6.5/request (720p, 5-30s). Channel 111's `sd2.5-n-480p`, `sd2.5-n`, and `sd2.5-nb` are retired from new calls. Preserve their adapters and task history. See `docs/mofang-video.md` for the scoped receipts and the existing group identity retained for Key compatibility.
- As of 2026-11-29, Enterprise CONFIG (`CONFIG_MODE=enterprise`, `CONFIG_BASE_PATH=/canvas-config`, `canvas-config.service` on `127.0.0.1:8088`, Node `v24.14.0` under `/srv/canvas-config/runtime`) is live on `154.12.57.162` (`vids.ravenhash.org`) alongside Sub2API without modifying `45.58.184.163` personal CONFIG or restarting `sub2api`/`postgresql`. It reads Sub2API via read-only `canvas_config.snapshot(bigint[])` (`canvas_config_ro`), exposes `https://vids.ravenhash.org/config` and `https://vids.ravenhash.org/canvas-config/admin`, and blocks direct CONFIG sync from `third-party` upstream sites. See `docs/enterprise-config.md`.

- For CONFIG model/group enable or disable requests, use `docs/config-channel-control.md` and `scripts/config-channel-control.py`. Reuse the deployed control tool instead of rebuilding or redeploying the service.
- CONFIG stable and the legacy preview endpoint share one published catalog. Keep CONFIG separate from art/cart relay backends; receipts restore only the enabled fields changed by that operation.
- Use each model card's call switch (`catalog.enabled`) for routine canvas call control. Disabling calls must keep the card visible; do not change `presentation.visible` unless hiding is explicitly requested. Publish to the selected CONFIG channel; relay backends remain a separate scope.
- Conditional parameter rules and customer/admin error boundaries are documented in `docs/remote-rules-and-errors.md`. Keep diagnostic credentials and private error mappings out of public CONFIG; never infer billing or retry submissions from missing logs.
- Customer error submissions and retention rules are documented in `docs/customer-error-reports.md`. Public submission responses contain receipts only; client-supplied context and server evidence must remain distinct.
- Model health aggregation is documented in `docs/generation-health.md`. Use real relay task outcomes, keep art/cart separate, and publish aggregates only. Missing completion timestamps must not be replaced with async submission latency.
