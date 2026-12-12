#!/usr/bin/env node
/**
 * Publish latest `notion-quick-capture.user.js` to Cloudflare Companion Worker
 * Usage:
 *   CF_WORKER_URL="https://ncf.yourdomain.com" CF_AUTH_TOKEN="your_auth_token" node tools/publish-cf.mjs "本次更新说明"
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const scriptPath = path.join(rootDir, 'notion-quick-capture.user.js');

execFileSync(process.execPath, [path.join(rootDir, 'tools', 'build.mjs')], { stdio: 'inherit' });

const customDomain = String(process.env.CUSTOM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/\/.*$/, '');
const workerUrl = String(process.env.CF_WORKER_URL || (customDomain ? `https://${customDomain}` : ''))
  .trim()
  .replace(/\/+$/, '');
const authToken = String(process.env.CF_AUTH_TOKEN || process.env.AUTH_TOKEN || '').trim();
const explicitChangelog = String(process.argv.slice(2).join(' ') || process.env.CF_CHANGELOG || '').trim();

if (!workerUrl) {
  console.error('Error: Missing CF_WORKER_URL (or CUSTOM_DOMAIN) environment variable.');
  process.exit(1);
}
if (!authToken) {
  console.error('Error: Missing CF_AUTH_TOKEN (or AUTH_TOKEN) environment variable.');
  process.exit(1);
}

let code = fs.readFileSync(scriptPath, 'utf8');
let workerHost = '';
try { workerHost = new URL(workerUrl).hostname; } catch (_) {}
code = code
  .replace(/^(\/\/\s*@updateURL\s+).*$/m, `$1${workerUrl}/notion-quick-capture.user.js`)
  .replace(/^(\/\/\s*@downloadURL\s+).*$/m, `$1${workerUrl}/notion-quick-capture.user.js`)
  .replace(/defaultUpdateOrigin:\s*'[^']*'/g, `defaultUpdateOrigin: '${workerUrl}'`);
if (workerHost && !code.includes(`@connect      ${workerHost}`)) {
  code = code.replace(/(\/\/\s*@connect\s+raw\.githubusercontent\.com)/, `$1\n// @connect      ${workerHost}`);
}

const verMatch = /\/\/\s*@version\s+([^\s]+)/.exec(code);
const version = verMatch ? verMatch[1].trim() : '1.0.0';
let changelog = explicitChangelog;
if (!changelog) {
  const notePath = path.join(rootDir, 'updates', `v${version}.md`);
  if (fs.existsSync(notePath)) {
    changelog = fs.readFileSync(notePath, 'utf8').trim();
  }
}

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
