#!/usr/bin/env node
// NCF (Notion × Cloudflare) — Zero-Config One-Click Auto Deployer
// ================================================================
// Designed for GitHub Actions & beginner 1-command local setup.
// Requires ONLY:
//   - CF_API_TOKEN : Cloudflare API Token ("Edit Cloudflare Workers" template + R2/AI permissions)
//   - AUTH_TOKEN   : Any password chosen by the user to protect their Worker API
//
// Automatically handles:
//   1. Auto-discovering Cloudflare Account ID (no need to manually copy Account ID!)
//   2. Auto-creating (or reusing) KV Namespace (ncf-kv / nqc-kv)
//   3. Auto-creating (or reusing) R2 Bucket (ncf-images / nqc-images), or gracefully skipping if R2 isn't activated yet
//   4. Auto-discovering workers.dev subdomain & enabling public route (plus optional Custom Domain binding)
//   5. Uploading cloudflare-worker/worker.js with KV + R2 + Workers AI + AUTH_TOKEN bindings
//   6. Configuring Cron Trigger (every 5 minutes) for scheduled push & daily digest
//   7. Building & publishing notion-quick-capture.user.js (/ncf.user.js) with the user's own update URL
//   8. Generating a beginner-friendly GitHub Actions Step Summary with 1-click /setup link!

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const cfApiToken = String(process.env.CF_API_TOKEN || '').trim();
const explicitAccountId = String(process.env.CF_ACCOUNT_ID || '').trim();
const rawAuthToken = String(process.env.AUTH_TOKEN || process.env.CF_AUTH_TOKEN || '').trim();
const explicitWorkerName = String(process.env.WORKER_NAME || '')
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9-]/g, '-')
  .replace(/^-+|-+$/g, '');
const explicitCustomDomain = String(process.env.CUSTOM_DOMAIN || '')
  .trim()
  .replace(/^https?:\/\//i, '')
  .replace(/\/.*$/, '')
  .toLowerCase();
const mailDomain = String(process.env.MAIL_DOMAIN || '')
  .trim()
  .replace(/^@+/, '')
  .toLowerCase();
const cronExpr = String(process.env.CRON_SCHEDULE || '*/5 * * * *').trim() || '*/5 * * * *';
const isGitHubActions = Boolean(process.env.GITHUB_ACTIONS);

function maskSecret(val) {
  if (val && isGitHubActions) {
    console.log(`::add-mask::${val}`);
  }
}

maskSecret(cfApiToken);
maskSecret(rawAuthToken);

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  }
}

// Always build the userscript first so CI syntax checks work even before Secrets are configured
execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build.mjs')], { stdio: 'inherit' });

if (!cfApiToken) {
  const guide = [
    '## 👋 欢迎使用 NCF 一键自动部署！当前尚未配置 `CF_API_TOKEN`',
    '',
    '脚本语法构建检查已通过 ✅。如需让 GitHub Actions 自动帮你部署到 Cloudflare，只需 **2 分钟配置 2 个仓库密钥**：',
    '',
    '1. 打开仓库顶部的 **Settings → Secrets and variables → Actions → New repository secret**',
    '2. 添加第 1 个密钥 **`CF_API_TOKEN`**：',
    '   - 打开 [Cloudflare API Tokens 页面](https://dash.cloudflare.com/profile/api-tokens) → 点击 **Create Token**',
    '   - 选择 **Edit Cloudflare Workers（编辑 Cloudflare Workers）** 模板 → 点击 **Use template**',
    '   - （可选但推荐）在 Permissions 点 **+ Add more** 追加：',
    '     - `Account - Workers R2 Storage - Edit`（自动创建图床）',
    '     - `Account - Workers AI - Read`（绑定免费 AI）',
    '     - `Zone - Email Routing Rules - Edit`（自动配置临时邮箱 Catch-All 路由）',
    '   - Account Resources 选 `All accounts`，Zone Resources 选 `All zones` → 点到底部生成并复制 Token',
    '3. 添加第 2 个密钥 **`AUTH_TOKEN`**：',
    '   - 自己随便设一串好记的连接密码（例如 `ncf_my_secret_888`），之后在插件里连接就填它！',
    '4. 回到仓库 **Actions → 一键部署 NCF 到 Cloudflare → Run workflow** 即可全自动完成部署！'
  ].join('\n');
  console.log('\n' + guide + '\n');
  appendStepSummary(guide);
  process.exit(0);
}

