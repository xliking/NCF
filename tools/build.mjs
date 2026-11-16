#!/usr/bin/env node
/**
 * Zero-dependency bundler for Notion Quick Capture.
 * Assembles modular files under `src/` into a readable, unminified single-file
 * userscript (`notion-quick-capture.user.js`) suitable for Tampermonkey and
 * Greasy Fork distribution, then validates syntax via `node --check`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');
const OUT_FILE = path.join(ROOT, 'notion-quick-capture.user.js');

const files = fs.readdirSync(SRC_DIR)
  .filter((name) => /^\d{2}-.+\.(js|css)$/.test(name))
  .sort();

if (!files.length) {
  console.error('[build] No source files found in src/');
  process.exit(1);
}

const chunks = [];
for (const file of files) {
  const fullPath = path.join(SRC_DIR, file);
  const content = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  if (file.endsWith('.css')) {
    if (content.includes('`') || content.includes('${')) {
      throw new Error(`[build] CSS file ${file} must not contain backticks or template expressions.`);
    }
    chunks.push(
      '  // ---------------------------------------------------------------------------\n' +
      '  // Styles — injected into the shadow root, so host page CSS can never leak in.\n' +
      '  // ---------------------------------------------------------------------------\n\n' +
      '  const STYLE = String.raw`\n' +
      content.replace(/\n+$/, '') + '\n' +
      '  `;\n'
    );
  } else {
    chunks.push(content.replace(/\n+$/, '') + '\n');
  }
}

const output = chunks.join('\n');
fs.writeFileSync(OUT_FILE, output, 'utf8');

execFileSync(process.execPath, ['--check', OUT_FILE], { stdio: 'inherit' });
const lineCount = output.split('\n').length;
console.log(`[build] Built notion-quick-capture.user.js from ${files.length} modules (${lineCount} lines) — syntax OK.`);
