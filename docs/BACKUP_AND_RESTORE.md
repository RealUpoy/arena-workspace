# Backup and restore

The data is the `database/` folder (JSON files + `uploads-products/`). Automatic backups are written to `database/backups/` (daily + before risky actions).

## Manual backup (before every deploy)
Stop the server (or accept a tiny race), then: `tar -czf zenithx-db-$(date +%F).tar.gz database/` and copy it off the server. Also keep a separate secure copy of `GATEWAY_ENCRYPTION_KEY` (without it stored gateway credentials cannot be decrypted).

## Restore
1. Stop the server.
2. Move the broken `database/` aside; extract the backup so `database/*.json` are in place.
3. Start the server (an unfinished journal `.txn.json` is completed or discarded automatically).
4. Run `npm run reconcile` - wallet balances must equal the ledger.
5. If gateway credentials show as unreadable, the `GATEWAY_ENCRYPTION_KEY` differs from the one used at backup time.

## Crash recovery
`.txn.json` + `*.stg` files in `database/` after a crash are handled on start (roll-forward if the journal is complete, otherwise discarded). Do not delete them manually while the server is running.
