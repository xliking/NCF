#!/usr/bin/env node
/**
 * Publish latest `notion-quick-capture.user.js` to Cloudflare Companion Worker
 * Usage:
 *   CF_WORKER_URL="https://nqc.mcxlike.com" CF_AUTH_TOKEN="your_auth_token" node tools/publish-cf.mjs "本次更新说明"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const scriptPath = path.join(rootDir, 'notion-quick-capture.user.js');

const workerUrl = String(process.env.CF_WORKER_URL || 'https://nqc.mcxlike.com').trim().replace(/\/+$/, '');
const authToken = String(process.env.CF_AUTH_TOKEN || '').trim();
const changelog = String(process.argv.slice(2).join(' ') || process.env.CF_CHANGELOG || '').trim();

if (!authToken) {
  console.error('Error: Missing CF_AUTH_TOKEN environment variable.');
  process.exit(1);
}

const code = fs.readFileSync(scriptPath, 'utf8');
const verMatch = /\/\/\s*@version\s+([^\s]+)/.exec(code);
const version = verMatch ? verMatch[1].trim() : '1.0.0';

const resp = await fetch(`${workerUrl}/api/version/publish`, {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${authToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({ version, code, changelog })
});

const data = await resp.json().catch(() => ({}));
if (!resp.ok || !data.ok) {
  console.error(`[publish-cf] Failed (HTTP ${resp.status}):`, data.error || data);
  process.exit(1);
}

console.log(`[publish-cf] Published v${data.version} (${(data.size / 1024).toFixed(1)} KB)`);
console.log(`  Browser Code Viewer : ${data.codeUrl}`);
console.log(`  Raw Plaintext Code  : ${data.rawUrl}`);
console.log(`  Tampermonkey Update : ${data.installUrl}`);
