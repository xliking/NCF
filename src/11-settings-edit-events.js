  // ---------------------------------------------------------------------------
  // Internal subviews (Settings & Edit), Composer actions, Events & Boot
  // ---------------------------------------------------------------------------

  function openSubView(mode) {
    if (!ui.subview) return;
    if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
    if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    state.view = mode;
    setInert(ui.subview, false);
    ui.subview.dataset.mode = mode === 'edit' ? 'up' : 'right';
    ui.subview.classList.add('open');
    ui.subview.setAttribute('aria-hidden', 'false');
  }

  let lastSettingsRenderKey = '';

  function restoreSubviewScrollTop(savedTop) {
    if (!(savedTop > 0) || !ui.subview) return;
    const nextBody = ui.subview.querySelector('.subview-body');
    if (!nextBody) return;
    nextBody.scrollTop = savedTop;
    requestAnimationFrame(() => {
      if (nextBody.isConnected && Math.abs(nextBody.scrollTop - savedTop) > 2) {
        nextBody.scrollTop = savedTop;
      }
    });
  }

  function updateSwitchInPlace(btn, isOn) {
    if (!btn || !btn.classList?.contains('switch')) return false;
    const active = Boolean(isOn);
    btn.classList.toggle('on', active);
    btn.setAttribute('aria-checked', String(active));
    return true;
  }

  function closeSubView() {
    if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
    if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    state.shortcutCapture = '';
    state.settingsPage = '';
    state.settingsNavStack = [];
    lastSettingsRenderKey = '';
    if (!ui.subview || !ui.subview.classList.contains('open')) return;
    ui.subview.classList.remove('open');
    ui.subview.setAttribute('aria-hidden', 'true');
    setInert(ui.subview, true);
    state.view = 'main';
    if (state.tab === 'tools' && typeof renderToolsPane === 'function') {
      renderToolsPane();
    }
    setTimeout(() => {
      if (!ui.subview.classList.contains('open')) ui.subview.innerHTML = '';
    }, 380);
    closeTypeSheet();
  }

  function pushSettingsPageNav(nextPage) {
    if (!Array.isArray(state.settingsNavStack)) state.settingsNavStack = [];
    if (state.view !== 'settings') {
      state.settingsNavStack = ['__MAIN__'];
    } else if (!state.settingsPage) {
      state.settingsNavStack = ['__SETTINGS_ROOT__'];
    } else if (state.settingsPage !== nextPage && state.settingsNavStack[state.settingsNavStack.length - 1] !== state.settingsPage) {
      state.settingsNavStack.push(state.settingsPage);
    }
    if (state.settingsPage !== nextPage) {
      lastSettingsRenderKey = '';
    }
    state.settingsPage = nextPage;
  }

  function popSettingsPageNav() {
    state.cfRuntime.docsFromPage = '';
    lastSettingsRenderKey = '';
    const stack = Array.isArray(state.settingsNavStack) ? state.settingsNavStack : [];
    const prev = stack.length ? stack.pop() : '__SETTINGS_ROOT__';
    if (prev === '__MAIN__') {
      closeSubView();
    } else if (!prev || prev === '__SETTINGS_ROOT__') {
      state.settingsPage = '';
      renderSettings({ resetScroll: true });
    } else {
      state.settingsPage = prev;
      renderSettingsCurrent({ resetScroll: true });
    }
  }

  function openSettings() {
    if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
    state.settingsPage = '';
    state.settingsNavStack = [];
    lastSettingsRenderKey = '';
    renderSettings({ resetScroll: true });
    openSubView('settings');
    closeMini();
  }

  function exportConfigFile() {
    const payload = Object.assign({}, state.config, {
      exportedAt: new Date().toISOString(),
      appVersion: APP.version
    });
    delete payload.welcomeDismissed;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `notion-quick-capture-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast(L('配置已导出，文件包含 Token 和 AI 密钥，请妥善保管。', 'Config exported. It contains tokens and AI keys; keep it safe.'), { type: 'success' });
  }

  async function importConfigFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(L('配置文件格式不正确。', 'Invalid config file.'));
      if (!('token' in parsed) && !('ai' in parsed) && !('cf' in parsed) && !('forwarders' in parsed) && !('blockedDomains' in parsed) && !('shortcuts' in parsed) && !('templates' in parsed) && !('saveTargets' in parsed) && !('orbQuickActions' in parsed)) {
        throw new Error(L('这不是 NCF 的配置文件。', 'This is not an NCF config file.'));
      }
      const normalized = normalizeConfigObject(Object.assign({}, parsed, { configUpdatedAt: Date.now() }));
      state.config = normalized;
      storage.set(APP.storageKey, normalized);
      persistCredentialVault(normalized, { allowClearVault: true });
      toast(L('配置已导入，正在刷新…', 'Config imported. Reloading…'), { type: 'success' });
      setTimeout(() => location.reload(), 500);
    } catch (error) {
      toast(error.message || L('导入失败，请检查文件。', 'Import failed. Check the file.'), { type: 'error' });
    }
  }

  function renderSettingsKeepScroll() {
    refreshSettingsView();
  }

  function applyTemplate(templateId) {
    const template = (state.config.templates || []).find((item) => item.id === templateId);
    if (!template) return;
    const now = new Date();
    const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const source = state.selection?.text || window.getSelection()?.toString().trim() || '';
    const text = template.text
      .replace(/\{date\}/g, date)
      .replace(/\{time\}/g, time)
      .replace(/\{title\}/g, document.title || '')
      .replace(/\{url\}/g, location.href)
      .replace(/\{selection\}/g, source);
    state.composer.text = state.composer.text.trim() ? `${state.composer.text.replace(/\s+$/, '')}\n${text}` : text;
    renderComposer(true);
    scheduleDraftSave('composer');
  }

  function addTemplate(name, text) {
    const cleanName = String(name || '').trim();
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      toast(L('请填写模板内容', 'Enter template content'), { type: 'error' });
      return;
    }
    const templates = (state.config.templates || []).slice();
    templates.push({ id: `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: cleanName || L('模板', 'Template'), text: cleanText });
    saveConfig({ templates: templates.slice(0, 30) });
    renderComposer();
    renderSettingsKeepScroll();
    toast(L('模板已添加', 'Template added'), { type: 'success' });
  }

  function removeTemplate(id) {
    const templates = (state.config.templates || []).filter((item) => item.id !== id);
    saveConfig({ templates });
    renderComposer();
    renderSettingsKeepScroll();
  }

  async function switchSaveTarget(databaseId) {
    const target = activeSaveTargets().find((item) => item.databaseId === databaseId);
    if (!target || !state.config.token) return;
    if (target.databaseId === state.config.databaseId) return;
    if (!state.api) state.api = new NotionAPI(state.config.token);
    try {
      const database = await state.api.retrieveDatabase(target.databaseId);
      const schema = resolveSchema(database);
      if (!schema.complete) throw new Error(L('这个数据库缺少必要属性', 'This database is missing required properties'));
      state.schema = schema;
      state.database = database;
      state.ready = true;
      state.records = [];
      state.recordsLoaded = false;
      state.serverResults = null;
      state.nextCursor = null;
      state.hasMore = false;
      saveConfig({
        databaseId: target.databaseId,
        databaseTitle: target.name || richTextToPlain(database.title) || '速记收件箱',
        databaseUrl: database.url || ''
      });
      saveCache({ records: [], fetchedAt: 0, databaseId: target.databaseId });
      if (state.view === 'settings') renderSettingsKeepScroll();
      if (state.mini.open) updateMiniUi();
      renderComposer();
      refreshRecords({ silent: true }).then(() => {
        if (state.mini.open) updateMiniUi();
        renderComposer();
      }).catch(() => {});
      toast(L(`已切换到「${target.name}」`, `Switched to “${target.name}”`), { type: 'success' });
    } catch (error) {
      renderTargetSelects();
      toast(error.message || L('切换保存目标失败', 'Failed to switch save target'), { type: 'error' });
    }
  }

  async function addSaveTarget(value) {
    const id = normalizeNotionId(value);
    if (!id) {
      toast(L('请粘贴数据库链接或 ID', 'Paste a database URL or ID'), { type: 'error' });
      return;
    }
    if (!state.api && state.config.token) state.api = new NotionAPI(state.config.token);
    if (!state.api) return;
    try {
      const database = await state.api.retrieveDatabase(id);
      const schema = resolveSchema(database);
      if (!schema.complete) throw new Error(L('这个数据库缺少必要属性', 'This database is missing required properties'));
      const name = richTextToPlain(database.title) || titleOfPage(database) || L('Notion 数据库', 'Notion database');
      const targets = (state.config.saveTargets || []).filter((item) => item.databaseId !== id);
      targets.push({ databaseId: id, name, databaseTitle: name });
      saveConfig({ saveTargets: targets.slice(0, 20) });
      renderSettingsKeepScroll();
      toast(L(`已添加保存目标「${name}」`, `Added save target “${name}”`), { type: 'success' });
    } catch (error) {
      toast(error.message || L('读取数据库失败', 'Failed to read database'), { type: 'error' });
    }
  }

  function removeSaveTarget(databaseId) {
    if (!databaseId || databaseId === state.config.databaseId) return;
    const targets = (state.config.saveTargets || []).filter((item) => item.databaseId !== databaseId);
    saveConfig({ saveTargets: targets });
    renderSettingsKeepScroll();
  }

  function addBlockedDomain(value) {
    const domain = normalizeDomain(value);
    if (!domain) {
      toast(L('域名格式不正确，请填写如 example.com 的域名。', 'Enter a valid domain, such as example.com.'), { type: 'error' });
      return;
    }
    const domains = Array.isArray(state.config.blockedDomains) ? state.config.blockedDomains.slice() : [];
    if (domains.includes(domain)) {
      toast(L('这个域名已经在黑名单中。', 'This domain is already blocked.'), { type: 'error' });
      return;
    }
    if (domains.length >= 200) {
      toast(L('黑名单最多 200 个域名。', 'The blocklist supports up to 200 domains.'), { type: 'error' });
      return;
    }
    domains.push(domain);
    saveConfig({ blockedDomains: domains });
    if (isHostBlocked(location.hostname)) hideSelectionPill();
    if (state.view === 'settings') renderSettingsKeepScroll();
    toast(L(`已屏蔽 ${domain}`, `Blocked ${domain}`), { type: 'success' });
  }

  function exportBlocklist() {
    const domains = Array.isArray(state.config.blockedDomains) ? state.config.blockedDomains : [];
    if (!domains.length) {
      toast(L('黑名单为空', 'Blocklist is empty'), { type: 'error' });
      return;
    }
    const blob = new Blob([domains.join('\n') + '\n'], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'notion-quick-capture-blocklist.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast(L('黑名单已导出', 'Blocklist exported'), { type: 'success' });
  }

  async function importBlocklistFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      let values = [];
      try {
        const parsed = JSON.parse(text);
        values = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.blockedDomains) ? parsed.blockedDomains : [];
      } catch (_) {
        values = text.split(/\r?\n/);
      }
      const incoming = values.map(normalizeDomain).filter(Boolean);
      const domains = [...new Set([...(state.config.blockedDomains || []), ...incoming])].slice(0, 200);
      saveConfig({ blockedDomains: domains });
      if (isHostBlocked(location.hostname)) hideSelectionPill();
      renderSettingsKeepScroll();
      toast(L(`已导入 ${incoming.length} 个域名`, `Imported ${incoming.length} domain${incoming.length === 1 ? '' : 's'}`), { type: 'success' });
    } catch (error) {
      toast(error.message || L('导入黑名单失败', 'Failed to import blocklist'), { type: 'error' });
    }
  }

  function removeBlockedDomain(domain) {
    const normalized = normalizeDomain(domain);
    if (!normalized) return;
    const domains = (Array.isArray(state.config.blockedDomains) ? state.config.blockedDomains : []).filter((item) => item !== normalized);
    saveConfig({ blockedDomains: domains });
    renderSettingsKeepScroll();
    toast(L(`已移除 ${normalized}`, `Unblocked ${normalized}`), { type: 'success' });
  }

  function setBlockMode(mode) {
    const next = mode === 'loose' ? 'loose' : 'strict';
    if (state.config.blockMode === next) return;
    saveConfig({ blockMode: next });
    if (isHostBlocked(location.hostname)) hideSelectionPill();
    renderSettingsKeepScroll();
    toast(next === 'strict' ? L('已切换为严格模式', 'Strict mode enabled') : L('已切换为宽松模式', 'Loose mode enabled'), { type: 'success' });
  }

  function settingsPageHead(title) {
    return `
      <div class="subview-head">
        <button class="back-btn" data-action="settings-page-back" data-tip="${L('返回', 'Back')}" aria-label="${L('返回', 'Back')}">${icon('chevronLeft', 17)}</button>
        <div class="subview-title">${title}</div>
        ${renderPinBtnHtml()}
        <button class="icon-btn quiet" data-action="close-panel" data-tip="${L('关闭面板', 'Close panel')}" aria-label="${L('关闭面板', 'Close panel')}">${icon('close', 15)}</button>
      </div>
    `;
  }

  function renderBlocklistSettings() {
    const config = state.config;
    const blockedDomains = Array.isArray(config.blockedDomains) ? config.blockedDomains : [];
    const blockedCurrent = isHostBlocked(location.hostname);
    const blockMode = config.blockMode === 'loose' ? 'loose' : 'strict';
    ui.subview.innerHTML = `
      ${settingsPageHead(L('划词黑名单', 'Selection blocklist'))}
      <div class="subview-body">
        <div class="settings-help">${icon('eyeOff', 14)}<div><strong>${L('控制哪些网站不弹出划词浮窗', 'Choose where the selection popup is hidden')}</strong><p>${L('被屏蔽的页面选中文字后不会出现「存入 Notion / 翻译 / 问 AI」；悬浮速记球和完整面板不受影响。', 'On blocked pages, selecting text will not show Save / Translate / Ask AI. The floating button and full panel still work.')}</p></div></div>
        <div class="settings-subhead">${L('屏蔽模式', 'Mode')}</div>
        <div class="settings-card">
          <div class="settings-row">
            <span class="row-icon">${icon('eyeOff', 14)}</span>
            <div class="row-main">
              <div class="row-title">${L('匹配方式', 'Matching')}</div>
              <div class="row-sub">${L('严格包含子域名；宽松只匹配完整域名', 'Strict includes subdomains; Loose matches exact host')}</div>
            </div>
            <div class="segmented" role="group" aria-label="${L('屏蔽模式', 'Blocking mode')}">
              <button data-block-mode="strict" class="${blockMode === 'strict' ? 'active' : ''}">${L('严格', 'Strict')}</button>
              <button data-block-mode="loose" class="${blockMode === 'loose' ? 'active' : ''}">${L('宽松', 'Loose')}</button>
            </div>
          </div>
        </div>
        <div class="settings-subhead">${L('域名列表', 'Domains')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field">
              <label>${L('域名或链接', 'Domain or URL')}</label>
              <div class="blocklist-add">
                <input class="blocklist-input blocklist-domain-input" type="text" spellcheck="false" autocomplete="off" aria-label="${L('输入要屏蔽的域名', 'Enter a domain to block')}" placeholder="${L('输入域名，如 example.com', 'Domain or URL')}" />
                <button class="blocklist-add-btn" data-action="add-blocked-domain">${L('添加', 'Add')}</button>
              </div>
            </div>
            ${blockedCurrent ? '' : `<button class="blocklist-site-btn" data-action="add-current-domain">${icon('eyeOff', 11)}${L('屏蔽当前网站', 'Block this site')}</button>`}
            ${blockedDomains.length ? `<div class="blocklist-chips">${blockedDomains.map((domain) => `<span class="blocklist-chip"><span>${escapeHTML(domain)}</span><button data-action="remove-blocked-domain" data-domain="${escapeAttr(domain)}" title="${L('移除', 'Remove')}" aria-label="${L('移除', 'Remove')}">${icon('close', 9)}</button></span>`).join('')}</div>` : `<div class="blocklist-empty">${icon('globe', 12)}<span>${L('还没有屏蔽的域名', 'No blocked domains yet')}</span></div>`}
            ${blockedCurrent ? `<div class="blocklist-status">${icon('eyeOff', 11)}<span>${L('当前页面已被屏蔽：', 'Current page is blocked: ')}${escapeHTML(location.hostname)}</span></div>` : ''}
            <div class="blocklist-hint">${blockMode === 'strict' ? L('严格模式：屏蔽 a.com 后，sub.a.com 等所有子域名也不会弹出划词浮窗。', 'Strict: blocking a.com also hides the selection popup on sub.a.com and deeper.') : L('宽松模式：只屏蔽填写的完整域名，子域名不受影响。', 'Loose: only the exact domain is blocked; subdomains are not affected.')}</div>
            <div class="blocklist-io"><button data-action="export-blocklist">${L('导出黑名单', 'Export blocklist')}</button><button data-action="import-blocklist">${L('导入黑名单', 'Import blocklist')}</button><input class="blocklist-import-file" type="file" accept=".txt,.json,text/plain,application/json" hidden /></div>
          </div>
        </div>
      </div>
    `;
  }

  function renderTemplateSettings() {
    const templates = Array.isArray(state.config.templates) ? state.config.templates : [];
    ui.subview.innerHTML = `
      ${settingsPageHead(L('模板', 'Templates'))}
      <div class="subview-body">
        <div class="settings-help">${icon('page', 14)}<div><strong>${L('把常用格式保存成模板', 'Save reusable formats')}</strong><p>${L('在输入区底部选择模板即可插入。支持变量：{date} 日期、{time} 时间、{title} 网页标题、{url} 网页链接、{selection} 选中文字。', 'Pick a template at the bottom of the composer. Variables: {date}, {time}, {title}, {url}, {selection}.')}</p></div></div>
        ${templates.length ? `<div class="settings-subhead">${L(`已保存模板 · ${templates.length}`, `Saved templates · ${templates.length}`)}</div>` : ''}
        ${templates.length ? `<div class="settings-card">${templates.map((tpl) => `<div class="settings-row"><span class="row-icon">${icon('page', 14)}</span><div class="row-main"><div class="row-title">${escapeHTML(tpl.name)}</div><div class="row-sub template-preview">${escapeHTML(truncate(tpl.text.replace(/\s+/g, ' '), 120))}</div></div><button class="row-action" data-action="remove-template" data-id="${escapeAttr(tpl.id)}" title="${L('移除', 'Remove')}">${icon('close', 11)}</button></div>`).join('')}</div>` : `<div class="settings-empty">${icon('page', 16)}<div><strong>${L('还没有模板', 'No templates yet')}</strong><p>${L('添加一个常用格式，之后就能在输入区底部一键插入。', 'Add a reusable format and insert it from the composer with one click.')}</p></div></div>`}
        <div class="settings-subhead">${L('新建模板', 'New template')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field"><label>${L('模板名称', 'Template name')}</label><input class="template-name blocklist-input" type="text" spellcheck="false" autocomplete="off" placeholder="${L('例如：今日记录', 'e.g. Daily note')}" aria-label="${L('模板名称', 'Template name')}" /></div>
            <div class="settings-form-field"><label>${L('模板内容', 'Template content')}</label><textarea class="template-text blocklist-input" rows="3" spellcheck="false" placeholder="${L('例如：## {date}\n{selection}', 'e.g. ## {date}\n{selection}')}" aria-label="${L('模板内容', 'Template content')}"></textarea><div class="ai-hint">${L('{date} 日期 · {time} 时间 · {title} 标题 · {url} 链接 · {selection} 选中文字', '{date} date · {time} time · {title} page title · {url} link · {selection} selection')}</div></div>
            <button class="btn-primary accent settings-form-submit" data-action="add-template">${icon('plus', 13)} ${L('添加模板', 'Add template')}</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderSaveTargetSettings() {
    const config = state.config;
    const saveTargets = activeSaveTargets();
    ui.subview.innerHTML = `
      ${settingsPageHead(L('保存目标', 'Save targets'))}
      <div class="subview-body">
        <div class="settings-help">${icon('database', 14)}<div><strong>${L('在多个速记库之间切换', 'Switch between capture databases')}</strong><p>${L('添加多个数据库后，可直接在面板顶部或划词卡片左下角下拉切换保存位置。', 'With multiple targets configured, switch databases right from the panel header or selection card.')}</p></div></div>
        <div class="settings-subhead">${L(`已保存目标 · ${saveTargets.length}`, `Saved targets · ${saveTargets.length}`)}</div>
        <div class="settings-card">
          ${saveTargets.map((target) => `<div class="settings-row"><span class="row-icon">${icon('database', 14)}</span><div class="row-main"><div class="row-title">${escapeHTML(target.name)}</div><div class="row-sub target-id">${escapeHTML(target.databaseId)}</div></div>${target.databaseId === config.databaseId ? `<span class="row-badge on">${L('当前', 'Current')}</span>` : `<button class="row-action" data-action="switch-target" data-id="${escapeAttr(target.databaseId)}">${L('切换', 'Switch')} ${icon('chevronRight', 12)}</button><button class="row-action" data-action="remove-target" data-id="${escapeAttr(target.databaseId)}" title="${L('移除', 'Remove')}">${icon('close', 11)}</button>`}</div>`).join('')}
        </div>
        <div class="settings-subhead">${L('添加数据库', 'Add database')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-form-field"><label>${L('数据库链接或 ID', 'Database URL or ID')}</label><input class="save-target-input blocklist-input" type="text" spellcheck="false" autocomplete="off" placeholder="${L('粘贴 Notion 数据库链接或 ID', 'Paste a Notion database URL or ID')}" aria-label="${L('添加保存目标', 'Add save target')}" /></div>
            <button class="btn-primary accent settings-form-submit" data-action="add-save-target">${icon('plus', 13)} ${L('添加保存目标', 'Add save target')}</button>
            <div class="ai-hint">${L('数据库需要共享给当前 Notion Connection，并包含速记库所需属性。', 'The database must be shared with the current Notion connection and contain the required properties.')}</div>
          </div>
        </div>
      </div>
    `;
  }

  function ensureOrbCustomDraft() {
    if (!state.orbCustomDraft || typeof state.orbCustomDraft !== 'object') {
      state.orbCustomDraft = { kind: 'ai-prompt', label: '', value: '' };
    }
    return state.orbCustomDraft;
  }

  function syncOrbCustomDraftFromDom() {
    const draft = ensureOrbCustomDraft();
    if (state.view === 'settings' && state.settingsPage === 'orb-actions' && ui.subview) {
      const labelEl = ui.subview.querySelector('.orb-custom-label');
      const valueEl = ui.subview.querySelector('.orb-custom-value');
      if (labelEl) draft.label = labelEl.value;
      if (valueEl) draft.value = valueEl.value;
    }
    return draft;
  }

  function openOrbActionsSettings() {
    hideOrbTooltip();
    state.orb.hovered = false;
    state.orb.menuHovered = false;
    state.orb.menuFocused = false;
    applyOrbPosition();
    if (!state.panelOpen) {
      openPanel('capture', { allowDisconnected: true });
    }
    pushSettingsPageNav('orb-actions');
    renderOrbActionsSettings();
    openSubView('settings');
  }

  function addOrbPresetAction(presetId) {
    syncOrbCustomDraftFromDom();
    const preset = ORB_QUICK_ACTION_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    const list = getOrbQuickActions().slice();
    if (list.some((item) => item === presetId)) return;
    if (list.length >= 20) {
      toast(L('最多添加 20 个悬浮快捷按钮', 'Up to 20 quick buttons supported'), { type: 'error' });
      return;
    }
    list.push(presetId);
    saveConfig({ orbQuickActions: list });
    renderSettingsKeepScroll();
    toast(L(`已添加「${preset.label}」`, `Added “${preset.enLabel}”`), { type: 'success' });
  }

  function addOrbCustomAction(kind, rawLabel, rawValue) {
    const label = String(rawLabel || '').trim().slice(0, 32);
    const value = String(rawValue || '').trim();
    const resolvedKind = kind === 'url' ? 'url' : 'ai-prompt';
    if (!label) {
      toast(L('请填写按钮名称', 'Please enter a button name'), { type: 'error' });
      return;
    }
    if (resolvedKind === 'url') {
      const hasNonHttpScheme = /^[a-z][a-z0-9+.-]*:/i.test(value)
        && !/^https?:\/\//i.test(value)
        && !/^[a-z0-9.-]+:\d+(?:[/?#]|$)/i.test(value);
      const normalizedUrl = hasNonHttpScheme
        ? ''
        : (/^https?:\/\//i.test(value) ? value : (value ? `https://${value}` : ''));
      const validUrl = safeUrl(normalizedUrl);
      let hostOk = false;
      if (validUrl) {
        try {
          const parsedHost = new URL(validUrl).hostname.toLowerCase();
          hostOk = (parsedHost.includes('.') && !parsedHost.startsWith('.') && !parsedHost.endsWith('.')) || parsedHost === 'localhost';
        } catch (_) {
          hostOk = false;
        }
      }
      if (!validUrl || !hostOk) {
        toast(L('请输入有效的网页链接（如 https://example.com）', 'Please enter a valid web URL (e.g. https://example.com)'), { type: 'error' });
        return;
      }
      const list = getOrbQuickActions().slice();
      if (list.length >= 20) {
        toast(L('最多添加 20 个悬浮快捷按钮', 'Up to 20 quick buttons supported'), { type: 'error' });
        return;
      }
      list.push({
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: 'url',
        label,
        url: validUrl.slice(0, 2000)
      });
      state.orbCustomDraft = { kind: 'url', label: '', value: '' };
      saveConfig({ orbQuickActions: list });
      renderSettingsKeepScroll();
      toast(L(`已添加自定义网址按钮「${label}」`, `Added custom link “${label}”`), { type: 'success' });
      return;
    }
    if (!value) {
      toast(L('请填写 AI 指令提示词', 'Please enter an AI prompt'), { type: 'error' });
      return;
    }
    const list = getOrbQuickActions().slice();
    if (list.length >= 20) {
      toast(L('最多添加 20 个悬浮快捷按钮', 'Up to 20 quick buttons supported'), { type: 'error' });
      return;
    }
    list.push({
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'ai-prompt',
      label,
      prompt: value.slice(0, 4000)
    });
    state.orbCustomDraft = { kind: 'ai-prompt', label: '', value: '' };
    saveConfig({ orbQuickActions: list });
    renderSettingsKeepScroll();
    toast(L(`已添加自定义 AI 按钮「${label}」`, `Added custom AI button “${label}”`), { type: 'success' });
  }

  function removeOrbQuickAction(actionId) {
    syncOrbCustomDraftFromDom();
    const list = getOrbQuickActions().filter((entry) => (typeof entry === 'string' ? entry !== actionId : entry?.id !== actionId));
    saveConfig({ orbQuickActions: list });
    renderSettingsKeepScroll();
  }

  function moveOrbQuickAction(actionId, delta) {
    syncOrbCustomDraftFromDom();
    const list = getOrbQuickActions().slice();
    const index = list.findIndex((entry) => (typeof entry === 'string' ? entry === actionId : entry?.id === actionId));
    if (index < 0) return;
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    saveConfig({ orbQuickActions: list });
    renderSettingsKeepScroll();
  }

  function reorderOrbQuickActions(fromIndex, toIndex) {
    syncOrbCustomDraftFromDom();
    const list = getOrbQuickActions().slice();
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length || fromIndex === toIndex) return;
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    saveConfig({ orbQuickActions: list });
    renderSettingsKeepScroll();
  }

  function resetOrbQuickActions() {
    syncOrbCustomDraftFromDom();
    saveConfig({ orbQuickActions: [...DEFAULT_ORB_QUICK_ACTIONS], orbQuickActionsV145: true });
    renderSettingsKeepScroll();
    toast(L('已恢复默认悬浮快捷按钮（4 项）', 'Restored default quick buttons'), { type: 'success' });
  }

  function renderOrbActionsSettings() {
    const activeEntries = getOrbQuickActions();
    const activeItems = activeEntries.map(resolveOrbQuickAction).filter(Boolean);
    const activeIds = new Set(activeItems.map((item) => item.id));
    const availablePresets = ORB_QUICK_ACTION_PRESETS.filter((preset) => !activeIds.has(preset.id));
    const draft = ensureOrbCustomDraft();
    const isUrlKind = draft.kind === 'url';

    ui.subview.innerHTML = `
      ${settingsPageHead(L('悬浮球快捷按钮', 'Orb Quick Buttons'))}
      <div class="subview-body">
        <div class="settings-help">
          ${icon('bolt', 14)}
          <div>
            <strong>${L('鼠标悬停悬浮球，一键触发常用功能', 'Hover the floating orb for instant actions')}</strong>
            <p>${L('支持拖动行或点击上下箭头自由调整顺序；可以从内置功能库添加，也可以创建自定义 AI 网页指令或快捷网址。', 'Drag rows or use arrows to reorder. Add built-in tools or create custom AI page prompts and quick links.')}</p>
          </div>
        </div>

        <div class="orb-actions-subhead-row">
          <div class="settings-subhead" style="margin:0">${L(`已启用按钮 · ${activeItems.length}`, `Active buttons · ${activeItems.length}`)}</div>
          <button class="orb-actions-reset-btn" type="button" data-action="orb-action-reset">${L('恢复默认', 'Reset default')}</button>
        </div>

        ${activeItems.length ? `
          <div class="settings-card orb-actions-active-list">
            ${activeItems.map((item, idx) => `
              <div class="settings-row orb-action-row" draggable="true" data-orb-index="${idx}" data-orb-action-id="${escapeAttr(item.id)}">
                <span class="orb-action-grip" title="${escapeAttr(L('拖动排序', 'Drag to reorder'))}">${icon('grip', 13)}</span>
                <span class="row-icon">${icon(item.icon, 14)}</span>
                <div class="row-main">
                  <div class="row-title" data-i18n-skip>${escapeHTML(item.label)}${item.isCustom ? ` <span class="row-badge">${item.kind === 'url' ? L('网址', 'URL') : L('自定义 AI', 'AI')}</span>` : ''}</div>
                  <div class="row-sub" data-i18n-skip>${escapeHTML(truncate(item.desc || '', 72))}</div>
                </div>
                <div class="orb-action-controls">
                  <button class="orb-action-ctrl" type="button" data-action="orb-action-move-up" data-id="${escapeAttr(item.id)}" ${idx === 0 ? 'disabled' : ''} title="${escapeAttr(L('上移', 'Move up'))}" aria-label="${escapeAttr(L('上移', 'Move up'))}">${icon('chevronUp', 12)}</button>
                  <button class="orb-action-ctrl" type="button" data-action="orb-action-move-down" data-id="${escapeAttr(item.id)}" ${idx === activeItems.length - 1 ? 'disabled' : ''} title="${escapeAttr(L('下移', 'Move down'))}" aria-label="${escapeAttr(L('下移', 'Move down'))}">${icon('chevronDown', 12)}</button>
                  <button class="orb-action-ctrl danger" type="button" data-action="orb-action-remove" data-id="${escapeAttr(item.id)}" title="${escapeAttr(L('移除', 'Remove'))}" aria-label="${escapeAttr(L('移除', 'Remove'))}">${icon('close', 11)}</button>
                </div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="settings-empty">
            ${icon('bolt', 16)}
            <div>
              <strong>${L('当前未启用任何快捷按钮', 'No quick buttons enabled')}</strong>
              <p>${L('从下方添加常用功能，或点击右上角「恢复默认」恢复默认 3 项。', 'Add built-in tools below or click Reset default.')}</p>
            </div>
          </div>
        `}

        ${availablePresets.length ? `
          <div class="settings-subhead">${L('可添加的内置功能', 'Available built-in tools')}</div>
          <div class="settings-card">
            ${availablePresets.map((preset) => `
              <div class="settings-row">
                <span class="row-icon">${icon(preset.icon, 14)}</span>
                <div class="row-main">
                  <div class="row-title">${escapeHTML(L(preset.label, preset.enLabel))}</div>
                  <div class="row-sub">${escapeHTML(L(preset.desc, preset.enDesc))}</div>
                </div>
                <button class="row-action" type="button" data-action="orb-action-add-preset" data-id="${escapeAttr(preset.id)}">${icon('plus', 11)} ${L('添加', 'Add')}</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="settings-subhead">${L('自定义添加新按钮', 'Add custom button')}</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="orb-custom-kind-row">
              <button class="orb-custom-kind-btn${!isUrlKind ? ' active' : ''}" type="button" data-action="orb-custom-kind" data-kind="ai-prompt">${icon('sparkle', 12)} ${L('AI 网页指令', 'AI Page Prompt')}</button>
              <button class="orb-custom-kind-btn${isUrlKind ? ' active' : ''}" type="button" data-action="orb-custom-kind" data-kind="url">${icon('external', 12)} ${L('快捷网址', 'Quick URL')}</button>
            </div>
            <div class="settings-form-field">
              <label>${L('按钮名称', 'Button label')}</label>
              <input class="orb-custom-label blocklist-input" type="text" maxlength="32" spellcheck="false" autocomplete="off" value="${escapeAttr(draft.label || '')}" placeholder="${escapeAttr(isUrlKind ? L('例如：打开 Notion', 'e.g. Open Notion') : L('例如：提取代码示例', 'e.g. Extract code snippets'))}" />
            </div>
            <div class="settings-form-field">
              <label>${isUrlKind ? L('目标网址', 'Target URL') : L('AI 指令内容（自动读取当前网页正文）', 'AI Prompt (auto-reads current page)')}</label>
              ${isUrlKind
                ? `<input class="orb-custom-value blocklist-input" type="url" spellcheck="false" autocomplete="off" value="${escapeAttr(draft.value || '')}" placeholder="https://www.notion.so" />`
                : `<textarea class="orb-custom-value blocklist-input" rows="3" spellcheck="false" placeholder="${escapeAttr(L('例如：请提取当前网页中的所有关键命令、代码片段并给出简明中文说明。', 'e.g. Extract all key commands and code snippets from this page.'))}">${escapeHTML(draft.value || '')}</textarea>`}
            </div>
            <button class="btn-primary accent settings-form-submit" type="button" data-action="orb-action-add-custom">${icon('plus', 13)} ${L('添加到悬浮菜单', 'Add to orb menu')}</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderSettingsCurrent(options = {}) {
    const targetKey = state.settingsPage || '__ROOT__';
    const shouldKeep = !options.resetScroll && state.view === 'settings' && lastSettingsRenderKey === targetKey;
    const savedTop = shouldKeep ? (ui.subview?.querySelector('.subview-body')?.scrollTop || 0) : 0;

    if (state.settingsPage === 'blocklist') renderBlocklistSettings();
    else if (state.settingsPage === 'templates') renderTemplateSettings();
    else if (state.settingsPage === 'targets') renderSaveTargetSettings();
    else if (state.settingsPage === 'orb-actions') renderOrbActionsSettings();
    else if (state.settingsPage === 'cf-core') renderCFCoreSettings();
    else if (state.settingsPage === 'cf-r2-gallery') renderCFR2GallerySettings();
    else if (state.settingsPage === 'cf-drop') renderCFDropSettings();
    else if (state.settingsPage === 'cf-mail') renderCFMailSettings();
    else if (state.settingsPage === 'cf-mail-domain') renderCFMailDomainSettings();
    else if (state.settingsPage === 'cf-mail-docs') renderCFMailDocsSettings();
    else if (state.settingsPage === 'cf-mail-inbox') renderCFMailInboxSettings();
    else if (state.settingsPage === 'cf-mail-detail') renderCFMailDetailSettings();
    else if (state.settingsPage === 'cf-version') renderVersionManagerSettings();
    else if (state.settingsPage === 'cf-cron') renderCFCronSettings();
    else if (state.settingsPage === 'cf-sync') renderCFSyncSettings();
    else if (state.settingsPage === 'forwarders') renderForwardersSettings();
    else renderSettings(options);

    lastSettingsRenderKey = targetKey;
    if (shouldKeep && savedTop > 0) {
      restoreSubviewScrollTop(savedTop);
    }
  }

  function refreshSettingsView() {
    const body = ui.subview?.querySelector('.subview-body');
    const top = body?.scrollTop || 0;
    renderSettingsCurrent();
    restoreSubviewScrollTop(top);
  }

  function renderSettings(options = {}) {
    if (!ui.subview) return;
    const shouldKeep = !options.resetScroll && state.view === 'settings' && !state.settingsPage && lastSettingsRenderKey === '__ROOT__';
    const savedTop = shouldKeep ? (ui.subview.querySelector('.subview-body')?.scrollTop || 0) : 0;
    const config = state.config;
    const connected = Boolean(config.databaseId);
    const blockedDomains = Array.isArray(config.blockedDomains) ? config.blockedDomains : [];
    const blockedCurrent = isHostBlocked(location.hostname);
    const blockMode = config.blockMode === 'loose' ? 'loose' : 'strict';
    const queued = queueCount();
    const saveTargets = activeSaveTargets();
    const templates = Array.isArray(config.templates) ? config.templates : [];
    const schemaSynced = Boolean(state.schema?.tagsName && state.schema?.favoriteName);

    ui.subview.innerHTML = `
      <div class="subview-head">
        <button class="back-btn" data-action="close-subview" data-tip="返回" aria-label="返回">${icon('chevronLeft', 17)}</button>
        <div class="subview-title">设置</div>
        ${renderPinBtnHtml()}
        ${connected ? `<button class="icon-btn quiet" data-action="open-database" data-tip="打开速记库" aria-label="打开速记库">${icon('external', 15)}</button>` : ''}
        <button class="icon-btn quiet" data-action="close-panel" data-tip="关闭面板" aria-label="关闭面板">${icon('close', 15)}</button>
      </div>
      <div class="subview-body">
        <div class="settings-section">
          <div class="settings-heading">连接</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('database', 14)}</span>
              <div class="row-main">
                <div class="row-title" data-i18n-skip>${escapeHTML(config.databaseTitle || '尚未连接速记库')}</div>
                <div class="row-sub" data-i18n-skip>${connected ? escapeHTML(config.workspaceName || 'Notion workspace') : '连接后可将速记写入 Notion'}</div>
              </div>
              ${connected ? `<button class="row-action" data-action="open-database">${L('打开', 'Open')} ${icon('external', 12)}</button>` : `<button class="row-action" data-action="open-setup">${L('连接', 'Connect')} ${icon('chevronRight', 12)}</button>`}
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('page', 14)}</span>
              <div class="row-main">
                <div class="row-title">存放位置</div>
                <div class="row-sub" data-i18n-skip>${escapeHTML(config.parentPageTitle || '尚未选择 Notion 页面')}</div>
              </div>
              ${connected ? `<button class="row-action" data-action="reconnect">更换 ${icon('chevronRight', 12)}</button>` : ''}
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('lock', 14)}</span>
              <div class="row-main">
                <div class="row-title">API Token</div>
                <div class="row-sub">替换 Token，保留当前速记库</div>
              </div>
              <button class="row-action" data-action="open-token-update">更新 ${icon('chevronRight', 12)}</button>
            </div>
            ${connected ? `
              <div class="settings-row">
                <span class="row-icon">${icon('hashtag', 14)}</span>
                <div class="row-main">
                  <div class="row-title">${L('标签与收藏列同步', 'Tags & Favorite columns')}</div>
                  <div class="row-sub">${schemaSynced ? L('已与 Notion 数据库双向同步', 'Synced with Notion database properties') : L('为现有速记库补充「标签」与「收藏」属性列', 'Add Tags & Favorite columns to this database')}</div>
                </div>
                ${schemaSynced ? `<span class="row-badge on">${L('已同步', 'Synced')}</span>` : `<button class="row-action" data-action="upgrade-schema">${L('一键添加', 'Add')} ${icon('chevronRight', 12)}</button>`}
              </div>
            ` : ''}
            <div class="settings-row">
              <span class="row-icon">${icon('plus', 14)}</span>
              <div class="row-main">
                <div class="row-title">新建 Notion 页面</div>
                <div class="row-sub">在存放位置下创建空白页面</div>
              </div>
              <button class="row-action" data-action="new-page">新建 ${icon('chevronRight', 12)}</button>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">AI</div>
          <div class="settings-card">
            <button class="settings-row button-row" data-action="open-ai-settings" data-from="settings">
              <span class="row-icon">${icon('sparkle', 14)}</span>
              <span class="row-main">
                <span class="row-title">AI 设置</span>
                <span class="row-sub">${escapeHTML(aiSettingsSummary())}</span>
              </span>
              <span class="row-badge${aiConfigReady('translate') && aiConfigReady('general') ? ' on' : ''}">${(aiConfigReady('translate') ? 1 : 0) + (aiConfigReady('general') ? 1 : 0)}/2</span>
              ${icon('chevronRight', 13)}
            </button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">外观</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('globe', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('语言', 'Language')}</div>
                <div class="row-sub">${L('界面语言', 'Interface language')}</div>
              </div>
              <div class="segmented" role="group" aria-label="${L('界面语言', 'Interface language')}">
                <button data-language-choice="zh" class="${config.language !== 'en' ? 'active' : ''}">中文</button>
                <button data-language-choice="en" class="${config.language === 'en' ? 'active' : ''}">English</button>
              </div>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('palette', 14)}</span>
              <div class="row-main">
                <div class="row-title">主题</div>
                <div class="row-sub">跟随系统或手动切换</div>
              </div>
              <div class="segmented" role="group" aria-label="主题">
                ${['auto', 'light', 'dark'].map((theme) => `<button data-theme-choice="${theme}" class="${config.theme === theme ? 'active' : ''}">${theme === 'auto' ? '自动' : theme === 'light' ? '浅色' : '深色'}</button>`).join('')}
              </div>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('page', 14)}</span>
              <div class="row-main">
                <div class="row-title">点击空白处收起</div>
                <div class="row-sub">点击面板外区域自动隐藏；× 始终可关闭</div>
              </div>
              <button class="switch${config.autoHidePanel ? ' on' : ''}" data-action="toggle-auto-hide" role="switch" aria-checked="${config.autoHidePanel}" aria-label="点击空白处收起"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('quote', 14)}</span>
              <div class="row-main">
                <div class="row-title">划词快捷操作</div>
                <div class="row-sub">选中网页文字时显示「存入 Notion / 翻译 / 问 AI」</div>
              </div>
              <button class="switch${config.selectionPopup ? ' on' : ''}" data-action="toggle-selection-popup" role="switch" aria-checked="${config.selectionPopup}" aria-label="划词快捷操作"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('link', 14)}</span>
              <div class="row-main">
                <div class="row-title">划词保留富文本格式</div>
                <div class="row-sub">保存选中文字时保留超链接、加粗与代码格式</div>
              </div>
              <button class="switch${config.richSelection !== false ? ' on' : ''}" data-action="toggle-rich-selection" role="switch" aria-checked="${config.richSelection !== false}" aria-label="划词保留富文本格式"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('logo', 14)}</span>
              <div class="row-main">
                <div class="row-title">悬浮速记按钮</div>
                <div class="row-sub">可拖到任意位置；靠近左右边缘自动收起，悬停展开</div>
              </div>
              <button class="switch${config.showOrb ? ' on' : ''}" data-action="toggle-orb" role="switch" aria-checked="${config.showOrb}" aria-label="悬浮速记按钮"></button>
            </div>
            <button class="settings-row button-row" data-action="open-orb-actions-settings">
              <span class="row-icon">${icon('bolt', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('悬浮球快捷按钮', 'Orb Quick Buttons')}</span>
                <span class="row-sub" data-i18n-skip>${escapeHTML((() => {
                  const items = getOrbQuickActions().map(resolveOrbQuickAction).filter(Boolean);
                  if (!items.length) return L('暂未启用快捷按钮 · 点击自定义', 'No buttons enabled · Click to customize');
                  const preview = items.slice(0, 3).map((it) => it.label).join(' · ');
                  return `${items.length} ${L('项', 'items')} · ${preview}${items.length > 3 ? '…' : ''}`;
                })())}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">${L('Cloudflare 云端增强', 'Cloudflare Companion')}</div>
          <div class="settings-card">
            <button class="settings-row button-row" data-action="open-cf-page" data-page="cf-core">
              <span class="row-icon">${icon('cloud', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('CF Worker 连接配置', 'CF Worker Connection')}</span>
                <span class="row-sub">${cfWorkerReady() ? L(`已连接 · ${escapeHTML(hostnameOf(config.cf?.workerUrl) || config.cf?.workerUrl)} · 免费 AI 与设置云保存已启用`, 'Connected · Free AI & Auto Cloud Save ON') : L('配置 Worker 地址与密钥，启用免费 AI、设置云保存、图床与邮箱', 'Configure Worker URL & AUTH_TOKEN')}</span>
              </span>
              <span class="row-badge${cfWorkerReady() ? ' on' : ''}">${cfWorkerReady() ? L('已连接', 'Ready') : L('待配置', 'Setup')}</span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-cf-page" data-page="cf-mail">
              <span class="row-icon">${icon('mail', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('CF 临时邮箱与验证码提取', 'CF Temp Mail & OTP')}</span>
                <span class="row-sub">${getSavedMailAddresses().length ? L(`已生成 ${getSavedMailAddresses().length} 个邮箱 · 当前 ${escapeHTML(config.cf?.mailActiveAddress || getSavedMailAddresses()[0].address)}`, `${getSavedMailAddresses().length} mailboxes saved`) : L('一键生成随机邮箱，自动弹窗提示验证码', 'Generate random email & auto-popup OTP codes')}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-cf-page" data-page="cf-r2-gallery">
              <span class="row-icon">${icon('image', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('CF R2 永久图床管理', 'CF R2 Image Host Manager')}</span>
                <span class="row-sub">${L('独立图床（支持布局切换、名称/时间排序、复制外链、改名与删除）', 'Manage R2 images: layouts, sort, copy, rename & delete')}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-cf-page" data-page="cf-cron">
              <span class="row-icon">${icon('bell', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('定时提醒与每日知识日报', 'Reminders & Daily Digest')}</span>
                <span class="row-sub">${config.cf?.digestEnabled ? L(`每日日报已开启 (${escapeHTML(config.cf.digestTime || '08:30')}) · 飞书/邮件/企微`, `Digest ON (${escapeHTML(config.cf.digestTime || '08:30')})`) : L('飞书 / 邮件 / 企业微信提醒（知识日报默认关闭）', 'Feishu / Email / WeCom reminders (Digest OFF)')}</span>
              </span>
              ${config.cf?.digestEnabled ? `<span class="row-badge on">${L('日报开', 'ON')}</span>` : ''}
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-cf-page" data-page="cf-sync">
              <span class="row-icon">${icon('lock', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('CF KV 多设备加密云同步', 'Encrypted Cloud Sync')}</span>
                <span class="row-sub">${L('AES-GCM 口令端到端加密，跨设备一键恢复配置', 'E2EE config sync across computers')}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-version-manager">
              <span class="row-icon">${icon('refresh', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('版本管理与在线更新', 'Version & Cloud Update')}</span>
                <span class="row-sub">${state.versionInfo?.hasUpdate
                  ? L(`已发布新版本 v${escapeHTML(state.versionInfo.remoteVersion)}，点击查看源码或一键热更新`, `v${escapeHTML(state.versionInfo.remoteVersion)} available`)
                  : state.versionInfo?.upstreamAhead
                    ? L(`官方开源仓库已发布 v${escapeHTML(state.versionInfo.upstreamVersion)}（私有 Worker 可同步升级）`, `Upstream v${escapeHTML(state.versionInfo.upstreamVersion)} available`)
                    : state.versionInfo?.workerBehindUpstream
                      ? L(`当前前端已是最新 · 私有 Worker 可同步至官方 v${escapeHTML(state.versionInfo.upstreamVersion || APP.version)}`, `Frontend up to date · Worker can sync to v${escapeHTML(state.versionInfo.upstreamVersion || APP.version)}`)
                      : L(`当前 v${APP.version} · 支持在线查看源码与全标签页免刷新热更新`, `Current v${APP.version} · Online source & zero-reload update`)}</span>
              </span>
              ${(state.versionInfo?.hasUpdate || state.versionInfo?.upstreamAhead) ? `<span class="row-badge update-alert">${L('发现新版本', 'Update')}</span>` : `<span class="row-badge">v${APP.version}</span>`}
              ${icon('chevronRight', 13)}
            </button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">${L('阅读增强与多端联动', 'Web Reading & Integrations')}</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('highlight', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('划词原位荧光笔高亮', 'Persistent web highlights')}</div>
                <div class="row-sub">${L('划词保存时在原网页保留高亮标记，下次重开网页自动恢复', 'Highlight saved selections on webpage and restore on revisit')}</div>
              </div>
              <button class="switch${config.webHighlight !== false ? ' on' : ''}" data-action="toggle-web-highlight" role="switch" aria-checked="${config.webHighlight !== false}"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('image', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('网页图片悬停 / Alt+点击抓图', 'Hover / Alt+Click image grabber')}</div>
                <div class="row-sub">${L('鼠标悬停网页大图或按住 Alt 点击图片，一键转存 Notion / R2', 'Hover large images or Alt+Click to save directly')}</div>
              </div>
              <button class="switch${config.imageHoverGrab !== false ? ' on' : ''}" data-action="toggle-image-grab" role="switch" aria-checked="${config.imageHoverGrab !== false}"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('sparkle', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('浏览时自动唤醒相关旧笔记', 'Related notes memory wakeup')}</div>
                <div class="row-sub">${L('打开曾经摘录过的网页或站点时提示关联历史速记', 'Surface previously captured notes for the current site/page')}</div>
              </div>
              <button class="switch${config.memoryWakeup !== false ? ' on' : ''}" data-action="toggle-memory-wakeup" role="switch" aria-checked="${config.memoryWakeup !== false}"></button>
            </div>
            <button class="settings-row button-row" data-action="open-cf-page" data-page="forwarders">
              <span class="row-icon">${icon('bolt', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('多端联动转发槽', 'Multi-Channel Forwarders')}</span>
                <span class="row-sub">${L('Obsidian / Telegram / 飞书 / 企业微信 / AnkiConnect 制卡', 'Obsidian, Telegram, Feishu, WeCom & AnkiConnect')}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">${L('划词与效率', 'Selection & productivity')}</div>
          <div class="settings-card">
            <button class="settings-row button-row" data-action="open-blocklist-settings">
              <span class="row-icon">${icon('eyeOff', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('划词黑名单', 'Selection blocklist')}</span>
                <span class="row-sub">${blockedCurrent ? L(`当前网站已屏蔽 · 共 ${blockedDomains.length} 个域名`, `Current site blocked · ${blockedDomains.length} domain${blockedDomains.length === 1 ? '' : 's'}`) : L(`${blockMode === 'strict' ? '严格模式' : '宽松模式'} · ${blockedDomains.length ? `已屏蔽 ${blockedDomains.length} 个域名` : '未屏蔽任何域名'}`, `${blockMode === 'strict' ? 'Strict' : 'Loose'} · ${blockedDomains.length ? `${blockedDomains.length} blocked` : 'None blocked'}`)}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-template-settings">
              <span class="row-icon">${icon('page', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('模板', 'Templates')}</span>
                <span class="row-sub">${templates.length ? L(`已保存 ${templates.length} 个模板`, `${templates.length} saved template${templates.length === 1 ? '' : 's'}`) : L('保存常用格式与动态变量', 'Save reusable formats & variables')}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
            <button class="settings-row button-row" data-action="open-save-target-settings">
              <span class="row-icon">${icon('database', 14)}</span>
              <span class="row-main">
                <span class="row-title">${L('保存目标', 'Save targets')}</span>
                <span class="row-sub">${escapeHTML(config.databaseTitle || L('尚未连接', 'Not connected'))} · ${L(`${saveTargets.length} 个数据库`, `${saveTargets.length} database${saveTargets.length === 1 ? '' : 's'}`)}</span>
              </span>
              ${icon('chevronRight', 13)}
            </button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">${L('数据', 'Data')}</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('clock', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('离线队列', 'Offline queue')}</div>
                <div class="row-sub">${queued ? L(`${queued} 条待发送`, `${queued} queued`) : L('没有待发送的速记', 'No queued notes')}</div>
              </div>
              ${queued ? `<button class="row-action" data-action="flush-queue">${L('重试', 'Retry')} ${icon('refresh', 12)}</button>` : ''}
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('edit', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('草稿自动保存', 'Draft autosave')}</div>
                <div class="row-sub">${L('输入内容会自动保存，刷新页面可恢复', 'Input is saved automatically and restored after reload')}</div>
              </div>
              <span class="row-badge on">${L('已开启', 'On')}</span>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('bell', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('桌面通知', 'Desktop notifications')}</div>
                <div class="row-sub">${L('页面在后台时提示 AI 已完成', 'Notify when AI finishes while the page is in the background')}</div>
              </div>
              <button class="switch${config.desktopNotifications ? ' on' : ''}" data-action="toggle-desktop-notifications" role="switch" aria-checked="${config.desktopNotifications}" aria-label="${L('桌面通知', 'Desktop notifications')}"></button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('sparkle', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('AI 流式输出', 'AI streaming')}</div>
                <div class="row-sub">${L('逐字实时显示回答并支持随时停止', 'Stream tokens live and allow stopping anytime')}</div>
              </div>
              <button class="switch${config.streaming !== false ? ' on' : ''}" data-action="toggle-streaming" role="switch" aria-checked="${config.streaming !== false}" aria-label="${L('AI 流式输出', 'AI streaming')}"></button>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">快捷键</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('keyboard', 14)}</span>
              <div class="row-main">
                <div class="row-title">打开 / 关闭速记</div>
                <div class="row-sub">在任何网页快速唤起</div>
              </div>
              <span class="kbd">${formatShortcut(config.shortcuts?.panel || 'alt+shift+n')}</span>
              <button class="row-action" data-action="capture-shortcut" data-shortcut="panel">${state.shortcutCapture === 'panel' ? L('按下快捷键…', 'Press keys…') : L('修改', 'Change')}</button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('arrowRight', 14)}</span>
              <div class="row-main">
                <div class="row-title">保存并收起</div>
                <div class="row-sub">输入框内快速提交</div>
              </div>
              <span class="kbd">${formatShortcut(config.shortcuts?.save || 'mod+enter')}</span>
              <button class="row-action" data-action="capture-shortcut" data-shortcut="save">${state.shortcutCapture === 'save' ? L('按下快捷键…', 'Press keys…') : L('修改', 'Change')}</button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('crop', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('框选网页截图多模态', 'Region screenshot multimodal')}</div>
                <div class="row-sub">${L('图表转表格 / 公式转 LaTeX / Canvas 识别', 'Chart to table / Formula to LaTeX / Canvas OCR')}</div>
              </div>
              <span class="kbd">${formatShortcut(config.shortcuts?.region || 'alt+shift+s')}</span>
              <button class="row-action" data-action="capture-shortcut" data-shortcut="region">${state.shortcutCapture === 'region' ? L('按下快捷键…', 'Press keys…') : L('修改', 'Change')}</button>
            </div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">${L('备份与恢复', 'Backup & restore')}</div>
          <div class="settings-card">
            <div class="settings-row">
              <span class="row-icon">${icon('download', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('导出配置', 'Export config')}</div>
                <div class="row-sub">${L('包含连接、AI、黑名单和快捷键设置', 'Includes connection, AI, blocklist and shortcut settings')}</div>
              </div>
              <button class="row-action" data-action="export-config">${L('导出', 'Export')} ${icon('external', 12)}</button>
            </div>
            <div class="settings-row">
              <span class="row-icon">${icon('upload', 14)}</span>
              <div class="row-main">
                <div class="row-title">${L('导入配置', 'Import config')}</div>
                <div class="row-sub">${L('选择之前导出的 JSON 文件；导入后会刷新', 'Choose a previously exported JSON file; the page will reload')}</div>
              </div>
              <button class="row-action" data-action="import-config">${L('导入', 'Import')} ${icon('chevronRight', 12)}</button>
            </div>
            <input class="config-import-file" type="file" accept=".json,application/json" hidden />
            <div class="settings-note settings-card-note">${icon('lock', 10)}<span>${L('导出文件包含 Token 和 AI 密钥，请勿分享给他人。', 'Exports contain tokens and AI keys. Do not share them.')}</span></div>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-heading">关于</div>
          <div class="about-box">
            <div class="about-mark">${icon('logo', 17)}</div>
            <div class="about-copy">
              <div class="about-name">NCF</div>
              <div class="about-version">v${APP.version} · Notion × Cloudflare 云端工作台</div>
            </div>
            <a class="about-link" href="${APP.repoUrl}" target="_blank" rel="noopener" title="GitHub 仓库">${icon('external', 14)}</a>
          </div>
          <div class="settings-note">${icon('lock', 10)}<span>Token 与 AI Key 仅存储于本机。</span></div>
        </div>

        ${connected ? `
          <div class="danger-zone">
            <button class="danger-link" data-action="reconnect">${icon('refresh', 13)} 更换速记库 / 重新连接</button>
          </div>
        ` : ''}
      </div>
    `;
    lastSettingsRenderKey = '__ROOT__';
    if (shouldKeep && savedTop > 0) {
      restoreSubviewScrollTop(savedTop);
    }
  }

  function editMediaGalleryInnerHTML(edit) {
    if (!edit) return '';
    if (Array.isArray(edit.mediaUrls) && edit.mediaUrls.length) {
      return edit.mediaUrls.map((url, idx) => {
        const canOpenOriginal = /^https?:\/\//i.test(url);
        return `
          <div class="edit-media-card">
            <button class="edit-media-trigger" type="button" data-action="preview-edit-image" data-index="${idx}" title="${L('点击放大查看', 'Click to zoom')}" aria-label="${L('放大查看图片', 'Zoom image')}">
              <img class="edit-media-img" src="${escapeAttr(url)}" data-raw-src="${escapeAttr(url)}" alt="${escapeAttr(edit.record?.title || L('图片预览', 'Image preview'))}" />
            </button>
            <div class="edit-media-actions">
              <button class="edit-media-btn" type="button" data-action="preview-edit-image" data-index="${idx}">${icon('search', 11)}<span>${L('放大', 'Zoom')}</span></button>
              ${canOpenOriginal ? `<button class="edit-media-btn" type="button" data-action="open-record-url" data-url="${escapeAttr(url)}">${icon('external', 11)}<span>${L('原图', 'Original')}</span></button>` : ''}
            </div>
          </div>
        `;
      }).join('');
    }
    if (edit.mediaLoading) {
      return '<div class="skeleton edit-media-skeleton"></div>';
    }
    return '';
  }

  async function loadEditImages(editSnapshot) {
    if (!editSnapshot?.record?.id) return;
    const urls = await resolveRecordImages(editSnapshot.record.id);
    if (state.edit !== editSnapshot) return;
    editSnapshot.mediaLoading = false;
    editSnapshot.mediaUrls = urls;
    const gallery = ui.subview?.querySelector('.edit-media-gallery');
    if (gallery) {
      if (urls.length) {
        gallery.hidden = false;
        gallery.innerHTML = editMediaGalleryInnerHTML(editSnapshot);
      } else {
        gallery.hidden = true;
        gallery.innerHTML = '';
      }
    }
    // Keep any matching card in Records list synchronized as well
    if (urls.length && ui.recordList) {
      const slot = ui.recordList.querySelector(`.record-media-slot[data-media-record="${CSS.escape ? CSS.escape(editSnapshot.record.id) : editSnapshot.record.id}"]`);
      if (slot && !slot.querySelector('img')) {
        const first = urls[0];
        slot.hidden = false;
        slot.innerHTML = `
          <button class="record-media-btn" type="button" data-record-action="preview-image" title="${L('点击放大图片', 'Click to zoom')}" aria-label="${L('查看图片', 'View image')}">
            <img class="record-media-img" src="${escapeAttr(first)}" data-raw-src="${escapeAttr(first)}" loading="lazy" alt="" />
          </button>
        `;
      }
    }
  }

  function openEdit(record) {
    if (!record) return;
    const tags = recordTagsOf(record);
    const favorite = recordFavoriteOf(record);
    const initialMedia = cachedRecordImages(record);
    const cacheEntry = state.mediaCache?.[record.id];
    const cacheFresh = Boolean(cacheEntry && cacheEntry.expiresAt > Date.now());
    state.edit = {
      record,
      typeId: record.typeId || 'paragraph',
      text: record.content || '',
      sourceTitle: record.sourceTitle || '',
      sourceUrl: record.sourceUrl || '',
      language: record.language || 'plain text',
      checked: Boolean(record.checked),
      tags: tags.join(', '),
      favorite,
      mediaUrls: initialMedia,
      mediaLoading: record.typeId === 'image' && !initialMedia.length && !cacheFresh,
      aiBusy: false,
      aiError: '',
      busy: false,
      error: ''
    };
    const draft = state.drafts?.edits?.[record.id];
    if (draft && (!draft.databaseId || draft.databaseId === state.config.databaseId) && typeof draft.text === 'string' && draft.text !== record.content) {
      state.edit.text = draft.text;
      state.edit.typeId = getType(draft.typeId || record.typeId).id;
      state.edit.language = normalizeLanguage(draft.language || record.language);
      state.edit.checked = Boolean(draft.checked);
    }
    renderEdit();
    openSubView('edit');
    if (!cacheFresh) {
      loadEditImages(state.edit).catch(() => {});
    }
  }

  function renderEdit() {
    const edit = state.edit;
    if (!edit) return;
    const type = getType(edit.typeId);
    const record = edit.record;
    const sourceHost = hostnameOf(edit.sourceUrl);
    const notionTagSynced = Boolean(state.schema?.tagsName);
    const hasGallery = Boolean((edit.mediaUrls && edit.mediaUrls.length) || edit.mediaLoading);
    const areaPlaceholder = type.id === 'image'
      ? L('图片说明（或粘贴外部图片 URL）…', 'Image caption (or paste external image URL)…')
      : (type.placeholder || '内容…');
    ui.subview.innerHTML = `
      <div class="subview-head">
        <button class="back-btn" data-action="close-subview" data-tip="返回记录" aria-label="返回记录">${icon('chevronLeft', 17)}</button>
        <div class="subview-title">编辑速记</div>
        <button class="icon-btn quiet" data-action="open-edit-reminder" data-tip="${L('设定定时提醒', 'Set reminder')}" aria-label="${L('设定定时提醒', 'Set reminder')}">${icon('bell', 14)}</button>
        <button class="icon-btn quiet" data-action="open-share-dialog" data-tip="${L('生成阅后即焚 / 密码分享短链', 'Share link')}" aria-label="${L('分享短链', 'Share link')}">${icon('share', 14)}</button>
        <button class="icon-btn quiet${edit.favorite ? ' on' : ''}" data-action="toggle-edit-favorite" data-tip="${L('收藏', 'Favorite')}" aria-label="${L('收藏', 'Favorite')}">${icon('star', 15)}</button>
        ${record.url ? `<button class="icon-btn quiet" data-action="open-record-url" data-url="${escapeAttr(record.url)}" data-tip="在 Notion 中打开" aria-label="在 Notion 中打开">${icon('external', 15)}</button>` : ''}
        <button class="icon-btn quiet" data-action="close-panel" data-tip="关闭面板" aria-label="关闭面板">${icon('close', 15)}</button>
      </div>
      <div class="subview-body">
        <div class="edit-toolbar">
          <button class="btn-secondary" data-action="open-type-sheet" data-context="edit">
            ${icon(type.icon, 13)} ${escapeHTML(type.label)} ${icon('chevronDown', 11)}
          </button>
          ${type.id === 'code' ? `
            <div class="select-wrap">
              <select class="edit-language" aria-label="代码语言">
                ${CODE_LANGUAGES.map(([id, label]) => `<option value="${id}" ${edit.language === id ? 'selected' : ''}>${label}</option>`).join('')}
              </select>
              ${icon('chevronDown', 11)}
            </div>
          ` : ''}
          ${type.id === 'to_do' ? `
            <label class="check-option">
              <input type="checkbox" class="edit-todo-check" ${edit.checked ? 'checked' : ''} />
              <span>已完成</span>
            </label>
          ` : ''}
        </div>
        <div class="edit-media-gallery"${hasGallery ? '' : ' hidden'}>${editMediaGalleryInnerHTML(edit)}</div>
        ${type.input ? `
          <textarea class="edit-area" spellcheck="false" placeholder="${escapeAttr(areaPlaceholder)}">${escapeHTML(edit.text)}</textarea>
        ` : `
          <div class="setup-help">${type.id === 'divider' ? '分隔线不需要文字内容。保存后会更新为新的区块。' : '目录会基于当前页面的标题自动生成。'}</div>
        `}
        ${sourceHost || edit.sourceTitle ? `
          <div class="field-label">来源</div>
          <div class="source-edit">
            ${icon('globe', 13)}
            <span title="${escapeAttr(edit.sourceUrl)}">${escapeHTML(edit.sourceTitle || sourceHost)}${sourceHost && edit.sourceTitle ? ` · ${escapeHTML(sourceHost)}` : ''}</span>
            <button data-action="clear-edit-source" title="移除来源" aria-label="移除来源">${icon('close', 10)}</button>
          </div>
        ` : ''}
        <div class="field-label">${L('标签', 'Tags')} <span class="field-optional">${notionTagSynced ? L('同步到 Notion', 'Synced with Notion') : L('仅保存在本机', 'Stored locally')}</span></div>
        <input class="edit-tags" type="text" spellcheck="false" autocomplete="off" placeholder="${L('用逗号分隔，例如：灵感, 产品', 'Comma separated, e.g. idea, product')}" value="${escapeAttr(edit.tags || '')}" />
        <div class="edit-ai-actions tool-action-bar" style="margin-top:10px">
          <button type="button" class="tool-btn" data-action="edit-ai" data-mode="summarize" ${edit.aiBusy ? 'disabled' : ''}>${icon('sparkle', 12)} ${L('AI 总结', 'Summarize')}</button>
          <button type="button" class="tool-btn" data-action="edit-ai" data-mode="rewrite" ${edit.aiBusy ? 'disabled' : ''}>${icon('sparkle', 12)} ${L('AI 改写', 'Rewrite')}</button>
          <button type="button" class="tool-btn icon-only more-trigger" data-action="toggle-more-menu" data-tip="${L('更多功能', 'More actions')}" aria-label="${L('更多功能', 'More actions')}" aria-haspopup="menu" aria-expanded="false">${icon('more', 15)}</button>
          <div class="more-menu-source" hidden>
            <button type="button" class="more-menu-item" role="menuitem" data-action="edit-ai" data-mode="tags" ${edit.aiBusy ? 'disabled' : ''}>
              <span class="more-menu-icon">${icon('hashtag', 13)}</span>
              <span class="more-menu-label">${L('AI 自动生成标签', 'AI Auto-tag')}</span>
            </button>
            <button type="button" class="more-menu-item" role="menuitem" data-action="forward-current-record">
              <span class="more-menu-icon">${icon('bolt', 13)}</span>
              <span class="more-menu-label">${L('联动转发到已开启渠道', 'Forward to integrations')}</span>
            </button>
          </div>
          ${edit.aiBusy ? '<span class="spinner" style="flex:none"></span>' : ''}
        </div>
        ${edit.aiError ? `<div class="edit-ai-error" style="margin-top:5px">${escapeHTML(edit.aiError)}</div>` : ''}
        <div class="editor-meta">${icon('clock', 11)} ${L('创建于', 'Created')} ${escapeHTML(formatDateTime(record.createdAt))}${record.lastEditedAt ? ` · ${L('编辑于', 'Edited')} ${escapeHTML(formatRelative(record.lastEditedAt))}` : ''}</div>
        ${edit.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(edit.error)}</div></div>` : ''}
      </div>
      <div class="subview-foot">
        <button class="btn-secondary danger" data-action="delete-current-record">${icon('trash', 13)} 删除</button>
        <div class="flex-spacer"></div>
        <button class="btn-secondary" data-action="close-subview">取消</button>
        <button class="btn-primary accent" data-action="save-edit" ${edit.busy ? 'disabled' : ''}>
          ${edit.busy ? '<span class="spinner"></span> 保存中' : `保存 ${icon('check', 13)}`}
        </button>
      </div>
    `;
    setTimeout(() => {
      const textarea = ui.subview.querySelector('.edit-area');
      if (textarea && state.view === 'edit') {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      }
    }, 80);
  }

  async function runEditAI(mode) {
    const edit = state.edit;
    if (!edit || edit.aiBusy) return;
    if (!aiConfigReady('general')) {
      toast(L('请先配置常规模型', 'Set up a general model first'), {
        type: 'error',
        actionLabel: L('去设置', 'Open settings'),
        onAction: () => openAISettings('chat')
      });
      return;
    }
    const source = String(edit.text || '').trim();
    if (!source) return;
    edit.aiBusy = true;
    edit.aiError = '';
    renderEdit();
    const labels = {
      summarize: L('总结', 'summary'),
      rewrite: L('改写', 'rewrite'),
      tags: L('标签', 'tags')
    };
    const prompts = {
      summarize: L('请用简洁的要点总结下面这条速记，只返回总结内容。', 'Summarize the note below in concise bullet points. Return only the summary.'),
      rewrite: L('请在不改变原意的前提下，把下面这条速记改写得更清晰、自然，只返回改写后的正文。', 'Rewrite the note below to be clearer and more natural while preserving its meaning. Return only the rewritten text.'),
      tags: L('请为下面这条速记生成 3 到 6 个简短标签，用逗号分隔，只返回标签。', 'Generate 3 to 6 short tags for the note below, comma separated. Return only the tags.')
    };
    try {
      const result = await aiRequest('general', [
        { role: 'system', content: prompts[mode] },
        { role: 'user', content: source }
      ], { maxTokens: mode === 'tags' ? 80 : 1200 });
      if (state.edit !== edit) return;
      if (mode === 'tags') {
        const tags = parseTags(result.replace(/[\[\]{}"']/g, ' '));
        edit.tags = tags.join(', ');
        setRecordMeta(edit.record.id, { tags });
        syncRecordMetaToNotion(edit.record.id, { tags }).catch(() => {});
        toast(L(`已生成 ${tags.length} 个标签`, `Generated ${tags.length} tag${tags.length === 1 ? '' : 's'}`), { type: 'success' });
      } else {
        edit.text = result;
        scheduleDraftSave('edit');
        toast(L(`已生成${labels[mode]}，保存后生效`, `${labels[mode]} generated; save to apply`), { type: 'success' });
      }
    } catch (error) {
      if (state.edit !== edit) return;
      edit.aiError = error.message || L('AI 操作失败', 'AI action failed');
    } finally {
      if (state.edit === edit) {
        edit.aiBusy = false;
        renderEdit();
      }
    }
  }

  async function saveEdit() {
    const edit = state.edit;
    if (!edit || edit.busy) return;
    edit.busy = true;
    edit.error = '';
    renderEdit();
    try {
      const parsedTags = parseTags(edit.tags);
      const fav = Boolean(edit.favorite);
      await updateRecord(
        edit.record,
        edit.typeId,
        edit.text,
        { title: edit.sourceTitle, url: edit.sourceUrl },
        { language: edit.language, checked: edit.checked, tags: parsedTags, favorite: fav }
      );
      setRecordMeta(edit.record.id, {
        tags: parsedTags,
        favorite: fav,
        notionSynced: Boolean(state.schema?.tagsName || state.schema?.favoriteName)
      });
      clearEditDraft(edit.record.id);
      state.edit = null;
      closeSubView();
      toast(L('速记已更新', 'Note updated'), { type: 'success', actionLabel: L('查看', 'View'), onAction: () => switchTab('records') });
    } catch (error) {
      if (!state.edit) return;
      state.edit.busy = false;
      state.edit.error = error.message || L('保存失败', 'Save failed');
      renderEdit();
    }
  }

  function toggleBulkRecord(recordId) {
    if (!recordId) return;
    if (state.bulkSelected.includes(recordId)) {
      state.bulkSelected = state.bulkSelected.filter((id) => id !== recordId);
    } else {
      state.bulkSelected = state.bulkSelected.concat(recordId);
    }
    renderRecords();
  }

  async function bulkDeleteSelected() {
    const ids = state.bulkSelected.slice();
    const records = [...state.records, ...(state.serverResults || [])].filter(
      (record, index, all) => ids.includes(record.id) && all.findIndex((item) => item.id === record.id) === index
    );
    if (!records.length) {
      toast(L('先选择要删除的速记', 'Select notes to delete first'), { type: 'error' });
      return;
    }
    showDialog({
      type: 'confirm',
      title: L(`删除 ${records.length} 条速记？`, `Delete ${records.length} note${records.length === 1 ? '' : 's'}?`),
      copy: L('它们会被移到 Notion 回收站，可以在 Notion 中恢复。', 'They will be moved to Notion Trash and can be restored there.'),
      confirmLabel: L('删除', 'Delete'),
      danger: true,
      onConfirm: async () => {
        let deleted = 0;
        let cursor = 0;
        const concurrency = Math.min(3, records.length);
        const worker = async () => {
          while (cursor < records.length) {
            const item = records[cursor++];
            try {
              await deleteRecord(item, { silent: true });
              deleted += 1;
            } catch (_) {}
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        state.bulkSelected = [];
        state.bulkMode = false;
        saveCache({
          records: state.records.slice(0, 60),
          fetchedAt: Date.now(),
          databaseId: state.config.databaseId
        });
        renderRecords();
        updateConnectionUi();
        toast(L(`已删除 ${deleted} 条速记`, `Deleted ${deleted} note${deleted === 1 ? '' : 's'}`), { type: 'success' });
      }
    });
  }

  function requestDeleteRecord(record) {
    if (!record) return;
    deleteRecordWithUndo(record);
  }

  // ---------------------------------------------------------------------------
  // New page & Token update dialogs
  // ---------------------------------------------------------------------------

  function openNewPageDialog() {
    if (!state.config.parentPageId) {
      toast(L('请先连接 Notion 速记库', 'Connect Notion first'), { type: 'error' });
      openSetup(1);
      return;
    }
    showDialog({
      type: 'new-page',
      titleValue: '',
      error: '',
      busy: false
    });
  }

  function openTokenUpdateDialog() {
    if (!state.config.databaseId) {
      toast(L('请先连接 Notion 速记库', 'Connect Notion first'), { type: 'error' });
      return;
    }
    showDialog({
      type: 'update-token',
      token: '',
      busy: false,
      error: ''
    });
  }

  async function updateToken() {
    const dialog = state.dialog;
    if (!dialog || dialog.type !== 'update-token' || dialog.busy) return;
    const token = String(dialog.token || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      dialog.error = L('请粘贴新的 Notion API Token。', 'Paste the new Notion API token.');
      renderDialog();
      return;
    }
    dialog.busy = true;
    dialog.error = '';
    renderDialog();
    try {
      const api = new NotionAPI(token);
      const me = await api.me();
      const database = await api.retrieveDatabase(state.config.databaseId);
      const schema = resolveSchema(database);
      state.api = api;
      state.database = database;
      state.schema = schema;
      state.ready = true;
      state.recordsError = '';
      saveConfig({
        token,
        workspaceName: me.bot?.workspace_name || me.workspace_name || state.config.workspaceName || '',
        botName: me.name || state.config.botName || ''
      });
      closeDialog();
      toast(L('API Token 已更新，速记库保持不变', 'API token updated'), { type: 'success' });
      refreshRecords({ silent: true });
    } catch (error) {
      dialog.busy = false;
      dialog.error = error.message || L('Token 验证失败，请检查后重试。', 'Token verification failed.');
      renderDialog();
    }
  }

  async function createNewPage() {
    const dialog = state.dialog;
    if (!dialog || dialog.type !== 'new-page' || dialog.busy) return;
    const input = ui.dialogCard.querySelector('.dialog-page-title');
    const title = (input?.value || '').trim();
    dialog.titleValue = title;
    if (!title) {
      dialog.error = L('给页面起一个标题吧。', 'Enter a page title.');
      renderDialog();
      return;
    }
    dialog.busy = true;
    dialog.error = '';
    renderDialog();
    try {
      if (!state.api) state.api = new NotionAPI(state.config.token);
      const page = await state.api.createPage({
        parent: { type: 'page_id', page_id: state.config.parentPageId },
        icon: { type: 'emoji', emoji: '📄' },
        properties: {
          title: { title: plainRichText(title).map((item) => ({ type: 'text', text: item.text })) }
        }
      });
      closeDialog();
      toast(L('页面已创建', 'Page created'), { type: 'success' });
      openExternal(page.url || '');
    } catch (error) {
      dialog.busy = false;
      dialog.error = error.message || L('创建页面失败', 'Failed to create page');
      renderDialog();
    }
  }

  // ---------------------------------------------------------------------------
  // Composer actions (including Paste / Drag-and-Drop Image Upload & Append Mode)
  // ---------------------------------------------------------------------------

  function clearComposerImage() {
    if (state.composer.filePreviewUrl) {
      revokeTrackedObjectUrl(state.composer.filePreviewUrl);
    }
    state.composer.file = null;
    state.composer.filePreviewUrl = '';
    if (ui.imageFileInput) ui.imageFileInput.value = '';
  }

  function attachComposerImage(file, options = {}) {
    if (!file) return false;
    if (!/^image\//.test(file.type || '')) {
      toast(L('请选择图片文件', 'Choose an image file'), { type: 'error' });
      return false;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast(L('图片不能超过 20 MB', 'Image must be under 20 MB'), { type: 'error' });
      return false;
    }
    let normalizedFile = file;
    if (!file.name || file.name === 'image.png' || file.name === 'blob') {
      const ext = (file.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      try {
        normalizedFile = new File([file], `screenshot-${stamp}.${ext}`, { type: file.type });
      } catch (_) {
        normalizedFile = file;
      }
    }
    clearComposerImage();
    state.composer.file = normalizedFile;
    try {
      state.composer.filePreviewUrl = trackObjectUrl(URL.createObjectURL(normalizedFile));
    } catch (_) {
      state.composer.filePreviewUrl = '';
    }
    state.composer.type = 'image';
    renderComposer();
    if (options.announce) {
      toast(L(`已添加图片「${truncate(normalizedFile.name, 24)}」`, `Attached “${truncate(normalizedFile.name, 24)}”`), { type: 'success' });
    }
    return true;
  }

  function updateComposerInputState() {
    if (!ui.composerInput) return;
    const type = getType(state.composer.type);
    const hasFile = type.id === 'image' && Boolean(state.composer.file);
    const empty = !state.composer.text.trim() && !hasFile && type.input;
    ui.composerSave.disabled = empty || state.composer.busy;
    updateCharCount();
  }

  function setComposerType(typeId) {
    const type = getType(typeId);
    state.composer.type = type.id;
    if (type.id !== 'image') clearComposerImage();
    if (type.id !== 'code' && !state.composer.language) state.composer.language = 'plain text';
    saveConfig({ lastUsedType: type.id });
    renderComposer();
    closeTypeSheet();
    if (state.panelOpen) {
      setTimeout(() => ui.composerInput?.focus({ preventScroll: true }), 80);
    }
  }

  function setComposerContent(text, options = {}) {
    state.composer.text = String(text || '');
    if (options.type) state.composer.type = getType(options.type).id;
    if (options.source !== undefined) state.composer.source = options.source;
    if (options.tags !== undefined) state.composer.tags = String(options.tags || '');
    renderComposer(true);
    if (state.panelOpen) {
      setTimeout(() => {
        ui.composerInput.focus({ preventScroll: true });
        const length = ui.composerInput.value.length;
        ui.composerInput.setSelectionRange(length, length);
      }, 100);
    }
  }

  function autoGrow(element, min, max) {
    if (!element) return;
    element.style.height = 'auto';
    const height = clamp(element.scrollHeight + 2, min, max);
    element.style.height = `${height}px`;
  }

  async function saveComposer() {
    const composer = state.composer;
    if (composer.busy) return;
    const type = getType(composer.type);
    if (type.input && !composer.text.trim() && !(type.id === 'image' && composer.file)) {
      ui.composerInput.focus();
      return;
    }
    const appendTarget = composer.appendMode ? findAppendTarget(composer.source?.url || location.href) : null;
    const tags = parseTags(composer.tags);
    composer.busy = true;
    renderComposer();
    try {
      const record = appendTarget
        ? await appendToRecord(appendTarget, type.id, composer.text, {
            language: composer.language,
            checked: composer.checked,
            file: composer.file,
            tags
          })
        : await createRecord(type.id, composer.text, composer.source, {
            language: composer.language,
            checked: composer.checked,
            file: composer.file,
            tags
          });
      const pendingReminderAt = composer.reminderAt;
      composer.text = '';
      composer.tags = '';
      composer.source = null;
      composer.checked = false;
      composer.reminderAt = 0;
      composer.reminderLabel = '';
      clearComposerImage();
      composer.busy = false;
      clearComposerDraft();
      renderComposer(true);
      updateComposerInputState();
      if (pendingReminderAt && pendingReminderAt > Date.now() && typeof scheduleCFReminderForRecord === 'function') {
        scheduleCFReminderForRecord(record, pendingReminderAt).catch((err) => {
          toast(err.message || L('创建云端定时提醒失败', 'Failed to schedule reminder'), { type: 'error' });
        });
      }
      if (state.panelOpen) setTimeout(() => ui.composerInput.focus(), 100);
      toast(
        appendTarget
          ? L(`已追加到「${truncate(record.title || '速记', 24)}」`, `Appended to “${truncate(record.title || 'note', 24)}”`)
          : L(`已存入「${truncate(record.title || '速记', 24)}」`, `Saved “${truncate(record.title || 'note', 24)}”`),
        {
          type: 'success',
          actionLabel: L('查看记录', 'View notes'),
          onAction: () => switchTab('records')
        }
      );
    } catch (error) {
      composer.busy = false;
      if (queueableError(error) && state.config.databaseId && composer.text.trim() && !composer.file) {
        enqueueRecord({
          databaseId: state.config.databaseId,
          mode: appendTarget ? 'append' : 'create',
          targetRecordId: appendTarget?.id || '',
          typeId: type.id,
          text: composer.text,
          source: composer.source,
          options: { language: composer.language, checked: composer.checked, tags }
        }, error);
        composer.text = '';
        composer.tags = '';
        composer.source = null;
        composer.checked = false;
        clearComposerDraft();
        renderComposer(true);
        toast(L('网络异常，已加入待发送队列', 'Network issue. Added to the send queue.'), {
          type: 'success',
          actionLabel: L('查看队列', 'View queue'),
          onAction: () => openSettings()
        });
        return;
      }
      renderComposer();
      toast(error.message || L('保存到 Notion 失败', 'Failed to save to Notion'), { type: 'error' });
    }
  }

  async function saveMini() {
    const mini = state.mini;
    if (mini.busy) return;
    const type = getType(mini.type);
    if (type.input && !mini.text.trim()) {
      ui.miniTextarea.focus();
      return;
    }
    const appendTarget = mini.appendMode ? findAppendTarget(mini.source?.url || location.href) : null;
    const tags = parseTags(mini.tags);
    mini.busy = true;
    mini.error = '';
    ui.miniError.hidden = true;
    updateMiniUi();
    try {
      const record = appendTarget
        ? await appendToRecord(appendTarget, type.id, mini.text, { language: 'plain text', tags })
        : await createRecord(type.id, mini.text, mini.source, { language: 'plain text', tags });
      if (typeof recordWebHighlightFromSelection === 'function') {
        recordWebHighlightFromSelection({
          exactText: state.selection?.text || mini.text,
          note: mini.text,
          recordId: record.id
        });
      }
      mini.busy = false;
      mini.text = '';
      mini.tags = '';
      closeMini();
      toast(
        appendTarget
          ? L(`已追加到「${truncate(record.title || '速记', 24)}」`, `Appended to “${truncate(record.title || 'note', 24)}”`)
          : L(`已存入「${truncate(record.title || '速记', 24)}」`, `Saved “${truncate(record.title || 'note', 24)}”`),
        {
          type: 'success',
          actionLabel: L('查看', 'View'),
          onAction: () => {
            openPanel('records');
          }
        }
      );
    } catch (error) {
      mini.busy = false;
      if (queueableError(error) && state.config.databaseId && mini.text.trim()) {
        enqueueRecord({
          databaseId: state.config.databaseId,
          mode: appendTarget ? 'append' : 'create',
          targetRecordId: appendTarget?.id || '',
          typeId: type.id,
          text: mini.text,
          source: mini.source,
          options: { language: 'plain text', tags }
        }, error);
        mini.text = '';
        mini.tags = '';
        mini.error = '';
        closeMini();
        toast(L('网络异常，已加入待发送队列', 'Network issue. Added to the send queue.'), {
          type: 'success',
          actionLabel: L('查看队列', 'View queue'),
          onAction: () => openSettings()
        });
        return;
      }
      mini.error = error.message || L('保存失败', 'Save failed');
      ui.miniError.textContent = mini.error;
      ui.miniError.hidden = false;
      updateMiniUi();
    }
  }

  function openMiniMoreTypes() {
    const payload = {
      text: state.mini.text,
      tags: state.mini.tags,
      source: state.mini.source,
      type: state.mini.type,
      appendMode: state.mini.appendMode
    };
    closeMini();
    hideSelectionPill();
    openPanel('capture');
    state.composer.appendMode = Boolean(payload.appendMode);
    setComposerContent(payload.text, { type: payload.type, source: payload.source, tags: payload.tags });
    setTimeout(() => openTypeSheet('composer'), 360);
  }

  function attachCurrentSource() {
    if (state.composer.source) {
      state.composer.source = null;
    } else {
      state.composer.source = currentPageSource();
    }
    renderComposer();
    if (state.panelOpen) ui.composerInput.focus();
  }

  // ---------------------------------------------------------------------------
  // Central action dispatch
  // ---------------------------------------------------------------------------

  function handleAction(action, element) {
    if (!action) return;

    switch (action) {
      case 'toggle-more-menu':
        toggleActionMoreMenu(element);
        break;
      case 'toggle-version-changelog':
        state.cfRuntime.changelogExpanded = !state.cfRuntime.changelogExpanded;
        refreshSettingsView();
        break;
      case 'open-card-more-menu': {
        const cardMoreBtn = element.closest('.tool-card-body, .settings-card, .r2-toolbar')?.querySelector('.more-trigger');
        if (cardMoreBtn) toggleActionMoreMenu(cardMoreBtn);
        break;
      }
      case 'close-panel':
        closePanel();
        break;
      case 'toggle-panel-pin':
        togglePanelPin();
        break;
      case 'open-settings':
        openSettings();
        break;
      case 'open-blocklist-settings':
        pushSettingsPageNav('blocklist');
        renderBlocklistSettings();
        openSubView('settings');
        break;
      case 'open-template-settings':
        pushSettingsPageNav('templates');
        renderTemplateSettings();
        openSubView('settings');
        break;
      case 'open-save-target-settings':
        pushSettingsPageNav('targets');
        renderSaveTargetSettings();
        openSubView('settings');
        break;
      case 'settings-page-back':
        popSettingsPageNav();
        break;
      case 'upgrade-schema':
        upgradeDatabaseSchema();
        break;
      case 'open-ai-chat':
        openAIChat();
        break;
      case 'translate-selection':
        if (!state.selection?.text) break;
        if (state.selectionTranslate.active) closeSelectionTranslation();
        else startSelectionTranslation();
        break;
      case 'inline-translate-close':
        closeSelectionTranslation();
        break;
      case 'inline-translate-pin':
        state.selectionTranslate.pinned = !state.selectionTranslate.pinned;
        renderSelectionTranslation();
        break;
      case 'inline-translate-retry':
        startSelectionTranslation({ forceRefresh: true });
        break;
      case 'inline-translate-copy':
        copyAIOutput(state.selectionTranslate.text, '译文已复制');
        break;
      case 'inline-translate-panel': {
        const selection = state.selection;
        if (!selection?.text) break;
        const seeded = {
          target: state.selectionTranslate.target,
          text: state.selectionTranslate.text,
          error: state.selectionTranslate.error
        };
        hideSelectionPill();
        openAIWorkspace('translate', selection, { translation: seeded });
        break;
      }
      case 'inline-translate-settings':
        hideSelectionPill();
        openAISettings('settings');
        break;
      case 'ask-selection':
        if (state.selection?.text) {
          hideSelectionPill();
          openAIWorkspace('ask', state.selection);
        }
        break;
      case 'open-ai-settings': {
        const fromAttr = element.dataset.from || (state.view === 'main' && state.tab === 'tools' ? 'tools' : 'chat');
        openAISettings(fromAttr);
        break;
      }
      case 'open-ai-model':
        openAIModelForm(element.dataset.kind);
        break;
      case 'ai-back':
        backFromAI();
        break;
      case 'ai-mode':
        setAIMode(element.dataset.mode);
        break;
      case 'ai-target':
        setAITarget(element.dataset.target);
        break;
      case 'ai-translate':
        runTranslation({ forceRefresh: Boolean(state.ai.translation.text || state.ai.translation.error) });
        break;
      case 'ai-stop-translate':
        stopTranslationRequest();
        break;
      case 'ai-send':
        aiSendQuestion();
        break;
      case 'ai-stop':
        stopAIRequest();
        break;
      case 'ai-prompt':
        aiSendQuestion(element.dataset.prompt);
        break;
      case 'ai-summarize-page':
        summarizeCurrentPage();
        break;
      case 'ai-direct-save-message':
        directSaveAIMessageToNotion(element.dataset.index);
        break;
      case 'toggle-immersive-translate':
        toggleImmersivePageTranslation();
        break;
      case 'stop-immersive-translate':
        stopImmersivePageTranslation({ silent: false });
        break;
      case 'ai-retry':
        aiRunAnswer();
        break;
      case 'ai-copy-context':
        copyAIOutput(state.ai.context?.text || '', '原文已复制');
        break;
      case 'ai-clear-context':
        state.ai.context = null;
        renderAIView();
        break;
      case 'ai-copy-translation':
        copyAIOutput(state.ai.translation.text, '译文已复制');
        break;
      case 'ai-save-translation':
        saveAIToNotion(state.ai.translation.text);
        break;
      case 'ai-copy-message': {
        const index = Number(element.dataset.index);
        const message = state.ai.messages[index];
        if (message?.role === 'assistant') copyAIOutput(message.content, '回答已复制');
        break;
      }
      case 'ai-save-message': {
        const index = Number(element.dataset.index);
        const message = state.ai.messages[index];
        if (message?.role === 'assistant') saveAIToNotion(message.content);
        break;
      }
      case 'ai-toggle-key':
        state.ai.keyVisible = !state.ai.keyVisible;
        renderAIModelForm({ preserveScroll: true });
        break;
      case 'ai-toggle-youdao-secret':
        state.ai.youdaoSecretVisible = !state.ai.youdaoSecretVisible;
        renderAIModelForm({ preserveScroll: true });
        break;
      case 'ai-priority': {
        const priority = element.dataset.priority === 'youdao' ? 'youdao' : 'model';
        if (!state.ai.draft || state.ai.configKind !== 'translate') break;
        state.ai.draft.priority = priority;
        state.ai.testResults = [];
        state.ai.formError = '';
        element.closest('.ai-segment')?.querySelectorAll('button').forEach((button) => {
          const active = button === element;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        });
        element.closest('.ai-form')?.querySelectorAll('.ai-test-result').forEach((node) => node.remove());
        break;
      }
      case 'ai-test':
        testAIModelConfig();
        break;
      case 'ai-save-model':
        saveAIModel();
        break;
      case 'open-database': {
        if (!state.config.databaseId) {
          openSetup(1);
          break;
        }
        const url = state.config.databaseUrl || `https://www.notion.so/${state.config.databaseId.replace(/-/g, '')}`;
        openExternal(url);
        break;
      }
      case 'new-page':
        openNewPageDialog();
        break;
      case 'add-template': {
        const name = ui.subview?.querySelector('.template-name')?.value || '';
        const text = ui.subview?.querySelector('.template-text')?.value || '';
        addTemplate(name, text);
        break;
      }
      case 'remove-template':
        removeTemplate(element.dataset.id || '');
        break;
      case 'switch-target':
        switchSaveTarget(element.dataset.id || '');
        break;
      case 'remove-target':
        removeSaveTarget(element.dataset.id || '');
        break;
      case 'add-save-target': {
        const input = ui.subview?.querySelector('.save-target-input');
        addSaveTarget(input?.value || '');
        break;
      }
      case 'add-current-domain':
        addBlockedDomain(location.hostname);
        break;
      case 'pick-image-file':
        ui.imageFileInput?.click();
        break;
      case 'clear-image-file':
        clearComposerImage();
        renderComposer();
        break;
      case 'toggle-composer-append':
        state.composer.appendMode = !state.composer.appendMode;
        state.appendPreference = state.composer.appendMode;
        renderComposer();
        break;
      case 'toggle-mini-append':
        state.mini.appendMode = !state.mini.appendMode;
        state.appendPreference = state.mini.appendMode;
        updateMiniUi();
        break;
      case 'edit-ai':
        runEditAI(element.dataset.mode || 'summarize');
        break;
      case 'toggle-edit-favorite':
        if (state.edit) {
          state.edit.favorite = !state.edit.favorite;
          setRecordMeta(state.edit.record.id, { favorite: state.edit.favorite, tags: parseTags(state.edit.tags) });
          syncRecordMetaToNotion(state.edit.record.id, { favorite: state.edit.favorite }).catch(() => {});
          renderEdit();
        }
        break;
      case 'capture-shortcut':
        state.shortcutCapture = ['save', 'region'].includes(element.dataset.shortcut) ? element.dataset.shortcut : 'panel';
        renderSettingsKeepScroll();
        toast(L('请按下新的快捷键，Esc 取消', 'Press the new shortcut. Esc cancels.'), { type: 'success' });
        break;
      case 'export-config':
        exportConfigFile();
        break;
      case 'import-config':
        ui.subview?.querySelector('.config-import-file')?.click();
        break;
      case 'toggle-desktop-notifications':
        toggleDesktopNotifications(element);
        break;
      case 'toggle-streaming': {
        const nextStream = state.config.streaming === false;
        saveConfig({ streaming: nextStream });
        if (!updateSwitchInPlace(element, nextStream)) renderSettingsKeepScroll();
        break;
      }
      case 'toggle-rich-selection': {
        const nextRich = state.config.richSelection === false;
        saveConfig({ richSelection: nextRich });
        if (!updateSwitchInPlace(element, nextRich)) renderSettingsKeepScroll();
        break;
      }
      case 'flush-queue':
        flushQueue().catch((error) => toast(error.message || L('发送失败', 'Send failed'), { type: 'error' }));
        break;
      case 'add-blocked-domain': {
        const input = ui.subview?.querySelector('.blocklist-domain-input') || ui.subview?.querySelector('.blocklist-input');
        addBlockedDomain(input?.value || '');
        break;
      }
      case 'remove-blocked-domain':
        removeBlockedDomain(element.dataset.domain || '');
        break;
      case 'export-blocklist':
        exportBlocklist();
        break;
      case 'import-blocklist':
        ui.subview?.querySelector('.blocklist-import-file')?.click();
        break;
      case 'open-token-update':
        openTokenUpdateDialog();
        break;
      case 'update-token':
        updateToken();
        break;
      case 'open-setup':
        state.setup.token = state.config.token || state.setup.token;
        openSetup(state.config.token ? 2 : 1);
        break;
      case 'close-setup':
        closeSetup();
        break;
      case 'setup-next':
        state.setup.step = 2;
        state.setup.error = '';
        renderSetup();
        break;
      case 'setup-back':
        state.setup.step = Math.max(1, state.setup.step - 1);
        state.setup.error = '';
        renderSetup();
        break;
      case 'toggle-token':
        state.setup.tokenVisible = !state.setup.tokenVisible;
        renderSetup();
        break;
      case 'verify-token':
        verifySetupToken();
        break;
      case 'setup-refresh-pages':
        loadSetupPages();
        break;
      case 'use-custom-page':
        useCustomSetupPage();
        break;
      case 'complete-setup':
        completeSetup();
        break;
      case 'finish-setup':
        finishSetup();
        break;
      case 'close-subview':
        closeSubView();
        break;
      case 'reconnect':
        showDialog({
          type: 'confirm',
          title: '更换速记库？',
          copy: '不会删除现有速记。你可以重新选择存放页面，并创建新的速记库。',
          confirmLabel: '继续',
          danger: false,
          onConfirm: () => {
            state.setup.token = state.config.token || state.setup.token;
            state.setup.databaseName = state.config.databaseTitle || '速记收件箱';
            openSetup(2);
          }
        });
        break;
      case 'open-type-sheet':
        openTypeSheet(element.dataset.context || 'composer');
        break;
      case 'close-type-sheet':
        closeTypeSheet();
        break;
      case 'select-type':
        if (state.typeContext === 'edit' && state.edit) {
          state.edit.typeId = getType(element.dataset.type).id;
          if (state.edit.typeId === 'code' && !state.edit.language) state.edit.language = 'plain text';
          closeTypeSheet();
          renderEdit();
        } else {
          setComposerType(element.dataset.type);
        }
        break;
      case 'select-composer-type':
        setComposerType(element.dataset.type);
        break;
      case 'select-mini-type':
        state.mini.type = getType(element.dataset.type).id;
        updateMiniUi();
        break;
      case 'mini-more-types':
        openMiniMoreTypes();
        break;
      case 'open-mini':
        openMini();
        break;
      case 'close-mini':
        closeMini();
        break;
      case 'save-composer':
        saveComposer();
        break;
      case 'save-mini':
        saveMini();
        break;
      case 'attach-source':
        attachCurrentSource();
        break;
      case 'clear-source':
        state.composer.source = null;
        renderComposer();
        break;
      case 'clear-edit-source':
        if (state.edit) {
          state.edit.sourceTitle = '';
          state.edit.sourceUrl = '';
          renderEdit();
        }
        break;
      case 'save-edit':
        saveEdit();
        break;
      case 'delete-current-record':
        if (state.edit) requestDeleteRecord(state.edit.record);
        break;
      case 'open-record-url':
        openExternal(element.dataset.url);
        break;
      case 'preview-edit-image':
        if (state.edit?.mediaUrls?.length) {
          openLightbox(state.edit.mediaUrls, Number(element.dataset.index) || 0, state.edit.record?.title || '');
        }
        break;
      case 'close-lightbox':
        closeLightbox();
        break;
      case 'lightbox-prev':
        stepLightbox(-1);
        break;
      case 'lightbox-next':
        stepLightbox(1);
        break;
      case 'lightbox-open-original':
        openExternal(element.dataset.url);
        break;
      case 'toggle-selection-popup': {
        const nextPopup = !state.config.selectionPopup;
        saveConfig({ selectionPopup: nextPopup });
        if (!updateSwitchInPlace(element, nextPopup)) renderSettingsKeepScroll();
        break;
      }
      case 'toggle-auto-hide': {
        const nextHide = !state.config.autoHidePanel;
        saveConfig({ autoHidePanel: nextHide });
        if (!updateSwitchInPlace(element, nextHide)) renderSettingsKeepScroll();
        break;
      }
      case 'toggle-orb': {
        const nextOrb = !state.config.showOrb;
        saveConfig({ showOrb: nextOrb });
        updateOrbVisibility();
        if (!updateSwitchInPlace(element, nextOrb)) renderSettingsKeepScroll();
        break;
      }
      case 'run-orb-quick-action':
        runOrbQuickAction(element.dataset.orbActionId || '');
        break;
      case 'open-orb-actions-settings':
        openOrbActionsSettings();
        break;
      case 'orb-action-add-preset':
        addOrbPresetAction(element.dataset.id || '');
        break;
      case 'orb-action-move-up':
        moveOrbQuickAction(element.dataset.id || '', -1);
        break;
      case 'orb-action-move-down':
        moveOrbQuickAction(element.dataset.id || '', 1);
        break;
      case 'orb-action-remove':
        removeOrbQuickAction(element.dataset.id || '');
        break;
      case 'orb-action-reset':
        resetOrbQuickActions();
        break;
      case 'orb-custom-kind': {
        const draft = syncOrbCustomDraftFromDom();
        const nextKind = element.dataset.kind === 'url' ? 'url' : 'ai-prompt';
        if (draft.kind !== nextKind) {
          draft.kind = nextKind;
          renderSettingsKeepScroll();
        }
        break;
      }
      case 'orb-action-add-custom': {
        const draft = syncOrbCustomDraftFromDom();
        const label = ui.subview?.querySelector('.orb-custom-label')?.value ?? draft.label ?? '';
        const value = ui.subview?.querySelector('.orb-custom-value')?.value ?? draft.value ?? '';
        addOrbCustomAction(draft.kind, label, value);
        break;
      }
      case 'refresh-records':
        refreshRecords({ silent: false });
        break;
      case 'retry-records':
        state.recordsError = '';
        ensureReady({ refresh: true }).catch(() => {});
        break;
      case 'load-more':
        loadMoreRecords();
        break;
      case 'toggle-bulk':
        state.bulkMode = !state.bulkMode;
        state.bulkSelected = [];
        renderRecords();
        break;
      case 'bulk-cancel':
        state.bulkMode = false;
        state.bulkSelected = [];
        renderRecords();
        break;
      case 'bulk-delete':
        bulkDeleteSelected();
        break;
      case 'clear-search':
        state.search = '';
        state.serverSearchSeq += 1;
        state.serverResults = null;
        state.serverSearching = false;
        ui.recordsSearch.value = '';
        ui.searchClear.classList.remove('on');
        renderRecords();
        break;
      case 'clear-filters':
        state.search = '';
        state.filter = 'all';
        ui.recordsSearch.value = '';
        ui.searchClear.classList.remove('on');
        renderRecords();
        break;
      case 'goto-records':
        switchTab('records');
        break;
      case 'goto-capture':
        switchTab('capture');
        setTimeout(() => ui.composerInput?.focus(), 100);
        break;
      case 'close-dialog':
        closeDialog();
        break;
      case 'confirm-dialog': {
        const dialog = state.dialog;
        if (!dialog) break;
        const callback = dialog.onConfirm;
        if (!dialog.keepOpenOnConfirm) {
          closeDialog();
        }
        if (callback) {
          Promise.resolve()
            .then(callback)
            .catch((error) => toast(error.message || L('操作失败', 'Operation failed'), { type: 'error' }));
        }
        break;
      }
      case 'create-page':
        createNewPage();
        break;
      case 'open-mini-more':
        openMiniMoreTypes();
        break;
      // [#1] CF Free Workers AI Preset
      case 'apply-cf-ai-preset':
        applyCFWorkersAIPreset();
        break;
      // [#12] Ask My Notion Notes & Citation Jump
      case 'toggle-ask-notes': {
        const activeAskInput = ui.subview?.querySelector('.ai-ask-input');
        if (activeAskInput) state.ai.question = activeAskInput.value;
        saveConfig({ askWithNotes: !state.config.askWithNotes });
        renderAIView();
        break;
      }
      case 'open-cited-note': {
        const rec = findRecordById(element.dataset.id || '');
        if (rec) {
          if (!state.panelOpen) openPanel('records');
          openEdit(rec);
        }
        break;
      }
      // [#3, #4, #5, #6, #8, #9] Cloudflare Companion Actions
      case 'open-cf-page':
        if (element.dataset.page === 'cf-mail-docs') {
          state.cfRuntime.docsFromPage = element.dataset.from || '';
        }
        openCFSettingsPage(element.dataset.page || 'cf-core');
        break;
      case 'open-temp-mail':
        openTempMailView();
        break;
      case 'upload-r2-copy-md':
        uploadComposerImageToR2AndCopyMd();
        break;
      case 'toggle-cf-r2': {
        const nextR2 = !state.config.cf?.r2Enabled;
        const workerUrl = String(ui.subview?.querySelector('.cf-worker-url')?.value ?? state.config.cf?.workerUrl ?? '').trim();
        const workerToken = String(ui.subview?.querySelector('.cf-worker-token')?.value ?? state.config.cf?.workerToken ?? '').trim();
        const r2PublicBase = String(ui.subview?.querySelector('.cf-r2-base')?.value ?? state.config.cf?.r2PublicBase ?? '').trim();
        saveConfig({ cf: Object.assign({}, state.config.cf, { r2Enabled: nextR2, workerUrl, workerToken, r2PublicBase }) });
        if (!updateSwitchInPlace(element, nextR2)) refreshSettingsView();
        break;
      }
      case 'save-cf-core': {
        const prevWorkerUrl = String(state.config.cf?.workerUrl || '').trim();
        const prevWorkerToken = String(state.config.cf?.workerToken || '').trim();
        const prevR2PublicBase = String(state.config.cf?.r2PublicBase || '').trim();
        let workerUrl = String(ui.subview?.querySelector('.cf-worker-url')?.value || '').trim();
        let workerToken = String(ui.subview?.querySelector('.cf-worker-token')?.value || '').trim();
        const parsedQuick = parseCFQuickConnectString(workerUrl) || parseCFQuickConnectString(workerToken);
        if (parsedQuick) {
          workerUrl = parsedQuick.workerUrl;
          workerToken = parsedQuick.workerToken;
        }
        const r2PublicBase = String(ui.subview?.querySelector('.cf-r2-base')?.value || '').trim();
        const defaultDomainEl = ui.subview?.querySelector('.cf-mail-default-domain');
        const hasDomainInput = Boolean(defaultDomainEl);
        const rawDefaultDomain = String(defaultDomainEl?.value || '').trim();
        const cleanDefaultDomain = sanitizeMailDomain(rawDefaultDomain);
        if (hasDomainInput && rawDefaultDomain && !cleanDefaultDomain) {
          toast(L('默认临时邮箱域名格式不正确，请填写如 example.com', 'Invalid default temp mail domain, e.g. example.com'), { type: 'error' });
          defaultDomainEl?.focus();
          break;
        }
        const prevMailDomain = sanitizeMailDomain(state.config.cf?.mailDomain);
        const mailDomainChanged = hasDomainInput && cleanDefaultDomain !== prevMailDomain;
        const nextMailDomain = hasDomainInput ? cleanDefaultDomain : prevMailDomain;
        const nextMailDomains = nextMailDomain
          ? [...new Set([nextMailDomain, ...getSavedMailDomains()])].slice(0, 30)
          : getSavedMailDomains();
        const isFreshWorkerConnect = Boolean(
          workerUrl
          && workerToken
          && (workerUrl !== prevWorkerUrl || workerToken !== prevWorkerToken)
        );
        const r2PublicBaseChanged = r2PublicBase !== prevR2PublicBase;
        saveConfig(
          {
            cf: Object.assign({}, state.config.cf, {
              workerUrl,
              workerToken,
              r2PublicBase,
              ...(hasDomainInput ? { mailDomain: nextMailDomain, mailDomains: nextMailDomains } : {})
            }),
            configUpdatedAt: Date.now()
          },
          { fromCloudSync: true, allowClearVault: true }
        );
        renderComposer();
        refreshSettingsView();
        if (state.config.token && typeof syncCFConfigToNotion === 'function') {
          syncCFConfigToNotion({ workerUrl, workerToken, r2PublicBase, silent: true });
        }
        if (cfWorkerReady()) {
          if (mailDomainChanged && typeof syncWorkerMailConfig === 'function') {
            syncWorkerMailConfig(nextMailDomain, nextMailDomains);
          }
          pullAndMergeAutoCloudSettings({ workerUrl, workerToken, onConnect: isFreshWorkerConnect, silent: false })
            .then(async () => {
              if ((r2PublicBaseChanged && state.config.cf?.r2PublicBase !== r2PublicBase) || (mailDomainChanged && state.config.cf?.mailDomain !== nextMailDomain)) {
                saveConfig(
                  {
                    cf: Object.assign({}, state.config.cf, {
                      workerUrl,
                      workerToken,
                      ...(r2PublicBaseChanged ? { r2PublicBase } : {}),
                      ...(mailDomainChanged ? { mailDomain: nextMailDomain, mailDomains: nextMailDomains } : {})
                    }),
                    configUpdatedAt: Date.now()
                  },
                  { fromCloudSync: true, allowClearVault: true }
                );
              }
              if (state.config.cf?.autoCloudSync !== false && typeof pushAutoCloudSettingsNow === 'function') {
                await pushAutoCloudSettingsNow({ silent: true, workerUrl, workerToken });
              }
              if (state.config.token && typeof syncCFConfigToNotion === 'function') {
                syncCFConfigToNotion({
                  workerUrl,
                  workerToken,
                  r2PublicBase: state.config.cf?.r2PublicBase || '',
                  silent: true
                });
              }
              renderComposer();
              if (state.view === 'settings') refreshSettingsView();
              toast(L('Cloudflare 配置已保存并同步写入 Notion 与云端！', 'Cloudflare connected & saved to Notion and Cloud!'), { type: 'success' });
            });
        } else {
          toast(L('Cloudflare Worker 配置已保存', 'Cloudflare Worker config saved'), { type: 'success' });
        }
        break;
      }
      case 'cf-sync-to-notion': {
        const wUrl = String(ui.subview?.querySelector('.cf-worker-url')?.value ?? state.config.cf?.workerUrl ?? '').trim();
        const wTok = String(ui.subview?.querySelector('.cf-worker-token')?.value ?? state.config.cf?.workerToken ?? '').trim();
        const r2Base = String(ui.subview?.querySelector('.cf-r2-base')?.value ?? state.config.cf?.r2PublicBase ?? '').trim();
        if (wUrl || wTok) {
          saveConfig({ cf: Object.assign({}, state.config.cf, { workerUrl: wUrl, workerToken: wTok, r2PublicBase: r2Base }) }, { fromCloudSync: true, allowClearVault: true });
        }
        syncCFConfigToNotion({ workerUrl: wUrl, workerToken: wTok, r2PublicBase: r2Base, silent: false });
        break;
      }
      case 'cf-pull-from-notion':
        pullCFConfigFromNotion('', { forcePull: true, silent: false });
        break;
      case 'toggle-cf-auto-sync': {
        const nextAuto = state.config.cf?.autoCloudSync === false;
        saveConfig({ cf: Object.assign({}, state.config.cf, { autoCloudSync: nextAuto }) }, { fromCloudSync: true });
        if (!updateSwitchInPlace(element, nextAuto)) refreshSettingsView();
        if (nextAuto && cfWorkerReady()) {
          pushAutoCloudSettingsNow({ silent: false });
        } else {
          toast(nextAuto ? L('已开启设置自动保存到 CF 云端', 'Auto cloud save enabled') : L('已暂停设置自动保存到 CF 云端', 'Auto cloud save paused'), { type: 'success' });
        }
        break;
      }
      case 'cf-settings-push-now':
        pushAutoCloudSettingsNow({ silent: false });
        break;
      case 'cf-settings-pull-now':
        pullAndMergeAutoCloudSettings({ forcePull: true, silent: false });
        break;
      case 'test-cf-worker': {
        const workerUrl = String(ui.subview?.querySelector('.cf-worker-url')?.value || state.config.cf?.workerUrl || '').trim();
        const workerToken = String(ui.subview?.querySelector('.cf-worker-token')?.value || state.config.cf?.workerToken || '').trim();
        state.cfRuntime.testingWorker = true;
        state.cfRuntime.workerStatus = '';
        refreshSettingsView();
        cfWorkerRequest('GET', '/api/ping', undefined, { workerUrl, workerToken })
          .then((res) => {
            const caps = res.capabilities || {};
            state.cfRuntime.workerStatus = `连接成功 · KV:${caps.kv ? '已绑定' : '未绑定'} · R2:${caps.r2 ? '已绑定' : '未绑定'} · AI:${caps.ai ? '已绑定' : '未绑定'}`;
            toast(L('Cloudflare Worker 连接正常', 'CF Worker connected!'), { type: 'success' });
          })
          .catch((err) => {
            state.cfRuntime.workerStatus = `连接失败：${err.message}`;
            toast(err.message, { type: 'error' });
          })
          .finally(() => {
            state.cfRuntime.testingWorker = false;
            refreshSettingsView();
          });
        break;
      }
      case 'cf-mail-generate':
        generateTempEmail();
        break;
      case 'cf-mail-sync-addrs':
        syncTempMailAddresses({ silent: false });
        break;
      case 'cf-mail-fill':
        fillTempMailIntoPage(element.dataset.address || '');
        break;
      case 'cf-mail-refresh':
        refreshTempMailInbox({ silent: false });
        break;
      case 'cf-mail-clear':
        clearTempMailInbox();
        break;
      case 'cf-mail-copy-addr': {
        const addrToCopy = String(element.dataset.address || state.config.cf?.mailActiveAddress || '').trim().toLowerCase();
        if (addrToCopy) {
          if (state.config.cf?.mailActiveAddress !== addrToCopy) {
            saveConfig({ cf: Object.assign({}, state.config.cf, { mailActiveAddress: addrToCopy }) });
            if (state.view === 'settings' && state.settingsPage === 'cf-mail') refreshSettingsView();
          }
          if (typeof markTempMailActiveWindow === 'function') markTempMailActiveWindow();
          copyText(addrToCopy);
          toast(L(`邮箱地址已复制：${addrToCopy}`, 'Email address copied'), { type: 'success' });
        }
        break;
      }
      case 'cf-mail-open-inbox':
        openMailboxInbox(element.dataset.address || '');
        break;
      case 'cf-mail-delete-addr':
        deleteTempEmailAddress(element.dataset.address || '');
        break;
      case 'cf-mail-open-detail':
        openMailMessageDetail(element.dataset.id || '');
        break;
      case 'cf-mail-detail-mode':
        state.cfRuntime.mailDetailView = element.dataset.mode === 'text' ? 'text' : 'html';
        refreshSettingsView();
        break;
      case 'cf-mail-delete-msg':
        deleteSingleMailMessage(element.dataset.id || '');
        break;
      case 'cf-mail-page': {
        const nextPg = Math.max(1, parseInt(element.dataset.page || '1', 10) || 1);
        state.cfRuntime.mailPage = nextPg;
        refreshTempMailInbox({ page: nextPg, silent: false });
        break;
      }
      case 'copy-mail-api-curl': {
        const epId = element.dataset.ep || '';
        const withTok = element.dataset.withToken === '1';
        const meta = buildMailApiEndpointsMeta();
        const found = meta.endpoints.find((x) => x.id === epId);
        if (found) {
          const tok = withTok ? (String(state.config?.cf?.workerToken || '').trim() || '<AUTH_TOKEN>') : '<AUTH_TOKEN>';
          copyText(found.curlTpl.replace(/__TOKEN__/g, tok));
          toast(L(withTok ? '已复制带密钥的 cURL 命令' : '已复制示例 cURL 命令', 'cURL command copied!'), { type: 'success' });
        }
        break;
      }
      case 'cf-mail-copy-code':
        if (element.dataset.code) {
          copyText(element.dataset.code);
          toast(L(`验证码 ${element.dataset.code} 已复制`, 'OTP code copied'), { type: 'success' });
        }
        break;
      case 'cf-mail-save-notion':
        saveMailMessageToNotion(element.dataset.id || '');
        break;
      case 'open-version-manager':
        openVersionManager();
        break;
      case 'version-check-now':
        checkScriptVersion({ silent: false });
        break;
      case 'version-install-update':
        triggerUnifiedMultiTabUpgrade(element.dataset.url || '');
        break;
      case 'version-open-code':
        if (element.dataset.url) openExternal(element.dataset.url);
        break;
      case 'version-copy-url':
        if (element.dataset.url) {
          copyText(element.dataset.url);
          toast(L('链接已复制到剪贴板', 'URL copied'), { type: 'success' });
        }
        break;
      case 'version-copy-code':
        copyLatestCloudScriptCode();
        break;
      case 'toggle-cf-mail-poll': {
        const nextPoll = state.config.cf?.mailAutoPoll === false;
        saveConfig({ cf: Object.assign({}, state.config.cf, { mailAutoPoll: nextPoll }) });
        startTempMailAutoPoll();
        if (!updateSwitchInPlace(element, nextPoll)) refreshSettingsView();
        break;
      }
      case 'toggle-cf-mail-autofill': {
        const nextAuto = state.config.cf?.mailAutoFillFlow === false;
        saveConfig({ cf: Object.assign({}, state.config.cf, { mailAutoFillFlow: nextAuto }) });
        if (!nextAuto && typeof hideMailAutofillPill === 'function') hideMailAutofillPill();
        if (!updateSwitchInPlace(element, nextAuto)) refreshSettingsView();
        break;
      }
      case 'cf-mail-set-typed-default': {
        const domInput = ui.subview?.querySelector('.cf-mail-domain-input');
        if (setDefaultMailDomain(domInput?.value || '')) {
          refreshSettingsView();
        } else {
          domInput?.focus();
        }
        break;
      }
      case 'cf-mail-save-default-domain': {
        const domInput = ui.subview?.querySelector('.cf-default-domain-input');
        if (setDefaultMailDomain(domInput?.value || '')) {
          refreshSettingsView();
        } else {
          domInput?.focus();
        }
        break;
      }
      case 'cf-mail-switch-default-domain': {
        const targetDom = element.dataset.domain || '';
        if (setDefaultMailDomain(targetDom)) {
          refreshSettingsView();
        }
        break;
      }
      case 'cf-mail-remove-domain': {
        const targetDom = element.dataset.domain || '';
        removeSavedMailDomain(targetDom);
        refreshSettingsView();
        break;
      }
      case 'cf-mail-auto-flow':
        if (state.panelOpen && !state.config.panelPinned) closePanel();
        startAutoOtpFillFlow({ reuseCurrent: false });
        break;
      case 'auto-otp-fill-new':
        startAutoOtpFillFlow({ reuseCurrent: false, targetInput: activeEmailInputEl });
        break;
      case 'auto-otp-fill-current':
        startAutoOtpFillFlow({ reuseCurrent: true, targetInput: activeEmailInputEl });
        break;
      case 'dismiss-mail-autofill-pill':
        dismissedEmailInputEl = activeEmailInputEl;
        hideMailAutofillPill();
        break;
      case 'otp-flow-refill':
        if (state.otpFlow?.code) {
          copyText(state.otpFlow.code);
          const r = fillOtpCodeIntoPage(state.otpFlow.code, lastFilledEmailInput);
          if (r.filled) {
            state.otpFlow.filledCode = true;
            state.otpFlow.statusText = L('✓ 验证码已重新填入并复制！', '✓ OTP re-filled & copied!');
            renderOtpFlowBar();
          } else {
            toast(L(`验证码 ${state.otpFlow.code} 已复制`, 'OTP copied!'), { type: 'success' });
          }
        }
        break;
      case 'otp-flow-activate-link':
        if (state.otpFlow?.verifyUrl) activateMagicVerifyUrl(state.otpFlow.verifyUrl, { silent: false });
        break;
      case 'otp-flow-open-link':
        if (state.otpFlow?.verifyUrl) openExternal(state.otpFlow.verifyUrl);
        break;
      case 'otp-flow-stop':
        stopAutoOtpFillFlow();
        break;
      case 'open-reminder-dialog':
        openReminderDialog('composer');
        break;
      case 'open-edit-reminder':
        openReminderDialog('edit');
        break;
      case 'pick-reminder-preset': {
        const { ts } = computePresetReminder(element.dataset.preset || '30m');
        if (ts && ui.dialogCard) {
          const dtInput = ui.dialogCard.querySelector('.reminder-custom-dt');
          if (dtInput) dtInput.value = toLocalDatetimeInputValue(ts);
          ui.dialogCard.querySelectorAll('[data-action="pick-reminder-preset"]').forEach((btn) => {
            btn.classList.toggle('active', btn === element);
          });
        }
        break;
      }
      case 'clear-composer-reminder':
        state.composer.reminderAt = 0;
        state.composer.reminderLabel = '';
        closeDialog();
        renderComposer();
        break;
      case 'toggle-cf-digest': {
        const draftPatch = collectCFCronFormPatch() || state.config.cf;
        const nextEnabled = !draftPatch.digestEnabled;
        const updatedCf = Object.assign({}, draftPatch, { digestEnabled: nextEnabled });
        saveConfig({ cf: updatedCf });
        refreshSettingsView();
        if (cfWorkerReady()) {
          syncDigestConfigToWorker(updatedCf, { silent: true })
            .then(() => toast(nextEnabled ? L('已开启每日知识日报自动推送', 'Daily digest enabled') : L('已关闭每日知识日报推送', 'Daily digest disabled'), { type: 'success' }))
            .catch((err) => toast(err.message, { type: 'error' }));
        }
        break;
      }
      case 'toggle-cf-ch': {
        const chKey = element.dataset.ch;
        if (!chKey) break;
        const draftPatch = collectCFCronFormPatch() || state.config.cf;
        draftPatch.notifyChannels = Object.assign({}, draftPatch.notifyChannels, {
          [chKey]: !draftPatch.notifyChannels?.[chKey]
        });
        saveConfig({ cf: draftPatch });
        refreshSettingsView();
        break;
      }
      case 'save-cf-cron': {
        const draftPatch = collectCFCronFormPatch();
        if (draftPatch) saveConfig({ cf: draftPatch });
        refreshSettingsView();
        syncDigestConfigToWorker(draftPatch)
          .then((ok) => {
            if (ok) toast(L('提醒与日报配置已同步至 Cloudflare 云端', 'Synced reminder & digest settings to CF'), { type: 'success' });
          })
          .catch((err) => toast(err.message, { type: 'error' }));
        break;
      }
      case 'test-cf-notify': {
        const draftPatch = collectCFCronFormPatch();
        if (draftPatch) saveConfig({ cf: draftPatch });
        cfWorkerRequest('POST', '/api/notify/test', { channels: (draftPatch || state.config.cf)?.notifyChannels || {} })
          .then((res) => toast(L(`测试推送已发出：${(res.sent || []).join(', ')}`, 'Test notification sent!'), { type: 'success' }))
          .catch((err) => toast(err.message, { type: 'error' }));
        break;
      }
      case 'cf-digest-run-now': {
        const draftPatch = collectCFCronFormPatch();
        if (draftPatch) saveConfig({ cf: draftPatch });
        triggerDigestRunNow();
        break;
      }
      case 'cf-sync-push':
        pushEncryptedConfigToCloud();
        break;
      case 'cf-sync-pull':
        pullEncryptedConfigFromCloud();
        break;
      case 'open-share-dialog':
        if (state.edit?.record) openShareRecordDialog(state.edit.record);
        break;
      case 'copy-existing-share':
        if (element.dataset.url) {
          copyText(element.dataset.url);
          toast(L('分享链接已复制', 'Share link copied'), { type: 'success' });
        }
        break;
      case 'revoke-existing-share':
        revokeSingleShareLink(element.dataset.id || '', element.dataset.recordId || '');
        break;
      // [#13, #16, #20, #22] Reading, Grabber & Forwarders
      case 'toggle-memory-drawer':
        state.memoryDrawerOpen = !state.memoryDrawerOpen;
        refreshPageContextBanners();
        break;
      case 'toggle-memory-wakeup': {
        const nextWakeup = state.config.memoryWakeup === false;
        saveConfig({ memoryWakeup: nextWakeup });
        if (!updateSwitchInPlace(element, nextWakeup)) refreshSettingsView();
        break;
      }
      case 'toggle-image-grab': {
        const nextGrab = state.config.imageHoverGrab === false;
        saveConfig({ imageHoverGrab: nextGrab });
        if (!nextGrab) hideImgGrabPill();
        if (!updateSwitchInPlace(element, nextGrab)) refreshSettingsView();
        break;
      }
      case 'toggle-web-highlight': {
        const nextHl = state.config.webHighlight === false;
        saveConfig({ webHighlight: nextHl });
        if (nextHl) restorePageHighlights();
        if (!updateSwitchInPlace(element, nextHl)) refreshSettingsView();
        break;
      }
      case 'set-mini-hl': {
        const col = element.dataset.color || 'yellow';
        if (col === 'off') {
          state.mini.highlightOnSave = false;
        } else {
          state.mini.highlightOnSave = true;
          state.mini.highlightColor = col;
          saveConfig({ highlightColor: col });
        }
        updateMiniUi();
        break;
      }
      case 'remove-web-hl':
        removeWebHighlightById(element.dataset.id || '');
        break;
      case 'upgrade-temp-hl':
        upgradeTemporaryHighlightToPermanent(element.dataset.id || '');
        break;
      case 'clear-page-highlights':
        clearAllPageHighlights();
        break;
      case 'change-web-hl-color': {
        const hlId = element.dataset.id || '';
        const col = element.dataset.color || 'yellow';
        if (hlId) {
          document.querySelectorAll(`mark[data-nqc-hl-id="${hlId}"]`).forEach((m) => m.setAttribute('data-nqc-hl', col));
          if (tempHighlightsMap.has(hlId)) {
            tempHighlightsMap.get(hlId).color = col;
          }
          const pk = normalizePageUrl(location.href);
          const prev = state.pageStore[pk];
          if (prev && Array.isArray(prev.highlights)) {
            state.pageStore[pk] = Object.assign({}, prev, {
              highlights: prev.highlights.map((h) => h.id === hlId ? Object.assign({}, h, { color: col }) : h),
              updatedAt: Date.now()
            });
            persistPageStore();
          }
          ui.hlPopover?.querySelectorAll('.hl-dot').forEach((d) => d.classList.toggle('active', d.dataset.color === col));
        }
        break;
      }
      case 'save-reading-bookmark':
        saveReadingProgressBookmark();
        break;
      case 'jump-reading-bookmark':
        jumpToReadingBookmark();
        break;
      case 'clear-reading-bookmark':
        clearReadingBookmark();
        break;
      case 'grab-img-notion': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) grabWebImage(targetImg, 'notion');
        break;
      }
      case 'grab-img-r2': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) grabWebImage(targetImg, 'r2');
        break;
      }
      case 'grab-img-ocr': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) ocrWebImage(targetImg);
        break;
      }
      case 'grab-img-translate': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) translateWebImage(targetImg);
        break;
      }
      case 'grab-img-analyze': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) analyzeWebImage(targetImg);
        break;
      }
      case 'grab-img-table': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) runWebImageVision(targetImg, { mode: 'table' });
        break;
      }
      case 'grab-img-latex': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) runWebImageVision(targetImg, { mode: 'latex' });
        break;
      }
      case 'grab-img-ask': {
        const targetImg = hoveredPageImg || ui.imgGrabPill?._targetImg;
        if (targetImg) askWebImage(targetImg);
        break;
      }
      case 'start-region-capture': {
        const reqMode = element.dataset.mode || 'auto';
        startRegionCapture(reqMode);
        break;
      }
      case 'recapture-region-display':
        recaptureRegionViaDisplayMedia();
        break;
      case 'img-trans-mode': {
        const nextMode = ['ocr', 'translate', 'analyze', 'table', 'latex'].includes(element.dataset.mode) ? element.dataset.mode : 'translate';
        if (nextMode !== state.imgTranslate.mode && !state.imgTranslate.busy) {
          runWebImageVision(state.imgTranslate.imgEl, {
            mode: nextMode,
            reuseImage: Boolean(state.imgTranslate.dataUrl && state.imgTranslate.file)
          });
        }
        break;
      }
      case 'close-img-trans':
        closeImgTransPopover();
        break;
      case 'img-trans-target': {
        const nextLang = element.dataset.target || 'en';
        if (nextLang !== state.imgTranslate.target && !state.imgTranslate.busy) {
          const hasImgSource = Boolean((state.imgTranslate.dataUrl && state.imgTranslate.file) || state.imgTranslate.imgEl);
          if (hasImgSource && !state.imgTranslate.missingConfig) {
            translateWebImage(state.imgTranslate.imgEl, {
              target: nextLang,
              reuseImage: Boolean(state.imgTranslate.dataUrl && state.imgTranslate.file),
              forceRefresh: true
            });
          } else {
            state.imgTranslate.target = nextLang;
            renderImgTransPopover();
          }
        }
        break;
      }
      case 'set-img-trans-default': {
        const curTarget = state.imgTranslate.target || 'en';
        saveConfig({ imgTranslateTarget: curTarget });
        renderImgTransPopover();
        if (state.view === 'ai' && state.ai?.view === 'settings') renderAISettings();
        toast(L('已设为默认翻译方向', 'Saved as default translation target'), { type: 'success' });
        break;
      }
      case 'apply-img-trans-custom-lang': {
        const customInput = ui.imgTransPopover?.querySelector('.img-trans-custom-input');
        const customVal = String(customInput?.value || '').trim();
        if (!customVal) {
          toast(L('请先输入要翻译成的目标语言', 'Enter a target language first'), { type: 'error' });
          customInput?.focus();
          break;
        }
        saveConfig({ imgTranslateTarget: 'custom', imgTranslateCustomLang: customVal });
        state.imgTranslate.target = 'custom';
        const hasImgSource = Boolean((state.imgTranslate.dataUrl && state.imgTranslate.file) || state.imgTranslate.imgEl);
        if (hasImgSource && !state.imgTranslate.missingConfig && !state.imgTranslate.busy) {
          translateWebImage(state.imgTranslate.imgEl, {
            target: 'custom',
            reuseImage: Boolean(state.imgTranslate.dataUrl && state.imgTranslate.file),
            forceRefresh: true
          });
        } else {
          renderImgTransPopover();
          toast(L(`已设为默认译向：${customVal}`, `Saved default target: ${customVal}`), { type: 'success' });
        }
        break;
      }
      case 'open-img-trans-lang-settings':
        closeImgTransPopover();
        openAISettings('tools');
        requestAnimationFrame(() => {
          const el = ui.subview?.querySelector('.ai-img-trans-target-select');
          el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        });
        break;
      case 'save-ai-img-trans-custom-lang': {
        const customInput = ui.subview?.querySelector('.ai-img-trans-custom-input');
        const customVal = String(customInput?.value || '').trim();
        if (!customVal) {
          toast(L('请输入自定义目标语言名称', 'Enter a custom target language'), { type: 'error' });
          customInput?.focus();
          break;
        }
        saveConfig({ imgTranslateTarget: 'custom', imgTranslateCustomLang: customVal });
        state.imgTranslate.target = 'custom';
        renderAISettings();
        toast(L(`默认目标语言已保存为：${customVal}`, `Default target saved: ${customVal}`), { type: 'success' });
        break;
      }
      case 'toggle-img-trans-ocr':
        state.imgTranslate.showOcr = !state.imgTranslate.showOcr;
        renderImgTransPopover();
        break;
      case 'copy-img-trans': {
        const m = state.imgTranslate.mode;
        const outText = m === 'ocr'
          ? state.imgTranslate.ocrText
          : m === 'table'
            ? state.imgTranslate.tableMarkdown
            : m === 'latex'
              ? state.imgTranslate.latexText
              : m === 'analyze'
                ? state.imgTranslate.analysisText
                : state.imgTranslate.translatedText;
        if (outText) {
          copyText(outText);
          const msg = m === 'ocr'
            ? L('提取的文字已复制', 'Extracted text copied')
            : m === 'table'
              ? L('Markdown 表格已复制', 'Markdown table copied!')
              : m === 'latex'
                ? L('LaTeX 公式已复制', 'LaTeX formula copied!')
                : m === 'analyze'
                  ? L('图片解析总结已复制', 'Image analysis copied')
                  : L('图片译文已复制', 'Image translation copied');
          toast(msg, { type: 'success' });
        }
        break;
      }
      case 'copy-img-table-tsv': {
        if (state.imgTranslate.tableMarkdown) {
          copyText(markdownTableToTsv(state.imgTranslate.tableMarkdown));
          toast(L('已复制 TSV 格式，可直接粘贴到 Excel / 飞书表格！', 'Copied TSV — paste directly into Excel or Sheets!'), { type: 'success' });
        }
        break;
      }
      case 'copy-img-latex-block': {
        if (state.imgTranslate.latexText) {
          copyText(`$$\n${state.imgTranslate.latexText}\n$$`);
          toast(L('块级公式 $$...$$ 已复制！', 'Copied $$...$$ block!'), { type: 'success' });
        }
        break;
      }
      case 'copy-img-trans-ocr':
        if (state.imgTranslate.ocrText) {
          copyText(state.imgTranslate.ocrText);
          toast(L('图片识别原文已复制', 'OCR source text copied'), { type: 'success' });
        }
        break;
      case 'save-img-trans-notion':
        saveTranslatedImageToNotion();
        break;
      case 'ask-img-trans-ai':
        askAIAboutTranslatedImage();
        break;
      case 'retry-img-trans':
        runWebImageVision(state.imgTranslate.imgEl, {
          mode: state.imgTranslate.mode,
          target: state.imgTranslate.target,
          reuseImage: Boolean(state.imgTranslate.dataUrl && state.imgTranslate.file),
          forceRefresh: true
        });
        break;
      case 'img-trans-open-cf':
        closeImgTransPopover();
        if (!state.panelOpen) openPanel('tools', { allowDisconnected: true });
        openCFSettingsPage('cf-core');
        break;
      case 'img-trans-open-settings':
        closeImgTransPopover();
        openAISettings('chat');
        break;
      case 'toggle-fwd-switch': {
        const k = element.dataset.key;
        if (!k) break;
        const nextFwd = collectForwardersFormPatch();
        nextFwd[k] = !nextFwd[k];
        saveConfig({ forwarders: nextFwd });
        refreshSettingsView();
        break;
      }
      case 'save-forwarders': {
        const nextFwd = collectForwardersFormPatch();
        saveConfig({ forwarders: nextFwd });
        refreshSettingsView();
        toast(L('联动转发配置已保存', 'Forwarder settings saved'), { type: 'success' });
        break;
      }
      case 'test-forwarder': {
        const ch = element.dataset.channel || '';
        const nextFwd = collectForwardersFormPatch();
        saveConfig({ forwarders: nextFwd });
        const sample = {
          title: 'NCF 转发测试',
          content: '这是一条来自「NCF · Notion × Cloudflare」的多端联动连通测试消息。',
          sourceUrl: location.href,
          tags: ['测试']
        };
        dispatchForwardersForRecord(sample, { onlyChannel: ch, overrideFwd: nextFwd })
          .then((res) => {
            if (res.errList.length) toast(res.errList[0], { type: 'error' });
            else toast(L(`${res.okList.join(', ')} 测试发送成功！`, 'Test forwarded!'), { type: 'success' });
          })
          .catch((err) => toast(err.message, { type: 'error' }));
        break;
      }
      case 'forward-current-record':
        if (state.edit?.record) {
          const recToFwd = Object.assign({}, state.edit.record, {
            content: state.edit.text,
            tags: parseTags(state.edit.tags)
          });
          dispatchForwardersForRecord(recToFwd)
            .then((res) => {
              if (res.okList.length) {
                toast(L(`已转发至：${res.okList.join(' / ')}`, `Forwarded to ${res.okList.join(', ')}`), { type: 'success' });
              }
              if (res.errList.length) {
                toast(res.errList[0], { type: 'error' });
              }
            })
            .catch((err) => toast(err.message, { type: 'error' }));
        }
        break;
      case 'inline-translate-anki':
        if (state.selectionTranslate.source && state.selectionTranslate.text) {
          sendToAnkiConnect(
            state.selectionTranslate.source,
            `${state.selectionTranslate.text}\n\n来源：${location.href}`,
            ['划词翻译']
          )
            .then(() => toast(L('已制卡并添加到桌面 Anki！', 'Card added to Anki!'), { type: 'success' }))
            .catch((err) => toast(err.message, { type: 'error' }));
        }
        break;
      case 'ai-translate-anki':
        if (state.ai.source && state.ai.translation.text) {
          sendToAnkiConnect(
            state.ai.source,
            `${state.ai.translation.text}\n\n来源：${location.href}`,
            ['AI翻译']
          )
            .then(() => toast(L('已制卡并添加到桌面 Anki！', 'Card added to Anki!'), { type: 'success' }))
            .catch((err) => toast(err.message, { type: 'error' }));
        }
        break;
      // Selection Pill Quick Actions & "工具" Tab Actions
      case 'schedule-selection-push': {
        const selText = state.selection?.text || window.getSelection()?.toString().trim() || '';
        openScheduledPushDialog({ text: selText, source: currentPageSource() });
        break;
      }
      case 'select-push-preset': {
        const presetId = element.dataset.preset || '30m';
        const { ts } = computePresetReminder(presetId);
        if (ts && ui.dialogCard) {
          const dtInput = ui.dialogCard.querySelector('.push-custom-dt');
          if (dtInput) dtInput.value = toLocalDatetimeInputValue(ts);
          ui.dialogCard.querySelectorAll('.push-preset-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.preset === presetId);
          });
        }
        break;
      }
      case 'push-open-channel-settings': {
        closeDialog();
        const targetPage = cfWorkerReady() ? 'cf-cron' : 'cf-core';
        if (!state.panelOpen) openPanel('capture', { allowDisconnected: true });
        openCFSettingsPage(targetPage);
        break;
      }
      case 'push-send-immediately':
        submitScheduledPushFromDialog(true).catch((err) => {
          toast(err.message || L('推送失败', 'Push failed'), { type: 'error' });
        });
        break;
      case 'cancel-cf-reminder':
        cancelCFReminder(element.dataset.id || '');
        break;
      case 'quick-highlight-selection': {
        openHighlightChoiceDialog();
        break;
      }
      case 'pick-hl-dialog-color': {
        const col = element.dataset.color || 'yellow';
        if (state.dialog?.hlContext) {
          state.dialog.hlContext.color = col;
        }
        saveConfig({ highlightColor: col });
        ui.dialogCard?.querySelectorAll('[data-action="pick-hl-dialog-color"]').forEach((dot) => {
          dot.classList.toggle('active', dot.dataset.color === col);
        });
        break;
      }
      case 'apply-highlight-mode': {
        const isTemp = element.dataset.persistence === 'temporary';
        const ctx = state.dialog?.hlContext || {};
        const color = ctx.color || state.config.highlightColor || 'yellow';
        if (!isTemp) {
          state.config.webHighlight = true;
          state.mini.highlightOnSave = true;
        }
        const hl = recordWebHighlightFromSelection({
          exactText: ctx.exactText || state.selection?.text || '',
          range: ctx.range || null,
          color,
          temporary: isTemp,
          note: ''
        });
        closeDialog();
        try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) {}
        if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
        if (hl) {
          toast(
            isTemp
              ? L('已添加临时高亮标记（刷新或重开网页后自动清除）', 'Added temporary highlight (clears on reload)')
              : L('已添加永久高亮标记（重开网页自动恢复，不会清除）', 'Added permanent highlight (persists across reloads)'),
            { type: 'success' }
          );
        }
        break;
      }
      case 'open-tools-from-pill': {
        const savedSel = state.selection;
        openPanel('tools', { allowDisconnected: true });
        if (savedSel) state.selection = savedSel;
        renderToolsPane();
        break;
      }
      case 'tools-save-cf-quick': {
        let workerUrl = String(ui.toolsPane?.querySelector('.tools-cf-url')?.value || '').trim();
        let workerToken = String(ui.toolsPane?.querySelector('.tools-cf-token')?.value || '').trim();
        const parsedQuick = parseCFQuickConnectString(workerUrl) || parseCFQuickConnectString(workerToken);
        if (parsedQuick) {
          workerUrl = parsedQuick.workerUrl;
          workerToken = parsedQuick.workerToken;
        }
        if (!workerUrl || !workerToken) {
          toast(L('请填写 Worker 地址与访问密钥（或直接粘贴 ncf:// 一键连接口令）', 'Enter Worker URL and AUTH_TOKEN'), { type: 'error' });
          break;
        }
        (async () => {
          const pingRes = await cfWorkerRequest('GET', '/api/ping', undefined, { workerUrl, workerToken }).catch(() => null);
          const r2Enabled = Boolean(pingRes?.capabilities?.r2 || state.config.cf?.r2Enabled);
          const serverMailDomain = String(pingRes?.capabilities?.mailDomain || '').trim();
          const cfPatch = Object.assign({}, state.config.cf, {
            workerUrl,
            workerToken,
            r2Enabled,
            ...(serverMailDomain && !state.config.cf?.mailDomain ? { mailDomain: serverMailDomain } : {})
          });
          saveConfig({ cf: cfPatch, configUpdatedAt: Date.now() }, { fromCloudSync: true });
          renderToolsPane();
          if (state.config.token && typeof syncCFConfigToNotion === 'function') {
            syncCFConfigToNotion({ workerUrl, workerToken, silent: true });
          }
          await pullAndMergeAutoCloudSettings({ workerUrl, workerToken, onConnect: true, silent: false });
          if (pingRes?.capabilities && !pingRes.capabilities.r2 && state.config.cf?.r2Enabled && !state.config.cf?.r2PublicBase) {
            saveConfig({ cf: Object.assign({}, state.config.cf, { r2Enabled: false }) }, { fromCloudSync: true });
          }
          if (state.config.token && typeof syncCFConfigToNotion === 'function') {
            syncCFConfigToNotion({ workerUrl, workerToken, silent: true });
          }
          renderToolsPane();
          toast(L('Cloudflare 云端工具已启用，并已同步备份至 Notion！', 'Cloudflare Companion enabled & backed up to Notion!'), { type: 'success' });
        })();
        break;
      }
      case 'tools-pick-r2-file':
        ui.toolsPane?.querySelector('.tools-r2-file-input')?.click();
        break;
      case 'tools-pick-drop-file':
        ui.toolsPane?.querySelector('.tools-drop-file-input')?.click();
        break;
      case 'drop-pick-file':
        ui.subview?.querySelector('.drop-page-file-input')?.click();
        break;
      case 'drop-send-text-dialog':
        openDropTextDialog();
        break;
      case 'drop-refresh-list':
        loadCFDropItems({ silent: false });
        break;
      case 'drop-toggle-burn':
        state.cfRuntime.dropBurn = !state.cfRuntime.dropBurn;
        refreshSettingsView();
        break;
      case 'drop-set-ttl':
        state.cfRuntime.dropTtl = Number(element.dataset.ttl ?? 86400);
        refreshSettingsView();
        break;
      case 'drop-show-qr': {
        const dropIt = (state.cfRuntime.dropItems || []).find((x) => x.id === element.dataset.id);
        if (dropIt) openDropQrDialog(dropIt);
        break;
      }
      case 'drop-copy-url':
        if (element.dataset.url) {
          copyText(element.dataset.url);
          toast(L('空投下载短链已复制！', 'Airdrop link copied!'), { type: 'success' });
        }
        break;
      case 'drop-delete-item':
        confirmDeleteCFDropItem(element.dataset.id || '');
        break;
      case 'r2-pick-upload':
        ui.subview?.querySelector('.r2-gallery-file-input')?.click();
        break;
      case 'r2-refresh-list':
        loadR2GalleryItems({ silent: false });
        break;
      case 'r2-set-layout': {
        const nextLayout = ['grid-2', 'grid-3', 'list'].includes(element.dataset.layout) ? element.dataset.layout : 'grid-2';
        saveConfig({ cf: Object.assign({}, state.config.cf, { r2Layout: nextLayout }) });
        refreshSettingsView();
        break;
      }
      case 'r2-toggle-webp': {
        const nextWebp = state.config.cf?.r2CompressWebp === false;
        saveConfig({ cf: Object.assign({}, state.config.cf, { r2CompressWebp: nextWebp }) });
        refreshSettingsView();
        toast(nextWebp ? L('已开启 R2 上传前 WebP 智能瘦身', 'Enabled WebP smart compression') : L('已关闭 WebP 压缩（保持原始格式上传）', 'Disabled WebP compression'), { type: 'success' });
        break;
      }
      case 'r2-preview-img':
        previewR2GalleryImage(element.dataset.key || '');
        break;
      case 'r2-copy-md': {
        const it = (state.cfRuntime.r2Items || []).find((x) => x.key === element.dataset.key);
        if (it?.markdown) {
          copyText(it.markdown);
          toast(L(`已复制 Markdown：${it.name}`, 'Markdown copied!'), { type: 'success' });
        }
        break;
      }
      case 'r2-copy-url': {
        const it = (state.cfRuntime.r2Items || []).find((x) => x.key === element.dataset.key);
        if (it?.url) {
          copyText(it.url);
          toast(L('已复制图片直链 URL', 'Image URL copied!'), { type: 'success' });
        }
        break;
      }
      case 'r2-edit-name':
        openRenameR2ItemDialog(element.dataset.key || '');
        break;
      case 'r2-delete-item':
        confirmDeleteR2Item(element.dataset.key || '');
        break;
      case 'copy-last-r2-md':
        if (state.cfRuntime.lastR2Markdown) {
          copyText(state.cfRuntime.lastR2Markdown);
          toast(L('Markdown 外链已复制', 'Markdown link copied'), { type: 'success' });
        }
        break;
      case 'tools-forward-selection': {
        const sel = String(state.selection?.text || '').trim();
        if (!sel) break;
        dispatchForwardersForRecord({
          title: truncate(sel.split('\n')[0] || document.title || '划词摘录', 48),
          content: sel,
          sourceUrl: location.href,
          tags: ['划词转发']
        })
          .then((res) => {
            if (res.okList.length) toast(L(`已转发至：${res.okList.join(' / ')}`, `Forwarded to ${res.okList.join(', ')}`), { type: 'success' });
            if (res.errList.length) toast(res.errList[0], { type: 'error' });
          })
          .catch((err) => toast(err.message, { type: 'error' }));
        break;
      }
      case 'tools-anki-selection': {
        const sel = String(state.selection?.text || '').trim();
        if (!sel) break;
        sendToAnkiConnect(sel, `来源：${document.title || ''}\n${location.href}`, ['网页摘录'])
          .then(() => toast(L('已制卡加入 Anki！', 'Card added to Anki!'), { type: 'success' }))
          .catch((err) => toast(err.message, { type: 'error' }));
        break;
      }
      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  function bindEvents() {
    ui.root.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const actionElement = target.closest('[data-action]');
      if (actionElement) {
        event.preventDefault();
        event.stopPropagation();
        const act = actionElement.dataset.action;
        if (act !== 'toggle-more-menu' && typeof closeActionMoreMenu === 'function') {
          closeActionMoreMenu();
        }
        if (typeof hidePanelTooltip === 'function') {
          hidePanelTooltip(true);
        }
        handleAction(act, actionElement, event);
        return;
      }

      if (!target.closest('.action-more-menu') && typeof closeActionMoreMenu === 'function') {
        closeActionMoreMenu();
      }

      const recordAction = target.closest('[data-record-action]');
      if (recordAction) {
        event.preventDefault();
        event.stopPropagation();
        const recordElement = recordAction.closest('[data-record-id]');
        const record = recordElement ? findRecordById(recordElement.dataset.recordId) : null;
        if (!record) return;
        const kind = recordAction.dataset.recordAction;
        if (kind === 'open') {
          openExternal(record.url);
        } else if (kind === 'edit') {
          openEdit(record);
        } else if (kind === 'delete') {
          requestDeleteRecord(record);
        } else if (kind === 'toggle-todo') {
          toggleRecordTodo(record);
        } else if (kind === 'preview-image') {
          const cached = cachedRecordImages(record);
          if (cached.length) {
            openLightbox(cached, 0, record.title || '');
          } else {
            resolveRecordImages(record.id).then((urls) => {
              if (urls.length) openLightbox(urls, 0, record.title || '');
              else openEdit(record);
            }).catch(() => openEdit(record));
          }
        } else if (kind === 'favorite') {
          const nextFav = !recordFavoriteOf(record);
          setRecordMeta(record.id, { favorite: nextFav });
          state.records = state.records.map((item) => item.id === record.id ? Object.assign({}, item, { favorite: nextFav }) : item);
          if (Array.isArray(state.serverResults)) {
            state.serverResults = state.serverResults.map((item) => item.id === record.id ? Object.assign({}, item, { favorite: nextFav }) : item);
          }
          renderRecords();
          syncRecordMetaToNotion(record.id, { favorite: nextFav }).catch(() => {});
          toast(nextFav ? L('已收藏', 'Added to favorites') : L('已取消收藏', 'Removed from favorites'), { type: 'success' });
        }
        return;
      }

      // Allow clicking checkbox inside bulk mode without triggering openEdit
      if (target.closest('.record-select')) {
        return;
      }

      const recordElement = target.closest('.record');
      if (recordElement) {
        const record = findRecordById(recordElement.dataset.recordId);
        if (record) {
          if (state.bulkMode) {
            toggleBulkRecord(record.id);
            return;
          }
          openEdit(record);
        }
        return;
      }

      const pageOption = target.closest('.page-option');
      if (pageOption) {
        const page = state.setup.pages.find((item) => item.id === pageOption.dataset.pageId);
        if (page) {
          state.setup.selectedPage = page;
          state.setup.selectedPageTitle = titleOfPage(page) || 'Notion 页面';
          state.setup.error = '';
          renderSetup();
        }
        return;
      }

      const tab = target.closest('[data-tab]');
      if (tab) {
        switchTab(tab.dataset.tab);
        return;
      }

      const filter = target.closest('[data-filter]');
      if (filter) {
        state.filter = filter.dataset.filter;
        renderRecords();
        return;
      }

      const languageChoice = target.closest('[data-language-choice]');
      if (languageChoice) {
        setLanguage(languageChoice.dataset.languageChoice);
        return;
      }

      const blockModeChoice = target.closest('[data-block-mode]');
      if (blockModeChoice) {
        setBlockMode(blockModeChoice.dataset.blockMode);
        return;
      }

      const themeChoice = target.closest('[data-theme-choice]');
      if (themeChoice) {
        const chosenTheme = themeChoice.dataset.themeChoice;
        saveConfig({ theme: chosenTheme });
        applyTheme();
        const segGroup = themeChoice.closest('.segmented');
        if (segGroup) {
          segGroup.querySelectorAll('[data-theme-choice]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.themeChoice === chosenTheme);
          });
        } else {
          renderSettingsKeepScroll();
        }
        return;
      }
    });

    ui.typeSheet.addEventListener('click', (event) => {
      if (event.target === ui.typeSheet) {
        event.preventDefault();
        closeTypeSheet();
      }
    });

    ui.setupOverlay.addEventListener('click', (event) => {
      if (event.target === ui.setupOverlay) {
        closeSetup();
      }
    });

    ui.dialogOverlay.addEventListener('click', (event) => {
      if (event.target === ui.dialogOverlay) closeDialog();
    });

    if (ui.lightboxOverlay) {
      ui.lightboxOverlay.addEventListener('click', (event) => {
        if (event.target === ui.lightboxOverlay || event.target.classList?.contains('lightbox-stage')) {
          closeLightbox();
        }
      });
    }

    // CSP fallback: if a host page blocks external Notion S3 image URLs via img-src,
    // fetch the image via GM_xmlhttpRequest as a Blob and swap in an ObjectURL.
    ui.root.addEventListener('error', (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG') return;
      const rawSrc = img.dataset?.rawSrc;
      if (!rawSrc || img.dataset.blobTried || rawSrc.startsWith('blob:')) return;
      img.dataset.blobTried = '1';
      fetchImageBlobUrl(rawSrc).then((blobUrl) => {
        if (blobUrl && img.isConnected !== false) {
          img.src = blobUrl;
        }
      }).catch(() => {});
    }, true);

    // Paste image directly into composer, R2 Tools tab, or R2 Gallery (Cmd/Ctrl + V)
    ui.root.addEventListener('paste', (event) => {
      if (!state.panelOpen) return;
      const inGallery = state.view === 'settings' && state.settingsPage === 'cf-r2-gallery';
      const inMain = state.view === 'main' && (state.tab === 'capture' || state.tab === 'tools');
      if (!inGallery && !inMain) return;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find((item) => item.kind === 'file' && /^image\//.test(item.type || ''));
      if (!imageItem) return;
      const file = imageItem.getAsFile();
      if (!file) return;
      event.preventDefault();
      if (inGallery || state.tab === 'tools') {
        uploadDirectToolImageToR2(file).then(() => {
          if (state.view === 'settings' && state.settingsPage === 'cf-r2-gallery') refreshSettingsView();
        });
      } else {
        attachComposerImage(file, { announce: true });
      }
    });

    // Drag & drop image directly onto composer
    if (ui.composer) {
      let dragDepth = 0;
      ui.composer.addEventListener('dragenter', (event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        dragDepth += 1;
        ui.composer.classList.add('drag-over');
      });
      ui.composer.addEventListener('dragover', (event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        ui.composer.classList.add('drag-over');
      });
      ui.composer.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) ui.composer.classList.remove('drag-over');
      });
      ui.composer.addEventListener('drop', (event) => {
        dragDepth = 0;
        ui.composer.classList.remove('drag-over');
        const files = Array.from(event.dataTransfer?.files || []);
        const imageFile = files.find((item) => /^image\//.test(item.type || '')) || files[0];
        if (!imageFile) return;
        event.preventDefault();
        event.stopPropagation();
        attachComposerImage(imageFile, { announce: true });
      });
    }

    ui.orb.addEventListener('pointerdown', onOrbPointerDown);
    ui.orb.addEventListener('pointermove', onOrbPointerMove);
    ui.orb.addEventListener('pointerup', onOrbPointerEnd);
    ui.orb.addEventListener('pointercancel', onOrbPointerEnd);
    ui.orb.addEventListener('click', onOrbClick);
    ui.orb.addEventListener('pointerenter', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      state.orb.hovered = true;
      if (!state.orb.dragging) applyOrbPosition();
      scheduleOrbTooltip(true);
    });
    ui.orb.addEventListener('pointerleave', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      state.orb.hovered = false;
      scheduleOrbTooltip(false);
    });
    if (ui.orbTooltip) {
      ui.orbTooltip.addEventListener('pointerenter', (event) => {
        if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
        state.orb.menuHovered = true;
        clearTimeout(orbTooltipTimer);
        if (!state.orb.dragging) applyOrbPosition();
      });
      ui.orbTooltip.addEventListener('pointerleave', (event) => {
        if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
        state.orb.menuHovered = false;
        scheduleOrbTooltip(false);
      });
      ui.orbTooltip.addEventListener('focusin', () => {
        state.orb.menuFocused = true;
        clearTimeout(orbTooltipTimer);
        if (!state.orb.dragging) applyOrbPosition();
      });
      ui.orbTooltip.addEventListener('focusout', (event) => {
        const nextTarget = event.relatedTarget;
        if (nextTarget && (nextTarget === ui.orb || ui.orbTooltip.contains(nextTarget))) {
          return;
        }
        requestAnimationFrame(() => {
          const active = ui.shadow?.activeElement;
          if (active && (active === ui.orb || ui.orbTooltip?.contains(active))) return;
          state.orb.menuFocused = false;
          applyOrbPosition();
          scheduleOrbTooltip(false);
        });
      });
    }
    ui.orb.addEventListener('focus', () => {
      state.orb.focused = orbHasKeyboardFocus();
      applyOrbPosition();
      if (state.orb.focused && state.config.showOrb && !state.panelOpen && !state.orb.dragging && !state.orb.pointerDown) {
        clearTimeout(orbTooltipTimer);
        positionOrbTooltip(true);
      } else {
        scheduleOrbTooltip(true);
      }
    });
    ui.orb.addEventListener('blur', (event) => {
      state.orb.focused = false;
      const nextTarget = event.relatedTarget;
      if (nextTarget && ui.orbTooltip?.contains(nextTarget)) {
        state.orb.menuFocused = true;
        clearTimeout(orbTooltipTimer);
        applyOrbPosition();
        return;
      }
      requestAnimationFrame(() => {
        const active = ui.shadow?.activeElement;
        if (active && ui.orbTooltip?.contains(active)) {
          state.orb.menuFocused = true;
          clearTimeout(orbTooltipTimer);
          applyOrbPosition();
          return;
        }
        applyOrbPosition();
        scheduleOrbTooltip(false);
      });
    });

    if (ui.subview) {
      let draggingOrbIdx = -1;
      ui.subview.addEventListener('dragstart', (event) => {
        const row = event.target instanceof Element ? event.target.closest('.orb-action-row') : null;
        if (!row) return;
        draggingOrbIdx = Number(row.dataset.orbIndex);
        row.classList.add('dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          try { event.dataTransfer.setData('text/plain', String(draggingOrbIdx)); } catch (_) {}
        }
      });
      ui.subview.addEventListener('dragover', (event) => {
        if (draggingOrbIdx < 0) return;
        const row = event.target instanceof Element ? event.target.closest('.orb-action-row') : null;
        if (!row) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        ui.subview.querySelectorAll('.orb-action-row.drag-over').forEach((el) => {
          if (el !== row) el.classList.remove('drag-over');
        });
        row.classList.add('drag-over');
      });
      ui.subview.addEventListener('dragleave', (event) => {
        const row = event.target instanceof Element ? event.target.closest('.orb-action-row') : null;
        if (row && !row.contains(event.relatedTarget)) {
          row.classList.remove('drag-over');
        }
      });
      ui.subview.addEventListener('drop', (event) => {
        if (draggingOrbIdx < 0) return;
        const row = event.target instanceof Element ? event.target.closest('.orb-action-row') : null;
        if (!row) return;
        event.preventDefault();
        const toIdx = Number(row.dataset.orbIndex);
        const fromIdx = draggingOrbIdx;
        draggingOrbIdx = -1;
        ui.subview.querySelectorAll('.orb-action-row').forEach((el) => el.classList.remove('dragging', 'drag-over'));
        if (Number.isInteger(fromIdx) && Number.isInteger(toIdx) && fromIdx !== toIdx) {
          reorderOrbQuickActions(fromIdx, toIdx);
        }
      });
      ui.subview.addEventListener('dragend', () => {
        draggingOrbIdx = -1;
        ui.subview.querySelectorAll('.orb-action-row').forEach((el) => el.classList.remove('dragging', 'drag-over'));
      });
    }

    ui.panel.addEventListener('pointerdown', onPanelHeadPointerDown);
    ui.panel.addEventListener('pointermove', onPanelHeadPointerMove);
    ui.panel.addEventListener('pointerup', onPanelHeadPointerEnd);
    ui.panel.addEventListener('pointercancel', onPanelHeadPointerEnd);
    ui.panel.addEventListener('pointerover', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      const tipTarget = typeof resolvePanelTipTarget === 'function' ? resolvePanelTipTarget(event.target) : null;
      if (tipTarget) showPanelTooltip(tipTarget);
    });
    ui.panel.addEventListener('pointerout', (event) => {
      if (event.pointerType && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
      const fromTarget = typeof resolvePanelTipTarget === 'function' ? resolvePanelTipTarget(event.target) : null;
      if (!fromTarget) return;
      const toTarget = typeof resolvePanelTipTarget === 'function' ? resolvePanelTipTarget(event.relatedTarget) : null;
      if (toTarget === fromTarget) return;
      if (toTarget) showPanelTooltip(toTarget);
      else hidePanelTooltip(false);
    });
    ui.panel.addEventListener('pointerleave', () => {
      if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    });
    ui.panel.addEventListener('pointerdown', () => {
      if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    });
    ui.panel.addEventListener('focusin', (event) => {
      const tipTarget = typeof resolvePanelTipTarget === 'function' ? resolvePanelTipTarget(event.target) : null;
      if (tipTarget && tipTarget.matches(':focus-visible')) showPanelTooltip(tipTarget);
    });
    ui.panel.addEventListener('focusout', () => {
      if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    });
    ui.panel.addEventListener('scroll', () => {
      if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
      if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    }, true);

    if (ui.selectPill) {
      let pillDrag = null;
      ui.selectPill.addEventListener('pointerdown', (event) => {
        if ((event.button !== undefined && event.button !== 0) || !state.selectionTranslate.active) return;
        const t = event.target instanceof Element ? event.target : null;
        if (!t || !t.closest('.select-translation-head') || t.closest('button')) return;
        const box = ui.selectPill.getBoundingClientRect();
        pillDrag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          origLeft: parseFloat(ui.selectPill.style.left) || box.left || 40,
          origTop: parseFloat(ui.selectPill.style.top) || box.top || 80
        };
        try { ui.selectPill.setPointerCapture?.(event.pointerId); } catch (_) {}
      });
      ui.selectPill.addEventListener('pointermove', (event) => {
        if (!pillDrag || event.pointerId !== pillDrag.pointerId) return;
        state.selectionTranslate.draggedPos = {
          left: pillDrag.origLeft + (event.clientX - pillDrag.startX),
          top: pillDrag.origTop + (event.clientY - pillDrag.startY)
        };
        positionSelectionPill(null);
      });
      const endPillDrag = (event) => {
        if (!pillDrag || (event?.pointerId != null && event.pointerId !== pillDrag.pointerId)) return;
        try { ui.selectPill.releasePointerCapture?.(pillDrag.pointerId); } catch (_) {}
        pillDrag = null;
      };
      ui.selectPill.addEventListener('pointerup', endPillDrag);
      ui.selectPill.addEventListener('pointercancel', endPillDrag);
    }

    ui.root.addEventListener('input', onInput);
    ui.root.addEventListener('change', onChange);
    ui.root.addEventListener('keydown', onRootKeyDown);

    document.addEventListener('keydown', onGlobalKeyDown, sigOpt({ capture: true }));
    window.addEventListener('online', () => flushQueue().catch(() => {}), sigOpt());
    const flushDrafts = () => {
      saveDraftNow('composer');
      if (state.edit) saveDraftNow('edit');
    };
    window.addEventListener('pagehide', flushDrafts, sigOpt());
    window.addEventListener('beforeunload', flushDrafts, sigOpt());
    document.addEventListener('pointerdown', onDocumentPointerDown, sigOpt({ capture: true, passive: true }));
    document.addEventListener('pointerup', onDocumentPointerUp, sigOpt({ capture: true, passive: true }));
    document.addEventListener('pointercancel', settleSelectionPointer, sigOpt({ capture: true, passive: true }));
    window.addEventListener('blur', settleSelectionPointer, sigOpt({ passive: true }));
    document.addEventListener('keyup', onDocumentKeyUp, sigOpt({ capture: true }));
    document.addEventListener('selectionchange', onDocumentSelectionChange, sigOpt({ capture: true, passive: true }));
    window.addEventListener('resize', onWindowResize, sigOpt({ passive: true }));
    window.addEventListener('scroll', onWindowScroll, sigOpt({ capture: true, passive: true }));

    try {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      media.addEventListener('change', () => {
        if (state.config.theme === 'auto') {
          applyTheme();
          if (state.view === 'settings') refreshSettingsView();
        }
      }, sigOpt());
    } catch (_) {}
  }

  function onInput(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target === ui.composerInput) {
      state.composer.text = target.value;
      updateComposerInputState();
      scheduleDraftSave('composer');
      return;
    }

    if (target === ui.composerTagsInput) {
      state.composer.tags = target.value;
      scheduleDraftSave('composer');
      return;
    }

    if (target === ui.miniTextarea) {
      state.mini.text = target.value;
      autoGrow(target, 82, 168);
      updateMiniUi();
      return;
    }

    if (target === ui.miniTagsInput) {
      state.mini.tags = target.value;
      return;
    }

    if (target === ui.recordsSearch) {
      state.search = target.value;
      ui.searchClear.classList.toggle('on', Boolean(state.search));
      renderRecords();
      scheduleServerSearch();
      return;
    }

    if (target.classList.contains('ai-ask-input')) {
      state.ai.question = target.value;
      autoGrow(target, 40, 118);
      return;
    }

    if (target.classList.contains('ai-source-input')) {
      state.ai.source = target.value;
      autoGrow(target, 88, 220);
      return;
    }

    if (target.classList.contains('orb-custom-label')) {
      ensureOrbCustomDraft().label = target.value;
      return;
    }

    if (target.classList.contains('orb-custom-value')) {
      ensureOrbCustomDraft().value = target.value;
      return;
    }

    // Auto-persist CF notification channel URLs / keys as user types so navigating back never loses input
    if (state.view === 'settings' && state.settingsPage === 'cf-cron' && /^cf-(ch|digest)-/.test(Array.from(target.classList).find((c) => c.startsWith('cf-')) || '')) {
      const draftPatch = collectCFCronFormPatch();
      if (draftPatch) saveConfig({ cf: draftPatch });
      return;
    }

    if (target.classList.contains('tools-cf-url') || target.classList.contains('tools-cf-token')) {
      const parsed = parseCFQuickConnectString(target.value);
      if (parsed) {
        const urlEl = ui.toolsPane?.querySelector('.tools-cf-url');
        const tokEl = ui.toolsPane?.querySelector('.tools-cf-token');
        if (urlEl) urlEl.value = parsed.workerUrl;
        if (tokEl) tokEl.value = parsed.workerToken;
        toast(L('已识别一键连接口令，点击下方「保存并启用云端工具」即可连接！', 'Parsed quick-connect string! Click Save below.'), { type: 'success' });
      }
      return;
    }

    if (state.view === 'settings' && state.settingsPage === 'cf-core' && /^cf-(worker|r2)-/.test(Array.from(target.classList).find((c) => c.startsWith('cf-')) || '')) {
      const urlEl = ui.subview?.querySelector('.cf-worker-url');
      const tokEl = ui.subview?.querySelector('.cf-worker-token');
      const parsed = parseCFQuickConnectString(target.value);
      if (parsed) {
        if (urlEl) urlEl.value = parsed.workerUrl;
        if (tokEl) tokEl.value = parsed.workerToken;
        toast(L('已识别一键连接口令，点击「保存配置」即可连接！', 'Parsed quick-connect string! Click Save.'), { type: 'success' });
      }
      return;
    }

    if (state.ai.view === 'model' && state.ai.draft && target.classList.contains('ai-field')) {
      const field = target.classList.contains('ai-field-base') ? 'baseUrl'
        : target.classList.contains('ai-field-key') ? 'apiKey'
          : target.classList.contains('ai-field-model') ? 'model'
            : target.classList.contains('ai-field-temp') ? 'temperature'
              : target.classList.contains('ai-field-prompt') ? 'systemPrompt'
                : target.classList.contains('ai-field-target') ? 'target'
                  : target.classList.contains('ai-field-youdao-key') ? 'youdaoAppKey'
                    : target.classList.contains('ai-field-youdao-secret') ? 'youdaoAppSecret'
                      : '';
      if (field) {
        state.ai.draft[field] = target.value;
        state.ai.formError = '';
        state.ai.testStatus = '';
        state.ai.testError = '';
        state.ai.testResults = [];
        target.closest('.ai-form')?.querySelectorAll('.ai-test-result').forEach((node) => node.remove());
        const block = target.closest('.ai-provider-block');
        if (block) {
          const provider = block.dataset.provider;
          const ready = provider === 'youdao'
            ? translationYoudaoReady(state.ai.draft)
            : translationModelReady(state.ai.draft);
          const attempt = provider === 'youdao'
            ? Boolean(state.ai.draft.youdaoAppKey || state.ai.draft.youdaoAppSecret)
            : Boolean(String(state.ai.draft.baseUrl || '').trim() || String(state.ai.draft.model || '').trim());
          const badge = block.querySelector('.ai-provider-state');
          if (badge) {
            badge.textContent = ready ? '已配置' : attempt ? '待完善' : '可选';
            badge.classList.toggle('on', ready);
          }
        }
      }
      return;
    }

    if (target.classList.contains('edit-area') && state.edit) {
      state.edit.text = target.value;
      scheduleDraftSave('edit');
      return;
    }

    if (target.classList.contains('edit-tags') && state.edit) {
      state.edit.tags = target.value;
      return;
    }

    if (target.classList.contains('setup-token')) {
      state.setup.token = target.value;
      return;
    }

    if (target.classList.contains('setup-page-search')) {
      state.setup.search = target.value;
      renderSetupPageList();
      return;
    }

    if (target.classList.contains('cf-mail-domain-input')) {
      const hintBar = ui.subview?.querySelector('.mail-domain-save-hint');
      const hintText = hintBar?.querySelector('.mail-domain-save-text');
      if (hintBar && hintText) {
        const typedClean = sanitizeMailDomain(target.value);
        const curDefault = sanitizeMailDomain(state.config.cf?.mailDomain);
        if (typedClean && typedClean !== curDefault) {
          hintText.textContent = L(`当前输入 @${typedClean} 与默认域名不同`, `Typed @${typedClean} differs from default`);
          hintBar.hidden = false;
        } else {
          hintBar.hidden = true;
        }
      }
      return;
    }

    if (target.classList.contains('setup-custom-input')) {
      state.setup.customPageInput = target.value;
      return;
    }

    if (target.classList.contains('setup-db-name')) {
      state.setup.databaseName = target.value;
      return;
    }

    if (target.classList.contains('dialog-page-title') && state.dialog) {
      state.dialog.titleValue = target.value;
      state.dialog.error = '';
      const error = ui.dialogCard.querySelector('.inline-error');
      if (error) error.hidden = true;
      return;
    }

    if (target.classList.contains('r2-search-input')) {
      const caret = target.selectionStart ?? target.value.length;
      state.cfRuntime.r2Search = target.value;
      refreshSettingsView();
      const nextInput = ui.subview?.querySelector('.r2-search-input');
      if (nextInput) {
        nextInput.focus({ preventScroll: true });
        try { nextInput.setSelectionRange(caret, caret); } catch (_) {}
      }
      return;
    }

    if (target.classList.contains('dialog-token') && state.dialog) {
      state.dialog.token = target.value;
      state.dialog.error = '';
    }
  }

  function onChange(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.matches('[data-record-check]')) {
      toggleBulkRecord(target.dataset.recordId);
      return;
    }

    if (target === ui.headTargetSelect || target === ui.miniTargetSelect) {
      if (target.value) switchSaveTarget(target.value);
      return;
    }

    if (target.classList.contains('composer-template')) {
      const id = target.value;
      target.value = '';
      if (id) applyTemplate(id);
      return;
    }

    if (target.classList.contains('image-file-input')) {
      const file = target.files?.[0] || null;
      target.value = '';
      if (file) attachComposerImage(file);
      return;
    }

    if (target.classList.contains('drop-modal-ttl')) {
      return;
    }

    if (target.classList.contains('drop-ttl-select')) {
      state.cfRuntime.dropTtl = Number(target.value ?? 86400);
      refreshSettingsView();
      return;
    }

    if (target.classList.contains('r2-sort-select') && !target.classList.contains('ai-img-trans-target-select') && !target.classList.contains('ai-img-trans-en-to-select') && !target.classList.contains('ai-img-trans-zh-to-select')) {
      const nextSort = target.value || 'time-desc';
      saveConfig({ cf: Object.assign({}, state.config.cf, { r2SortBy: nextSort }) });
      refreshSettingsView();
      return;
    }

    if (target.classList.contains('img-trans-more-select')) {
      const nextLang = target.value;
      if (!nextLang || state.imgTranslate.busy) return;
      if (nextLang === 'custom' && !String(state.config.imgTranslateCustomLang || '').trim()) {
        state.imgTranslate.target = 'custom';
        renderImgTransPopover();
        requestAnimationFrame(() => {
          ui.imgTransPopover?.querySelector('.img-trans-custom-input')?.focus();
        });
        return;
      }
      const hasImgSource = Boolean((state.imgTranslate.dataUrl && state.imgTranslate.file) || state.imgTranslate.imgEl);
      if (hasImgSource && !state.imgTranslate.missingConfig) {
        translateWebImage(state.imgTranslate.imgEl, {
          target: nextLang,
          reuseImage: Boolean(state.imgTranslate.dataUrl && state.imgTranslate.file),
          forceRefresh: true
        });
      } else {
        state.imgTranslate.target = nextLang;
        renderImgTransPopover();
      }
      return;
    }

    if (target.classList.contains('ai-img-trans-target-select')) {
      const nextTarget = target.value || 'en';
      saveConfig({ imgTranslateTarget: nextTarget });
      state.imgTranslate.target = nextTarget;
      renderAISettings();
      if (nextTarget === 'custom') {
        requestAnimationFrame(() => {
          ui.subview?.querySelector('.ai-img-trans-custom-input')?.focus();
        });
      } else {
        toast(L('默认翻译模式已保存', 'Default translation mode saved'), { type: 'success' });
      }
      return;
    }

    if (target.classList.contains('ai-img-trans-en-to-select')) {
      const nextEnTo = target.value || 'zh';
      saveConfig({ imgTranslateAutoEnTo: nextEnTo });
      renderAISettings();
      toast(L('英语 / 外语默认译向已保存', 'English default target saved'), { type: 'success' });
      return;
    }

    if (target.classList.contains('ai-img-trans-zh-to-select')) {
      const nextZhTo = target.value || 'en';
      saveConfig({ imgTranslateAutoZhTo: nextZhTo });
      renderAISettings();
      toast(L('中文默认译向已保存', 'Chinese default target saved'), { type: 'success' });
      return;
    }

    if (target.classList.contains('ai-cf-quick-model')) {
      const nextModel = target.value || '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
      const liveInput = ui.subview?.querySelector('.ai-ask-input');
      if (liveInput) state.ai.question = liveInput.value;
      saveConfig({ cf: Object.assign({}, state.config.cf, { aiModel: nextModel }) });
      renderAIView();
      toast(L(`已切换 Cloudflare 免费模型：${shortCFModelLabel(nextModel)}`, `Switched to ${shortCFModelLabel(nextModel)}`), { type: 'success' });
      return;
    }

    if (target.classList.contains('ai-cf-quick-translate-model')) {
      const nextModel = target.value || '@cf/meta/llama-3.1-8b-instruct-fast';
      const liveSource = ui.subview?.querySelector('.ai-source-input');
      if (liveSource) state.ai.source = liveSource.value;
      saveConfig({ cf: Object.assign({}, state.config.cf, { translateAiModel: nextModel, translateModelCustomized: true }) });
      selectionTranslationCache.clear();
      renderAIView();
      toast(L(`已切换免费翻译模型：${shortCFModelLabel(nextModel)}`, `Switched translation model to ${shortCFModelLabel(nextModel)}`), { type: 'success' });
      if (state.ai.source.trim() && !state.ai.translation.busy) {
        runTranslation({ forceRefresh: true });
      }
      return;
    }

    if (target.classList.contains('ai-cf-settings-model')) {
      const kind = target.dataset.kind === 'translate' ? 'translate' : 'general';
      const nextModel = target.value || (kind === 'translate' ? '@cf/meta/llama-3.1-8b-instruct-fast' : '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
      const cfPatch = kind === 'translate'
        ? { translateAiModel: nextModel, translateModelCustomized: true }
        : { aiModel: nextModel };
      saveConfig({ cf: Object.assign({}, state.config.cf, cfPatch) });
      if (kind === 'translate') selectionTranslationCache.clear();
      renderAISettings();
      toast(L(`已切换${kind === 'translate' ? '免费翻译' : '常规问答'}模型：${shortCFModelLabel(nextModel)}`, `Switched ${kind} model to ${shortCFModelLabel(nextModel)}`), { type: 'success' });
      return;
    }

    if (target.classList.contains('tools-drop-file-input') || target.classList.contains('drop-page-file-input')) {
      const files = Array.from(target.files || []);
      target.value = '';
      if (!files.length) return;
      (async () => {
        let cursor = 0;
        const concurrency = Math.min(3, files.length);
        const worker = async () => {
          while (cursor < files.length) {
            const file = files[cursor++];
            await uploadFileToCFDrop(file);
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      })();
      return;
    }

    if (target.classList.contains('tools-r2-file-input') || target.classList.contains('r2-gallery-file-input')) {
      const files = Array.from(target.files || []);
      target.value = '';
      if (!files.length) return;
      (async () => {
        let cursor = 0;
        const concurrency = Math.min(3, files.length);
        const worker = async () => {
          while (cursor < files.length) {
            const file = files[cursor++];
            await uploadDirectToolImageToR2(file);
          }
        };
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        if (state.view === 'settings' && state.settingsPage === 'cf-r2-gallery') {
          refreshSettingsView();
        }
      })();
      return;
    }

    if (target.classList.contains('blocklist-import-file')) {
      const file = target.files?.[0];
      target.value = '';
      importBlocklistFile(file);
      return;
    }

    if (target.classList.contains('config-import-file')) {
      const file = target.files?.[0];
      target.value = '';
      importConfigFile(file);
      return;
    }

    if (target === ui.codeLanguage) {
      state.composer.language = target.value;
      scheduleDraftSave('composer');
      return;
    }

    if (target === ui.todoCheck) {
      state.composer.checked = target.checked;
      scheduleDraftSave('composer');
      return;
    }

    if (target.classList.contains('ai-field-target') && state.ai.draft) {
      state.ai.draft.target = target.value;
      state.ai.formError = '';
      return;
    }

    if (target.classList.contains('edit-language') && state.edit) {
      state.edit.language = target.value;
      scheduleDraftSave('edit');
      return;
    }

    if (target.classList.contains('edit-todo-check') && state.edit) {
      state.edit.checked = target.checked;
      scheduleDraftSave('edit');
    }
  }

  function normalizeShortcut(value, fallback) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return fallback;
    const parts = raw.split('+').map((part) => part.trim()).filter(Boolean);
    const allowed = new Set(['mod', 'alt', 'shift', 'enter', 'space', 'escape']);
    if (!parts.length) return fallback;
    for (const part of parts) {
      if (!allowed.has(part) && !/^[a-z0-9]$/.test(part) && !/^f\d{1,2}$/.test(part)) return fallback;
    }
    return parts.join('+');
  }

  function eventShortcut(event) {
    const key = event.key;
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(key)) return '';
    const parts = [];
    if (event.metaKey || event.ctrlKey) parts.push('mod');
    if (event.altKey) parts.push('alt');
    if (event.shiftKey) parts.push('shift');
    if (key === ' ') parts.push('space');
    else if (key === 'Escape') parts.push('escape');
    else parts.push(key.toLowerCase());
    return parts.join('+');
  }

  function matchesShortcut(event, combo) {
    return Boolean(combo) && eventShortcut(event) === combo;
  }

  function formatShortcut(combo) {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
    return String(combo || '')
      .split('+')
      .map((part) => {
        if (part === 'mod') return mac ? '⌘' : 'Ctrl';
        if (part === 'alt') return mac ? '⌥' : 'Alt';
        if (part === 'shift') return '⇧';
        if (part === 'enter') return '↵';
        if (part === 'space') return 'Space';
        return part.length === 1 ? part.toUpperCase() : part;
      })
      .join(mac ? ' ' : ' + ');
  }

  function isSubmitShortcut(event) {
    return matchesShortcut(event, state.config.shortcuts?.save || 'mod+enter');
  }

  function onRootKeyDown(event) {
    if (event.target instanceof Element) {
      if (event.target.classList.contains('ai-ask-input') && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        aiSendQuestion();
        return;
      }
      if (isSubmitShortcut(event) && event.target.classList.contains('ai-source-input')) {
        event.preventDefault();
        event.stopPropagation();
        runTranslation();
        return;
      }
      if (isSubmitShortcut(event) && event.target.classList.contains('ai-field')) {
        event.preventDefault();
        event.stopPropagation();
        saveAIModel();
        return;
      }
    }

    if (isSubmitShortcut(event)) {
      if (event.target === ui.composerInput || event.target === ui.composerTagsInput) {
        event.preventDefault();
        event.stopPropagation();
        saveComposer();
        return;
      }
      if (event.target === ui.miniTextarea || event.target === ui.miniTagsInput) {
        event.preventDefault();
        event.stopPropagation();
        saveMini();
        return;
      }
      if (event.target instanceof Element && (event.target.classList.contains('edit-area') || event.target.classList.contains('edit-tags'))) {
        event.preventDefault();
        event.stopPropagation();
        saveEdit();
        return;
      }
    }

    if (event.key === 'Enter' && event.target instanceof Element) {
      if (event.target === ui.composerTagsInput) {
        event.preventDefault();
        saveComposer();
        return;
      }
      if (event.target === ui.miniTagsInput) {
        event.preventDefault();
        saveMini();
        return;
      }
      if (event.target.classList.contains('blocklist-domain-input')) {
        event.preventDefault();
        addBlockedDomain(event.target.value);
        return;
      }
      if (event.target.classList.contains('save-target-input')) {
        event.preventDefault();
        addSaveTarget(event.target.value);
        return;
      }
      if (event.target.classList.contains('setup-token')) {
        event.preventDefault();
        verifySetupToken();
        return;
      }
      if (event.target.classList.contains('setup-custom-input')) {
        event.preventDefault();
        useCustomSetupPage();
        return;
      }
      if (event.target.classList.contains('setup-db-name') && state.setup.selectedPage) {
        event.preventDefault();
        completeSetup();
        return;
      }
      if (event.target.classList.contains('dialog-page-title') && state.dialog?.type === 'new-page') {
        event.preventDefault();
        createNewPage();
        return;
      }
      if (event.target.classList.contains('dialog-token') && state.dialog?.type === 'update-token') {
        event.preventDefault();
        updateToken();
        return;
      }
      if (event.target.classList.contains('img-trans-custom-input') && !event.isComposing) {
        event.preventDefault();
        const btn = ui.imgTransPopover?.querySelector('[data-action="apply-img-trans-custom-lang"]');
        btn?.click();
        return;
      }
      if (event.target.classList.contains('ai-img-trans-custom-input') && !event.isComposing) {
        event.preventDefault();
        const btn = ui.subview?.querySelector('[data-action="save-ai-img-trans-custom-lang"]');
        btn?.click();
        return;
      }
      if (event.target.classList.contains('cf-default-domain-input') && !event.isComposing) {
        event.preventDefault();
        const btn = ui.subview?.querySelector('[data-action="cf-mail-save-default-domain"]');
        btn?.click();
        return;
      }
      if ((event.target.classList.contains('cf-mail-prefix-input') || event.target.classList.contains('cf-mail-domain-input')) && !event.isComposing) {
        event.preventDefault();
        const btn = ui.subview?.querySelector('[data-action="cf-mail-generate"]');
        btn?.click();
        return;
      }
    }

    if (event.target instanceof Element && event.target.classList.contains('record')) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const record = findRecordById(event.target.dataset.recordId);
        if (record) openEdit(record);
      }
    }
  }

  function onGlobalKeyDown(event) {
    if (state.shortcutCapture) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        state.shortcutCapture = '';
        renderSettingsKeepScroll();
        return;
      }
      const combo = eventShortcut(event);
      if (!combo) return;
      const hasModifierOrFKey = Boolean(event.metaKey || event.ctrlKey || event.altKey || /^f\d{1,2}$/i.test(event.key));
      const normalized = normalizeShortcut(combo, '');
      if (!hasModifierOrFKey || !normalized || normalized !== combo) {
        toast(
          L('请按下包含修饰键（⌘/Ctrl/Alt）加字母、数字、回车、空格或 F1–F12 的有效组合键', 'Use a modifier (⌘/Ctrl/Alt) + letter, number, Enter, Space, or F1–F12'),
          { type: 'error' }
        );
        return;
      }
      const key = state.shortcutCapture;
      state.shortcutCapture = '';
      saveConfig({ shortcuts: Object.assign({}, state.config.shortcuts, { [key]: normalized }) });
      renderComposer();
      if (typeof updateBilingualChrome === 'function') updateBilingualChrome();
      renderSettingsKeepScroll();
      toast(L(`快捷键已设为 ${formatShortcut(normalized)}`, `Shortcut set to ${formatShortcut(normalized)}`), { type: 'success' });
      return;
    }
    if (matchesShortcut(event, state.config.shortcuts?.panel || 'alt+shift+n')) {
      event.preventDefault();
      togglePanel();
      return;
    }
    if (matchesShortcut(event, state.config.shortcuts?.region || 'alt+shift+s')) {
      event.preventDefault();
      if (state.regionCapture?.active) cancelRegionCapture();
      else startRegionCapture('auto');
      return;
    }

    if (event.key === 'Tab') {
      if (ui.typeSheet.classList.contains('open')) {
        trapFocus(ui.typeSheet, event);
        return;
      }
      if (state.dialog) {
        trapFocus(ui.dialogCard, event);
        return;
      }
      if (state.setup.open) {
        trapFocus(ui.setupCard, event);
        return;
      }
    }

    if (state.lightbox?.open) {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        stepLightbox(-1);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        stepLightbox(1);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeLightbox();
        return;
      }
    }

    if (event.key === 'Escape' && state.regionCapture?.active) {
      event.preventDefault();
      cancelRegionCapture();
      return;
    }

    if (event.key === 'Escape' && state.imgTranslate?.active) {
      event.preventDefault();
      closeImgTransPopover();
      return;
    }

    if (event.key !== 'Escape') return;

    if (ui.moreMenu?.classList.contains('open')) {
      event.preventDefault();
      closeActionMoreMenu();
      return;
    }

    if (ui.typeSheet.classList.contains('open')) {
      event.preventDefault();
      closeTypeSheet();
      return;
    }
    if (state.dialog) {
      event.preventDefault();
      closeDialog();
      return;
    }
    if (state.setup.open) {
      event.preventDefault();
      closeSetup();
      return;
    }
    if (state.view === 'ai') {
      event.preventDefault();
      backFromAI();
      return;
    }
    if (ui.subview.classList.contains('open')) {
      event.preventDefault();
      if (state.view === 'settings' && state.settingsPage) {
        popSettingsPageNav();
      } else {
        closeSubView();
      }
      return;
    }
    if (state.mini.open) {
      event.preventDefault();
      closeMini();
      return;
    }
    if (state.selectionTranslate.active && ui.selectPill.classList.contains('open')) {
      event.preventDefault();
      closeSelectionTranslation();
      return;
    }
    if (ui.selectPill.classList.contains('open')) {
      event.preventDefault();
      hideSelectionPill();
      return;
    }
    if (ui.orbTooltip?.classList.contains('show')) {
      const wasMenuFocused = state.orb.menuFocused;
      event.preventDefault();
      hideOrbTooltip();
      if (wasMenuFocused) ui.orb?.focus({ preventScroll: true });
      return;
    }
    if (state.panelOpen && (!state.config.panelPinned || (event.composedPath?.() || []).includes(ui.host))) {
      event.preventDefault();
      closePanel();
    }
  }

  function onDocumentPointerDown(event) {
    const path = event.composedPath?.() || [];
    if (path.includes(ui.host)) {
      state.selectionPointerActive = true;
      state.selectionGuardUntil = Date.now() + 600;
      return;
    }
    state.selectionPointerActive = false;
    state.selectionGuardUntil = 0;
    if (event.button !== undefined && event.button !== 0) return;

    if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
    if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);

    if (state.panelOpen && state.config.autoHidePanel && !state.config.panelPinned) {
      closePanel();
    }
    if (state.mini.open) closeMini();

    // Only dismiss & clear selection if our selection pill was actually open;
    // keep active translation open when loading (`busy`) or pinned (`pinned`).
    if (ui.selectPill?.classList.contains('open')) {
      const keepActiveTranslation = state.selectionTranslate.active && (state.selectionTranslate.pinned || state.selectionTranslate.busy);
      if (!keepActiveTranslation) {
        hideSelectionPill();
        clearPageSelection();
      }
    }

    if (!state.panelOpen && !state.orb.dragging && state.orb.side) {
      state.orb.hovered = false;
      applyOrbPosition();
    }
  }

  function settleSelectionPointer() {
    if (!state.selectionPointerActive) return;
    state.selectionPointerActive = false;
    state.selectionGuardUntil = Date.now() + 400;
  }

  function onDocumentPointerUp(event) {
    settleSelectionPointer();
    const path = event.composedPath?.() || [];
    if (path.includes(ui.host)) return;
    if (event.button !== undefined && event.button !== 0) return;
    onSelectionCandidate(event);
  }

  function onDocumentKeyUp(event) {
    if (!event.shiftKey && event.key !== 'Shift') return;
    const path = event.composedPath?.() || [];
    if (path.includes(ui.host)) return;
    onSelectionCandidate(event);
  }

  function onDocumentSelectionChange() {
    if (state.selectionPointerActive || Date.now() < state.selectionGuardUntil) return;
    if (!ui.selectPill?.classList.contains('open')) return;
    if (state.selectionTranslate.active) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.toString().trim()) {
      hideSelectionPill();
    }
  }

  function onWindowResize() {
    if (!state.mounted) return;
    applyOrbPosition();
    if (state.panelOpen) positionPanel();
    if (state.mini.open) positionMini();
    if (state.imgTranslate?.active && typeof positionImgTransPopover === 'function') positionImgTransPopover();
    if (state.selectionTranslate.active && ui.selectPill?.classList.contains('open')) {
      positionSelectionPill(state.selection?.rect || null);
    } else {
      hideSelectionPill();
    }
  }

  function onWindowScroll(event) {
    const pillOpen = Boolean(ui.selectPill?.classList.contains('open'));
    const imgPillVisible = Boolean(ui.imgGrabPill && !ui.imgGrabPill.hidden);
    if (!pillOpen && !imgPillVisible) return;
    const path = event.composedPath?.() || [];
    if (path.includes(ui.host)) return;
    if (pillOpen) {
      if (state.selectionTranslate.active) {
        scheduleSelectionPillScrollFollow();
      } else {
        hideSelectionUi();
      }
    }
    if (imgPillVisible) hideImgGrabPill();
  }
