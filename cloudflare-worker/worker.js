/**
 * Notion 速记 · Quick Capture — Cloudflare Companion Worker
 * =========================================================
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
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-NQC-Filename, X-NQC-Content-Type',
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
  const token = auth.replace(/^Bearer\s+/i, '').trim();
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
  const plainText = `${payload.body || ''}${payload.url ? `\n\n查看链接: ${payload.url}` : ''}`;
  const htmlBody = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#faf8f5;border:1px solid #ebe5dc;border-radius:14px;color:#1f1d1a">
      <h2 style="margin:0 0 14px;font-size:18px;color:#1f1d1a">${escapeHTML(subject)}</h2>
      <div style="white-space:pre-wrap;line-height:1.68;font-size:14px;color:#3d3831">${escapeHTML(payload.body || '')}</div>
      ${payload.url ? `<div style="margin-top:18px"><a href="${escapeHTML(payload.url)}" style="display:inline-block;padding:8px 16px;background:#dd6848;color:#fff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600">打开链接查看 →</a></div>` : ''}
      <div style="margin-top:20px;padding-top:12px;border-top:1px solid #ebe5dc;font-size:11px;color:#8c8479">由 Notion 速记 · Cloudflare Worker 自动发送</div>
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

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseRawEmail(rawText) {
  const splitIdx = rawText.search(/\r?\n\r?\n/);
  const rawHeaders = splitIdx >= 0 ? rawText.slice(0, splitIdx) : rawText;
  const rawBody = splitIdx >= 0 ? rawText.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';
  const unfolded = rawHeaders.replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      const k = line.slice(0, colon).trim().toLowerCase();
      headers[k] = line.slice(colon + 1).trim();
    }
  }

  const subject = decodeMimeWords(headers['subject'] || '(无主题)');
  const from = decodeMimeWords(headers['from'] || '');
  const contentType = headers['content-type'] || 'text/plain';
  const transferEncoding = headers['content-transfer-encoding'] || '';
  const charsetMatch = /charset="?([^";\s]+)"?/i.exec(contentType);
  const charset = charsetMatch ? charsetMatch[1] : 'utf-8';
  const boundaryMatch = /boundary="?([^";]+)"?/i.exec(contentType);

  let textBody = '';
  let htmlBody = '';

  if (boundaryMatch) {
    const boundary = boundaryMatch[1];
    const parts = rawBody.split(`--${boundary}`);
    for (const part of parts.slice(1)) {
      if (part.startsWith('--')) break;
      const pIdx = part.search(/\r?\n\r?\n/);
      if (pIdx < 0) continue;
      const pHead = part.slice(0, pIdx).replace(/\r?\n[ \t]+/g, ' ');
      const pContent = part.slice(pIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
      const pType = (/content-type:\s*([^\r\n]+)/i.exec(pHead)?.[1] || 'text/plain').trim();
      const pEnc = (/content-transfer-encoding:\s*([^\r\n]+)/i.exec(pHead)?.[1] || '').trim();
      const pCharset = /charset="?([^";\s]+)"?/i.exec(pType)?.[1] || charset;
      if (/text\/plain/i.test(pType) && !textBody) {
        textBody = decodeTransferBody(pContent, pEnc, pCharset).trim();
      } else if (/text\/html/i.test(pType) && !htmlBody) {
        htmlBody = decodeTransferBody(pContent, pEnc, pCharset).trim();
      }
    }
  } else {
    const decoded = decodeTransferBody(rawBody, transferEncoding, charset);
    if (/text\/html/i.test(contentType)) htmlBody = decoded;
    else textBody = decoded;
  }

  const cleanText = textBody || stripHtmlToText(htmlBody);
  const verifyLinkSource = `${htmlBody}\n${textBody}`;
  const linkMatches = verifyLinkSource.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  const verifyUrl = linkMatches.find((u) => /(verify|confirm|activate|magic|token=|code=|auth|callback|login)/i.test(u) && !/\.(png|jpg|jpeg|gif|svg|css|js)(\?|$)/i.test(u)) || '';

  const codeContext = `${subject}\n${cleanText.slice(0, 2400)}`;
  let code = '';
  const contextualPatterns = [
    /(?:验证码|校验码|安全码|动态码|确认码|verification\s*code|security\s*code|passcode|one[-\s]?time\s*code|otp)[^0-9A-Za-z]{0,24}\b([0-9]{4,8}|[A-Z0-9]{6,8})\b/i,
    /\b([0-9]{4,8})\b[^0-9\n]{0,24}(?:是您的验证码|为您的验证码|is your (?:verification|security|login) code)/i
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
    text: cleanText.slice(0, 12000),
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

function localDateTimeParts(timezone = 'Asia/Shanghai') {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
    return {
      date: `${parts.year}-${parts.month}-${parts.day}`,
      hm: `${parts.hour}:${parts.minute}`
    };
  } catch (_) {
    const iso = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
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
    title: `📚 Notion 速记每日回顾 · ${localDateTimeParts(config.timezone || 'Asia/Shanghai').date}`,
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
    const imagesHtml = Array.isArray(share.images) && share.images.length
      ? `<div class="gallery">${share.images.map((u) => `<a href="${escapeHTML(u)}" target="_blank" rel="noopener"><img src="${escapeHTML(u)}" alt="" /></a>`).join('')}</div>`
      : '';
    const contentHtml = share.typeId === 'code'
      ? `<pre class="code"><code>${escapeHTML(share.content || '')}</code></pre>`
      : `<div class="prose">${escapeHTML(share.content || '')}</div>`;

    mainCard = `
      <article class="note-card">
        ${share.burnedNow ? '<div class="badge warn">🔥 已触发阅后即焚 · 刷新页面后此链接将失效</div>' : ''}
        <h1>${title}</h1>
        <div class="meta">
          <span>${escapeHTML(share.typeLabel || '速记')}</span>
          ${share.createdAt ? `<span>· ${escapeHTML(new Date(share.createdAt).toLocaleString('zh-CN'))}</span>` : ''}
          ${share.sourceUrl ? `<span>· <a href="${escapeHTML(share.sourceUrl)}" target="_blank" rel="noopener">${escapeHTML(share.sourceTitle || '查看来源网页 ↗')}</a></span>` : ''}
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
  <title>${title} · Notion 速记分享</title>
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
    <div class="foot">Notion 速记 · Quick Capture 私密短链分享</div>
  </div>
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
        const key = decodeURIComponent(path.slice(4));
        const obj = await env.R2_BUCKET.get(key);
        if (!obj) return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
        const headers = new Headers(CORS_HEADERS);
        obj.writeHttpMetadata(headers);
        headers.set('etag', obj.httpEtag);
        if (!headers.has('Cache-Control')) {
          headers.set('Cache-Control', 'public, max-age=31536000, immutable');
        }
        return new Response(method === 'HEAD' ? null : obj.body, { status: 200, headers });
      }

      // Public Route 2: Share Shortlinks (`GET/POST /s/:id`)
      const shareMatch = path.match(/^\/s\/([A-Za-z0-9_-]{4,32})$/);
      if (shareMatch && (method === 'GET' || method === 'POST')) {
        const kv = requireKV(env);
        const shareKey = `share:${shareMatch[1]}`;
        const raw = await kv.get(shareKey);
        if (!raw) {
          return htmlResponse(renderSharePageHTML(
            { title: '链接不存在或已销毁', content: '该分享链接已过期，或已被阅后即焚自动销毁。' },
            {}
          ), 404);
        }
        const share = JSON.parse(raw);
        const hasPassword = Boolean(share.passwordHash);

        // On GET, never auto-burn so chat app link preview bots can't destroy 1-time notes
        if (method === 'GET' && (hasPassword || share.burnAfterRead)) {
          return htmlResponse(renderSharePageHTML(share, {
            needPassword: hasPassword,
            gateBurn: Boolean(share.burnAfterRead),
            shareUrl: url.pathname
          }));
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
            }), 403);
          }
        }

        if (share.burnAfterRead) {
          await kv.delete(shareKey);
          share.burnedNow = true;
        }
        return htmlResponse(renderSharePageHTML(share, {}));
      }

      // Health ping
      if (path === '/' || path === '/api/ping') {
        if (path === '/api/ping') {
          const auth = verifyAuth(request, env);
          if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);
        }
        return jsonResponse({
          ok: true,
          service: 'notion-quick-capture-worker',
          capabilities: {
            kv: Boolean(env.KV),
            r2: Boolean(env.R2_BUCKET),
            ai: Boolean(env.AI),
            mailDomain: env.MAIL_DOMAIN || ''
          }
        });
      }

      // All `/api/*` endpoints below require Bearer AUTH_TOKEN
      if (!path.startsWith('/api/')) {
        return jsonResponse({ ok: false, error: 'Not Found' }, 404);
      }
      const auth = verifyAuth(request, env);
      if (!auth.ok) return jsonResponse({ ok: false, error: auth.error }, auth.status);

      // [#3] Upload to R2 (`POST /api/r2/upload`)
      if (method === 'POST' && path === '/api/r2/upload') {
        if (!env.R2_BUCKET) {
          return jsonResponse({ ok: false, error: 'Worker 尚未绑定 R2_BUCKET 存储桶' }, 400);
        }
        let bytes;
        let contentType = request.headers.get('X-NQC-Content-Type') || request.headers.get('Content-Type') || 'image/png';
        let filename = decodeURIComponent(request.headers.get('X-NQC-Filename') || 'image.png');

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
          const binary = atob(String(payload.base64 || ''));
          const arr = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) arr[i] = binary.charCodeAt(i);
          bytes = arr.buffer;
          contentType = payload.contentType || 'image/png';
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

        await env.R2_BUCKET.put(key, bytes, {
          httpMetadata: {
            contentType,
            cacheControl: 'public, max-age=31536000, immutable'
          }
        });

        const publicBase = String(env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '');
        const publicUrl = publicBase ? `${publicBase}/${key}` : `${url.origin}/r2/${key}`;
        return jsonResponse({
          ok: true,
          key,
          url: publicUrl,
          markdown: `![${filename.replace(/[\[\]]/g, '')}](${publicUrl})`
        });
      }

      // [#4] Temp Mail Endpoints
      if (path === '/api/mail/address' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const domain = String(body.domain || env.MAIL_DOMAIN || '').trim().replace(/^@+/, '').toLowerCase();
        if (!domain) {
          return jsonResponse({ ok: false, error: '请先配置临时邮箱域名（如 example.com）并在 CF 开启 Email Routing Catch-All' }, 400);
        }
        const prefix = String(body.prefix || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
          || `nqc-${Math.random().toString(36).slice(2, 8)}`;
        const address = `${prefix}@${domain}`;
        await kv.put(`mail:active:${address}`, JSON.stringify({ address, createdAt: Date.now() }), { expirationTtl: 86400 });
        return jsonResponse({ ok: true, address });
      }

      if (path === '/api/mail/messages' && method === 'GET') {
        const kv = requireKV(env);
        const address = String(url.searchParams.get('address') || '').trim().toLowerCase();
        const key = address ? `mail:box:${address}` : 'mail:recent';
        const list = JSON.parse((await kv.get(key)) || '[]');
        return jsonResponse({ ok: true, address, messages: list });
      }

      if (path === '/api/mail/messages' && method === 'DELETE') {
        const kv = requireKV(env);
        const address = String(url.searchParams.get('address') || '').trim().toLowerCase();
        const msgId = String(url.searchParams.get('id') || '').trim();
        if (!address) return jsonResponse({ ok: false, error: '缺少 address 参数' }, 400);
        const boxKey = `mail:box:${address}`;
        if (!msgId) {
          await kv.delete(boxKey);
          return jsonResponse({ ok: true, messages: [] });
        }
        const existing = JSON.parse((await kv.get(boxKey)) || '[]');
        const next = existing.filter((m) => m.id !== msgId);
        await kv.put(boxKey, JSON.stringify(next), { expirationTtl: 86400 });
        return jsonResponse({ ok: true, messages: next });
      }

      // [#5] Timed Reminders & Test Push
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
        const list = JSON.parse((await kv.get('reminders:list')) || '[]');
        return jsonResponse({ ok: true, reminders: list });
      }

      if (path === '/api/reminders' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json();
        const dueAt = Number(body.dueAt) || 0;
        if (!dueAt || dueAt < Date.now() - 60000) {
          return jsonResponse({ ok: false, error: '提醒时间无效或已过期' }, 400);
        }
        const item = {
          id: `rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: String(body.title || '速记定时提醒').slice(0, 140),
          body: String(body.body || '').slice(0, 2000),
          url: String(body.url || ''),
          dueAt,
          channels: body.channels || {},
          createdAt: Date.now()
        };
        const list = JSON.parse((await kv.get('reminders:list')) || '[]');
        list.push(item);
        list.sort((a, b) => a.dueAt - b.dueAt);
        await kv.put('reminders:list', JSON.stringify(list.slice(-200)));
        return jsonResponse({ ok: true, reminder: item });
      }

      const remDelMatch = path.match(/^\/api\/reminders\/([^/]+)$/);
      if (remDelMatch && method === 'DELETE') {
        const kv = requireKV(env);
        const list = JSON.parse((await kv.get('reminders:list')) || '[]');
        const next = list.filter((item) => item.id !== remDelMatch[1]);
        await kv.put('reminders:list', JSON.stringify(next));
        return jsonResponse({ ok: true, reminders: next });
      }

      // [#6] Daily AI Knowledge Digest Config & Manual Run
      if (path === '/api/digest/config' && method === 'GET') {
        const kv = requireKV(env);
        const cfg = JSON.parse((await kv.get('digest:config')) || '{"enabled":false}');
        return jsonResponse({ ok: true, config: { enabled: Boolean(cfg.enabled), pushTime: cfg.pushTime || '08:30', lastSentDate: cfg.lastSentDate || '' } });
      }

      if (path === '/api/digest/config' && method === 'PUT') {
        const kv = requireKV(env);
        const body = await request.json();
        const existing = JSON.parse((await kv.get('digest:config')) || '{}');
        const next = Object.assign({}, existing, {
          enabled: Boolean(body.enabled), // Strict opt-in switch!
          pushTime: String(body.pushTime || '08:30'),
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
        await kv.put('digest:config', JSON.stringify(next));
        return jsonResponse({ ok: true, enabled: next.enabled, pushTime: next.pushTime });
      }

      if (path === '/api/digest/run' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json().catch(() => ({}));
        const stored = JSON.parse((await kv.get('digest:config')) || '{}');
        const merged = Object.assign({}, stored, body);
        const result = await generateAndSendDigest(merged, env, { force: true });
        return jsonResponse(Object.assign({ ok: true }, result));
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

      // [#9] Create Share Shortlink (`POST /api/share`)
      if (path === '/api/share' && method === 'POST') {
        const kv = requireKV(env);
        const body = await request.json();
        const id = crypto.randomUUID().replace(/-/g, '').slice(0, 9);
        const ttlSeconds = Number(body.ttlSeconds) || 0;
        const salt = crypto.randomUUID().slice(0, 8);
        const rawPwd = String(body.password || '').trim();
        const passwordHash = rawPwd ? await sha256Hex(`${salt}:${rawPwd}`) : '';

        const shareData = {
          id,
          title: String(body.title || '速记分享').slice(0, 160),
          content: String(body.content || '').slice(0, 50000),
          typeId: String(body.typeId || 'paragraph'),
          typeLabel: String(body.typeLabel || '文本'),
          tags: Array.isArray(body.tags) ? body.tags.slice(0, 12) : [],
          images: Array.isArray(body.images) ? body.images.slice(0, 8) : [],
          sourceTitle: String(body.sourceTitle || ''),
          sourceUrl: String(body.sourceUrl || ''),
          burnAfterRead: Boolean(body.burnAfterRead),
          salt,
          passwordHash,
          createdAt: Date.now()
        };

        const putOpts = ttlSeconds >= 60 ? { expirationTtl: ttlSeconds } : undefined;
        await kv.put(`share:${id}`, JSON.stringify(shareData), putOpts);
        return jsonResponse({
          ok: true,
          id,
          url: `${url.origin}/s/${id}`,
          burnAfterRead: shareData.burnAfterRead,
          passwordProtected: Boolean(passwordHash)
        });
      }

      // [#1 Bonus] Workers AI OpenAI-compatible Proxy (`POST /api/ai/v1/chat/completions`)
      if (path === '/api/ai/v1/chat/completions' && method === 'POST') {
        if (!env.AI) return jsonResponse({ error: { message: 'Worker 未绑定 AI（请在 wrangler.toml 添加 [ai] binding = "AI"）' } }, 400);
        const body = await request.json();
        const model = body.model || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

        if (body.stream) {
          const cfStream = await env.AI.run(model, {
            messages: body.messages || [],
            stream: true,
            max_tokens: body.max_tokens || 1400,
            temperature: typeof body.temperature === 'number' ? body.temperature : 0.6
          });
          const enc = new TextEncoder();
          const dec = new TextDecoder();
          let buf = '';
          const transform = new TransformStream({
            transform(chunk, controller) {
              buf += dec.decode(chunk, { stream: true });
              let idx;
              while ((idx = buf.indexOf('\n')) >= 0) {
                const line = buf.slice(0, idx).trim();
                buf = buf.slice(idx + 1);
                if (!line.startsWith('data:')) continue;
                const payload = line.slice(5).trim();
                if (payload === '[DONE]') {
                  controller.enqueue(enc.encode('data: [DONE]\n\n'));
                  continue;
                }
                try {
                  const parsed = JSON.parse(payload);
                  const token = parsed.response ?? parsed.choices?.[0]?.delta?.content ?? '';
                  if (token) {
                    controller.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: token } }] })}\n\n`));
                  }
                } catch (_) {}
              }
            },
            flush(controller) {
              controller.enqueue(enc.encode('data: [DONE]\n\n'));
            }
          });
          return new Response(cfStream.pipeThrough(transform), {
            status: 200,
            headers: Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' }, CORS_HEADERS)
          });
        }

        const aiRes = await env.AI.run(model, {
          messages: body.messages || [],
          stream: false,
          max_tokens: body.max_tokens || 1400,
          temperature: typeof body.temperature === 'number' ? body.temperature : 0.6
        });
        const content = aiRes?.response ?? aiRes?.choices?.[0]?.message?.content ?? '';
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
        code: parsed.code,
        verifyUrl: parsed.verifyUrl,
        receivedAt: Date.now()
      };

      const boxKey = `mail:box:${toAddress}`;
      const existing = JSON.parse((await env.KV.get(boxKey)) || '[]');
      const updated = [item, ...existing].slice(0, 25);
      await env.KV.put(boxKey, JSON.stringify(updated), { expirationTtl: 86400 });

      const recent = JSON.parse((await env.KV.get('mail:recent')) || '[]');
      await env.KV.put('mail:recent', JSON.stringify([item, ...recent].slice(0, 30)), { expirationTtl: 86400 });
    } catch (err) {
      console.error('[NQC Email Worker] Failed to parse incoming email:', err);
    }
  },

  // [#5 & #6] Cron Trigger Handler (Recommended schedule: `*/5 * * * *`)
  async scheduled(_event, env) {
    if (!env.KV) return;
    const now = Date.now();

    // 1. Process due timed reminders (#5)
    try {
      const rawList = await env.KV.get('reminders:list');
      if (rawList) {
        const list = JSON.parse(rawList);
        const due = list.filter((item) => item.dueAt <= now);
        if (due.length) {
          const remaining = list.filter((item) => item.dueAt > now);
          for (const rem of due) {
            try {
              await dispatchNotifications(rem.channels || {}, {
                title: `⏰ 速记提醒：${rem.title}`,
                body: rem.body || rem.title,
                url: rem.url || ''
              }, env);
            } catch (err) {
              // Retry once next tick if transient failure and created < 24h ago
              if ((rem.retries || 0) < 2) {
                remaining.push(Object.assign({}, rem, { retries: (rem.retries || 0) + 1, dueAt: now + 5 * 60 * 1000 }));
              }
            }
          }
          await env.KV.put('reminders:list', JSON.stringify(remaining));
        }
      }
    } catch (err) {
      console.error('[NQC Cron] Reminder error:', err);
    }

    // 2. Process Daily AI Knowledge Digest (#6) — ONLY when `config.enabled === true`!
    try {
      const rawDigest = await env.KV.get('digest:config');
      if (rawDigest) {
        const cfg = JSON.parse(rawDigest);
        if (cfg.enabled === true) {
          const { date, hm } = localDateTimeParts(cfg.timezone || 'Asia/Shanghai');
          const targetHm = String(cfg.pushTime || '08:30');
          if (cfg.lastSentDate !== date && hm >= targetHm) {
            cfg.lastSentDate = date;
            await env.KV.put('digest:config', JSON.stringify(cfg));
            await generateAndSendDigest(cfg, env, { force: false });
          }
        }
      }
    } catch (err) {
      console.error('[NQC Cron] Digest error:', err);
    }
  }
};
