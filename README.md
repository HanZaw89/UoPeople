# UoPeople

This dashboard is published as a GitHub Pages site. Open the site at the repository Pages URL to view the interactive pathway tracker.

If the site shows a blank page or only a heading, ensure that GitHub Pages is serving the repository root and that the published branch includes both index.html and 404.html.

## Automatic cross-device sync

The dashboard saves progress in the current browser automatically. To sync between browsers without signing in on each device, deploy the included Cloudflare Worker and share the generated sync link once. The link is a bearer key: anyone with it can read and change the associated progress. Sync data is stored as plain JSON, so do not put sensitive information in the dashboard.

### One-time service setup

Cloudflare account access is needed only to deploy/manage the storage service. Dashboard users do not need a Cloudflare or GitHub account, password, or token.

1. Install Node.js, then open a terminal in `sync-worker`.
2. Log in to Cloudflare and create the database:

   ```sh
   npx wrangler login
   npx wrangler d1 create uopeople-pathway-sync
   ```

3. Copy the `database_id` from the command output into `sync-worker/wrangler.toml`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.
4. Create the table and deploy the Worker:

   ```sh
   npx wrangler d1 execute uopeople-pathway-sync --remote --file=./migrations/0001_create_states.sql
   npx wrangler deploy
   ```

   The deploy output includes the service URL, usually `https://uopeople-pathway-sync.<your-subdomain>.workers.dev`.

The Worker allows requests only from the configured origin(s) in `ALLOWED_ORIGIN` (`https://hanzaw89.github.io` by default). You can supply a comma-separated list in `sync-worker/wrangler.toml` (scheme and hostname only, no path) if you publish under a custom domain or additional origin, then deploy again.

### Pairing devices

1. In the dashboard, select **Sync**, paste the Worker URL under **Option 1**, and select **Create sync link**.
2. Copy the generated link and either open it once on each other browser/device, or paste it under **Option 2 · Join existing sync** inside the **Sync** modal.

Edits save immediately to `localStorage` on every change, debounce cloud sync with `keepalive` flushing on tab hide/close, sync across open tabs in the same browser, and use field-level 3-way merging so concurrent offline edits on different devices combine instead of overwriting each other. Disconnecting stops cloud sync on that browser without deleting the cloud copy.