const CF_API = 'https://api.cloudflare.com/client/v4';

async function cfFetch(endpoint, options = {}) {
  const resp = await fetch(`${CF_API}${endpoint}`, {
    method: options.method || 'GET',
    headers: Object.assign(
      { Authorization: `Bearer ${cfApiToken}` },
      options.isForm ? {} : { 'Content-Type': 'application/json' },
      options.headers || {}
    ),
    body: options.body
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok && data.success !== false, status: resp.status, data };
}

async function main() {
  console.log('🚀 [NCF Auto-Deploy] 开始全自动部署到 Cloudflare...');

  // 1. Auto-discover Account ID
  let accountId = explicitAccountId;
  let accountName = '';
  if (!accountId) {
    const accRes = await cfFetch('/accounts?page=1&per_page=10');
    if (!accRes.ok || !Array.isArray(accRes.data?.result) || !accRes.data.result.length) {
      const msg = accRes.data?.errors?.[0]?.message || '无法读取 Cloudflare 账号信息，请检查 CF_API_TOKEN 是否使用了「Edit Cloudflare Workers」模板且包含 Account Settings: Read 权限';
      throw new Error(msg);
    }
    accountId = accRes.data.result[0].id;
    accountName = accRes.data.result[0].name || '';
  }
  maskSecret(accountId);
  console.log(`✓ [1/7] 已自动识别 Cloudflare 账号${accountName ? ` (${accountName})` : ''}`);

  // Resolve target Worker name: explicit input -> existing `ncf-worker` -> existing `notion-quick-capture-worker` -> create `ncf-worker`
  let workerName = explicitWorkerName;
  let existingBindings = [];
  if (workerName) {
    const prevSettings = await cfFetch(`/accounts/${accountId}/workers/scripts/${workerName}/settings`);
    if (prevSettings.ok && Array.isArray(prevSettings.data?.result?.bindings)) {
      existingBindings = prevSettings.data.result.bindings;
    }
  } else {
    for (const candidate of ['ncf-worker', 'notion-quick-capture-worker']) {
      const checkSet = await cfFetch(`/accounts/${accountId}/workers/scripts/${candidate}/settings`);
      if (checkSet.ok && Array.isArray(checkSet.data?.result?.bindings)) {
        workerName = candidate;
        existingBindings = checkSet.data.result.bindings;
        break;
      }
    }
    if (!workerName) workerName = 'ncf-worker';
  }
  const prevKv = existingBindings.find((b) => b.name === 'KV' && b.namespace_id);
  const prevR2 = existingBindings.find((b) => b.name === 'R2_BUCKET' && b.bucket_name);
  const prevMailDomain = existingBindings.find((b) => b.name === 'MAIL_DOMAIN' && b.text)?.text || '';
  const prevMailFrom = existingBindings.find((b) => b.name === 'MAIL_FROM' && b.text)?.text || '';
  const prevR2PublicBase = existingBindings.find((b) => b.name === 'R2_PUBLIC_BASE' && b.text)?.text || '';
  const explicitMailFrom = String(process.env.MAIL_FROM || '').trim();
  const explicitR2PublicBase = String(process.env.R2_PUBLIC_BASE || '').trim().replace(/\/+$/, '');

  // 2. Auto-find or create KV Namespace
  let kvId = String(process.env.CF_KV_NAMESPACE_ID || prevKv?.namespace_id || '').trim();
  let kvTitle = prevKv ? '已有绑定 KV' : '';
  if (kvId && prevKv) {
    console.log(`✓ [2/7] 保持 Worker 已绑定的 KV 命名空间`);
  }
  if (!kvId) {
    const kvList = await cfFetch(`/accounts/${accountId}/storage/kv/namespaces?per_page=100`);
    if (!kvList.ok) {
      throw new Error(`无法读取 KV 命名空间（请确认 CF_API_TOKEN 包含 Workers KV Storage: Edit 权限）：${kvList.data?.errors?.[0]?.message || kvList.status}`);
    }
    const existingKv = (kvList.data.result || []).find((ns) => ['ncf-kv', 'ncf_kv', 'nqc-kv', 'nqc_kv'].includes(String(ns.title || '').toLowerCase()));
    if (existingKv) {
      kvId = existingKv.id;
      kvTitle = existingKv.title;
      console.log(`✓ [2/7] 复用已有 KV 命名空间：${kvTitle}`);
    } else {
      const createKv = await cfFetch(`/accounts/${accountId}/storage/kv/namespaces`, {
        method: 'POST',
        body: JSON.stringify({ title: 'ncf-kv' })
      });
      if (!createKv.ok || !createKv.data?.result?.id) {
        throw new Error(`自动创建 KV 命名空间失败：${createKv.data?.errors?.[0]?.message || createKv.status}`);
      }
      kvId = createKv.data.result.id;
      kvTitle = 'ncf-kv';
      console.log('✓ [2/7] 已自动创建 KV 命名空间：ncf-kv');
    }
  }

  const targetCommit = String(process.env.TARGET_COMMIT || '').trim();
  const upstreamCommit = String(process.env.UPSTREAM_COMMIT || '').trim();
  const skipIfSameCommit = process.env.SKIP_IF_SAME_COMMIT === '1';
  let oldReleaseMeta = null;
  try {
    const oldMetaResp = await fetch(`${CF_API}/accounts/${accountId}/storage/kv/namespaces/${kvId}/values/${encodeURIComponent('release:meta')}`, {
      headers: { Authorization: `Bearer ${cfApiToken}` }
    });
    if (oldMetaResp.ok) {
      oldReleaseMeta = JSON.parse(await oldMetaResp.text());
    }
  } catch (_) {}
  if (
    skipIfSameCommit &&
    ((targetCommit && oldReleaseMeta?.commit === targetCommit) ||
      (upstreamCommit && oldReleaseMeta?.upstreamCommit === upstreamCommit))
  ) {
    const matchedSha = (upstreamCommit && oldReleaseMeta?.upstreamCommit === upstreamCommit)
      ? upstreamCommit
      : targetCommit;
    console.log(`✓ 云端 Worker 已处于当前最新提交 (${matchedSha.slice(0, 7)})，跳过重复部署`);
    return;
  }

  // 3. Auto-find or create R2 Bucket (graceful fallback if R2 not enabled on CF account yet)
  let r2BucketName = String(process.env.CF_R2_BUCKET || prevR2?.bucket_name || '').trim();
  let r2Note = '';
  if (r2BucketName && prevR2) {
    console.log(`✓ [3/7] 保持 Worker 已绑定的 R2 存储桶：${r2BucketName}`);
  }
  if (!r2BucketName) {
    const r2List = await cfFetch(`/accounts/${accountId}/r2/buckets`);
    const buckets = Array.isArray(r2List.data?.result?.buckets)
      ? r2List.data.result.buckets
      : (Array.isArray(r2List.data?.result) ? r2List.data.result : null);
    if (r2List.ok && buckets) {
      const existingBucket = buckets.find((b) => ['ncf-images', 'ncf_images', 'nqc-images', 'nqc_images'].includes(String(b.name || '').toLowerCase()));
      if (existingBucket) {
        r2BucketName = existingBucket.name;
        console.log(`✓ [3/7] 复用已有 R2 图床存储桶：${r2BucketName}`);
      } else {
        const createR2 = await cfFetch(`/accounts/${accountId}/r2/buckets`, {
          method: 'POST',
          body: JSON.stringify({ name: 'ncf-images' })
        });
        if (createR2.ok) {
          r2BucketName = 'ncf-images';
          console.log('✓ [3/7] 已自动创建 R2 图床存储桶：ncf-images');
        } else {
          r2Note = `未绑定 R2 图床（原因：${createR2.data?.errors?.[0]?.message || '账号未开通 R2 或 Token 缺少 Workers R2 Storage: Edit 权限'}；其余功能不受影响）`;
          console.warn(`⚠️ [3/7] ${r2Note}`);
        }
      }
    } else {
      r2Note = '未绑定 R2 图床（你的 CF 账号可能尚未在控制台点开 R2 免费存储，或 Token 未勾选 Workers R2 Storage: Edit；其余 AI/邮箱/云同步功能全部可用，后续开通 R2 后重跑一次 Actions 即可自动绑定！）';
      console.warn(`⚠️ [3/7] ${r2Note}`);
    }
  }

  // 4. Discover workers.dev subdomain so we know the public Worker URL
  let workersSubdomain = '';
  const subRes = await cfFetch(`/accounts/${accountId}/workers/subdomain`);
  if (subRes.ok && subRes.data?.result?.subdomain) {
    workersSubdomain = subRes.data.result.subdomain;
  } else {
    // Attempt creating a unique default subdomain if brand-new account has none
    const candidateSub = `ncf-${accountId.slice(0, 8).toLowerCase()}`;
    const createSub = await cfFetch(`/accounts/${accountId}/workers/subdomain`, {
      method: 'PUT',
      body: JSON.stringify({ subdomain: candidateSub })
    });
    if (createSub.ok && createSub.data?.result?.subdomain) {
      workersSubdomain = createSub.data.result.subdomain;
    }
  }

  // Auto-detect already-bound custom domain on this Worker if CUSTOM_DOMAIN wasn't explicitly specified
  let customDomain = explicitCustomDomain;
  let autoDetectedDomain = false;
  if (!customDomain) {
    const domList = await cfFetch(`/accounts/${accountId}/workers/domains`);
    if (domList.ok && Array.isArray(domList.data?.result)) {
      const boundDom = domList.data.result.find((d) => d.service === workerName && d.enabled !== false && d.hostname);
      if (boundDom) {
        customDomain = boundDom.hostname;
        autoDetectedDomain = true;
      }
    }
  }

  const defaultWorkersOrigin = workersSubdomain ? `https://${workerName}.${workersSubdomain}.workers.dev` : '';
  const publicOrigin = customDomain ? `https://${customDomain}` : defaultWorkersOrigin;
  console.log(`✓ [4/7] 目标访问域名：${publicOrigin || `(部署后请在 CF Workers 查看 ${workerName} 地址)`}`);

  // Fetch Zones list once (used for Custom Domain binding & Temp Mail Email Routing Catch-All!)
  const zonesRes = await cfFetch('/zones?per_page=50');
  const allZones = Array.isArray(zonesRes.data?.result) ? zonesRes.data.result : [];
  const matchedCustomZone = customDomain
    ? allZones.find((z) => customDomain === z.name || customDomain.endsWith(`.${z.name}`))
    : null;
  // If user gave a custom domain (e.g. ncf.yourdomain.com) and left mail_domain blank, automatically infer yourdomain.com!
  const effectiveMailDomain = mailDomain || prevMailDomain || (matchedCustomZone?.name || '');

  // 5. Upload Worker script with bindings
  const workerSource = fs.readFileSync(path.join(ROOT, 'cloudflare-worker', 'worker.js'), 'utf8');
  const effectiveAuthToken = rawAuthToken;
  const hasExistingAuthSecret = existingBindings.some((b) => b.name === 'AUTH_TOKEN');

  if (!effectiveAuthToken && !hasExistingAuthSecret) {
    throw new Error('缺少 AUTH_TOKEN 连接密码：请前往 GitHub 仓库 Settings → Secrets and variables → Actions → New repository secret 添加 AUTH_TOKEN（设为你自己的固定连接密码）后再运行部署！');
  }

  const mailDomainChanged = Boolean(
    effectiveMailDomain && prevMailDomain && prevMailDomain.toLowerCase() !== effectiveMailDomain.toLowerCase()
  );
  const effectiveMailFrom = explicitMailFrom
    || (!mailDomainChanged && prevMailFrom ? prevMailFrom : (effectiveMailDomain ? `noreply@${effectiveMailDomain}` : ''));

  const originChangedFromWorkersDefault = Boolean(
    publicOrigin && defaultWorkersOrigin && publicOrigin !== defaultWorkersOrigin && prevR2PublicBase === `${defaultWorkersOrigin}/r2`
  );
  const effectiveR2PublicBase = explicitR2PublicBase
    || (r2BucketName
      ? ((!originChangedFromWorkersDefault && prevR2PublicBase) ? prevR2PublicBase : (publicOrigin ? `${publicOrigin}/r2` : ''))
      : '');

  async function uploadWorker({ includeAi = true } = {}) {
    const bindings = [
      { type: 'kv_namespace', name: 'KV', namespace_id: kvId }
    ];
    if (includeAi) {
      bindings.push({ type: 'ai', name: 'AI' });
    }
    if (r2BucketName) {
      bindings.push({ type: 'r2_bucket', name: 'R2_BUCKET', bucket_name: r2BucketName });
    }
    if (effectiveAuthToken) {
      bindings.push({ type: 'secret_text', name: 'AUTH_TOKEN', text: effectiveAuthToken });
    }
    if (effectiveMailDomain) {
      bindings.push({ type: 'plain_text', name: 'MAIL_DOMAIN', text: effectiveMailDomain });
    }
    if (effectiveMailFrom) {
      bindings.push({ type: 'plain_text', name: 'MAIL_FROM', text: effectiveMailFrom });
    }
    if (effectiveR2PublicBase) {
      bindings.push({ type: 'plain_text', name: 'R2_PUBLIC_BASE', text: effectiveR2PublicBase });
    }

    const metadata = {
      main_module: 'worker.js',
      compatibility_date: '2025-02-01',
      keep_bindings: ['secret_text', 'plain_text', 'vectorize'],
      observability: { enabled: true, head_sampling_rate: 1, traces: { enabled: true } },
      bindings
    };

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
    form.append('worker.js', new Blob([workerSource], { type: 'application/javascript+module' }), 'worker.js');

    return cfFetch(`/accounts/${accountId}/workers/scripts/${workerName}`, {
      method: 'PUT',
      isForm: true,
      body: form
    });
  }

  let aiBound = true;
  let deployRes = await uploadWorker({ includeAi: true });
  if (!deployRes.ok) {
    const errText = JSON.stringify(deployRes.data?.errors || []);
    if (/ai|10021|binding/i.test(errText)) {
      console.warn('⚠️ Token 未包含 Workers AI 绑定权限，正在不带 AI 绑定重试部署...');
      aiBound = false;
      deployRes = await uploadWorker({ includeAi: false });
    }
  }
  if (!deployRes.ok) {
    throw new Error(`部署 Worker 失败：${JSON.stringify(deployRes.data?.errors || deployRes.data)}`);
  }
  console.log(`✓ [5/7] Worker「${workerName}」部署成功！（KV: 已绑定 | R2: ${r2BucketName || '跳过'} | AI: ${aiBound ? '已绑定' : '跳过'}）`);

  // Enable workers.dev subdomain route
  if (workersSubdomain) {
    await cfFetch(`/accounts/${accountId}/workers/scripts/${workerName}/subdomain`, {
      method: 'POST',
      body: JSON.stringify({ enabled: true })
    });
  }

  // Optional: Bind Custom Domain automatically if explicitly requested and Zone is in this CF account!
  let customDomainStatus = '';
  if (customDomain && !autoDetectedDomain) {
    if (matchedCustomZone) {
      const domRes = await cfFetch(`/accounts/${accountId}/workers/domains`, {
        method: 'PUT',
        body: JSON.stringify({
          environment: 'production',
          hostname: customDomain,
          service: workerName,
          zone_id: matchedCustomZone.id
        })
      });
      customDomainStatus = domRes.ok
        ? `✅ 已自动绑定自定义域名 \`https://${customDomain}\``
        : `⚠️ 自定义域名绑定提示：${domRes.data?.errors?.[0]?.message || '请在 CF Worker -> Settings -> Domains 手动添加'}`;
    } else {
      customDomainStatus = `⚠️ 未在当前 CF 账号找到 \`${customDomain}\` 所属主域名（请在 CF Worker -> Settings -> Domains 手动添加，或检查 Token Zone 权限）`;
    }
    console.log(`  ${customDomainStatus}`);
  }

  // Optional: Automatically configure Cloudflare Email Routing Catch-All (`*@effectiveMailDomain` -> Worker)!
  let mailRoutingStatus = '';
  if (effectiveMailDomain) {
    const mailZone = allZones.find((z) => effectiveMailDomain === z.name || effectiveMailDomain.endsWith(`.${z.name}`));
    if (mailZone) {
      const catchAllRes = await cfFetch(`/zones/${mailZone.id}/email/routing/rules/catch_all`, {
        method: 'PUT',
        body: JSON.stringify({
          actions: [{ type: 'worker', value: [workerName] }],
          matchers: [{ type: 'all' }],
          enabled: true,
          name: 'NCF Temp Mail Catch-All'
        })
      });
      if (catchAllRes.ok) {
        mailRoutingStatus = `✅ 临时邮箱已全自动配置：\`*@${effectiveMailDomain}\` Catch-All 已自动指向 Worker「\`${workerName}\`」！`;
        console.log(`  ${mailRoutingStatus}`);
      } else {
        mailRoutingStatus = `📬 已为 Worker 配置邮箱域名 \`@${effectiveMailDomain}\`；因当前 CF_API_TOKEN 未包含 \`Zone - Email Routing Rules - Edit\` 权限，若你更换了 Worker 名称，请在 Cloudflare 域名 \`${mailZone.name} → Email → Email Routing → Routing rules\` 将 Catch-All 目标选为 \`${workerName}\`（或给 CF_API_TOKEN 加上该权限即可全自动绑定）。`;
        console.warn(`  ⚠️ ${mailRoutingStatus}`);
      }
    }
  }

  // 6. Configure Cron Trigger
  const cronRes = await cfFetch(`/accounts/${accountId}/workers/scripts/${workerName}/schedules`, {
    method: 'PUT',
    body: JSON.stringify([{ cron: cronExpr }])
  });
  if (cronRes.ok) {
    console.log(`✓ [6/7] 已自动配置定时任务 Cron Trigger：${cronExpr}`);
  } else {
    console.warn(`⚠️ [6/7] Cron 配置跳过：${cronRes.data?.errors?.[0]?.message || cronRes.status}`);
  }

  // 7. Rewrite updateURL/defaultUpdateOrigin/@connect for this user's own Worker & write directly to CF KV via REST API!
  const reachOrigin = publicOrigin || defaultWorkersOrigin;
  let customUserscript = fs.readFileSync(path.join(ROOT, 'notion-quick-capture.user.js'), 'utf8');
  if (reachOrigin) {
    let reachHost = '';
    try { reachHost = new URL(reachOrigin).hostname; } catch (_) {}
    customUserscript = customUserscript
      .replace(/^(\/\/\s*@updateURL\s+).*$/m, `$1${reachOrigin}/ncf.user.js`)
      .replace(/^(\/\/\s*@downloadURL\s+).*$/m, `$1${reachOrigin}/ncf.user.js`)
      .replace(/defaultUpdateOrigin:\s*'[^']*'/g, `defaultUpdateOrigin: '${reachOrigin}'`);
    if (reachHost && !customUserscript.includes(`@connect      ${reachHost}`)) {
      customUserscript = customUserscript.replace(/(\/\/\s*@connect\s+raw\.githubusercontent\.com)/, `$1\n// @connect      ${reachHost}`);
    }
  }
  const verMatch = /\/\/\s*@version\s+([^\s]+)/.exec(customUserscript);
  const version = verMatch ? verMatch[1].trim() : '1.4.0';
  const sizeBytes = Buffer.byteLength(customUserscript, 'utf8');
  const updatedAt = Date.now();
  let releaseChangelog = `自动构建并发布 NCF v${version}`;
  const updateNoteFile = path.join(ROOT, 'updates', `v${version}.md`);
  if (fs.existsSync(updateNoteFile)) {
    const rawMd = fs.readFileSync(updateNoteFile, 'utf8').trim();
    if (rawMd) releaseChangelog = rawMd;
  }
  const prevHistory = Array.isArray(oldReleaseMeta?.history)
    ? oldReleaseMeta.history.filter((h) => h && h.version !== version)
    : [];
  const metaPayload = {
    version,
    updatedAt,
    ...(targetCommit ? { commit: targetCommit } : {}),
    ...(upstreamCommit ? { upstreamCommit } : {}),
    changelog: releaseChangelog,
    size: sizeBytes,
    history: [{ version, updatedAt, changelog: releaseChangelog, size: sizeBytes }, ...prevHistory].slice(0, 15)
  };

  const putKvRaw = async (key, textVal) => {
    const r = await fetch(`${CF_API}/accounts/${accountId}/storage/kv/namespaces/${kvId}/values/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfApiToken}`,
        'Content-Type': 'text/plain; charset=utf-8'
      },
      body: textVal
    });
    return r.ok;
  };

  const codePutOk = await putKvRaw('release:code', customUserscript);
  const metaPutOk = codePutOk ? await putKvRaw('release:meta', JSON.stringify(metaPayload)) : false;
  if (!codePutOk || !metaPutOk) {
    throw new Error('KV 写入最新油猴脚本 (release:code / release:meta) 失败，请检查 Token Workers KV Storage: Edit 权限');
  }
  console.log(`✓ [7/7] 已通过 Cloudflare KV API 托管最新脚本 NCF v${version}${reachOrigin ? ` (${reachOrigin}/ncf.user.js)` : ''}`);

  const finalOrigin = reachOrigin || 'https://<你的Worker地址>';
  const summaryMd = [
    '## 🎉 NCF 云端服务一键部署成功！',
    '',
    '| 项目 | 状态 / 链接 |',
    '| --- | --- |',
    `| **Worker 地址** | \`${finalOrigin}\` |`,
    `| **新手一键安装与自动连接向导** | 👉 **[点此打开 ${finalOrigin}/setup](${finalOrigin}/setup)** |`,
    `| **一键安装油猴脚本** | [${finalOrigin}/ncf.user.js](${finalOrigin}/ncf.user.js) |`,
    `| **在线查看脚本源码** | [${finalOrigin}/code](${finalOrigin}/code) |`,
    `| **临时邮箱开放 API 文档** | [${finalOrigin}/docs](${finalOrigin}/docs) |`,
    `| **绑定资源状态** | KV (\`${kvTitle || kvId}\`) ✅ · 免费 AI ${aiBound ? '✅' : '⚪'} · R2 图床 ${r2BucketName ? `(\`${r2BucketName}\`) ✅` : '⚪ 未开启'} · 邮箱域名 ${effectiveMailDomain ? `\`@${effectiveMailDomain}\` ✅` : '⚪ 未设置'} · Cron (\`${cronExpr}\`) ✅ |`,
    '',
    customDomainStatus ? `> ${customDomainStatus}\n` : '',
    mailRoutingStatus ? `> ${mailRoutingStatus}\n` : '',
    r2Note ? `> 💡 **图床提示**：${r2Note}\n` : '',
    '### 🐣 接下来只需 2 步（30 秒搞定）：',
    `1. 点击打开你的专属向导页：**[${finalOrigin}/setup](${finalOrigin}/setup)**`,
    '2. 在向导页点击 **「第 1 步：安装 NCF 油猴脚本」**，然后输入你设置的 `AUTH_TOKEN` 点击 **「第 2 步：⚡ 一键自动连接当前浏览器的 NCF 插件」** —— 全套免费 AI、云端设置自动保存与图床/邮箱即刻全部生效！'
  ].filter(Boolean).join('\n');

  appendStepSummary(summaryMd);
  console.log('\n✅ 全部部署流程已完成！新手引导页：' + `${finalOrigin}/setup`);
}

main().catch((err) => {
  console.error('\n❌ 部署失败：', err.message || err);
  appendStepSummary(`## ❌ NCF 自动部署遇到问题\n\n**错误信息**：\`${err.message || err}\`\n\n请检查仓库 \`Settings → Secrets and variables → Actions\` 中的 \`CF_API_TOKEN\` 是否有效，并确认使用了 **Edit Cloudflare Workers** 模板。`);
  process.exit(1);
});
