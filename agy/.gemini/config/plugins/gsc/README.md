# Google Search Console plugin for Antigravity CLI (`agy`)

Read-only Google Search Console MCP plugin for properties explicitly granted to a Google Cloud service account and allowlisted locally.

## Tools

- `gsc_status` — show safe local setup status without exposing credentials (also invocable via `/gsc-status`)
- `gsc_list_sites` — list properties visible to the service account and whether each is allowlisted
- `gsc_search_analytics` — query clicks, impressions, CTR, and average position
- `gsc_inspect_url` — inspect a URL's current Google index status
- `gsc_list_sitemaps` — list submitted sitemaps and status

All API calls use the read-only OAuth scope `https://www.googleapis.com/auth/webmasters.readonly`.

## Configuration

Default config file (shared with existing setup):

```text
~/.config/pi-google/search-console.json
```

See `config.example.json` for the expected format. Environment overrides:

- `GSC_CONFIG_FILE` — alternate config path
- `GSC_SERVICE_ACCOUNT_FILE` — alternate service-account JSON key path
- `GOOGLE_APPLICATION_CREDENTIALS` — credential fallback

Config changes (such as adding a property to `allowedSites`) are picked up automatically on the next call.

## Setup & Tests

```bash
cd ~/.gemini/config/plugins/gsc
npm install
npm test
```

Validate the plugin manifest and structure:

```bash
agy plugin validate --strict ~/.gemini/config/plugins/gsc
```
