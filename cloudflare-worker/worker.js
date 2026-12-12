/**
 * NCF (Notion × Cloudflare) — Serverless Cloud Companion Worker
 * ==============================================================
 * 100% Free-Tier friendly Cloudflare Worker providing:
 *  - [#3] R2 Permanent Image Hosting (`POST /api/r2/upload`, public `GET /r2/:key+`)
 *  - [#4] Temp Mail Receiver (`email()` Catch-All + OTP code & verify link extraction + `/api/mail/*`)
 *  - [#5] Timed Reminders (`POST/GET/DELETE /api/reminders` + Cron Trigger -> 飞书 / 邮件 / 企业微信)
 *  - [#6] Daily AI Knowledge Digest & Random Walk (`/api/digest/*` — strictly opt-in via switch!)
 *  - [#8] End-to-End Encrypted Multi-Device Config Sync (`GET/PUT /api/sync/:slot`)
 *  - [#9] Single-Note Share Shortlinks (`POST /api/share`, public `GET/POST /s/:id` w/ password & burn-after-read)
 *  - [#1 Bonus] Optional Workers AI OpenAI-compatible proxy (`POST /api/ai/v1/chat/completions`)
 *
 * Bindings (configured in wrangler.toml or Cloudflare Dashboard):
 *  - env.AUTH_TOKEN  : Secret string shared with your Tampermonkey script
 *  - env.KV          : KV Namespace (for Temp Mail, Reminders, Digest config, Sync, Share links)
 *  - env.R2_BUCKET   : (Optional) R2 Bucket for image hosting
 *  - env.AI          : (Optional) Workers AI binding (`[ai] binding = "AI"`)
 *  - env.R2_PUBLIC_BASE : (Optional) Custom public domain for R2, e.g. "https://img.example.com"
 *  - env.MAIL_DOMAIN    : (Optional) Default domain for temp mail, e.g. "example.com"
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-NQC-Filename, X-NQC-Content-Type, X-NQC-TTL, X-NQC-Burn, X-NQC-Version, X-NQC-Changelog, X-NCF-Filename, X-NCF-Content-Type, X-NCF-TTL, X-NCF-Burn, X-NCF-Version, X-NCF-Changelog',
  'Access-Control-Max-Age': '86400'
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS_HEADERS, extraHeaders)
  });
}

function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: Object.assign({
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow'
    }, extraHeaders)
  });
}

function escapeHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function safeDecodeURIComponent(val) {
  if (val == null) return '';
  try {
    return decodeURIComponent(String(val));
  } catch (_) {
    return String(val || '');
  }
}

function sanitizeMailDomain(val) {
  const cleaned = String(val || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^.*@/, '')
    .replace(/:\d+$/, '')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase();
  if (!cleaned || cleaned.length > 253) return '';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

async function getWorkerMailConfig(env) {
  const envDom = sanitizeMailDomain(env?.MAIL_DOMAIN || '');
  let stored = null;
  if (env?.KV) {
    try {
      stored = await env.KV.get('mail:config', 'json');
    } catch (_) {}
  }
  const hasStoredDefault = stored && Object.prototype.hasOwnProperty.call(stored, 'defaultDomain');
  const storedDefault = sanitizeMailDomain(stored?.defaultDomain || '');
  const defaultDomain = hasStoredDefault ? (storedDefault || envDom) : envDom;
  const rawDomains = Array.isArray(stored?.domains) ? stored.domains : [];
  const hasStoredDomains = Array.isArray(stored?.domains);
  const domains = [...new Set([
    defaultDomain,
    ...rawDomains.map(sanitizeMailDomain),
    ...(!hasStoredDomains && envDom ? [envDom] : [])
  ].filter(Boolean))].slice(0, 30);
  return { defaultDomain, domains };
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(String(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacSha256Base64(keyString, messageString) {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(keyString),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(messageString));
  let binary = '';
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function verifyAuth(request, env) {
  const expected = String(env.AUTH_TOKEN || '').trim();
  if (!expected) {
    return { ok: false, status: 500, error: '服务端尚未配置 AUTH_TOKEN 环境变量' };
  }
  const auth = request.headers.get('Authorization') || '';
  let token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    token = String(request.headers.get('X-API-Key') || '').trim();
  }
  if (!token) {
    try {
      token = String(new URL(request.url).searchParams.get('token') || '').trim();
    } catch (_) {}
  }
  if (!timingSafeEqualStr(token, expected)) {
    return { ok: false, status: 401, error: 'Worker 密钥校验失败（401 Unauthorized）' };
  }
  return { ok: true };
}

function requireKV(env) {
  if (!env.KV) {
    throw new Error('Worker 尚未绑定 KV 命名空间（请绑定变量名 KV）');
  }
  return env.KV;
}

// ============================================================================
// Security & Concurrency Primitives: AES-GCM-256 At-Rest Encryption,
// Lock-Free KV Prefix Indexing, and Quantized BGE-M3 Vector RAG
// ============================================================================

function bytesToBase64(bytes) {
  let binary = '';
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u8.length; i += 1) binary += String.fromCharCode(u8[i]);
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(String(b64 || ''));
  const u8 = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) u8[i] = binary.charCodeAt(i);
  return u8;
}

async function deriveWorkerAesKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(String(passphrase || '')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptWorkerObject(obj, secret) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) throw new Error('Missing encryption secret');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWorkerAesKey(cleanSecret, salt);
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  return {
    __ncfEnc: 1,
    alg: 'AES-GCM-256',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(cipher)
  };
}

async function decryptWorkerObject(envelope, secret) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret || !envelope?.ciphertext || !envelope?.iv || !envelope?.salt) return null;
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const cipher = base64ToBytes(envelope.ciphertext);
  const key = await deriveWorkerAesKey(cleanSecret, salt);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

function safeKvMeta(metaObj) {
  // Cloudflare KV limits metadata JSON to <= 1024 bytes
  if (!metaObj || typeof metaObj !== 'object') return undefined;
  const enc = new TextEncoder();
  const str = JSON.stringify(metaObj);
  if (enc.encode(str).length <= 960) return metaObj;
  const slim = Object.assign({}, metaObj);
  for (const k of ['verifyUrl', 'subject', 'name', 'title', 'from', 'r2Key', 'latestSubject']) {
    if (typeof slim[k] === 'string' && slim[k].length > 48) {
      slim[k] = slim[k].slice(0, 48);
    }
  }
  if (enc.encode(JSON.stringify(slim)).length <= 960) return slim;
  return {
    id: slim.id,
    dueAt: slim.dueAt,
    expiresAt: slim.expiresAt,
    receivedAt: slim.receivedAt
  };
}

async function kvListSafe(kv, prefix, maxTotal = 500) {
  if (!kv || typeof kv.list !== 'function') return { keys: [], ok: false };
  const keys = [];
  let cursor;
  try {
    while (keys.length < maxTotal) {
      const batchLimit = Math.min(1000, maxTotal - keys.length);
      const res = await kv.list({ prefix, limit: batchLimit, ...(cursor ? { cursor } : {}) });
      if (Array.isArray(res?.keys)) keys.push(...res.keys);
      if (!res?.list_complete && res?.cursor) {
        cursor = res.cursor;
      } else {
        break;
      }
    }
    return { keys, ok: true };
  } catch (err) {
    console.warn(`[NCF KV.list degraded] prefix="${prefix}":`, err?.message || err);
    return { keys, ok: false };
  }
}

async function kvListAll(kv, prefix, maxTotal = 500) {
  const { keys } = await kvListSafe(kv, prefix, maxTotal);
  return keys;
}

async function readDigestConfig(kv, env) {
  const raw = await kv.get('digest:config');
  if (!raw) return { enabled: false };
  const parsed = JSON.parse(raw);
  if (parsed?.encrypted && parsed?.secretsEnvelope && env.AUTH_TOKEN) {
    try {
      const secrets = await decryptWorkerObject(parsed.secretsEnvelope, env.AUTH_TOKEN);
      if (secrets && typeof secrets === 'object') {
        const merged = Object.assign({}, parsed, secrets);
        delete merged.secretsEnvelope;
        return merged;
      }
    } catch (_) {}
  }
  return parsed;
}

const CRON_STATE_KEY = 'cron:state';

function normalizePushTime(val, fallback = '08:30') {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(val || '').trim());
  if (!m) return fallback;
  let hh = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  if (hh === 24) hh = 0;
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return fallback;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function defaultCronState() {
  return {
    v: 1,
    initialized: false,
    nextReminderAt: 0,
    digestEnabled: false,
    digestPushTime: '08:30',
    digestTimezone: 'Asia/Shanghai',
    digestLastSentDate: '',
    nextDropExpireAt: 0
  };
}

async function readCronState(kv) {
  if (!kv) return null;
  try {
    const raw = await kv.get(CRON_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return Object.assign(defaultCronState(), parsed);
    }
  } catch (_) {}
  return null;
}

async function patchCronState(kv, updater) {
  if (!kv) return;
  try {
    const current = (await readCronState(kv)) || defaultCronState();
    const next = typeof updater === 'function'
      ? Object.assign({}, current, updater(current) || {})
      : Object.assign({}, current, updater || {});
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      await kv.put(CRON_STATE_KEY, JSON.stringify(next));
    }
  } catch (_) {}
}

async function writeDigestConfig(kv, cfg, env) {
  const secret = String(env.AUTH_TOKEN || '').trim();
  const normalizedPushTime = normalizePushTime(cfg.pushTime);
  const digestMeta = {
    digestEnabled: Boolean(cfg.enabled),
    digestPushTime: normalizedPushTime,
    digestTimezone: String(cfg.timezone || 'Asia/Shanghai'),
    digestLastSentDate: String(cfg.lastSentDate || '')
  };
  if (!secret) {
    const plainCfg = Object.assign({}, cfg, { pushTime: normalizedPushTime });
    await kv.put('digest:config', JSON.stringify(plainCfg));
    await patchCronState(kv, digestMeta);
    return;
  }
  const secretFields = {
    notionToken: cfg.notionToken || '',
    databaseId: cfg.databaseId || '',
    databaseUrl: cfg.databaseUrl || '',
    randomCount: Number(cfg.randomCount) || 3,
    aiModel: cfg.aiModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    customAiBaseUrl: cfg.customAiBaseUrl || '',
    customAiKey: cfg.customAiKey || '',
    customAiModel: cfg.customAiModel || '',
    channels: cfg.channels || {}
  };
  const secretsEnvelope = await encryptWorkerObject(secretFields, secret);
  const stored = {
    version: 2,
    encrypted: true,
    enabled: Boolean(cfg.enabled),
    pushTime: normalizedPushTime,
    timezone: String(cfg.timezone || 'Asia/Shanghai'),
    lastSentDate: String(cfg.lastSentDate || ''),
    updatedAt: Number(cfg.updatedAt) || Date.now(),
    secretsEnvelope
  };
  await kv.put('digest:config', JSON.stringify(stored));
  await patchCronState(kv, digestMeta);
}

async function extractNotionTokenFromStoredSettings(kv, env) {
  const secret = String(env.AUTH_TOKEN || '').trim();
  try {
    const autoRaw = await kv.get('settings:auto');
    if (autoRaw) {
      const parsed = JSON.parse(autoRaw);
      if (parsed?.encrypted && parsed?.envelope && secret) {
        const dec = await decryptWorkerObject(parsed.envelope, secret);
        if (dec?.config?.token) return String(dec.config.token);
      } else if (parsed?.config?.token) {
        return String(parsed.config.token);
      }
    }
  } catch (_) {}
  try {
    const dig = await readDigestConfig(kv, env);
    if (dig?.notionToken) return String(dig.notionToken);
  } catch (_) {}
  return '';
}

const MAIL_INV_TS_MAX = 9999999999999;

function makeMailInvTs(ts = Date.now()) {
  const safe = Math.max(0, Math.min(MAIL_INV_TS_MAX, Math.floor(Number(ts) || Date.now())));
  return String(MAIL_INV_TS_MAX - safe).padStart(13, '0');
}

async function listMailboxMessagesWithStatus(kv, address = '', limit = 100) {
  const cleanAddr = String(address || '').trim().toLowerCase();
  const prefix = cleanAddr ? `mail:msg:${cleanAddr}:` : 'mail:recentmsg:';
  const legacyKey = cleanAddr ? `mail:box:${cleanAddr}` : 'mail:recent';
  const [{ keys: listedKeys, ok: listOk }, legacyRaw] = await Promise.all([
    kvListSafe(kv, prefix, limit),
    kv.get(legacyKey)
  ]);
  const perItemMsgs = await Promise.all(
    listedKeys.slice(0, limit).map(async (k) => {
      try {
        const raw = await kv.get(k.name);
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    })
  );
  let legacyMsgs = [];
  if (legacyRaw) {
    try { legacyMsgs = JSON.parse(legacyRaw); } catch (_) { legacyMsgs = []; }
  }
  const seen = new Set();
  const merged = [];
  for (const m of [...perItemMsgs.filter(Boolean), ...(Array.isArray(legacyMsgs) ? legacyMsgs : [])]) {
    if (!m || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    merged.push(m);
  }
  merged.sort((a, b) => (Number(b.receivedAt) || 0) - (Number(a.receivedAt) || 0));
  return { messages: merged.slice(0, Math.max(limit, 100)), ok: listOk };
}

async function listMailboxMessages(kv, address = '', limit = 100) {
  const { messages } = await listMailboxMessagesWithStatus(kv, address, limit);
  return messages;
}

async function listSavedMailAddressesInternal(kv) {
  const legacyRaw = await kv.get('mail:addresses');
  if (legacyRaw) {
    try {
      const parsed = JSON.parse(legacyRaw);
      if (parsed && !Array.isArray(parsed) && parsed.v === 2 && Array.isArray(parsed.items)) {
        return { items: parsed.items.slice(0, 100), complete: true };
      }
    } catch (_) {}
  }

  const { keys: addrKeys, ok: listOk } = await kvListSafe(kv, 'mail:addr:', 150);
  const map = new Map();
  for (const k of addrKeys) {
    const addr = String(k.metadata?.address || k.name.slice('mail:addr:'.length) || '').trim().toLowerCase();
    if (!addr || !addr.includes('@')) continue;
    map.set(addr, {
      address: addr,
      createdAt: Number(k.metadata?.createdAt) || Date.now(),
      metaCount: Number.isFinite(Number(k.metadata?.count)) ? Number(k.metadata.count) : 0,
      metaLatestSubject: k.metadata?.latestSubject || '',
      metaLatestCode: k.metadata?.latestCode || '',
      metaLatestAt: Number(k.metadata?.latestAt) || 0
    });
  }
  if (legacyRaw) {
    try {
      const parsed = JSON.parse(legacyRaw);
      const legacyList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
      for (const entry of legacyList) {
        const addr = String(entry?.address || entry || '').trim().toLowerCase();
        if (addr && addr.includes('@') && !map.has(addr)) {
          map.set(addr, {
            address: addr,
            createdAt: Number(entry?.createdAt) || Date.now(),
            metaCount: Number(entry?.metaCount ?? entry?.count) || 0,
            metaLatestSubject: entry?.metaLatestSubject || entry?.latestSubject || '',
            metaLatestCode: entry?.metaLatestCode || entry?.latestCode || '',
            metaLatestAt: Number(entry?.metaLatestAt ?? entry?.latestAt) || 0
          });
        }
      }
    } catch (_) {}
  }
  const list = Array.from(map.values());
  list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const trimmed = list.slice(0, 100);
  if (listOk) {
    try {
      await kv.put('mail:addresses', JSON.stringify({ v: 2, items: trimmed }));
    } catch (_) {}
  }
  return { items: trimmed, complete: listOk };
}

async function listSavedMailAddresses(kv) {
  const { items } = await listSavedMailAddressesInternal(kv);
  return items;
}

async function upsertMailAddressIndex(kv, patchEntry) {
  const addr = String(patchEntry?.address || '').trim().toLowerCase();
  if (!kv || !addr || !addr.includes('@')) return [];
  const { items: current, complete } = await listSavedMailAddressesInternal(kv);
  const existing = current.find((x) => x.address === addr);
  const mergedItem = {
    address: addr,
    createdAt: Number(patchEntry.createdAt || existing?.createdAt) || Date.now(),
    metaCount: patchEntry.metaCount !== undefined ? Number(patchEntry.metaCount) || 0 : (Number(existing?.metaCount) || 0),
    metaLatestSubject: patchEntry.metaLatestSubject !== undefined ? String(patchEntry.metaLatestSubject || '') : (existing?.metaLatestSubject || ''),
    metaLatestCode: patchEntry.metaLatestCode !== undefined ? String(patchEntry.metaLatestCode || '') : (existing?.metaLatestCode || ''),
    metaLatestAt: patchEntry.metaLatestAt !== undefined ? Number(patchEntry.metaLatestAt) || 0 : (Number(existing?.metaLatestAt) || 0)
  };
  const next = [mergedItem, ...current.filter((x) => x.address !== addr)];
  next.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const trimmed = next.slice(0, 100);
  try {
    await kv.put('mail:addresses', JSON.stringify({ v: complete ? 2 : 1, items: trimmed }));
  } catch (_) {}
  return trimmed;
}

async function removeMailAddressFromIndex(kv, address) {
  const addr = String(address || '').trim().toLowerCase();
  if (!kv || !addr) return [];
  const { items: current, complete } = await listSavedMailAddressesInternal(kv);
  const next = current.filter((x) => x.address !== addr);
  try {
    await kv.put('mail:addresses', JSON.stringify({ v: complete ? 2 : 1, items: next }));
  } catch (_) {}
  return next;
}

async function deleteAllMailKeysForAddress(kv, address, msgId = '') {
  const cleanAddr = String(address || '').trim().toLowerCase();
  if (!cleanAddr) return { deletedCount: 0 };
  const keys = await kvListAll(kv, `mail:msg:${cleanAddr}:`, 300);
  let deletedCount = 0;
  if (!msgId) {
    await Promise.all([
      ...keys.map((k) => kv.delete(k.name)),
      kv.delete(`mail:box:${cleanAddr}`),
      kv.delete(`mail:latest_otp:${cleanAddr}`)
    ]);
    deletedCount = keys.length;
    return { deletedCount };
  }
  const matching = keys.filter((k) => k.name.endsWith(`:${msgId}`) || k.metadata?.id === msgId);
  await Promise.all(matching.map((k) => kv.delete(k.name)));
  deletedCount += matching.length;
  const legacyRaw = await kv.get(`mail:box:${cleanAddr}`);
  if (legacyRaw) {
    try {
      const prev = JSON.parse(legacyRaw);
      if (Array.isArray(prev)) {
        const next = prev.filter((m) => m?.id !== msgId);
        if (next.length !== prev.length) {
          deletedCount += prev.length - next.length;
          if (next.length) await kv.put(`mail:box:${cleanAddr}`, JSON.stringify(next), { expirationTtl: 604800 });
          else await kv.delete(`mail:box:${cleanAddr}`);
        }
      }
    } catch (_) {}
  }
  return { deletedCount };
}

async function ensureR2MetaMerged(kv) {
  if (!kv) return {};
  let metaMap = {};
  const legacyMetaRaw = await kv.get('r2:meta');
  if (legacyMetaRaw) {
    try {
      const parsed = JSON.parse(legacyMetaRaw);
      if (parsed && typeof parsed === 'object') metaMap = parsed;
    } catch (_) {
      metaMap = {};
    }
  }
  if (!metaMap._ovMerged) {
    const { keys: ovKeys, ok: ovOk } = await kvListSafe(kv, 'r2:ov:', 500);
    for (const k of ovKeys) {
      const ovKey = k.name.slice('r2:ov:'.length);
      if (!ovKey) continue;
      let ovPatch = null;
      if (k.metadata?.name) {
        ovPatch = { name: k.metadata.name };
      } else {
        try {
          const raw = await kv.get(k.name);
          if (raw) ovPatch = JSON.parse(raw);
        } catch (_) {}
      }
      if (ovPatch && typeof ovPatch === 'object') {
        const cur = metaMap[ovKey];
        if (!cur?.updatedAt || (ovPatch.updatedAt && ovPatch.updatedAt > cur.updatedAt)) {
          metaMap[ovKey] = Object.assign({}, cur || {}, ovPatch);
        }
      }
    }
    if (ovOk) {
      metaMap._ovMerged = 1;
      try {
        await kv.put('r2:meta', JSON.stringify(metaMap));
        if (ovKeys.length) {
          await Promise.all(ovKeys.map((k) => kv.delete(k.name).catch(() => {})));
        }
      } catch (_) {}
    }
  }
  return metaMap;
}

async function listAllReminders(kv) {
  const [remKeys, legacyRaw] = await Promise.all([
    kvListAll(kv, 'rem:item:', 250),
    kv.get('reminders:list')
  ]);
  const perItems = await Promise.all(
    remKeys.map(async (k) => {
      try {
        const raw = await kv.get(k.name);
        return raw ? JSON.parse(raw) : null;
      } catch (_) {
        return null;
      }
    })
  );
  let legacy = [];
  if (legacyRaw) {
    try { legacy = JSON.parse(legacyRaw); } catch (_) { legacy = []; }
  }
  const map = new Map();
  for (const item of [...perItems.filter(Boolean), ...(Array.isArray(legacy) ? legacy : [])]) {
    if (item && item.id && !map.has(item.id)) map.set(item.id, item);
  }
  const all = Array.from(map.values());
  all.sort((a, b) => (Number(a.dueAt) || 0) - (Number(b.dueAt) || 0));
  return all;
}

// Quantized Int8 BGE-M3 Vector RAG helpers (`@cf/baai/bge-m3` -> 1024-d L2 normalized)
function quantizeVecToInt8B64(floatArr) {
  if (!Array.isArray(floatArr) || !floatArr.length) return '';
  let norm = 0;
  for (let i = 0; i < floatArr.length; i += 1) norm += floatArr[i] * floatArr[i];
  const invNorm = norm > 1e-12 ? 1 / Math.sqrt(norm) : 1;
  const u8 = new Uint8Array(floatArr.length);
  for (let i = 0; i < floatArr.length; i += 1) {
    const scaled = Math.max(-127, Math.min(127, Math.round(floatArr[i] * invNorm * 127)));
    u8[i] = scaled < 0 ? scaled + 256 : scaled;
  }
  return bytesToBase64(u8);
}

function cosineInt8WithFloat(int8B64, queryFloatNorm) {
  if (!int8B64 || !queryFloatNorm?.length) return 0;
  const binary = atob(int8B64);
  const len = Math.min(binary.length, queryFloatNorm.length);
  if (!len) return 0;
  let dot = 0;
  let docNormSq = 0;
  for (let i = 0; i < len; i += 1) {
    const code = binary.charCodeAt(i);
    const val = code > 127 ? code - 256 : code;
    dot += val * queryFloatNorm[i];
    docNormSq += val * val;
  }
  if (docNormSq <= 0) return 0;
  return dot / Math.sqrt(docNormSq);
}

async function embedTextsWithBgeM3(env, texts) {
  if (!env.AI || !Array.isArray(texts) || !texts.length) return [];
  const res = await env.AI.run('@cf/baai/bge-m3', { text: texts });
  if (Array.isArray(res?.data)) return res.data;
  if (Array.isArray(res?.embeddings)) return res.embeddings;
  return [];
}

async function loadRagIndex(env) {
  if (env.R2_BUCKET) {
    try {
      const obj = await env.R2_BUCKET.get('rag/index-v1.json');
      if (obj) {
        const txt = await obj.text();
        const parsed = JSON.parse(txt);
        if (parsed && typeof parsed.docs === 'object') return parsed;
      }
    } catch (_) {}
  }
  if (env.KV) {
    try {
      const raw = await env.KV.get('rag:index:v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.docs === 'object') return parsed;
      }
    } catch (_) {}
  }
  return { version: 1, updatedAt: 0, docs: {} };
}

async function saveRagIndex(env, indexObj) {
  const json = JSON.stringify(indexObj);
  if (env.R2_BUCKET) {
    await env.R2_BUCKET.put('rag/index-v1.json', json, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' }
    });
    return;
  }
  if (env.KV) {
    await env.KV.put('rag:index:v1', json);
  }
}

// ============================================================================
// Notification Dispatcher (#5 & #6): 飞书 / 邮件 / 企业微信
// ============================================================================

async function sendFeishuNotification(channel, payload) {
  const webhook = String(channel.feishuWebhook || '').trim();
  if (!webhook) throw new Error('未填写飞书机器人 Webhook 地址');
  const title = payload.title || 'Notion 速记通知';
  const bodyLines = [payload.body || ''];
  if (payload.url) bodyLines.push(`\n🔗 链接：${payload.url}`);
  const textContent = `【${title}】\n${bodyLines.join('\n').trim()}`;

  const body = {
    msg_type: 'text',
    content: { text: textContent }
  };

  const secret = String(channel.feishuSecret || '').trim();
  if (secret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const stringToSign = `${timestamp}\n${secret}`;
    body.timestamp = timestamp;
    body.sign = await hmacSha256Base64(stringToSign, '');
  }

  const resp = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data.code !== undefined && data.code !== 0)) {
    throw new Error(`飞书推送失败: ${data.msg || resp.status}`);
  }
  return 'feishu';
}

async function sendWeComNotification(channel, payload) {
  const webhook = String(channel.wecomWebhook || '').trim();
  if (!webhook) throw new Error('未填写企业微信机器人 Webhook 地址');
  const title = payload.title || 'Notion 速记通知';
  let md = `### ${title}\n${payload.body || ''}`;
  if (payload.url) {
    md += `\n\n> [点击查看详情](${payload.url})`;
  }
  const resp = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      msgtype: 'markdown',
      markdown: { content: md.slice(0, 4000) }
    })
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data.errcode !== undefined && data.errcode !== 0)) {
    throw new Error(`企业微信推送失败: ${data.errmsg || resp.status}`);
  }
  return 'wecom';
}

async function sendEmailNotification(channel, payload, env) {
  const to = String(channel.emailTo || '').trim();
  if (!to) throw new Error('未填写接收邮箱地址');
  const from = String(channel.emailFrom || env.MAIL_FROM || `noreply@${env.MAIL_DOMAIN || 'example.com'}`).trim();
  const provider = String(channel.emailProvider || 'resend').toLowerCase();
  const subject = payload.title || 'Notion 速记提醒';
  const safeUrl = safeHttpUrl(payload.url);
  const plainText = `${payload.body || ''}${safeUrl ? `\n\n查看链接: ${safeUrl}` : ''}`;
  const htmlBody = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#faf8f5;border:1px solid #ebe5dc;border-radius:14px;color:#1f1d1a">
      <h2 style="margin:0 0 14px;font-size:18px;color:#1f1d1a">${escapeHTML(subject)}</h2>
      <div style="white-space:pre-wrap;line-height:1.68;font-size:14px;color:#3d3831">${escapeHTML(payload.body || '')}</div>
      ${safeUrl ? `<div style="margin-top:18px"><a href="${escapeHTML(safeUrl)}" style="display:inline-block;padding:8px 16px;background:#dd6848;color:#fff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600">打开链接查看 →</a></div>` : ''}
      <div style="margin-top:20px;padding-top:12px;border-top:1px solid #ebe5dc;font-size:11px;color:#8c8479">由 NCF · Cloudflare Worker 自动发送</div>
    </div>
  `;

  if (provider === 'resend') {
    const apiKey = String(channel.emailApiKey || env.RESEND_API_KEY || '').trim();
    if (!apiKey) throw new Error('使用 Resend 发送邮件需配置 Resend API Key');
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text: plainText,
        html: htmlBody
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(`邮件发送失败 (Resend): ${data.message || resp.status}`);
    return 'email:resend';
  }

  if (provider === 'smtp2go') {
    const apiKey = String(channel.emailApiKey || env.SMTP2GO_API_KEY || '').trim();
    if (!apiKey) throw new Error('使用 SMTP2GO 发送邮件需配置 API Key');
    const resp = await fetch('https://api.smtp2go.com/v3/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        to: [to],
        sender: from,
        subject,
        text_body: plainText,
        html_body: htmlBody
      })
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || data?.data?.error) {
      throw new Error(`邮件发送失败 (SMTP2GO): ${data?.data?.error || resp.status}`);
    }
    return 'email:smtp2go';
  }

  if (provider === 'webhook' && channel.emailWebhookUrl) {
    const resp = await fetch(String(channel.emailWebhookUrl).trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text: plainText, html: htmlBody })
    });
    if (!resp.ok) throw new Error(`自定义邮件 Webhook 返回 HTTP ${resp.status}`);
    return 'email:webhook';
  }

  throw new Error(`不支持或未完整配置的邮件通道: ${provider}`);
}

async function dispatchNotifications(channels = {}, payload = {}, env = {}) {
  const sent = [];
  const errors = [];
  const tasks = [];

  if (channels.feishuEnabled && channels.feishuWebhook) {
    tasks.push(sendFeishuNotification(channels, payload).then((r) => sent.push(r)).catch((e) => errors.push(e.message)));
  }
  if (channels.wecomEnabled && channels.wecomWebhook) {
    tasks.push(sendWeComNotification(channels, payload).then((r) => sent.push(r)).catch((e) => errors.push(e.message)));
  }
  if (channels.emailEnabled && channels.emailTo) {
    tasks.push(sendEmailNotification(channels, payload, env).then((r) => sent.push(r)).catch((e) => errors.push(e.message)));
  }

  await Promise.all(tasks);
  if (!sent.length && errors.length) {
    throw new Error(errors.join('；'));
  }
  if (!sent.length && !errors.length) {
    throw new Error('请至少开启并填写一个通知渠道（飞书 / 邮件 / 企业微信）');
  }
  return { sent, errors };
}

// ============================================================================
// [#4] Email MIME Parser & OTP / Verification Link Extractor
// ============================================================================

function decodeMimeWords(str) {
  return String(str || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, charset, encoding, text) => {
    try {
      if (encoding.toUpperCase() === 'B') {
        const binary = atob(text.replace(/\s+/g, ''));
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(bytes);
      }
      const qp = text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_x, hex) => String.fromCharCode(parseInt(hex, 16)));
      const bytes = Uint8Array.from(qp, (c) => c.charCodeAt(0));
      return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(bytes);
    } catch (_) {
      return text;
    }
  });
}

function decodeTransferBody(rawBody, encoding = '', charset = 'utf-8') {
  const enc = String(encoding || '').trim().toLowerCase();
  try {
    if (enc === 'base64') {
      const cleaned = rawBody.replace(/[^A-Za-z0-9+/=]/g, '');
      const binary = atob(cleaned);
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(bytes);
    }
    if (enc === 'quoted-printable') {
      const softJoined = rawBody.replace(/=\r?\n/g, '');
      const bytes = [];
      for (let i = 0; i < softJoined.length; i += 1) {
        if (softJoined[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(softJoined.slice(i + 1, i + 3))) {
          bytes.push(parseInt(softJoined.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(softJoined.charCodeAt(i) & 0xff);
        }
      }
      return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(new Uint8Array(bytes));
    }
  } catch (_) {}
  return rawBody;
}

function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_m, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch (_) { return _m; }
    })
    .replace(/&#([0-9]{1,7});/g, (_m, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch (_) { return _m; }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&(apos|#39);/gi, "'");
}

function stripHtmlToText(html) {
  const cleaned = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article|header|footer|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(cleaned)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseHeaderBlock(rawHeaders) {
  const unfolded = String(rawHeaders || '').replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      const k = line.slice(0, colon).trim().toLowerCase();
      headers[k] = line.slice(colon + 1).trim();
    }
  }
  return headers;
}

function extractMimeBodies(contentType, transferEncoding, rawBody, fallbackCharset = 'utf-8', depth = 0) {
  const result = { textBody: '', htmlBody: '' };
  if (depth > 6 || !rawBody) return result;

  const charsetMatch = /charset="?([^";\s]+)"?/i.exec(contentType || '');
  const charset = charsetMatch ? charsetMatch[1] : fallbackCharset;
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');

  if (/multipart\//i.test(contentType || '') && boundaryMatch) {
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const parts = rawBody.split(`--${boundary}`);
    for (const part of parts.slice(1)) {
      const trimmedLead = part.replace(/^[ \t]*\r?\n/, '');
      if (part.startsWith('--') || trimmedLead.startsWith('--')) break;
      const pIdx = trimmedLead.search(/\r?\n\r?\n/);
      if (pIdx < 0) continue;
      const pHeaders = parseHeaderBlock(trimmedLead.slice(0, pIdx));
      const pContent = trimmedLead.slice(pIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      const pDisp = pHeaders['content-disposition'] || '';
      if (/^attachment\b/i.test(pDisp) && !/text\/(plain|html)/i.test(pHeaders['content-type'] || '')) continue;
      const nested = extractMimeBodies(
        pHeaders['content-type'] || 'text/plain',
        pHeaders['content-transfer-encoding'] || '',
        pContent,
        charset,
        depth + 1
      );
      if (nested.textBody && !result.textBody) result.textBody = nested.textBody;
      if (nested.htmlBody && !result.htmlBody) result.htmlBody = nested.htmlBody;
    }
    return result;
  }

  if (contentType && !/^text\/(plain|html)\b/i.test(String(contentType).trim())) {
    return result;
  }
  const decoded = decodeTransferBody(rawBody, transferEncoding, charset);
  if (/text\/html/i.test(contentType || '')) {
    result.htmlBody = decoded.trim();
  } else if (/text\/plain/i.test(contentType || '') || !contentType) {
    result.textBody = decoded.trim();
  }
  return result;
}

function parseRawEmail(rawText) {
  const splitIdx = rawText.search(/\r?\n\r?\n/);
  const rawHeaders = splitIdx >= 0 ? rawText.slice(0, splitIdx) : rawText;
  const rawBody = splitIdx >= 0 ? rawText.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';
  const headers = parseHeaderBlock(rawHeaders);

  const subject = decodeMimeWords(headers['subject'] || '(无主题)');
  const from = decodeMimeWords(headers['from'] || '');
  const contentType = headers['content-type'] || 'text/plain';
  const transferEncoding = headers['content-transfer-encoding'] || '';
  const { textBody, htmlBody } = extractMimeBodies(contentType, transferEncoding, rawBody, 'utf-8', 0);

  const looksLikeHtmlInText = !htmlBody && /<\s*(?:!doctype|html|body|table|div|p|a|span)\b/i.test(textBody);
  const finalHtml = (htmlBody || (looksLikeHtmlInText ? textBody : '')).trim();
  const cleanText = (looksLikeHtmlInText ? stripHtmlToText(textBody) : (textBody || stripHtmlToText(finalHtml))).trim();
  const verifyLinkSource = `${decodeHtmlEntities(finalHtml)}\n${textBody}`;
  const linkMatches = verifyLinkSource.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  const verifyUrl = linkMatches.find((u) => /(verify|confirm|activate|magic|token=|code=|auth|callback|login|reset)/i.test(u) && !/\.(png|jpg|jpeg|gif|svg|webp|css|js|ico|woff2?)(\?|$)/i.test(u)) || '';

  const codeContext = `${subject}\n${cleanText.slice(0, 3200)}`;
  let code = '';
  const contextualPatterns = [
    /(?:验证码|校验码|安全码|动态码|确认码|verification\s*code|security\s*code|passcode|one[-\s]?time\s*code|otp)[^0-9A-Za-z]{0,28}\b([0-9]{4,8}|[A-Z0-9]{6,8})\b/i,
    /\b([0-9]{4,8})\b[^0-9\n]{0,28}(?:是您的验证码|为您的验证码|is your (?:verification|security|login) code)/i
  ];
  for (const pattern of contextualPatterns) {
    const m = pattern.exec(codeContext);
    if (m && m[1] && !/^(19|20)\d{2}$/.test(m[1])) {
      code = m[1];
      break;
    }
  }
  if (!code) {
    const standalone = /\b(\d{6})\b/.exec(codeContext);
    if (standalone && !/^(19|20)\d{2}/.test(standalone[1])) {
      code = standalone[1];
    }
  }

  return {
    subject,
    from,
    text: cleanText.slice(0, 24000),
    html: finalHtml.slice(0, 160000),
    isHtml: Boolean(finalHtml),
    code,
    verifyUrl
  };
}

// ============================================================================
// [#6] Daily AI Digest & Random Walk Helper
// ============================================================================

function plainFromProperty(prop) {
  if (!prop) return '';
  if (prop.type === 'title') return (prop.title || []).map((x) => x.plain_text || '').join('');
  if (prop.type === 'rich_text') return (prop.rich_text || []).map((x) => x.plain_text || '').join('');
  if (prop.type === 'select') return prop.select?.name || '';
  if (prop.type === 'multi_select') return (prop.multi_select || []).map((x) => x.name).filter(Boolean).join(', ');
  if (prop.type === 'url') return prop.url || '';
  return '';
}

function summarizeNotionPage(page) {
  const props = page.properties || {};
  let title = '';
  let content = '';
  let tags = '';
  for (const [name, prop] of Object.entries(props)) {
    if (prop.type === 'title' && !title) title = plainFromProperty(prop);
    else if (prop.type === 'rich_text' && (/内容|content|note|body|正文/i.test(name) || !content)) content = plainFromProperty(prop);
    else if (prop.type === 'multi_select' && !tags) tags = plainFromProperty(prop);
  }
  return {
    id: page.id,
    title: title || '无标题速记',
    content: (content || '').slice(0, 360),
    tags,
    createdAt: page.created_time,
    url: page.url || ''
  };
}

function localDateTimeParts(timezone = 'Asia/Shanghai', dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    });
    const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
    const rawH = parts.hour === '24' ? '00' : String(parts.hour || '00').padStart(2, '0');
    const rawM = String(parts.minute || '00').padStart(2, '0');
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      hm: `${rawH}:${rawM}`
    };
  } catch (_) {
    const iso = new Date(d.getTime() + 8 * 3600 * 1000).toISOString();
    return { date: iso.slice(0, 10), hm: iso.slice(11, 16) };
  }
}

async function generateAndSendDigest(config, env, options = {}) {
  if (!config?.notionToken || !config?.databaseId) {
    throw new Error('日报配置缺少 Notion Token 或 Database ID，请在脚本设置中重新保存日报设置');
  }
  const headers = {
    Authorization: `Bearer ${config.notionToken}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json'
  };
  const sinceIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  const [recentResp, poolResp] = await Promise.all([
    fetch(`https://api.notion.com/v1/databases/${config.databaseId}/query`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        page_size: 30,
        filter: { timestamp: 'created_time', created_time: { on_or_after: sinceIso } },
        sorts: [{ timestamp: 'created_time', direction: 'descending' }]
      })
    }),
    fetch(`https://api.notion.com/v1/databases/${config.databaseId}/query`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        page_size: 100,
        sorts: [{ timestamp: 'created_time', direction: 'descending' }]
      })
    })
  ]);

  if (!poolResp.ok) {
    throw new Error(`查询 Notion 速记库失败 (HTTP ${poolResp.status})`);
  }
  const recentJson = recentResp.ok ? await recentResp.json() : { results: [] };
  const poolJson = await poolResp.json();
  const recentNotes = (recentJson.results || []).map(summarizeNotionPage);
  const recentIds = new Set(recentNotes.map((n) => n.id));
  const olderPool = (poolJson.results || []).map(summarizeNotionPage).filter((n) => !recentIds.has(n.id));

  // Shuffle olderPool to pick N random walk notes
  const randomCount = Math.min(Math.max(1, Number(config.randomCount) || 3), 6);
  for (let i = olderPool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [olderPool[i], olderPool[j]] = [olderPool[j], olderPool[i]];
  }
  const randomNotes = olderPool.slice(0, randomCount);

  if (!recentNotes.length && !randomNotes.length && !options.force) {
    return { skipped: true, reason: '速记库暂无内容' };
  }

  let aiSummary = '';
  const promptText = [
    `昨日/近24小时新增速记 (${recentNotes.length} 条):`,
    recentNotes.length
      ? recentNotes.map((n, idx) => `${idx + 1}. 【${n.title}】${n.tags ? ` (#${n.tags})` : ''}: ${n.content}`).join('\n')
      : '（近24小时暂无新增速记）',
    `\n历史速记随机漫步 (${randomNotes.length} 条):`,
    randomNotes.length
      ? randomNotes.map((n, idx) => `${idx + 1}. 【${n.title}】${n.tags ? ` (#${n.tags})` : ''}: ${n.content}`).join('\n')
      : '（暂无更多历史速记）'
  ].join('\n');

  const sysPrompt = '你是用户的个人知识管家。请基于以下「近期新增速记」和「历史随机漫步速记」，生成一份精炼、温暖、有洞察力的中文每日知识回顾（包含核心要点提炼与跨笔记启发，控制在 350 字以内）。';

  if (env.AI) {
    try {
      const model = config.aiModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
      const aiRes = await env.AI.run(model, {
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: promptText }
        ]
      });
      aiSummary = String(aiRes?.response || aiRes?.choices?.[0]?.message?.content || '').trim();
    } catch (_) {}
  } else if (config.customAiBaseUrl && config.customAiModel) {
    try {
      let endpoint = String(config.customAiBaseUrl).replace(/\/+$/, '');
      if (!/\/chat\/completions$/i.test(endpoint)) {
        if (!/\/v\d+$/i.test(endpoint)) endpoint += '/v1';
        endpoint += '/chat/completions';
      }
      const aiResp = await fetch(endpoint, {
        method: 'POST',
        headers: Object.assign(
          { 'Content-Type': 'application/json' },
          config.customAiKey ? { Authorization: `Bearer ${config.customAiKey}` } : {}
        ),
        body: JSON.stringify({
          model: config.customAiModel,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: promptText }
          ],
          max_tokens: 900
        })
      });
      const aiData = await aiResp.json().catch(() => ({}));
      aiSummary = String(aiData?.choices?.[0]?.message?.content || '').trim();
    } catch (_) {}
  }

  const lines = [];
  if (aiSummary) {
    lines.push(`✨ AI 今日洞察\n${aiSummary}\n`);
  }
  lines.push(`📥 近 24 小时新增（${recentNotes.length} 条）`);
  if (recentNotes.length) {
    for (const item of recentNotes.slice(0, 8)) {
      lines.push(`• ${item.title}${item.content && item.content !== item.title ? ` — ${item.content.slice(0, 90)}` : ''}`);
    }
  } else {
    lines.push('• 近 24 小时暂无新增速记');
  }
  if (randomNotes.length) {
    lines.push(`\n🎲 历史随机漫步（${randomNotes.length} 条）`);
    for (const item of randomNotes) {
      lines.push(`• ${item.title}${item.content && item.content !== item.title ? ` — ${item.content.slice(0, 100)}` : ''}`);
    }
  }

  const dispatchResult = await dispatchNotifications(config.channels || {}, {
    title: `📚 NCF 每日知识回顾 · ${localDateTimeParts(config.timezone || 'Asia/Shanghai').date}`,
    body: lines.join('\n'),
    url: config.databaseUrl || ''
  }, env);

  return Object.assign({ skipped: false, recentCount: recentNotes.length, randomCount: randomNotes.length }, dispatchResult);
}

// ============================================================================
// [#9] Share Page HTML Renderer
// ============================================================================

function renderSharePageHTML(share, options = {}) {
  const { needPassword, gateBurn, errorMsg, shareUrl } = options;
  const title = escapeHTML(share.title || '分享的速记');

  let mainCard = '';
  if (needPassword || gateBurn) {
    mainCard = `
      <form method="POST" action="${escapeHTML(shareUrl)}" class="gate-box">
        <div class="badge ${share.burnAfterRead ? 'warn' : ''}">${share.burnAfterRead ? '🔥 阅后即焚速记' : '🔒 受密码保护的速记'}</div>
        <h1>${title}</h1>
        <p class="gate-desc">${share.burnAfterRead ? '点击下方按钮展开正文。注意：展开阅读后该链接将立即从云端永久销毁。' : '请输入分享者设置的访问密码以查看内容。'}</p>
        ${needPassword ? `<input type="password" name="password" placeholder="输入访问密码…" required autofocus class="pwd-input" />` : ''}
        ${errorMsg ? `<div class="err">${escapeHTML(errorMsg)}</div>` : ''}
        <button type="submit" class="btn">${share.burnAfterRead ? '立即查看（阅后即焚）' : '解锁查看'}</button>
      </form>
    `;
  } else {
    const tagsHtml = Array.isArray(share.tags) && share.tags.length
      ? `<div class="tags">${share.tags.map((t) => `<span class="tag">#${escapeHTML(t)}</span>`).join('')}</div>`
      : '';
    const validImages = Array.isArray(share.images) ? share.images.map(safeHttpUrl).filter(Boolean) : [];
    const imagesHtml = validImages.length
      ? `<div class="gallery">${validImages.map((u) => `<a href="${escapeHTML(u)}" target="_blank" rel="noopener"><img src="${escapeHTML(u)}" alt="" /></a>`).join('')}</div>`
      : '';
    const contentHtml = share.typeId === 'code'
      ? `<pre class="code"><code>${escapeHTML(share.content || '')}</code></pre>`
      : `<div class="prose">${escapeHTML(share.content || '')}</div>`;
    const safeSourceUrl = safeHttpUrl(share.sourceUrl);

    mainCard = `
      <article class="note-card">
        ${share.burnedNow ? '<div class="badge warn">🔥 已触发阅后即焚 · 刷新页面后此链接将失效</div>' : ''}
        <h1>${title}</h1>
        <div class="meta">
          <span>${escapeHTML(share.typeLabel || '速记')}</span>
          ${share.createdAt ? `<span>· ${escapeHTML(new Date(share.createdAt).toLocaleString('zh-CN'))}</span>` : ''}
          ${safeSourceUrl ? `<span>· <a href="${escapeHTML(safeSourceUrl)}" target="_blank" rel="noopener">${escapeHTML(share.sourceTitle || '查看来源网页 ↗')}</a></span>` : ''}
        </div>
        ${tagsHtml}
        ${imagesHtml}
        ${contentHtml}
      </article>
    `;
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} · NCF 私密分享</title>
  <style>
    :root{color-scheme:light dark;--bg:#f6f3ee;--card:#fffdfa;--ink:#1f1d1a;--sub:#787166;--line:#e7e0d5;--accent:#dd6848}
    @media(prefers-color-scheme:dark){:root{--bg:#161513;--card:#201e1b;--ink:#f3efe8;--sub:#9c9488;--line:#332f2a}}
    *{box-sizing:border-box}body{margin:0;padding:40px 16px;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.7}
    .wrap{max-width:680px;margin:0 auto}
    .note-card,.gate-box{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px;box-shadow:0 18px 48px -20px rgba(0,0,0,.12)}
    h1{margin:0 0 10px;font-size:22px;line-height:1.35}
    .meta{font-size:12.5px;color:var(--sub);margin-bottom:16px;display:flex;flex-wrap:wrap;gap:6px}
    .meta a{color:var(--accent);text-decoration:none}
    .tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px}
    .tag{font-size:11.5px;padding:2px 8px;border-radius:99px;background:rgba(221,104,72,.12);color:var(--accent)}
    .prose{white-space:pre-wrap;word-break:break-word;font-size:15px}
    .code{padding:16px;border-radius:12px;background:#191816;color:#f5f2eb;overflow-x:auto;font-size:13px;line-height:1.6}
    .gallery{display:flex;flex-direction:column;gap:10px;margin-bottom:16px}
    .gallery img{max-width:100%;border-radius:12px;border:1px solid var(--line)}
    .badge{display:inline-block;font-size:11.5px;font-weight:600;padding:3px 10px;border-radius:99px;background:rgba(120,113,102,.14);margin-bottom:12px}
    .badge.warn{background:rgba(221,104,72,.15);color:var(--accent)}
    .gate-desc{font-size:13.5px;color:var(--sub);margin:0 0 16px}
    .pwd-input{width:100%;height:40px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font-size:14px;margin-bottom:12px}
    .btn{height:40px;padding:0 18px;border:0;border-radius:10px;background:var(--accent);color:#fff;font-weight:600;font-size:13.5px;cursor:pointer}
    .err{color:#cf4e40;font-size:12.5px;margin-bottom:10px}
    .foot{text-align:center;margin-top:18px;font-size:12px;color:var(--sub)}
  </style>
</head>
<body>
  <div class="wrap">
    ${mainCard}
    <div class="foot">NCF · Notion × Cloudflare 私密短链分享</div>
  </div>
</body>
</html>`;
}

// ============================================================================
// [#Version] Online Userscript Hosting & Browser Code Viewer Helpers
// ============================================================================

async function readReleaseMetaOnly(env) {
  if (env.KV) {
    try {
      const rawMeta = await env.KV.get('release:meta');
      if (rawMeta) {
        const meta = JSON.parse(rawMeta);
        if (meta && typeof meta === 'object' && meta.version) {
          return { meta, code: '' };
        }
      }
    } catch (_) {}
  }
  return readReleaseBundle(env);
}

async function readReleaseBundle(env) {
  let meta = null;
  let code = '';
  if (env.KV) {
    const [rawMeta, kvCode] = await Promise.all([
      env.KV.get('release:meta'),
      env.KV.get('release:code')
    ]);
    if (rawMeta) {
      try { meta = JSON.parse(rawMeta); } catch (_) {}
    }
    if (kvCode) code = kvCode;
  }
  if (!code && env.R2_BUCKET) {
    const obj = await env.R2_BUCKET.get('releases/notion-quick-capture.user.js');
    if (obj && typeof obj.text === 'function') code = await obj.text();
  }
  return { meta, code };
}

function renderCodeViewerPageHTML(meta, code, origin) {
  const version = meta?.version || '未发布';
  const updatedAtStr = meta?.updatedAt ? new Date(meta.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '';
  const sizeKb = code ? `${(new TextEncoder().encode(code).length / 1024).toFixed(1)} KB` : '0 KB';
  const lineCount = code ? code.split('\n').length : 0;
  const changelog = String(meta?.changelog || '').trim();
  const installUrl = `${origin}/notion-quick-capture.user.js`;
  const rawUrl = `${origin}/script/raw.txt`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>NCF v${escapeHTML(version)} · 在线源码与一键更新</title>
  <style>
    :root{color-scheme:light dark;--bg:#f6f3ee;--card:#fffdfa;--ink:#1f1d1a;--sub:#787166;--line:#e7e0d5;--accent:#dd6848;--code-bg:#191816;--code-ink:#f3efe8}
    @media(prefers-color-scheme:dark){:root{--bg:#141311;--card:#1e1c19;--ink:#f3efe8;--sub:#9c9488;--line:#312d28;--code-bg:#11100e}}
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.6}
    .topbar{position:sticky;top:0;z-index:20;background:var(--card);border-bottom:1px solid var(--line);padding:14px 20px;box-shadow:0 8px 28px -18px rgba(0,0,0,.18)}
    .topbar-inner{max-width:1180px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
    .brand{display:flex;align-items:center;gap:10px}
    .logo{width:34px;height:34px;border-radius:10px;background:#1f1d1a;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:17px}
    .title{font-weight:700;font-size:16px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .v-badge{font-size:11.5px;font-weight:700;padding:2px 8px;border-radius:6px;border:1px solid rgba(221,104,72,.42);background:rgba(221,104,72,.12);color:var(--accent)}
    .meta{font-size:12px;color:var(--sub)}
    .actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .btn{display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:9px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:13px;font-weight:600;text-decoration:none;cursor:pointer;transition:transform .12s ease,opacity .12s ease}
    .btn:hover{opacity:.92}
    .btn:active{transform:scale(.98)}
    .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
    .wrap{max-width:1180px;margin:18px auto 44px;padding:0 20px;display:flex;flex-direction:column;gap:14px}
    .changelog{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 18px}
    .changelog h2{margin:0 0 6px;font-size:13.5px;color:var(--ink)}
    .changelog div{white-space:pre-wrap;font-size:13px;color:var(--sub)}
    .code-card{background:var(--code-bg);border:1px solid var(--line);border-radius:16px;overflow:hidden}
    .code-head{padding:10px 16px;border-bottom:1px solid rgba(255,255,255,.09);color:#b7b0a4;font-size:12px;display:flex;justify-content:space-between;align-items:center}
    pre{margin:0;padding:18px;overflow-x:auto;color:var(--code-ink);font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;line-height:1.58;tab-size:2}
    .empty{padding:40px 20px;text-align:center;color:var(--sub)}
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="logo" style="width:auto;padding:0 9px;font-size:13px;letter-spacing:.04em">NCF</span>
        <div>
          <div class="title">
            <span>NCF · 在线代码与版本管理</span>
            <span class="v-badge">v${escapeHTML(version)}</span>
          </div>
          <div class="meta">${updatedAtStr ? `更新时间：${escapeHTML(updatedAtStr)} · ` : ''}${lineCount} 行 · ${sizeKb}</div>
        </div>
      </div>
      <div class="actions">
        ${code ? `
          <a class="btn primary" href="${escapeHTML(installUrl)}">⚡ 一键安装 / 更新到 Tampermonkey</a>
          <button class="btn" id="copy-btn" type="button">📋 一键复制全部源码</button>
          <a class="btn" href="${escapeHTML(rawUrl)}" target="_blank" rel="noopener">📄 纯文本 Raw</a>
        ` : ''}
      </div>
    </div>
  </header>
  <main class="wrap">
    ${changelog ? `
      <section class="changelog">
        <h2>本次更新说明 (v${escapeHTML(version)})</h2>
        <div>${escapeHTML(changelog)}</div>
      </section>
    ` : ''}
    <section class="code-card">
      <div class="code-head">
        <span>notion-quick-capture.user.js</span>
        <span>可直接浏览审查或点击右上角一键更新</span>
      </div>
      ${code ? `<pre id="nqc-source"><code>${escapeHTML(code)}</code></pre>` : '<div class="empty">云端暂未上传脚本源码，请通过发布接口上传最新版本。</div>'}
    </section>
  </main>
  <script>
    (function(){
      var btn = document.getElementById('copy-btn');
      var pre = document.getElementById('nqc-source');
      if (!btn || !pre) return;
      btn.addEventListener('click', function(){
        var text = pre.textContent || '';
        navigator.clipboard.writeText(text).then(function(){
          var old = btn.textContent;
          btn.textContent = '✓ 已复制全部源码！';
          setTimeout(function(){ btn.textContent = old; }, 2200);
        });
      });
    })();
  </script>
</body>
</html>`;
}

// ============================================================================
// [#Onboarding] Beginner 2-Step Visual Setup & 1-Click Auto-Connect (`/setup`)
// ============================================================================

function renderSetupOnboardingHTML(origin, env) {
  const base = escapeHTML(origin);
  const kvOk = Boolean(env.KV);
  const aiOk = Boolean(env.AI);
  const r2Ok = Boolean(env.R2_BUCKET);
  const mailDom = escapeHTML(env.MAIL_DOMAIN || '');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>NCF · 新手一键安装与自动连接向导</title>
  <style>
    :root{color-scheme:light dark;--bg:#f6f3ee;--card:#fffdfa;--ink:#1f1d1a;--sub:#787166;--line:#e7e0d5;--accent:#dd6848;--green:#1f9d63;--code-bg:#191816;--code-ink:#f3efe8}
    @media(prefers-color-scheme:dark){:root{--bg:#141311;--card:#1e1c19;--ink:#f3efe8;--sub:#9c9488;--line:#312d28;--code-bg:#11100e}}
    *{box-sizing:border-box}
    body{margin:0;padding:34px 18px 60px;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.62}
    .wrap{max-width:740px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
    .hero,.step-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:22px 24px;box-shadow:0 12px 34px -22px rgba(0,0,0,.14)}
    .brand{display:flex;align-items:center;gap:11px;margin-bottom:10px}
    .logo{padding:5px 10px;border-radius:10px;background:#1f1d1a;color:#fff;font-weight:900;font-size:14px;letter-spacing:.04em}
    h1{margin:0;font-size:20px}
    .sub{font-size:13.5px;color:var(--sub);margin:4px 0 0}
    .caps{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
    .cap{font-size:12px;font-weight:600;padding:4px 10px;border-radius:99px;border:1px solid var(--line);background:var(--bg)}
    .cap.ok{border-color:rgba(31,157,99,.35);background:rgba(31,157,99,.1);color:var(--green)}
    .step-num{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--accent);color:#fff;font-size:12.5px;font-weight:800;margin-right:8px}
    h2{margin:0 0 8px;font-size:16px;display:flex;align-items:center}
    .desc{font-size:13px;color:var(--sub);margin-bottom:14px}
    .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .inp{flex:1;min-width:210px;height:40px;padding:0 13px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font-size:13.5px}
    .btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:40px;padding:0 18px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:13.5px;font-weight:650;text-decoration:none;cursor:pointer}
    .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
    .btn:hover{opacity:.92}
    .detect{font-size:12.5px;padding:8px 12px;border-radius:10px;background:var(--bg);border:1px solid var(--line);margin-top:12px}
    .detect.ready{border-color:rgba(31,157,99,.38);background:rgba(31,157,99,.09);color:var(--green);font-weight:600}
    .code-box{margin-top:12px;padding:12px 14px;border-radius:11px;background:var(--code-bg);color:var(--code-ink);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;word-break:break-all;display:none}
    .status-msg{font-size:13px;margin-top:10px;font-weight:600}
    .links{display:flex;gap:14px;flex-wrap:wrap;justify-content:center;font-size:12.5px;color:var(--sub);margin-top:6px}
    .links a{color:var(--accent);text-decoration:none;font-weight:600}
  </style>
</head>
<body>
  <div class="wrap">
    <section class="hero">
      <div class="brand">
        <span class="logo">NCF</span>
        <div>
          <h1>恭喜！你的 NCF 云端服务已就绪</h1>
          <div class="sub">服务端地址：<b>${base}</b></div>
        </div>
      </div>
      <div class="caps">
        <span class="cap ${kvOk ? 'ok' : ''}">${kvOk ? '✅ KV 云端同步与邮箱存储已绑定' : '⚠️ KV 未绑定'}</span>
        <span class="cap ${aiOk ? 'ok' : ''}">${aiOk ? '✅ Workers AI 免费大模型已绑定' : '⚪ Workers AI 未绑定'}</span>
        <span class="cap ${r2Ok ? 'ok' : ''}">${r2Ok ? '✅ R2 永久图床已绑定' : '⚪ R2 图床未开启（可选）'}</span>
        ${mailDom ? `<span class="cap ok">✅ 临时邮箱域名 @${mailDom}</span>` : ''}
      </div>
    </section>

    <section class="step-card">
      <h2><span class="step-num">1</span>安装 Tampermonkey 与 NCF 脚本</h2>
      <div class="desc">先确保浏览器已装好 <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener" style="color:var(--accent)">Tampermonkey 篡改猴扩展</a>，然后点击下方按钮一键安装你专属托管的 NCF 脚本（安装完成后刷新一下本页面）：</div>
      <div class="row">
        <a class="btn primary" href="/ncf.user.js">⚡ 一键安装 NCF 油猴脚本</a>
        <button class="btn" type="button" onclick="location.reload()">🔄 我已安装，刷新检测</button>
      </div>
      <div id="nqc-detect" class="detect">⏳ 正在检测当前页面是否已运行 NCF 油猴脚本…</div>
    </section>

    <section class="step-card">
      <h2><span class="step-num">2</span>输入你设置的密码，一键自动连接</h2>
      <div class="desc">输入你在部署时设置的 <code>AUTH_TOKEN</code> 密码，点击按钮即可<strong>自动将当前浏览器的 NCF 插件连接至本云端</strong>（免去手动去设置里复制粘贴地址与密钥），同时生成跨设备「一键连接口令」：</div>
      <div class="row">
        <input id="auth-inp" class="inp" type="password" placeholder="输入你设置的 AUTH_TOKEN 连接密码…" autocomplete="off" />
        <button id="auto-btn" class="btn primary" type="button">🚀 验证并一键自动连接 NCF</button>
      </div>
      <div id="status-msg" class="status-msg"></div>
      <div id="conn-code-wrap" class="code-box">
        <div style="color:#b7b0a4;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">
          <span>📋 跨浏览器「一键连接口令」（换电脑时直接粘贴进 NCF 地址栏即可自动填好地址+密码）：</span>
          <button id="copy-conn-btn" type="button" style="padding:3px 9px;border-radius:6px;border:1px solid rgba(255,255,255,.22);background:transparent;color:#fff;cursor:pointer;font-size:11.5px">复制口令</button>
        </div>
        <div id="conn-code-text"></div>
      </div>
    </section>

    <div class="links">
      <a href="/code">📄 在线查看脚本源码 (/code)</a>
      <span>·</span>
      <a href="/docs">📬 临时邮箱开放 API 文档 (/docs)</a>
      <span>·</span>
      <a href="https://github.com/xliking/Notion_Quick_Capture" target="_blank" rel="noopener">⭐ GitHub 仓库与文档</a>
    </div>
  </div>

  <script>
    (function(){
      var detectEl = document.getElementById('nqc-detect');
      function checkInstalled(){
        var docEl = document.documentElement;
        var hasHost = Boolean(document.getElementById('nqc-host'));
        var isReady = hasHost || docEl.getAttribute('data-nqc-ready') === '1' || Boolean(window.__NQC_READY__);
        if (isReady) {
          var ver = docEl.getAttribute('data-nqc-version') || '';
          var verTag = ver ? (' v' + ver) : '';
          var cfConnected = docEl.getAttribute('data-nqc-cf-connected') === '1';
          detectEl.className = 'detect ready';
          detectEl.textContent = cfConnected
            ? ('✅ 已检测到当前浏览器正在运行 NCF' + verTag + '，且已成功连接至本云端服务！')
            : ('✅ 已检测到当前浏览器正在运行 NCF' + verTag + '！现在直接在下方第 2 步输入密码点一键连接即可。');
          return true;
        }
        return false;
      }

      if (!checkInstalled()) {
        // Continuously watch DOM mutations (#nqc-host mount or data-nqc-ready attribute) so late document-idle or hot-swapped scripts update immediately!
        if (typeof MutationObserver === 'function') {
          var obs = new MutationObserver(function(){
            checkInstalled();
          });
          obs.observe(document.documentElement, { attributes: true, childList: true });
        }
        var tries = 0;
        var pollTimer = setInterval(function(){
          tries += 1;
          if (checkInstalled() || tries >= 40) {
            clearInterval(pollTimer);
          }
        }, 350);
        setTimeout(function(){
          if (!checkInstalled()) {
            detectEl.textContent = '💡 暂未检测到 NCF 脚本运行。请先点击上方按钮安装脚本，安装后本页会自动识别（或点「我已安装，刷新检测」）。';
          }
        }, 2600);
      }
      window.addEventListener('focus', checkInstalled);
      document.addEventListener('visibilitychange', checkInstalled);

      var inp = document.getElementById('auth-inp');
      var btn = document.getElementById('auto-btn');
      var msg = document.getElementById('status-msg');
      var codeWrap = document.getElementById('conn-code-wrap');
      var codeText = document.getElementById('conn-code-text');
      var copyBtn = document.getElementById('copy-conn-btn');

      btn.addEventListener('click', function(){
        var token = (inp.value || '').trim();
        if (!token) {
          msg.style.color = '#cf4e40';
          msg.textContent = '请先输入你设置的 AUTH_TOKEN 密码';
          return;
        }
        btn.disabled = true;
        msg.style.color = 'inherit';
        msg.textContent = '正在验证云端密钥…';
        fetch('/api/ping', { headers: { Authorization: 'Bearer ' + token } })
          .then(function(r){ return r.json().then(function(j){ return { ok: r.ok && j.ok, j: j }; }); })
          .then(function(res){
            btn.disabled = false;
            if (!res.ok) {
              msg.style.color = '#cf4e40';
              msg.textContent = '❌ 密码验证未通过：' + ((res.j && res.j.error) || '请确认输入的 AUTH_TOKEN 与部署时设置的一致');
              return;
            }
            var connCode = 'ncf://connect?url=' + encodeURIComponent(location.origin) + '&token=' + encodeURIComponent(token);
            codeText.textContent = connCode;
            codeWrap.style.display = 'block';

            if (checkInstalled()) {
              // Bridge across Chrome Isolated World via window.postMessage + same-world CustomEvent fallback
              window.postMessage({
                source: 'ncf-setup-page',
                type: 'ncf:auto-connect',
                workerUrl: location.origin,
                workerToken: token
              }, location.origin);
              try {
                window.dispatchEvent(new CustomEvent('ncf:auto-connect', {
                  detail: { workerUrl: location.origin, workerToken: token }
                }));
              } catch (_) {}
              setTimeout(checkInstalled, 400);
              msg.style.color = '#1f9d63';
              msg.textContent = '🎉 验证通过！已自动唤醒并连接当前浏览器的 NCF 插件（免费 AI 与云端设置保存已全部开启）！';
            } else {
              navigator.clipboard.writeText(connCode).catch(function(){});
              msg.style.color = '#1f9d63';
              msg.textContent = '✅ 密码验证通过！已生成并复制下方「一键连接口令」，安装完脚本后粘贴进 NCF 地址栏即可一键连接！';
            }
          })
          .catch(function(e){
            btn.disabled = false;
            msg.style.color = '#cf4e40';
            msg.textContent = '请求失败：' + e.message;
          });
      });

      copyBtn.addEventListener('click', function(){
        navigator.clipboard.writeText(codeText.textContent || '').then(function(){
          copyBtn.textContent = '✓ 已复制！';
          setTimeout(function(){ copyBtn.textContent = '复制口令'; }, 2000);
        });
      });
    })();
  </script>
</body>
</html>`;
}

// ============================================================================
// [#4 Docs] Temp Mail REST API OpenAPI 3.0 Spec & Interactive Docs Page
// ============================================================================

function buildTempMailOpenApiSpec(origin, defaultDomain = 'example.com') {
  return {
    openapi: '3.0.3',
    info: {
      title: 'NCF · 临时邮箱接码开放 API 接口文档',
      version: '1.2.1',
      description: '提供生成临时邮箱、获取最新一封邮件（自动提取验证码与验证链接）、分页获取邮件列表、删除邮件、删除邮箱等完整 REST API。支持 Authorization: Bearer <TOKEN>、X-API-Key: <TOKEN> 或 URL 参数 ?token=<TOKEN> 鉴权。'
    },
    servers: [{ url: origin, description: 'Cloudflare Worker 线上地址' }],
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer' },
        apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        apiKeyQuery: { type: 'apiKey', in: 'query', name: 'token' }
      }
    },
    paths: {
      '/api/mail/address': {
        post: {
          summary: '1. 生成临时邮箱',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    prefix: { type: 'string', description: '自定义邮箱前缀（留空则自动随机生成，如 nqc-8x2k9p）' },
                    domain: { type: 'string', description: `邮箱域名（留空默认使用 ${defaultDomain}）` }
                  }
                }
              }
            }
          },
          responses: { '200': { description: '返回新生成的邮箱地址' } }
        },
        delete: {
          summary: '5. 删除邮箱（同时清空该邮箱下全部邮件）',
          parameters: [
            { name: 'address', in: 'query', required: true, schema: { type: 'string' }, description: `要删除的完整邮箱地址，如 test@${defaultDomain}` }
          ],
          responses: { '200': { description: '邮箱及收件箱已删除' } }
        }
      },
      '/api/mail/latest': {
        get: {
          summary: '2. 获取最新一封邮件（自动提取验证码与激活链接）',
          parameters: [
            { name: 'address', in: 'query', required: true, schema: { type: 'string' }, description: '目标邮箱地址' },
            { name: 'since', in: 'query', required: false, schema: { type: 'integer' }, description: '可选毫秒时间戳，仅返回 receivedAt > since 的新邮件' }
          ],
          responses: { '200': { description: '返回最新一封邮件详情及顶层 code / verifyUrl 字段' } }
        }
      },
      '/api/mail/messages': {
        get: {
          summary: '3. 分页获取邮件列表',
          parameters: [
            { name: 'address', in: 'query', required: true, schema: { type: 'string' }, description: '目标邮箱地址' },
            { name: 'page', in: 'query', required: false, schema: { type: 'integer', default: 1 }, description: '页码（从 1 开始）' },
            { name: 'pageSize', in: 'query', required: false, schema: { type: 'integer', default: 10 }, description: '每页数量（1 ~ 50，默认 10）' }
          ],
          responses: { '200': { description: '返回分页元数据（page, pageSize, total, totalPages, hasMore）与 messages 数组' } }
        },
        delete: {
          summary: '4. 删除单封邮件 / 清空邮箱收件箱',
          parameters: [
            { name: 'address', in: 'query', required: true, schema: { type: 'string' }, description: '目标邮箱地址' },
            { name: 'id', in: 'query', required: false, schema: { type: 'string' }, description: '邮件 ID（传入则仅删除该封邮件；不传则清空该邮箱所有邮件）' }
          ],
          responses: { '200': { description: '删除成功并返回剩余邮件列表' } }
        }
      }
    }
  };
}

function renderTempMailApiDocsHTML(origin, defaultDomain = 'example.com') {
  const dom = escapeHTML(defaultDomain || 'example.com');
  const base = escapeHTML(origin);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>NCF · 临时邮箱接码 API 接口文档 · ${base}</title>
  <style>
    :root{color-scheme:light dark;--bg:#f6f3ee;--card:#fffdfa;--ink:#1f1d1a;--sub:#746d62;--line:#e6dfd4;--accent:#dd6848;--green:#2f855a;--blue:#2b6cb0;--red:#c53030;--code-bg:#191816;--code-ink:#f4f0e8}
    @media(prefers-color-scheme:dark){:root{--bg:#141311;--card:#1e1c19;--ink:#f4f0e8;--sub:#9c9488;--line:#312d28;--code-bg:#100f0d}}
    *{box-sizing:border-box}
    body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.62}
    .topbar{position:sticky;top:0;z-index:30;background:var(--card);border-bottom:1px solid var(--line);padding:14px 20px;box-shadow:0 10px 28px -20px rgba(0,0,0,.22)}
    .topbar-inner{max-width:1120px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
    .brand{display:flex;align-items:center;gap:10px}
    .logo{width:34px;height:34px;border-radius:10px;background:#1f1d1a;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:16px}
    .title{font-size:16px;font-weight:750}
    .sub{font-size:12px;color:var(--sub)}
    .auth-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .inp{height:35px;padding:0 11px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font-size:12.5px;min-width:230px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .btn{height:35px;padding:0 13px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:12.5px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:5px}
    .btn:hover{border-color:var(--accent)}
    .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
    .wrap{max-width:1120px;margin:22px auto 60px;padding:0 20px;display:flex;flex-direction:column;gap:18px}
    .intro{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px}
    .intro h2{margin:0 0 8px;font-size:15px}
    .auth-ways{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px;margin-top:10px}
    .auth-chip{padding:9px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .nav-pills{display:flex;gap:8px;flex-wrap:wrap}
    .nav-pill{padding:6px 12px;border-radius:99px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:12.5px;font-weight:600;text-decoration:none}
    .nav-pill:hover{border-color:var(--accent);color:var(--accent)}
    .ep-card{background:var(--card);border:1px solid var(--line);border-radius:16px;overflow:hidden}
    .ep-head{padding:15px 20px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .method{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:800;padding:3px 9px;border-radius:6px;color:#fff}
    .method.POST{background:var(--green)}
    .method.GET{background:var(--blue)}
    .method.DELETE{background:var(--red)}
    .ep-path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;font-weight:700;color:var(--ink)}
    .ep-title{font-size:14px;font-weight:650;color:var(--sub);margin-left:auto}
    .ep-body{padding:18px 20px;display:grid;grid-template-columns:1.08fr .92fr;gap:18px}
    @media(max-width:860px){.ep-body{grid-template-columns:1fr}.ep-title{margin-left:0;width:100%}}
    table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px}
    th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}
    th{color:var(--sub);font-weight:600;font-size:11.5px}
    code.k{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;padding:1px 5px;border-radius:4px;background:rgba(221,104,72,.12);color:var(--accent)}
    .req-tag{color:var(--red);font-weight:700;font-size:11px}
    .opt-tag{color:var(--sub);font-size:11px}
    .sec-label{font-size:12px;font-weight:700;color:var(--sub);margin:12px 0 6px;display:flex;align-items:center;justify-content:space-between}
    .sec-label:first-child{margin-top:0}
    pre{margin:0;padding:13px 14px;border-radius:11px;background:var(--code-bg);color:var(--code-ink);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.55;overflow-x:auto}
    .try-box{margin-top:12px;padding:12px;border-radius:11px;border:1px dashed var(--line);background:var(--bg);display:flex;flex-direction:column;gap:8px}
    .try-row{display:flex;gap:8px;flex-wrap:wrap}
    .try-row input{flex:1;min-width:140px;height:32px;padding:0 9px;border-radius:7px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
    .copy-mini{padding:2px 8px;border-radius:5px;border:1px solid var(--line);background:var(--card);color:var(--ink);font-size:11px;cursor:pointer}
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="logo" style="width:auto;padding:0 9px;font-size:13px;letter-spacing:.04em">NCF</span>
        <div>
          <div class="title">NCF · 临时邮箱接码开放 API 接口文档</div>
          <div class="sub">Base URL: <b>${base}</b> · 默认邮箱域名: <b>@${dom}</b></div>
        </div>
      </div>
      <div class="auth-bar">
        <input id="global-token" class="inp" type="password" placeholder="填入 AUTH_TOKEN 以实时生成示例与在线调试" autocomplete="off" />
        <button class="btn" id="toggle-token" type="button">显示</button>
        <a class="btn" href="/api/openapi.json" target="_blank" rel="noopener">📦 OpenAPI JSON</a>
      </div>
    </div>
  </header>

  <main class="wrap">
    <section class="intro">
      <h2>🔐 接口鉴权说明（支持以下任意一种方式传递 AUTH_TOKEN）</h2>
      <div style="font-size:13px;color:var(--sub)">所有 <code class="k">/api/mail/*</code> 接口均返回 UTF-8 JSON，支持跨域 CORS，脚本或服务端调用时任选一种方式传入密钥即可：</div>
      <div class="auth-ways">
        <div class="auth-chip">1. Header: Authorization: Bearer &lt;AUTH_TOKEN&gt;</div>
        <div class="auth-chip">2. Header: X-API-Key: &lt;AUTH_TOKEN&gt;</div>
        <div class="auth-chip">3. Query: ?token=&lt;AUTH_TOKEN&gt;</div>
      </div>
    </section>

    <nav class="nav-pills">
      <a class="nav-pill" href="#ep-create">1. 生成邮箱</a>
      <a class="nav-pill" href="#ep-latest">2. 获取最新一封邮件</a>
      <a class="nav-pill" href="#ep-list">3. 分页获取邮件</a>
      <a class="nav-pill" href="#ep-del-msg">4. 删除邮件</a>
      <a class="nav-pill" href="#ep-del-addr">5. 删除邮箱</a>
    </nav>

    <!-- 1. 生成邮箱 -->
    <section class="ep-card" id="ep-create">
      <div class="ep-head">
        <span class="method POST">POST</span>
        <span class="ep-path">/api/mail/address</span>
        <span class="ep-title">1. 生成临时邮箱（随机或指定前缀）</span>
      </div>
      <div class="ep-body">
        <div>
          <div class="sec-label"><span>请求 JSON Body 参数（均可省略，传 <code>{}</code> 即自动生成）</span></div>
          <table>
            <thead><tr><th>字段名</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              <tr><td><code class="k">prefix</code></td><td>string</td><td><span class="opt-tag">可选</span></td><td>自定义邮箱前缀（留空自动生成随机前缀，如 <code>nqc-a8f3k2</code>）</td></tr>
              <tr><td><code class="k">domain</code></td><td>string</td><td><span class="opt-tag">可选</span></td><td>邮箱域名（留空默认使用 Worker 配置的 <code>${dom}</code>）</td></tr>
            </tbody>
          </table>
          <div class="try-box">
            <div style="font-size:12px;font-weight:700">⚡ 在线调试：生成邮箱</div>
            <div class="try-row">
              <input id="try-create-prefix" type="text" placeholder="prefix（留空随机）" />
              <input id="try-create-domain" type="text" value="${dom}" placeholder="domain" />
              <button class="btn primary" type="button" data-run="create">发送请求</button>
            </div>
            <pre id="out-create" hidden></pre>
          </div>
        </div>
        <div>
          <div class="sec-label"><span>cURL 调用示例</span><button class="copy-mini" data-copy-target="curl-create">复制</button></div>
          <pre id="curl-create" data-tpl='curl -X POST "${base}/api/mail/address" \\
  -H "Authorization: Bearer __TOKEN__" \\
  -H "Content-Type: application/json" \\
  -d &apos;{"prefix":"","domain":"${dom}"}&apos;'></pre>
          <div class="sec-label"><span>成功响应示例 (200 OK)</span></div>
          <pre>{
  "ok": true,
  "address": "nqc-8x2k9p@${dom}",
  "domain": "${dom}",
  "createdAt": 1763370000000
}</pre>
        </div>
      </div>
    </section>

    <!-- 2. 获取最新一封邮件 -->
    <section class="ep-card" id="ep-latest">
      <div class="ep-head">
        <span class="method GET">GET</span>
        <span class="ep-path">/api/mail/latest</span>
        <span class="ep-title">2. 获取最新一封邮件（自动提取验证码与链接）</span>
      </div>
      <div class="ep-body">
        <div>
          <div class="sec-label"><span>URL Query 参数</span></div>
          <table>
            <thead><tr><th>参数名</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              <tr><td><code class="k">address</code></td><td>string</td><td><span class="req-tag">必填</span></td><td>要查询的完整邮箱地址，如 <code>nqc-8x2k9p@${dom}</code></td></tr>
              <tr><td><code class="k">since</code></td><td>number</td><td><span class="opt-tag">可选</span></td><td>毫秒级时间戳；仅返回 <code>receivedAt &gt; since</code> 的新邮件（防止自动化脚本读到旧验证码）</td></tr>
            </tbody>
          </table>
          <div class="try-box">
            <div style="font-size:12px;font-weight:700">⚡ 在线调试：获取最新一封邮件</div>
            <div class="try-row">
              <input id="try-latest-addr" type="text" placeholder="输入邮箱地址，如 nqc-xxx@${dom}" />
              <button class="btn primary" type="button" data-run="latest">查询最新邮件</button>
            </div>
            <pre id="out-latest" hidden></pre>
          </div>
        </div>
        <div>
          <div class="sec-label"><span>cURL 调用示例</span><button class="copy-mini" data-copy-target="curl-latest">复制</button></div>
          <pre id="curl-latest" data-tpl='curl -G "${base}/api/mail/latest" \\
  -H "Authorization: Bearer __TOKEN__" \\
  --data-urlencode "address=nqc-8x2k9p@${dom}"'></pre>
          <div class="sec-label"><span>成功响应示例 (200 OK)</span></div>
          <pre>{
  "ok": true,
  "address": "nqc-8x2k9p@${dom}",
  "hasMail": true,
  "code": "684920",
  "verifyUrl": "https://example.com/verify?token=abc",
  "message": {
    "id": "msg-1763370015200-k9x1a",
    "to": "nqc-8x2k9p@${dom}",
    "from": "Service <noreply@example.com>",
    "subject": "您的登录验证码是 684920",
    "code": "684920",
    "verifyUrl": "https://example.com/verify?token=abc",
    "text": "您好，您的安全验证码为 684920...",
    "html": "<div>您好，您的安全验证码为 <b>684920</b>...</div>",
    "isHtml": true,
    "receivedAt": 1763370015200
  }
}</pre>
        </div>
      </div>
    </section>

    <!-- 3. 分页获取邮件 -->
    <section class="ep-card" id="ep-list">
      <div class="ep-head">
        <span class="method GET">GET</span>
        <span class="ep-path">/api/mail/messages</span>
        <span class="ep-title">3. 分页获取邮件列表</span>
      </div>
      <div class="ep-body">
        <div>
          <div class="sec-label"><span>URL Query 参数</span></div>
          <table>
            <thead><tr><th>参数名</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              <tr><td><code class="k">address</code></td><td>string</td><td><span class="req-tag">必填</span></td><td>目标邮箱地址（按收件时间倒序排列，最新在前）</td></tr>
              <tr><td><code class="k">page</code></td><td>integer</td><td><span class="opt-tag">可选</span></td><td>页码，从 <code>1</code> 开始，默认 <code>1</code></td></tr>
              <tr><td><code class="k">pageSize</code></td><td>integer</td><td><span class="opt-tag">可选</span></td><td>每页返回条数（范围 <code>1 ~ 50</code>，传参分页时常用 <code>10</code>）</td></tr>
            </tbody>
          </table>
          <div class="try-box">
            <div style="font-size:12px;font-weight:700">⚡ 在线调试：分页拉取邮件</div>
            <div class="try-row">
              <input id="try-list-addr" type="text" placeholder="邮箱地址" />
              <input id="try-list-page" type="number" value="1" min="1" style="max-width:78px" placeholder="page" />
              <input id="try-list-size" type="number" value="10" min="1" max="50" style="max-width:90px" placeholder="pageSize" />
              <button class="btn primary" type="button" data-run="list">查询列表</button>
            </div>
            <pre id="out-list" hidden></pre>
          </div>
        </div>
        <div>
          <div class="sec-label"><span>cURL 调用示例</span><button class="copy-mini" data-copy-target="curl-list">复制</button></div>
          <pre id="curl-list" data-tpl='curl -G "${base}/api/mail/messages" \\
  -H "Authorization: Bearer __TOKEN__" \\
  --data-urlencode "address=nqc-8x2k9p@${dom}" \\
  -d "page=1&pageSize=10"'></pre>
          <div class="sec-label"><span>成功响应示例 (200 OK)</span></div>
          <pre>{
  "ok": true,
  "address": "nqc-8x2k9p@${dom}",
  "page": 1,
  "pageSize": 10,
  "total": 23,
  "totalPages": 3,
  "hasMore": true,
  "messages": [
    {
      "id": "msg-1763370015200-k9x1a",
      "from": "Service <noreply@example.com>",
      "subject": "您的登录验证码是 684920",
      "code": "684920",
      "verifyUrl": "",
      "text": "...",
      "html": "...",
      "isHtml": true,
      "receivedAt": 1763370015200
    }
  ]
}</pre>
        </div>
      </div>
    </section>

    <!-- 4. 删除邮件 -->
    <section class="ep-card" id="ep-del-msg">
      <div class="ep-head">
        <span class="method DELETE">DELETE</span>
        <span class="ep-path">/api/mail/messages</span>
        <span class="ep-title">4. 删除单封邮件 / 清空该邮箱全部邮件</span>
      </div>
      <div class="ep-body">
        <div>
          <div class="sec-label"><span>Query 参数（或传同名 JSON Body 均可）</span></div>
          <table>
            <thead><tr><th>参数名</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              <tr><td><code class="k">address</code></td><td>string</td><td><span class="req-tag">必填</span></td><td>目标邮箱地址</td></tr>
              <tr><td><code class="k">id</code></td><td>string</td><td><span class="opt-tag">可选</span></td><td>要删除的单封邮件 ID（如 <code>msg-...</code>）；<b>不传 id 时将清空该邮箱内全部邮件</b></td></tr>
            </tbody>
          </table>
          <div class="try-box">
            <div style="font-size:12px;font-weight:700">⚡ 在线调试：删除邮件</div>
            <div class="try-row">
              <input id="try-delmsg-addr" type="text" placeholder="邮箱地址" />
              <input id="try-delmsg-id" type="text" placeholder="邮件 id（留空则清空该收件箱）" />
              <button class="btn primary" type="button" data-run="del-msg">执行删除</button>
            </div>
            <pre id="out-del-msg" hidden></pre>
          </div>
        </div>
        <div>
          <div class="sec-label"><span>cURL 调用示例</span><button class="copy-mini" data-copy-target="curl-del-msg">复制</button></div>
          <pre id="curl-del-msg" data-tpl='# 删除指定单封邮件（去掉 &id=... 即清空收件箱）
curl -X DELETE "${base}/api/mail/messages?address=nqc-8x2k9p@${dom}&id=msg-1763370015200-k9x1a" \\
  -H "Authorization: Bearer __TOKEN__"'></pre>
          <div class="sec-label"><span>成功响应示例 (200 OK)</span></div>
          <pre>{
  "ok": true,
  "address": "nqc-8x2k9p@${dom}",
  "deletedId": "msg-1763370015200-k9x1a",
  "remaining": 2,
  "messages": [ ... ]
}</pre>
        </div>
      </div>
    </section>

    <!-- 5. 删除邮箱 -->
    <section class="ep-card" id="ep-del-addr">
      <div class="ep-head">
        <span class="method DELETE">DELETE</span>
        <span class="ep-path">/api/mail/address</span>
        <span class="ep-title">5. 删除邮箱（销毁邮箱地址及其收件箱）</span>
      </div>
      <div class="ep-body">
        <div>
          <div class="sec-label"><span>Query 参数（或传同名 JSON Body 均可）</span></div>
          <table>
            <thead><tr><th>参数名</th><th>类型</th><th>必填</th><th>说明</th></tr></thead>
            <tbody>
              <tr><td><code class="k">address</code></td><td>string</td><td><span class="req-tag">必填</span></td><td>要彻底删除的邮箱地址，会同步移除邮箱记录并销毁该邮箱下的全部邮件</td></tr>
            </tbody>
          </table>
          <div class="try-box">
            <div style="font-size:12px;font-weight:700">⚡ 在线调试：删除邮箱</div>
            <div class="try-row">
              <input id="try-deladdr-addr" type="text" placeholder="要销毁的邮箱地址" />
              <button class="btn primary" type="button" data-run="del-addr">彻底删除邮箱</button>
            </div>
            <pre id="out-del-addr" hidden></pre>
          </div>
        </div>
        <div>
          <div class="sec-label"><span>cURL 调用示例</span><button class="copy-mini" data-copy-target="curl-del-addr">复制</button></div>
          <pre id="curl-del-addr" data-tpl='curl -X DELETE "${base}/api/mail/address?address=nqc-8x2k9p@${dom}" \\
  -H "Authorization: Bearer __TOKEN__"'></pre>
          <div class="sec-label"><span>成功响应示例 (200 OK)</span></div>
          <pre>{
  "ok": true,
  "deletedAddress": "nqc-8x2k9p@${dom}",
  "remainingAddresses": 2,
  "addresses": [ ... ]
}</pre>
        </div>
      </div>
    </section>
  </main>

  <script>
    (function(){
      var tokenInp = document.getElementById('global-token');
      var toggleBtn = document.getElementById('toggle-token');
      var saved = sessionStorage.getItem('nqc_docs_token') || '';
      if (saved) tokenInp.value = saved;

      function renderCurls() {
        var tok = (tokenInp.value || '').trim() || '<YOUR_AUTH_TOKEN>';
        document.querySelectorAll('pre[data-tpl]').forEach(function(pre){
          pre.textContent = pre.getAttribute('data-tpl').replace(/__TOKEN__/g, tok);
        });
      }
      renderCurls();

      tokenInp.addEventListener('input', function(){
        sessionStorage.setItem('nqc_docs_token', tokenInp.value.trim());
        renderCurls();
      });
      toggleBtn.addEventListener('click', function(){
        var isPwd = tokenInp.type === 'password';
        tokenInp.type = isPwd ? 'text' : 'password';
        toggleBtn.textContent = isPwd ? '隐藏' : '显示';
      });

      document.querySelectorAll('[data-copy-target]').forEach(function(btn){
        btn.addEventListener('click', function(){
          var pre = document.getElementById(btn.getAttribute('data-copy-target'));
          if (!pre) return;
          navigator.clipboard.writeText(pre.textContent || '').then(function(){
            var old = btn.textContent;
            btn.textContent = '✓ 已复制';
            setTimeout(function(){ btn.textContent = old; }, 1600);
          });
        });
      });

      async function callApi(outId, path, opts) {
        var out = document.getElementById(outId);
        out.hidden = false;
        out.textContent = '请求中…';
        var tok = (tokenInp.value || '').trim();
        if (!tok) {
          out.textContent = '请先在页面顶部输入框填入 AUTH_TOKEN 再进行在线调试。';
          return;
        }
        try {
          var headers = Object.assign({ Authorization: 'Bearer ' + tok }, opts.headers || {});
          var res = await fetch(path, Object.assign({}, opts, { headers: headers }));
          var txt = await res.text();
          try { out.textContent = JSON.stringify(JSON.parse(txt), null, 2); }
          catch (_) { out.textContent = txt; }
        } catch (e) {
          out.textContent = '请求异常: ' + e.message;
        }
      }

      document.querySelectorAll('[data-run]').forEach(function(btn){
        btn.addEventListener('click', async function(){
          var kind = btn.getAttribute('data-run');
          if (kind === 'create') {
            var prefix = document.getElementById('try-create-prefix').value.trim();
            var domain = document.getElementById('try-create-domain').value.trim();
            await callApi('out-create', '/api/mail/address', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prefix: prefix, domain: domain })
            });
            try {
              var created = JSON.parse(document.getElementById('out-create').textContent);
              if (created && created.address) {
                ['try-latest-addr','try-list-addr','try-delmsg-addr','try-deladdr-addr'].forEach(function(id){
                  var el = document.getElementById(id);
                  if (el && !el.value) el.value = created.address;
                });
              }
            } catch (_) {}
          } else if (kind === 'latest') {
            var a1 = document.getElementById('try-latest-addr').value.trim();
            await callApi('out-latest', '/api/mail/latest?address=' + encodeURIComponent(a1), { method: 'GET' });
          } else if (kind === 'list') {
            var a2 = document.getElementById('try-list-addr').value.trim();
            var pg = document.getElementById('try-list-page').value || '1';
            var ps = document.getElementById('try-list-size').value || '10';
            await callApi('out-list', '/api/mail/messages?address=' + encodeURIComponent(a2) + '&page=' + encodeURIComponent(pg) + '&pageSize=' + encodeURIComponent(ps), { method: 'GET' });
          } else if (kind === 'del-msg') {
            var a3 = document.getElementById('try-delmsg-addr').value.trim();
            var mid = document.getElementById('try-delmsg-id').value.trim();
            var qs = 'address=' + encodeURIComponent(a3) + (mid ? '&id=' + encodeURIComponent(mid) : '');
            await callApi('out-del-msg', '/api/mail/messages?' + qs, { method: 'DELETE' });
          } else if (kind === 'del-addr') {
            var a4 = document.getElementById('try-deladdr-addr').value.trim();
            await callApi('out-del-addr', '/api/mail/address?address=' + encodeURIComponent(a4), { method: 'DELETE' });
          }
        });
      });
    })();
  </script>
</body>
</html>`;
}

function formatDropSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function destroySingleDrop(env, dropId, knownItem = null) {
  if (!dropId) return { deletedR2Keys: [] };
  let item = knownItem;
  let idxList = null;
  if (env.KV) {
    if (!item) {
      try {
        const raw = await env.KV.get(`drop:item:${dropId}`);
        if (raw) item = JSON.parse(raw);
      } catch (_) {}
    }
    try {
      idxList = JSON.parse((await env.KV.get('drop:index')) || '[]');
      if (!item && Array.isArray(idxList)) {
        item = idxList.find((x) => x && x.id === dropId) || null;
      }
    } catch (_) {
      idxList = [];
    }
  }

  const keysToDelete = new Set();
  if (item?.r2Key) keysToDelete.add(item.r2Key);

  // Belt-and-suspenders sweep: also check R2 prefix `drops/{dropId}/` so zero orphan files can ever remain in R2!
  if (env.R2_BUCKET && typeof env.R2_BUCKET.list === 'function') {
    try {
      const listed = await env.R2_BUCKET.list({ prefix: `drops/${dropId}/` });
      for (const obj of (listed?.objects || [])) {
        if (obj?.key) keysToDelete.add(obj.key);
      }
    } catch (_) {}
  }

  if (env.R2_BUCKET && typeof env.R2_BUCKET.delete === 'function') {
    for (const r2Key of keysToDelete) {
      try {
        await env.R2_BUCKET.delete(r2Key);
      } catch (_) {}
    }
  }

  if (env.KV) {
    try { await env.KV.delete(`drop:item:${dropId}`); } catch (_) {}
    try {
      const legacyRaw = await env.KV.get('drop:index');
      if (legacyRaw) {
        const baseIdx = Array.isArray(idxList) ? idxList : JSON.parse(legacyRaw);
        const next = (Array.isArray(baseIdx) ? baseIdx : []).filter((x) => x && x.id !== dropId);
        if (next.length) await env.KV.put('drop:index', JSON.stringify(next));
        else await env.KV.delete('drop:index');
      }
    } catch (_) {}
  }
  return { deletedR2Keys: Array.from(keysToDelete) };
}

async function upsertDropIndexItem(kv, summary) {
  if (!kv || !summary?.id) return;
  try {
    const now = Date.now();
    const raw = await kv.get('drop:index');
    const prev = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(prev)
      ? prev.filter((x) => x && x.id && x.id !== summary.id && !(x.expiresAt > 0 && x.expiresAt <= now))
      : [];
    list.unshift(summary);
    await kv.put('drop:index', JSON.stringify(list.slice(0, 200)));
  } catch (_) {}
}

async function cleanupExpiredDropsWithStatus(env) {
  if (!env.KV) return { active: [], ok: false };
  const now = Date.now();
  const [{ keys: itemKeys, ok: kvListOk }, legacyIdxRaw] = await Promise.all([
    kvListSafe(env.KV, 'drop:item:', 250),
    env.KV.get('drop:index')
  ]);
  const byId = new Map();

  for (const k of itemKeys) {
    const id = String(k.metadata?.id || k.name.slice('drop:item:'.length) || '').trim();
    if (!id) continue;
    let entry = k.metadata && k.metadata.name ? Object.assign({}, k.metadata, { id }) : null;
    if (!entry) {
      try {
        const raw = await env.KV.get(k.name);
        if (raw) {
          const parsed = JSON.parse(raw);
          delete parsed.text;
          entry = parsed;
        }
      } catch (_) {}
    }
    if (entry) byId.set(id, entry);
  }

  let legacyIdx = [];
  if (legacyIdxRaw) {
    try { legacyIdx = JSON.parse(legacyIdxRaw); } catch (_) { legacyIdx = []; }
    if (Array.isArray(legacyIdx)) {
      for (const entry of legacyIdx) {
        if (entry?.id && !byId.has(entry.id)) byId.set(entry.id, entry);
      }
    }
  }

  const active = [];
  let legacyChanged = false;
  for (const entry of byId.values()) {
    if (entry.expiresAt && entry.expiresAt > 0 && entry.expiresAt <= now) {
      legacyChanged = true;
      await destroySingleDrop(env, entry.id, entry);
    } else {
      active.push(entry);
    }
  }
  active.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

  if (legacyChanged && legacyIdxRaw) {
    try {
      const nextLegacy = (Array.isArray(legacyIdx) ? legacyIdx : []).filter((x) => x && x.id && !(x.expiresAt > 0 && x.expiresAt <= now));
      if (nextLegacy.length) await env.KV.put('drop:index', JSON.stringify(nextLegacy));
      else await env.KV.delete('drop:index');
    } catch (_) {}
  }

  // Also sweep any orphan R2 objects under `drops/` whose customMetadata.expiresAt has passed
  if (env.R2_BUCKET && typeof env.R2_BUCKET.list === 'function' && typeof env.R2_BUCKET.delete === 'function') {
    try {
      const activeIds = new Set(active.map((x) => x.id));
      const canSweepOrphans = kvListOk && itemKeys.length < 250;
      const listed = await env.R2_BUCKET.list({ prefix: 'drops/', include: ['customMetadata'] });
      for (const obj of (listed?.objects || [])) {
        if (!obj?.key) continue;
        const exp = Number(obj.customMetadata?.expiresAt || 0);
        const objDropId = obj.customMetadata?.dropId || obj.key.split('/')[1] || '';
        const uploadedMs = obj.uploaded ? new Date(obj.uploaded).getTime() : 0;
        const isExpiredR2 = exp > 0 && exp <= now;
        const isConfirmedOrphan = canSweepOrphans
          && Boolean(objDropId)
          && !activeIds.has(objDropId)
          && (!uploadedMs || now - uploadedMs > 10 * 60 * 1000);
        if (isExpiredR2 || isConfirmedOrphan) {
          await env.R2_BUCKET.delete(obj.key);
        }
      }
    } catch (_) {}
  }
  return { active, ok: kvListOk };
}

async function cleanupExpiredDrops(env) {
  const { active } = await cleanupExpiredDropsWithStatus(env);
  return active;
}

function renderDropPageHTML(drop, options = {}) {
  const isError = Boolean(options.isError);
  const title = escapeHTML(drop?.name || '跨端空投箱');
  const sizeStr = formatDropSize(drop?.size || 0);
  const remainMs = drop?.expiresAt ? Math.max(0, drop.expiresAt - Date.now()) : 0;
  const remainLabel = !drop?.expiresAt
    ? '永久有效（手动删除前保留）'
    : remainMs > 3600000
      ? `约 ${Math.ceil(remainMs / 3600000)} 小时后自动物理销毁`
      : `约 ${Math.max(1, Math.ceil(remainMs / 60000))} 分钟后自动物理销毁`;
  const burnBadge = drop?.burnAfterRead
    ? '<span class="badge burn">🔥 下载 / 查看 1 次后立即物理销毁</span>'
    : `<span class="badge">${escapeHTML(remainLabel)}</span>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${title} · NCF 跨端空投箱</title>
  <style>
    :root { --bg: #f8f6f2; --card: #ffffff; --ink: #1f1d1a; --ink2: #6b645c; --line: #e8e2d9; --accent: #dd6848; --accent-soft: #fbece7; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #151413; --card: #201e1c; --ink: #f3efe9; --ink2: #a59d93; --line: #332f2b; --accent: #ef7c5c; --accent-soft: rgba(239,124,92,0.16); }
    }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .card { width: 100%; max-width: 520px; background: var(--card); border: 1px solid var(--line); border-radius: 22px; padding: 26px 24px; box-shadow: 0 24px 60px -24px rgba(0,0,0,0.18); }
    .brand { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 700; color: var(--ink2); letter-spacing: 0.04em; margin-bottom: 14px; }
    .logo { width: 24px; height: 24px; border-radius: 7px; background: var(--ink); color: var(--bg); display: grid; place-items: center; font-weight: 900; font-size: 10px; }
    h1 { margin: 0 0 10px; font-size: 20px; line-height: 1.35; word-break: break-all; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 12.5px; color: var(--ink2); margin-bottom: 18px; }
    .badge { padding: 3px 9px; border-radius: 999px; background: var(--bg); border: 1px solid var(--line); font-size: 11.5px; font-weight: 600; }
    .badge.burn { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 46px; border-radius: 13px; border: none; background: var(--accent); color: #fff; font-size: 15px; font-weight: 700; text-decoration: none; cursor: pointer; transition: filter .15s; }
    .btn:hover { filter: brightness(0.95); }
    .text-box { background: var(--bg); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; max-height: 360px; overflow: auto; margin-bottom: 14px; }
    .tip { margin-top: 14px; font-size: 12px; color: var(--ink2); text-align: center; line-height: 1.5; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand"><span class="logo">NCF</span><span>NOTION × CLOUDFLARE 跨端空投箱</span></div>
    ${isError ? `
      <h1>${escapeHTML(drop?.title || '空投已过期或不存在')}</h1>
      <p style="color:var(--ink2);font-size:14px;line-height:1.6;margin:8px 0 0">${escapeHTML(drop?.message || '该文件或文本已被下载销毁、已超过有效期自动物理清理，或链接有误。')}</p>
    ` : drop.kind === 'text' ? `
      <h1>${title}</h1>
      <div class="meta"><span>文本快传 · ${sizeStr}</span>${burnBadge}</div>
      ${options.gateBurn ? `
        <form method="POST" action="${escapeHTML(options.pagePath || '')}">
          <button type="submit" class="btn">🔥 查看文本内容（查看后立即物理销毁）</button>
        </form>
      ` : `
        <div class="text-box" id="dropText">${escapeHTML(drop.text || '')}</div>
        <button type="button" class="btn" id="copyBtn">📋 一键复制全文</button>
        ${drop.burnedNow ? '<div class="tip">🔥 该条阅后即焚内容已从云端彻底销毁，刷新或关闭页面后将无法再次访问。</div>' : ''}
        <script>
          document.getElementById('copyBtn')?.addEventListener('click', async function() {
            const txt = document.getElementById('dropText')?.textContent || '';
            try { await navigator.clipboard.writeText(txt); this.textContent = '✓ 已复制到剪贴板！'; }
            catch (_) {
              const ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
              this.textContent = '✓ 已复制到剪贴板！';
            }
          });
        </script>
      `}
    ` : `
      <h1>${title}</h1>
      <div class="meta"><span>文件大小 ${sizeStr}</span>${burnBadge}</div>
      ${drop.burnAfterRead ? `
        <form method="POST" action="${escapeHTML(options.rawPath || '')}">
          <button type="submit" class="btn">⬇ 立即下载文件（下载后自动销毁）</button>
        </form>
      ` : `
        <a class="btn" href="${escapeHTML(options.rawPath || '')}?dl=1" download="${escapeHTML(drop.name || 'download')}">⬇ 立即下载到本机 (${sizeStr})</a>
      `}
      <div class="tip">由你私有的 Cloudflare R2 边缘节点高速直传</div>
    `}
  </main>
</body>
</html>`;
}

// ============================================================================
// Worker Entrypoints: fetch, email, scheduled
// ============================================================================

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // Public Route 1: R2 Image CDN (`GET /r2/:key+`)
      if ((method === 'GET' || method === 'HEAD') && path.startsWith('/r2/')) {
        if (!env.R2_BUCKET) return jsonResponse({ error: 'R2_BUCKET not bound' }, 404);
        const key = safeDecodeURIComponent(path.slice(4));
        if (key.startsWith('drops/') || key.startsWith('releases/') || key.startsWith('rag/')) {
          return new Response('Forbidden', { status: 403, headers: CORS_HEADERS });
        }
        const obj = await env.R2_BUCKET.get(key);
        if (!obj) return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
        const headers = new Headers(CORS_HEADERS);
        obj.writeHttpMetadata(headers);
        headers.set('etag', obj.httpEtag);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
        if (/html|xhtml/i.test(headers.get('content-type') || '')) {
          headers.set('Content-Disposition', 'attachment');
        }
        if (!headers.has('Cache-Control')) {
          headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return new Response(method === 'HEAD' ? null : obj.body, { status: 200, headers });
      }

      // Public Route 2: Share Shortlinks (`GET/POST /s/:id`)
      const shareMatch = path.match(/^\/s\/([A-Za-z0-9_-]{4,32})$/);
      if (shareMatch && (method === 'GET' || method === 'POST')) {
        const kv = requireKV(env);
        const shareId = shareMatch[1];
        const shareKey = `share:${shareId}`;
        const raw = await kv.get(shareKey);
        if (!raw) {
          return htmlResponse(renderSharePageHTML(
            { title: '链接不存在或已失效', content: '该分享链接已过期、对应记录已被删除，或已被阅后即焚自动销毁。' },
            {}
          ), 404, { 'Cache-Control': 'no-store' });
        }
        const share = JSON.parse(raw);
        const hasPassword = Boolean(share.passwordHash);

        // On GET, never auto-burn (and skip live Notion API + PBKDF2 work) so link preview bots can't burn or DoS shares
        if (method === 'GET' && (hasPassword || share.burnAfterRead)) {
          return htmlResponse(renderSharePageHTML(share, {
            needPassword: hasPassword,
            gateBurn: Boolean(share.burnAfterRead),
            shareUrl: url.pathname
          }), 200, { 'Cache-Control': 'no-store' });
        }

        if (hasPassword) {
          const form = await request.formData().catch(() => null);
          const inputPwd = String(form?.get('password') || '');
          const candidate = await sha256Hex(`${share.salt}:${inputPwd}`);
          if (!timingSafeEqualStr(candidate, share.passwordHash)) {
            return htmlResponse(renderSharePageHTML(share, {
              needPassword: true,
              gateBurn: Boolean(share.burnAfterRead),
              errorMsg: '密码不正确，请重试',
              shareUrl: url.pathname
            }), 403, { 'Cache-Control': 'no-store' });
          }
        }

        // Live Notion deletion check: if the source Notion page was trashed/archived (even directly inside Notion),
        // automatically destroy this share link and return 404! (Do NOT destroy on 404 in case integration changed.)
        if (share.recordId) {
          try {
            const notionToken = await extractNotionTokenFromStoredSettings(kv, env);
            if (notionToken) {
              const pgResp = await fetch(`https://api.notion.com/v1/pages/${encodeURIComponent(share.recordId)}`, {
                method: 'GET',
                headers: {
                  Authorization: `Bearer ${notionToken}`,
                  'Notion-Version': '2022-06-28'
                }
              });
              if (pgResp.ok) {
                const pgJson = await pgResp.json().catch(() => ({}));
                if (pgJson.archived === true || pgJson.in_trash === true) {
                  await kv.delete(shareKey);
                  await kv.delete(`share:record:${share.recordId}`);
                  return htmlResponse(renderSharePageHTML(
                    { title: '链接已失效', content: '原速记记录已被移入回收站或删除，该分享链接已同步销毁。' },
                    {}
                  ), 404, { 'Cache-Control': 'no-store' });
                }
              }
            }
          } catch (_) {}
        }

        if (share.burnAfterRead) {
          await kv.delete(shareKey);
          share.burnedNow = true;
        }
        return htmlResponse(renderSharePageHTML(share, {}), 200, { 'Cache-Control': 'no-store' });
      }

      // Public Route 2b: Cross-Device File & Text Airdrop (`/d/:id` and `/d/:id/raw`)
      const dropMatch = path.match(/^\/d\/([A-Za-z0-9_-]{4,32})(\/raw)?$/);
      if (dropMatch && (method === 'GET' || method === 'POST' || method === 'HEAD')) {
        const kv = requireKV(env);
        const dropId = dropMatch[1];
        const isRaw = Boolean(dropMatch[2]);
        const rawMeta = await kv.get(`drop:item:${dropId}`);
        if (!rawMeta) {
          return isRaw
            ? new Response('Drop expired or not found', { status: 404, headers: CORS_HEADERS })
            : htmlResponse(renderDropPageHTML({ title: '空投已过期或不存在', message: '该文件或文本已被下载销毁、超过有效期被自动物理清理，或链接不正确。' }, { isError: true }), 404);
        }
        const item = JSON.parse(rawMeta);
        if (item.expiresAt && item.expiresAt > 0 && item.expiresAt <= Date.now()) {
          await destroySingleDrop(env, dropId, item);
          return isRaw
            ? new Response('Drop expired', { status: 404, headers: CORS_HEADERS })
            : htmlResponse(renderDropPageHTML({ title: '空投已到期自动销毁', message: '该跨端快传已到达设定的有效期，已从 Cloudflare R2 物理清理。' }, { isError: true }), 404);
        }

        if (isRaw) {
          // Anti-crawler protection for burn-after-read files: require POST (or ?confirm=1) so link-preview bots don't burn it
          if (item.burnAfterRead && method !== 'POST' && url.searchParams.get('confirm') !== '1') {
            return Response.redirect(`${url.origin}/d/${dropId}`, 302);
          }
          const safeFile = String(item.name || 'download').replace(/[\\"\r\n]/g, '_');
          const disp = `attachment; filename="${safeFile.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeFile)}`;
          if (item.kind === 'text') {
            const textBytes = new TextEncoder().encode(item.text || '');
            if (item.burnAfterRead && method !== 'HEAD') {
              await destroySingleDrop(env, dropId, item);
            }
            return new Response(method === 'HEAD' ? null : textBytes, {
              status: 200,
              headers: Object.assign({
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Disposition': disp,
                'Cache-Control': 'no-store'
              }, CORS_HEADERS)
            });
          }
          if (!env.R2_BUCKET) return new Response('R2_BUCKET not bound', { status: 404, headers: CORS_HEADERS });
          const obj = await env.R2_BUCKET.get(item.r2Key);
          if (!obj) {
            await destroySingleDrop(env, dropId, item);
            return new Response('File not found in R2', { status: 404, headers: CORS_HEADERS });
          }
          if (item.burnAfterRead && method !== 'HEAD') {
            const buf = await obj.arrayBuffer();
            await destroySingleDrop(env, dropId, item);
            return new Response(buf, {
              status: 200,
              headers: Object.assign({
                'Content-Type': item.contentType || 'application/octet-stream',
                'Content-Disposition': disp,
                'Content-Length': String(buf.byteLength),
                'Cache-Control': 'no-store'
              }, CORS_HEADERS)
            });
          }
          return new Response(method === 'HEAD' ? null : obj.body, {
            status: 200,
            headers: Object.assign({
              'Content-Type': item.contentType || 'application/octet-stream',
              'Content-Disposition': disp,
              'Cache-Control': 'private, no-cache'
            }, CORS_HEADERS)
          });
        }

        // HTML Landing Page (`/d/:id`)
        if (item.kind === 'text') {
          if (item.burnAfterRead && method === 'GET') {
            return htmlResponse(renderDropPageHTML(item, { gateBurn: true, pagePath: `/d/${dropId}` }), 200, { 'Cache-Control': 'no-store' });
          }
          if (item.burnAfterRead && method === 'POST') {
            await destroySingleDrop(env, dropId, item);
            item.burnedNow = true;
          }
          return htmlResponse(renderDropPageHTML(item, { gateBurn: false }), 200, { 'Cache-Control': 'no-store' });
        }
        return htmlResponse(renderDropPageHTML(item, {
          pagePath: `/d/${dropId}`,
          rawPath: `/d/${dropId}/raw`
        }), 200, { 'Cache-Control': 'no-store' });
      }

      // Public Route 3: Version Check & Online Userscript Code Viewer (`/api/version`, `/code`, `/script/raw.txt`, `/notion-quick-capture.user.js`)
      if (method === 'GET' && path === '/api/version') {
        const { meta, code } = await readReleaseMetaOnly(env);
        return jsonResponse({
          ok: true,
          hasRelease: Boolean(meta?.version || code),
          version: meta?.version || '',
          updatedAt: meta?.updatedAt || 0,
          changelog: meta?.changelog || '',
          size: meta?.size || (code ? new TextEncoder().encode(code).length : 0),
          history: Array.isArray(meta?.history) ? meta.history : [],
          codeUrl: `${url.origin}/code`,
          rawUrl: `${url.origin}/script/raw.txt`,
          installUrl: `${url.origin}/notion-quick-capture.user.js`
        }, 200, { 'Cache-Control': 'no-cache' });
      }

      if ((method === 'GET' || method === 'HEAD') && (path === '/code' || path === '/script' || path === '/version')) {
        const { meta, code } = await readReleaseBundle(env);
        return htmlResponse(renderCodeViewerPageHTML(meta, code, url.origin), 200, { 'Cache-Control': 'no-cache' });
      }

      if ((method === 'GET' || method === 'HEAD') && (path === '/script/raw.txt' || path === '/code.txt')) {
        const { code } = await readReleaseBundle(env);
        if (!code) return new Response('// 云端暂未上传脚本源码\n', { status: 404, headers: Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, CORS_HEADERS) });
        return new Response(method === 'HEAD' ? null : code, {
          status: 200,
          headers: Object.assign({
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Disposition': 'inline; filename="notion-quick-capture.txt"',
            'Cache-Control': 'no-cache'
          }, CORS_HEADERS)
        });
      }

      if ((method === 'GET' || method === 'HEAD') && (path === '/notion-quick-capture.user.js' || path === '/ncf.user.js' || path === '/script/notion-quick-capture.user.js' || path === '/script/ncf.user.js')) {
        const { code } = await readReleaseBundle(env);
        if (!code) return new Response('// Release not uploaded yet\n', { status: 404, headers: Object.assign({ 'Content-Type': 'text/javascript; charset=utf-8' }, CORS_HEADERS) });
        return new Response(method === 'HEAD' ? null : code, {
          status: 200,
          headers: Object.assign({
            'Content-Type': 'text/javascript; charset=utf-8',
            'Cache-Control': 'no-cache'
          }, CORS_HEADERS)
        });
      }

      // Public Route 4: Beginner Visual Setup & 1-Click Auto-Connect (`/setup`)
      if ((method === 'GET' || method === 'HEAD') && (path === '/setup' || path === '/guide' || path === '/init')) {
        return htmlResponse(renderSetupOnboardingHTML(url.origin, env), 200, { 'Cache-Control': 'no-cache' });
      }

      // Public Route 5: Temp Mail API Documentation (`/docs`, `/api/docs`, `/api/openapi.json`)
      if ((method === 'GET' || method === 'HEAD') && (path === '/docs' || path === '/api/docs')) {
        const mailCfg = await getWorkerMailConfig(env);
        return htmlResponse(renderTempMailApiDocsHTML(url.origin, mailCfg.defaultDomain || 'example.com'), 200, { 'Cache-Control': 'no-cache' });
      }

      if ((method === 'GET' || method === 'HEAD') && path === '/api/openapi.json') {
        const mailCfg = await getWorkerMailConfig(env);
        return jsonResponse(buildTempMailOpenApiSpec(url.origin, mailCfg.defaultDomain || 'example.com'), 200, { 'Cache-Control': 'no-cache' });
      }

      // Health ping
      if (path === '/' || path === '/api/ping') {
        let mailCfg = { defaultDomain: sanitizeMailDomain(env.MAIL_DOMAIN || ''), domains: [] };
        if (path === '/api/ping') {
          const auth = verifyAuth(request, env);
          if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
          mailCfg = await getWorkerMailConfig(env);
        }
        return jsonResponse({
          ok: true,
          service: 'ncf-worker',
          setupUrl: `${url.origin}/setup`,
          docsUrl: `${url.origin}/docs`,
          openapiUrl: `${url.origin}/api/openapi.json`,
          capabilities: {
            kv: Boolean(env.KV),
            r2: Boolean(env.R2_BUCKET),
            ai: Boolean(env.AI),
            rag: Boolean(env.AI && (env.R2_BUCKET || env.KV || env.VECTORIZE)),
            vectorize: Boolean(env.VECTORIZE),
            mailDomain: mailCfg.defaultDomain || '',
            ...(path === '/api/ping' ? { mailDomains: mailCfg.domains } : {})
          }
        });
      }

      // All `/api/*` endpoints below require Bearer AUTH_TOKEN
      if (!path.startsWith('/api/')) {
        return jsonResponse({ ok: false, error: 'Not Found' }, 404);
      }
      const auth = verifyAuth(request, env);
      if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

      // [#3] R2 Permanent Image Host & Gallery Management (`/api/r2/upload`, `/api/r2/list`, `PATCH/DELETE /api/r2/item`)
      if (method === 'POST' && path === '/api/r2/upload') {
        if (!env.R2_BUCKET) {
          return jsonResponse({ ok: false, error: 'Worker 尚未绑定 R2_BUCKET 存储桶' }, 400);
        }
        let bytes;
        let contentType = request.headers.get('X-NCF-Content-Type') || request.headers.get('X-NQC-Content-Type') || request.headers.get('Content-Type') || 'image/png';
        let filename = safeDecodeURIComponent(request.headers.get('X-NCF-Filename') || request.headers.get('X-NQC-Filename') || 'image.png');

        if (/multipart\/form-data/i.test(contentType)) {
          const form = await request.formData();
          const file = form.get('file');
          if (!file || typeof file.arrayBuffer !== 'function') {
            return jsonResponse({ ok: false, error: '缺少上传文件字段 file' }, 400);
          }
          bytes = await file.arrayBuffer();
          contentType = file.type || 'image/png';
          filename = file.name || filename;
        } else if (/application\/json/i.test(contentType)) {
          const payload = await request.json();
          const rawB64 = String(payload.base64 || '').trim();
          const dataUrlMatch = /^data:([^;,]+)?(?:;[^,]*)?,/i.exec(rawB64);
          const cleanB64 = rawB64.replace(/^data:[^,]+,/, '');
          const binary = atob(cleanB64);
          const arr = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) arr[i] = binary.charCodeAt(i);
          bytes = arr.buffer;
          contentType = payload.contentType || (dataUrlMatch && dataUrlMatch[1]) || 'image/png';
          filename = payload.filename || filename;
        } else {
          bytes = await request.arrayBuffer();
        }

        const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(filename);
        const ext = (extMatch ? extMatch[1] : (contentType.split('/')[1] || 'png')).toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const now = new Date();
        const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
        const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const key = `${ym}/${Date.now()}-${rand}.${ext}`;
        const cleanDisplayName = String(filename || key.split('/').pop()).trim().slice(0, 140);
        const byteSize = bytes?.byteLength || bytes?.size || 0;

        const uploadedTs = Date.now();
        await env.R2_BUCKET.put(key, bytes, {
          httpMetadata: {
            contentType,
            cacheControl: 'public, max-age=31536000, immutable'
          },
          customMetadata: {
            originalName: cleanDisplayName,
            uploadedAt: String(uploadedTs)
          }
        });

        const publicBase = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
        const publicUrl = publicBase ? `${publicBase}/${key}` : `${url.origin}/r2/${key}`;
        return jsonResponse({
          ok: true,
          key,
          name: cleanDisplayName,
          size: byteSize,
          contentType,
          uploadedAt: uploadedTs,
          url: publicUrl,
          markdown: `![${cleanDisplayName.replace(/[\[\]]/g, '')}](${publicUrl})`
        });
      }

      if (method === 'GET' && path === '/api/r2/list') {
        if (!env.R2_BUCKET) {
          return jsonResponse({ ok: false, error: 'Worker 尚未绑定 R2_BUCKET 存储桶' }, 400);
        }
        const metaMap = env.KV ? await ensureR2MetaMerged(env.KV) : {};
        const publicBase = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
        const objects = [];
        if (typeof env.R2_BUCKET.list === 'function') {
          const maxR2Objects = 1500;
          let cursor;
          while (objects.length < maxR2Objects) {
            const batchLimit = Math.min(500, maxR2Objects - objects.length);
            const listed = await env.R2_BUCKET.list({
              limit: batchLimit,
              include: ['httpMetadata', 'customMetadata'],
              ...(cursor ? { cursor } : {})
            });
            if (Array.isArray(listed?.objects)) {
              objects.push(...listed.objects);
            }
            if (listed?.truncated && listed?.cursor) {
              cursor = listed.cursor;
            } else {
              break;
            }
          }
        }
        const items = objects
          .filter((obj) => obj && obj.key && !obj.key.startsWith('releases/') && !obj.key.startsWith('drops/') && !obj.key.startsWith('rag/'))
          .map((obj) => {
            const kvEntry = metaMap[obj.key] || {};
            const baseFile = obj.key.split('/').pop() || obj.key;
            const name = String(kvEntry.name || obj.customMetadata?.originalName || baseFile).trim();
            const publicUrl = publicBase ? `${publicBase}/${obj.key}` : `${url.origin}/r2/${obj.key}`;
            const uploadedAt = obj.uploaded
              ? new Date(obj.uploaded).getTime()
              : (Number(obj.customMetadata?.uploadedAt) || kvEntry.uploadedAt || Date.now());
            const size = Number(obj.size ?? kvEntry.size ?? 0);
            const contentType = obj.httpMetadata?.contentType || kvEntry.contentType || 'image/png';
            return {
              key: obj.key,
              name,
              size,
              contentType,
              uploadedAt,
              url: publicUrl,
              markdown: `![${name.replace(/[\[\]]/g, '')}](${publicUrl})`
            };
          });
        items.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
        return jsonResponse({ ok: true, items });
      }

      if (method === 'PATCH' && path === '/api/r2/item') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const key = String(body.key || '').trim();
        const name = String(body.name || '').trim().slice(0, 140);
        if (!key || !name) {
          return jsonResponse({ ok: false, error: '缺少图片 key 或新名称' }, 400);
        }
        const updatedAt = Date.now();
        const metaMap = await ensureR2MetaMerged(kv);
        metaMap[key] = Object.assign({}, metaMap[key] || {}, { name, updatedAt });
        await kv.put('r2:meta', JSON.stringify(metaMap));
        try { await kv.delete(`r2:ov:${key}`); } catch (_) {}
        const publicBase = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
        const publicUrl = publicBase ? `${publicBase}/${key}` : `${url.origin}/r2/${key}`;
        return jsonResponse({
          ok: true,
          key,
          name,
          url: publicUrl,
          markdown: `![${name.replace(/[\[\]]/g, '')}](${publicUrl})`
        });
      }

      if (method === 'DELETE' && path === '/api/r2/item') {
        if (!env.R2_BUCKET) {
          return jsonResponse({ ok: false, error: 'Worker 尚未绑定 R2_BUCKET 存储桶' }, 400);
        }
        const key = String(url.searchParams.get('key') || '').trim();
        if (!key || key.startsWith('drops/') || key.startsWith('releases/') || key.startsWith('rag/')) {
          return jsonResponse({ ok: false, error: '无效的图片 key' }, 400);
        }
        if (typeof env.R2_BUCKET.delete === 'function') {
          await env.R2_BUCKET.delete(key);
        }
        if (env.KV) {
          try { await env.KV.delete(`r2:ov:${key}`); } catch (_) {}
          try {
            const legacyRaw = await env.KV.get('r2:meta');
            if (legacyRaw) {
              const metaMap = JSON.parse(legacyRaw);
              if (metaMap && metaMap[key]) {
                delete metaMap[key];
                const realKeys = Object.keys(metaMap).filter((k) => k !== '_ovMerged');
                if (realKeys.length || metaMap._ovMerged) await env.KV.put('r2:meta', JSON.stringify(metaMap));
                else await env.KV.delete('r2:meta');
              }
            }
          } catch (_) {}
        }
        return jsonResponse({ ok: true, deleted: key });
      }

      // [#Drop] Cross-Device R2 File & Text Airdrop (`/api/drop/upload`, `/api/drop/list`, `DELETE /api/drop/item`)
      if (method === 'POST' && path === '/api/drop/upload') {
        const kv = requireKV(env);
        const reqContentType = request.headers.get('Content-Type') || '';
        const dropId = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
        const now = Date.now();

        // Mode A: Text / Clipboard Drop (`application/json` with `kind === 'text'`)
        if (/application\/json/i.test(reqContentType)) {
          const body = await request.json().catch(() => ({}));
          if (body.kind === 'text' || typeof body.text === 'string') {
            const text = String(body.text || '');
            if (!text.trim()) return jsonResponse({ ok: false, error: '投递文本内容不能为空' }, 400);
            const ttlSec = Math.max(0, Number(body.ttlSeconds ?? 86400) || 0);
            const expiresAt = ttlSec > 0 ? now + ttlSec * 1000 : 0;
            const burnAfterRead = Boolean(body.burnAfterRead);
            const byteSize = new TextEncoder().encode(text).length;
            const name = String(body.title || text.trim().split('\n')[0] || '文本快传').trim().slice(0, 80);
            const record = {
              id: dropId,
              kind: 'text',
              name,
              text,
              size: byteSize,
              contentType: 'text/plain; charset=utf-8',
              r2Key: '',
              createdAt: now,
              expiresAt,
              burnAfterRead
            };
            const idxSummary = Object.assign({}, record);
            delete idxSummary.text;
            const kvOpts = Object.assign(
              {},
              ttlSec >= 60 ? { expirationTtl: ttlSec + 900 } : {},
              { metadata: safeKvMeta(idxSummary) }
            );
            await kv.put(`drop:item:${dropId}`, JSON.stringify(record), kvOpts);
            await upsertDropIndexItem(kv, idxSummary);
            if (expiresAt > 0) {
              await patchCronState(kv, (cur) => ({
                nextDropExpireAt: cur.nextDropExpireAt > 0 ? Math.min(cur.nextDropExpireAt, expiresAt) : expiresAt
              }));
            }
            return jsonResponse({
              ok: true,
              item: Object.assign({}, idxSummary, {
                pageUrl: `${url.origin}/d/${dropId}`,
                rawUrl: `${url.origin}/d/${dropId}/raw`
              })
            });
          }
        }

        // Mode B: Binary File Drop -> stored in R2 (`drops/{dropId}/{filename}`)
        if (!env.R2_BUCKET) {
          return jsonResponse({ ok: false, error: 'Worker 尚未绑定 R2_BUCKET 存储桶，无法上传文件（可投递纯文本）' }, 400);
        }
        let bytes;
        let contentType = request.headers.get('X-NCF-Content-Type') || request.headers.get('X-NQC-Content-Type') || reqContentType || 'application/octet-stream';
        let filename = safeDecodeURIComponent(request.headers.get('X-NCF-Filename') || request.headers.get('X-NQC-Filename') || 'file.bin');
        let ttlSec = Math.max(0, Number(request.headers.get('X-NCF-TTL') ?? request.headers.get('X-NQC-TTL') ?? url.searchParams.get('ttl') ?? 86400) || 0);
        let burnAfterRead = (request.headers.get('X-NCF-Burn') || request.headers.get('X-NQC-Burn') || url.searchParams.get('burn')) === '1';

        if (/multipart\/form-data/i.test(reqContentType)) {
          const form = await request.formData();
          const file = form.get('file');
          if (!file || typeof file.arrayBuffer !== 'function') {
            return jsonResponse({ ok: false, error: '缺少上传文件字段 file' }, 400);
          }
          bytes = await file.arrayBuffer();
          contentType = file.type || 'application/octet-stream';
          filename = file.name || filename;
          if (form.get('ttl') != null) ttlSec = Math.max(0, Number(form.get('ttl')) || 0);
          if (form.get('burn') != null) burnAfterRead = String(form.get('burn')) === '1';
        } else {
          bytes = await request.arrayBuffer();
        }

        const cleanName = String(filename || 'file.bin').trim().replace(/[\\/:*?"<>|]/g, '_').slice(0, 140) || 'file.bin';
        const byteSize = bytes?.byteLength || bytes?.size || 0;
        if (!byteSize) {
          return jsonResponse({ ok: false, error: '上传文件内容为空' }, 400);
        }
        const r2Key = `drops/${dropId}/${cleanName}`;
        const expiresAt = ttlSec > 0 ? now + ttlSec * 1000 : 0;

        await env.R2_BUCKET.put(r2Key, bytes, {
          httpMetadata: { contentType },
          customMetadata: { originalName: cleanName, dropId, expiresAt: String(expiresAt) }
        });

        const record = {
          id: dropId,
          kind: 'file',
          name: cleanName,
          size: byteSize,
          contentType,
          r2Key,
          createdAt: now,
          expiresAt,
          burnAfterRead
        };
        const kvOpts = Object.assign(
          {},
          ttlSec >= 60 ? { expirationTtl: ttlSec + 900 } : {},
          { metadata: safeKvMeta(record) }
        );
        await kv.put(`drop:item:${dropId}`, JSON.stringify(record), kvOpts);
        await upsertDropIndexItem(kv, record);
        if (expiresAt > 0) {
          await patchCronState(kv, (cur) => ({
            nextDropExpireAt: cur.nextDropExpireAt > 0 ? Math.min(cur.nextDropExpireAt, expiresAt) : expiresAt
          }));
        }

        return jsonResponse({
          ok: true,
          item: Object.assign({}, record, {
            pageUrl: `${url.origin}/d/${dropId}`,
            rawUrl: `${url.origin}/d/${dropId}/raw`
          })
        });
      }

      if (method === 'GET' && path === '/api/drop/list') {
        requireKV(env);
        const active = await cleanupExpiredDrops(env);
        const items = active.map((it) => Object.assign({}, it, {
          pageUrl: `${url.origin}/d/${it.id}`,
          rawUrl: `${url.origin}/d/${it.id}/raw`
        }));
        return jsonResponse({ ok: true, items });
      }

      if (method === 'DELETE' && path === '/api/drop/item') {
        requireKV(env);
        const dropId = String(url.searchParams.get('id') || '').trim();
        if (!dropId) return jsonResponse({ ok: false, error: '缺少空投 ID' }, 400);
        const res = await destroySingleDrop(env, dropId);
        return jsonResponse({ ok: true, deleted: dropId, deletedR2Keys: res.deletedR2Keys });
      }

      // [#Version] Publish / Update Userscript Code (`POST /api/version/publish`)
      if (path === '/api/version/publish' && (method === 'POST' || method === 'PUT')) {
        const kv = requireKV(env);
        let code = '';
        let version = '';
        let changelog = '';
        const ct = request.headers.get('Content-Type') || '';
        if (/application\/json/i.test(ct)) {
          const payload = await request.json();
          code = String(payload.code || '');
          version = String(payload.version || '').trim().replace(/^v/i, '');
          changelog = String(payload.changelog || '').trim();
        } else {
          code = await request.text();
          version = String(request.headers.get('X-NCF-Version') || request.headers.get('X-NQC-Version') || '').trim().replace(/^v/i, '');
          changelog = safeDecodeURIComponent(request.headers.get('X-NCF-Changelog') || request.headers.get('X-NQC-Changelog') || '');
        }
        if (!code || code.length < 100) {
          return jsonResponse({ ok: false, error: '上传的脚本代码内容为空或无效' }, 400);
        }
        if (!version) {
          const m = /\/\/\s*@version\s+([^\s]+)/.exec(code);
          version = m ? m[1].trim().replace(/^v/i, '') : '1.0.0';
        }
        const updatedAt = Date.now();
        const size = new TextEncoder().encode(code).length;
        let prevMeta = {};
        try { prevMeta = JSON.parse((await kv.get('release:meta')) || '{}'); } catch (_) {}
        const prevHistory = Array.isArray(prevMeta.history) ? prevMeta.history.filter((h) => h && h.version !== version) : [];
        const history = [{ version, updatedAt, changelog, size }, ...prevHistory].slice(0, 15);
        const meta = { version, updatedAt, changelog, size, history };

        if (env.R2_BUCKET) {
          await Promise.all([
            env.R2_BUCKET.put('releases/notion-quick-capture.user.js', code, {
              httpMetadata: { contentType: 'text/javascript; charset=utf-8', cacheControl: 'no-cache' }
            }),
            env.R2_BUCKET.put(`releases/notion-quick-capture-${version}.user.js`, code, {
              httpMetadata: { contentType: 'text/javascript; charset=utf-8', cacheControl: 'public, max-age=31536000' }
            })
          ]);
        }
        await kv.put('release:code', code);
        await kv.put('release:meta', JSON.stringify(meta));
        return jsonResponse({
          ok: true,
          version,
          updatedAt,
          size,
          codeUrl: `${url.origin}/code`,
          rawUrl: `${url.origin}/script/raw.txt`,
          installUrl: `${url.origin}/notion-quick-capture.user.js`
        });
      }

      // [#4] Temp Mail Endpoints (Lock-free per-message & per-address KV keys + metadata fast-path)
      if (path === '/api/mail/config' && method === 'GET') {
        const mailCfg = await getWorkerMailConfig(env);
        return jsonResponse({ ok: true, defaultDomain: mailCfg.defaultDomain, domains: mailCfg.domains });
      }

      if (path === '/api/mail/config' && method === 'PUT') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const rawDefault = String(body.defaultDomain ?? body.mailDomain ?? '').trim();
        const defaultDomain = rawDefault ? sanitizeMailDomain(rawDefault) : '';
        if (rawDefault && !defaultDomain) {
          return jsonResponse({ ok: false, error: '邮箱域名格式无效，请填写形如 example.com 的域名' }, 400);
        }
        const rawDomains = Array.isArray(body.domains) ? body.domains : [];
        const domains = [...new Set([
          defaultDomain,
          ...rawDomains.map(sanitizeMailDomain)
        ].filter(Boolean))].slice(0, 30);
        await kv.put('mail:config', JSON.stringify({
          defaultDomain,
          domains,
          updatedAt: Date.now()
        }));
        return jsonResponse({ ok: true, defaultDomain, domains });
      }

      if (path === '/api/mail/addresses' && method === 'GET') {
        const kv = requireKV(env);
        const savedList = await listSavedMailAddresses(kv);
        const nowTs = Date.now();
        // Use KV key metadata directly (1 KV.list total instead of N+1 per-address KV.list fan-out)
        const enriched = savedList.slice(0, 50).map((entry) => {
          const addr = String(entry.address || '').trim().toLowerCase();
          if (!addr) return null;
          const latestAt = Number(entry.metaLatestAt || 0);
          const isTtlExpired = latestAt > 0 && nowTs - latestAt > 604800 * 1000;
          return {
            address: addr,
            createdAt: entry.createdAt || nowTs,
            count: isTtlExpired ? 0 : (Number(entry.metaCount) || (latestAt ? 1 : 0)),
            latestSubject: isTtlExpired ? '' : (entry.metaLatestSubject || ''),
            latestCode: isTtlExpired ? '' : (entry.metaLatestCode || ''),
            latestAt
          };
        }).filter(Boolean);
        return jsonResponse({ ok: true, addresses: enriched });
      }

      // 1. 生成临时邮箱 (`POST /api/mail/address`)
      if (path === '/api/mail/address' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const reqDom = String(body.domain || url.searchParams.get('domain') || '').trim();
        const fallbackDom = reqDom ? '' : (await getWorkerMailConfig(env)).defaultDomain;
        const domain = sanitizeMailDomain(reqDom || fallbackDom || env.MAIL_DOMAIN || '');
        if (!domain) {
          return jsonResponse({ ok: false, error: '请先配置临时邮箱域名（如 example.com）并在 CF 开启 Email Routing Catch-All' }, 400);
        }
        const prefix = String(body.prefix || url.searchParams.get('prefix') || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
          || `nqc-${Math.random().toString(36).slice(2, 8)}`;
        const address = `${prefix}@${domain}`;
        let createdAt = Date.now();
        let count = 0;
        let latestSubject;
        let latestCode;
        let latestAt;
        try {
          const existingAddrRaw = await kv.get(`mail:addr:${address}`);
          if (existingAddrRaw) {
            const parsedAddr = JSON.parse(existingAddrRaw);
            if (Number(parsedAddr?.createdAt) > 0) createdAt = Number(parsedAddr.createdAt);
            if (Number.isFinite(Number(parsedAddr?.count))) count = Math.max(0, Number(parsedAddr.count));
            if (parsedAddr?.latestSubject !== undefined) latestSubject = String(parsedAddr.latestSubject || '');
            if (parsedAddr?.latestCode !== undefined) latestCode = String(parsedAddr.latestCode || '');
            if (parsedAddr?.latestAt !== undefined) latestAt = Number(parsedAddr.latestAt) || 0;
          }
        } catch (_) {}
        const addrPayload = Object.assign(
          { address, createdAt, count },
          latestSubject !== undefined ? { latestSubject } : {},
          latestCode !== undefined ? { latestCode } : {},
          latestAt !== undefined ? { latestAt } : {}
        );
        await Promise.all([
          kv.put(`mail:active:${address}`, JSON.stringify({ address, createdAt }), { expirationTtl: 604800 }),
          kv.put(`mail:addr:${address}`, JSON.stringify(addrPayload), {
            metadata: safeKvMeta(addrPayload)
          })
        ]);
        const updatedList = await upsertMailAddressIndex(kv, Object.assign(
          { address, createdAt, metaCount: count },
          latestSubject !== undefined ? { metaLatestSubject: latestSubject } : {},
          latestCode !== undefined ? { metaLatestCode: latestCode } : {},
          latestAt !== undefined ? { metaLatestAt: latestAt } : {}
        ));
        const nextAddresses = updatedList.map((x) => ({ address: x.address, createdAt: x.createdAt }));
        return jsonResponse({ ok: true, address, domain, createdAt, addresses: nextAddresses });
      }

      // 5. 删除邮箱 (`DELETE /api/mail/address`)
      if (path === '/api/mail/address' && method === 'DELETE') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const address = String(url.searchParams.get('address') || body.address || '').trim().toLowerCase();
        if (!address) return jsonResponse({ ok: false, error: '缺少 address 参数（要删除的邮箱地址）' }, 400);
        await Promise.all([
          kv.delete(`mail:addr:${address}`),
          kv.delete(`mail:active:${address}`),
          kv.delete(`mail:latest:${address}`),
          kv.delete(`mail:latest_otp:${address}`),
          deleteAllMailKeysForAddress(kv, address)
        ]);
        const updatedList = await removeMailAddressFromIndex(kv, address);
        const nextAddresses = updatedList.map((x) => ({ address: x.address, createdAt: x.createdAt }));
        return jsonResponse({
          ok: true,
          deletedAddress: address,
          remainingAddresses: nextAddresses.length,
          addresses: nextAddresses
        });
      }

      // 2. 获取最新一封邮件 (`GET /api/mail/latest`) — O(1) single KV.get fast-path (0 KV.list!)
      if (path === '/api/mail/latest' && method === 'GET') {
        const kv = requireKV(env);
        const address = String(url.searchParams.get('address') || '').trim().toLowerCase();
        if (!address) return jsonResponse({ ok: false, error: '缺少必填参数 address（目标邮箱地址）' }, 400);
        const since = Number(url.searchParams.get('since') || 0);
        let latest = null;
        const latestRaw = await kv.get(`mail:latest:${address}`);
        if (latestRaw) {
          try {
            const parsedLatest = JSON.parse(latestRaw);
            if (parsedLatest && (since <= 0 || Number(parsedLatest.receivedAt || 0) > since)) {
              latest = parsedLatest;
            }
          } catch (_) {}
        } else if (since <= 0) {
          // Legacy fallback only when caller didn't pass `since` (newly generated OTP polling always passes `since > 0`)
          const list = await listMailboxMessages(kv, address, 10);
          latest = list[0] || null;
        }
        if (since > 0 && !latest?.code && !latest?.verifyUrl) {
          try {
            const otpRaw = await kv.get(`mail:latest_otp:${address}`);
            if (otpRaw) {
              const parsedOtp = JSON.parse(otpRaw);
              if (parsedOtp && Number(parsedOtp.receivedAt || 0) > since && (parsedOtp.code || parsedOtp.verifyUrl)) {
                latest = parsedOtp;
              }
            }
          } catch (_) {}
        }
        return jsonResponse({
          ok: true,
          address,
          hasMail: Boolean(latest),
          code: latest?.code || '',
          verifyUrl: latest?.verifyUrl || '',
          message: latest
        });
      }

      // 3. 分页获取邮件列表 (`GET /api/mail/messages`)
      if (path === '/api/mail/messages' && method === 'GET') {
        const kv = requireKV(env);
        const address = String(url.searchParams.get('address') || '').trim().toLowerCase();
        if (!address) {
          return jsonResponse({
            ok: true,
            address: '',
            page: 1,
            pageSize: 10,
            total: 0,
            totalPages: 1,
            hasMore: false,
            messages: []
          });
        }
        const allMessages = await listMailboxMessages(kv, address, 120);
        const rawPage = parseInt(url.searchParams.get('page') || '1', 10);
        const hasExplicitSize = url.searchParams.has('pageSize') || url.searchParams.has('limit');
        const rawSize = parseInt(url.searchParams.get('pageSize') || url.searchParams.get('limit') || (hasExplicitSize ? '10' : '30'), 10);
        const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
        const pageSize = Number.isFinite(rawSize) ? Math.min(50, Math.max(1, rawSize)) : 10;
        const total = allMessages.length;
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const startIdx = (page - 1) * pageSize;
        const messages = allMessages.slice(startIdx, startIdx + pageSize);
        return jsonResponse({
          ok: true,
          address,
          page,
          pageSize,
          total,
          totalPages,
          hasMore: startIdx + messages.length < total,
          messages
        });
      }

      // 4. 删除单封邮件或清空收件箱 (`DELETE /api/mail/messages`)
      if (path === '/api/mail/messages' && method === 'DELETE') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const address = String(url.searchParams.get('address') || body.address || '').trim().toLowerCase();
        const msgId = String(url.searchParams.get('id') || body.id || '').trim();
        if (!address) return jsonResponse({ ok: false, error: '缺少 address 参数（目标邮箱地址）' }, 400);
        const syncAddrSummary = async (msgs) => {
          let createdAt = Date.now();
          let hadAddrRecord = false;
          try {
            const existingRaw = await kv.get(`mail:addr:${address}`);
            if (existingRaw) {
              hadAddrRecord = true;
              const existing = JSON.parse(existingRaw);
              if (Number(existing?.createdAt) > 0) createdAt = Number(existing.createdAt);
            }
          } catch (_) {}
          const top = msgs[0] || null;
          const summaryMeta = {
            address,
            createdAt,
            count: msgs.length,
            latestSubject: top?.subject || '',
            latestCode: top?.code || '',
            latestAt: Number(top?.receivedAt || 0)
          };
          const tasks = [];
          if (hadAddrRecord) {
            tasks.push(kv.put(`mail:addr:${address}`, JSON.stringify(Object.assign({}, summaryMeta, { updatedAt: Date.now() })), {
              expirationTtl: 604800 * 4,
              metadata: safeKvMeta(summaryMeta)
            }));
          }
          if (top) {
            tasks.push(kv.put(`mail:latest:${address}`, JSON.stringify(top), { expirationTtl: 604800 }));
          } else {
            tasks.push(kv.delete(`mail:latest:${address}`));
          }
          await Promise.all(tasks);
          if (hadAddrRecord) {
            await upsertMailAddressIndex(kv, {
              address,
              createdAt,
              metaCount: msgs.length,
              metaLatestSubject: top?.subject || '',
              metaLatestCode: top?.code || '',
              metaLatestAt: Number(top?.receivedAt || 0)
            });
          }
        };
        if (!msgId) {
          await deleteAllMailKeysForAddress(kv, address);
          await kv.delete(`mail:latest_otp:${address}`);
          await syncAddrSummary([]);
          return jsonResponse({ ok: true, address, cleared: true, remaining: 0, messages: [] });
        }
        try {
          const otpRaw = await kv.get(`mail:latest_otp:${address}`);
          if (otpRaw) {
            const parsedOtp = JSON.parse(otpRaw);
            if (parsedOtp?.id === msgId) {
              await kv.delete(`mail:latest_otp:${address}`);
            }
          }
        } catch (_) {}
        const { deletedCount } = await deleteAllMailKeysForAddress(kv, address, msgId);
        const { messages: remainingMsgs, ok: listOk } = await listMailboxMessagesWithStatus(kv, address, 100);
        if (listOk || remainingMsgs.length > 0) {
          await syncAddrSummary(remainingMsgs);
        } else {
          try {
            const latestRaw = await kv.get(`mail:latest:${address}`);
            if (latestRaw) {
              const parsedLatest = JSON.parse(latestRaw);
              if (parsedLatest?.id === msgId) {
                await kv.delete(`mail:latest:${address}`);
              }
            }
          } catch (_) {}
        }
        return jsonResponse({
          ok: true,
          address,
          deletedId: msgId,
          deletedCount,
          remaining: remainingMsgs.length,
          messages: remainingMsgs
        });
      }

      // [#5] Timed Reminders & Test Push (Lock-free per-reminder KV keys)
      if (path === '/api/notify/test' && method === 'POST') {
        const body = await request.json();
        const result = await dispatchNotifications(body.channels || {}, {
          title: body.title || '🔔 Notion 速记通道测试',
          body: body.body || '恭喜！飞书 / 邮件 / 企业微信推送通道已成功连通。',
          url: body.url || ''
        }, env);
        return jsonResponse(Object.assign({ ok: true }, result));
      }

      if (path === '/api/reminders' && method === 'GET') {
        const kv = requireKV(env);
        const list = await listAllReminders(kv);
        return jsonResponse({ ok: true, reminders: list });
      }

      if (path === '/api/reminders' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json();
        const channels = body.channels || {};
        const enabledNames = [
          channels.feishuEnabled && channels.feishuWebhook && '飞书',
          channels.wecomEnabled && channels.wecomWebhook && '企业微信',
          channels.emailEnabled && channels.emailTo && '邮件'
        ].filter(Boolean);
        if (!enabledNames.length) {
          return jsonResponse({ ok: false, error: '请先开启并填写至少一个推送渠道（飞书 / 企业微信 / 邮件）' }, 400);
        }

        const note = String(body.note || '').trim().slice(0, 300);
        const selectionText = String(body.body || '').trim().slice(0, 3500);
        const sourceTitle = String(body.sourceTitle || '').trim().slice(0, 160);
        const targetUrl = String(body.url || '');
        const pushTitle = note
          ? `⏰ 定时推送：${note.slice(0, 60)}`
          : `⏰ 定时推送：${String(body.title || selectionText.slice(0, 32) || '网页摘录').replace(/\s+/g, ' ')}`;
        const formattedBody = [
          note ? `💡 推送说明：${note}` : '',
          selectionText ? `📝 内容：\n${selectionText}` : '',
          sourceTitle ? `🌐 来源：${sourceTitle}` : ''
        ].filter(Boolean).join('\n\n');

        // Support instant push (`immediate: true`) as well as scheduled Cron push
        if (body.immediate) {
          const sentRes = await dispatchNotifications(channels, {
            title: pushTitle.replace(/^⏰ 定时推送/, '📤 即时推送'),
            body: formattedBody || pushTitle,
            url: targetUrl
          }, env);
          return jsonResponse(Object.assign({ ok: true, immediate: true, targetChannels: enabledNames }, sentRes));
        }

        const dueAt = Number(body.dueAt) || 0;
        if (!dueAt || dueAt < Date.now() - 60000) {
          return jsonResponse({ ok: false, error: '推送时间无效或已过期，请选择未来的时间' }, 400);
        }
        const item = {
          id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: pushTitle,
          note,
          body: selectionText,
          formattedBody,
          sourceTitle,
          url: targetUrl,
          dueAt,
          targetChannels: enabledNames,
          channels,
          createdAt: Date.now()
        };
        await kv.put(`rem:item:${item.id}`, JSON.stringify(item), {
          metadata: safeKvMeta({
            id: item.id,
            title: item.title.slice(0, 90),
            dueAt: item.dueAt,
            createdAt: item.createdAt,
            targetChannels: enabledNames
          })
        });
        await patchCronState(kv, (cur) => ({
          nextReminderAt: cur.nextReminderAt > 0 ? Math.min(cur.nextReminderAt, item.dueAt) : item.dueAt
        }));
        return jsonResponse({ ok: true, reminder: item, targetChannels: enabledNames });
      }

      const remDelMatch = path.match(/^\/api\/reminders\/([^/]+)$/);
      if (remDelMatch && method === 'DELETE') {
        const kv = requireKV(env);
        const targetId = remDelMatch[1];
        await kv.delete(`rem:item:${targetId}`);
        const legacyRaw = await kv.get('reminders:list');
        if (legacyRaw) {
          try {
            const prev = JSON.parse(legacyRaw);
            const nextLegacy = (Array.isArray(prev) ? prev : []).filter((item) => item?.id !== targetId);
            if (nextLegacy.length) await kv.put('reminders:list', JSON.stringify(nextLegacy));
            else await kv.delete('reminders:list');
          } catch (_) {}
        }
        const remaining = await listAllReminders(kv);
        const nextDue = remaining.reduce((min, r) => {
          const d = Number(r?.dueAt || 0);
          return d > 0 && (min === 0 || d < min) ? d : min;
        }, 0);
        await patchCronState(kv, { nextReminderAt: nextDue });
        return jsonResponse({ ok: true, reminders: remaining });
      }

      // [#6] Daily AI Knowledge Digest Config & Manual Run (AES-GCM encrypted secrets at rest)
      if (path === '/api/digest/config' && method === 'GET') {
        const kv = requireKV(env);
        const cfg = await readDigestConfig(kv, env);
        return jsonResponse({ ok: true, config: { enabled: Boolean(cfg.enabled), pushTime: normalizePushTime(cfg.pushTime), lastSentDate: cfg.lastSentDate || '' } });
      }

      if (path === '/api/digest/config' && method === 'PUT') {
        const kv = requireKV(env);
        const body = await request.json();
        const existing = await readDigestConfig(kv, env);
        const next = Object.assign({}, existing, {
          enabled: Boolean(body.enabled), // Strict opt-in switch!
          pushTime: normalizePushTime(body.pushTime || existing.pushTime || '08:30'),
          timezone: String(body.timezone || 'Asia/Shanghai'),
          randomCount: Number(body.randomCount) || 3,
          notionToken: body.notionToken ?? existing.notionToken ?? '',
          databaseId: body.databaseId ?? existing.databaseId ?? '',
          databaseUrl: body.databaseUrl ?? existing.databaseUrl ?? '',
          aiModel: body.aiModel ?? existing.aiModel ?? '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
          customAiBaseUrl: body.customAiBaseUrl ?? existing.customAiBaseUrl ?? '',
          customAiKey: body.customAiKey ?? existing.customAiKey ?? '',
          customAiModel: body.customAiModel ?? existing.customAiModel ?? '',
          channels: body.channels || existing.channels || {},
          updatedAt: Date.now()
        });
        await writeDigestConfig(kv, next, env);
        return jsonResponse({ ok: true, enabled: next.enabled, pushTime: next.pushTime });
      }

      if (path === '/api/digest/run' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const stored = await readDigestConfig(kv, env);
        const merged = Object.assign({}, stored, body);
        const result = await generateAndSendDigest(merged, env, { force: true });
        return jsonResponse(Object.assign({ ok: true }, result));
      }

      // [#8 Auto] Automatic Cloud Settings Persistence (`GET/PUT /api/settings` — AES-GCM encrypted at rest)
      if (path === '/api/settings') {
        const kv = requireKV(env);
        if (method === 'GET') {
          const raw = await kv.get('settings:auto');
          if (!raw) {
            return jsonResponse({ ok: true, hasSettings: false, settings: null });
          }
          return jsonResponse({ ok: true, hasSettings: true, settings: JSON.parse(raw) });
        }
        if (method === 'PUT' || method === 'POST') {
          const body = await request.json().catch(() => ({}));
          if (!body || typeof body !== 'object') {
            return jsonResponse({ ok: false, error: '无效的设置数据' }, 400);
          }
          const updatedAt = Number(body.updatedAt) || Date.now();
          let record;
          if (body.encrypted && body.envelope?.ciphertext && body.envelope?.iv && body.envelope?.salt) {
            record = {
              version: 2,
              encrypted: true,
              updatedAt,
              envelope: {
                __ncfEnc: 1,
                alg: 'AES-GCM-256',
                salt: String(body.envelope.salt),
                iv: String(body.envelope.iv),
                ciphertext: String(body.envelope.ciphertext)
              }
            };
          } else {
            const plainObj = {
              config: body.config && typeof body.config === 'object' ? body.config : {},
              pageStore: body.pageStore && typeof body.pageStore === 'object' ? body.pageStore : {},
              meta: body.meta && typeof body.meta === 'object' ? body.meta : {}
            };
            if (env.AUTH_TOKEN) {
              const envelope = await encryptWorkerObject(plainObj, env.AUTH_TOKEN);
              record = { version: 2, encrypted: true, updatedAt, envelope };
            } else {
              record = Object.assign({ version: 1, updatedAt }, plainObj);
            }
          }
          await kv.put('settings:auto', JSON.stringify(record));
          return jsonResponse({ ok: true, updatedAt, encrypted: Boolean(record.encrypted) });
        }
      }

      // [#8] Encrypted Multi-device Config Sync (`GET/PUT /api/sync/:slot`)
      const syncMatch = path.match(/^\/api\/sync\/([A-Za-z0-9_-]{1,40})$/);
      if (syncMatch) {
        const kv = requireKV(env);
        const slotKey = `sync:slot:${syncMatch[1]}`;
        if (method === 'GET') {
          const raw = await kv.get(slotKey);
          if (!raw) return jsonResponse({ ok: false, error: '云端该槽位暂无已同步的配置' }, 404);
          return jsonResponse({ ok: true, payload: JSON.parse(raw) });
        }
        if (method === 'PUT') {
          const body = await request.json();
          if (!body?.ciphertext || !body?.iv || !body?.salt) {
            return jsonResponse({ ok: false, error: '无效的加密同步载荷' }, 400);
          }
          const record = {
            version: 1,
            ciphertext: String(body.ciphertext),
            iv: String(body.iv),
            salt: String(body.salt),
            updatedAt: Date.now()
          };
          await kv.put(slotKey, JSON.stringify(record));
          return jsonResponse({ ok: true, updatedAt: record.updatedAt });
        }
      }

      // [#9] Create / List / Revoke Share Shortlinks (`POST/GET/DELETE /api/share`)
      if (path === '/api/share' && method === 'GET') {
        const kv = requireKV(env);
        const recordId = String(url.searchParams.get('recordId') || '').trim();
        if (!recordId) return jsonResponse({ ok: true, shares: [] });
        const idxKey = `share:record:${recordId}`;
        const list = JSON.parse((await kv.get(idxKey)) || '[]');
        const checks = await Promise.all(
          list.map(async (entry) => {
            const exists = await kv.get(`share:${entry.id}`);
            return exists ? entry : null;
          })
        );
        const active = checks.filter(Boolean);
        if (active.length !== list.length) {
          if (active.length) await kv.put(idxKey, JSON.stringify(active));
          else await kv.delete(idxKey);
        }
        return jsonResponse({ ok: true, recordId, shares: active });
      }

      if (path === '/api/share' && method === 'DELETE') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const singleId = String(url.searchParams.get('id') || body.id || '').trim();
        const recordId = String(url.searchParams.get('recordId') || body.recordId || '').trim();
        const recordIds = Array.isArray(body.recordIds) ? body.recordIds.map((x) => String(x || '').trim()).filter(Boolean) : [];
        if (recordId && !recordIds.includes(recordId)) recordIds.push(recordId);

        let deletedCount = 0;
        if (singleId) {
          const prevRaw = await kv.get(`share:${singleId}`);
          await kv.delete(`share:${singleId}`);
          deletedCount += 1;
          const ownerRecordId = recordId || (prevRaw ? (JSON.parse(prevRaw)?.recordId || '') : '');
          if (ownerRecordId) {
            const idxKey = `share:record:${ownerRecordId}`;
            const list = JSON.parse((await kv.get(idxKey)) || '[]').filter((x) => x.id !== singleId);
            if (list.length) await kv.put(idxKey, JSON.stringify(list));
            else await kv.delete(idxKey);
          }
          if (!recordIds.length || singleId) {
            return jsonResponse({ ok: true, deletedId: singleId, deletedCount });
          }
        }

        for (const rid of recordIds) {
          const idxKey = `share:record:${rid}`;
          const list = JSON.parse((await kv.get(idxKey)) || '[]');
          if (list.length) {
            await Promise.all(list.map((entry) => kv.delete(`share:${entry.id}`)));
            deletedCount += list.length;
          }
          await kv.delete(idxKey);
        }
        return jsonResponse({ ok: true, recordIds, deletedCount });
      }

      if (path === '/api/share' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json();
        const id = crypto.randomUUID().replace(/-/g, '').slice(0, 9);
        const recordId = String(body.recordId || '').trim();
        const ttlSeconds = Number(body.ttlSeconds) || 0;
        const salt = crypto.randomUUID().slice(0, 8);
        const rawPwd = String(body.password || '').trim();
        const passwordHash = rawPwd ? await sha256Hex(`${salt}:${rawPwd}`) : '';
        const shareUrl = `${url.origin}/s/${id}`;

        const shareData = {
          id,
          recordId,
          title: String(body.title || '速记分享').slice(0, 160),
          content: String(body.content || '').slice(0, 50000),
          typeId: String(body.typeId || 'paragraph'),
          typeLabel: String(body.typeLabel || '文本'),
          tags: Array.isArray(body.tags) ? body.tags.slice(0, 12) : [],
          images: Array.isArray(body.images) ? body.images.map(safeHttpUrl).filter(Boolean).slice(0, 8) : [],
          sourceTitle: String(body.sourceTitle || ''),
          sourceUrl: safeHttpUrl(body.sourceUrl),
          burnAfterRead: Boolean(body.burnAfterRead),
          salt,
          passwordHash,
          createdAt: Date.now()
        };

        const putOpts = ttlSeconds >= 60 ? { expirationTtl: ttlSeconds } : undefined;
        await kv.put(`share:${id}`, JSON.stringify(shareData), putOpts);
        if (recordId) {
          const idxKey = `share:record:${recordId}`;
          const prevList = JSON.parse((await kv.get(idxKey)) || '[]').filter((x) => x && x.id !== id);
          prevList.unshift({
            id,
            url: shareUrl,
            burnAfterRead: shareData.burnAfterRead,
            passwordProtected: Boolean(passwordHash),
            ttlSeconds,
            createdAt: shareData.createdAt
          });
          await kv.put(idxKey, JSON.stringify(prevList.slice(0, 30)));
        }
        return jsonResponse({
          ok: true,
          id,
          recordId,
          url: shareUrl,
          burnAfterRead: shareData.burnAfterRead,
          passwordProtected: Boolean(passwordHash)
        });
      }

      // [#12 Vector RAG] Free Workers AI `@cf/baai/bge-m3` Semantic Indexing & Hybrid Search
      if (path === '/api/rag/sync' && method === 'POST') {
        if (!env.AI) return jsonResponse({ ok: false, error: 'Worker 尚未绑定 AI' }, 400);
        const body = await request.json().catch(() => ({}));
        const incoming = Array.isArray(body.items) ? body.items.slice(0, 80) : [];
        const pruneIds = Array.isArray(body.pruneIds) ? body.pruneIds.map((x) => String(x || '').trim()).filter(Boolean) : [];
        const indexObj = await loadRagIndex(env);
        const docs = indexObj.docs || {};
        let changed = false;

        for (const pid of pruneIds) {
          if (docs[pid]) {
            delete docs[pid];
            changed = true;
          }
        }
        if (pruneIds.length && env.VECTORIZE && typeof env.VECTORIZE.deleteByIds === 'function') {
          try { await env.VECTORIZE.deleteByIds(pruneIds); } catch (_) {}
        }

        const toEmbed = [];
        for (const item of incoming) {
          const id = String(item?.id || '').trim();
          if (!id) continue;
          const title = String(item.title || '').trim().slice(0, 160);
          const content = String(item.content || '').trim().slice(0, 1800);
          const tags = Array.isArray(item.tags) ? item.tags.join(', ').slice(0, 120) : String(item.tags || '').slice(0, 120);
          const sourceTitle = String(item.sourceTitle || '').trim().slice(0, 140);
          const embedText = [title, tags ? `标签: ${tags}` : '', sourceTitle ? `来源: ${sourceTitle}` : '', content].filter(Boolean).join('\n');
          if (!embedText.trim()) continue;
          const hash = String(item.hash || '') || (await sha256Hex(embedText)).slice(0, 16);
          if (docs[id] && docs[id].hash === hash && docs[id].vec) continue;
          toEmbed.push({ id, title, hash, embedText, updatedAt: Number(item.updatedAt) || Date.now() });
        }

        let indexedCount = 0;
        const batchSize = 16;
        for (let i = 0; i < toEmbed.length; i += batchSize) {
          const batch = toEmbed.slice(i, i + batchSize);
          const vectors = await embedTextsWithBgeM3(env, batch.map((b) => b.embedText));
          const vectorizeBatch = [];
          for (let j = 0; j < batch.length; j += 1) {
            const vec = vectors[j];
            if (!Array.isArray(vec) || !vec.length) continue;
            const docItem = batch[j];
            docs[docItem.id] = {
              hash: docItem.hash,
              title: docItem.title,
              updatedAt: docItem.updatedAt,
              vec: quantizeVecToInt8B64(vec)
            };
            vectorizeBatch.push({ id: docItem.id, values: vec, metadata: { title: docItem.title } });
            indexedCount += 1;
            changed = true;
          }
          if (vectorizeBatch.length && env.VECTORIZE && typeof env.VECTORIZE.upsert === 'function') {
            try { await env.VECTORIZE.upsert(vectorizeBatch); } catch (_) {}
          }
        }

        if (changed) {
          const entries = Object.entries(docs);
          if (entries.length > 1200) {
            entries.sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0));
            indexObj.docs = Object.fromEntries(entries.slice(0, 1200));
          } else {
            indexObj.docs = docs;
          }
          indexObj.updatedAt = Date.now();
          await saveRagIndex(env, indexObj);
        }

        return jsonResponse({
          ok: true,
          indexed: indexedCount,
          pruned: pruneIds.length,
          total: Object.keys(indexObj.docs || {}).length
        });
      }

      if (path === '/api/rag/query' && method === 'POST') {
        if (!env.AI) return jsonResponse({ ok: false, error: 'Worker 尚未绑定 AI' }, 400);
        const body = await request.json().catch(() => ({}));
        const query = String(body.query || '').trim().slice(0, 1000);
        const topK = Math.min(20, Math.max(1, Number(body.topK) || 8));
        if (!query) return jsonResponse({ ok: true, matches: [] });

        const vectors = await embedTextsWithBgeM3(env, [query]);
        const qVec = vectors[0];
        if (!Array.isArray(qVec) || !qVec.length) {
          return jsonResponse({ ok: true, matches: [] });
        }
        let qNorm = 0;
        for (let i = 0; i < qVec.length; i += 1) qNorm += qVec[i] * qVec[i];
        const invQ = qNorm > 1e-12 ? 1 / Math.sqrt(qNorm) : 1;
        const qUnit = qVec.map((v) => v * invQ);

        const scoreById = new Map();
        if (env.VECTORIZE && typeof env.VECTORIZE.query === 'function') {
          try {
            const vRes = await env.VECTORIZE.query(qVec, { topK, returnMetadata: 'all' });
            for (const m of (vRes?.matches || [])) {
              if (m?.id && Number(m.score) > 0.2) {
                scoreById.set(m.id, { id: m.id, score: Number(m.score), title: m.metadata?.title || '' });
              }
            }
          } catch (_) {}
        }

        const indexObj = await loadRagIndex(env);
        for (const [id, entry] of Object.entries(indexObj.docs || {})) {
          if (!entry?.vec) continue;
          const sim = cosineInt8WithFloat(entry.vec, qUnit);
          if (sim > 0.2) {
            const prev = scoreById.get(id);
            if (!prev || sim > prev.score) {
              scoreById.set(id, { id, score: Number(sim.toFixed(4)), title: entry.title || '' });
            }
          }
        }

        const matches = Array.from(scoreById.values())
          .sort((a, b) => b.score - a.score)
          .slice(0, topK);
        return jsonResponse({ ok: true, matches });
      }

      // [#1 Bonus] Workers AI OpenAI-compatible Proxy (`POST /api/ai/v1/chat/completions`)
      if (path === '/api/ai/v1/chat/completions' && method === 'POST') {
        if (!env.AI) return jsonResponse({ error: { message: 'Worker 未绑定 AI（请在 wrangler.toml 添加 [ai] binding = "AI"）' } }, 400);
        const body = await request.json();
        const model = body.model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
        const wantNoThink = Boolean(body.disable_thinking || body.chat_template_kwargs?.enable_thinking === false);
        const aiOptions = {
          messages: body.messages || [],
          stream: Boolean(body.stream),
          max_tokens: body.max_tokens || 1400,
          temperature: typeof body.temperature === 'number' ? body.temperature : 0.6
        };
        if (wantNoThink && /qwen3|qwq|deepseek-r1/i.test(model)) {
          aiOptions.chat_template_kwargs = { enable_thinking: false };
        }

        if (body.stream) {
          const cfStream = await env.AI.run(model, aiOptions);
          const enc = new TextEncoder();
          if (!cfStream || typeof cfStream.pipeThrough !== 'function') {
            let directText = cfStream?.response ?? cfStream?.choices?.[0]?.message?.content ?? '';
            if (wantNoThink) {
              directText = String(directText || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
            }
            const sseBody = `data: ${JSON.stringify({ choices: [{ delta: { content: directText } }] })}\n\ndata: [DONE]\n\n`;
            return new Response(enc.encode(sseBody), {
              status: 200,
              headers: Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' }, CORS_HEADERS)
            });
          }
          const dec = new TextDecoder();
          let buf = '';
          let thinkState = wantNoThink ? 'check' : 'pass';
          let thinkBuf = '';
          let doneSent = false;
          const emitFilteredToken = (rawTok, controller) => {
            if (!rawTok) return;
            if (thinkState === 'pass') {
              controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: rawTok } }] })}\n\n`));
              return;
            }
            thinkBuf += rawTok;
            if (thinkState === 'check') {
              const trimmed = thinkBuf.trimStart();
              if (!trimmed) return;
              if ('<think>'.startsWith(trimmed.toLowerCase()) && trimmed.length < 7) return;
              if (trimmed.toLowerCase().startsWith('<think>')) {
                thinkState = 'in_think';
              } else {
                thinkState = 'pass';
                controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: thinkBuf } }] })}\n\n`));
                thinkBuf = '';
                return;
              }
            }
            if (thinkState === 'in_think') {
              const endIdx = thinkBuf.toLowerCase().indexOf('</think>');
              if (endIdx >= 0) {
                const after = thinkBuf.slice(endIdx + 8).replace(/^\s+/, '');
                thinkState = 'pass';
                thinkBuf = '';
                if (after) {
                  controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: after } }] })}\n\n`));
                }
              }
            }
          };
          const flushPendingThink = (controller) => {
            if (!thinkBuf) return;
            if (thinkState === 'check') {
              controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: thinkBuf } }] })}\n\n`));
              thinkBuf = '';
              thinkState = 'pass';
            } else if (thinkState === 'in_think') {
              const remainder = thinkBuf.replace(/^\s*<think>\s*/i, '');
              thinkBuf = '';
              thinkState = 'pass';
              if (remainder) {
                controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: remainder } }] })}\n\n`));
              }
            }
          };
          const handleSseLine = (rawLine, controller) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) return;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              flushPendingThink(controller);
              if (!doneSent) {
                controller.enqueue(enc.encode('data: [DONE]\n\n'));
                doneSent = true;
              }
              return;
            }
            try {
              const parsed = JSON.parse(payload);
              const token = parsed.response ?? parsed.choices?.[0]?.delta?.content ?? '';
              if (token) emitFilteredToken(token, controller);
            } catch (_) {}
          };

          const transform = new TransformStream({
            transform(chunk, controller) {
              buf += dec.decode(chunk, { stream: true });
              let idx;
              while ((idx = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, idx);
                buf = buf.slice(idx + 1);
                handleSseLine(line, controller);
              }
            },
            flush(controller) {
              buf += dec.decode();
              if (buf.trim()) {
                for (const remLine of buf.split('\n')) {
                  handleSseLine(remLine, controller);
                }
                buf = '';
              }
              flushPendingThink(controller);
              if (!doneSent) {
                controller.enqueue(enc.encode('data: [DONE]\n\n'));
                doneSent = true;
              }
            }
          });
          return new Response(cfStream.pipeThrough(transform), {
            status: 200,
            headers: Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' }, CORS_HEADERS)
          });
        }

        const aiRes = await env.AI.run(model, aiOptions);
        let content = aiRes?.response ?? aiRes?.choices?.[0]?.message?.content ?? '';
        if (wantNoThink) {
          content = String(content || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
        }
        return jsonResponse({
          id: `cf-${Date.now()}`,
          object: 'chat.completion',
          model,
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
        });
      }

      return jsonResponse({ ok: false, error: `Unknown route: ${method} ${path}` }, 404);
    } catch (error) {
      return jsonResponse({ ok: false, error: error.message || 'Internal Worker Error' }, 500);
    }
  },

  // [#4] Cloudflare Email Routing Catch-All Handler
  async email(message, env) {
    if (!env.KV) return;
    try {
      const rawBuf = await new Response(message.raw).arrayBuffer();
      const rawText = new TextDecoder('utf-8', { fatal: false }).decode(rawBuf);
      const parsed = parseRawEmail(rawText);
      const toAddress = String(message.to || '').trim().toLowerCase();
      const item = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        to: toAddress,
        from: parsed.from || String(message.from || ''),
        subject: parsed.subject,
        text: parsed.text,
        html: parsed.html || '',
        isHtml: Boolean(parsed.isHtml),
        code: parsed.code,
        verifyUrl: parsed.verifyUrl,
        receivedAt: Date.now()
      };

      let prevCreatedAt = item.receivedAt;
      let prevCount = 0;
      let existingAddrRaw = null;
      try {
        existingAddrRaw = await env.KV.get(`mail:addr:${toAddress}`);
        if (existingAddrRaw) {
          const parsedAddr = JSON.parse(existingAddrRaw);
          if (Number(parsedAddr?.createdAt) > 0) prevCreatedAt = Number(parsedAddr.createdAt);
          if (Number.isFinite(Number(parsedAddr?.count))) prevCount = Math.max(0, Number(parsedAddr.count));
        }
      } catch (_) {}
      let isKnownMailbox = Boolean(existingAddrRaw);
      if (!isKnownMailbox) {
        try {
          const activeRaw = await env.KV.get(`mail:active:${toAddress}`);
          if (activeRaw) {
            isKnownMailbox = true;
            const parsedActive = JSON.parse(activeRaw);
            if (Number(parsedActive?.createdAt) > 0) prevCreatedAt = Number(parsedActive.createdAt);
          }
        } catch (_) {}
      }
      const nextCount = prevCount + 1;

      const invTs = makeMailInvTs(item.receivedAt);
      const msgMeta = safeKvMeta({
        id: item.id,
        to: toAddress,
        from: item.from,
        subject: item.subject,
        code: item.code,
        verifyUrl: item.verifyUrl,
        receivedAt: item.receivedAt
      });
      const kvWrites = [
        env.KV.put(`mail:msg:${toAddress}:${invTs}:${item.id}`, JSON.stringify(item), {
          expirationTtl: 604800,
          metadata: msgMeta
        }),
        env.KV.put(`mail:latest:${toAddress}`, JSON.stringify(item), {
          expirationTtl: 604800
        })
      ];
      if (item.code || item.verifyUrl) {
        kvWrites.push(env.KV.put(`mail:latest_otp:${toAddress}`, JSON.stringify(item), {
          expirationTtl: 604800
        }));
      }
      if (isKnownMailbox) {
        const addrSummary = {
          address: toAddress,
          createdAt: prevCreatedAt,
          updatedAt: item.receivedAt,
          count: nextCount,
          latestSubject: item.subject,
          latestCode: item.code,
          latestAt: item.receivedAt
        };
        kvWrites.push(
          env.KV.put(`mail:addr:${toAddress}`, JSON.stringify(addrSummary), {
            expirationTtl: 604800 * 4,
            metadata: safeKvMeta({
              address: toAddress,
              createdAt: prevCreatedAt,
              count: nextCount,
              latestSubject: item.subject,
              latestCode: item.code,
              latestAt: item.receivedAt
            })
          }),
          upsertMailAddressIndex(env.KV, {
            address: toAddress,
            createdAt: prevCreatedAt,
            metaCount: nextCount,
            metaLatestSubject: item.subject,
            metaLatestCode: item.code,
            metaLatestAt: item.receivedAt
          })
        );
      }
      await Promise.all(kvWrites);
    } catch (err) {
      console.error('[NQC Email Worker] Failed to parse incoming email:', err);
    }
  },

  // [#5 & #6] Cron Trigger Handler (Schedule: `* * * * *` — 1-minute precision, O(1) KV.get gatekeeper)
  async scheduled(_event, env) {
    if (!env.KV) return;
    const now = Date.now();

    // Fast gatekeeper: 1 single KV.get when idle -> 0 KV.list, 0 KV.put, 0 R2.list!
    const existingCronState = await readCronState(env.KV);
    const isFirstInit = !existingCronState || !existingCronState.initialized;
    const nextState = existingCronState ? Object.assign({}, existingCronState) : defaultCronState();

    const needReminders = isFirstInit || (Number(nextState.nextReminderAt) > 0 && Number(nextState.nextReminderAt) <= now);
    const needDrops = isFirstInit || (Number(nextState.nextDropExpireAt) > 0 && Number(nextState.nextDropExpireAt) <= now);
    let needDigest = isFirstInit;
    if (!needDigest && nextState.digestEnabled) {
      const { date, hm } = localDateTimeParts(nextState.digestTimezone || 'Asia/Shanghai');
      needDigest = nextState.digestLastSentDate !== date && hm >= normalizePushTime(nextState.digestPushTime);
    }

    if (!needReminders && !needDigest && !needDrops) {
      return;
    }

    // 1. Process due timed reminders (#5) — lock-free per-item scan via KV metadata
    if (needReminders) {
      try {
        let minRemainingDue = 0;
        const trackDue = (ts) => {
          const n = Number(ts || 0);
          if (n > 0 && (minRemainingDue === 0 || n < minRemainingDue)) minRemainingDue = n;
        };

        const { keys: remKeys, ok: remListOk } = await kvListSafe(env.KV, 'rem:item:', 250);
        for (const k of remKeys) {
          const metaDue = Number(k.metadata?.dueAt || 0);
          if (metaDue > now) {
            trackDue(metaDue);
            continue;
          }
          const rawItem = await env.KV.get(k.name);
          if (!rawItem) continue;
          const rem = JSON.parse(rawItem);
          if (Number(rem.dueAt) > now) {
            trackDue(rem.dueAt);
            continue;
          }
          try {
            await dispatchNotifications(rem.channels || {}, {
              title: rem.title || '⏰ 定时推送',
              body: rem.formattedBody || rem.body || rem.title,
              url: rem.url || ''
            }, env);
            await env.KV.delete(k.name);
          } catch (err) {
            if ((rem.retries || 0) < 2) {
              const nextDue = now + 60 * 1000;
              const retryItem = Object.assign({}, rem, { retries: (rem.retries || 0) + 1, dueAt: nextDue });
              await env.KV.put(k.name, JSON.stringify(retryItem), {
                metadata: safeKvMeta(Object.assign({}, k.metadata || {}, { id: rem.id, dueAt: nextDue }))
              });
              trackDue(nextDue);
            } else {
              await env.KV.delete(k.name);
            }
          }
        }

        // Legacy fallback for pre-v1.4.0 `reminders:list`
        const rawList = await env.KV.get('reminders:list');
        if (rawList) {
          const list = JSON.parse(rawList);
          const due = list.filter((item) => item.dueAt <= now);
          let remaining = list.filter((item) => item.dueAt > now);
          if (due.length) {
            for (const rem of due) {
              try {
                await dispatchNotifications(rem.channels || {}, {
                  title: rem.title || '⏰ 定时推送',
                  body: rem.formattedBody || rem.body || rem.title,
                  url: rem.url || ''
                }, env);
              } catch (_) {
                if ((rem.retries || 0) < 2) {
                  remaining.push(Object.assign({}, rem, { retries: (rem.retries || 0) + 1, dueAt: now + 60 * 1000 }));
                }
              }
            }
            if (remaining.length) await env.KV.put('reminders:list', JSON.stringify(remaining));
            else await env.KV.delete('reminders:list');
          }
          for (const rem of remaining) trackDue(rem?.dueAt);
        }
        if (remListOk || minRemainingDue > 0) {
          nextState.nextReminderAt = minRemainingDue;
        }
      } catch (err) {
        console.error('[NQC Cron] Reminder error:', err);
      }
    }

    // 2. Process Daily AI Knowledge Digest (#6) — ONLY when `config.enabled === true`!
    if (needDigest) {
      try {
        const cfg = await readDigestConfig(env.KV, env);
        nextState.digestEnabled = Boolean(cfg?.enabled);
        nextState.digestPushTime = normalizePushTime(cfg?.pushTime);
        nextState.digestTimezone = String(cfg?.timezone || 'Asia/Shanghai');
        nextState.digestLastSentDate = String(cfg?.lastSentDate || '');
        if (cfg && cfg.enabled === true) {
          const { date, hm } = localDateTimeParts(cfg.timezone || 'Asia/Shanghai');
          const targetHm = normalizePushTime(cfg.pushTime);
          if (cfg.lastSentDate !== date && hm >= targetHm) {
            await generateAndSendDigest(cfg, env, { force: false });
            cfg.lastSentDate = date;
            nextState.digestLastSentDate = date;
            await writeDigestConfig(env.KV, cfg, env);
          }
        }
      } catch (err) {
        console.error('[NQC Cron] Digest error:', err);
      }
    }

    // 3. Physically clean up expired R2 Airdrop files (`drops/*`)
    if (needDrops) {
      try {
        const { active: activeDrops, ok: dropsListOk } = await cleanupExpiredDropsWithStatus(env);
        let minDropExpire = 0;
        for (const d of (Array.isArray(activeDrops) ? activeDrops : [])) {
          const exp = Number(d?.expiresAt || 0);
          if (exp > 0 && (minDropExpire === 0 || exp < minDropExpire)) minDropExpire = exp;
        }
        if (dropsListOk || minDropExpire > 0) {
          nextState.nextDropExpireAt = minDropExpire;
        }
      } catch (err) {
        console.error('[NQC Cron] Drop cleanup error:', err);
      }
    }

    nextState.initialized = true;
    if (isFirstInit || JSON.stringify(nextState) !== JSON.stringify(existingCronState)) {
      try {
        await env.KV.put(CRON_STATE_KEY, JSON.stringify(nextState));
      } catch (_) {}
    }
  }
};
