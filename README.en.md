<div align="center">

# NCF · Notion × Cloudflare Workspace

**Highlight text on any web page and save it to Notion in seconds — with AI, image hosting, temp email and cross-device file drop running on your own Cloudflare free tier.**

[![Version](https://img.shields.io/badge/version-v1.5.8-dd6848?style=flat-square)](updates/v1.5.8.md)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-Userscript-1f1d1a?style=flat-square)](notion-quick-capture.user.js)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%7C%20R2%20%7C%20KV%20%7C%20AI-f38020?style=flat-square)](cloudflare-worker/worker.js)

[Features](#features) · [Quick Start](#quick-start) · [Auto Updates](#auto-updates) · [API](#open-api) · [FAQ](#faq)

English · **[简体中文](README.md)**

<img src="shots/panel.jpg" alt="NCF main panel" width="820" />

</div>

## What is NCF?

NCF is a two-part, self-hosted workspace. Your data only ever touches your own accounts — no third-party relay server in between:

| Part | File | What it does |
| --- | --- | --- |
| Browser userscript | [`notion-quick-capture.user.js`](notion-quick-capture.user.js) | Single-file Tampermonkey script, Shadow DOM isolated, zero runtime dependencies |
| Edge backend | [`cloudflare-worker/worker.js`](cloudflare-worker/worker.js) | Single-file, zero-dependency Cloudflare Worker designed to run entirely within the Cloudflare free tier |

Notes go straight to the official Notion API. Images, files, mail and encrypted settings live in your own Cloudflare R2 / KV.

## Features

### Capture & reading

- **Highlight to Notion**: select text, get a floating capsule, save to Notion with links, bold, code and list structure preserved. 23 native Notion block types, multiple databases, templates, tags and favorites.
- **In-page highlights**: temporary (clears on refresh) and permanent (four colors, restored across visits).
- **Selection translation**: a translation box that stays put while you scroll; bilingual paragraph translation for English pages.
- **Resume reading**: saves scroll position and paragraph anchors per page.

### AI & multimodal

- **Screenshot capture** (`Alt + Shift + S`), table extraction from charts (Markdown / TSV / Notion table), formula-to-LaTeX.
- **Image OCR, translation and summarization** from a hover toolbar on any image.
- **AI deep-read** of the current page, streamed, one click to save to Notion.
- **Note RAG**: ask questions over your own saved notes, powered by Cloudflare Workers AI embeddings with citations.

### Cloud tools (your own Cloudflare account)

- **R2 image hosting**: upload, rename, truly delete, with CDN links.
- **Cross-device drop box**: files or text become a short link + QR code; optional expiry and burn-after-reading.
- **Temp email for verification codes**: unlimited `*@your-domain` addresses via Cloudflare Email Routing catch-all; codes are extracted and auto-filled into signup forms.
- **Scheduled push & daily digest**: cron reminders to Feishu / WeCom bots or email.
- **Encrypted sync**: settings backed up to your own KV with AES-GCM-256; restore on a new device with one connection string.

## Quick Start

### Option 1: Deploy to Cloudflare (recommended, includes auto updates)

No local Node.js, no Cloudflare API token to create by hand. The button clones this repo into your GitHub account, auto-provisions KV, R2, Workers AI and Cron, and deploys the Worker. Upstream updates keep syncing into your copy and redeploy automatically.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xliking/NCF)

1. Click the button and sign in to Cloudflare and GitHub (both free).
2. On the setup page, fill in one secret: `AUTH_TOKEN` — any strong random string you invent; it's the pairing password between the script and your Worker. Optional variables like `MAIL_DOMAIN` can stay empty.
3. When deployment finishes, open `https://<your-worker-domain>/setup` (install [Tampermonkey](https://www.tampermonkey.net/) first), install the userscript and enter the same `AUTH_TOKEN` to pair.

> Note: image hosting and file drop use R2. Enabling R2 on a Cloudflare account requires a payment method on file (free tier included). If setup fails at the R2 step, enable R2 in the Cloudflare dashboard and retry, or use the Fork option below.

### Option 2: Fork + GitHub Actions (custom domain / mail domain)

No local Node.js needed — GitHub Actions creates and binds Cloudflare KV, R2, Workers AI and Cron for you.

1. **Fork this repo**: https://github.com/xliking/NCF
2. In your fork, go to `Settings → Secrets and variables → Actions` and add two secrets:
   - `CF_API_TOKEN`: create at https://dash.cloudflare.com/profile/api-tokens with the **Edit Cloudflare Workers** template, plus `Workers R2 Storage: Edit` and `Workers AI: Read`. For temp email, also add `Email Routing Rules: Edit`.
   - `AUTH_TOKEN`: any strong random string you make up — it's the password between the script and your Worker.
3. Open the `Actions` tab (enable workflows on first visit), pick **一键部署与自动追更 NCF 到 Cloudflare** ("One-click deploy & auto-update NCF to Cloudflare"), and click **Run workflow**. Custom domain and mail domain are optional; the free `workers.dev` domain works out of the box.
4. When it finishes, open the `https://<your-worker>/setup` link from the run summary, install the userscript (needs [Tampermonkey](https://www.tampermonkey.net/)), enter your `AUTH_TOKEN`, done.

### Option 3: Userscript only

Just want highlight-to-Notion, highlights and translation? Install the single-file script directly:

https://raw.githubusercontent.com/xliking/NCF/main/notion-quick-capture.user.js

### Option 4: Command-line deploy

```bash
git clone https://github.com/xliking/NCF.git
cd NCF

CF_API_TOKEN="<YOUR_CF_API_TOKEN>" \
AUTH_TOKEN="<YOUR_AUTH_TOKEN>" \
CUSTOM_DOMAIN="ncf.example.com" \
MAIL_DOMAIN="example.com" \
node tools/auto-deploy-cf.mjs
```

See [`cloudflare-worker/README.md`](cloudflare-worker/README.md) for manual Wrangler deployment and [`DEPLOY.md`](DEPLOY.md) for the full pipeline.

### Connect Notion

1. Create an **Internal** integration at https://app.notion.com/developers/connections with `Read / Update / Insert content` permissions.
2. Open the Notion page that will hold your notes, click `··· → Connections`, and add the integration.
3. Click the NCF floating button on any page, paste the `ntn_...` token, pick the page — NCF creates the inbox database for you.

## Auto Updates

Fork users never update manually:

- Your fork's GitHub Actions checks upstream `xliking/NCF` **every 12 hours** and skips when nothing changed (zero Cloudflare quota used).
- When there is an update, it merges upstream, rebuilds the userscript and redeploys to your Worker.
- The browser script hot-upgrades across tabs without refresh, keeping panel state.

To opt out, add `DISABLE_UPSTREAM_SYNC=true` under `Actions → Variables` in your fork.

## Open API

Your deployed Worker serves interactive docs at `https://<your-worker>/docs` and an OpenAPI spec at `/api/openapi.json`. Authenticate with `Authorization: Bearer <AUTH_TOKEN>` or `X-API-Key: <AUTH_TOKEN>`.

| Module | Endpoint | Description |
| --- | --- | --- |
| Health | `GET /api/ping` | Worker status and KV / R2 / AI bindings |
| Version | `GET /api/version` | Hosted script version and changelog |
| Temp email | `POST /api/mail/address` | Generate an email address |
| Temp email | `GET /api/mail/latest` | Latest mail with extracted code / verification link |
| Temp email | `GET /api/mail/messages` | Inbox list |
| Images | `POST /api/r2/upload` | Upload an image, returns URL + Markdown |
| Drop box | `POST /api/drop/upload` | Upload file/text, returns a short link |
| AI gateway | `POST /api/ai/v1/chat/completions` | OpenAI-compatible endpoint with SSE streaming |

## FAQ

**How is this different from Notion's official Web Clipper?**
The official clipper saves whole pages. NCF is built around *selection-level* capture — highlight a sentence, keep its formatting, file it in one click — and adds AI reading, image hosting, temp email and file drop on your own Cloudflare account, none of which the official clipper does.

**Why do I need to deploy a Worker?**
The userscript alone covers capture, highlights and translation. The Worker unlocks the cloud features (AI gateway, R2, temp email, sync) using *your* free Cloudflare quota instead of a shared backend — so there's no server of ours seeing your data, and nothing to shut down on you.

**Is my data safe?**
Notes go browser → Notion API directly. Cloud data sits in your own Cloudflare KV/R2, settings are AES-GCM-256 encrypted, and the Worker requires your `AUTH_TOKEN` for every API call.

**Does deleting images/drop files really delete them?**
Yes — objects are physically deleted from R2 and the KV index is cleaned; links 404 immediately. Expired drops are cleaned up by Cron.

## Contributing

Issues and PRs are welcome. Please run `node tools/build.mjs` before submitting to confirm the build and syntax checks pass, and mention which module your change touches.

## License

[MIT License](LICENSE) © xlike
