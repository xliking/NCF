  // ---------------------------------------------------------------------------
  // Cloudflare Ecosystem Integration (#1, #3, #4, #5, #6, #8, #9)
  // ---------------------------------------------------------------------------

  const PERF_VERSION_COOLDOWN_MS = 15 * 60 * 1000;
  const PERF_CLOUD_PULL_COOLDOWN_MS = 5 * 60 * 1000;
  const PERF_MAIL_DOMAIN_CHECK_MS = 30 * 60 * 1000;
  const PERF_MAIL_HOT_WINDOW_MS = 10 * 60 * 1000;
  const PERF_MAIL_ADDR_SYNC_MS = 5 * 60 * 1000;

  function readPerfState() {
    const raw = storage.get(APP.perfKey, null);
    return raw && typeof raw === 'object' ? raw : {};
  }

  function patchPerfState(patch) {
    if (!patch || typeof patch !== 'object') return;
    const next = Object.assign({}, readPerfState(), patch);
    storage.set(APP.perfKey, next);
  }

  function markTempMailActiveWindow(durationMs = PERF_MAIL_HOT_WINDOW_MS) {
    patchPerfState({ mailBoostUntil: Date.now() + durationMs });
  }

  function normalizeWorkerBase(url) {
    const raw = String(url || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    try {
      const parsed = new URL(raw);
      return /^https?:$/.test(parsed.protocol) ? `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}` : '';
    } catch (_) {
      return '';
    }
  }

  function parseCFQuickConnectString(raw) {
    const str = String(raw || '').trim();
    if (!str) return null;
    if (/^ncf:\/\/connect\b/i.test(str)) {
      try {
        const qIndex = str.indexOf('?');
        const params = new URLSearchParams(qIndex >= 0 ? str.slice(qIndex + 1) : '');
        const workerUrl = normalizeWorkerBase(params.get('url') || '');
        const workerToken = String(params.get('token') || '').trim();
        if (workerUrl && workerToken) return { workerUrl, workerToken };
      } catch (_) {}
    }
    return null;
  }

  function renderBeginnerActionsGuideHTML() {
    return `
      <details style="margin-top:8px;padding:9px 11px;border-radius:10px;border:1px dashed var(--line-strong);background:var(--card-2);font-size:11.5px;line-height:1.62;color:var(--ink-2)">
        <summary style="cursor:pointer;font-weight:650;color:var(--accent-strong);user-select:none">⚡ 如何通过 GitHub Actions 3 分钟全自动部署？</summary>
        <ol style="margin:8px 0 4px 18px;padding:0;display:flex;flex-direction:column;gap:5px">
          <li>打开仓库 <a href="${APP.repoUrl}" target="_blank" rel="noopener" style="color:var(--accent-strong);font-weight:600">GitHub 主页</a> 点击右上角 <b>Fork</b> 到你的账号。</li>
          <li>在仓库打开 <b>Settings → Secrets and variables → Actions → New repository secret</b>，添加 2 个密钥：
            <div style="margin-top:3px">• <code>CF_API_TOKEN</code>：打开 <a href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener" style="color:var(--accent-strong)">Cloudflare API Tokens</a> → <b>Create Token</b> → 选 <b>Edit Cloudflare Workers</b> 模板（推荐追加 R2 Storage: Edit 与 Workers AI: Read）生成复制（自动识别账号并创建 KV / R2）</div>
            <div>• <code>AUTH_TOKEN</code>：自定义一串访问密码（如 <code>ncf_888888</code>）。</div>
          </li>
          <li>打开仓库顶部 <b>▶ Actions</b> → 选择左侧 <b>一键部署 NCF 到 Cloudflare</b> → 点击 <b>Run workflow</b>！完成后打开生成的 <code>/setup</code> 引导页即可<strong>一键自动连接本插件</strong>（也支持把 <code>ncf://connect?...</code> 口令直接粘贴到上方地址框）。</li>
        </ol>
      </details>
    `;
  }

  function cfWorkerReady() {
    const cf = state.config?.cf || {};
    return Boolean(normalizeWorkerBase(cf.workerUrl) && String(cf.workerToken || '').trim());
  }

  function cfWorkerRequest(method, path, body, options = {}) {
    const cf = state.config?.cf || {};
    const base = normalizeWorkerBase(options.workerUrl || cf.workerUrl);
    const token = String(options.workerToken ?? cf.workerToken ?? '').trim();
    if (!base || !token) {
      return Promise.reject(new Error(L('请先在「设置 → Cloudflare 云端增强」填写 Worker 地址与访问密钥', 'Configure CF Worker URL & token in Settings first')));
    }
    const url = `${base}${path.startsWith('/') ? path : `/${path}`}`;
    const isBinary = body instanceof ArrayBuffer || body instanceof Uint8Array || (typeof Blob !== 'undefined' && body instanceof Blob) || (typeof FormData !== 'undefined' && body instanceof FormData);
    const headers = Object.assign({
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    }, isBinary ? {} : { 'Content-Type': 'application/json' }, options.headers || {});

    const payload = body === undefined ? undefined : (isBinary ? body : JSON.stringify(body));

    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: method.toUpperCase(),
          url,
          headers,
          data: payload,
          timeout: options.timeout || 30000,
          onload(resp) {
            let json = {};
            try {
              json = resp.responseText ? JSON.parse(resp.responseText) : {};
            } catch (_) {}
            if (resp.status >= 200 && resp.status < 300 && json.ok !== false) {
              resolve(json);
            } else {
              reject(new Error(json.error || `CF Worker HTTP ${resp.status}`));
            }
          },
          onerror: () => reject(new Error(L('连接 Cloudflare Worker 失败，请检查地址与网络', 'Failed to reach CF Worker'))),
          ontimeout: () => reject(new Error(L('连接 Cloudflare Worker 超时', 'CF Worker request timed out')))
        });
        return;
      }
      fetch(url, { method: method.toUpperCase(), headers, body: payload })
        .then(async (resp) => {
          const json = await resp.json().catch(() => ({}));
          if (resp.ok && json.ok !== false) resolve(json);
          else reject(new Error(json.error || `CF Worker HTTP ${resp.status}`));
        })
        .catch((err) => reject(new Error(err.message || 'CF Worker fetch error')));
    });
  }

  // [#1] Apply Cloudflare Free Workers AI 1-click Preset
  function applyCFWorkersAIPreset() {
    const container = ui.subview?.querySelector('.cf-preset-box');
    if (!container || !state.ai.draft) return;
    const accountId = String(container.querySelector('.cf-preset-account')?.value || '').trim();
    const apiToken = String(container.querySelector('.cf-preset-token')?.value || '').trim();
    const model = String(container.querySelector('.cf-preset-model')?.value || '@cf/meta/llama-3.3-70b-instruct-fp8-fast').trim();

    // If user already connected their CF Companion Worker and left Account ID/Token blank,
    // save the selected free model directly on `state.config.cf` and keep custom fields blank
    // so `aiConfigOf` dynamically routes through `/api/ai/v1` with SSE streaming!
    if ((!accountId || !apiToken) && cfWorkerReady()) {
      const cfModelPatch = state.ai.configKind === 'translate'
        ? { translateAiModel: model, translateModelCustomized: true }
        : { aiModel: model };
      saveConfig({ cf: Object.assign({}, state.config.cf, cfModelPatch) });
      if (state.ai.configKind === 'translate' && typeof selectionTranslationCache !== 'undefined') {
        selectionTranslationCache.clear();
      }
      state.ai.draft.baseUrl = '';
      state.ai.draft.apiKey = '';
      state.ai.draft.model = '';
      if (state.ai.configKind === 'translate') state.ai.draft.priority = 'model';
      state.ai.formError = '';
      renderAIModelForm({ preserveScroll: true });
      toast(L(`已切换 Cloudflare 免费模型：${shortCFModelLabel(model)}（无需手动填写密钥，已立即生效）`, 'Switched Cloudflare free AI model!'), { type: 'success' });
      return;
    }

    if (!accountId || !apiToken) {
      toast(L('请填写 Cloudflare Account ID 和 API Token（或先连接 CF Worker 免填直连）', 'Enter Cloudflare Account ID and API Token'), { type: 'error' });
      return;
    }

    const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`;
    const manualCfPatch = state.ai.configKind === 'translate'
      ? { accountId, apiToken, translateAiModel: model, translateModelCustomized: true }
      : { accountId, apiToken, aiModel: model };
    saveConfig({
      cf: Object.assign({}, state.config.cf, manualCfPatch)
    });

    state.ai.draft.baseUrl = baseUrl;
    state.ai.draft.apiKey = apiToken;
    state.ai.draft.model = model;
    if (state.ai.configKind === 'translate') {
      state.ai.draft.priority = 'model';
    }
    state.ai.formError = '';
    renderAIModelForm({ preserveScroll: true });
    toast(L('已填入 Cloudflare 免费 AI 配置，点击右下角「保存」生效', 'Cloudflare AI preset applied. Click Save to finish.'), { type: 'success' });
  }

  // [#3] Upload Image to CF R2 & R2 Image Host Gallery Manager (with Smart WebP Compression)
  async function maybeCompressImageToWebp(file) {
    if (!file || state.config.cf?.r2CompressWebp === false) return file;
    const mime = String(file.type || '').toLowerCase();
    // Skip GIF (animated), SVG (vector), WebP (already compressed), non-images, or tiny files < 24KB
    if (!/^image\/(png|jpe?g|bmp)$/i.test(mime) || (file.size && file.size < 24 * 1024)) {
      return file;
    }
    if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return file;
    try {
      const compressTask = (async () => {
        let bitmap = null;
        let imgEl = null;
        let objUrl = '';
        try {
          if (typeof createImageBitmap === 'function') {
            bitmap = await createImageBitmap(file);
          } else {
            objUrl = URL.createObjectURL(file);
            imgEl = await new Promise((resolve, reject) => {
              const img = new Image();
              img.onload = () => resolve(img);
              img.onerror = reject;
              img.src = objUrl;
            });
          }
          const srcW = bitmap ? bitmap.width : imgEl.naturalWidth;
          const srcH = bitmap ? bitmap.height : imgEl.naturalHeight;
          if (!srcW || !srcH) return file;
          const maxEdge = 4096;
          const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
          const outW = Math.max(1, Math.round(srcW * scale));
          const outH = Math.max(1, Math.round(srcH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return file;
          ctx.drawImage(bitmap || imgEl, 0, 0, outW, outH);
          const webpBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
          if (!webpBlob || webpBlob.type !== 'image/webp' || webpBlob.size >= file.size * 0.95) {
            return file;
          }
          const baseName = String(file.name || `image-${Date.now()}`).replace(/\.(png|jpe?g|bmp)$/i, '');
          return new File([webpBlob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
        } finally {
          try { bitmap?.close?.(); } catch (_) {}
          if (objUrl) {
            try { URL.revokeObjectURL(objUrl); } catch (_) {}
          }
        }
      })();
      const timeoutTask = new Promise((resolve) => setTimeout(() => resolve(file), 3500));
      return await Promise.race([compressTask, timeoutTask]);
    } catch (_) {
      return file;
    }
  }

  async function uploadFileToCFR2(rawFile) {
    if (!rawFile) throw new Error(L('没有可上传的图片文件', 'No image file selected'));
    const file = await maybeCompressImageToWebp(rawFile);
    const safeName = String(file.name || `image-${Date.now()}.png`).replace(/[\r\n"]/g, '_');
    const contentType = file.type || 'image/png';
    const bytes = typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file;
    const blobBody = typeof Blob !== 'undefined' && !(bytes instanceof Blob) ? new Blob([bytes], { type: contentType }) : bytes;
    const res = await cfWorkerRequest('POST', '/api/r2/upload', blobBody, {
      timeout: 60000,
      headers: {
        'Content-Type': contentType,
        'X-NQC-Content-Type': contentType,
        'X-NQC-Filename': encodeURIComponent(safeName)
      }
    });
    if (!res?.url) throw new Error(L('R2 图床未返回外链地址', 'R2 did not return an image URL'));
    const customBase = String(state.config.cf?.r2PublicBase || '').trim().replace(/\/+$/, '');
    const finalUrl = customBase && res.key ? `${customBase}/${res.key}` : res.url;
    const cleanName = String(res.name || safeName).trim();
    const md = `![${cleanName.replace(/[\[\]]/g, '')}](${finalUrl})`;
    const item = {
      key: res.key || '',
      name: cleanName,
      size: Number(res.size ?? file.size ?? 0),
      contentType: res.contentType || contentType,
      uploadedAt: Number(res.uploadedAt) || Date.now(),
      url: finalUrl,
      markdown: md
    };
    if (item.key) {
      state.cfRuntime.r2Items = [
        item,
        ...(state.cfRuntime.r2Items || []).filter((x) => x.key !== item.key)
      ];
    }
    return item;
  }

  async function loadR2GalleryItems(options = {}) {
    if (!cfWorkerReady() || state.cfRuntime.r2Busy) return;
    state.cfRuntime.r2Busy = true;
    if (!options.silent && state.view === 'settings' && state.settingsPage === 'cf-r2-gallery') {
      refreshSettingsView();
    }
    let didUpdate = false;
    try {
      const res = await cfWorkerRequest('GET', '/api/r2/list');
      const customBase = String(state.config.cf?.r2PublicBase || '').trim().replace(/\/+$/, '');
      const list = Array.isArray(res.items) ? res.items.map((it) => {
        const finalUrl = customBase && it.key ? `${customBase}/${it.key}` : it.url;
        const name = String(it.name || it.key?.split('/').pop() || 'image').trim();
        return Object.assign({}, it, {
          name,
          url: finalUrl,
          markdown: `![${name.replace(/[\[\]]/g, '')}](${finalUrl})`
        });
      }) : [];
      state.cfRuntime.r2Items = list;
      state.cfRuntime.r2Loaded = true;
      didUpdate = true;
      if (
        !list.length
        || (state.cfRuntime.lastR2Key && !list.some((x) => x.key === state.cfRuntime.lastR2Key))
        || (state.cfRuntime.lastR2Url && !list.some((x) => x.url === state.cfRuntime.lastR2Url))
      ) {
        state.cfRuntime.lastR2Key = '';
        state.cfRuntime.lastR2Url = '';
        state.cfRuntime.lastR2Markdown = '';
      }
    } catch (err) {
      if (!options.silent) {
        toast(err.message || L('加载图床列表失败', 'Failed to load R2 gallery'), { type: 'error' });
      }
    } finally {
      state.cfRuntime.r2Busy = false;
      if (state.view === 'settings' && state.settingsPage === 'cf-r2-gallery' && (!options.silent || didUpdate)) {
        refreshSettingsView();
      }
      if (didUpdate && state.tab === 'tools' && state.view === 'main') {
        renderToolsPane();
      }
    }
  }

  function getSortedFilteredR2Items() {
    const query = String(state.cfRuntime.r2Search || '').trim().toLowerCase();
    const sortBy = state.config.cf?.r2SortBy || 'time-desc';
    let list = Array.isArray(state.cfRuntime.r2Items) ? state.cfRuntime.r2Items.slice() : [];
    if (query) {
      list = list.filter((it) => (
        String(it.name || '').toLowerCase().includes(query)
        || String(it.key || '').toLowerCase().includes(query)
      ));
    }
    const cmpName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true, sensitivity: 'base' });
    if (sortBy === 'time-asc') list.sort((a, b) => (a.uploadedAt || 0) - (b.uploadedAt || 0));
    else if (sortBy === 'name-asc') list.sort(cmpName);
    else if (sortBy === 'name-desc') list.sort((a, b) => cmpName(b, a));
    else if (sortBy === 'size-desc') list.sort((a, b) => (b.size || 0) - (a.size || 0));
    else if (sortBy === 'size-asc') list.sort((a, b) => (a.size || 0) - (b.size || 0));
    else list.sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0));
    return list;
  }

  function openRenameR2ItemDialog(key) {
    const item = (state.cfRuntime.r2Items || []).find((x) => x.key === key);
    if (!item) return;
    showDialog({
      type: 'custom-html',
      keepOpenOnConfirm: true,
      title: L('编辑图床图片名称', 'Rename Image'),
      confirmLabel: L('保存名称', 'Save'),
      html: `
        <div class="settings-form-field">
          <label>${L('显示名称（复制 Markdown 时自动作为图片说明，原外链地址保持不变）', 'Display name (used in Markdown alt text; URL stays unchanged)')}</label>
          <input class="r2-rename-input blocklist-input" type="text" maxlength="120" value="${escapeAttr(item.name || '')}" placeholder="输入新的图片名称…" />
        </div>
      `,
      async onConfirm() {
        const nextName = String(ui.dialogCard?.querySelector('.r2-rename-input')?.value || '').trim();
        if (!nextName) {
          toast(L('图片名称不能为空', 'Name cannot be empty'), { type: 'error' });
          return;
        }
        try {
          const res = await cfWorkerRequest('PATCH', '/api/r2/item', { key: item.key, name: nextName });
          const updatedMd = `![${nextName.replace(/[\[\]]/g, '')}](${item.url})`;
          const hasCustomBase = Boolean(String(state.config.cf?.r2PublicBase || '').trim());
          const finalMd = hasCustomBase ? updatedMd : (res.markdown || updatedMd);
          state.cfRuntime.r2Items = (state.cfRuntime.r2Items || []).map((x) => (
            x.key === item.key ? Object.assign({}, x, { name: nextName, markdown: finalMd }) : x
          ));
          if (state.cfRuntime.lastR2Key === item.key || (item.url && String(state.cfRuntime.lastR2Markdown || '').includes(item.url))) {
            state.cfRuntime.lastR2Markdown = finalMd;
          }
          closeDialog();
          if (state.view === 'settings' && state.settingsPage === 'cf-r2-gallery') refreshSettingsView();
          if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
          toast(L('图片名称已更新', 'Image renamed'), { type: 'success' });
        } catch (err) {
          toast(err.message || L('修改名称失败', 'Rename failed'), { type: 'error' });
        }
      }
    });
  }

  function confirmDeleteR2Item(key) {
    const item = (state.cfRuntime.r2Items || []).find((x) => x.key === key);
    if (!item) return;
    showDialog({
      type: 'confirm',
      icon: 'trash',
      title: L('从 Cloudflare R2 真实删除？', 'Permanently delete from CF R2?'),
      copy: L(`确定要删除图片「${item.name}」吗？确认后将直接从你的 Cloudflare R2 存储桶与 KV 元数据中彻底物理删除，释放云端空间，原外链立即失效且不可恢复。`, `Permanently delete "${item.name}" from your Cloudflare R2 bucket and KV metadata? Its external URL will immediately 404.`),
      confirmLabel: L('确认真实删除', 'Delete permanently'),
      danger: true,
      async onConfirm() {
        try {
          await cfWorkerRequest('DELETE', `/api/r2/item?key=${encodeURIComponent(item.key)}`);
          state.cfRuntime.r2Items = (state.cfRuntime.r2Items || []).filter((x) => x.key !== item.key);
          if (
            !state.cfRuntime.r2Items.length
            || state.cfRuntime.lastR2Key === item.key
            || (item.url && String(state.cfRuntime.lastR2Markdown || '').includes(item.url))
            || (item.key && String(state.cfRuntime.lastR2Markdown || '').includes(item.key))
          ) {
            state.cfRuntime.lastR2Key = '';
            state.cfRuntime.lastR2Url = '';
            state.cfRuntime.lastR2Markdown = '';
          }
          if (state.view === 'settings' && state.settingsPage === 'cf-r2-gallery') refreshSettingsView();
          if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
          toast(L('已从 Cloudflare R2 存储桶彻底物理删除', 'Permanently deleted from Cloudflare R2'), { type: 'success' });
        } catch (err) {
          toast(err.message || L('删除图片失败', 'Delete failed'), { type: 'error' });
        }
      }
    });
  }

  function previewR2GalleryImage(key) {
    const list = getSortedFilteredR2Items();
    const idx = list.findIndex((x) => x.key === key);
    if (idx < 0) return;
    openLightbox(list.map((x) => x.url), idx, list[idx].name || '图床预览');
  }

  async function uploadComposerImageToR2AndCopyMd() {
    const file = state.composer.file;
    if (!file) {
      toast(L('请先粘贴或选择一张图片', 'Attach an image first'), { type: 'error' });
      return;
    }
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 与 R2 图床', 'Configure CF Worker & R2 first'), {
        type: 'error',
        actionLabel: L('去设置', 'Settings'),
        onAction: () => openCFSettingsPage('cf-core')
      });
      return;
    }
    const btn = ui.imageR2MdBtn;
    if (btn) btn.disabled = true;
    try {
      const uploaded = await uploadFileToCFR2(file);
      state.cfRuntime.lastR2Key = uploaded.key || '';
      state.cfRuntime.lastR2Url = uploaded.url;
      state.cfRuntime.lastR2Markdown = uploaded.markdown;
      await copyText(uploaded.markdown);
      toast(L('已上传 CF R2 并复制 Markdown 外链', 'Uploaded to CF R2 & copied Markdown link'), {
        type: 'success',
        actionLabel: L('打开原图', 'Open'),
        onAction: () => openExternal(uploaded.url)
      });
    } catch (err) {
      toast(err.message || L('上传 CF R2 失败', 'R2 upload failed'), { type: 'error' });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // [#4] CF Temp Mail Multi-Address Manager, Inbox, HTML Detail Transpiler & OTP Poller
  let tempMailPollTimer = 0;
  const clientBootAt = Date.now();
  const mailInboxSeeded = {};

  function getSavedMailAddresses() {
    const cf = state.config?.cf || {};
    const raw = Array.isArray(cf.mailAddresses) ? cf.mailAddresses : [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const address = String(typeof item === 'string' ? item : item?.address || '').trim().toLowerCase();
      if (!address || !address.includes('@') || seen.has(address)) continue;
      seen.add(address);
      out.push({ address, createdAt: Number(item?.createdAt) || 0 });
    }
    const active = String(cf.mailActiveAddress || '').trim().toLowerCase();
    if (active && active.includes('@') && !seen.has(active)) {
      out.unshift({ address: active, createdAt: 0 });
    }
    return out;
  }

  function decodeHtmlEntitiesClient(input) {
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

  function hasEmailHtml(msg) {
    if (!msg) return false;
    if (msg.html && String(msg.html).trim()) return true;
    return /<\s*(?:!doctype|html|body|table|tr|td|div|p|br|span|a|img|h[1-6]|ul|ol|li|strong|b|em|blockquote)\b/i.test(String(msg.text || ''));
  }

  function getDecodedEmailPlainText(msg) {
    if (!msg) return '';
    const rawText = String(msg.text || '');
    if (rawText && !/<\s*(?:!doctype|html|body|table|div|p)\b/i.test(rawText)) {
      return decodeHtmlEntitiesClient(rawText).trim();
    }
    const htmlSource = String(msg.html || rawText || '')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<head[\s\S]*?<\/head>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');
    return decodeHtmlEntitiesClient(htmlSource)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function sanitizeAndTranspileEmailHtml(rawHtml) {
    const input = String(rawHtml || '').trim();
    if (!input) return '';

    if (typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(input, 'text/html');
        const body = doc.body;
        if (body) {
          body.querySelectorAll(
            'script, style, head, meta, link, iframe, frame, frameset, object, embed, applet, form, input, textarea, select, button, noscript, base, svg, math, area, map, video, audio, source'
          ).forEach((el) => el.remove());
          body.querySelectorAll('*').forEach((el) => {
            const tag = String(el.tagName || '').toUpperCase();
            for (const attr of Array.from(el.attributes)) {
              const name = attr.name.toLowerCase();
              const val = String(attr.value || '').trim();
              if (
                name.startsWith('on')
                || name === 'srcdoc'
                || name === 'formaction'
                || name === 'xlink:href'
                || name === 'ping'
              ) {
                el.removeAttribute(attr.name);
                continue;
              }
              if ((name === 'src' || name === 'poster' || name === 'background' || name === 'action' || name === 'data') && tag !== 'IMG') {
                el.removeAttribute(attr.name);
                continue;
              }
              if (name === 'width') {
                const num = parseInt(val, 10);
                if (num > 320 && /^(TABLE|TD|TH|DIV|SECTION|IMG)$/.test(tag)) {
                  el.removeAttribute(attr.name);
                }
              }
              if (name === 'style') {
                const cleanedStyle = val
                  .replace(/expression\s*\([^)]*\)/gi, '')
                  .replace(/url\s*\([^)]*\)/gi, '')
                  .replace(/javascript\s*:/gi, '')
                  .replace(/-moz-binding\s*:[^;]*/gi, '')
                  .replace(/behavior\s*:[^;]*/gi, '')
                  .replace(/position\s*:\s*(?:fixed|absolute|sticky)/gi, 'position:static')
                  .replace(/(?:min-)?width\s*:\s*([3-9]\d{2}|\d{4,})px/gi, 'max-width:100%');
                el.setAttribute('style', cleanedStyle);
              }
            }
            if (el.hasAttribute('xlink:href')) {
              el.removeAttribute('xlink:href');
            }
            if (el.hasAttribute('href')) {
              const href = String(el.getAttribute('href') || '').trim();
              if (/^(?:https?:|mailto:)/i.test(href)) {
                el.setAttribute('target', '_blank');
                el.setAttribute('rel', 'noopener noreferrer');
              } else {
                el.removeAttribute('href');
              }
            }
            if (tag === 'IMG') {
              const src = String(el.getAttribute('src') || '').trim();
              if (el.hasAttribute('srcset')) el.removeAttribute('srcset');
              const w = el.getAttribute('width');
              const h = el.getAttribute('height');
              if ((w === '1' && h === '1') || !/^(?:https?:|data:image\/)/i.test(src)) {
                el.remove();
              } else {
                el.setAttribute('loading', 'lazy');
                el.setAttribute('referrerpolicy', 'no-referrer');
              }
            }
          });
          return body.innerHTML.trim();
        }
      } catch (_) {}
    }

    const fallbackText = typeof stripHtmlToTextClient === 'function'
      ? stripHtmlToTextClient(input)
      : getDecodedEmailPlainText({ html: input });
    return `<pre style="white-space:pre-wrap;word-break:break-word;margin:0;font-family:inherit">${escapeHTML(fallbackText || input)}</pre>`;
  }

  function getSavedMailDomains() {
    const cf = state.config?.cf || CF_DEFAULTS;
    const primary = sanitizeMailDomain(cf.mailDomain);
    const list = Array.isArray(cf.mailDomains) ? cf.mailDomains.map(sanitizeMailDomain) : [];
    return [...new Set([...(primary ? [primary] : []), ...list].filter(Boolean))].slice(0, 30);
  }

  async function syncWorkerMailConfig(defaultDomain, domains) {
    if (!cfWorkerReady()) return;
    try {
      await cfWorkerRequest('PUT', '/api/mail/config', {
        defaultDomain: sanitizeMailDomain(defaultDomain),
        domains: Array.isArray(domains) ? domains.map(sanitizeMailDomain).filter(Boolean) : []
      });
    } catch (_) {}
  }

  function setDefaultMailDomain(rawDomain, options = {}) {
    const rawTrimmed = String(rawDomain || '').trim();
    if (!rawTrimmed && options.allowEmpty) {
      const restDomains = getSavedMailDomains().filter((d) => d !== sanitizeMailDomain(state.config.cf?.mailDomain));
      const nextCf = Object.assign({}, state.config.cf, {
        mailDomain: '',
        mailDomains: restDomains
      });
      saveConfig({ cf: nextCf }, { allowClearVault: true });
      syncWorkerMailConfig('', restDomains);
      if (state.config.token && typeof syncCFConfigToNotion === 'function') {
        syncCFConfigToNotion({ silent: true });
      }
      if (!options.silent) {
        toast(L('已清空默认邮箱域名', 'Cleared default email domain'), { type: 'success' });
      }
      return true;
    }
    const domain = sanitizeMailDomain(rawTrimmed);
    if (!domain) {
      if (!options.silent) {
        toast(L('请输入有效的邮箱域名，例如 example.com', 'Enter a valid email domain, e.g. example.com'), { type: 'error' });
      }
      return false;
    }
    const nextDomains = [...new Set([domain, ...getSavedMailDomains()])].slice(0, 30);
    saveConfig({
      cf: Object.assign({}, state.config.cf, {
        mailDomain: domain,
        mailDomains: nextDomains
      })
    });
    syncWorkerMailConfig(domain, nextDomains);
    if (state.config.token && typeof syncCFConfigToNotion === 'function') {
      syncCFConfigToNotion({ silent: true });
    }
    if (!options.silent) {
      toast(L(`默认邮箱域名已设为 @${domain}`, `Default email domain set to @${domain}`), { type: 'success' });
    }
    return true;
  }

  function removeSavedMailDomain(rawDomain) {
    const target = sanitizeMailDomain(rawDomain);
    if (!target) return;
    const prevDefault = sanitizeMailDomain(state.config.cf?.mailDomain);
    const nextDomains = getSavedMailDomains().filter((d) => d !== target);
    const nextDefault = prevDefault === target ? (nextDomains[0] || '') : prevDefault;
    saveConfig({
      cf: Object.assign({}, state.config.cf, {
        mailDomain: nextDefault,
        mailDomains: nextDomains
      })
    }, { allowClearVault: !nextDefault });
    syncWorkerMailConfig(nextDefault, nextDomains);
    if (state.config.token && typeof syncCFConfigToNotion === 'function') {
      syncCFConfigToNotion({ silent: true });
    }
    toast(
      nextDefault
        ? L(`已移除 @${target}（当前默认：@${nextDefault}）`, `Removed @${target} (default: @${nextDefault})`)
        : L(`已移除 @${target}`, `Removed @${target}`),
      { type: 'success' }
    );
  }

  function openTempMailView() {
    if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
    openCFSettingsPage('cf-mail');
  }

  async function syncTempMailAddresses(options = {}) {
    if (!cfWorkerReady() || state.cfRuntime.mailAddrBusy) return;
    if (options.silent && !options.force) {
      const lastSyncAt = Number(readPerfState().lastMailAddrSyncAt || 0);
      if (Date.now() - lastSyncAt < PERF_MAIL_ADDR_SYNC_MS) return;
    }
    state.cfRuntime.mailAddrBusy = true;
    patchPerfState({ lastMailAddrSyncAt: Date.now() });
    if (!options.silent) {
      state.cfRuntime.mailBusy = true;
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    }
    let didUpdate = false;
    try {
      const res = await cfWorkerRequest('GET', '/api/mail/addresses');
      const remoteList = Array.isArray(res.addresses) ? res.addresses : [];
      const localList = getSavedMailAddresses();
      const now = Date.now();
      const map = new Map();
      const nextCounts = {};
      for (const item of remoteList) {
        const addr = String(item?.address || '').trim().toLowerCase();
        if (!addr) continue;
        map.set(addr, { address: addr, createdAt: Number(item.createdAt) || now });
        nextCounts[addr] = {
          count: Number(item.count) || 0,
          latestSubject: item.latestSubject || '',
          latestCode: item.latestCode || '',
          latestAt: Number(item.latestAt) || 0
        };
      }
      for (const item of localList) {
        if (!map.has(item.address) && now - Number(item.createdAt || 0) < 15000) {
          map.set(item.address, item);
          if (state.cfRuntime.mailCounts[item.address]) {
            nextCounts[item.address] = state.cfRuntime.mailCounts[item.address];
          }
        }
      }
      state.cfRuntime.mailCounts = nextCounts;
      const merged = Array.from(map.values()).slice(0, 100);
      const prevActive = String(state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
      const active = (prevActive && map.has(prevActive)) ? prevActive : (merged[0]?.address || '');
      const prevAddrs = Array.isArray(state.config.cf?.mailAddresses) ? state.config.cf.mailAddresses : [];
      const changed = active !== prevActive
        || merged.length !== prevAddrs.length
        || merged.some((m, i) => m.address !== String(prevAddrs[i]?.address || prevAddrs[i] || '').toLowerCase());
      if (changed) {
        saveConfig({
          cf: Object.assign({}, state.config.cf, {
            mailAddresses: merged,
            mailActiveAddress: active
          })
        }, { fromCloudSync: true });
      }
      state.cfRuntime.mailAddrsLoaded = true;
      didUpdate = true;
    } catch (_) {
      // Ignore if older worker or transient failure
    } finally {
      state.cfRuntime.mailAddrBusy = false;
      if (!options.silent) {
        state.cfRuntime.mailBusy = false;
      }
      if (state.view === 'settings' && state.settingsPage === 'cf-mail' && (!options.silent || didUpdate)) {
        refreshSettingsView();
      }
      if (didUpdate && state.tab === 'tools' && state.view === 'main') {
        renderToolsPane();
      }
    }
  }

  async function generateTempEmail() {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 地址与密钥', 'Configure CF Worker first'), {
        type: 'error',
        actionLabel: L('去配置', 'Setup'),
        onAction: () => openCFSettingsPage('cf-core')
      });
      return;
    }
    const domainInput = ui.subview?.querySelector('.cf-mail-domain-input');
    const prefixInput = ui.subview?.querySelector('.cf-mail-prefix-input');
    const typedRaw = String(domainInput?.value ?? state.config.cf?.mailDomain ?? '').trim();
    const domain = sanitizeMailDomain(typedRaw) || String(typedRaw).replace(/^@+/, '');
    const prefix = String(prefixInput?.value || '').trim();
    state.cfRuntime.mailBusy = true;
    if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    try {
      const res = await cfWorkerRequest('POST', '/api/mail/address', { domain, prefix });
      const address = String(res.address || '').trim().toLowerCase();
      const actualDom = sanitizeMailDomain(address.split('@')[1] || domain);
      mailInboxSeeded[address] = true;
      const prevList = getSavedMailAddresses().filter((item) => item.address !== address);
      const nextAddresses = [{ address, createdAt: Date.now() }, ...prevList].slice(0, 100);
      state.cfRuntime.mailCounts[address] = state.cfRuntime.mailCounts[address] || { count: 0, latestSubject: '', latestCode: '', latestAt: 0 };
      const existingDefault = sanitizeMailDomain(state.config.cf?.mailDomain);
      const nextDefault = existingDefault || actualDom || '';
      const nextDomains = [...new Set([
        ...(nextDefault ? [nextDefault] : []),
        ...getSavedMailDomains(),
        ...(actualDom ? [actualDom] : [])
      ])].slice(0, 30);
      saveConfig({
        cf: Object.assign({}, state.config.cf, {
          mailDomain: nextDefault,
          mailDomains: nextDomains,
          mailActiveAddress: address,
          mailAddresses: nextAddresses
        })
      });
      await copyText(address);
      markTempMailActiveWindow();
      startTempMailAutoPoll();
      toast(L(`已生成并复制临时邮箱：${address}`, `Generated & copied: ${address}`), { type: 'success' });
    } catch (err) {
      toast(err.message || L('生成临时邮箱失败', 'Failed to generate temp email'), { type: 'error' });
    } finally {
      state.cfRuntime.mailBusy = false;
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
    }
  }

  async function deleteTempEmailAddress(address) {
    const target = String(address || '').trim().toLowerCase();
    if (!target) return;
    const nextAddresses = getSavedMailAddresses().filter((item) => item.address !== target);
    const nextActive = state.config.cf?.mailActiveAddress === target
      ? (nextAddresses[0]?.address || '')
      : (state.config.cf?.mailActiveAddress || '');
    delete state.cfRuntime.mailCounts[target];
    delete mailInboxSeeded[target];
    if (state.cfRuntime.mailInboxAddress === target) {
      state.cfRuntime.mailInboxAddress = '';
      state.cfRuntime.mailMessages = [];
      state.cfRuntime.mailTotal = 0;
      state.cfRuntime.mailTotalPages = 1;
      state.cfRuntime.mailPage = 1;
    }
    saveConfig({
      cf: Object.assign({}, state.config.cf, {
        mailAddresses: nextAddresses,
        mailActiveAddress: nextActive
      })
    });
    if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
    startTempMailAutoPoll();
    if (cfWorkerReady()) {
      cfWorkerRequest('DELETE', `/api/mail/address?address=${encodeURIComponent(target)}`).catch(() => {});
    }
    toast(L(`已删除邮箱：${target}`, `Deleted ${target}`), { type: 'success' });
  }

  function openMailboxInbox(address) {
    const target = String(address || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
    if (!target) {
      toast(L('请先生成或选择一个邮箱地址', 'Select an email address first'), { type: 'error' });
      return;
    }
    if (state.cfRuntime.mailInboxAddress !== target) {
      state.cfRuntime.mailMessages = [];
      state.cfRuntime.mailPage = 1;
      state.cfRuntime.mailTotal = 0;
      state.cfRuntime.mailTotalPages = 1;
    }
    state.cfRuntime.mailInboxAddress = target;
    state.cfRuntime.mailDetailId = '';
    saveConfig({
      cf: Object.assign({}, state.config.cf, {
        mailActiveAddress: target
      })
    });
    markTempMailActiveWindow();
    pushSettingsPageNav('cf-mail-inbox');
    renderSettingsCurrent();
    openSubView('settings');
    refreshTempMailInbox({ address: target, page: state.cfRuntime.mailPage || 1, silent: false });
  }

  function openMailMessageDetail(msgId) {
    const msg = (state.cfRuntime.mailMessages || []).find((m) => m.id === msgId);
    if (!msg) return;
    state.cfRuntime.mailDetailId = msg.id;
    state.cfRuntime.mailDetailView = hasEmailHtml(msg) ? 'html' : 'text';
    pushSettingsPageNav('cf-mail-detail');
    renderSettingsCurrent();
    openSubView('settings');
  }

  async function deleteSingleMailMessage(msgId) {
    const address = String(state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
    if (!address || !msgId || !cfWorkerReady()) return;
    try {
      const res = await cfWorkerRequest('DELETE', `/api/mail/messages?address=${encodeURIComponent(address)}&id=${encodeURIComponent(msgId)}`);
      const next = Array.isArray(res.messages) ? res.messages : (state.cfRuntime.mailMessages || []).filter((m) => m.id !== msgId);
      const totalRem = Number.isFinite(Number(res.remaining)) ? Number(res.remaining) : next.length;
      state.cfRuntime.mailTotal = totalRem;
      const pSize = 15;
      state.cfRuntime.mailTotalPages = Math.max(1, Math.ceil(totalRem / pSize));
      state.cfRuntime.mailPage = Math.min(state.cfRuntime.mailPage || 1, state.cfRuntime.mailTotalPages);
      state.cfRuntime.mailMessages = Array.isArray(res.messages)
        ? next.slice(((state.cfRuntime.mailPage - 1) * pSize), state.cfRuntime.mailPage * pSize)
        : next.slice(0, pSize);
      state.cfRuntime.mailCounts[address] = {
        count: totalRem,
        latestSubject: next[0]?.subject || '',
        latestCode: next[0]?.code || '',
        latestAt: next[0]?.receivedAt || 0
      };
      if (state.settingsPage === 'cf-mail-detail') {
        state.cfRuntime.mailDetailId = '';
        if (Array.isArray(state.settingsNavStack) && state.settingsNavStack[state.settingsNavStack.length - 1] === 'cf-mail-inbox') {
          state.settingsNavStack.pop();
        }
        state.settingsPage = 'cf-mail-inbox';
      }
      refreshSettingsView();
      toast(L('邮件已删除', 'Email deleted'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('删除邮件失败', 'Failed to delete email'), { type: 'error' });
    }
  }

  function fillTempMailIntoPage(customAddress) {
    const address = String(customAddress || state.config.cf?.mailActiveAddress || getSavedMailAddresses()[0]?.address || '').trim();
    if (!address) {
      toast(L('请先生成一个临时邮箱地址', 'Generate a temp email first'), { type: 'error' });
      return;
    }
    markTempMailActiveWindow();
    const candidates = Array.from(document.querySelectorAll(
      'input[type="email"]:not([disabled]):not([readonly]), input[name*="email" i]:not([disabled]), input[name*="mail" i]:not([disabled]), input[id*="email" i]:not([disabled]), input[placeholder*="邮箱"], input[placeholder*="email" i]'
    )).filter((el) => el.getClientRects().length > 0);
    if (!candidates.length) {
      copyText(address);
      toast(L('未检测到页面邮箱输入框，已为你复制地址到剪贴板', 'No email input found on page; copied address instead'), { type: 'success' });
      return;
    }
    const target = candidates[0];
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) nativeSetter.call(target, address);
    else target.value = address;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    target.focus({ preventScroll: false });
    toast(L(`已自动填入邮箱：${address}`, `Filled email: ${address}`), { type: 'success' });
  }

  async function refreshTempMailInbox(options = {}) {
    const address = String(options.address || state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
    if (!address || !cfWorkerReady()) return;
    const page = Math.max(1, Number(options.page || state.cfRuntime.mailPage || 1));
    const pageSize = Number(options.pageSize || 15);
    if (!options.silent) {
      state.cfRuntime.mailBusy = true;
      if (state.view === 'settings' && (state.settingsPage === 'cf-mail' || state.settingsPage === 'cf-mail-inbox')) refreshSettingsView();
    }
    try {
      const res = await cfWorkerRequest('GET', `/api/mail/messages?address=${encodeURIComponent(address)}&page=${page}&pageSize=${pageSize}`);
      const list = Array.isArray(res.messages) ? res.messages : [];
      const total = Number.isFinite(Number(res.total)) ? Number(res.total) : list.length;
      const totalPages = Math.max(1, Number(res.totalPages) || Math.ceil(total / pageSize));
      if (!state.cfRuntime.mailInboxAddress || state.cfRuntime.mailInboxAddress === address) {
        state.cfRuntime.mailMessages = list;
        state.cfRuntime.mailPage = Number(res.page) || page;
        state.cfRuntime.mailTotal = total;
        state.cfRuntime.mailTotalPages = totalPages;
      }
      state.cfRuntime.mailCounts[address] = {
        count: total,
        latestSubject: list[0]?.subject || state.cfRuntime.mailCounts[address]?.latestSubject || '',
        latestCode: list[0]?.code || state.cfRuntime.mailCounts[address]?.latestCode || '',
        latestAt: list[0]?.receivedAt || state.cfRuntime.mailCounts[address]?.latestAt || 0
      };
      const wasSeeded = Boolean(mailInboxSeeded[address]);
      if (!wasSeeded) {
        for (const msg of list) {
          if (msg?.id) state.cfRuntime.mailSeenIds[msg.id] = true;
        }
        mailInboxSeeded[address] = true;
      } else {
        let maxNotifiedTs = 0;
        for (const msg of list) {
          if (!msg?.id || state.cfRuntime.mailSeenIds[msg.id]) continue;
          if (Number(msg.receivedAt || 0) <= clientBootAt - 10000) {
            state.cfRuntime.mailSeenIds[msg.id] = true;
            continue;
          }
          if (notifyIncomingMailMessage(msg)) {
            maxNotifiedTs = Math.max(maxNotifiedTs, Number(msg.receivedAt) || Date.now());
          }
        }
        if (maxNotifiedTs > 0) {
          patchPerfState({ lastMailNotifiedAt: Math.max(Number(readPerfState().lastMailNotifiedAt || 0), maxNotifiedTs) });
        }
      }
    } catch (err) {
      if (!options.silent) toast(err.message || L('拉取邮件失败', 'Failed to fetch inbox'), { type: 'error' });
    } finally {
      state.cfRuntime.mailBusy = false;
      if (state.view === 'settings' && (state.settingsPage === 'cf-mail' || state.settingsPage === 'cf-mail-inbox' || state.settingsPage === 'cf-mail-detail')) {
        refreshSettingsView();
      }
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
    }
  }

  async function clearTempMailInbox() {
    const address = String(state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
    if (!address || !cfWorkerReady()) return;
    try {
      await cfWorkerRequest('DELETE', `/api/mail/messages?address=${encodeURIComponent(address)}`);
      state.cfRuntime.mailMessages = [];
      state.cfRuntime.mailTotal = 0;
      state.cfRuntime.mailTotalPages = 1;
      state.cfRuntime.mailPage = 1;
      state.cfRuntime.mailCounts[address] = { count: 0, latestSubject: '', latestCode: '', latestAt: 0 };
      if (state.view === 'settings' && (state.settingsPage === 'cf-mail' || state.settingsPage === 'cf-mail-inbox' || state.settingsPage === 'cf-mail-detail')) refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      toast(L('收件箱已清空', 'Inbox cleared'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('清空失败', 'Failed to clear inbox'), { type: 'error' });
    }
  }

  async function saveMailMessageToNotion(msgId) {
    const msg = (state.cfRuntime.mailMessages || []).find((m) => m.id === msgId);
    if (!msg) return;
    if (!state.config.databaseId || !state.config.token) {
      toast(L('请先连接 Notion 速记库', 'Connect Notion first'), { type: 'error' });
      return;
    }
    try {
      const plain = getDecodedEmailPlainText(msg);
      const md = [
        `### ${msg.subject || '邮件速记'}`,
        `- 发件人：${msg.from || '未知'}`,
        `- 收件箱：\`${msg.to || state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || ''}\``,
        msg.code ? `- 验证码：**${msg.code}**` : '',
        msg.verifyUrl ? `- 验证链接：[点击访问](${msg.verifyUrl})` : '',
        '',
        plain
      ].filter((line) => line !== '').join('\n');
      await createRecord('paragraph', md, { title: msg.subject || '临时邮箱邮件', url: msg.verifyUrl || '' }, {
        tags: ['邮件'],
        customTitle: truncate(`📧 ${msg.subject || '邮件'}`, 60)
      });
      toast(L('邮件已转存到 Notion 速记库', 'Email saved to Notion'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('保存邮件失败', 'Failed to save email'), { type: 'error' });
    }
  }

  function notifyIncomingMailMessage(msg) {
    if (!msg?.id || state.cfRuntime.mailSeenIds[msg.id]) return false;
    state.cfRuntime.mailSeenIds[msg.id] = true;
    if (msg.code) {
      toast(L(`收到验证码：${msg.code}（${truncate(msg.subject || '新邮件', 18)}）`, `OTP Code: ${msg.code}`), {
        type: 'success',
        duration: 9000,
        actionLabel: L('复制验证码', 'Copy code'),
        onAction: () => {
          copyText(msg.code);
          toast(L(`验证码 ${msg.code} 已复制`, 'OTP copied'), { type: 'success' });
        }
      });
    } else if (msg.verifyUrl) {
      toast(L(`收到验证邮件：${truncate(msg.subject || '点击打开验证链接', 22)}`, 'Verification link received'), {
        type: 'success',
        duration: 9000,
        actionLabel: L('打开验证链接', 'Verify'),
        onAction: () => openExternal(msg.verifyUrl)
      });
    }
    return true;
  }

  async function pollTempMailLatestSilent() {
    const address = String(state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
    if (!address || !cfWorkerReady()) return;
    try {
      const perf = readPerfState();
      const sinceTs = Math.max(clientBootAt - 5000, Number(perf.lastMailNotifiedAt || 0));
      const res = await cfWorkerRequest('GET', `/api/mail/latest?address=${encodeURIComponent(address)}&since=${sinceTs}`, undefined, { timeout: 10000 });
      const msg = res?.hasMail ? res.message : null;
      if (!msg?.id) return;
      const prevCount = state.cfRuntime.mailCounts[address] || { count: 0, latestSubject: '', latestCode: '', latestAt: 0 };
      const isNew = notifyIncomingMailMessage(msg);
      if (isNew) {
        patchPerfState({ lastMailNotifiedAt: Math.max(Number(perf.lastMailNotifiedAt || 0), Number(msg.receivedAt) || Date.now()) });
      }
      if (Number(msg.receivedAt || 0) > Number(prevCount.latestAt || 0)) {
        state.cfRuntime.mailCounts[address] = {
          count: Math.max(1, Number(prevCount.count || 0) + (isNew ? 1 : 0)),
          latestSubject: msg.subject || prevCount.latestSubject || '',
          latestCode: msg.code || prevCount.latestCode || '',
          latestAt: Number(msg.receivedAt || 0)
        };
        if (state.view === 'settings' && (state.settingsPage === 'cf-mail' || state.settingsPage === 'cf-mail-inbox')) {
          refreshSettingsView();
        }
        if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      }
    } catch (_) {}
  }

  function startTempMailAutoPoll() {
    clearInterval(tempMailPollTimer);
    if (!cfWorkerReady() || !getSavedMailAddresses().length || state.config.cf?.mailAutoPoll === false) return;
    tempMailPollTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (!cfWorkerReady() || !getSavedMailAddresses().length || state.config.cf?.mailAutoPoll === false) {
        clearInterval(tempMailPollTimer);
        return;
      }
      // Only poll in the single active/focused browser window unless NCF panel is currently open
      if (!state.panelOpen && typeof document.hasFocus === 'function' && !document.hasFocus()) return;
      const now = Date.now();
      const perf = readPerfState();
      const inMailInbox = Boolean(state.panelOpen && state.view === 'settings' && state.settingsPage === 'cf-mail-inbox');
      const inMailOrTools = Boolean(
        state.panelOpen && (
          (state.view === 'settings' && (state.settingsPage === 'cf-mail' || state.settingsPage === 'cf-mail-inbox'))
          || (state.view === 'main' && state.tab === 'tools')
        )
      );
      const inHotWindow = now < Number(perf.mailBoostUntil || 0);
      // Do NOT poll in the background during normal web browsing (0 KV ops when idle)
      if (!inMailOrTools && !inHotWindow) return;

      const minGap = inMailInbox ? 15000 : 20000;
      if (now - Number(perf.lastMailPollAt || 0) < minGap) return;
      patchPerfState({ lastMailPollAt: now });

      if (inMailInbox) {
        // Viewing inbox list directly -> refresh full paginated inbox
        refreshTempMailInbox({ silent: true });
      } else {
        // Hot window or tools/mail overview -> lightweight O(1) KV.get check (0 KV.list!)
        pollTempMailLatestSilent();
      }
    }, 15000);
  }

  // ===========================================================================
  // [#4 Pro] True Full-Auto Temp Mail + Split/Single OTP Auto-Fill + Magic Link
  // ===========================================================================

  let otpFlowPollTimer = 0;
  let otpFlowTickTimer = 0;
  let otpFlowAutoHideTimer = 0;
  let otpFlowPollInflight = false;
  let otpStep2Observer = null;
  let otpStep2ObserverStopTimer = 0;
  let activeEmailInputEl = null;
  let lastFilledEmailInput = null;
  let dismissedEmailInputEl = null;
  let mailPillBlurTimer = 0;
  let mailPillPosRaf = 0;

  function isElementVisibleInViewport(el) {
    if (!el || !(el instanceof Element) || !el.isConnected) return false;
    const style = window.getComputedStyle?.(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width >= 16 && rect.height >= 14;
  }

  function isLikelyWebEmailInput(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.closest?.(`#${HOST_ID}`)) return false;
    const rawType = String(el.getAttribute('type') || el.type || 'text').toLowerCase();
    if (!['email', 'text', ''].includes(rawType)) return false;
    if (el.maxLength === 1) return false;
    const attrs = [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute('aria-label'),
      el.getAttribute('autocomplete'),
      el.className
    ].filter(Boolean).join(' ');
    if (/(?:otp|one-time-code|verif|captcha|password|passwd|search|query|phone|mobile|tel\b)/i.test(attrs) && rawType !== 'email') {
      return false;
    }
    if (rawType === 'email') return true;
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    if (ac.includes('email')) return true;
    return /(?:e-?mail|邮箱|邮件地址|电子邮箱)/i.test(attrs);
  }

  function findFirstVisibleEmailInput() {
    if (activeEmailInputEl && isElementVisibleInViewport(activeEmailInputEl) && isLikelyWebEmailInput(activeEmailInputEl)) {
      return activeEmailInputEl;
    }
    const inputs = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([disabled]):not([readonly])'));
    for (const el of inputs) {
      if (isLikelyWebEmailInput(el) && isElementVisibleInViewport(el)) return el;
    }
    return null;
  }

  function setNativeInputValue(inputEl, value) {
    if (!inputEl) return false;
    try {
      inputEl.focus({ preventScroll: true });
    } catch (_) {}
    const strVal = String(value ?? '');
    const proto = inputEl instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
    const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
    if (nativeSetter) nativeSetter.call(inputEl, strVal);
    else inputEl.value = strVal;
    try {
      inputEl.dispatchEvent(new InputEvent('input', { bubbles: true, data: strVal, inputType: 'insertText' }));
    } catch (_) {
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  function positionMailAutofillPill() {
    mailPillPosRaf = 0;
    if (!ui.mailAutofillPill || ui.mailAutofillPill.hidden) return;
    if (!activeEmailInputEl || !isElementVisibleInViewport(activeEmailInputEl)) {
      hideMailAutofillPill();
      return;
    }
    const rect = activeEmailInputEl.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      hideMailAutofillPill();
      return;
    }
    const pillW = ui.mailAutofillPill.offsetWidth || 190;
    const pillH = ui.mailAutofillPill.offsetHeight || 31;
    let top = rect.top - pillH - 6;
    if (top < 8) top = rect.bottom + 6;
    const left = clamp(rect.right - pillW, 8, Math.max(8, window.innerWidth - pillW - 8));
    ui.mailAutofillPill.style.left = `${Math.round(left)}px`;
    ui.mailAutofillPill.style.top = `${Math.round(clamp(top, 8, Math.max(8, window.innerHeight - pillH - 8)))}px`;
  }

  function scheduleMailPillPosition() {
    if (!ui.mailAutofillPill || ui.mailAutofillPill.hidden || mailPillPosRaf) return;
    mailPillPosRaf = requestAnimationFrame(positionMailAutofillPill);
  }

  function showMailAutofillPill(inputEl) {
    if (!ui.mailAutofillPill || !inputEl) return;
    if (state.config.cf?.mailAutoFillFlow === false || !cfWorkerReady() || isHostBlocked(location.hostname)) return;
    if (dismissedEmailInputEl === inputEl) return;
    clearTimeout(mailPillBlurTimer);
    activeEmailInputEl = inputEl;
    const activeAddr = String(state.config.cf?.mailActiveAddress || getSavedMailAddresses()[0]?.address || '').trim();
    const shortAddr = activeAddr ? (activeAddr.length > 18 ? `${activeAddr.slice(0, 15)}…` : activeAddr) : '';
    ui.mailAutofillPill.innerHTML = `
      <button type="button" class="mail-autofill-btn primary" data-action="auto-otp-fill-new" title="${L('生成全新随机临时邮箱填入此框，并自动监听邮件填验证码', 'Generate fresh temp email, fill & auto-fill OTP')}">
        <span>${L('一键接码填入', 'Auto Temp Mail & OTP')}</span>
      </button>
      ${activeAddr ? `
        <button type="button" class="mail-autofill-btn" data-action="auto-otp-fill-current" title="${escapeAttr(L(`使用当前邮箱 ${activeAddr} 并自动监听验证码`, `Use ${activeAddr} & auto-fill OTP`))}">
          <span data-i18n-skip>${escapeHTML(shortAddr)}</span>
        </button>
      ` : ''}
      <button type="button" class="mail-autofill-close" data-action="dismiss-mail-autofill-pill" title="${L('隐藏提示', 'Dismiss')}" aria-label="${L('关闭', 'Dismiss')}">${icon('close', 10)}</button>
    `;
    ui.mailAutofillPill.hidden = false;
    positionMailAutofillPill();
  }

  function hideMailAutofillPill() {
    clearTimeout(mailPillBlurTimer);
    if (ui.mailAutofillPill) {
      ui.mailAutofillPill.hidden = true;
      ui.mailAutofillPill.innerHTML = '';
    }
  }

  function fillOtpCodeIntoPage(rawCode, excludeEl = null) {
    const code = String(rawCode || '').trim();
    if (!code) return { filled: false, mode: 'none' };

    const allInputs = Array.from(document.querySelectorAll('input:not([disabled]):not([readonly])'))
      .filter((el) => el !== excludeEl && !el.closest?.(`#${HOST_ID}`));

    // 1. Shadcn / Radix / Clerk overlaid single `data-input-otp` or `autocomplete="one-time-code"` with maxLength >= 4
    const overlayOtp = allInputs.find((el) => {
      if (el.maxLength === 1) return false;
      const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
      return (el.hasAttribute('data-input-otp') || ac === 'one-time-code') && (el.getClientRects().length > 0 || el.offsetParent !== null);
    });
    if (overlayOtp) {
      setNativeInputValue(overlayOtp, code);
      return { filled: true, mode: 'single', count: 1 };
    }

    // 2. Split multi-box OTP inputs (e.g. 4-8 boxes with maxlength="1" or narrow digit slots)
    const visibleInputs = allInputs.filter((el) => {
      const t = String(el.getAttribute('type') || el.type || 'text').toLowerCase();
      if (!['text', 'tel', 'number', 'password', ''].includes(t)) return false;
      return isElementVisibleInViewport(el);
    });

    const singleCharCandidates = visibleInputs.filter((el) => {
      if (el.maxLength === 1) return true;
      const r = el.getBoundingClientRect();
      return r.width >= 18 && r.width <= 68 && !isLikelyWebEmailInput(el);
    });

    if (singleCharCandidates.length >= Math.min(4, code.length)) {
      // Group by nearest shared ancestor with >= code.length boxes (or >= 4 boxes)
      const groups = new Map();
      for (const box of singleCharCandidates) {
        const container = box.closest('form, [role="group"], [class*="otp" i], [class*="code" i], [class*="pin" i], fieldset') || box.parentElement?.parentElement || document.body;
        if (!groups.has(container)) groups.set(container, []);
        groups.get(container).push(box);
      }
      let bestBoxes = null;
      for (const list of groups.values()) {
        if (list.length === code.length) {
          bestBoxes = list;
          break;
        }
        if (list.length >= 4 && list.length <= 8 && !bestBoxes) {
          bestBoxes = list;
        }
      }
      if (bestBoxes && bestBoxes.length >= Math.min(4, code.length)) {
        const chars = Array.from(code);
        const fillLen = Math.min(bestBoxes.length, chars.length);
        for (let i = 0; i < fillLen; i += 1) {
          const box = bestBoxes[i];
          const ch = chars[i];
          try { box.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true })); } catch (_) {}
          setNativeInputValue(box, ch);
          try { box.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true })); } catch (_) {}
        }
        return { filled: true, mode: 'split', count: fillLen };
      }
    }

    // 3. Standard single OTP input field
    let bestInput = null;
    let bestScore = 0;
    for (const el of visibleInputs) {
      if (isLikelyWebEmailInput(el)) continue;
      const t = String(el.getAttribute('type') || el.type || 'text').toLowerCase();
      const attrs = [
        el.name,
        el.id,
        el.placeholder,
        el.getAttribute('aria-label'),
        el.getAttribute('autocomplete'),
        el.className
      ].filter(Boolean).join(' ');
      if (t === 'password' && !/(?:otp|verif|code|验证码|动态码|pin)/i.test(attrs)) continue;
      let score = 0;
      if (String(el.getAttribute('autocomplete') || '').toLowerCase().includes('one-time-code')) score += 100;
      if (/(?:otp|verif|auth.?code|security.?code|passcode|验证码|校验码|动态码|确认码|安全码|\bpin\b|\bcode\b)/i.test(attrs)) score += 80;
      if (String(el.inputMode || el.getAttribute('inputmode') || '').toLowerCase() === 'numeric') score += 35;
      if (el.maxLength === code.length) score += 40;
      else if (el.maxLength >= 4 && el.maxLength <= 8) score += 20;
      if (score > bestScore) {
        bestScore = score;
        bestInput = el;
      }
    }

    if (bestInput && bestScore >= 40) {
      setNativeInputValue(bestInput, code);
      return { filled: true, mode: 'single', count: 1 };
    }

    return { filled: false, mode: 'none', count: 0 };
  }

  function renderOtpFlowBar() {
    if (!ui.otpFlowBar) return;
    const flow = state.otpFlow;
    if (!flow?.active) {
      ui.otpFlowBar.hidden = true;
      ui.otpFlowBar.innerHTML = '';
      return;
    }
    const remainSec = Math.max(0, Math.ceil((flow.expiresAt - Date.now()) / 1000));
    const isDone = Boolean(flow.filledCode || flow.activatedLink);
    const titleText = flow.statusText || (flow.busy
      ? L('正在生成临时邮箱…', 'Generating temp email…')
      : L(`正在高频监听验证码… ${remainSec}s`, `Listening for OTP… ${remainSec}s`));

    ui.otpFlowBar.innerHTML = `
      <span class="otp-flow-dot${isDone || flow.code ? ' done' : ''}"></span>
      <div class="otp-flow-main">
        <div class="otp-flow-title">
          <span>${escapeHTML(titleText)}</span>
          ${flow.code ? `<span class="otp-flow-code-badge" data-i18n-skip>${escapeHTML(flow.code)}</span>` : ''}
        </div>
        ${flow.address ? `<div class="otp-flow-sub" data-i18n-skip>${escapeHTML(flow.address)}${flow.subject ? ` · ${escapeHTML(truncate(flow.subject, 26))}` : ''}</div>` : ''}
      </div>
      <div class="otp-flow-actions">
        ${flow.code ? `<button type="button" class="otp-flow-btn primary" data-action="otp-flow-refill">${icon('bolt', 11)} ${flow.filledCode ? L('重填', 'Re-fill') : L('填入并复制', 'Fill & Copy')}</button>` : ''}
        ${flow.verifyUrl ? `<button type="button" class="otp-flow-btn${!flow.code ? ' primary' : ''}" data-action="otp-flow-activate-link" ${flow.activatingLink ? 'disabled' : ''}>${flow.activatingLink ? '<span class="spinner" style="width:10px;height:10px"></span>' : icon('check', 11)} ${flow.activatedLink ? L('已静默激活', 'Activated') : L('静默激活', 'Silent Verify')}</button>` : ''}
        ${flow.verifyUrl ? `<button type="button" class="otp-flow-btn" data-action="otp-flow-open-link">${icon('external', 11)} ${L('打开', 'Open')}</button>` : ''}
        <button type="button" class="mail-autofill-close" data-action="otp-flow-stop" title="${L('关闭接码条', 'Close')}" aria-label="${L('关闭', 'Close')}">${icon('close', 11)}</button>
      </div>
    `;
    ui.otpFlowBar.hidden = false;
  }

  function disconnectOtpStep2Observer() {
    clearTimeout(otpStep2ObserverStopTimer);
    if (otpStep2Observer) {
      try { otpStep2Observer.disconnect(); } catch (_) {}
      otpStep2Observer = null;
    }
  }

  function ensureOtpStep2Observer() {
    disconnectOtpStep2Observer();
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    otpStep2Observer = new MutationObserver(() => {
      const flow = state.otpFlow;
      if (!flow?.active || !flow.code || flow.filledCode) {
        disconnectOtpStep2Observer();
        return;
      }
      const res = fillOtpCodeIntoPage(flow.code, lastFilledEmailInput);
      if (res.filled) {
        flow.filledCode = true;
        flow.statusText = L('✓ 检测到验证码框出现，已自动填入！', '✓ OTP input detected & auto-filled!');
        disconnectOtpStep2Observer();
        renderOtpFlowBar();
        toast(L(`⚡ 已自动将验证码 ${flow.code} 填入页面！`, `⚡ Auto-filled OTP ${flow.code}!`), { type: 'success' });
      }
    });
    otpStep2Observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'type'] });
    otpStep2ObserverStopTimer = setTimeout(disconnectOtpStep2Observer, 90000);
  }

  function stopAutoOtpFillFlow() {
    clearInterval(otpFlowPollTimer);
    clearInterval(otpFlowTickTimer);
    clearTimeout(otpFlowAutoHideTimer);
    otpFlowPollTimer = 0;
    otpFlowTickTimer = 0;
    otpFlowPollInflight = false;
    disconnectOtpStep2Observer();
    if (state.otpFlow) {
      state.otpFlow.active = false;
      state.otpFlow.busy = false;
      state.otpFlow.activatingLink = false;
    }
    renderOtpFlowBar();
  }

  async function activateMagicVerifyUrl(rawVerifyUrl, options = {}) {
    const cleanUrl = safeUrl(rawVerifyUrl || state.otpFlow?.verifyUrl || '');
    if (!cleanUrl) return false;
    const flow = state.otpFlow;
    if (flow) {
      flow.activatingLink = true;
      renderOtpFlowBar();
    }
    try {
      const status = await new Promise((resolve, reject) => {
        if (typeof GM_xmlhttpRequest === 'function') {
          GM_xmlhttpRequest({
            method: 'GET',
            url: cleanUrl,
            timeout: 15000,
            onload: (resp) => resolve(Number(resp.status) || 200),
            onerror: () => reject(new Error('Network error')),
            ontimeout: () => reject(new Error('Timeout'))
          });
          return;
        }
        fetch(cleanUrl, { method: 'GET', mode: 'no-cors' })
          .then((r) => resolve(r.status || 200))
          .catch(reject);
      });
      if (flow?.active) {
        flow.activatedLink = status >= 200 && status < 400;
        if (!flow.code) {
          flow.statusText = flow.activatedLink
            ? L('✓ 验证邮件链接已在后台静默激活！', '✓ Verification link silently activated!')
            : L(`已请求验证链接 (HTTP ${status})，如未跳转可点右侧打开`, `Requested verify link (HTTP ${status})`);
        }
      }
      if (!options.silent) {
        toast(L('已在后台请求激活验证链接！若目标站点需浏览器会话可点「打开」', 'Verification link requested in background!'), { type: 'success' });
      }
      return true;
    } catch (_) {
      if (!options.silent) {
        openExternal(cleanUrl);
      }
      return false;
    } finally {
      if (flow) {
        flow.activatingLink = false;
        renderOtpFlowBar();
      }
    }
  }

  async function startAutoOtpFillFlow(options = {}) {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 地址与密钥以启用临时邮箱接码', 'Configure CF Worker first to use auto Temp Mail & OTP'), {
        type: 'error',
        actionLabel: L('去配置', 'Setup'),
        onAction: () => {
          if (!state.panelOpen) openPanel('tools', { allowDisconnected: true });
          openCFSettingsPage('cf-core');
        }
      });
      return false;
    }

    stopAutoOtpFillFlow();
    hideMailAutofillPill();

    const targetInput = options.targetInput || findFirstVisibleEmailInput();
    const flow = state.otpFlow;
    flow.active = true;
    flow.busy = true;
    flow.code = '';
    flow.verifyUrl = '';
    flow.subject = '';
    flow.filledCode = false;
    flow.activatedLink = false;
    flow.activatingLink = false;
    flow.startedAt = Date.now();
    flow.expiresAt = Date.now() + 120000;
    flow.statusText = L('正在准备临时邮箱并填入表单…', 'Preparing temp email & filling form…');
    renderOtpFlowBar();

    try {
      let address = '';
      let sinceTs = Date.now() - 60000;
      let baselineLatestId = '';
      const existingActive = String(state.config.cf?.mailActiveAddress || getSavedMailAddresses()[0]?.address || '').trim().toLowerCase();

      if (options.reuseCurrent && existingActive) {
        address = existingActive;
        try {
          const baseRes = await cfWorkerRequest(
            'GET',
            `/api/mail/latest?address=${encodeURIComponent(address)}`,
            undefined,
            { timeout: 6000 }
          );
          const baseMsg = baseRes?.hasMail ? baseRes.message : null;
          if (baseMsg?.id) {
            baselineLatestId = String(baseMsg.id);
            state.cfRuntime.mailSeenIds[baselineLatestId] = true;
            if (Number(baseMsg.receivedAt) > 0) {
              sinceTs = Number(baseMsg.receivedAt);
            }
          }
        } catch (_) {
          const cachedLatest = (state.cfRuntime.mailInboxAddress === address && state.cfRuntime.mailMessages?.[0]) || null;
          if (cachedLatest?.id) baselineLatestId = String(cachedLatest.id);
        }
      } else {
        const domain = sanitizeMailDomain(state.config.cf?.mailDomain || '');
        const res = await cfWorkerRequest('POST', '/api/mail/address', { domain });
        address = String(res.address || '').trim().toLowerCase();
        const actualDom = sanitizeMailDomain(address.split('@')[1] || domain);
        sinceTs = (Number(res.createdAt) || Date.now()) - 60000;
        mailInboxSeeded[address] = true;
        const prevList = getSavedMailAddresses().filter((item) => item.address !== address);
        const nextAddresses = [{ address, createdAt: Date.now() }, ...prevList].slice(0, 100);
        state.cfRuntime.mailCounts[address] = state.cfRuntime.mailCounts[address] || { count: 0, latestSubject: '', latestCode: '', latestAt: 0 };
        const nextDefault = domain || actualDom || '';
        const nextDomains = [...new Set([
          ...(nextDefault ? [nextDefault] : []),
          ...getSavedMailDomains(),
          ...(actualDom ? [actualDom] : [])
        ])].slice(0, 30);
        saveConfig({
          cf: Object.assign({}, state.config.cf, {
            mailDomain: nextDefault,
            mailDomains: nextDomains,
            mailActiveAddress: address,
            mailAddresses: nextAddresses
          })
        });
      }

      if (!address) throw new Error(L('未能生成有效的临时邮箱地址', 'Failed to obtain temp email address'));

      flow.address = address;
      flow.busy = false;
      await copyText(address);
      markTempMailActiveWindow();
      startTempMailAutoPoll();

      if (targetInput && isElementVisibleInViewport(targetInput)) {
        lastFilledEmailInput = targetInput;
        setNativeInputValue(targetInput, address);
        flow.statusText = L('已填入邮箱，正在高频监听验证码…', 'Email filled — listening for OTP every 3s…');
      } else {
        lastFilledEmailInput = null;
        flow.statusText = L('邮箱已复制，粘贴提交后将自动填验证码…', 'Email copied — listening for OTP every 3s…');
      }
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      renderOtpFlowBar();

      const pollOnce = async () => {
        if (!flow.active || otpFlowPollInflight) return;
        if (Date.now() >= flow.expiresAt) {
          stopAutoOtpFillFlow();
          toast(L('接码等待已满 2 分钟，若邮件稍后到达仍会弹窗提示', 'Auto-OTP window ended; background poll stays active'));
          return;
        }
        otpFlowPollInflight = true;
        try {
          const latestRes = await cfWorkerRequest(
            'GET',
            `/api/mail/latest?address=${encodeURIComponent(address)}&since=${sinceTs}`,
            undefined,
            { timeout: 8000 }
          );
          if (!flow.active || !latestRes?.hasMail) return;
          const msg = latestRes.message || {};
          if (baselineLatestId && msg.id === baselineLatestId) return;
          const code = String(latestRes.code || msg.code || '').trim();
          const verifyUrl = String(latestRes.verifyUrl || msg.verifyUrl || '').trim();
          if (!code && !verifyUrl) return;

          if (msg.id) state.cfRuntime.mailSeenIds[msg.id] = true;
          patchPerfState({ lastMailNotifiedAt: Math.max(Number(readPerfState().lastMailNotifiedAt || 0), Number(msg.receivedAt) || Date.now()) });
          flow.code = code;
          flow.verifyUrl = verifyUrl;
          flow.subject = String(msg.subject || '');

          // Stop high-frequency polling as soon as verification mail arrives!
          clearInterval(otpFlowPollTimer);
          clearInterval(otpFlowTickTimer);
          otpFlowPollTimer = 0;
          otpFlowTickTimer = 0;

          if (code) {
            await copyText(code);
            const fillRes = fillOtpCodeIntoPage(code, lastFilledEmailInput);
            if (fillRes.filled) {
              flow.filledCode = true;
              flow.statusText = fillRes.mode === 'split'
                ? L(`✓ 已自动填入 ${fillRes.count} 位分格验证码并复制！`, `✓ Auto-filled ${fillRes.count}-digit split OTP!`)
                : L('✓ 验证码已自动填入网页并复制！', '✓ Auto-filled OTP & copied!');
              toast(L(`⚡ 验证码 ${code} 已全自动填入表单！`, `⚡ OTP ${code} auto-filled!`), { type: 'success' });
              otpFlowAutoHideTimer = setTimeout(() => {
                if (state.otpFlow?.active && state.otpFlow.filledCode) stopAutoOtpFillFlow();
              }, 16000);
            } else {
              flow.statusText = L('📩 已复制验证码！进入下一步出现输入框将自动填入', '📩 OTP copied! Will auto-fill as soon as OTP input appears');
              ensureOtpStep2Observer();
              toast(L(`收到验证码 ${code}（已复制），出现验证码框将自动填入`, `OTP ${code} copied — waiting for OTP input`), { type: 'success' });
            }
          } else if (verifyUrl) {
            flow.statusText = L('📩 收到激活链接，正在后台静默激活…', '📩 Magic link received — activating silently…');
            renderOtpFlowBar();
            await activateMagicVerifyUrl(verifyUrl, { silent: true });
          }
          renderOtpFlowBar();
        } catch (_) {
          // Ignore transient poll errors during the 2-min window
        } finally {
          otpFlowPollInflight = false;
        }
      };

      setTimeout(pollOnce, 1200);
      otpFlowPollTimer = setInterval(pollOnce, 3000);
      otpFlowTickTimer = setInterval(() => {
        if (!flow.active) return;
        if (Date.now() >= flow.expiresAt && !flow.code && !flow.verifyUrl) {
          stopAutoOtpFillFlow();
          return;
        }
        if (!flow.code && !flow.verifyUrl) renderOtpFlowBar();
      }, 1000);
      return true;
    } catch (err) {
      stopAutoOtpFillFlow();
      toast(err?.message || L('启动全自动接码失败', 'Failed to start auto OTP flow'), { type: 'error' });
      return false;
    }
  }

  // ===========================================================================
  // [#Version] Cloud Version Check, Red Update Badge & Online Code Viewer/Updater
  // ===========================================================================

  function compareSemver(verA, verB) {
    const a = String(verA || '').trim().replace(/^v/i, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
    const b = String(verB || '').trim().replace(/^v/i, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
    const len = Math.max(a.length, b.length, 3);
    for (let i = 0; i < len; i += 1) {
      const diff = (a[i] || 0) - (b[i] || 0);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  function resolveUpdateOrigin() {
    return normalizeWorkerBase(state.config?.cf?.workerUrl) || APP.defaultUpdateOrigin;
  }

  function fetchPublicUrlText(url, timeout = 20000) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          timeout,
          onload(resp) {
            if (resp.status >= 200 && resp.status < 300) {
              resolve(resp.responseText || '');
            } else {
              reject(new Error(`HTTP ${resp.status}`));
            }
          },
          onerror: () => reject(new Error(L('无法连接云端更新源', 'Failed to reach update server'))),
          ontimeout: () => reject(new Error(L('连接云端更新源超时', 'Update check timed out')))
        });
        return;
      }
      fetch(url, { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.text();
        })
        .then(resolve)
        .catch(reject);
    });
  }

  async function fetchUpstreamGithubVersion(timeout = 9000) {
    if (!APP.upstreamHeaderUrl) return '';
    try {
      const headerTxt = await fetchPublicUrlText(`${APP.upstreamHeaderUrl}?t=${Date.now()}`, timeout);
      return parseUserscriptVersionHeader(headerTxt);
    } catch (_) {
      return '';
    }
  }

  async function fetchUpstreamGithubChangelog(ver, timeout = 8000) {
    const cleanVer = String(ver || '').trim().replace(/^v/i, '');
    if (!cleanVer || !APP.upstreamUpdatesBaseUrl) return '';
    try {
      return (await fetchPublicUrlText(`${APP.upstreamUpdatesBaseUrl}/v${encodeURIComponent(cleanVer)}.md?t=${Date.now()}`, timeout)).trim();
    } catch (_) {
      return '';
    }
  }

  async function checkScriptVersion(options = {}) {
    const origin = resolveUpdateOrigin();
    const cacheOriginKey = origin || 'github:upstream';
    if (options.silent && !options.force) {
      const vCache = readPerfState().versionCache;
      if (
        vCache
        && vCache.origin === cacheOriginKey
        && vCache.localVersion === APP.version
        && vCache.data
        && Date.now() - Number(vCache.checkedAt || 0) < PERF_VERSION_COOLDOWN_MS
      ) {
        const cachedData = Object.assign({}, vCache.data);
        if (cachedData.sourceKind === 'worker' && cachedData.upstreamVersion) {
          cachedData.workerBehindUpstream = Boolean(
            cachedData.remoteVersion && compareSemver(cachedData.upstreamVersion, cachedData.remoteVersion) > 0
          );
          cachedData.upstreamAhead = Boolean(
            compareSemver(cachedData.upstreamVersion, APP.version) > 0
            && (!cachedData.remoteVersion || compareSemver(cachedData.upstreamVersion, cachedData.remoteVersion) > 0)
          );
        }
        Object.assign(state.versionInfo, cachedData, { checkedAt: Number(vCache.checkedAt), error: '' });
        if (typeof refreshVersionBadgeDom === 'function') refreshVersionBadgeDom();
        return;
      }
    }
    const prevHasUpdate = Boolean(state.versionInfo.hasUpdate || state.versionInfo.upstreamAhead);
    const prevRemoteVer = `${state.versionInfo.remoteVersion || ''}|${state.versionInfo.upstreamVersion || ''}|${Boolean(state.versionInfo.workerBehindUpstream)}`;
    state.versionInfo.checking = true;
    state.versionInfo.error = '';
    if (state.view === 'settings' && state.settingsPage === 'cf-version') refreshSettingsView();
    try {
      const checkedAt = Date.now();
      let snapshot;

      if (!origin) {
        // Pure open-source userscript mode (no private CF Worker connected): check lightweight 2KB GitHub header directly!
        const upstreamVer = await fetchUpstreamGithubVersion(12000);
        if (!upstreamVer) {
          throw new Error(L('无法连接 GitHub 官方更新源，请检查网络或配置 CF Worker', 'Failed to reach GitHub update source'));
        }
        const hasUpdate = compareSemver(upstreamVer, APP.version) > 0;
        const changelog = (hasUpdate || !options.silent || (state.view === 'settings' && state.settingsPage === 'cf-version'))
          ? await fetchUpstreamGithubChangelog(upstreamVer, 8000)
          : '';
        snapshot = {
          checkedAt,
          sourceKind: 'github',
          remoteVersion: upstreamVer,
          hasUpdate,
          upstreamVersion: upstreamVer,
          upstreamAhead: false,
          workerBehindUpstream: false,
          upstreamChangelog: changelog,
          updatedAt: 0,
          changelog,
          codeUrl: APP.upstreamCodeViewUrl,
          rawUrl: APP.upstreamRawScriptUrl,
          installUrl: APP.upstreamRawScriptUrl,
          size: 0,
          history: [],
          error: ''
        };
      } else {
        // Connected to user's Cloudflare Worker: check Worker version AND compare with upstream GitHub in parallel
        const [raw, upstreamVer] = await Promise.all([
          fetchPublicUrlText(`${origin}/api/version?t=${Date.now()}`, 15000),
          fetchUpstreamGithubVersion(8000)
        ]);
        const data = JSON.parse(raw || '{}');
        const workerVer = String(data.version || '').trim().replace(/^v/i, '');
        if (!workerVer && upstreamVer) {
          // Worker deployed via manual Wrangler without KV release:meta -> fall back seamlessly to GitHub upstream
          const hasUpdate = compareSemver(upstreamVer, APP.version) > 0;
          const changelog = hasUpdate ? await fetchUpstreamGithubChangelog(upstreamVer, 8000) : '';
          snapshot = {
            checkedAt,
            sourceKind: 'github',
            remoteVersion: upstreamVer,
            hasUpdate,
            upstreamVersion: upstreamVer,
            upstreamAhead: false,
            workerBehindUpstream: false,
            upstreamChangelog: changelog,
            updatedAt: 0,
            changelog,
            codeUrl: APP.upstreamCodeViewUrl,
            rawUrl: APP.upstreamRawScriptUrl,
            installUrl: APP.upstreamRawScriptUrl,
            size: 0,
            history: [],
            error: ''
          };
        } else {
          const hasUpdate = Boolean(workerVer && compareSemver(workerVer, APP.version) > 0);
          const upstreamAhead = Boolean(
            upstreamVer
            && compareSemver(upstreamVer, APP.version) > 0
            && (!workerVer || compareSemver(upstreamVer, workerVer) > 0)
          );
          const workerBehindUpstream = Boolean(
            upstreamVer
            && workerVer
            && compareSemver(upstreamVer, workerVer) > 0
          );
          const upstreamChangelog = (upstreamAhead || (workerBehindUpstream && state.view === 'settings' && state.settingsPage === 'cf-version'))
            ? await fetchUpstreamGithubChangelog(upstreamVer, 8000)
            : '';
          snapshot = {
            checkedAt,
            sourceKind: 'worker',
            remoteVersion: workerVer,
            hasUpdate,
            upstreamVersion: upstreamVer,
            upstreamAhead,
            workerBehindUpstream,
            upstreamChangelog,
            updatedAt: Number(data.updatedAt) || 0,
            changelog: String(data.changelog || ''),
            codeUrl: data.codeUrl || `${origin}/code`,
            rawUrl: data.rawUrl || `${origin}/script/raw.txt`,
            installUrl: data.installUrl || `${origin}/notion-quick-capture.user.js`,
            size: Number(data.size) || 0,
            history: Array.isArray(data.history) ? data.history : [],
            error: ''
          };
        }
      }

      Object.assign(state.versionInfo, snapshot);
      patchPerfState({
        versionCache: {
          origin: cacheOriginKey,
          localVersion: APP.version,
          checkedAt,
          data: snapshot
        }
      });
      if (typeof refreshVersionBadgeDom === 'function') refreshVersionBadgeDom();
      if (!options.silent) {
        if (snapshot.hasUpdate) {
          toast(L(`发现新版本 v${snapshot.remoteVersion}！可一键更新或查看源码`, `New version v${snapshot.remoteVersion} available!`), { type: 'success' });
        } else if (snapshot.upstreamAhead) {
          toast(L(`官方开源仓库已发布 v${snapshot.upstreamVersion}！同步你的私有 Worker 后即可一键升级`, `Upstream v${snapshot.upstreamVersion} available — sync your Worker to upgrade`), { type: 'info', duration: 6000 });
        } else if (snapshot.workerBehindUpstream) {
          toast(L(`当前前端已是最新 v${APP.version}（私有 Worker 当前为 v${snapshot.remoteVersion}，可同步仓库对齐后端）`, `Frontend v${APP.version} is latest (Worker is v${snapshot.remoteVersion})`), { type: 'info', duration: 5000 });
        } else if (snapshot.remoteVersion) {
          toast(L(`当前 v${APP.version} 已是最新版本`, `Already on latest v${APP.version}`), { type: 'success' });
        } else {
          toast(L('云端暂未发布版本记录', 'No cloud release published yet'));
        }
      }
    } catch (err) {
      state.versionInfo.error = err.message || '检查更新失败';
      if (!options.silent) {
        toast(state.versionInfo.error, { type: 'error' });
      }
    } finally {
      state.versionInfo.checking = false;
      const nowHasBadge = Boolean(state.versionInfo.hasUpdate || state.versionInfo.upstreamAhead);
      const nowVerKey = `${state.versionInfo.remoteVersion || ''}|${state.versionInfo.upstreamVersion || ''}|${Boolean(state.versionInfo.workerBehindUpstream)}`;
      const versionMetaChanged = nowHasBadge !== prevHasUpdate || nowVerKey !== prevRemoteVer;
      if (state.view === 'settings' && (state.settingsPage === 'cf-version' || (state.settingsPage === '' && versionMetaChanged))) {
        refreshSettingsView();
      }
    }
  }

  let awaitingTmReturn = null;
  let pendingUpgradeReloadVersion = '';
  let hotSwapInProgress = false;

  function parseUserscriptVersionHeader(code) {
    const m = /\/\/\s*@version\s+([^\s]+)/.exec(String(code || ''));
    return m ? m[1].trim().replace(/^v/i, '') : '';
  }

  function isPageSafeToAutoReload() {
    try {
      const rootEl = document.body || document;
      const mediaEls = rootEl.querySelectorAll?.('video, audio') || [];
      for (const m of mediaEls) {
        if (!m.paused && !m.ended && Number(m.currentTime) > 0) return false;
      }
      const active = document.activeElement;
      if (active && active !== document.body && !active.closest?.(`#${HOST_ID}`)) {
        const tag = String(active.tagName || '').toUpperCase();
        if (active.isContentEditable || tag === 'TEXTAREA' || tag === 'INPUT') return false;
      }
      const editables = rootEl.querySelectorAll?.('textarea, [contenteditable="true"]') || [];
      for (const el of editables) {
        if (el.closest?.(`#${HOST_ID}`)) continue;
        const val = String(el.tagName === 'TEXTAREA' ? el.value : el.textContent || '').trim();
        const defVal = String(el.tagName === 'TEXTAREA' ? el.defaultValue : '').trim();
        if (val && val !== defVal) return false;
      }
    } catch (_) {}
    return true;
  }

  function executeSafePageReload(targetVersion, reopenPanel = false) {
    try {
      saveDraftNow('composer');
      if (state.edit) saveDraftNow('edit');
      if (reopenPanel && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('nqc:reopen_after_update', JSON.stringify({
          version: targetVersion || '',
          tab: state.tab || 'capture',
          view: state.view || 'main',
          settingsPage: state.settingsPage || '',
          at: Date.now()
        }));
      }
    } catch (_) {}
    location.reload();
  }

  function scheduleOrRunSafeReload(targetVersion, options = {}) {
    const ver = String(targetVersion || '').trim().replace(/^v/i, '');
    if (!ver || compareSemver(ver, APP.version) <= 0) return;
    if (document.visibilityState === 'hidden') {
      pendingUpgradeReloadVersion = ver;
      return;
    }
    pendingUpgradeReloadVersion = '';
    if (isPageSafeToAutoReload()) {
      executeSafePageReload(ver, Boolean(options.reopenPanel || state.panelOpen));
    } else {
      toast(L(`⚡ NCF 已升级至 v${ver}（本页有正在编辑的输入内容，未强制刷新）`, `⚡ NCF updated to v${ver} (unsaved input protected)`), {
        type: 'info',
        timeout: 15000,
        actionLabel: L('立即刷新同步', 'Reload now'),
        onAction: () => executeSafePageReload(ver, Boolean(state.panelOpen))
      });
    }
  }

  function tryHotSwapWithCode(code, targetVersion, options = {}) {
    if (hotSwapInProgress) return { ok: false };
    const cleanVer = String(targetVersion || parseUserscriptVersionHeader(code) || '').trim().replace(/^v/i, '');
    if (!cleanVer || compareSemver(cleanVer, APP.version) <= 0) return { ok: false, alreadyLatest: true };
    if (!code || !code.includes('// ==UserScript==') || !code.includes('https://github.com/xliking/Notion_Quick_Capture')) {
      return { ok: false };
    }

    let runner;
    try {
      runner = new Function(
        'GM_xmlhttpRequest',
        'GM_getValue',
        'GM_setValue',
        'GM_deleteValue',
        'GM_addValueChangeListener',
        'GM_removeValueChangeListener',
        'GM_openInTab',
        'GM_info',
        'GM_setClipboard',
        'GM_registerMenuCommand',
        code
      );
    } catch (cspErr) {
      // Strict host CSP forbids `new Function`; existing instance remains untouched!
      return { ok: false, cspBlocked: true, error: cspErr };
    }

    hotSwapInProgress = true;
    try {
      if (typeof unmountCurrentInstance === 'function') {
        unmountCurrentInstance(true, {
          upgradedTo: cleanVer,
          silentToast: Boolean(options.silent)
        });
      }
      runner(
        typeof GM_xmlhttpRequest !== 'undefined' ? GM_xmlhttpRequest : undefined,
        typeof GM_getValue !== 'undefined' ? GM_getValue : undefined,
        typeof GM_setValue !== 'undefined' ? GM_setValue : undefined,
        typeof GM_deleteValue !== 'undefined' ? GM_deleteValue : undefined,
        typeof GM_addValueChangeListener !== 'undefined' ? GM_addValueChangeListener : undefined,
        typeof GM_removeValueChangeListener !== 'undefined' ? GM_removeValueChangeListener : undefined,
        typeof GM_openInTab !== 'undefined' ? GM_openInTab : undefined,
        typeof GM_info !== 'undefined' ? GM_info : undefined,
        typeof GM_setClipboard !== 'undefined' ? GM_setClipboard : undefined,
        typeof GM_registerMenuCommand !== 'undefined' ? GM_registerMenuCommand : undefined
      );
      return { ok: true, version: cleanVer };
    } catch (err) {
      hotSwapInProgress = false;
      console.error('[NCF] Hot-swap failed:', err);
      return { ok: false, error: err };
    }
  }

  async function triggerUnifiedMultiTabUpgrade(installUrl) {
    const origin = resolveUpdateOrigin();
    const isDirectGithubInstall = Boolean(installUrl && installUrl.includes('raw.githubusercontent.com'));
    const finalInstallUrl = installUrl || state.versionInfo?.installUrl || (origin ? `${origin}/notion-quick-capture.user.js` : APP.upstreamRawScriptUrl);
    const rawUrl = isDirectGithubInstall
      ? installUrl
      : (state.versionInfo?.rawUrl || (origin ? `${origin}/script/raw.txt` : APP.upstreamRawScriptUrl));
    const loadingToast = toast(L('正在拉取新版代码并同步升级所有已打开页面…', 'Upgrading & syncing all open tabs…'), { timeout: 15000 });

    let code = '';
    let targetVer = isDirectGithubInstall
      ? String(state.versionInfo?.upstreamVersion || state.versionInfo?.remoteVersion || '').trim().replace(/^v/i, '')
      : String(state.versionInfo?.remoteVersion || '').trim().replace(/^v/i, '');
    try {
      code = await fetchPublicUrlText(`${rawUrl}?t=${Date.now()}`, 20000);
      const parsedVer = parseUserscriptVersionHeader(code);
      if (parsedVer) targetVer = parsedVer;
    } catch (_) {}
    removeToast(loadingToast);

    // 1. Open Tampermonkey `.user.js` install tab so Tampermonkey persists the new version permanently for future tabs!
    openExternal(finalInstallUrl);

    // 2. Broadcast hot bundle to ALL open tabs across all domains via GM_setValue -> instant zero-reload hot-swap everywhere!
    if (code && targetVer && compareSemver(targetVer, APP.version) > 0) {
      patchPerfState({ versionCache: null });
      storage.set(APP.hotBundleKey, {
        version: targetVer,
        origin,
        sourceKind: isDirectGithubInstall ? 'github' : (origin ? 'worker' : 'github'),
        code,
        updatedAt: Date.now()
      });

      const swapRes = tryHotSwapWithCode(code, targetVer, { silent: false });
      if (swapRes.ok) {
        // Current tab already upgraded in-place without reloading!
        return;
      }
    }

    // 3. Fallback when current tab has strict CSP (e.g. Cloudflare / GitHub): auto-reload cleanly as soon as user returns from Tampermonkey tab!
    if (targetVer && compareSemver(targetVer, APP.version) > 0) {
      awaitingTmReturn = { targetVersion: targetVer, openedAt: Date.now() };
      toast(L(`已打开 Tampermonkey 更新页；点完「更新」切回本页后，当前页与其他已打开页面将自动同步为 v${targetVer}！`, `Click Update in Tampermonkey; all open tabs will sync to v${targetVer} automatically!`), {
        type: 'success',
        timeout: 9000
      });
    }
  }

  function handleRemoteHotBundleEvent(bundle) {
    if (!bundle || typeof bundle !== 'object') return;
    const targetVer = String(bundle.version || '').trim().replace(/^v/i, '');
    const code = String(bundle.code || '');
    if (!targetVer || compareSemver(targetVer, APP.version) <= 0) return;
    if (bundle.sourceKind !== 'github') {
      const expectedOrigin = resolveUpdateOrigin();
      if (bundle.origin && expectedOrigin && normalizeWorkerBase(bundle.origin) !== normalizeWorkerBase(expectedOrigin)) return;
    }

    const swapRes = tryHotSwapWithCode(code, targetVer, { silent: !state.panelOpen });
    if (!swapRes.ok && swapRes.cspBlocked) {
      // Strict-CSP tab: queue safe reload so switching to this tab upgrades it automatically
      scheduleOrRunSafeReload(targetVer, { reopenPanel: state.panelOpen });
    }
  }

  function handleRemoteSyncReloadEvent(payload) {
    const targetVer = String(payload?.targetVersion || '').trim().replace(/^v/i, '');
    if (!targetVer || compareSemver(targetVer, APP.version) <= 0) return;
    scheduleOrRunSafeReload(targetVer, { reopenPanel: state.panelOpen });
  }

  async function handleRemoteHighestVersionEvent(newVer) {
    const targetVer = String(newVer || '').trim().replace(/^v/i, '');
    if (!targetVer || compareSemver(targetVer, APP.version) <= 0) return;
    // Another tab just booted with a newer Tampermonkey version! Try hot-swap from cached bundle or cloud first:
    const cachedBundle = storage.get(APP.hotBundleKey, null);
    if (cachedBundle?.code && String(cachedBundle.version || '').replace(/^v/i, '') === targetVer) {
      const res = tryHotSwapWithCode(cachedBundle.code, targetVer, { silent: !state.panelOpen });
      if (res.ok) return;
    } else {
      try {
        const origin = resolveUpdateOrigin();
        const fallbackRaw = origin ? `${origin}/script/raw.txt` : APP.upstreamRawScriptUrl;
        let code = fallbackRaw ? await fetchPublicUrlText(`${fallbackRaw}?t=${Date.now()}`, 15000).catch(() => '') : '';
        let parsedVer = parseUserscriptVersionHeader(code);
        if (origin && APP.upstreamRawScriptUrl && (!parsedVer || compareSemver(parsedVer, targetVer) < 0)) {
          code = await fetchPublicUrlText(`${APP.upstreamRawScriptUrl}?t=${Date.now()}`, 15000);
          parsedVer = parseUserscriptVersionHeader(code);
        }
        if (code && parsedVer && compareSemver(parsedVer, APP.version) > 0) {
          const res = tryHotSwapWithCode(code, parsedVer, { silent: !state.panelOpen });
          if (res.ok) return;
        }
      } catch (_) {}
    }
    scheduleOrRunSafeReload(targetVer, { reopenPanel: state.panelOpen });
  }

  function onUpgradeWindowFocusReturn() {
    if (document.visibilityState === 'hidden') return;
    if (awaitingTmReturn && Date.now() - awaitingTmReturn.openedAt >= 900) {
      const targetVer = awaitingTmReturn.targetVersion;
      awaitingTmReturn = null;
      storage.set(APP.syncReloadKey, { targetVersion: targetVer, at: Date.now() });
      if (compareSemver(targetVer, APP.version) > 0) {
        scheduleOrRunSafeReload(targetVer, { reopenPanel: true });
        return;
      }
    }
    if (pendingUpgradeReloadVersion && compareSemver(pendingUpgradeReloadVersion, APP.version) > 0) {
      const targetVer = pendingUpgradeReloadVersion;
      pendingUpgradeReloadVersion = '';
      scheduleOrRunSafeReload(targetVer, { reopenPanel: state.panelOpen });
    }
  }

  function openVersionManager() {
    if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
    openCFSettingsPage('cf-version');
  }

  async function copyLatestCloudScriptCode() {
    const origin = resolveUpdateOrigin();
    const rawUrl = state.versionInfo?.rawUrl || (origin ? `${origin}/script/raw.txt` : APP.upstreamRawScriptUrl);
    const loadingToast = toast(L('正在拉取最新脚本源码…', 'Fetching latest userscript code…'), { timeout: 20000 });
    try {
      const code = await fetchPublicUrlText(`${rawUrl}?t=${Date.now()}`, 25000);
      if (!code || !code.includes('==UserScript==')) {
        throw new Error(L('云端尚未上传有效的脚本代码', 'No valid userscript found on cloud'));
      }
      await copyText(code);
      removeToast(loadingToast);
      const verLabel = state.versionInfo?.remoteVersion ? `v${state.versionInfo.remoteVersion} ` : '';
      toast(L(`已复制云端 ${verLabel}完整源码！打开 Tampermonkey 粘贴保存即可`, 'Copied full userscript source to clipboard!'), {
        type: 'success',
        duration: 6000
      });
    } catch (err) {
      removeToast(loadingToast);
      toast(err.message || L('拉取云端源码失败', 'Failed to copy cloud source'), { type: 'error' });
    }
  }

  // [#5] Scheduled Selection Push & Timed Reminders (飞书 / 邮件 / 企业微信)
  function toLocalDatetimeInputValue(ts) {
    const d = new Date(ts);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }

  function computePresetReminder(preset) {
    const now = new Date();
    if (preset === '5m') return { ts: Date.now() + 5 * 60 * 1000, label: '5 分钟后' };
    if (preset === '15m') return { ts: Date.now() + 15 * 60 * 1000, label: '15 分钟后' };
    if (preset === '30m') return { ts: Date.now() + 30 * 60 * 1000, label: '30 分钟后' };
    if (preset === '1h') return { ts: Date.now() + 3600 * 1000, label: '1 小时后' };
    if (preset === '2h') return { ts: Date.now() + 2 * 3600 * 1000, label: '2 小时后' };
    if (preset === 'tonight') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0);
      if (d.getTime() <= Date.now() + 2 * 60000) d.setDate(d.getDate() + 1);
      return { ts: d.getTime(), label: '今晚 21:00' };
    }
    if (preset === 'tomorrow') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0);
      return { ts: d.getTime(), label: '明早 09:00' };
    }
    if (preset === 'tomorrow-pm') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 14, 0, 0);
      return { ts: d.getTime(), label: '明天 14:00' };
    }
    if (preset === '3d') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 9, 30, 0);
      return { ts: d.getTime(), label: '3 天后' };
    }
    return { ts: 0, label: '' };
  }

  function activeNotifyChannelsInfo() {
    const ch = state.config.cf?.notifyChannels || CF_NOTIFY_DEFAULTS;
    const items = [
      { id: 'feishu', label: '飞书', active: Boolean(ch.feishuEnabled && String(ch.feishuWebhook || '').trim()) },
      { id: 'wecom', label: '企业微信', active: Boolean(ch.wecomEnabled && String(ch.wecomWebhook || '').trim()) },
      { id: 'email', label: '邮件', active: Boolean(ch.emailEnabled && String(ch.emailTo || '').trim()) }
    ];
    return {
      items,
      enabledList: items.filter((i) => i.active).map((i) => i.label),
      channels: ch
    };
  }

  async function scheduleCFReminderForRecord(record, dueAt, note = '') {
    if (!dueAt || dueAt <= Date.now()) return;
    if (!cfWorkerReady()) {
      toast(L('尚未配置 CF Worker，无法创建云端定时推送', 'CF Worker not configured'), { type: 'error' });
      return;
    }
    const { channels } = activeNotifyChannelsInfo();
    await cfWorkerRequest('POST', '/api/reminders', {
      title: record?.title || '速记定时推送',
      note,
      body: record?.content || record?.title || '',
      sourceTitle: record?.sourceTitle || '',
      url: record?.url || record?.sourceUrl || location.href,
      dueAt,
      channels
    });
  }

  async function refreshCFRemindersList() {
    if (!cfWorkerReady()) return;
    try {
      const res = await cfWorkerRequest('GET', '/api/reminders');
      state.cfRuntime.reminders = Array.isArray(res.reminders) ? res.reminders : [];
      if (state.view === 'settings' && state.settingsPage === 'cf-cron') refreshSettingsView();
    } catch (_) {}
  }

  async function cancelCFReminder(remId) {
    if (!remId || !cfWorkerReady()) return;
    try {
      const res = await cfWorkerRequest('DELETE', `/api/reminders/${encodeURIComponent(remId)}`);
      state.cfRuntime.reminders = Array.isArray(res.reminders) ? res.reminders : [];
      if (state.view === 'settings' && state.settingsPage === 'cf-cron') refreshSettingsView();
      toast(L('已取消该定时推送任务', 'Scheduled push cancelled'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('取消失败', 'Cancel failed'), { type: 'error' });
    }
  }

  async function submitScheduledPushFromDialog(immediate = false) {
    const card = ui.dialogCard;
    if (!card) return;
    if (!cfWorkerReady()) {
      closeDialog();
      if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
      openCFSettingsPage('cf-core');
      throw new Error(L('请先填写并保存 Cloudflare Worker 地址与密钥', 'Configure CF Worker URL & token first'));
    }
    const { enabledList, channels } = activeNotifyChannelsInfo();
    if (!enabledList.length) {
      closeDialog();
      if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
      openCFSettingsPage('cf-cron');
      throw new Error(L('请先开启并填写至少一个推送渠道（飞书 / 企业微信 / 邮件）', 'Enable at least one push channel first'));
    }

    const note = String(card.querySelector('.push-note-input')?.value || '').trim();
    const bodyText = String(card.querySelector('.push-body-textarea')?.value || '').trim();
    const includeUrl = Boolean(card.querySelector('.push-include-url')?.checked);
    const dtVal = String(card.querySelector('.push-custom-dt')?.value || '');
    const dueAt = Date.parse(dtVal);

    if (!bodyText && !note) {
      throw new Error(L('请填写推送说明或要推送的文字内容', 'Enter a note or content to push'));
    }
    if (!immediate && (!Number.isFinite(dueAt) || dueAt <= Date.now())) {
      throw new Error(L('请选择一个未来的推送时间', 'Choose a future time'));
    }

    const pageSource = state.dialog?.pushSource || currentPageSource();
    const res = await cfWorkerRequest('POST', '/api/reminders', {
      title: note || truncate(bodyText.split('\n')[0] || pageSource.title || '网页摘录', 48),
      note,
      body: bodyText,
      sourceTitle: includeUrl ? (pageSource.title || '') : '',
      url: includeUrl ? (pageSource.url || '') : '',
      dueAt: immediate ? Date.now() : dueAt,
      immediate,
      channels
    });

    const targetNames = (res.targetChannels || enabledList).join('、');
    if (immediate) {
      if (Array.isArray(res.errors) && res.errors.length && !(Array.isArray(res.sent) && res.sent.length)) {
        throw new Error(res.errors.join('；'));
      }
      closeDialog();
      const sentNames = (Array.isArray(res.sent) && res.sent.length ? res.sent : (res.targetChannels || enabledList)).join('、');
      if (Array.isArray(res.errors) && res.errors.length) {
        toast(L(`部分推送成功（${sentNames}），失败：${res.errors.join('；')}`, `Partially sent (${sentNames}); errors: ${res.errors.join('; ')}`), { type: 'error' });
      } else {
        toast(L(`已立即推送至：${sentNames}`, `Pushed now to: ${sentNames}`), { type: 'success' });
      }
    } else {
      closeDialog();
      const timeStr = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(dueAt));
      toast(L(`已设定 ${timeStr} 定时推送至：${targetNames}`, `Scheduled ${timeStr} push to ${targetNames}`), { type: 'success' });
      refreshCFRemindersList();
    }
  }

  function openScheduledPushDialog(options = {}) {
    const selectedText = String(options.text ?? state.selection?.text ?? '').trim();
    const source = options.source || currentPageSource();
    hideSelectionPill();

    const { items, enabledList } = activeNotifyChannelsInfo();
    const workerOk = cfWorkerReady();
    const defaultTs = Date.now() + 30 * 60 * 1000;
    const defaultLocal = toLocalDatetimeInputValue(defaultTs);

    const presets = [
      ['5m', '5 分钟后'],
      ['15m', '15 分钟后'],
      ['30m', '30 分钟后'],
      ['1h', '1 小时后'],
      ['2h', '2 小时后'],
      ['tonight', '今晚 21:00'],
      ['tomorrow', '明早 09:00'],
      ['tomorrow-pm', '明天 14:00']
    ];

    showDialog({
      type: 'custom-html',
      icon: 'bell',
      keepOpenOnConfirm: true,
      pushSource: source,
      title: L('定时推送到已开启渠道', 'Schedule Multi-Channel Push'),
      secondaryLabel: L('立即推送', 'Push now'),
      secondaryAction: 'push-send-immediately',
      confirmLabel: L('确认定时推送', 'Schedule push'),
      html: `
        <div class="push-ch-bar">
          <span style="font-weight:600;color:var(--ink-2)">推送渠道：</span>
          ${items.map((ch) => `<span class="push-ch-tag${ch.active ? ' on' : ''}">${ch.active ? '✓ ' : ''}${escapeHTML(ch.label)}</span>`).join('')}
          <div class="flex-spacer"></div>
          <button type="button" class="bar-chip" style="height:21px;font-size:10px" data-action="push-open-channel-settings">${!workerOk ? '连接云端' : enabledList.length ? '管理渠道' : '去开启渠道'}</button>
        </div>
        ${!workerOk ? `<div class="ai-hint" style="color:var(--red);margin:-4px 0 8px">尚未连接 Cloudflare Worker，请先点右上角「连接云端」。</div>` : (!enabledList.length ? `<div class="ai-hint" style="color:var(--red);margin:-4px 0 8px">当前还没有开启任何推送渠道，请点右上角「去开启渠道」开启飞书 / 企微 / 邮件。</div>` : `<div class="ai-hint" style="margin:-4px 0 8px">已开启 <b>${enabledList.join(' + ')}</b>，到点将同时推送给全部已开启渠道。</div>`)}

        <div class="field-label" style="margin-top:6px">推送说明 / 备注</div>
        <input type="text" class="text-input push-note-input" spellcheck="false" placeholder="填写推送说明（如：下班前处理、复盘这段内容…）" value="${escapeAttr(options.note || '')}" />

        <div class="field-label" style="margin-top:10px">推送内容（自动带入选中文字，可修改）</div>
        <textarea class="push-textarea push-body-textarea" spellcheck="false" placeholder="要推送的文字内容…">${escapeHTML(selectedText)}</textarea>
        <label class="check-option" style="margin-top:6px;display:inline-flex">
          <input type="checkbox" class="push-include-url" checked />
          <span style="font-size:11px;color:var(--ink-2)">附带当前网页标题与链接</span>
        </label>

        <div class="field-label" style="margin-top:10px">选择推送时间（CF Cron 1 分钟级精度）</div>
        <div class="push-preset-grid">
          ${presets.map(([id, label]) => `<button type="button" class="push-preset-btn${id === '30m' ? ' active' : ''}" data-action="select-push-preset" data-preset="${id}">${label}</button>`).join('')}
        </div>
        <input type="datetime-local" class="text-input push-custom-dt" value="${escapeAttr(defaultLocal)}" />
      `,
      onConfirm: () => submitScheduledPushFromDialog(false)
    });
    const bodyArea = ui.dialogCard?.querySelector('.push-body-textarea');
    if (bodyArea) bodyArea.value = selectedText;
  }

  function openReminderDialog(context = 'composer') {
    if (context === 'edit' && state.edit?.record) {
      openScheduledPushDialog({
        text: state.edit.text || state.edit.record.content || '',
        note: state.edit.record.title || '',
        source: { title: state.edit.sourceTitle || state.edit.record.title || '', url: state.edit.record.url || state.edit.sourceUrl || location.href }
      });
      return;
    }
    if (context === 'tools') {
      openScheduledPushDialog({ text: state.selection?.text || '' });
      return;
    }
    const defaultLocal = toLocalDatetimeInputValue(Date.now() + 30 * 60 * 1000);
    showDialog({
      type: 'custom-html',
      icon: 'bell',
      title: L('保存速记后定时推送', 'Schedule Reminder After Save'),
      html: `
        <div class="dialog-copy">${L('保存这条速记时，同时按设定时间推送到你已开启的全部渠道（飞书 / 企业微信 / 邮件）。', 'Pushes to all enabled channels at the scheduled time.')}</div>
        <div class="push-preset-grid" style="margin:10px 0">
          <button type="button" class="push-preset-btn" data-action="pick-reminder-preset" data-context="composer" data-preset="15m">15 分钟后</button>
          <button type="button" class="push-preset-btn active" data-action="pick-reminder-preset" data-context="composer" data-preset="30m">30 分钟后</button>
          <button type="button" class="push-preset-btn" data-action="pick-reminder-preset" data-context="composer" data-preset="1h">1 小时后</button>
          <button type="button" class="push-preset-btn" data-action="pick-reminder-preset" data-context="composer" data-preset="tonight">今晚 21:00</button>
          <button type="button" class="push-preset-btn" data-action="pick-reminder-preset" data-context="composer" data-preset="tomorrow">明早 09:00</button>
          ${state.composer.reminderAt ? `<button type="button" class="push-preset-btn" data-action="clear-composer-reminder">${L('取消提醒', 'Clear')}</button>` : ''}
        </div>
        <input type="datetime-local" class="text-input reminder-custom-dt" value="${escapeAttr(defaultLocal)}" />
      `,
      confirmLabel: L('设定提醒', 'Set reminder'),
      onConfirm: async () => {
        const input = ui.dialogCard?.querySelector('.reminder-custom-dt');
        const ts = Date.parse(input?.value || '');
        if (!Number.isFinite(ts) || ts <= Date.now()) {
          throw new Error(L('请选择一个未来的时间', 'Choose a future time'));
        }
        const label = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
        state.composer.reminderAt = ts;
        state.composer.reminderLabel = label;
        renderComposer();
        toast(L(`将在保存速记后于 ${label} 推送提醒`, `Will push at ${label} once saved`), { type: 'success' });
      }
    });
  }

  // [#6] Daily AI Knowledge Digest & Random Walk Config Sync
  async function syncDigestConfigToWorker(overridePatch = null, options = {}) {
    if (!cfWorkerReady()) {
      if (!options.silent) toast(L('请先填写并保存 Cloudflare Worker 地址与密钥', 'Configure CF Worker first'), { type: 'error' });
      return false;
    }
    const cf = Object.assign({}, state.config.cf, overridePatch || {});
    const genAi = typeof rawAiConfigOf === 'function' ? rawAiConfigOf('general') : aiConfigOf('general');
    await cfWorkerRequest('PUT', '/api/digest/config', {
      enabled: Boolean(cf.digestEnabled), // Strictly controlled by user switch!
      pushTime: cf.digestTime || '08:30',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
      randomCount: Number(cf.digestRandomCount) || 3,
      notionToken: state.config.token || '',
      databaseId: state.config.databaseId || '',
      databaseUrl: state.config.databaseUrl || '',
      aiModel: cf.aiModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      customAiBaseUrl: genAi?.baseUrl || '',
      customAiKey: genAi?.apiKey || '',
      customAiModel: genAi?.model || '',
      channels: cf.notifyChannels || {}
    });
    return true;
  }

  async function triggerDigestRunNow() {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker', 'Configure CF Worker first'), { type: 'error' });
      return;
    }
    state.cfRuntime.digestBusy = true;
    if (state.view === 'settings') refreshSettingsView();
    try {
      await syncDigestConfigToWorker(null, { silent: true });
      const res = await cfWorkerRequest('POST', '/api/digest/run', {}, { timeout: 45000 });
      if (res.skipped) {
        toast(L(`未发送：${res.reason || '暂无可汇总内容'}`, 'Digest skipped: no notes'), { type: 'error' });
      } else if (Array.isArray(res.errors) && res.errors.length && !(Array.isArray(res.sent) && res.sent.length)) {
        toast(L(`知识日报推送失败：${res.errors.join('；')}`, `Digest push failed: ${res.errors.join('; ')}`), { type: 'error' });
      } else if (Array.isArray(res.errors) && res.errors.length) {
        toast(L(`知识日报部分推送（成功：${(res.sent || []).join(', ')}；失败：${res.errors.join('；')}）`, 'Digest partially sent'), { type: 'error' });
      } else {
        toast(L(`知识日报已推送（通道：${(res.sent || []).join(', ') || '已完成'}）`, 'Daily digest sent!'), { type: 'success' });
      }
    } catch (err) {
      toast(err.message || L('试推知识日报失败', 'Digest push failed'), { type: 'error' });
    } finally {
      state.cfRuntime.digestBusy = false;
      if (state.view === 'settings') refreshSettingsView();
    }
  }

  // [#8 Auto] Automatic Cloud Settings Persistence (`GET/PUT /api/settings`)
  let autoCloudPushTimer = null;

  function scheduleAutoCloudSettingsPush(delay = 2000) {
    if (!cfWorkerReady() || state.config?.cf?.autoCloudSync === false) return;
    clearTimeout(autoCloudPushTimer);
    autoCloudPushTimer = setTimeout(() => {
      pushAutoCloudSettingsNow({ silent: true });
    }, delay);
  }

  async function pushAutoCloudSettingsNow(options = {}) {
    clearTimeout(autoCloudPushTimer);
    const workerUrl = options.workerUrl || state.config?.cf?.workerUrl || '';
    const workerToken = options.workerToken ?? state.config?.cf?.workerToken ?? '';
    if (!normalizeWorkerBase(workerUrl) || !String(workerToken || '').trim()) {
      if (!options.silent) {
        toast(L('请先配置 Cloudflare Worker 地址与密钥', 'Configure CF Worker first'), { type: 'error' });
      }
      return false;
    }
    state.cfRuntime.autoSyncBusy = true;
    if (!options.silent && state.view === 'settings') refreshSettingsView();
    try {
      const updatedAt = Number(state.config?.configUpdatedAt) || Date.now();
      const plainBundle = {
        config: state.config,
        pageStore: state.pageStore || {},
        meta: state.meta || {}
      };
      let reqBody;
      if (typeof crypto !== 'undefined' && crypto.subtle) {
        const envelope = await encryptObjectWithPassphrase(plainBundle, String(workerToken).trim());
        reqBody = {
          version: 2,
          encrypted: true,
          updatedAt,
          envelope
        };
      } else {
        reqBody = Object.assign({ version: 1, updatedAt }, plainBundle);
      }
      const res = await cfWorkerRequest('PUT', '/api/settings', reqBody, { workerUrl, workerToken });
      state.cfRuntime.lastAutoSyncAt = Number(res?.updatedAt) || updatedAt;
      patchPerfState({ lastAutoCloudPullAt: Date.now(), lastAutoCloudWorker: workerUrl });
      if (!options.silent) {
        toast(L('全部设置已保存至 Cloudflare 云端', 'All settings saved to Cloudflare!'), { type: 'success' });
      }
      return true;
    } catch (err) {
      if (!options.silent) {
        toast(err.message || L('云端保存设置失败', 'Failed to push settings to CF'), { type: 'error' });
      }
      return false;
    } finally {
      state.cfRuntime.autoSyncBusy = false;
      if (!options.silent && state.view === 'settings') refreshSettingsView();
    }
  }

  function mergePageStores(localStore, cloudStore) {
    const out = {};
    const keys = new Set([
      ...Object.keys(localStore && typeof localStore === 'object' ? localStore : {}),
      ...Object.keys(cloudStore && typeof cloudStore === 'object' ? cloudStore : {})
    ]);
    for (const key of keys) {
      const loc = localStore?.[key];
      const cld = cloudStore?.[key];
      if (!loc && cld) {
        out[key] = cld;
        continue;
      }
      if (loc && !cld) {
        out[key] = loc;
        continue;
      }
      if (!loc && !cld) continue;
      const seenHl = new Set();
      const mergedHighlights = [];
      const hlSource = ((cld?.updatedAt || 0) >= (loc?.updatedAt || 0))
        ? [...(cld?.highlights || []), ...(loc?.highlights || [])]
        : [...(loc?.highlights || []), ...(cld?.highlights || [])];
      for (const h of hlSource) {
        if (!h || !h.exact) continue;
        const dedupKey = h.id || `${h.exact}::${h.prefix || ''}::${h.suffix || ''}`;
        if (seenHl.has(dedupKey)) continue;
        seenHl.add(dedupKey);
        mergedHighlights.push(h);
      }
      const cldBmTs = Number(cld?.bookmark?.updatedAt ?? cld?.bookmark?.savedAt ?? 0);
      const locBmTs = Number(loc?.bookmark?.updatedAt ?? loc?.bookmark?.savedAt ?? 0);
      const bookmark = (cld?.bookmark && (!loc?.bookmark || cldBmTs > locBmTs))
        ? cld.bookmark
        : (loc?.bookmark || cld?.bookmark || null);
      if (mergedHighlights.length || bookmark) {
        out[key] = {
          title: cld?.title || loc?.title || '',
          highlights: mergedHighlights,
          ...(bookmark ? { bookmark } : {}),
          updatedAt: Math.max(Number(loc?.updatedAt) || 0, Number(cld?.updatedAt) || 0) || Date.now()
        };
      }
    }
    return out;
  }

  async function pullAndMergeAutoCloudSettings(options = {}) {
    clearTimeout(autoCloudPushTimer);
    const workerUrl = normalizeWorkerBase(options.workerUrl || state.config?.cf?.workerUrl || '');
    const workerToken = String(options.workerToken ?? state.config?.cf?.workerToken ?? '').trim();
    if (!workerUrl || !workerToken) return false;
    if (!options.forcePull && state.config?.cf?.autoCloudSync === false) return false;
    if (options.bootAuto && !options.forcePull && !options.onConnect && state.config?.token && state.config?.databaseId) {
      const perf = readPerfState();
      if (perf.lastAutoCloudWorker === workerUrl && Date.now() - Number(perf.lastAutoCloudPullAt || 0) < PERF_CLOUD_PULL_COOLDOWN_MS) {
        return true;
      }
    }

    state.cfRuntime.autoSyncBusy = true;
    if (!options.silent && state.view === 'settings') refreshSettingsView();
    try {
      // Auto-sync Worker's configured MAIL_DOMAIN if local mailDomain is still empty (cached 30 min across tabs)
      const perfBefore = readPerfState();
      if (options.onConnect || (!state.config?.cf?.mailDomain && Date.now() - Number(perfBefore.mailDomainCheckedAt || 0) >= PERF_MAIL_DOMAIN_CHECK_MS)) {
        try {
          const pingRes = await cfWorkerRequest('GET', '/api/ping', undefined, { workerUrl, workerToken });
          patchPerfState({ mailDomainCheckedAt: Date.now() });
          const serverMailDomain = String(pingRes?.capabilities?.mailDomain || '').trim();
          if (serverMailDomain && !state.config?.cf?.mailDomain) {
            saveConfig({ cf: Object.assign({}, state.config.cf, { mailDomain: serverMailDomain }) }, { fromCloudSync: true });
          }
        } catch (_) {}
      }
      const res = await cfWorkerRequest('GET', '/api/settings', undefined, { workerUrl, workerToken });
      patchPerfState({ lastAutoCloudPullAt: Date.now(), lastAutoCloudWorker: workerUrl });
      if (!res?.hasSettings || !res?.settings) {
        // Cloud has no settings yet -> immediately back up current local settings to CF KV!
        await pushAutoCloudSettingsNow({ silent: true, workerUrl, workerToken });
        if (!options.silent && !options.onConnect) {
          toast(L('云端尚无备份，已将当前本机设置初始化保存到 Cloudflare', 'Initialized cloud settings from local config'), { type: 'success' });
        }
        return true;
      }

      let cloudRecord = res.settings;
      if (cloudRecord?.encrypted && cloudRecord?.envelope) {
        const decrypted = await decryptObjectWithPassphrase(cloudRecord.envelope, workerToken);
        cloudRecord = Object.assign({}, decrypted, {
          updatedAt: Number(cloudRecord.updatedAt ?? decrypted?.updatedAt) || 0
        });
      }
      const cloudUpdatedAt = Number(cloudRecord.updatedAt ?? cloudRecord.config?.configUpdatedAt) || 0;
      const localUpdatedAt = Number(state.config?.configUpdatedAt) || 0;
      const cloudCfg = normalizeConfigObject(cloudRecord.config || {});
      const localCfg = state.config;

      const isInitialPairMerge = Boolean(options.onConnect && !localUpdatedAt && !state.cfRuntime.lastAutoSyncAt);
      const cloudNewer = Boolean(cloudUpdatedAt > localUpdatedAt);
      const cloudAuthoritative = Boolean(options.forcePull || (cloudNewer && !isInitialPairMerge));
      const localNeedsHydration = Boolean(
        options.onConnect
        || (!localCfg.token && cloudCfg.token)
        || (!localCfg.databaseId && cloudCfg.databaseId)
      );
      const shouldUnionMerge = Boolean(!cloudAuthoritative && (isInitialPairMerge || (localNeedsHydration && !cloudNewer)));

      // Handle pageStore & meta strictly according to timestamp / pairing semantics
      const cloudPageStore = (cloudRecord.pageStore && typeof cloudRecord.pageStore === 'object') ? cloudRecord.pageStore : {};
      const storedPages = storage.get(APP.highlightsKey, {});
      const allLocalKeys = new Set([
        ...Object.keys(storedPages && typeof storedPages === 'object' ? storedPages : {}),
        ...Object.keys(state.pageStore || {})
      ]);
      let pageStoreChanged = false;
      if (options.forcePull) {
        const nextStore = {};
        for (const k of allLocalKeys) {
          if (!cloudPageStore[k]) nextStore[k] = null;
        }
        for (const [k, v] of Object.entries(cloudPageStore)) {
          nextStore[k] = v;
        }
        state.pageStore = nextStore;
        persistPageStore({ fromCloudSync: true });
        pageStoreChanged = true;
      } else if (cloudAuthoritative) {
        const nextStore = {};
        const allKeys = new Set([...allLocalKeys, ...Object.keys(cloudPageStore)]);
        for (const k of allKeys) {
          const loc = state.pageStore?.[k] ?? storedPages?.[k];
          const cld = cloudPageStore[k];
          if (cld && loc) {
            nextStore[k] = Number(cld.updatedAt || 0) >= Number(loc.updatedAt || 0) ? cld : loc;
          } else if (cld && !loc) {
            nextStore[k] = cld;
          } else if (!cld && loc) {
            if (cloudUpdatedAt > Number(loc.updatedAt || 0)) {
              nextStore[k] = null;
            } else {
              nextStore[k] = loc;
            }
          }
        }
        state.pageStore = nextStore;
        persistPageStore({ fromCloudSync: true });
        pageStoreChanged = true;
      } else if (shouldUnionMerge && Object.keys(cloudPageStore).length) {
        state.pageStore = mergePageStores(state.pageStore, cloudPageStore);
        persistPageStore({ fromCloudSync: true });
        pageStoreChanged = true;
      }

      if (options.forcePull && cloudRecord.meta && typeof cloudRecord.meta === 'object') {
        state.meta = Object.assign({}, cloudRecord.meta);
        persistMeta({ fromCloudSync: true });
      } else if ((cloudAuthoritative || shouldUnionMerge) && cloudRecord.meta && typeof cloudRecord.meta === 'object' && Object.keys(cloudRecord.meta).length) {
        const nextMeta = Object.assign({}, state.meta || {});
        for (const [id, entry] of Object.entries(cloudRecord.meta)) {
          const prev = nextMeta[id];
          if (!prev || (entry?.updatedAt || 0) >= (prev?.updatedAt || 0)) {
            nextMeta[id] = entry;
          }
        }
        state.meta = nextMeta;
        persistMeta({ fromCloudSync: true });
      }

      if (cloudAuthoritative || shouldUnionMerge) {
        const preferCloud = (cldVal, locVal) => {
          if (cloudAuthoritative) return cldVal !== '' && cldVal != null ? cldVal : locVal;
          return locVal !== '' && locVal != null ? locVal : cldVal;
        };

        let nextSaveTargets;
        let nextTemplates;
        let nextBlockedDomains;
        let nextMailList;
        let nextMailActive;
        let nextR2PublicBase;
        let nextAi;
        let nextNotify;
        let nextFwd;
        let nextConfigUpdatedAt;

        if (cloudAuthoritative) {
          nextSaveTargets = Array.isArray(cloudCfg.saveTargets) ? cloudCfg.saveTargets : [];
          nextTemplates = Array.isArray(cloudCfg.templates) ? cloudCfg.templates : [];
          nextBlockedDomains = Array.isArray(cloudCfg.blockedDomains) ? cloudCfg.blockedDomains : [];
          nextMailList = Array.isArray(cloudCfg.cf?.mailAddresses) ? cloudCfg.cf.mailAddresses : [];
          const cldActive = String(cloudCfg.cf?.mailActiveAddress ?? '');
          nextMailActive = nextMailList.length ? (cldActive || nextMailList[0].address) : '';
          nextR2PublicBase = String(cloudCfg.cf?.r2PublicBase ?? '');
          const buildAuthAiKind = (kind) => {
            const cAi = cloudCfg.ai?.[kind] || {};
            return Object.assign({}, AI_DEFAULTS[kind], cAi, {
              baseUrl: String(cAi.baseUrl ?? ''),
              apiKey: String(cAi.apiKey ?? ''),
              model: String(cAi.model ?? '')
            });
          };
          nextAi = {
            translate: buildAuthAiKind('translate'),
            general: buildAuthAiKind('general')
          };
          nextNotify = Object.assign({}, CF_NOTIFY_DEFAULTS, cloudCfg.cf?.notifyChannels || {});
          nextFwd = Object.assign({}, FORWARDER_DEFAULTS, cloudCfg.forwarders || {});
          nextConfigUpdatedAt = cloudUpdatedAt || Date.now();
        } else {
          const targetMap = new Map();
          for (const item of [...(localCfg.saveTargets || []), ...(cloudCfg.saveTargets || [])]) {
            if (item?.databaseId && !targetMap.has(item.databaseId)) targetMap.set(item.databaseId, item);
          }
          nextSaveTargets = Array.from(targetMap.values());

          const tplList = [];
          const seenTpl = new Set();
          for (const tpl of [...(localCfg.templates || []), ...(cloudCfg.templates || [])]) {
            if (tpl?.id && !seenTpl.has(tpl.id)) {
              seenTpl.add(tpl.id);
              tplList.push(tpl);
            }
          }
          nextTemplates = tplList;

          nextBlockedDomains = [...new Set([...(localCfg.blockedDomains || []), ...(cloudCfg.blockedDomains || [])])];

          const mailList = [];
          const seenMail = new Set();
          for (const m of [...(localCfg.cf?.mailAddresses || []), ...(cloudCfg.cf?.mailAddresses || [])]) {
            const addr = String(m?.address || '').toLowerCase();
            if (addr && !seenMail.has(addr)) {
              seenMail.add(addr);
              mailList.push(m);
            }
          }
          nextMailList = mailList;
          nextMailActive = preferCloud(cloudCfg.cf?.mailActiveAddress, localCfg.cf?.mailActiveAddress) || (mailList[0]?.address || '');
          nextR2PublicBase = preferCloud(cloudCfg.cf?.r2PublicBase, localCfg.cf?.r2PublicBase) || '';

          const mergeHydrateAiKind = (kind) => {
            const cAi = cloudCfg.ai?.[kind] || {};
            const lAi = localCfg.ai?.[kind] || {};
            return Object.assign({}, AI_DEFAULTS[kind], cAi, lAi, {
              baseUrl: lAi.baseUrl || cAi.baseUrl || '',
              apiKey: lAi.apiKey || cAi.apiKey || '',
              model: lAi.model || cAi.model || ''
            });
          };
          nextAi = {
            translate: mergeHydrateAiKind('translate'),
            general: mergeHydrateAiKind('general')
          };

          nextNotify = Object.assign({}, CF_NOTIFY_DEFAULTS, cloudCfg.cf?.notifyChannels || {}, localCfg.cf?.notifyChannels || {});
          for (const [k, v] of Object.entries(cloudCfg.cf?.notifyChannels || {})) {
            if (localCfg.cf?.notifyChannels?.[k] === '' || localCfg.cf?.notifyChannels?.[k] === false) {
              nextNotify[k] = v;
            }
          }
          nextFwd = Object.assign({}, FORWARDER_DEFAULTS, cloudCfg.forwarders || {}, localCfg.forwarders || {});
          for (const [k, v] of Object.entries(cloudCfg.forwarders || {})) {
            if (localCfg.forwarders?.[k] === '' || localCfg.forwarders?.[k] === false) {
              nextFwd[k] = v;
            }
          }
          nextConfigUpdatedAt = Math.max(cloudUpdatedAt, localUpdatedAt) || Date.now();
        }

        const baseWinner = cloudAuthoritative ? cloudCfg : Object.assign({}, cloudCfg, localCfg);
        const mergedConfig = normalizeConfigObject(Object.assign({}, baseWinner, {
          token: preferCloud(cloudCfg.token, localCfg.token) || '',
          workspaceName: preferCloud(cloudCfg.workspaceName, localCfg.workspaceName) || '',
          parentPageId: preferCloud(cloudCfg.parentPageId, localCfg.parentPageId) || '',
          parentPageTitle: preferCloud(cloudCfg.parentPageTitle, localCfg.parentPageTitle) || '',
          notionConfigPageId: preferCloud(cloudCfg.notionConfigPageId, localCfg.notionConfigPageId) || '',
          databaseId: preferCloud(cloudCfg.databaseId, localCfg.databaseId) || '',
          databaseTitle: preferCloud(cloudCfg.databaseTitle, localCfg.databaseTitle) || '速记收件箱',
          databaseUrl: preferCloud(cloudCfg.databaseUrl, localCfg.databaseUrl) || '',
          welcomeDismissed: Boolean(cloudCfg.welcomeDismissed || localCfg.welcomeDismissed || cloudCfg.databaseId || localCfg.databaseId),
          saveTargets: nextSaveTargets,
          templates: nextTemplates,
          blockedDomains: nextBlockedDomains,
          ai: nextAi,
          forwarders: nextFwd,
          cf: Object.assign({}, CF_DEFAULTS, cloudCfg.cf || {}, cloudAuthoritative ? {} : (localCfg.cf || {}), {
            workerUrl,
            workerToken,
            r2PublicBase: nextR2PublicBase,
            mailAddresses: nextMailList,
            mailActiveAddress: nextMailActive,
            notifyChannels: nextNotify,
            autoCloudSync: cloudAuthoritative ? (cloudCfg.cf?.autoCloudSync !== false) : (localCfg.cf?.autoCloudSync !== false)
          }),
          configUpdatedAt: nextConfigUpdatedAt
        }));

        saveConfig(mergedConfig, { fromCloudSync: true, allowClearVault: cloudAuthoritative });
        state.cfRuntime.lastAutoSyncAt = cloudUpdatedAt || Date.now();
        state.setup.token = state.config.token || '';
        state.setup.databaseName = state.config.databaseTitle || '速记收件箱';
        state.api = state.config.token ? new NotionAPI(state.config.token) : null;
        if (state.config.token && state.config.databaseId) {
          state.ready = false;
          ensureReady({ refresh: true }).catch(() => {});
        }
        if (pageStoreChanged && document.body) {
          const validIds = new Set(
            ((typeof currentPageStoreEntry === 'function' ? currentPageStoreEntry() : null)?.highlights || [])
              .map((h) => h?.id)
              .filter(Boolean)
          );
          document.querySelectorAll('mark[data-nqc-hl-id]:not([data-nqc-hl-temp="1"])').forEach((mark) => {
            const id = mark.getAttribute('data-nqc-hl-id');
            if (id && !validIds.has(id)) {
              const parent = mark.parentNode;
              if (!parent) return;
              while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
              parent.removeChild(mark);
              parent.normalize?.();
            }
          });
        }
        if (typeof restorePageHighlights === 'function') restorePageHighlights();
        if (typeof refreshPageContextBanners === 'function') refreshPageContextBanners();
        startTempMailAutoPoll();
        renderComposer();
        if (state.view === 'settings') refreshSettingsView();
        else if (state.view === 'ai') {
          if (state.ai.view === 'settings') renderAISettings();
          else if (state.ai.view === 'chat') renderAIView();
        }
        if (state.tab === 'tools' && state.view === 'main') renderToolsPane();

        // If initial pair merge combined extra local fields that weren't in cloud yet, push the merged superset back!
        if (shouldUnionMerge && (isInitialPairMerge || localUpdatedAt > cloudUpdatedAt)) {
          pushAutoCloudSettingsNow({ silent: true, workerUrl, workerToken });
        }

        if (!options.silent) {
          toast(L('已从 Cloudflare 云端自动恢复全部设置！', 'Restored all settings from Cloudflare!'), { type: 'success' });
        }
      } else if (localUpdatedAt > cloudUpdatedAt) {
        await pushAutoCloudSettingsNow({ silent: true, workerUrl, workerToken });
      } else {
        state.cfRuntime.lastAutoSyncAt = cloudUpdatedAt;
      }
      return true;
    } catch (err) {
      if (!options.silent) {
        toast(err.message || L('拉取云端设置失败', 'Failed to pull settings from CF'), { type: 'error' });
      }
      return false;
    } finally {
      state.cfRuntime.autoSyncBusy = false;
      if (!options.silent && state.view === 'settings') refreshSettingsView();
    }
  }

  // [#8 Notion] Store & Recover Cloudflare Worker Config inside User's Notion (`⚙️ NCF 系统配置`)
  function buildNotionConfigBlocks(payload) {
    const cf = payload.cf || {};
    const summaryLines = [
      '🔒 NCF 云端配置中心（由油猴脚本自动读写，请勿公开分享此页面）',
      `• Worker 地址：${cf.workerUrl || '未设置'}`,
      `• R2 自定义域名：${cf.r2PublicBase || '留空（默认走 Worker /r2/ 代理）'}`,
      `• 关联速记库：${payload.databaseTitle || '速记收件箱'}${payload.databaseId ? ` (${payload.databaseId})` : ''}`,
      `• 最近同步：${new Date(payload.updatedAt || Date.now()).toLocaleString('zh-CN', { hour12: false })}`
    ].join('\n');
    const jsonStr = JSON.stringify(payload, null, 2);
    return [
      {
        object: 'block',
        type: 'callout',
        callout: {
          rich_text: plainRichText(summaryLines),
          icon: { type: 'emoji', emoji: '⚙️' },
          color: 'gray_background'
        }
      },
      {
        object: 'block',
        type: 'code',
        code: {
          language: 'json',
          rich_text: plainRichText(jsonStr)
        }
      }
    ];
  }

  async function findExistingNotionConfigPage(api, preferredId = '') {
    if (!api) return null;
    if (preferredId) {
      try {
        const pg = await api.retrievePage(preferredId);
        if (pg && pg.object === 'page' && !pg.archived && !pg.in_trash) return pg;
      } catch (_) {}
    }
    const res = await api.search('NCF 系统配置', {
      filter: { property: 'object', value: 'page' },
      pageSize: 25
    });
    const list = (res.results || []).filter((p) => p && p.object === 'page' && !p.archived && !p.in_trash);
    return list.find((p) => {
      const t = titleOfPage(p);
      return t === APP.notionConfigTitle || t.includes('NCF 系统配置');
    }) || null;
  }

  async function syncCFConfigToNotion(options = {}) {
    const token = String(options.token || state.config?.token || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      if (!options.silent) toast(L('请先连接 Notion API 令牌', 'Connect Notion token first'), { type: 'error' });
      return false;
    }
    const workerUrl = normalizeWorkerBase(options.workerUrl ?? state.config?.cf?.workerUrl ?? '');
    const workerToken = String(options.workerToken ?? state.config?.cf?.workerToken ?? '').trim();
    const r2PublicBase = String(options.r2PublicBase ?? state.config?.cf?.r2PublicBase ?? '').trim();
    if (!workerUrl && !workerToken && !state.config?.databaseId) return false;

    state.cfRuntime.notionConfigBusy = true;
    if (!options.silent && state.view === 'settings') refreshSettingsView();
    try {
      const api = (state.api && state.api.token === token) ? state.api : new NotionAPI(token);
      const updatedAt = Date.now();
      let workerTokenEncrypted = null;
      let fallbackPlainWorkerToken = '';
      if (workerToken) {
        if (typeof crypto !== 'undefined' && crypto.subtle) {
          workerTokenEncrypted = await encryptObjectWithPassphrase({ workerToken }, token);
        } else {
          fallbackPlainWorkerToken = workerToken;
        }
      }
      const payload = {
        schema: 'ncf.notion.config.v2',
        legacySchema: 'ncf.notion.config.v1',
        updatedAt,
        databaseId: state.config?.databaseId || '',
        databaseTitle: state.config?.databaseTitle || '速记收件箱',
        databaseUrl: state.config?.databaseUrl || '',
        parentPageId: state.config?.parentPageId || '',
        parentPageTitle: state.config?.parentPageTitle || '',
        saveTargets: state.config?.saveTargets || [],
        cf: {
          workerUrl,
          ...(workerTokenEncrypted ? { workerTokenEncrypted } : {}),
          ...(fallbackPlainWorkerToken ? { workerToken: fallbackPlainWorkerToken } : {}),
          r2PublicBase,
          r2Enabled: Boolean(state.config?.cf?.r2Enabled || workerUrl),
          mailDomain: String(state.config?.cf?.mailDomain || '').trim()
        }
      };
      const newBlocks = buildNotionConfigBlocks(payload);
      let cfgPage = await findExistingNotionConfigPage(api, state.config?.notionConfigPageId || '');

      if (cfgPage) {
        const childrenRes = await api.retrieveBlockChildren(cfgPage.id, { pageSize: 50 });
        const blocks = (childrenRes.results || []).filter((b) => !b.archived && !b.in_trash);
        const existingCallout = blocks.find((b) => b.type === 'callout');
        const existingCode = blocks.find((b) => b.type === 'code' && richTextToPlain(b.code?.rich_text || []).includes('ncf.notion.config.v1'));
        if (existingCallout && existingCode) {
          await Promise.all([
            api.updateBlock(existingCallout.id, { callout: newBlocks[0].callout }),
            api.updateBlock(existingCode.id, { code: newBlocks[1].code })
          ]);
        } else {
          await api.appendBlockChildren(cfgPage.id, newBlocks);
        }
      } else {
        // Resolve parentPageId: try config.parentPageId, or retrieve database parent, or fall back to database itself
        let parentPageId = state.config?.parentPageId || '';
        if (!parentPageId && state.config?.databaseId) {
          try {
            const dbObj = state.database || await api.retrieveDatabase(state.config.databaseId);
            if (dbObj?.parent?.type === 'page_id' && dbObj.parent.page_id) {
              parentPageId = dbObj.parent.page_id;
            }
          } catch (_) {}
        }
        if (parentPageId) {
          try {
            cfgPage = await api.createPage({
              parent: { type: 'page_id', page_id: parentPageId },
              icon: { type: 'emoji', emoji: '⚙️' },
              properties: {
                title: { title: [{ type: 'text', text: { content: APP.notionConfigTitle } }] }
              },
              children: newBlocks
            });
          } catch (_) {
            cfgPage = null;
          }
        }
        if (!cfgPage && state.config?.databaseId) {
          const dbObj = state.database || await api.retrieveDatabase(state.config.databaseId);
          const schema = state.schema || resolveSchema(dbObj);
          const titleKey = schema?.titleName || '标题';
          cfgPage = await api.createPage({
            parent: { database_id: state.config.databaseId },
            icon: { type: 'emoji', emoji: '⚙️' },
            properties: {
              [titleKey]: { title: [{ type: 'text', text: { content: APP.notionConfigTitle } }] }
            },
            children: newBlocks
          });
        }
      }

      if (cfgPage?.id) {
        saveConfig({ notionConfigPageId: cfgPage.id }, { fromCloudSync: true });
        state.cfRuntime.lastNotionConfigAt = updatedAt;
        if (!options.silent) {
          toast(L('Worker 地址、访问密钥与 R2 配置已写入 Notion！', 'Saved CF Worker config into your Notion!'), { type: 'success' });
        }
        return true;
      }
      if (!options.silent) {
        toast(L('未找到可写入的 Notion 页面权限，请先连接速记库', 'No writable Notion page found'), { type: 'error' });
      }
      return false;
    } catch (err) {
      if (!options.silent) {
        toast(err.message || L('写入 Notion 配置失败', 'Failed to sync config to Notion'), { type: 'error' });
      }
      return false;
    } finally {
      state.cfRuntime.notionConfigBusy = false;
      if (!options.silent && state.view === 'settings') refreshSettingsView();
    }
  }

  async function pullCFConfigFromNotion(overrideToken = '', options = {}) {
    const token = String(overrideToken || state.config?.token || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      if (!options.silent) toast(L('本机尚未保存 Notion API 令牌', 'No local Notion token found'), { type: 'error' });
      return null;
    }
    state.cfRuntime.notionConfigBusy = true;
    if (!options.silent && state.view === 'settings') refreshSettingsView();
    try {
      const api = (state.api && state.api.token === token) ? state.api : new NotionAPI(token);
      const cfgPage = await findExistingNotionConfigPage(api, state.config?.notionConfigPageId || '');
      if (!cfgPage) {
        if (!options.silent) {
          toast(L('Notion 中暂未找到「⚙️ NCF 系统配置」页，请先保存一次配置', 'No NCF config page found in Notion yet'), { type: 'error' });
        }
        return null;
      }
      const childrenRes = await api.retrieveBlockChildren(cfgPage.id, { pageSize: 50 });
      const blocks = (childrenRes.results || []).filter((b) => !b.archived && !b.in_trash);
      let parsedPayload = null;
      for (const b of blocks) {
        if (b.type !== 'code') continue;
        const txt = richTextToPlain(b.code?.rich_text || '').trim();
        if (!txt.includes('ncf.notion.config.v')) continue;
        try {
          parsedPayload = JSON.parse(txt);
          break;
        } catch (_) {}
      }
      if (!parsedPayload) {
        if (!options.silent) {
          toast(L('Notion 配置页数据格式为空或无效', 'Notion config block is empty'), { type: 'error' });
        }
        return null;
      }

      const nCf = parsedPayload.cf || {};
      let recoveredWorkerToken = String(nCf.workerToken || '').trim();
      if (!recoveredWorkerToken && nCf.workerTokenEncrypted && typeof crypto !== 'undefined' && crypto.subtle) {
        try {
          const decObj = await decryptObjectWithPassphrase(nCf.workerTokenEncrypted, token);
          recoveredWorkerToken = String(decObj?.workerToken || '').trim();
        } catch (_) {}
      }
      const nextWorkerUrl = normalizeWorkerBase(nCf.workerUrl || state.config?.cf?.workerUrl || '');
      const nextWorkerToken = String(recoveredWorkerToken || state.config?.cf?.workerToken || '').trim();
      const nextR2Base = String(nCf.r2PublicBase ?? state.config?.cf?.r2PublicBase ?? '').trim();
      const nextDbId = String(state.config?.databaseId || parsedPayload.databaseId || '').trim();
      const nextTargets = Array.isArray(parsedPayload.saveTargets) && parsedPayload.saveTargets.length
        ? parsedPayload.saveTargets
        : (state.config?.saveTargets || []);

      saveConfig({
        token,
        notionConfigPageId: cfgPage.id,
        databaseId: options.forcePull ? (parsedPayload.databaseId || nextDbId) : nextDbId,
        databaseTitle: parsedPayload.databaseTitle || state.config?.databaseTitle || '速记收件箱',
        databaseUrl: parsedPayload.databaseUrl || state.config?.databaseUrl || '',
        parentPageId: parsedPayload.parentPageId || state.config?.parentPageId || '',
        parentPageTitle: parsedPayload.parentPageTitle || state.config?.parentPageTitle || '',
        welcomeDismissed: Boolean(nextDbId || state.config?.welcomeDismissed),
        saveTargets: nextTargets,
        cf: Object.assign({}, state.config?.cf || CF_DEFAULTS, {
          workerUrl: options.forcePull ? (normalizeWorkerBase(nCf.workerUrl) || nextWorkerUrl) : nextWorkerUrl,
          workerToken: options.forcePull ? (recoveredWorkerToken || nextWorkerToken) : nextWorkerToken,
          r2PublicBase: options.forcePull ? String(nCf.r2PublicBase || '').trim() : nextR2Base,
          r2Enabled: Boolean(nCf.r2Enabled ?? state.config?.cf?.r2Enabled ?? nextWorkerUrl),
          mailDomain: String(nCf.mailDomain || state.config?.cf?.mailDomain || '').trim()
        })
      }, { fromCloudSync: true });

      state.cfRuntime.lastNotionConfigAt = Number(parsedPayload.updatedAt) || Date.now();
      state.api = api;
      if (state.config.databaseId) {
        state.ready = false;
        ensureReady({ refresh: true, silent: true }).catch(() => {});
      }
      if (cfWorkerReady()) {
        await pullAndMergeAutoCloudSettings({
          workerUrl: state.config.cf.workerUrl,
          workerToken: state.config.cf.workerToken,
          onConnect: true,
          silent: true
        });
      }
      renderComposer();
      if (state.view === 'settings') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      if (!options.silent) {
        toast(L('已从 Notion 自动恢复 Worker 地址、密钥与 R2 配置！', 'Recovered CF Worker config from Notion!'), { type: 'success' });
      }
      return parsedPayload;
    } catch (err) {
      if (!options.silent) {
        toast(err.message || L('从 Notion 读取配置失败', 'Failed to pull config from Notion'), { type: 'error' });
      }
      return null;
    } finally {
      state.cfRuntime.notionConfigBusy = false;
      if (!options.silent && state.view === 'settings') refreshSettingsView();
    }
  }

  // [#8] End-to-End Encrypted Multi-device Config Sync (Web Crypto AES-GCM)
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

  async function deriveSyncAesKey(passphrase, saltBytes) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptObjectWithPassphrase(obj, passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveSyncAesKey(passphrase, salt);
    const plainBytes = new TextEncoder().encode(JSON.stringify(obj));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
    return {
      __ncfEnc: 1,
      alg: 'AES-GCM-256',
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(cipherBuf)
    };
  }

  async function decryptObjectWithPassphrase(envelope, passphrase) {
    if (!envelope || !envelope.ciphertext || !envelope.iv || !envelope.salt) {
      throw new Error(L('加密载荷缺少必要字段', 'Invalid encrypted envelope'));
    }
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ciphertext);
    const key = await deriveSyncAesKey(passphrase, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  async function encryptConfigWithPassphrase(configObj, passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveSyncAesKey(passphrase, salt);
    const encoded = new TextEncoder().encode(JSON.stringify(configObj));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
    return {
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      iv: bytesToBase64(iv),
      salt: bytesToBase64(salt)
    };
  }

  async function decryptConfigWithPassphrase(payload, passphrase) {
    const salt = base64ToBytes(payload.salt);
    const iv = base64ToBytes(payload.iv);
    const cipherBytes = base64ToBytes(payload.ciphertext);
    const key = await deriveSyncAesKey(passphrase, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  async function pushEncryptedConfigToCloud() {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 地址与密钥', 'Configure CF Worker first'), { type: 'error' });
      return;
    }
    const pwdInput = ui.subview?.querySelector('.cf-sync-passphrase');
    const slotInput = ui.subview?.querySelector('.cf-sync-slot');
    const passphrase = String(pwdInput?.value || '').trim();
    const slot = String(slotInput?.value || state.config.cf?.syncSlot || 'default').trim().replace(/[^A-Za-z0-9_-]/g, '') || 'default';
    if (passphrase.length < 4) {
      toast(L('请输入至少 4 位加密同步口令（云端仅存储 AES-GCM 密文）', 'Enter at least 4 characters for encryption passphrase'), { type: 'error' });
      return;
    }
    state.cfRuntime.syncBusy = true;
    refreshSettingsView();
    try {
      saveConfig({ cf: Object.assign({}, state.config.cf, { syncSlot: slot }) });
      const encrypted = await encryptConfigWithPassphrase(state.config, passphrase);
      await cfWorkerRequest('PUT', `/api/sync/${encodeURIComponent(slot)}`, encrypted);
      toast(L(`配置已端到端加密上传至云端槽位「${slot}」`, `Encrypted config uploaded to slot "${slot}"`), { type: 'success' });
    } catch (err) {
      toast(err.message || L('加密上传失败', 'Encrypted upload failed'), { type: 'error' });
    } finally {
      state.cfRuntime.syncBusy = false;
      refreshSettingsView();
    }
  }

  async function pullEncryptedConfigFromCloud() {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 地址与密钥', 'Configure CF Worker first'), { type: 'error' });
      return;
    }
    const pwdInput = ui.subview?.querySelector('.cf-sync-passphrase');
    const slotInput = ui.subview?.querySelector('.cf-sync-slot');
    const passphrase = String(pwdInput?.value || '').trim();
    const slot = String(slotInput?.value || state.config.cf?.syncSlot || 'default').trim().replace(/[^A-Za-z0-9_-]/g, '') || 'default';
    if (!passphrase) {
      toast(L('请输入加密同步口令以解密云端配置', 'Enter your sync passphrase to decrypt'), { type: 'error' });
      return;
    }
    state.cfRuntime.syncBusy = true;
    refreshSettingsView();
    try {
      const res = await cfWorkerRequest('GET', `/api/sync/${encodeURIComponent(slot)}`);
      let decrypted;
      try {
        decrypted = await decryptConfigWithPassphrase(res.payload, passphrase);
      } catch (_) {
        throw new Error(L('解密失败：同步口令不正确', 'Decryption failed: wrong passphrase'));
      }
      // Preserve current worker connection if remote had empty workerUrl
      if (!decrypted.cf?.workerUrl) {
        decrypted.cf = Object.assign({}, decrypted.cf || {}, {
          workerUrl: state.config.cf.workerUrl,
          workerToken: state.config.cf.workerToken
        });
      }
      saveConfig(decrypted);
      state.api = state.config.token ? new NotionAPI(state.config.token) : null;
      state.ready = false;
      ensureReady({ refresh: true }).catch(() => {});
      toast(L('已从云端解密并恢复全部配置！', 'Decrypted & restored configuration from cloud!'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('拉取云端配置失败', 'Cloud sync pull failed'), { type: 'error' });
    } finally {
      state.cfRuntime.syncBusy = false;
      refreshSettingsView();
    }
  }

  // [#9] Single-Note Share Shortlink (Burn-After-Reading / Password / Auto-Revoke on Delete)
  async function revokeShareLinksForRecord(recordId) {
    if (!recordId || !cfWorkerReady()) return;
    await cfWorkerRequest('DELETE', `/api/share?recordId=${encodeURIComponent(recordId)}`);
  }

  async function refreshActiveSharesInDialog(recordId) {
    if (!recordId || !cfWorkerReady()) return;
    const box = ui.dialogCard?.querySelector('.existing-shares-box');
    if (!box) return;
    try {
      const res = await cfWorkerRequest('GET', `/api/share?recordId=${encodeURIComponent(recordId)}`);
      const list = Array.isArray(res?.shares) ? res.shares : [];
      if (!list.length) {
        box.innerHTML = '';
        box.hidden = true;
        return;
      }
      box.hidden = false;
      box.innerHTML = `
        <div class="field-label" style="margin-top:12px">${L(`当前生效的分享链接 (${list.length}) · 删除记录将自动全部销毁`, `Active share links (${list.length}) · Auto-revoked on note delete`)}</div>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${list.map((s) => `
            <div class="share-result-box" style="margin-top:0">
              <span class="share-result-url" data-i18n-skip title="${escapeAttr(s.url)}">${escapeHTML(s.url)}</span>
              <button type="button" class="tool-btn" style="height:24px;padding:0 8px;font-size:10.5px" data-action="copy-existing-share" data-url="${escapeAttr(s.url)}">${icon('copy', 10)} 复制</button>
              <button type="button" class="tool-btn" style="height:24px;padding:0 8px;font-size:10.5px;color:var(--red)" data-action="revoke-existing-share" data-id="${escapeAttr(s.id)}" data-record-id="${escapeAttr(recordId)}">${icon('trash', 10)} 销毁</button>
            </div>
          `).join('')}
        </div>
      `;
    } catch (_) {}
  }

  async function revokeSingleShareLink(shareId, recordId) {
    if (!shareId || !cfWorkerReady()) return;
    try {
      await cfWorkerRequest('DELETE', `/api/share?id=${encodeURIComponent(shareId)}&recordId=${encodeURIComponent(recordId || '')}`);
      toast(L('该分享短链已立即销毁失效', 'Share link revoked'), { type: 'success' });
      refreshActiveSharesInDialog(recordId);
    } catch (err) {
      toast(err.message || L('销毁失败', 'Failed to revoke share link'), { type: 'error' });
    }
  }

  function openShareRecordDialog(record) {
    if (!record) return;
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 以生成分享短链', 'Configure CF Worker first to create share links'), {
        type: 'error',
        actionLabel: L('去配置', 'Setup'),
        onAction: () => openCFSettingsPage('cf-core')
      });
      return;
    }
    state.cfRuntime.shareResult = null;
    showDialog({
      type: 'custom-html',
      title: L('🔗 生成私密分享短链', 'Create Share Shortlink'),
      html: `
        <div class="dialog-copy">${L('通过你的 Cloudflare KV 生成独立阅读页，无需公开整个 Notion 数据库（删除本条记录时分享链接将自动失效）。', 'Creates a standalone share page via your Cloudflare KV. Deleting this note automatically revokes its share links.')}</div>
        <div class="field-label">${L('有效期', 'Expiration')}</div>
        <div class="select-wrap" style="display:flex;width:100%">
          <select class="text-input share-ttl-select" style="height:38px">
            <option value="3600">1 小时后自动过期</option>
            <option value="86400" selected>24 小时后自动过期</option>
            <option value="604800">7 天后自动过期</option>
            <option value="0">永不过期</option>
          </select>
          ${icon('chevronDown', 11)}
        </div>
        <div class="field-label">${L('访问密码（可选）', 'Optional password')}</div>
        <input type="text" class="text-input share-pwd-input" spellcheck="false" autocomplete="off" placeholder="${L('留空则无需密码即可查看', 'Leave blank for no password')}" />
        <label class="check-option" style="margin-top:10px;display:inline-flex">
          <input type="checkbox" class="share-burn-check" />
          <span>🔥 ${L('阅后即焚（对方点击展开查看一次后立即从云端销毁）', 'Burn after reading (destroy after 1 view)')}</span>
        </label>
        <div class="existing-shares-box" hidden></div>
      `,
      confirmLabel: L('生成并复制短链', 'Create & copy link'),
      onConfirm: async () => {
        const ttlSeconds = Number(ui.dialogCard?.querySelector('.share-ttl-select')?.value || 86400);
        const password = String(ui.dialogCard?.querySelector('.share-pwd-input')?.value || '').trim();
        const burnAfterRead = Boolean(ui.dialogCard?.querySelector('.share-burn-check')?.checked);
        const editMedia = (state.edit?.record?.id === record.id && state.edit?.mediaUrls?.length)
          ? state.edit.mediaUrls
          : cachedRecordImages(record);
        const externalImages = (editMedia || []).filter((u) => /^https?:\/\//i.test(u));

        const res = await cfWorkerRequest('POST', '/api/share', {
          recordId: record.id,
          title: record.title || '速记分享',
          content: state.edit?.record?.id === record.id ? state.edit.text : (record.content || ''),
          typeId: record.typeId || 'paragraph',
          typeLabel: record.typeLabel || '文本',
          tags: recordTagsOf(record),
          images: externalImages,
          sourceTitle: record.sourceTitle || '',
          sourceUrl: record.sourceUrl || '',
          ttlSeconds,
          password,
          burnAfterRead
        });
        await copyText(res.url);
        toast(L(`分享短链已复制：${res.url}`, `Share link copied: ${res.url}`), {
          type: 'success',
          duration: 7000,
          actionLabel: L('打开预览', 'Open'),
          onAction: () => openExternal(res.url)
        });
      }
    });
    refreshActiveSharesInDialog(record.id);
  }

  // ---------------------------------------------------------------------------
  // Cloudflare Settings Subviews (`cf-core`, `cf-mail`, `cf-cron`, `cf-sync`)
  // ---------------------------------------------------------------------------

  function openCFSettingsPage(page) {
    pushSettingsPageNav(page);
    renderSettingsCurrent();
    openSubView('settings');
    if (page === 'cf-cron' && cfWorkerReady()) {
      refreshCFRemindersList();
    } else if (page === 'cf-r2-gallery' && cfWorkerReady()) {
      loadR2GalleryItems({ silent: Boolean(state.cfRuntime.r2Loaded) });
    } else if (page === 'cf-drop' && cfWorkerReady()) {
      loadCFDropItems({ silent: Boolean(state.cfRuntime.dropLoaded) });
    } else if (page === 'cf-mail' && cfWorkerReady()) {
      markTempMailActiveWindow();
      syncTempMailAddresses({ silent: true });
      if (state.config.cf?.mailActiveAddress) {
        pollTempMailLatestSilent();
      }
    } else if (page === 'cf-mail-domain' && cfWorkerReady()) {
      cfWorkerRequest('GET', '/api/mail/config')
        .then((res) => {
          if (!res?.ok) return;
          const curDefault = sanitizeMailDomain(state.config.cf?.mailDomain);
          const remoteDefault = sanitizeMailDomain(res.defaultDomain);
          const remoteDomains = Array.isArray(res.domains) ? res.domains.map(sanitizeMailDomain).filter(Boolean) : [];
          const mergedDomains = [...new Set([...getSavedMailDomains(), ...remoteDomains])].slice(0, 30);
          const nextDefault = curDefault || remoteDefault || '';
          if (nextDefault !== curDefault || mergedDomains.length !== getSavedMailDomains().length) {
            saveConfig({
              cf: Object.assign({}, state.config.cf, {
                mailDomain: nextDefault,
                mailDomains: mergedDomains
              })
            }, { fromCloudSync: true });
            if (state.view === 'settings' && state.settingsPage === 'cf-mail-domain') refreshSettingsView();
          }
        })
        .catch(() => {});
    } else if (page === 'cf-version') {
      checkScriptVersion({ silent: true, force: true });
    }
  }

  function renderCFCoreSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const ready = cfWorkerReady();
    const lastSyncStr = state.cfRuntime.lastAutoSyncAt ? formatDateTime(state.cfRuntime.lastAutoSyncAt) : '';
    ui.subview.innerHTML = `
      ${settingsPageHead(L('Cloudflare 连接与云端保存', 'Cloudflare Worker & Cloud Save'))}
      <div class="subview-body">
        <div class="settings-help">
          ${icon('cloud', 14)}
          <div>
            <strong>${L('连接你的免费 Cloudflare Worker', 'Connect your Cloudflare Companion Worker')}</strong>
            <p>${L('填写 Worker 地址与 AUTH_TOKEN 后，自动解锁 CF 免费 AI（翻译/问答免配置即用）、全部设置自动云端保存、R2 永久图床、临时邮箱与定时推送。', 'Enter your Worker URL & AUTH_TOKEN to unlock zero-config Free AI, automatic cloud settings backup, R2 image host, Temp Mail & scheduled push.')}</p>
          </div>
        </div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field">
              <label>Worker 地址（支持直接粘贴 ncf://connect?... 一键连接口令）</label>
              <input class="cf-worker-url blocklist-input" type="text" spellcheck="false" autocomplete="off" placeholder="https://ncf-worker.yourname.workers.dev 或粘贴 ncf:// 口令" value="${escapeAttr(cf.workerUrl || '')}" />
            </div>
            <div class="settings-form-field">
              <label>Worker 访问密钥 (AUTH_TOKEN)</label>
              <input class="cf-worker-token blocklist-input" type="password" spellcheck="false" autocomplete="off" placeholder="你在 Worker 设置的 AUTH_TOKEN" value="${escapeAttr(cf.workerToken || '')}" />
            </div>
            <div class="settings-form-field">
              <label>${L('R2 自定义公开域名（可选，留空自动走 Worker /r2/ 代理）', 'Custom R2 public domain (optional)')}</label>
              <input class="cf-r2-base blocklist-input" type="url" spellcheck="false" autocomplete="off" placeholder="https://img.yourdomain.com（可留空）" value="${escapeAttr(cf.r2PublicBase || '')}" />
            </div>
            <div class="settings-form-field">
              <label>${L('默认临时邮箱域名（可选，需在 CF 开启 Email Routing Catch-All）', 'Default temp mail domain (optional)')}</label>
              <input class="cf-mail-default-domain blocklist-input" type="text" spellcheck="false" autocomplete="off" placeholder="example.com（可留空）" value="${escapeAttr(cf.mailDomain || '')}" />
            </div>
            <div class="tool-action-bar" style="margin-top:6px">
              <button type="button" class="tool-btn" data-action="test-cf-worker" ${state.cfRuntime.testingWorker ? 'disabled' : ''}>
                ${state.cfRuntime.testingWorker ? '<span class="spinner"></span> 测试中' : `${icon('refresh', 12)} 测试连接`}
              </button>
              <button type="button" class="tool-btn primary" data-action="save-cf-core">${icon('check', 13)} 保存配置</button>
              ${ready ? `
                <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多功能" aria-label="更多功能" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
                <div class="more-menu-source" hidden>
                  <button type="button" class="more-menu-item" role="menuitem" data-action="open-cf-page" data-page="cf-r2-gallery">
                    <span class="more-menu-icon">${icon('image', 13)}</span>
                    <span class="more-menu-label">打开 R2 图床管理</span>
                  </button>
                </div>
              ` : ''}
            </div>
            ${state.cfRuntime.workerStatus ? `<div class="ai-hint" style="margin-top:6px">${escapeHTML(state.cfRuntime.workerStatus)}</div>` : ''}
            ${!ready ? renderBeginnerActionsGuideHTML() : ''}
          </div>
        </div>

        <div class="settings-subhead">${L('设置自动保存到 Cloudflare 云端', 'Automatic Cloud Settings Persistence')}</div>
        <div class="settings-card">
          <div class="settings-row">
            <span class="row-icon">${icon('cloud', 14)}</span>
            <div class="row-main">
              <div class="row-title">${L('修改任何设置时自动同步到 CF KV', 'Auto-save all settings to CF KV')}</div>
              <div class="row-sub">${L('脚本更新、重装或换浏览器后，只需填入上方 CF 地址与密钥即可自动找回 Notion 连接、推送渠道、AI 配置、邮箱、模板与永久高亮', 'Automatically backs up Notion, AI, push channels, mailboxes, templates & highlights to CF KV')}${lastSyncStr ? ` · 最近同步：${escapeHTML(lastSyncStr)}` : ''}</div>
            </div>
            <button class="switch${cf.autoCloudSync !== false ? ' on' : ''}" data-action="toggle-cf-auto-sync" role="switch" aria-checked="${cf.autoCloudSync !== false}"></button>
          </div>
          ${ready ? `
            <div class="blocklist-editor" style="padding-top:8px;border-top:1px solid var(--line)">
              <div class="tool-action-grid-2">
                <button type="button" class="tool-btn" data-action="cf-settings-push-now" ${state.cfRuntime.autoSyncBusy ? 'disabled' : ''}>
                  ${state.cfRuntime.autoSyncBusy ? '<span class="spinner"></span> 同步中' : `${icon('upload', 12)} 立即备份到云端`}
                </button>
                <button type="button" class="tool-btn" data-action="cf-settings-pull-now" ${state.cfRuntime.autoSyncBusy ? 'disabled' : ''}>
                  ${icon('download', 12)} 从云端恢复设置
                </button>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="settings-subhead">${L('Notion 配置中心联动（免重复输入 Worker 密钥）', 'Notion Config Bootstrap')}</div>
        <div class="settings-card">
          <div class="settings-row">
            <span class="row-icon">${icon('database', 14)}</span>
            <div class="row-main">
              <div class="row-title">${L('将 Worker 地址 / 密钥 / R2 域名保存在 Notion', 'Store CF Worker Config in Notion')}</div>
              <div class="row-sub">${L('Notion 令牌保存在本地全网页通用存储中；上方 CF 配置会自动存入你的 Notion「⚙️ NCF 系统配置」页。后续版本更新或重装只需本地有 Notion 令牌即可自动拉回 CF 配置', 'Saves Worker URL, AUTH_TOKEN & R2 domain to a private Notion page so any update or browser with your Notion token auto-recovers CF settings')}${state.cfRuntime.lastNotionConfigAt ? ` · 最近写入：${escapeHTML(formatDateTime(state.cfRuntime.lastNotionConfigAt))}` : ''}</div>
            </div>
            <span class="row-badge${state.config.notionConfigPageId ? ' on' : ''}">${state.config.notionConfigPageId ? L('已关联', 'Linked') : (state.config.token ? L('待同步', 'Ready') : L('需先连 Notion', 'No Token'))}</span>
          </div>
          ${state.config.token ? `
            <div class="blocklist-editor" style="padding-top:8px;border-top:1px solid var(--line)">
              <div class="tool-action-grid-2">
                <button type="button" class="tool-btn" data-action="cf-sync-to-notion" ${state.cfRuntime.notionConfigBusy ? 'disabled' : ''}>
                  ${state.cfRuntime.notionConfigBusy ? '<span class="spinner"></span> 处理中' : `${icon('upload', 12)} 同步 CF 配置到 Notion`}
                </button>
                <button type="button" class="tool-btn" data-action="cf-pull-from-notion" ${state.cfRuntime.notionConfigBusy ? 'disabled' : ''}>
                  ${icon('download', 12)} 从 Notion 读取 CF 配置
                </button>
              </div>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function renderCFMailSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const savedAddrs = getSavedMailAddresses();
    const savedDomains = getSavedMailDomains();
    const activeAddr = cf.mailActiveAddress || savedAddrs[0]?.address || '';
    const counts = state.cfRuntime.mailCounts || {};

    ui.subview.innerHTML = `
      ${settingsPageHead(L('CF 临时邮箱与验证码', 'CF Temp Mail & OTP'))}
      <div class="subview-body">
        <div class="settings-help compact">
          ${icon('mail', 14)}
          <div>
            <strong>${L('随手生成临时邮箱 · 自动提取验证码', 'Instant Temp Mail & Auto OTP Popup')}</strong>
          </div>
        </div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="mail-create-bar">
              <input class="cf-mail-prefix-input blocklist-input" type="text" spellcheck="false" placeholder="${L('前缀（留空随机）', 'Prefix (random)')}" value="" />
              <span class="mail-at-sep" aria-hidden="true">@</span>
              <input class="cf-mail-domain-input blocklist-input" type="text" spellcheck="false" ${savedDomains.length > 1 ? 'list="cf-mail-domains-datalist"' : ''} placeholder="${L('邮箱域名', 'example.com')}" value="${escapeAttr(cf.mailDomain || '')}" />
              ${savedDomains.length > 1 ? `<datalist id="cf-mail-domains-datalist">${savedDomains.map((dom) => `<option value="${escapeAttr(dom)}"></option>`).join('')}</datalist>` : ''}
              <button type="button" class="tool-btn primary mail-create-btn" data-action="cf-mail-generate" ${state.cfRuntime.mailBusy ? 'disabled' : ''}>${L('生成邮箱', 'Generate')}</button>
            </div>
            <div class="mail-domain-save-hint" hidden>
              <span class="mail-domain-save-text"></span>
              <button type="button" class="mail-domain-save-btn" data-action="cf-mail-set-typed-default">${L('设为默认域名', 'Set as default')}</button>
            </div>
            <div class="settings-row" style="padding:8px 0">
              <div class="row-main">
                <div class="row-title">${L('默认邮箱域名', 'Default email domain')}</div>
                <div class="row-sub">${savedDomains.length > 1
                  ? L(`已保存 ${savedDomains.length} 个域名 · 一键接码与新建邮箱默认使用`, `${savedDomains.length} domains saved · Used by default for quick autofill`)
                  : L('网页一键接码与新建邮箱默认使用的后缀域名', 'Default domain suffix for 1-click autofill & new mailboxes')}</div>
              </div>
              <button type="button" class="row-action" data-action="open-cf-page" data-page="cf-mail-domain"><span data-i18n-skip>${cf.mailDomain ? `@${escapeHTML(cf.mailDomain)}` : L('设置', 'Set')}</span> ${icon('chevronRight', 11)}</button>
            </div>
            <div class="settings-row" style="padding:8px 0">
              <div class="row-main">
                <div class="row-title">${L('点击网页邮箱输入框时弹出快捷方式', 'Show quick autofill shortcut on email inputs')}</div>
                <div class="row-sub">${L('点击后自动填邮箱、每 3 秒高频查信，自动填分格/单框验证码或静默激活链接', 'Fills email, polls every 3s, auto-fills split/single OTP boxes & activates verify links')}</div>
              </div>
              <button class="switch${cf.mailAutoFillFlow !== false ? ' on' : ''}" data-action="toggle-cf-mail-autofill" role="switch" aria-checked="${cf.mailAutoFillFlow !== false}"></button>
            </div>
            <div class="settings-row" style="padding:8px 0">
              <div class="row-main">
                <div class="row-title">${L('后台自动轮询并弹窗提示验证码', 'Auto-poll & popup OTP codes')}</div>
                <div class="row-sub">${L('有活跃临时邮箱时每 15 秒静默检查新验证码', 'Polls every 15s while tab is active')}</div>
              </div>
              <button class="switch${cf.mailAutoPoll !== false ? ' on' : ''}" data-action="toggle-cf-mail-poll" role="switch" aria-checked="${cf.mailAutoPoll !== false}"></button>
            </div>
            <div class="settings-row" style="padding:8px 0 2px">
              <div class="row-main">
                <div class="row-title">${L('API 接口文档', 'API Docs')}</div>
                <div class="row-sub">${L('查看收发接口说明、cURL 示例与在线调试', 'View REST endpoints, cURL examples & online docs')}</div>
              </div>
              <button type="button" class="row-action" data-action="open-cf-page" data-page="cf-mail-docs" data-from="cf-mail">${L('查看', 'Open')} ${icon('chevronRight', 11)}</button>
            </div>
          </div>
        </div>

        <div class="orb-actions-subhead-row" style="margin:14px 2px 7px">
          <div class="settings-subhead" style="margin:0">${L(`已生成的邮箱 · ${savedAddrs.length}`, `Generated mailboxes · ${savedAddrs.length}`)}</div>
          ${savedAddrs.length ? `<button type="button" class="orb-actions-reset-btn" data-action="cf-mail-sync-addrs" ${state.cfRuntime.mailBusy ? 'disabled' : ''}>${L('刷新', 'Refresh')}</button>` : ''}
        </div>
        ${savedAddrs.length ? `
          <div class="temp-mail-list">
            ${savedAddrs.map((entry) => {
              const itemAddr = entry.address;
              const isCurrent = itemAddr === activeAddr;
              const stat = counts[itemAddr] || {};
              const countNum = Number(stat.count) || 0;
              return `
                <div class="temp-mail-item${isCurrent ? ' active' : ''}">
                  <div class="temp-mail-item-top">
                    <span class="temp-mail-item-addr" data-i18n-skip title="${escapeAttr(itemAddr)}">${escapeHTML(itemAddr)}</span>
                    ${isCurrent ? `<span class="temp-mail-active-tag">${L('当前使用', 'Active')}</span>` : ''}
                  </div>
                  ${stat.latestCode ? `
                    <div class="mail-otp-banner" style="margin-bottom:0;padding:4px 8px">
                      <span>最新验证码：</span>
                      <span class="mail-otp-code" style="font-size:12.5px" data-i18n-skip>${escapeHTML(stat.latestCode)}</span>
                      <div class="flex-spacer"></div>
                      <button type="button" class="bar-chip primary" data-action="cf-mail-copy-code" data-code="${escapeAttr(stat.latestCode)}">${icon('copy', 10)} 复制</button>
                    </div>
                  ` : (stat.latestSubject ? `<div style="font-size:11px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" data-i18n-skip>最新：${escapeHTML(stat.latestSubject)}</div>` : '')}
                  <div class="temp-mail-item-actions">
                    <button type="button" class="temp-mail-act-btn" data-action="cf-mail-copy-addr" data-address="${escapeAttr(itemAddr)}">${icon('copy', 11)} 复制</button>
                    <button type="button" class="temp-mail-act-btn mail-jump" data-action="cf-mail-open-inbox" data-address="${escapeAttr(itemAddr)}">${icon('mail', 11)} 邮件${countNum > 0 ? ` (${countNum})` : ''}</button>
                    <button type="button" class="temp-mail-act-btn danger" data-action="cf-mail-delete-addr" data-address="${escapeAttr(itemAddr)}">${icon('trash', 11)} 删除</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="settings-card">
            <div class="settings-row">
              <div class="row-sub">${L('还没有生成临时邮箱，点击上方「生成邮箱」即可创建并自动展示在这里。', 'No mailboxes generated yet. Click Generate above to create one.')}</div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  function renderCFMailInboxSettings() {
    const inboxAddr = state.cfRuntime.mailInboxAddress || state.config.cf?.mailActiveAddress || '';
    const msgs = state.cfRuntime.mailMessages || [];
    ui.subview.innerHTML = `
      ${settingsPageHead(L('邮箱收件箱', 'Mailbox Inbox'))}
      <div class="subview-body">
        <div class="temp-mail-addr-box" style="margin-bottom:10px;flex-wrap:wrap">
          <span class="temp-mail-addr" data-i18n-skip>${escapeHTML(inboxAddr || '(未选择邮箱)')}</span>
          <button type="button" class="bar-chip" data-action="cf-mail-copy-addr" data-address="${escapeAttr(inboxAddr)}">${icon('copy', 11)} 复制</button>
          <button type="button" class="bar-chip" data-action="cf-mail-refresh" ${state.cfRuntime.mailBusy ? 'disabled' : ''}>${icon('refresh', 11)} 刷新</button>
          ${msgs.length ? `<button type="button" class="bar-chip" data-action="cf-mail-clear">${icon('trash', 11)} 清空</button>` : ''}
        </div>

        <div class="settings-subhead">${L(`邮件列表 · 共 ${state.cfRuntime.mailTotal || msgs.length} 封（点击任意邮件查看详情）`, `Messages · ${state.cfRuntime.mailTotal || msgs.length} (Click to read)`)}</div>
        ${state.cfRuntime.mailBusy && !msgs.length ? `
          <div class="settings-card"><div class="settings-row"><div class="row-sub"><span class="spinner"></span> ${L('正在拉取该邮箱收件箱…', 'Loading inbox…')}</div></div></div>
        ` : msgs.length ? `
          ${msgs.map((m) => {
            const isHtml = hasEmailHtml(m);
            const snippet = truncate(getDecodedEmailPlainText(m), 115);
            return `
              <div class="mail-list-item" data-action="cf-mail-open-detail" data-id="${escapeAttr(m.id)}" role="button" tabindex="0">
                <div class="mail-card-head" style="align-items:center">
                  <div class="mail-subject" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" data-i18n-skip>${escapeHTML(m.subject || '(无主题)')}</div>
                  ${isHtml ? '<span class="mail-html-tag">HTML</span>' : ''}
                  <span style="font-size:10px;color:var(--ink-3);flex:none">${escapeHTML(formatRelative(new Date(m.receivedAt || Date.now()).toISOString()))}</span>
                  ${icon('chevronRight', 12)}
                </div>
                <div class="mail-from" data-i18n-skip>${escapeHTML(m.from || '未知发件人')}</div>
                ${m.code ? `
                  <div class="mail-otp-banner" style="margin-bottom:5px">
                    <span>验证码：</span>
                    <span class="mail-otp-code" data-i18n-skip>${escapeHTML(m.code)}</span>
                    <div class="flex-spacer"></div>
                    <button type="button" class="bar-chip primary" data-action="cf-mail-copy-code" data-code="${escapeAttr(m.code)}">${icon('copy', 10)} 复制验证码</button>
                  </div>
                ` : ''}
                <div style="font-size:11.5px;color:var(--ink-2);line-height:1.48" data-i18n-skip>${escapeHTML(snippet || '(点击查看邮件正文)')}</div>
              </div>
            `;
          }).join('')}
          ${(state.cfRuntime.mailTotalPages || 1) > 1 ? `
            <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-top:8px">
              <button type="button" class="tool-btn" data-action="cf-mail-page" data-page="${Math.max(1, (state.cfRuntime.mailPage || 1) - 1)}" ${(state.cfRuntime.mailPage || 1) <= 1 ? 'disabled' : ''}>上一页</button>
              <span style="font-size:11px;color:var(--ink-2)">第 ${state.cfRuntime.mailPage || 1} / ${state.cfRuntime.mailTotalPages || 1} 页</span>
              <button type="button" class="tool-btn" data-action="cf-mail-page" data-page="${Math.min(state.cfRuntime.mailTotalPages || 1, (state.cfRuntime.mailPage || 1) + 1)}" ${(state.cfRuntime.mailPage || 1) >= (state.cfRuntime.mailTotalPages || 1) ? 'disabled' : ''}>下一页</button>
            </div>
          ` : ''}
        ` : `
          <div class="settings-card">
            <div class="settings-row">
              <div class="row-sub">${L('该邮箱暂未收到邮件，发送邮件后点击右上角「刷新」即可查看。', 'No emails in this inbox yet.')}</div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  function renderCFMailDomainSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const curDefault = sanitizeMailDomain(cf.mailDomain);
    const savedDomains = getSavedMailDomains();

    ui.subview.innerHTML = `
      ${settingsPageHead(L('默认邮箱域名', 'Default Email Domain'))}
      <div class="subview-body">
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="mail-create-bar">
              <span class="mail-at-sep" aria-hidden="true">@</span>
              <input class="cf-default-domain-input blocklist-input" type="text" style="flex:1 1 0;height:33px" spellcheck="false" autocomplete="off" placeholder="${L('输入你的邮箱域名，如 example.com', 'Enter domain, e.g. example.com')}" value="${escapeAttr(curDefault)}" />
              <button type="button" class="tool-btn primary mail-create-btn" data-action="cf-mail-save-default-domain">${L('设为默认', 'Save default')}</button>
            </div>
            <div class="ai-hint" style="margin-top:2px">${L('需在 Cloudflare 对应域名开启 Email Routing Catch-All 发送到当前 Worker；修改后自动同步至云端与 Worker 接口。', 'Enable Email Routing Catch-All to your Worker in Cloudflare for this domain.')}</div>
          </div>
        </div>

        <div class="settings-subhead">${L(`已保存域名 · ${savedDomains.length}`, `Saved domains · ${savedDomains.length}`)}</div>
        ${savedDomains.length ? `
          <div class="temp-mail-list">
            ${savedDomains.map((dom) => {
              const isDefault = dom === curDefault;
              return `
                <div class="temp-mail-item${isDefault ? ' active' : ''}" style="flex-direction:row;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px">
                  <div style="display:flex;align-items:center;gap:7px;min-width:0;flex:1">
                    <span class="temp-mail-item-addr" data-i18n-skip>@${escapeHTML(dom)}</span>
                    ${isDefault ? `<span class="temp-mail-active-tag">${L('当前默认', 'Default')}</span>` : ''}
                  </div>
                  <div style="display:inline-flex;align-items:center;gap:5px;flex:none">
                    ${!isDefault ? `<button type="button" class="temp-mail-act-btn" data-action="cf-mail-switch-default-domain" data-domain="${escapeAttr(dom)}">${L('设为默认', 'Set default')}</button>` : ''}
                    <button type="button" class="temp-mail-act-btn danger" data-action="cf-mail-remove-domain" data-domain="${escapeAttr(dom)}" title="${L('移除该域名', 'Remove domain')}">${icon('trash', 11)} ${L('移除', 'Remove')}</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="settings-card">
            <div class="settings-row">
              <div class="row-sub">${L('暂未配置邮箱域名，在上方输入你的 Cloudflare 域名并点击「设为默认」即可。', 'No domain saved yet. Enter your domain above and click Save default.')}</div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  function buildMailApiEndpointsMeta() {
    const base = normalizeWorkerBase(state.config?.cf?.workerUrl) || APP.defaultUpdateOrigin || 'https://your-worker.workers.dev';
    const dom = String(state.config?.cf?.mailDomain || 'example.com').trim().replace(/^@+/, '') || 'example.com';
    const sampleAddr = state.config?.cf?.mailActiveAddress || `nqc-demo@${dom}`;
    return {
      base,
      docsUrl: `${base}/docs`,
      openApiUrl: `${base}/api/openapi.json`,
      endpoints: [
        {
          id: 'create',
          method: 'POST',
          path: '/api/mail/address',
          title: '1. 生成临时邮箱',
          desc: '可选 JSON Body: { "prefix": "自定义前缀", "domain": "' + dom + '" }（传 {} 即自动随机生成）',
          resp: '返回: { ok, address, domain, createdAt }',
          curlTpl: `curl -X POST "${base}/api/mail/address" \\\n  -H "Authorization: Bearer __TOKEN__" \\\n  -H "Content-Type: application/json" \\\n  -d '{"prefix":"","domain":"${dom}"}'`
        },
        {
          id: 'latest',
          method: 'GET',
          path: '/api/mail/latest',
          title: '2. 获取最新一封邮件',
          desc: '必填 Query: ?address=' + sampleAddr + '（可选 &since=毫秒时间戳 仅查新邮件）',
          resp: '返回: { ok, hasMail, code, verifyUrl, message: { id, from, subject, text, html, receivedAt } }',
          curlTpl: `curl -G "${base}/api/mail/latest" \\\n  -H "Authorization: Bearer __TOKEN__" \\\n  --data-urlencode "address=${sampleAddr}"`
        },
        {
          id: 'list',
          method: 'GET',
          path: '/api/mail/messages',
          title: '3. 分页获取邮件列表',
          desc: 'Query: ?address=' + sampleAddr + '&page=1&pageSize=10（pageSize 支持 1~50）',
          resp: '返回: { ok, page, pageSize, total, totalPages, hasMore, messages: [...] }',
          curlTpl: `curl -G "${base}/api/mail/messages" \\\n  -H "Authorization: Bearer __TOKEN__" \\\n  --data-urlencode "address=${sampleAddr}" \\\n  -d "page=1&pageSize=10"`
        },
        {
          id: 'del-msg',
          method: 'DELETE',
          path: '/api/mail/messages',
          title: '4. 删除邮件（单封或清空）',
          desc: 'Query: ?address=' + sampleAddr + '&id=msg-xxx（不传 id 则清空该邮箱内全部邮件）',
          resp: '返回: { ok, deletedId, remaining, messages }',
          curlTpl: `curl -X DELETE "${base}/api/mail/messages?address=${encodeURIComponent(sampleAddr)}&id=msg-xxx" \\\n  -H "Authorization: Bearer __TOKEN__"`
        },
        {
          id: 'del-addr',
          method: 'DELETE',
          path: '/api/mail/address',
          title: '5. 删除邮箱',
          desc: 'Query: ?address=' + sampleAddr + '（彻底销毁该邮箱地址及其收件箱内所有邮件）',
          resp: '返回: { ok, deletedAddress, remainingAddresses, addresses }',
          curlTpl: `curl -X DELETE "${base}/api/mail/address?address=${encodeURIComponent(sampleAddr)}" \\\n  -H "Authorization: Bearer __TOKEN__"`
        }
      ]
    };
  }

  function renderCFMailDocsSettings() {
    const info = buildMailApiEndpointsMeta();
    const hasToken = Boolean(String(state.config?.cf?.workerToken || '').trim());

    ui.subview.innerHTML = `
      ${settingsPageHead(L('临时邮箱 API 接口文档', 'Temp Mail API Docs'))}
      <div class="subview-body">
        <div class="version-status-hero" style="margin-bottom:11px">
          <div style="font-size:12px;font-weight:700;color:var(--ink)">已暴露在线交互式文档与 OpenAPI 3.0 规范</div>
          <div style="font-size:11px;color:var(--ink-2);line-height:1.5">
            鉴权支持 <code>Authorization: Bearer &lt;TOKEN&gt;</code>、<code>X-API-Key</code> 或 URL 参数 <code>?token=&lt;TOKEN&gt;</code>。浏览器打开在线文档可直接填入密钥在线调试全部接口。
          </div>
          <div class="tool-action-bar">
            <button type="button" class="tool-btn primary" data-action="version-open-code" data-url="${escapeAttr(info.docsUrl)}">${icon('external', 12)} 浏览器打开完整在线文档 (/docs)</button>
            <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多功能" aria-label="更多功能" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
            <div class="more-menu-source" hidden>
              <button type="button" class="more-menu-item" role="menuitem" data-action="version-copy-url" data-url="${escapeAttr(info.docsUrl)}">
                <span class="more-menu-icon">${icon('copy', 13)}</span>
                <span class="more-menu-label">复制文档地址</span>
              </button>
              <button type="button" class="more-menu-item" role="menuitem" data-action="version-open-code" data-url="${escapeAttr(info.openApiUrl)}">
                <span class="more-menu-icon">${icon('code', 13)}</span>
                <span class="more-menu-label">查看 OpenAPI JSON</span>
              </button>
            </div>
          </div>
        </div>

        <div class="settings-subhead">核心接口速查（共 5 个）</div>
        ${info.endpoints.map((ep) => `
          <div class="api-doc-card">
            <div class="api-doc-head">
              <span class="api-method-badge ${ep.method}" data-i18n-skip>${ep.method}</span>
              <span class="api-path-code" data-i18n-skip>${escapeHTML(ep.path)}</span>
              <span style="font-size:11.5px;font-weight:650;color:var(--ink);margin-left:auto">${escapeHTML(ep.title)}</span>
            </div>
            <div class="api-doc-desc" data-i18n-skip>${escapeHTML(ep.desc)}</div>
            <div class="api-doc-desc" style="color:var(--ink-3)" data-i18n-skip>${escapeHTML(ep.resp)}</div>
            <pre class="api-code-pre" data-i18n-skip>${escapeHTML(ep.curlTpl.replace(/__TOKEN__/g, '<AUTH_TOKEN>'))}</pre>
            <div style="display:flex;justify-content:flex-end;gap:6px">
              <button type="button" class="r2-mini-btn" data-action="copy-mail-api-curl" data-ep="${escapeAttr(ep.id)}" data-with-token="0">${icon('copy', 10)} 复制示例 cURL</button>
              ${hasToken ? `<button type="button" class="r2-mini-btn primary" data-action="copy-mail-api-curl" data-ep="${escapeAttr(ep.id)}" data-with-token="1">${icon('bolt', 10)} 复制带密钥 cURL</button>` : ''}
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderCFMailDetailSettings() {
    const msgs = state.cfRuntime.mailMessages || [];
    const msg = msgs.find((m) => m.id === state.cfRuntime.mailDetailId) || msgs[0] || null;
    if (!msg) {
      renderCFMailInboxSettings();
      return;
    }
    const isHtml = hasEmailHtml(msg);
    const viewMode = isHtml && state.cfRuntime.mailDetailView !== 'text' ? 'html' : 'text';
    const timeStr = new Date(msg.receivedAt || Date.now()).toLocaleString('zh-CN', { hour12: false });
    const renderedHtml = viewMode === 'html' ? sanitizeAndTranspileEmailHtml(msg.html || msg.text || '') : '';
    const plainBody = getDecodedEmailPlainText(msg);

    ui.subview.innerHTML = `
      ${settingsPageHead(L('邮件详情', 'Email Detail'))}
      <div class="subview-body">
        <div class="mail-detail-meta">
          <div class="mail-detail-title" data-i18n-skip>${escapeHTML(msg.subject || '(无主题)')}</div>
          <div class="mail-detail-kv"><b>${L('发件人', 'From')}：</b><span data-i18n-skip>${escapeHTML(msg.from || '未知')}</span></div>
          <div class="mail-detail-kv"><b>${L('收件箱', 'To')}：</b><span data-i18n-skip>${escapeHTML(msg.to || state.cfRuntime.mailInboxAddress || '')}</span></div>
          <div class="mail-detail-kv"><b>${L('时间', 'Date')}：</b><span data-i18n-skip>${escapeHTML(timeStr)}</span></div>
          ${msg.code ? `
            <div class="mail-otp-banner" style="margin-top:4px;margin-bottom:0">
              <span>提取验证码：</span>
              <span class="mail-otp-code" data-i18n-skip>${escapeHTML(msg.code)}</span>
              <div class="flex-spacer"></div>
              <button type="button" class="bar-chip primary" data-action="cf-mail-copy-code" data-code="${escapeAttr(msg.code)}">${icon('copy', 11)} 复制验证码</button>
            </div>
          ` : ''}
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${msg.verifyUrl ? `<button type="button" class="bar-chip primary" data-action="open-record-url" data-url="${escapeAttr(msg.verifyUrl)}">${icon('external', 11)} 打开激活/验证链接</button>` : ''}
            <button type="button" class="bar-chip" data-action="cf-mail-save-notion" data-id="${escapeAttr(msg.id)}">${icon('database', 11)} 转存到 Notion</button>
            <div class="flex-spacer"></div>
            <button type="button" class="bar-chip" data-action="cf-mail-delete-msg" data-id="${escapeAttr(msg.id)}">${icon('trash', 11)} 删除此邮件</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;margin:6px 2px 8px">
          <span class="settings-subhead" style="margin:0">${isHtml ? L('邮件内容（HTML 已安全转译）', 'Content (Transpiled HTML)') : L('邮件正文', 'Message body')}</span>
          ${isHtml ? `
            <div class="segmented" role="group">
              <button type="button" data-action="cf-mail-detail-mode" data-mode="html" class="${viewMode === 'html' ? 'active' : ''}">${L('富文本视图', 'Rich HTML')}</button>
              <button type="button" data-action="cf-mail-detail-mode" data-mode="text" class="${viewMode === 'text' ? 'active' : ''}">${L('纯文本', 'Plain text')}</button>
            </div>
          ` : ''}
        </div>

        ${viewMode === 'html' && renderedHtml
          ? `<div class="mail-html-paper" data-i18n-skip>${renderedHtml}</div>`
          : `<div class="mail-plain-body" data-i18n-skip>${escapeHTML(plainBody || '(邮件正文为空)')}</div>`
        }
      </div>
    `;
  }

  function renderVersionManagerSettings() {
    const v = state.versionInfo || {};
    const origin = resolveUpdateOrigin();
    const isGithubSource = !origin || v.sourceKind === 'github';
    const codeUrl = v.codeUrl || (origin ? `${origin}/code` : APP.upstreamCodeViewUrl);
    const rawUrl = v.rawUrl || (origin ? `${origin}/script/raw.txt` : APP.upstreamRawScriptUrl);
    const installUrl = v.installUrl || (origin ? `${origin}/notion-quick-capture.user.js` : APP.upstreamRawScriptUrl);
    const remoteVer = v.remoteVersion || '';
    const hasUpdate = Boolean(v.hasUpdate && remoteVer);
    const upstreamVer = v.upstreamVersion || '';
    const upstreamAhead = Boolean(v.upstreamAhead && upstreamVer);
    const workerBehindUpstream = Boolean(
      (v.workerBehindUpstream || (!isGithubSource && upstreamVer && remoteVer && compareSemver(upstreamVer, remoteVer) > 0))
      && upstreamVer
    );
    const frontendBehindUpstream = Boolean(upstreamVer && compareSemver(upstreamVer, APP.version) > 0);
    const workerBehindLocal = Boolean(!isGithubSource && remoteVer && compareSemver(APP.version, remoteVer) > 0);
    const updatedStr = v.updatedAt ? new Date(v.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '';
    const sizeStr = v.size ? `${(v.size / 1024).toFixed(1)} KB` : '';
    const sourceLabel = isGithubSource ? 'GitHub 官方开源仓库最新版本' : '当前连接的私有 Worker 版本';

    const changelogOpen = Boolean(state.cfRuntime?.changelogExpanded);
    const primaryActionHtml = hasUpdate
      ? `<button type="button" class="tool-btn primary" data-action="version-install-update" data-url="${escapeAttr(installUrl)}">
          ${icon('bolt', 13.5)} 升级
        </button>`
      : upstreamAhead
        ? `<button type="button" class="tool-btn primary" data-action="version-install-update" data-url="${escapeAttr(APP.upstreamRawScriptUrl)}">
            ${icon('bolt', 13.5)} 升级
          </button>`
        : workerBehindLocal
          ? `<button type="button" class="tool-btn" disabled data-tip="私有 Worker 尚未同步至当前前端版本">
              ${icon('check', 13.5)} 已是最新
            </button>`
          : `<button type="button" class="tool-btn" data-action="version-install-update" data-url="${escapeAttr(installUrl)}">
              ${icon('refresh', 13)} 重新安装
            </button>`;

    ui.subview.innerHTML = `
      ${settingsPageHead(L('版本管理与在线更新', 'Version & Cloud Update'))}
      <div class="subview-body">
        <div class="version-status-hero">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-size:11px;color:var(--ink-3)">当前已安装版本</div>
              <div style="font-size:18px;font-weight:750;color:var(--ink);display:flex;align-items:center;gap:8px;margin-top:2px">
                <span data-i18n-skip>v${escapeHTML(APP.version)}</span>
                ${hasUpdate
                  ? `<span class="version-update-badge">发现新版本 v${escapeHTML(remoteVer)}</span>`
                  : upstreamAhead
                    ? `<span class="version-update-badge">开源仓库已更新 v${escapeHTML(upstreamVer)}</span>`
                    : (remoteVer ? `<span class="row-badge on">已是最新版本</span>` : '')}
              </div>
            </div>
            <button type="button" class="tool-btn" data-action="version-check-now" ${v.checking ? 'disabled' : ''}>
              ${v.checking ? '<span class="spinner"></span> 检查中…' : `${icon('refresh', 13)} 检查更新`}
            </button>
          </div>
          <div style="font-size:11.5px;color:var(--ink-2)">
            ${remoteVer
              ? `${sourceLabel}：<b>v${escapeHTML(remoteVer)}</b>${updatedStr ? ` · 发布于 ${escapeHTML(updatedStr)}` : ''}${sizeStr ? ` · ${escapeHTML(sizeStr)}` : ''}${!isGithubSource && upstreamVer && !workerBehindUpstream ? ` · 与 GitHub 官方同步` : ''}`
              : (v.error ? `<span style="color:var(--red)">检查失败：${escapeHTML(v.error)}</span>` : '正在读取最新云端版本信息…')}
          </div>
          <div class="tool-action-bar" style="margin-top:2px">
            ${primaryActionHtml}
            <button type="button" class="tool-btn" data-action="version-open-code" data-url="${escapeAttr(codeUrl)}">
              ${icon('external', 13)} 查看新代码
            </button>
            <button type="button" class="tool-btn" data-action="version-copy-code">
              ${icon('copy', 13)} 复制源码
            </button>
          </div>
        </div>

        ${(workerBehindUpstream || upstreamAhead) ? `
          <div class="settings-card" style="margin-bottom:12px;border-color:var(--accent)">
            <div class="tool-card-body">
              <div style="font-size:12px;font-weight:700;color:var(--accent-strong)">官方开源仓库已发布新版 v${escapeHTML(upstreamVer)}（私有 Worker 当前为 v${escapeHTML(remoteVer || APP.version)}）</div>
              <div style="font-size:11.5px;color:var(--ink-2);line-height:1.55">
                通过 GitHub Fork 部署时，定时 Action 会自动追更并同步你的 Cloudflare Worker；也可前往自己 Fork 仓库的 <b>Actions → 一键部署 NCF 到 Cloudflare → Run workflow</b> 手动同步。
              </div>
              ${v.upstreamChangelog ? `<div style="padding:8px 10px;border-radius:8px;background:var(--card-2);font-size:11.5px;line-height:1.55;color:var(--ink-2);white-space:pre-wrap" data-i18n-skip>${escapeHTML(v.upstreamChangelog)}</div>` : ''}
              ${!frontendBehindUpstream ? `<div style="font-size:11.5px;font-weight:600;color:var(--green, #1f8f5f)">✓ 当前前端已升级至 v${escapeHTML(APP.version)}，只需同步私有 Worker 即可对齐后端</div>` : ''}
              <div class="tool-action-bar">
                <button type="button" class="tool-btn primary" data-action="version-open-code" data-url="${escapeAttr(APP.repoUrl)}">${icon('external', 13)} 打开开源仓库</button>
                ${frontendBehindUpstream ? `<button type="button" class="tool-btn" data-action="version-install-update" data-url="${escapeAttr(APP.upstreamRawScriptUrl)}">${icon('bolt', 13)} 升级前端</button>` : ''}
              </div>
            </div>
          </div>
        ` : ''}

        ${v.changelog ? `
          <div class="settings-card changelog-fold${changelogOpen ? ' open' : ''}" style="margin-bottom:12px">
            <button type="button" class="changelog-fold-head" data-action="toggle-version-changelog" aria-expanded="${changelogOpen}">
              <span class="changelog-fold-icon">${icon('fileText', 13.5)}</span>
              <span class="changelog-fold-title">最新版本更新说明 <span class="changelog-fold-ver" data-i18n-skip>(v${escapeHTML(remoteVer || APP.version)})</span></span>
              <span class="changelog-fold-meta">${changelogOpen ? '收起' : '展开'}</span>
              ${icon('chevronDown', 13, 'changelog-fold-caret')}
            </button>
            <div class="changelog-fold-body"${changelogOpen ? '' : ' hidden'} data-i18n-skip>${escapeHTML(v.changelog)}</div>
          </div>
        ` : ''}

        <div class="settings-subhead">${isGithubSource ? 'GitHub 官方代码与直装链接' : '云端代码直链（浏览器访问可直接查看）'}</div>
        <div class="settings-card">
          <div class="tool-card-body">
            <div>
              <div style="font-size:11px;font-weight:600;color:var(--ink-2);margin-bottom:4px">在线源码浏览与一键更新页</div>
              <div class="version-url-row">
                <span class="version-url-text" data-i18n-skip>${escapeHTML(codeUrl)}</span>
                <button type="button" class="bar-chip" data-action="version-copy-url" data-url="${escapeAttr(codeUrl)}">${icon('copy', 10.5)} 复制</button>
                <button type="button" class="bar-chip primary" data-action="version-open-code" data-url="${escapeAttr(codeUrl)}">${icon('external', 10.5)} 打开</button>
              </div>
            </div>
            <div>
              <div style="font-size:11px;font-weight:600;color:var(--ink-2);margin-bottom:4px">纯文本源码直链 (Raw)</div>
              <div class="version-url-row">
                <span class="version-url-text" data-i18n-skip>${escapeHTML(rawUrl)}</span>
                <button type="button" class="bar-chip" data-action="version-copy-url" data-url="${escapeAttr(rawUrl)}">${icon('copy', 10.5)} 复制</button>
                <button type="button" class="bar-chip" data-action="version-open-code" data-url="${escapeAttr(rawUrl)}">${icon('external', 10.5)} 查看</button>
              </div>
            </div>
            <div>
              <div style="font-size:11px;font-weight:600;color:var(--ink-2);margin-bottom:4px">Tampermonkey 直装 / 自动更新地址 (.user.js)</div>
              <div class="version-url-row">
                <span class="version-url-text" data-i18n-skip>${escapeHTML(installUrl)}</span>
                <button type="button" class="bar-chip" data-action="version-copy-url" data-url="${escapeAttr(installUrl)}">${icon('copy', 10.5)} 复制</button>
                <button type="button" class="bar-chip" data-action="version-install-update" data-url="${escapeAttr(installUrl)}" ${workerBehindLocal ? 'disabled data-tip="私有 Worker 版本低于当前已安装版本"' : ''}>${icon('bolt', 10.5)} ${hasUpdate ? '升级' : (workerBehindLocal ? `v${escapeHTML(remoteVer)}` : '重装')}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderCFCronSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const ch = cf.notifyChannels || CF_NOTIFY_DEFAULTS;
    ui.subview.innerHTML = `
      ${settingsPageHead(L('定时提醒与每日知识日报', 'Reminders & Daily Digest'))}
      <div class="subview-body">
        <div class="settings-subhead">${L('每日 AI 知识日报 & 随机漫步', 'Daily AI Digest & Random Walk')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-row" style="padding:4px 0 8px">
              <div class="row-main">
                <div class="row-title">${L('开启每日知识日报自动推送', 'Enable Daily AI Knowledge Digest')}</div>
                <div class="row-sub">${L('关闭状态下绝不推送；开启后每天定时汇总近 24h 新增速记 + 历史随机漫步推送给你', 'Strictly opt-in. When ON, summarizes recent notes + random historical notes daily.')}</div>
              </div>
              <button class="switch${cf.digestEnabled ? ' on' : ''}" data-action="toggle-cf-digest" role="switch" aria-checked="${Boolean(cf.digestEnabled)}"></button>
            </div>
            <div class="cf-preset-grid">
              <div class="settings-form-field">
                <label>${L('每日推送时间', 'Daily push time')}</label>
                <input class="cf-digest-time blocklist-input" type="time" value="${escapeAttr(cf.digestTime || '08:30')}" />
              </div>
              <div class="settings-form-field">
                <label>${L('历史随机漫步条数', 'Random walk count')}</label>
                <input class="cf-digest-count blocklist-input" type="number" min="1" max="6" value="${escapeAttr(cf.digestRandomCount || 3)}" />
              </div>
            </div>
            <div style="display:flex;gap:8px;margin-top:4px">
              <button class="btn-secondary" data-action="cf-digest-run-now" ${state.cfRuntime.digestBusy ? 'disabled' : ''}>
                ${state.cfRuntime.digestBusy ? '<span class="spinner"></span> 生成推送中' : `${icon('sparkle', 12)} 立即试推一期`}
              </button>
            </div>
          </div>
        </div>

        <div class="settings-subhead">${L('推送通知渠道（飞书 / 邮件 / 企业微信）', 'Notification Channels (Feishu / Email / WeCom)')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-row" style="padding:4px 0">
              <div class="row-main"><div class="row-title">飞书群机器人 Webhook</div></div>
              <button class="switch${ch.feishuEnabled ? ' on' : ''}" data-action="toggle-cf-ch" data-ch="feishuEnabled" role="switch" aria-checked="${Boolean(ch.feishuEnabled)}"></button>
            </div>
            <input class="cf-ch-feishu-url blocklist-input" type="url" spellcheck="false" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..." value="${escapeAttr(ch.feishuWebhook || '')}" />
            <input class="cf-ch-feishu-secret blocklist-input" type="password" spellcheck="false" placeholder="飞书签名校验密钥 Secret（未开启签名可留空）" value="${escapeAttr(ch.feishuSecret || '')}" style="margin-top:5px" />

            <div class="settings-row" style="padding:10px 0 4px">
              <div class="row-main"><div class="row-title">企业微信群机器人 Webhook</div></div>
              <button class="switch${ch.wecomEnabled ? ' on' : ''}" data-action="toggle-cf-ch" data-ch="wecomEnabled" role="switch" aria-checked="${Boolean(ch.wecomEnabled)}"></button>
            </div>
            <input class="cf-ch-wecom-url blocklist-input" type="url" spellcheck="false" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..." value="${escapeAttr(ch.wecomWebhook || '')}" />

            <div class="settings-row" style="padding:10px 0 4px">
              <div class="row-main"><div class="row-title">邮件通知（Resend / SMTP2GO / Webhook）</div></div>
              <button class="switch${ch.emailEnabled ? ' on' : ''}" data-action="toggle-cf-ch" data-ch="emailEnabled" role="switch" aria-checked="${Boolean(ch.emailEnabled)}"></button>
            </div>
            <div class="cf-preset-grid">
              <select class="cf-ch-email-provider blocklist-input" style="height:36px">
                <option value="resend" ${ch.emailProvider === 'resend' ? 'selected' : ''}>Resend API (免费 3000封/月)</option>
                <option value="smtp2go" ${ch.emailProvider === 'smtp2go' ? 'selected' : ''}>SMTP2GO API</option>
                <option value="webhook" ${ch.emailProvider === 'webhook' ? 'selected' : ''}>自定义邮件 Webhook</option>
              </select>
              <input class="cf-ch-email-to blocklist-input" type="email" spellcheck="false" placeholder="接收通知的邮箱地址" value="${escapeAttr(ch.emailTo || '')}" />
            </div>
            <div class="cf-preset-grid" style="margin-top:5px">
              <input class="cf-ch-email-from blocklist-input" type="text" spellcheck="false" placeholder="发件人地址 (如 noreply@你的域名)" value="${escapeAttr(ch.emailFrom || '')}" />
              <input class="cf-ch-email-key blocklist-input" type="password" spellcheck="false" placeholder="API Key（或自定义 Webhook URL）" value="${escapeAttr(ch.emailProvider === 'webhook' ? (ch.emailWebhookUrl || '') : (ch.emailApiKey || ''))}" />
            </div>

            <div style="display:flex;gap:8px;margin-top:12px">
              <button class="btn-secondary" data-action="test-cf-notify">${icon('bell', 12)} 发送测试推送</button>
              <div class="flex-spacer"></div>
              <button class="btn-primary accent" data-action="save-cf-cron">${icon('check', 13)} 保存并同步到云端</button>
            </div>
          </div>
        </div>

        <div class="settings-subhead">${L(`待执行定时推送 · ${(state.cfRuntime.reminders || []).length}`, `Pending Scheduled Pushes · ${(state.cfRuntime.reminders || []).length}`)}</div>
        <div class="settings-card">
          ${(state.cfRuntime.reminders || []).length ? (state.cfRuntime.reminders || []).map((rem) => {
            const dueStr = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(rem.dueAt));
            const chLabel = Array.isArray(rem.targetChannels) && rem.targetChannels.length ? rem.targetChannels.join('+') : '已启用渠道';
            return `
              <div class="settings-row">
                <span class="row-icon">${icon('clock', 14)}</span>
                <div class="row-main">
                  <div class="row-title" data-i18n-skip>${escapeHTML(rem.note || rem.title || '定时推送')}</div>
                  <div class="row-sub" data-i18n-skip>${escapeHTML(dueStr)} · 推至 ${escapeHTML(chLabel)}${rem.body ? ` · ${escapeHTML(truncate(rem.body, 28))}` : ''}</div>
                </div>
                <button class="row-action" data-action="cancel-cf-reminder" data-id="${escapeAttr(rem.id)}">取消</button>
              </div>
            `;
          }).join('') : `<div class="settings-row"><div class="row-sub">暂无待推送任务。在网页选中任意文字后点击「定时推送」即可添加。</div></div>`}
        </div>
      </div>
    `;
  }

  function collectCFCronFormPatch() {
    const sub = ui.subview;
    if (!sub) return null;
    const prevCf = state.config.cf || CF_DEFAULTS;
    const prevCh = prevCf.notifyChannels || CF_NOTIFY_DEFAULTS;
    const emailProvider = sub.querySelector('.cf-ch-email-provider')?.value || prevCh.emailProvider || 'resend';
    const keyOrUrl = String(sub.querySelector('.cf-ch-email-key')?.value ?? '').trim();
    const nextChannels = Object.assign({}, prevCh, {
      feishuWebhook: String(sub.querySelector('.cf-ch-feishu-url')?.value ?? prevCh.feishuWebhook ?? '').trim(),
      feishuSecret: String(sub.querySelector('.cf-ch-feishu-secret')?.value ?? prevCh.feishuSecret ?? '').trim(),
      wecomWebhook: String(sub.querySelector('.cf-ch-wecom-url')?.value ?? prevCh.wecomWebhook ?? '').trim(),
      emailProvider,
      emailTo: String(sub.querySelector('.cf-ch-email-to')?.value ?? prevCh.emailTo ?? '').trim(),
      emailFrom: String(sub.querySelector('.cf-ch-email-from')?.value ?? prevCh.emailFrom ?? '').trim(),
      emailApiKey: emailProvider === 'webhook' ? prevCh.emailApiKey : keyOrUrl,
      emailWebhookUrl: emailProvider === 'webhook' ? keyOrUrl : prevCh.emailWebhookUrl
    });
    return Object.assign({}, prevCf, {
      digestTime: String(sub.querySelector('.cf-digest-time')?.value || prevCf.digestTime || '08:30'),
      digestRandomCount: clamp(Number(sub.querySelector('.cf-digest-count')?.value) || 3, 1, 6),
      notifyChannels: nextChannels
    });
  }

  function renderCFSyncSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    ui.subview.innerHTML = `
      ${settingsPageHead(L('CF KV 多设备加密云同步', 'Encrypted Multi-device Sync'))}
      <div class="subview-body">
        <div class="settings-help">
          ${icon('lock', 14)}
          <div>
            <strong>${L('PBKDF2 + AES-GCM 256 位端到端加密', 'End-to-End Encrypted via Web Crypto')}</strong>
            <p>${L('你的 Notion Token、AI Key、模板、黑名单与转发配置会在浏览器本地用同步口令加密后再上传到 CF KV，服务端永远看不到明文。', 'All tokens, AI keys, templates and settings are encrypted locally with your passphrase before uploading to CF KV.')}</p>
          </div>
        </div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field">
              <label>${L('配置槽位名称（默认 default）', 'Sync slot name')}</label>
              <input class="cf-sync-slot blocklist-input" type="text" spellcheck="false" value="${escapeAttr(cf.syncSlot || 'default')}" placeholder="default" />
            </div>
            <div class="settings-form-field">
              <label>${L('端到端加密口令（不落盘保存，每次同步输入）', 'Encryption passphrase')}</label>
              <input class="cf-sync-passphrase blocklist-input" type="password" spellcheck="false" autocomplete="off" placeholder="输入同步加密口令（至少 4 位）" />
            </div>
            <div style="display:flex;gap:8px;margin-top:8px">
              <button class="btn-secondary" data-action="cf-sync-pull" ${state.cfRuntime.syncBusy ? 'disabled' : ''}>${icon('download', 12)} 从云端拉取并恢复</button>
              <div class="flex-spacer"></div>
              <button class="btn-primary accent" data-action="cf-sync-push" ${state.cfRuntime.syncBusy ? 'disabled' : ''}>${icon('upload', 12)} 加密上传本机配置</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // [#Drop] Pure Offline ISO-18004 SVG QR Code Encoder + R2 Cross-Device Airdrop
  // ---------------------------------------------------------------------------

  const QR_VER_TABLE = [
    null,
    [21, 19, 7, [], 1],
    [25, 34, 10, [6, 18], 1],
    [29, 55, 15, [6, 22], 1],
    [33, 80, 20, [6, 26], 1],
    [37, 108, 26, [6, 30], 1],
    [41, 136, 18, [6, 34], 2],
    [45, 156, 20, [6, 22, 38], 2],
    [49, 194, 24, [6, 24, 42], 2]
  ];

  function encodeQrSvg(text, pixelSize = 156) {
    const bytes = Array.from(new TextEncoder().encode(String(text || '')));
    let ver = 1;
    while (ver <= 8 && bytes.length + 2 > QR_VER_TABLE[ver][1]) ver += 1;
    if (ver > 8) return '';
    const [dim, totalDataCw, ecPerBlock, alignCenters, numBlocks] = QR_VER_TABLE[ver];

    // 1. Bitstream: Byte mode (0100) + 8-bit length + UTF-8 bytes + terminator + pad 0xEC/0x11
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    const maxBits = totalDataCw * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
      dataCw.push(b);
    }
    let padToggle = true;
    while (dataCw.length < totalDataCw) {
      dataCw.push(padToggle ? 0xec : 0x11);
      padToggle = !padToggle;
    }

    // 2. GF(256) & Reed-Solomon Error Correction + Interleaving
    const EXP = new Uint8Array(512);
    const LOG = new Uint8Array(256);
    let gVal = 1;
    for (let i = 0; i < 255; i += 1) {
      EXP[i] = gVal;
      LOG[gVal] = i;
      gVal = (gVal << 1) ^ (gVal & 0x80 ? 0x11d : 0);
    }
    for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
    const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
    let gen = [1];
    for (let i = 0; i < ecPerBlock; i += 1) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j += 1) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], EXP[i]);
      }
      gen = next;
    }
    const blockLen = Math.floor(totalDataCw / numBlocks);
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < numBlocks; b += 1) {
      const slice = dataCw.slice(b * blockLen, (b + 1) * blockLen);
      dataBlocks.push(slice);
      const rem = new Uint8Array(ecPerBlock);
      for (const byte of slice) {
        const factor = byte ^ rem[0];
        rem.copyWithin(0, 1);
        rem[ecPerBlock - 1] = 0;
        for (let j = 0; j < ecPerBlock; j += 1) rem[j] ^= gfMul(gen[j + 1], factor);
      }
      ecBlocks.push(Array.from(rem));
    }
    const finalCw = [];
    for (let i = 0; i < blockLen; i += 1) {
      for (let b = 0; b < numBlocks; b += 1) finalCw.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < ecPerBlock; i += 1) {
      for (let b = 0; b < numBlocks; b += 1) finalCw.push(ecBlocks[b][i]);
    }

    // 3. Matrix Construction (0 = light, 1 = dark; isFunc tracks non-data modules)
    const mat = Array.from({ length: dim }, () => new Uint8Array(dim));
    const isFunc = Array.from({ length: dim }, () => new Uint8Array(dim));
    const setFn = (r, c, dark) => {
      if (r < 0 || c < 0 || r >= dim || c >= dim) return;
      mat[r][c] = dark ? 1 : 0;
      isFunc[r][c] = 1;
    };
    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr += 1) {
        for (let dc = -1; dc <= 7; dc += 1) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFn(r0 + dr, c0 + dc, inOuter && (onRing || inCore));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, dim - 7);
    drawFinder(dim - 7, 0);
    for (let i = 8; i < dim - 8; i += 1) {
      setFn(6, i, i % 2 === 0);
      setFn(i, 6, i % 2 === 0);
    }
    for (const rC of alignCenters) {
      for (const cC of alignCenters) {
        if ((rC <= 8 && cC <= 8) || (rC <= 8 && cC >= dim - 9) || (rC >= dim - 9 && cC <= 8)) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            setFn(rC + dr, cC + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
          }
        }
      }
    }
    // Reserve format areas + dark module
    for (let i = 0; i <= 8; i += 1) {
      if (!isFunc[8][i]) setFn(8, i, false);
      if (!isFunc[i][8]) setFn(i, 8, false);
      if (i < 8) {
        setFn(8, dim - 1 - i, false);
        setFn(dim - 1 - i, 8, false);
      }
    }
    setFn(dim - 8, 8, true);
    if (ver >= 7) {
      let vRem = ver << 12;
      for (let i = 17; i >= 12; i -= 1) if ((vRem >>> i) & 1) vRem ^= 0x1f25 << (i - 12);
      const vBits = (ver << 12) | vRem;
      for (let i = 0; i < 18; i += 1) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = dim - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFn(a, b, bit);
        setFn(b, a, bit);
      }
    }

    // 4. Zigzag Data Placement + Mask 0 ((r + c) % 2 === 0) + Format Bits (L, Mask 0 = 0x77c4)
    let bitIdx = 0;
    const totalBits = finalCw.length * 8;
    let upward = true;
    for (let right = dim - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < dim; v += 1) {
        const r = upward ? dim - 1 - v : v;
        for (let j = 0; j < 2; j += 1) {
          const c = right - j;
          if (!isFunc[r][c]) {
            let dark = 0;
            if (bitIdx < totalBits) {
              dark = (finalCw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx += 1;
            }
            if ((r + c) % 2 === 0) dark ^= 1;
            mat[r][c] = dark;
          }
        }
      }
      upward = !upward;
    }
    const fmt = 0x77c4;
    for (let i = 0; i <= 5; i += 1) mat[8][i] = (fmt >>> (14 - i)) & 1;
    mat[8][7] = (fmt >>> 8) & 1;
    mat[8][8] = (fmt >>> 7) & 1;
    mat[7][8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i += 1) mat[14 - i][8] = (fmt >>> (14 - i)) & 1;
    for (let i = 0; i < 8; i += 1) mat[8][dim - 1 - i] = (fmt >>> i) & 1;
    for (let i = 8; i < 15; i += 1) mat[dim - 15 + i][8] = (fmt >>> i) & 1;

    // 5. Render crisp single-<path> SVG
    let d = '';
    for (let r = 0; r < dim; r += 1) {
      for (let c = 0; c < dim; c += 1) {
        if (mat[r][c]) d += `M${c + 2},${r + 2}h1v1h-1z`;
      }
    }
    const vb = dim + 4;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#fff"/><path d="${d}" fill="#141312"/></svg>`;
  }

  function formatDropRemaining(item) {
    if (!item) return '';
    if (item.burnAfterRead) return L('🔥 1 次后即焚', '🔥 Burn after 1 download');
    if (!item.expiresAt) return L('永久保留', 'Permanent');
    const rem = Math.max(0, item.expiresAt - Date.now());
    if (rem <= 0) return L('已过期', 'Expired');
    if (rem >= 86400000) return L(`${Math.ceil(rem / 86400000)} 天后清理`, `${Math.ceil(rem / 86400000)}d left`);
    if (rem >= 3600000) return L(`${Math.ceil(rem / 3600000)} 小时后清理`, `${Math.ceil(rem / 3600000)}h left`);
    return L(`${Math.max(1, Math.ceil(rem / 60000))} 分钟后清理`, `${Math.max(1, Math.ceil(rem / 60000))}m left`);
  }

  let dropListSeq = 0;

  async function loadCFDropItems(options = {}) {
    if (!cfWorkerReady()) return;
    if (state.cfRuntime.dropBusy && !options.force) return;
    const seq = ++dropListSeq;
    state.cfRuntime.dropBusy = true;
    if (!options.silent && state.view === 'settings' && state.settingsPage === 'cf-drop') {
      refreshSettingsView();
    }
    let didUpdate = false;
    try {
      const res = await cfWorkerRequest('GET', '/api/drop/list');
      if (seq !== dropListSeq) return;
      const list = Array.isArray(res.items) ? res.items : [];
      state.cfRuntime.dropItems = list;
      state.cfRuntime.dropLoaded = true;
      didUpdate = true;
      if (state.cfRuntime.lastDrop && !list.some((x) => x.id === state.cfRuntime.lastDrop.id)) {
        state.cfRuntime.lastDrop = list[0] || null;
      } else if (!state.cfRuntime.lastDrop && list[0]) {
        state.cfRuntime.lastDrop = list[0];
      }
    } catch (err) {
      if (!options.silent) toast(err.message || L('加载空投箱失败', 'Failed to load Airdrop list'), { type: 'error' });
    } finally {
      state.cfRuntime.dropBusy = false;
      if (state.view === 'settings' && state.settingsPage === 'cf-drop' && (!options.silent || didUpdate)) {
        refreshSettingsView();
      }
      if (didUpdate && state.tab === 'tools' && state.view === 'main') {
        renderToolsPane();
      }
    }
  }

  async function uploadFileToCFDrop(file, options = {}) {
    if (!file) return null;
    if (!cfWorkerReady()) {
      toast(L('请先连接 Cloudflare Worker', 'Connect Cloudflare Worker first'), { type: 'error' });
      return null;
    }
    const ttlSeconds = Number(options.ttlSeconds ?? state.cfRuntime.dropTtl ?? 86400);
    const burnAfterRead = Boolean(options.burnAfterRead ?? state.cfRuntime.dropBurn);
    const loading = toast(L(`正在上传空投文件「${file.name}」…`, `Uploading "${file.name}"…`), { timeout: 60000 });
    state.cfRuntime.dropBusy = true;
    try {
      const contentType = file.type || 'application/octet-stream';
      const bytes = typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : file;
      const bodyBlob = typeof Blob !== 'undefined' && !(bytes instanceof Blob) ? new Blob([bytes], { type: contentType }) : bytes;
      const res = await cfWorkerRequest('POST', '/api/drop/upload', bodyBlob, {
        timeout: 120000,
        headers: {
          'Content-Type': contentType,
          'X-NCF-Content-Type': contentType,
          'X-NCF-Filename': encodeURIComponent(file.name || 'file.bin'),
          'X-NCF-TTL': String(ttlSeconds),
          'X-NCF-Burn': burnAfterRead ? '1' : '0'
        }
      });
      if (!res?.item) throw new Error(L('空投上传失败', 'Drop upload failed'));
      state.cfRuntime.lastDrop = res.item;
      state.cfRuntime.dropItems = [res.item, ...(state.cfRuntime.dropItems || []).filter((x) => x.id !== res.item.id)];
      state.cfRuntime.dropLoaded = true;
      await copyText(res.item.pageUrl);
      removeToast(loading);
      if (state.view === 'settings' && state.settingsPage === 'cf-drop') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      openDropQrDialog(res.item);
      toast(L('已生成跨端空投链接并复制！手机扫码即可下载', 'Airdrop ready & copied! Scan QR on phone'), { type: 'success' });
      return res.item;
    } catch (err) {
      removeToast(loading);
      toast(err.message || L('空投上传失败', 'Airdrop upload failed'), { type: 'error' });
      return null;
    } finally {
      state.cfRuntime.dropBusy = false;
    }
  }

  async function uploadTextToCFDrop(text, title = '', options = {}) {
    const clean = String(text || '').trim();
    if (!clean) {
      toast(L('请输入要投递的文本内容', 'Enter text to drop'), { type: 'error' });
      return null;
    }
    if (!cfWorkerReady()) {
      toast(L('请先连接 Cloudflare Worker', 'Connect Cloudflare Worker first'), { type: 'error' });
      return null;
    }
    const ttlSeconds = Number(options.ttlSeconds ?? state.cfRuntime.dropTtl ?? 86400);
    const burnAfterRead = Boolean(options.burnAfterRead ?? state.cfRuntime.dropBurn);
    state.cfRuntime.dropBusy = true;
    try {
      const res = await cfWorkerRequest('POST', '/api/drop/upload', {
        kind: 'text',
        title: String(title || '').trim(),
        text: clean,
        ttlSeconds,
        burnAfterRead
      });
      if (!res?.item) throw new Error(L('投递失败', 'Drop failed'));
      state.cfRuntime.lastDrop = res.item;
      state.cfRuntime.dropItems = [res.item, ...(state.cfRuntime.dropItems || []).filter((x) => x.id !== res.item.id)];
      state.cfRuntime.dropLoaded = true;
      await copyText(res.item.pageUrl);
      if (state.view === 'settings' && state.settingsPage === 'cf-drop') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      openDropQrDialog(res.item);
      toast(L('文本快传已生成并复制链接！手机扫码即可一键复制', 'Text drop ready! Scan QR on phone'), { type: 'success' });
      return res.item;
    } catch (err) {
      toast(err.message || L('文本快传失败', 'Text drop failed'), { type: 'error' });
      return null;
    } finally {
      state.cfRuntime.dropBusy = false;
    }
  }

  function openDropQrDialog(item) {
    if (!item?.pageUrl) return;
    const qrSvg = encodeQrSvg(item.pageUrl, 152);
    showDialog({
      type: 'custom-html',
      title: L('📱 手机扫码接收空投', '📱 Scan QR on Mobile'),
      confirmLabel: L('复制下载链接', 'Copy Link'),
      cancelLabel: L('完成', 'Done'),
      html: `
        <div class="drop-qr-wrap">
          ${qrSvg ? `<div class="drop-qr-svg">${qrSvg}</div>` : ''}
          <div style="font-size:13px;font-weight:650;color:var(--ink);word-break:break-all" data-i18n-skip>${escapeHTML(item.name || '空投文件')}</div>
          <div style="font-size:11.5px;color:var(--ink-3)">${formatFileSize(item.size || 0)} · ${escapeHTML(formatDropRemaining(item))}</div>
          <div class="share-result-box" style="width:100%;margin-top:2px">
            <span class="share-result-url" data-i18n-skip>${escapeHTML(item.pageUrl)}</span>
          </div>
          <div style="font-size:11px;color:var(--ink-3)">手机相机 / 微信扫一扫直接下载或一键复制文本（离线本地生成二维码，不经过任何第三方服务器）</div>
        </div>
      `,
      onConfirm() {
        copyText(item.pageUrl);
        toast(L('空投短链已复制', 'Airdrop link copied'), { type: 'success' });
      }
    });
  }

  function openDropTextDialog() {
    if (!cfWorkerReady()) {
      toast(L('请先连接 Cloudflare Worker', 'Connect CF Worker first'), { type: 'error' });
      return;
    }
    const sel = String(state.selection?.text || '').trim();
    showDialog({
      type: 'custom-html',
      keepOpenOnConfirm: true,
      title: L('📋 跨端投递文本 / 代码 / 链接', '📋 Cross-Device Text Drop'),
      confirmLabel: L('生成二维码与短链', 'Create QR & Link'),
      html: `
        <div class="settings-form-field" style="margin-bottom:8px">
          <label>${L('标题备注（可选）', 'Title (optional)')}</label>
          <input class="drop-text-title blocklist-input" type="text" maxlength="80" placeholder="${L('例如：Wi-Fi 密码 / 终端命令 / 临时密钥…', 'e.g. Wi-Fi password / CLI snippet…')}" />
        </div>
        <div class="settings-form-field" style="margin-bottom:8px">
          <label>${L('要传到手机或另一台设备的内容', 'Text content')}</label>
          <textarea class="drop-text-body blocklist-input" rows="4" style="height:auto;padding:8px 10px;line-height:1.5" placeholder="${L('粘贴任意文本、长链接、代码或配置…', 'Paste text, URL, or code…')}">${escapeHTML(sel)}</textarea>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <select class="drop-modal-ttl r2-sort-select">
            <option value="3600">1 小时后自动销毁</option>
            <option value="86400" selected>24 小时后自动销毁</option>
            <option value="604800">7 天后自动销毁</option>
            <option value="0">永久保留</option>
          </select>
          <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
            <input type="checkbox" class="drop-modal-burn" ${state.cfRuntime.dropBurn ? 'checked' : ''} />
            <span>🔥 查看 1 次后即焚</span>
          </label>
        </div>
      `,
      async onConfirm() {
        const title = String(ui.dialogCard?.querySelector('.drop-text-title')?.value || '').trim();
        const body = String(ui.dialogCard?.querySelector('.drop-text-body')?.value || '').trim();
        const ttlSeconds = Number(ui.dialogCard?.querySelector('.drop-modal-ttl')?.value ?? 86400);
        const burnAfterRead = Boolean(ui.dialogCard?.querySelector('.drop-modal-burn')?.checked);
        if (!body) {
          toast(L('请输入文本内容', 'Enter text first'), { type: 'error' });
          return;
        }
        closeDialog();
        await uploadTextToCFDrop(body, title, { ttlSeconds, burnAfterRead });
      }
    });
  }

  function confirmDeleteCFDropItem(dropId) {
    if (!dropId || !cfWorkerReady()) return;
    const item = (state.cfRuntime.dropItems || []).find((x) => x.id === dropId);
    const label = item?.name || dropId;
    showDialog({
      type: 'confirm',
      icon: 'trash',
      title: L('从 Cloudflare R2 彻底物理删除？', 'Permanently delete from CF R2?'),
      copy: L(
        `确定删除空投「${label}」吗？确认后将直接从你的 Cloudflare R2 存储桶与 KV 中彻底物理删除原文件，释放云端空间，下载链接与二维码立即失效。`,
        `Permanently delete "${label}" from your Cloudflare R2 bucket and KV? Its download link and QR code will immediately 404.`
      ),
      confirmLabel: L('确认真实删除', 'Delete permanently'),
      danger: true,
      async onConfirm() {
        await deleteCFDropItem(dropId);
      }
    });
  }

  async function deleteCFDropItem(dropId) {
    if (!dropId || !cfWorkerReady()) return;
    dropListSeq += 1;
    try {
      await cfWorkerRequest('DELETE', `/api/drop/item?id=${encodeURIComponent(dropId)}`);
      state.cfRuntime.dropItems = (state.cfRuntime.dropItems || []).filter((x) => x.id !== dropId);
      if (state.cfRuntime.lastDrop?.id === dropId) {
        state.cfRuntime.lastDrop = state.cfRuntime.dropItems[0] || null;
      }
      if (state.view === 'settings' && state.settingsPage === 'cf-drop') refreshSettingsView();
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      toast(L('已从 Cloudflare R2 存储桶与 KV 彻底物理删除！', 'Permanently deleted from Cloudflare R2 & KV!'), { type: 'success' });
    } catch (err) {
      toast(err.message || L('删除失败', 'Delete failed'), { type: 'error' });
    }
  }

  function renderCFDropSettings() {
    const items = state.cfRuntime.dropItems || [];
    const ttl = Number(state.cfRuntime.dropTtl ?? 86400);
    const burn = Boolean(state.cfRuntime.dropBurn);
    const latest = state.cfRuntime.lastDrop && items.some((x) => x.id === state.cfRuntime.lastDrop.id)
      ? state.cfRuntime.lastDrop
      : (items[0] || null);
    const qrSvg = latest?.pageUrl ? encodeQrSvg(latest.pageUrl, 136) : '';

    const ttlLabel = ttl === 3600
      ? '1 小时自动清理'
      : ttl === 604800
        ? '7 天自动清理'
        : ttl === 0
          ? '永久保留'
          : '24 小时自动清理';

    ui.subview.innerHTML = `
      ${settingsPageHead(L('R2 跨端文件空投箱', 'R2 Cross-Device Airdrop'))}
      <div class="subview-body">
        <div class="settings-card" style="margin-bottom:12px">
          <div class="tool-card-body">
            <div style="font-size:11.5px;color:var(--ink-2);line-height:1.56">
              支持任意格式文件（PDF / 压缩包 / 安装包 / 图片）与长文本跨电脑 ↔ 手机互传。到期后由 Cloudflare Cron 自动从 R2 存储桶物理清理，不留垃圾占空间。
            </div>
            <div class="drop-policy-row">
              <button type="button" class="drop-policy-pill" data-action="open-card-more-menu" data-tip="点击在更多菜单中调整有效期与阅后即焚">
                ${icon('clock', 12)}
                <span>${ttlLabel}</span>
              </button>
              <button type="button" class="drop-policy-pill${burn ? ' active' : ''}" data-action="drop-toggle-burn" data-tip="点击切换下载 1 次后即焚">
                ${icon('flame', 12)}
                <span>${burn ? '阅后即焚已开启' : '阅后即焚已关闭'}</span>
              </button>
            </div>
            <div class="tool-action-bar">
              <input type="file" class="drop-page-file-input" multiple hidden />
              <button type="button" class="tool-btn primary" data-action="drop-pick-file">${icon('upload', 13.5)} 选择文件生成二维码</button>
              <button type="button" class="tool-btn" data-action="drop-send-text-dialog">${icon('fileText', 13.5)} 投递文本 / 代码</button>
              <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多设置与操作" aria-label="更多设置与操作" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
              <div class="more-menu-source" hidden>
                <div class="more-menu-group-label">安全与销毁策略</div>
                <button type="button" class="more-menu-item" role="menuitem" data-action="drop-toggle-burn">
                  <span class="more-menu-icon">${icon('flame', 13.5)}</span>
                  <span class="more-menu-label">阅后即焚（1 次后销毁）</span>
                  <span class="more-menu-badge${burn ? ' on' : ''}">${burn ? '已开启' : '关闭'}</span>
                </button>
                <div class="more-menu-sep"></div>
                <div class="more-menu-group-label">自动清理有效期</div>
                <button type="button" class="more-menu-item${ttl === 3600 ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${ttl === 3600}" data-action="drop-set-ttl" data-ttl="3600">
                  <span class="more-menu-icon">${icon('clock', 13.5)}</span>
                  <span class="more-menu-label">1 小时自动清理</span>
                  ${ttl === 3600 ? `<span class="more-menu-check">${icon('check', 13)}</span>` : ''}
                </button>
                <button type="button" class="more-menu-item${ttl === 86400 ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${ttl === 86400}" data-action="drop-set-ttl" data-ttl="86400">
                  <span class="more-menu-icon">${icon('clock', 13.5)}</span>
                  <span class="more-menu-label">24 小时自动清理</span>
                  ${ttl === 86400 ? `<span class="more-menu-check">${icon('check', 13)}</span>` : ''}
                </button>
                <button type="button" class="more-menu-item${ttl === 604800 ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${ttl === 604800}" data-action="drop-set-ttl" data-ttl="604800">
                  <span class="more-menu-icon">${icon('clock', 13.5)}</span>
                  <span class="more-menu-label">7 天自动清理</span>
                  ${ttl === 604800 ? `<span class="more-menu-check">${icon('check', 13)}</span>` : ''}
                </button>
                <button type="button" class="more-menu-item${ttl === 0 ? ' is-selected' : ''}" role="menuitemradio" aria-checked="${ttl === 0}" data-action="drop-set-ttl" data-ttl="0">
                  <span class="more-menu-icon">${icon('clock', 13.5)}</span>
                  <span class="more-menu-label">永久保留</span>
                  ${ttl === 0 ? `<span class="more-menu-check">${icon('check', 13)}</span>` : ''}
                </button>
                <div class="more-menu-sep"></div>
                <button type="button" class="more-menu-item" role="menuitem" data-action="drop-refresh-list">
                  <span class="more-menu-icon">${icon('refresh', 13.5)}</span>
                  <span class="more-menu-label">刷新空投列表</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        ${latest ? `
          <div class="drop-qr-wrap" style="margin-bottom:12px">
            <div style="font-size:11px;font-weight:650;color:var(--accent-strong)">最新空投 · 手机相机扫一扫即刻下载</div>
            ${qrSvg ? `<div class="drop-qr-svg" style="width:148px;height:148px">${qrSvg}</div>` : ''}
            <div style="font-size:12.5px;font-weight:650;word-break:break-all" data-i18n-skip>${escapeHTML(latest.name)}</div>
            <div style="font-size:11px;color:var(--ink-3)">${formatFileSize(latest.size || 0)} · ${escapeHTML(formatDropRemaining(latest))}</div>
            <div class="tool-action-bar" style="max-width:260px">
              <button type="button" class="tool-btn primary" data-action="drop-copy-url" data-url="${escapeAttr(latest.pageUrl)}">${icon('copy', 11)} 复制短链</button>
              <button type="button" class="tool-btn" data-action="open-record-url" data-url="${escapeAttr(latest.pageUrl)}">${icon('external', 11)} 打开接收页</button>
            </div>
          </div>
        ` : ''}

        <div class="settings-subhead">当前生效中的空投 (${items.length})</div>
        <div class="settings-card">
          ${items.length ? items.map((it) => `
            <div class="settings-row drop-item-row">
              <span class="row-icon">${icon(it.kind === 'text' ? 'page' : 'airdrop', 14)}</span>
              <div class="row-main">
                <div class="row-title" data-i18n-skip title="${escapeAttr(it.name)}">${escapeHTML(it.name)}</div>
                <div class="row-sub">${formatFileSize(it.size || 0)} · ${escapeHTML(formatDropRemaining(it))}</div>
              </div>
              <div class="drop-item-actions">
                <button type="button" class="r2-mini-btn primary" data-action="drop-show-qr" data-id="${escapeAttr(it.id)}" title="显示二维码">${icon('qrcode', 11)} 码</button>
                <button type="button" class="r2-mini-btn" data-action="drop-copy-url" data-url="${escapeAttr(it.pageUrl)}">复制</button>
                <button type="button" class="r2-mini-btn danger" data-action="drop-delete-item" data-id="${escapeAttr(it.id)}" title="从 R2 物理删除">${icon('trash', 10)}</button>
              </div>
            </div>
          `).join('') : `
            <div class="settings-row">
              <div class="row-sub">当前没有暂存的空投文件。点击上方「选择文件生成二维码」即可跨电脑与手机极速互传。</div>
            </div>
          `}
        </div>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Main Panel "工具" (Tools) Workbench Tab
  // ---------------------------------------------------------------------------

  async function uploadDirectToolImageToR2(file) {
    if (!file) return;
    if (!cfWorkerReady()) {
      toast(L('请先在上方填写并保存 Cloudflare Worker 地址与密钥', 'Save CF Worker URL & token above first'), { type: 'error' });
      return;
    }
    const loadingToast = toast(L('正在上传图片到 CF R2…', 'Uploading image to CF R2…'), { timeout: 20000 });
    try {
      const uploaded = await uploadFileToCFR2(file);
      state.cfRuntime.lastR2Key = uploaded.key || '';
      state.cfRuntime.lastR2Url = uploaded.url;
      state.cfRuntime.lastR2Markdown = uploaded.markdown;
      await copyText(uploaded.markdown);
      if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
      removeToast(loadingToast);
      toast(L('已上传 R2 图床并复制 Markdown 外链！', 'Uploaded to R2 & copied Markdown!'), {
        type: 'success',
        actionLabel: L('查看原图', 'Open'),
        onAction: () => openExternal(uploaded.url)
      });
    } catch (err) {
      removeToast(loadingToast);
      toast(err.message || L('上传 R2 失败', 'R2 upload failed'), { type: 'error' });
    }
  }

  function renderCFR2GallerySettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const layout = ['grid-2', 'grid-3', 'list'].includes(cf.r2Layout) ? cf.r2Layout : 'grid-2';
    const sortBy = cf.r2SortBy || 'time-desc';
    const allItems = state.cfRuntime.r2Items || [];
    const items = getSortedFilteredR2Items();
    const totalBytes = allItems.reduce((sum, it) => sum + (Number(it.size) || 0), 0);

    ui.subview.innerHTML = `
      ${settingsPageHead(L('CF R2 图床管理', 'CF R2 Image Host'))}
      <div class="subview-body">
        <div class="r2-toolbar">
          <div class="r2-toolbar-row more-action-wrap">
            <input class="r2-search-input blocklist-input" type="search" style="flex:1;min-width:120px;height:31px" placeholder="${L('搜索图片名称…', 'Search image name…')}" value="${escapeAttr(state.cfRuntime.r2Search || '')}" />
            <input type="file" class="r2-gallery-file-input" accept="image/*" multiple hidden />
            <button type="button" class="tool-btn primary" style="height:31px;flex:none" data-action="r2-pick-upload">${icon('upload', 13.5)} ${L('上传图片', 'Upload')}</button>
            <button type="button" class="tool-btn icon-only more-trigger" style="width:31px;height:31px;margin-left:0" data-action="toggle-more-menu" data-tip="${L('更多设置与操作', 'More settings & actions')}" aria-label="${L('更多设置与操作', 'More settings & actions')}" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
            <div class="more-menu-source" hidden>
              <button type="button" class="more-menu-item" role="menuitem" data-action="r2-toggle-webp">
                <span class="more-menu-icon">${icon('bolt', 13.5)}</span>
                <span class="more-menu-label">WebP 智能压缩</span>
                <span class="more-menu-badge${cf.r2CompressWebp !== false ? ' on' : ''}">${cf.r2CompressWebp !== false ? L('开', 'ON') : L('关', 'OFF')}</span>
              </button>
              <button type="button" class="more-menu-item" role="menuitem" data-action="r2-refresh-list" ${state.cfRuntime.r2Busy ? 'disabled' : ''}>
                <span class="more-menu-icon">${icon('refresh', 13.5)}</span>
                <span class="more-menu-label">${L('刷新图床列表', 'Refresh')}</span>
              </button>
            </div>
          </div>
          <div class="r2-toolbar-row" style="justify-content:space-between">
            <div class="segmented" role="group" aria-label="${L('排列布局', 'Layout')}">
              <button type="button" data-action="r2-set-layout" data-layout="grid-2" class="${layout === 'grid-2' ? 'active' : ''}">${L('大图', 'Cards')}</button>
              <button type="button" data-action="r2-set-layout" data-layout="grid-3" class="${layout === 'grid-3' ? 'active' : ''}">${L('宫格', 'Grid')}</button>
              <button type="button" data-action="r2-set-layout" data-layout="list" class="${layout === 'list' ? 'active' : ''}">${L('列表', 'List')}</button>
            </div>
            <select class="r2-sort-select" aria-label="${L('排序方式', 'Sort by')}">
              <option value="time-desc" ${sortBy === 'time-desc' ? 'selected' : ''}>${L('按时间：最新上传', 'Newest first')}</option>
              <option value="time-asc" ${sortBy === 'time-asc' ? 'selected' : ''}>${L('按时间：最早上传', 'Oldest first')}</option>
              <option value="name-asc" ${sortBy === 'name-asc' ? 'selected' : ''}>${L('按名称：A → Z', 'Name A → Z')}</option>
              <option value="name-desc" ${sortBy === 'name-desc' ? 'selected' : ''}>${L('按名称：Z → A', 'Name Z → A')}</option>
              <option value="size-desc" ${sortBy === 'size-desc' ? 'selected' : ''}>${L('按大小：从大到小', 'Largest first')}</option>
              <option value="size-asc" ${sortBy === 'size-asc' ? 'selected' : ''}>${L('按大小：从小到大', 'Smallest first')}</option>
            </select>
          </div>
          <div style="font-size:10.5px;color:var(--ink-3);display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 2px;flex-wrap:wrap">
            <span>${L(`共 ${allItems.length} 张图片${state.cfRuntime.r2Search ? `（筛选出 ${items.length} 张）` : ''} · 总计 ${formatFileSize(totalBytes)}`, `${allItems.length} images · ${formatFileSize(totalBytes)}`)}</span>
            <span>WebP 压缩：${cf.r2CompressWebp !== false ? L('已开启', 'ON') : L('已关闭', 'OFF')}</span>
          </div>
        </div>

        ${state.cfRuntime.r2Busy && !items.length ? `
          <div class="settings-card"><div class="settings-row"><div class="row-sub"><span class="spinner"></span> ${L('正在加载 R2 图床图片列表…', 'Loading R2 images…')}</div></div></div>
        ` : items.length ? `
          <div class="r2-gallery layout-${layout}">
            ${items.map((it) => {
              const dateLabel = it.uploadedAt ? new Date(it.uploadedAt).toLocaleDateString('zh-CN') : '';
              const sizeLabel = it.size ? formatFileSize(it.size) : '';
              if (layout === 'grid-3') {
                return `
                  <div class="r2-item-card">
                    <button type="button" class="r2-thumb-btn" data-action="r2-preview-img" data-key="${escapeAttr(it.key)}" title="${escapeAttr(it.name)}">
                      <img class="r2-thumb-img" src="${escapeAttr(it.url)}" alt="${escapeAttr(it.name)}" loading="lazy" />
                    </button>
                    <div class="r2-item-body" style="padding:6px 6px 7px">
                      <div class="r2-item-name" style="font-size:10.5px" data-i18n-skip title="${escapeAttr(it.name)}">${escapeHTML(it.name)}</div>
                      <div class="r2-item-actions" style="justify-content:space-between">
                        <button type="button" class="r2-mini-btn primary" data-action="r2-copy-md" data-key="${escapeAttr(it.key)}" title="复制 Markdown">MD</button>
                        <button type="button" class="r2-mini-btn" data-action="r2-copy-url" data-key="${escapeAttr(it.key)}" title="复制直链">链</button>
                        <button type="button" class="r2-mini-btn" data-action="r2-edit-name" data-key="${escapeAttr(it.key)}" title="编辑名称">${icon('edit', 10)}</button>
                        <button type="button" class="r2-mini-btn danger" data-action="r2-delete-item" data-key="${escapeAttr(it.key)}" title="删除">${icon('trash', 10)}</button>
                      </div>
                    </div>
                  </div>
                `;
              }
              return `
                <div class="r2-item-card">
                  <button type="button" class="r2-thumb-btn" data-action="r2-preview-img" data-key="${escapeAttr(it.key)}" title="${L('点击放大预览', 'Click to zoom')}">
                    <img class="r2-thumb-img" src="${escapeAttr(it.url)}" alt="${escapeAttr(it.name)}" loading="lazy" />
                  </button>
                  <div class="r2-item-body">
                    <div class="r2-item-name" data-i18n-skip title="${escapeAttr(it.name)}">${escapeHTML(it.name)}</div>
                    <div class="r2-item-meta" data-i18n-skip>
                      <span>${escapeHTML(sizeLabel)}</span>
                      <span>${escapeHTML(dateLabel)}</span>
                    </div>
                    <div class="r2-item-actions">
                      <button type="button" class="r2-mini-btn primary" data-action="r2-copy-md" data-key="${escapeAttr(it.key)}">${icon('copy', 10)} MD</button>
                      <button type="button" class="r2-mini-btn" data-action="r2-copy-url" data-key="${escapeAttr(it.key)}">${L('链接', 'URL')}</button>
                      <button type="button" class="r2-mini-btn" data-action="r2-edit-name" data-key="${escapeAttr(it.key)}" title="${L('编辑名称', 'Rename')}">${icon('edit', 10)}${layout === 'list' ? ` ${L('改名', 'Rename')}` : ''}</button>
                      <button type="button" class="r2-mini-btn danger" data-action="r2-delete-item" data-key="${escapeAttr(it.key)}" title="${L('删除图片', 'Delete')}">${icon('trash', 10)}</button>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="settings-card">
            <div class="settings-row">
              <div class="row-sub">${state.cfRuntime.r2Search ? L('没有匹配搜索词的图片。', 'No images match your search.') : L('图床里还没有图片。点击右上角「上传图片」，或在网页大图悬停点击「存入图床」即可保存。', 'No images in R2 yet. Click Upload above or hover any webpage image and click Save to R2.')}</div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  function renderToolsPane() {
    if (!ui.toolsPane) return;
    const prevToolsTop = ui.toolsPane.scrollTop || 0;
    const cf = state.config.cf || CF_DEFAULTS;
    const ready = cfWorkerReady();
    const addr = cf.mailActiveAddress || '';
    const latestMail = (state.cfRuntime.mailMessages || [])[0] || null;
    const r2Count = (state.cfRuntime.r2Items || []).length;
    const dropCount = (state.cfRuntime.dropItems || []).length;
    const immActive = Boolean(state.immersiveTranslate?.active);
    const pageEntry = typeof currentPageStoreEntry === 'function' ? currentPageStoreEntry() : null;
    const pageHighlights = Array.isArray(pageEntry?.highlights) ? pageEntry.highlights : [];
    const bm = pageEntry?.bookmark || null;
    const selText = String(state.selection?.text || '').trim();

    ui.toolsPane.innerHTML = `
      ${selText ? `
        <div class="settings-card" style="margin-bottom:12px">
          <div class="tool-card-body">
            <div style="font-size:11px;font-weight:650;color:var(--accent-strong)">当前选中片段快捷操作</div>
            <div style="font-size:11.5px;color:var(--ink-2)" data-i18n-skip>“${escapeHTML(truncate(selText, 68))}”</div>
            <div class="tool-action-bar">
              <button type="button" class="tool-btn primary" data-action="schedule-selection-push">${icon('bell', 12)} 定时推送</button>
              <button type="button" class="tool-btn" data-action="tools-forward-selection">${icon('bolt', 12)} 立即转发</button>
              <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多功能" aria-label="更多功能" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
              <div class="more-menu-source" hidden>
                <button type="button" class="more-menu-item" role="menuitem" data-action="quick-highlight-selection">
                  <span class="more-menu-icon">${icon('highlight', 13)}</span>
                  <span class="more-menu-label">原位高亮</span>
                </button>
                ${state.config.forwarders?.ankiEnabled ? `
                  <button type="button" class="more-menu-item" role="menuitem" data-action="tools-anki-selection">
                    <span class="more-menu-icon">${icon('bolt', 13)}</span>
                    <span class="more-menu-label">制卡进 Anki</span>
                  </button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      ` : ''}

      <div class="settings-subhead" style="margin-top:2px">Cloudflare 云端状态</div>
      <div class="settings-card" style="margin-bottom:12px">
        ${ready ? `
          <div class="settings-row">
            <span class="row-icon">${icon('cloud', 14)}</span>
            <div class="row-main">
              <div class="row-title" data-i18n-skip>${escapeHTML(hostnameOf(cf.workerUrl) || cf.workerUrl)}</div>
              <div class="row-sub">云端已连接 · 免费 AI 已自动启用 · 全部设置自动云端保存</div>
            </div>
            <button class="row-action" data-action="open-cf-page" data-page="cf-core">管理 ${icon('chevronRight', 11)}</button>
          </div>
        ` : `
          <div class="tool-card-body">
            <div style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:620;color:var(--ink)">
              ${icon('cloud', 14)}
              <span>快速连接你的 Cloudflare Worker</span>
            </div>
            <div class="cf-preset-grid" style="margin-bottom:0">
              <input class="tools-cf-url blocklist-input" type="text" spellcheck="false" placeholder="Worker 地址 或粘贴 ncf:// 口令" value="${escapeAttr(cf.workerUrl || '')}" />
              <input class="tools-cf-token blocklist-input" type="password" spellcheck="false" placeholder="AUTH_TOKEN 密钥" value="${escapeAttr(cf.workerToken || '')}" />
            </div>
            <button class="btn-primary accent" style="width:100%;height:35px" data-action="tools-save-cf-quick">${icon('check', 13)} 保存并启用云端工具</button>
            ${renderBeginnerActionsGuideHTML()}
          </div>
        `}
      </div>

      <div class="settings-subhead">临时邮箱接码</div>
      <div class="settings-card" style="margin-bottom:12px">
        <div class="tool-card-body">
          <div class="tool-action-bar">
            ${addr ? `
              <span class="temp-mail-addr" data-i18n-skip title="${escapeAttr(addr)}">${escapeHTML(addr)}</span>
              <button type="button" class="tool-btn" style="height:29px;padding:0 10px;flex:none" data-action="cf-mail-copy-addr">${icon('copy', 12)} 复制</button>
            ` : `
              <span style="flex:1;min-width:0;font-size:11.5px;color:var(--ink-2)">暂未生成临时邮箱</span>
              <button type="button" class="tool-btn primary" style="height:29px;padding:0 11px;flex:none" data-action="open-cf-page" data-page="cf-mail">${icon('mail', 13)} 去生成</button>
            `}
            <button type="button" class="tool-btn icon-only more-trigger" style="flex:0 0 29px;width:29px;height:29px;margin-left:0" data-action="toggle-more-menu" data-tip="更多功能" aria-label="更多功能" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
            <div class="more-menu-source" hidden>
              ${addr ? `
                <button type="button" class="more-menu-item" role="menuitem" data-action="cf-mail-open-inbox" data-address="${escapeAttr(addr)}">
                  <span class="more-menu-icon">${icon('mail', 13.5)}</span>
                  <span class="more-menu-label">查看当前收件箱</span>
                </button>
              ` : ''}
              <button type="button" class="more-menu-item" role="menuitem" data-action="open-cf-page" data-page="cf-mail">
                <span class="more-menu-icon">${icon('inbox', 13.5)}</span>
                <span class="more-menu-label">管理全部邮箱</span>
                <span class="more-menu-badge">${getSavedMailAddresses().length}</span>
              </button>
              <div class="more-menu-sep"></div>
              <button type="button" class="more-menu-item" role="menuitem" data-action="open-cf-page" data-page="cf-mail-docs" data-from="tools">
                <span class="more-menu-icon">${icon('fileText', 13.5)}</span>
                <span class="more-menu-label">API 接口文档</span>
              </button>
            </div>
          </div>
          ${latestMail?.code ? `
            <div class="mail-otp-banner" style="margin-bottom:0">
              <span>最新验证码：</span>
              <span class="mail-otp-code" data-i18n-skip>${escapeHTML(latestMail.code)}</span>
              <div class="flex-spacer"></div>
              <button type="button" class="tool-btn primary" style="height:25px;padding:0 9px" data-action="cf-mail-copy-code" data-code="${escapeAttr(latestMail.code)}">复制</button>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="settings-subhead">R2 永久图床管理</div>
      <div class="settings-card" style="margin-bottom:12px">
        <div class="tool-card-body">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div style="font-size:11.5px;color:var(--ink-2)">独立存储在你的 Cloudflare R2 图床（支持本页粘贴上传）</div>
          </div>
          <div class="tool-action-bar">
            <button type="button" class="tool-btn primary" data-action="open-cf-page" data-page="cf-r2-gallery">${icon('image', 13.5)} 图床管理${state.cfRuntime.r2Loaded ? ` (${r2Count})` : ''}</button>
            <input type="file" class="tools-r2-file-input" accept="image/*" multiple hidden />
            <button type="button" class="tool-btn" data-action="tools-pick-r2-file">${icon('upload', 13.5)} 上传图片并复制 MD</button>
          </div>
          ${state.cfRuntime.lastR2Markdown && (!state.cfRuntime.r2Loaded || r2Count > 0) ? `
            <div class="share-result-box" style="margin-top:2px">
              <span class="share-result-url" data-i18n-skip>${escapeHTML(state.cfRuntime.lastR2Markdown)}</span>
              <button type="button" class="tool-btn" style="height:24px;padding:0 8px;font-size:10.5px;flex:none" data-action="copy-last-r2-md">${icon('copy', 11)} 复制</button>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="settings-subhead">R2 跨端文件空投箱（电脑 ↔ 手机扫码快传）</div>
      <div class="settings-card" style="margin-bottom:12px">
        <div class="tool-card-body">
          <div style="font-size:11.5px;color:var(--ink-2)">传任意文件或文本秒生离线二维码</div>
          <div class="tool-action-bar">
            <input type="file" class="tools-drop-file-input" multiple hidden />
            <button type="button" class="tool-btn primary" data-action="tools-pick-drop-file">${icon('airdrop', 13.5)} 传文件生二维码</button>
            <button type="button" class="tool-btn" data-action="drop-send-text-dialog">${icon('fileText', 13.5)} 投递文本</button>
            <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多功能" aria-label="更多功能" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
            <div class="more-menu-source" hidden>
              <button type="button" class="more-menu-item" role="menuitem" data-action="open-cf-page" data-page="cf-drop">
                <span class="more-menu-icon">${icon('qrcode', 13.5)}</span>
                <span class="more-menu-label">打开空投箱管理</span>
                ${state.cfRuntime.dropLoaded ? `<span class="more-menu-badge">${dropCount}</span>` : ''}
              </button>
              <button type="button" class="more-menu-item" role="menuitem" data-action="drop-refresh-list">
                <span class="more-menu-icon">${icon('refresh', 13.5)}</span>
                <span class="more-menu-label">刷新空投列表</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-subhead">网页任意区域框选多模态 & AI 精读翻译</div>
      <div class="settings-card" style="margin-bottom:12px">
        <div class="tool-card-body">
          <div style="font-size:11.5px;color:var(--ink-2)">框选网页任意图表 / 论文公式 / Canvas 画布</div>
          <div class="tool-action-bar">
            <button type="button" class="tool-btn primary" data-action="start-region-capture" data-mode="table">${icon('table', 13.5)} 框选图表转表格</button>
            <button type="button" class="tool-btn${immActive ? ' primary' : ''}" data-action="toggle-immersive-translate">${icon('globe', 13.5)} ${immActive ? '关闭双语对照' : '整页双语对照翻译'}</button>
            <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="更多识别与精读" aria-label="更多识别与精读" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
            <div class="more-menu-source" hidden>
              <div class="more-menu-group-label">网页框选识别</div>
              <button type="button" class="more-menu-item" role="menuitem" data-action="start-region-capture" data-mode="latex">
                <span class="more-menu-icon">${icon('sigma', 13.5)}</span>
                <span class="more-menu-label">框选公式转 LaTeX</span>
              </button>
              <button type="button" class="more-menu-item" role="menuitem" data-action="start-region-capture" data-mode="ocr">
                <span class="more-menu-icon">${icon('text', 13.5)}</span>
                <span class="more-menu-label">框选提取文字</span>
              </button>
              <button type="button" class="more-menu-item" role="menuitem" data-action="start-region-capture" data-mode="translate">
                <span class="more-menu-icon">${icon('crop', 13.5)}</span>
                <span class="more-menu-label">框选 OCR 翻译</span>
              </button>
              <div class="more-menu-sep"></div>
              <div class="more-menu-group-label">整页 AI 精读</div>
              <button type="button" class="more-menu-item" role="menuitem" data-action="ai-summarize-page">
                <span class="more-menu-icon">${icon('sparkle', 13.5)}</span>
                <span class="more-menu-label">AI 总结当前网页</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-subhead">阅读增强 · 提醒日报 · 多端联动</div>
      <div class="settings-card">
        <div class="settings-row">
          <span class="row-icon">${icon('bookmark', 14)}</span>
          <div class="row-main">
            <div class="row-title">本页阅读进度与高亮</div>
            <div class="row-sub">${bm ? `已存进度 ${Math.round((bm.ratio || 0) * 100)}%` : '尚未记录进度'} · 本页高亮 ${pageHighlights.length} 处</div>
          </div>
          ${pageHighlights.length ? `<button class="row-action" data-action="clear-page-highlights">清高亮</button>` : ''}
          ${bm ? `<button class="row-action" data-action="jump-reading-bookmark">续读</button>` : ''}
          <button class="row-action" data-action="save-reading-bookmark">记进度</button>
        </div>
        <div class="settings-row">
          <span class="row-icon">${icon('bell', 14)}</span>
          <div class="row-main">
            <div class="row-title">定时推送 & 每日知识日报</div>
            <div class="row-sub">飞书 / 邮件 / 企业微信 · 日报当前${cf.digestEnabled ? '已开启' : '关闭'}</div>
          </div>
          <button class="row-action" data-action="schedule-selection-push">新建推送</button>
          <button class="row-action" data-action="open-cf-page" data-page="cf-cron">渠道 ${icon('chevronRight', 11)}</button>
        </div>
        <div class="settings-row">
          <span class="row-icon">${icon('bolt', 14)}</span>
          <div class="row-main">
            <div class="row-title">多端联动转发槽</div>
            <div class="row-sub">Obsidian / Telegram / 飞书 / 企业微信 / Anki</div>
          </div>
          <button class="row-action" data-action="open-cf-page" data-page="forwarders">配置 ${icon('chevronRight', 11)}</button>
        </div>
        <div class="settings-row">
          <span class="row-icon">${icon('lock', 14)}</span>
          <div class="row-main">
            <div class="row-title">CF KV 多设备加密云同步</div>
            <div class="row-sub">AES-GCM 端到端加密备份与恢复配置</div>
          </div>
          <button class="row-action" data-action="open-cf-page" data-page="cf-sync">同步 ${icon('chevronRight', 11)}</button>
        </div>
        <div class="settings-row">
          <span class="row-icon">${icon('sparkle', 14)}</span>
          <div class="row-main">
            <div class="row-title">Cloudflare 免费 AI 模型</div>
            <div class="row-sub">${ready ? `已自动启用 · 当前 ${escapeHTML(shortCFModelLabel(cf.aiModel || '@cf/meta/llama-3.3-70b-instruct-fp8-fast'))}` : '连接 CF 后自动免配置启用免费翻译与问答大模型'}</div>
          </div>
          <button class="row-action" data-action="open-ai-settings" data-from="tools">${ready ? '切换模型' : '去配置'} ${icon('chevronRight', 11)}</button>
        </div>
      </div>
    `;
    if (prevToolsTop > 0) {
      ui.toolsPane.scrollTop = prevToolsTop;
      requestAnimationFrame(() => {
        if (ui.toolsPane?.isConnected && ui.toolsPane.scrollTop === 0) ui.toolsPane.scrollTop = prevToolsTop;
      });
    }
  }
