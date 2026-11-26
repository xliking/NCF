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
  .filter((name) => /^\d{2}[a-z]?-.+\.(js|css)$/.test(name))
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
    const noStringsCss = content.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
    let inComment = false;
    for (let i = 0; i < noStringsCss.length - 1; i += 1) {
      if (!inComment && noStringsCss[i] === '/' && noStringsCss[i + 1] === '*') {
        inComment = true;
        i += 1;
      } else if (inComment && noStringsCss[i] === '*' && noStringsCss[i + 1] === '/') {
        inComment = false;
        i += 1;
      } else if (!inComment && noStringsCss[i] === '*' && noStringsCss[i + 1] === '/') {
        throw new Error(`[build] CSS file ${file} has an unmatched closing '*/' near offset ${i}.`);
      }
    }
    if (inComment) {
      throw new Error(`[build] CSS file ${file} has an unclosed '/*' comment.`);
    }
    const strippedCss = noStringsCss.replace(/\/\*[\s\S]*?\*\//g, '');
    let braceDepth = 0;
    for (let i = 0; i < strippedCss.length; i += 1) {
      if (strippedCss[i] === '{') braceDepth += 1;
      else if (strippedCss[i] === '}') braceDepth -= 1;
      if (braceDepth < 0) {
        throw new Error(`[build] CSS file ${file} has an unmatched closing '}' near offset ${i}.`);
      }
    }
    if (braceDepth !== 0) {
      throw new Error(`[build] CSS file ${file} has ${braceDepth} unclosed '{' block(s).`);
    }
    const constName = file.startsWith('06a-')
      ? 'CORE_STYLE'
      : file.startsWith('06b-')
        ? 'PANEL_STYLE'
        : 'STYLE';
    chunks.push(
      '  // ---------------------------------------------------------------------------\n' +
      `  // Styles (${constName}) — injected into the shadow root.\n` +
      '  // ---------------------------------------------------------------------------\n\n' +
      `  const ${constName} = String.raw\`\n` +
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
