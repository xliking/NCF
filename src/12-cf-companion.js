  // ---------------------------------------------------------------------------
  // Cloudflare Ecosystem Integration (#1, #3, #4, #5, #6, #8, #9)
  // ---------------------------------------------------------------------------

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
    // route directly through their own Worker `/api/ai/v1` (with full SSE streaming)!
    if ((!accountId || !apiToken) && cfWorkerReady()) {
      const workerBase = normalizeWorkerBase(state.config.cf.workerUrl);
      saveConfig({ cf: Object.assign({}, state.config.cf, { aiModel: model }) });
      state.ai.draft.baseUrl = `${workerBase}/api/ai/v1`;
      state.ai.draft.apiKey = state.config.cf.workerToken;
      state.ai.draft.model = model;
      if (state.ai.configKind === 'translate') state.ai.draft.priority = 'model';
      state.ai.formError = '';
      renderAIModelForm({ preserveScroll: true });
      toast(L('已通过你的 CF Worker 填入免费 AI 配置，点击右下角「保存」生效', 'Applied CF Worker AI proxy preset. Click Save to finish.'), { type: 'success' });
      return;
    }

    if (!accountId || !apiToken) {
      toast(L('请填写 Cloudflare Account ID 和 API Token（或先连接 CF Worker 免填直连）', 'Enter Cloudflare Account ID and API Token'), { type: 'error' });
      return;
    }

    const baseUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`;
    saveConfig({
      cf: Object.assign({}, state.config.cf, { accountId, apiToken, aiModel: model })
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

  // [#3] Upload Image to CF R2 & Copy Markdown
  async function uploadFileToCFR2(file) {
    if (!file) throw new Error(L('没有可上传的图片文件', 'No image file selected'));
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
    const md = `![${safeName.replace(/[\[\]]/g, '')}](${finalUrl})`;
    return { url: finalUrl, key: res.key || '', markdown: md };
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

  // [#4] CF Temp Mail Generator, Auto-Fill & OTP Poller
  let tempMailPollTimer = 0;

  function openTempMailView() {
    if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
    openCFSettingsPage('cf-mail');
    if (cfWorkerReady() && state.config.cf?.mailActiveAddress) {
      refreshTempMailInbox({ silent: true });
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
    const domain = String(domainInput?.value ?? state.config.cf?.mailDomain ?? '').trim().replace(/^@+/, '');
    const prefix = String(prefixInput?.value || '').trim();
    state.cfRuntime.mailBusy = true;
    if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    try {
      const res = await cfWorkerRequest('POST', '/api/mail/address', { domain, prefix });
      const address = res.address;
      saveConfig({
        cf: Object.assign({}, state.config.cf, {
          mailDomain: domain || address.split('@')[1] || '',
          mailActiveAddress: address
        })
      });
      state.cfRuntime.mailMessages = [];
      await copyText(address);
      startTempMailAutoPoll();
      toast(L(`已生成并复制临时邮箱：${address}`, `Generated & copied: ${address}`), { type: 'success' });
    } catch (err) {
      toast(err.message || L('生成临时邮箱失败', 'Failed to generate temp email'), { type: 'error' });
    } finally {
      state.cfRuntime.mailBusy = false;
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    }
  }

  function fillTempMailIntoPage() {
    const address = String(state.config.cf?.mailActiveAddress || '').trim();
    if (!address) {
      toast(L('请先生成一个临时邮箱地址', 'Generate a temp email first'), { type: 'error' });
      return;
    }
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
    const address = String(state.config.cf?.mailActiveAddress || '').trim();
    if (!address || !cfWorkerReady()) return;
    if (!options.silent) {
      state.cfRuntime.mailBusy = true;
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    }
    try {
      const res = await cfWorkerRequest('GET', `/api/mail/messages?address=${encodeURIComponent(address)}`);
      const list = Array.isArray(res.messages) ? res.messages : [];
      state.cfRuntime.mailMessages = list;
      for (const msg of list) {
        if (!msg?.id || state.cfRuntime.mailSeenIds[msg.id]) continue;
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
      }
    } catch (err) {
      if (!options.silent) toast(err.message || L('拉取邮件失败', 'Failed to fetch inbox'), { type: 'error' });
    } finally {
      state.cfRuntime.mailBusy = false;
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
    }
  }

  async function clearTempMailInbox() {
    const address = String(state.config.cf?.mailActiveAddress || '').trim();
    if (!address || !cfWorkerReady()) return;
    try {
      await cfWorkerRequest('DELETE', `/api/mail/messages?address=${encodeURIComponent(address)}`);
      state.cfRuntime.mailMessages = [];
      if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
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
      const md = [
        `### ${msg.subject || '邮件速记'}`,
        `- 发件人：${msg.from || '未知'}`,
        `- 收件箱：\`${msg.to || state.config.cf?.mailActiveAddress || ''}\``,
        msg.code ? `- 验证码：**${msg.code}**` : '',
        msg.verifyUrl ? `- 验证链接：[点击访问](${msg.verifyUrl})` : '',
        '',
        msg.text || ''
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

  function startTempMailAutoPoll() {
    clearInterval(tempMailPollTimer);
    if (!cfWorkerReady() || !state.config.cf?.mailActiveAddress || state.config.cf?.mailAutoPoll === false) return;
    tempMailPollTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (!cfWorkerReady() || !state.config.cf?.mailActiveAddress || state.config.cf?.mailAutoPoll === false) {
        clearInterval(tempMailPollTimer);
        return;
      }
      refreshTempMailInbox({ silent: true });
    }, 15000);
  }

  // [#5] Timed Reminder Capsule (飞书 / 邮件 / 企业微信)
  function computePresetReminder(preset) {
    const now = new Date();
    if (preset === '30m') return { ts: Date.now() + 30 * 60 * 1000, label: '30分钟后' };
    if (preset === '2h') return { ts: Date.now() + 2 * 3600 * 1000, label: '2小时后' };
    if (preset === 'tonight') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0);
      if (d.getTime() <= Date.now() + 5 * 60000) d.setDate(d.getDate() + 1);
      return { ts: d.getTime(), label: '21:00 提醒' };
    }
    if (preset === 'tomorrow') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0);
      return { ts: d.getTime(), label: '明早 09:00' };
    }
    if (preset === '3d') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3, 9, 30, 0);
      return { ts: d.getTime(), label: '3天后' };
    }
    return { ts: 0, label: '' };
  }

  async function scheduleCFReminderForRecord(record, dueAt) {
    if (!dueAt || dueAt <= Date.now()) return;
    if (!cfWorkerReady()) {
      toast(L('尚未配置 CF Worker，无法创建云端定时提醒', 'CF Worker not configured for reminders'), { type: 'error' });
      return;
    }
    const channels = state.config.cf?.notifyChannels || {};
    await cfWorkerRequest('POST', '/api/reminders', {
      title: record?.title || '速记提醒',
      body: record?.content || record?.title || '',
      url: record?.url || record?.sourceUrl || location.href,
      dueAt,
      channels
    });
  }

  function openReminderDialog(context = 'composer') {
    if (!cfWorkerReady()) {
      toast(L('请先配置 Cloudflare Worker 与通知渠道（飞书/邮件/企业微信）', 'Set up CF Worker & notification channels first'), {
        type: 'error',
        actionLabel: L('去配置', 'Configure'),
        onAction: () => openCFSettingsPage('cf-cron')
      });
      return;
    }
    const defaultLocal = new Date(Date.now() + 3600 * 1000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    showDialog({
      type: 'custom-html',
      title: L('⏰ 设置定时提醒胶囊', 'Schedule Timed Reminder'),
      html: `
        <div class="dialog-copy">${L('到点后由 Cloudflare Cron 自动通过你已开启的「飞书 / 邮件 / 企业微信」渠道推送通知。', 'Pushed via your enabled Feishu / Email / WeCom channels by Cloudflare Cron.')}</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin:12px 0">
          <button type="button" class="bar-chip" data-action="pick-reminder-preset" data-context="${escapeAttr(context)}" data-preset="30m">30 分钟后</button>
          <button type="button" class="bar-chip" data-action="pick-reminder-preset" data-context="${escapeAttr(context)}" data-preset="2h">2 小时后</button>
          <button type="button" class="bar-chip" data-action="pick-reminder-preset" data-context="${escapeAttr(context)}" data-preset="tonight">今晚 21:00</button>
          <button type="button" class="bar-chip" data-action="pick-reminder-preset" data-context="${escapeAttr(context)}" data-preset="tomorrow">明早 09:00</button>
          <button type="button" class="bar-chip" data-action="pick-reminder-preset" data-context="${escapeAttr(context)}" data-preset="3d">3 天后</button>
          ${context === 'composer' && state.composer.reminderAt ? `<button type="button" class="bar-chip" data-action="clear-composer-reminder">${L('取消提醒', 'Clear')}</button>` : ''}
        </div>
        <div class="field-label">${L('或自定义提醒时间', 'Custom date & time')}</div>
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
        if (context === 'edit' && state.edit?.record) {
          await scheduleCFReminderForRecord(state.edit.record, ts);
          toast(L(`已为该速记设定提醒：${label}`, `Reminder scheduled: ${label}`), { type: 'success' });
        } else {
          state.composer.reminderAt = ts;
          state.composer.reminderLabel = label;
          renderComposer();
          toast(L(`将在保存速记后于 ${label} 提醒你`, `Will remind at ${label} once saved`), { type: 'success' });
        }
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
    const genAi = aiConfigOf('general');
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

  // [#9] Single-Note Share Shortlink (Burn-After-Reading / Password)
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
        <div class="dialog-copy">${L('通过你的 Cloudflare KV 生成独立阅读页，无需公开整个 Notion 数据库。', 'Creates a standalone share page via your Cloudflare KV without exposing your Notion database.')}</div>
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
  }

  // ---------------------------------------------------------------------------
  // Cloudflare Settings Subviews (`cf-core`, `cf-mail`, `cf-cron`, `cf-sync`)
  // ---------------------------------------------------------------------------

  function openCFSettingsPage(page) {
    state.settingsPage = page;
    renderSettingsCurrent();
    openSubView('settings');
  }

  function renderCFCoreSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    ui.subview.innerHTML = `
      ${settingsPageHead(L('Cloudflare 连接与 R2 图床', 'Cloudflare Worker & R2'))}
      <div class="subview-body">
        <div class="settings-help">
          ${icon('cloud', 14)}
          <div>
            <strong>${L('连接你的免费 Cloudflare Worker', 'Connect your Cloudflare Companion Worker')}</strong>
            <p>${L('部署项目内 cloudflare-worker/worker.js 后，填写 Worker 地址与 AUTH_TOKEN 密钥即可启用 R2 永久图床、临时邮箱、定时提醒与加密云同步。', 'Deploy cloudflare-worker/worker.js and enter your Worker URL & AUTH_TOKEN below.')}</p>
          </div>
        </div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field">
              <label>Worker 地址</label>
              <input class="cf-worker-url blocklist-input" type="url" spellcheck="false" autocomplete="off" placeholder="https://nqc-worker.yourname.workers.dev" value="${escapeAttr(cf.workerUrl || '')}" />
            </div>
            <div class="settings-form-field">
              <label>Worker 访问密钥 (AUTH_TOKEN)</label>
              <input class="cf-worker-token blocklist-input" type="password" spellcheck="false" autocomplete="off" placeholder="你在 Worker 设置的 AUTH_TOKEN" value="${escapeAttr(cf.workerToken || '')}" />
            </div>
            <div class="settings-row" style="padding:8px 0">
              <div class="row-main">
                <div class="row-title">${L('启用 CF R2 永久图床接管图片上传', 'Use CF R2 for image uploads')}</div>
                <div class="row-sub">${L('开启后，粘贴/拖入的图片将上传至 R2 生成永久外链（突破 Notion 免费版 5MB 限制，永不过期）', 'Uploads images to CF R2 with permanent URLs instead of expiring Notion file uploads')}</div>
              </div>
              <button class="switch${cf.r2Enabled ? ' on' : ''}" data-action="toggle-cf-r2" role="switch" aria-checked="${cf.r2Enabled}"></button>
            </div>
            <div class="settings-form-field">
              <label>${L('R2 自定义公开域名（可选，留空自动走 Worker /r2/ 代理）', 'Custom R2 public domain (optional)')}</label>
              <input class="cf-r2-base blocklist-input" type="url" spellcheck="false" autocomplete="off" placeholder="https://img.yourdomain.com（可留空）" value="${escapeAttr(cf.r2PublicBase || '')}" />
            </div>
            <div style="display:flex;gap:8px;margin-top:6px">
              <button class="btn-secondary" data-action="test-cf-worker" ${state.cfRuntime.testingWorker ? 'disabled' : ''}>
                ${state.cfRuntime.testingWorker ? '<span class="spinner"></span> 测试中' : `${icon('refresh', 12)} 测试连接`}
              </button>
              <div class="flex-spacer"></div>
              <button class="btn-primary accent" data-action="save-cf-core">${icon('check', 13)} 保存配置</button>
            </div>
            ${state.cfRuntime.workerStatus ? `<div class="ai-hint" style="margin-top:6px">${escapeHTML(state.cfRuntime.workerStatus)}</div>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderCFMailSettings() {
    const cf = state.config.cf || CF_DEFAULTS;
    const addr = cf.mailActiveAddress || '';
    const msgs = state.cfRuntime.mailMessages || [];
    ui.subview.innerHTML = `
      ${settingsPageHead(L('CF 临时邮箱与验证码', 'CF Temp Mail & OTP'))}
      <div class="subview-body">
        <div class="settings-help">
          ${icon('mail', 14)}
          <div>
            <strong>${L('随手生成临时邮箱 · 自动提取验证码', 'Instant Temp Mail & Auto OTP Popup')}</strong>
            <p>${L('在 Cloudflare 域名开启 Email Routing Catch-All 发送到 Worker 后，可无限生成随机后缀邮箱，收到验证码自动弹窗提示。', 'Enable Email Routing Catch-All -> Worker on your CF domain to receive emails and auto-extract OTP codes.')}</p>
          </div>
        </div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="cf-preset-grid">
              <input class="cf-mail-domain-input blocklist-input" type="text" spellcheck="false" placeholder="邮箱域名，如 example.com" value="${escapeAttr(cf.mailDomain || '')}" />
              <input class="cf-mail-prefix-input blocklist-input" type="text" spellcheck="false" placeholder="自定义前缀（留空随机）" value="" />
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="btn-primary accent" data-action="cf-mail-generate" ${state.cfRuntime.mailBusy ? 'disabled' : ''}>${icon('plus', 12)} 生成随机邮箱</button>
              ${addr ? `<button class="btn-secondary" data-action="cf-mail-fill">${icon('bolt', 12)} 填入当前网页</button>` : ''}
              ${addr ? `<button class="btn-secondary" data-action="cf-mail-refresh" ${state.cfRuntime.mailBusy ? 'disabled' : ''}>${icon('refresh', 12)} 刷新收件箱</button>` : ''}
            </div>
            <div class="settings-row" style="padding:8px 0 0">
              <div class="row-main">
                <div class="row-title">${L('后台自动轮询并弹窗提示验证码', 'Auto-poll & popup OTP codes')}</div>
                <div class="row-sub">${L('有活跃临时邮箱时每 15 秒静默检查新验证码', 'Polls every 15s while tab is active')}</div>
              </div>
              <button class="switch${cf.mailAutoPoll !== false ? ' on' : ''}" data-action="toggle-cf-mail-poll" role="switch" aria-checked="${cf.mailAutoPoll !== false}"></button>
            </div>
          </div>
        </div>

        ${addr ? `
          <div class="settings-subhead">${L('当前活跃邮箱', 'Active address')}</div>
          <div class="temp-mail-addr-box">
            <span class="temp-mail-addr" data-i18n-skip>${escapeHTML(addr)}</span>
            <button class="bar-chip" data-action="cf-mail-copy-addr">${icon('copy', 11)} 复制</button>
            ${msgs.length ? `<button class="bar-chip" data-action="cf-mail-clear">${icon('trash', 11)} 清空</button>` : ''}
          </div>
        ` : ''}

        <div class="settings-subhead">${L(`收件箱 · ${msgs.length}`, `Inbox · ${msgs.length}`)}</div>
        ${msgs.length ? msgs.map((m) => `
          <div class="mail-card">
            <div class="mail-card-head">
              <div class="mail-subject" data-i18n-skip>${escapeHTML(m.subject || '(无主题)')}</div>
              <span style="font-size:10px;color:var(--ink-3)">${escapeHTML(formatRelative(new Date(m.receivedAt || Date.now()).toISOString()))}</span>
            </div>
            <div class="mail-from" data-i18n-skip>${escapeHTML(m.from || '')}</div>
            ${m.code ? `
              <div class="mail-otp-banner">
                <span>验证码：</span>
                <span class="mail-otp-code" data-i18n-skip>${escapeHTML(m.code)}</span>
                <div class="flex-spacer"></div>
                <button class="bar-chip primary" data-action="cf-mail-copy-code" data-code="${escapeAttr(m.code)}">${icon('copy', 11)} 复制验证码</button>
              </div>
            ` : ''}
            ${m.verifyUrl ? `
              <div style="margin-bottom:6px">
                <button class="bar-chip" data-action="open-record-url" data-url="${escapeAttr(m.verifyUrl)}">${icon('external', 11)} 打开激活/验证链接</button>
              </div>
            ` : ''}
            <div class="mail-body-preview" data-i18n-skip>${escapeHTML(truncate(m.text || '', 420))}</div>
            <div style="margin-top:7px;display:flex;justify-content:flex-end">
              <button class="bar-chip" data-action="cf-mail-save-notion" data-id="${escapeAttr(m.id)}">${icon('database', 11)} 转存到 Notion</button>
            </div>
          </div>
        `).join('') : `<div class="settings-card"><div class="settings-row"><div class="row-sub">${addr ? L('暂未收到邮件，发送验证邮件后将自动显示在这里。', 'No emails yet. Send a verification email to see it here.') : L('点击上方「生成随机邮箱」开始接码。', 'Click Generate above to create a temp address.')}</div></div></div>`}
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
