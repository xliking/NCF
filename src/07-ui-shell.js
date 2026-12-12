  // ---------------------------------------------------------------------------
  // Theme, i18n DOM observer, App Shell & Core View Renderers
  // ---------------------------------------------------------------------------

  function isMobile() {
    return window.innerWidth <= 720;
  }

  function openExternal(url) {
    const safe = safeUrl(url);
    if (!safe) return;
    try {
      if (typeof GM_openInTab === 'function') {
        GM_openInTab(safe, { active: true, insert: true });
        return;
      }
    } catch (_) {}
    window.open(safe, '_blank', 'noopener,noreferrer');
  }

  function resolveTheme() {
    if (state.config.theme === 'dark') return 'dark';
    if (state.config.theme === 'light') return 'light';
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch (_) {
      return 'light';
    }
  }

  function applyTheme() {
    state.theme = resolveTheme();
    if (!ui.root) return;
    ui.root.dataset.theme = state.theme;
    ui.root.style.colorScheme = state.theme;
  }

  const I18N_SKIP_SELECTOR = [
    'style', 'script', '[data-i18n-skip]', '[contenteditable="true"]',
    '.composer-input', '.composer-tags-input', '.mini-textarea', '.mini-tags-input',
    '.ai-ask-input', '.ai-source-input', '.edit-area', '.edit-tags',
    '.record-title', '.record-preview', '.meta-source', '.page-name', '.source-edit', '.source-name', '.ai-msg-body', '.ctx-title',
    '.ai-context-text', '.ai-result-body', '.select-translation-text', '.setup-token',
    '.setup-page-search', '.setup-custom-input', '.setup-db-name',
    '.brand-target-select', '.mini-target-select'
  ].join(',');
  const I18N_ATTR_SKIP_SELECTOR = [
    'style', 'script', '[data-i18n-skip]', '.record-title', '.record-preview',
    '.meta-source', '.ctx-title', '.ai-msg-body', '.ai-result-body', '.select-translation-text'
  ].join(',');
  const I18N_PATTERNS = [
    [/^已连接 · (.+)$/, 'Connected · $1'],
    [/^未连接 · 点击设置$/, 'Not connected · Open settings'],
    [/^(\d+) 条速记(\+)?$/, (_match, count, plus) => `${count} note${count === '1' ? '' : 's'}${plus || ''}`],
    [/^(\d+) 条匹配$/, (_match, count) => `${count} match${count === '1' ? '' : 'es'}`],
    [/^v([\d.]+) · 数据直接写入你的 Notion$/, 'v$1 · Writes directly to your Notion'],
    [/^v([\d.]+) · Notion × Cloudflare 云端工作台$/, 'v$1 · Notion × Cloudflare Workspace'],
    [/^AI 模型 \+ 有道 · 优先\s*AI 模型$/, 'AI model + Youdao · AI preferred'],
    [/^AI 模型 \+ 有道 · 优先有道$/, 'AI model + Youdao · Youdao preferred'],
    [/^有道文本翻译 · NMT$/, 'Youdao text translation · NMT'],
    [/^AI 模型 · (.+)$/, 'AI model · $1'],
    [/^有道翻译 · (.+)$/, 'Youdao · $1'],
    [/^连接正常 · (.+)$/, 'Connection OK · $1'],
    [/^页面会创建在「(.+)」下，生成后自动打开。$/, 'Created under “$1” and opened when ready.'],
    [/^「(.+)」会被移到 Notion 回收站，可以在 Notion 中恢复。$/, '“$1” will be moved to Notion Trash and can be restored there.'],
    [/^只替换连接凭证，不会新建数据库。当前速记库：(.+)$/, 'Only replaces credentials; no new database is created. Current database: $1'],
    [/^(\d+) 条速记$/, (_match, count) => `${count} note${count === '1' ? '' : 's'}`]
  ];
  let i18nObserver = null;
  let i18nBusy = false;
  let i18nTimer = 0;

  function translateI18nText(value) {
    const text = String(value || '').trim();
    if (!text) return text;
    if (EN_TEXT[text]) return EN_TEXT[text];
    for (const [pattern, replacement] of I18N_PATTERNS) {
      if (pattern.test(text)) return text.replace(pattern, replacement);
    }
    return text;
  }

  function i18nSkipped(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    return Boolean(element?.closest?.(I18N_SKIP_SELECTOR));
  }

  function localizeTextNode(node) {
    if (!node || node.nodeType !== 3 || i18nSkipped(node)) return;
    if (node.__nqcZh != null && node.nodeValue === node.__nqcEn) return;
    const original = node.nodeValue;
    const trimmed = original.trim();
    if (!trimmed) return;
    const translated = translateI18nText(trimmed);
    if (!translated || translated === trimmed) return;
    const index = original.indexOf(trimmed);
    if (index < 0) return;
    node.__nqcZh = original;
    node.__nqcEn = original.slice(0, index) + translated + original.slice(index + trimmed.length);
    node.nodeValue = node.__nqcEn;
  }

  function localizeElementAttrs(element) {
    if (!element || element.nodeType !== 1) return;
    if (element.matches?.('.record')) return;
    if (element.closest?.(I18N_ATTR_SKIP_SELECTOR)) return;
    for (const attr of ['placeholder', 'title', 'aria-label', 'alt', 'data-tip']) {
      const original = element.getAttribute(attr);
      if (!original) continue;
      if (element.__nqcZhAttrs?.[attr] != null && original === element.__nqcEnAttrs?.[attr]) continue;
      const translated = translateI18nText(original);
      if (!translated || translated === original) continue;
      if (!element.__nqcZhAttrs) element.__nqcZhAttrs = {};
      if (!element.__nqcEnAttrs) element.__nqcEnAttrs = {};
      element.__nqcZhAttrs[attr] = original;
      element.__nqcEnAttrs[attr] = translated;
      element.setAttribute(attr, translated);
    }
  }

  function localizeTreeRaw(root) {
    if (!root) return;
    if (root.nodeType === 1) localizeElementAttrs(root);
    root.querySelectorAll?.('*').forEach(localizeElementAttrs);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      localizeTextNode(node);
      node = walker.nextNode();
    }
  }

  function observeI18n() {
    if (!ui.root || state.config.language !== 'en') return;
    i18nObserver?.observe(ui.root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['placeholder', 'title', 'aria-label', 'alt', 'data-tip']
    });
  }

  function localizeTree(root) {
    if (!root || !i18nObserver || i18nBusy) return;
    i18nBusy = true;
    i18nObserver.disconnect();
    try {
      localizeTreeRaw(root);
    } finally {
      observeI18n();
      i18nBusy = false;
    }
  }

  function restoreI18nTree(root) {
    if (!root) return;
    const elements = root.nodeType === 1 ? [root, ...root.querySelectorAll('*')] : [];
    for (const element of elements) {
      if (element.__nqcZhAttrs) {
        for (const [attr, original] of Object.entries(element.__nqcZhAttrs)) {
          element.setAttribute(attr, original);
        }
      }
      delete element.__nqcZhAttrs;
      delete element.__nqcEnAttrs;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.__nqcZh != null) {
        node.nodeValue = node.__nqcZh;
        delete node.__nqcZh;
        delete node.__nqcEn;
      }
      node = walker.nextNode();
    }
  }

  function renderPinBtnHtml() {
    const pinned = Boolean(state.config?.panelPinned);
    const label = pinned
      ? L('取消固定（当前可拖动）', 'Unpin panel (draggable)')
      : L('固定面板 · 按住顶部可拖动', 'Pin panel · Drag top bar');
    return `<button class="icon-btn quiet pin-btn${pinned ? ' pinned' : ''}" type="button" data-action="toggle-panel-pin" data-tip="${escapeAttr(label)}" aria-label="${escapeAttr(label)}" aria-pressed="${pinned}">${icon('pin', 15)}</button>`;
  }

  function renderBrandTitleHtml() {
    const vInfo = state.versionInfo || {};
    const hasUpd = Boolean(vInfo.hasUpdate && vInfo.remoteVersion);
    const upAhead = Boolean(!hasUpd && vInfo.upstreamAhead && vInfo.upstreamVersion);
    const showBadge = hasUpd || upAhead;
    const badgeLabel = hasUpd
      ? L(`发现新版本 v${vInfo.remoteVersion}`, `New v${vInfo.remoteVersion}`)
      : upAhead
        ? L(`开源新版 v${vInfo.upstreamVersion}`, `Upstream v${vInfo.upstreamVersion}`)
        : L('发现新版本', 'Update');
    return `NCF <button class="brand-version-btn" data-action="open-version-manager" type="button" data-tip="${L('版本管理与在线更新', 'Version & Online Update')}" aria-label="${L('版本管理与在线更新', 'Version & Online Update')}"><span class="brand-version">v${APP.version}</span><span class="version-update-badge"${showBadge ? '' : ' hidden'}>${escapeHTML(badgeLabel)}</span></button>`;
  }

  function refreshVersionBadgeDom() {
    const brand = ui.panel?.querySelector('.brand-title');
    if (brand) {
      brand.innerHTML = renderBrandTitleHtml();
    }
  }

  function updateBilingualChrome() {
    refreshVersionBadgeDom();
    const captureTab = ui.panel?.querySelector('.tab[data-tab="capture"]');
    if (captureTab) captureTab.textContent = L('速记', 'Capture');
    if (typeof syncPanelPinUi === 'function') syncPanelPinUi();
    if (ui.orb) {
      ui.orb.title = `NCF · ${formatShortcut(state.config.shortcuts?.panel || 'alt+shift+n')}`;
    }
    const saveKbd = ui.composerKbd || ui.panel?.querySelector('.composer-foot .kbd');
    if (saveKbd) {
      saveKbd.textContent = formatShortcut(state.config.shortcuts?.save || 'mod+enter');
    }
  }

  function applyLanguageDom() {
    if (!ui.root) return;
    clearTimeout(i18nTimer);
    i18nBusy = true;
    if (i18nObserver) i18nObserver.disconnect();
    if (state.config.language === 'en') localizeTreeRaw(ui.root);
    else restoreI18nTree(ui.root);
    updateBilingualChrome();
    ui.root.setAttribute('lang', state.config.language === 'en' ? 'en' : 'zh-CN');
    if (i18nObserver) {
      observeI18n();
    }
    i18nBusy = false;
  }

  function setupI18nObserver() {
    if (!ui.host || i18nObserver) return;
    i18nObserver = new MutationObserver((mutations) => {
      if (state.config.language !== 'en' || i18nBusy) return;
      // Ignore pure streaming text updates inside .ai-msg-body to avoid full-tree walks every frame
      const allSkipped = mutations.length > 0 && mutations.every((m) => i18nSkipped(m.target));
      if (allSkipped) return;
      clearTimeout(i18nTimer);
      i18nTimer = setTimeout(() => {
        if (state.config.language === 'en' && !i18nBusy) localizeTree(ui.root);
      }, 0);
    });
    observeI18n();
  }

  function setLanguage(language) {
    const next = language === 'en' ? 'en' : 'zh';
    if (state.config.language === next) {
      return;
    }
    saveConfig({ language: next });
    renderComposer();
    if (ui.recordList) renderRecords();
    if (state.tab === 'tools' && typeof renderToolsPane === 'function') renderToolsPane();
    if (state.view === 'settings') refreshSettingsView();
    else if (state.view === 'ai') {
      if (state.ai.view === 'settings') renderAISettings();
      else if (state.ai.view === 'model') renderAIModelForm({ preserveScroll: true });
      else renderAIView();
    } else if (state.view === 'edit') {
      renderEdit();
    }
    if (state.setup.open) renderSetup();
    if (state.mini.open) updateMiniUi();
    if (state.selectionTranslate.active) renderSelectionTranslation();
    if (state.imgTranslate?.active && typeof renderImgTransPopover === 'function') renderImgTransPopover();
    if (ui.orbTooltip?.classList.contains('show')) positionOrbTooltip(true);
    applyLanguageDom();
  }

  function findAppendTarget(url = location.href) {
    const targetUrl = normalizePageUrl(url);
    if (!targetUrl) return null;
    return state.records.find((record) => record && record.sourceUrl && normalizePageUrl(record.sourceUrl) === targetUrl) || null;
  }

  function activeSaveTargets() {
    const list = Array.isArray(state.config.saveTargets) ? state.config.saveTargets.slice() : [];
    if (state.config.databaseId && !list.some((item) => item.databaseId === state.config.databaseId)) {
      list.unshift({
        databaseId: state.config.databaseId,
        name: state.config.databaseTitle || '速记收件箱',
        databaseTitle: state.config.databaseTitle || '速记收件箱'
      });
    }
    return list;
  }

  function updateCharCount() {
    if (!ui.charCount) return;
    const length = state.composer.text.length;
    ui.charCount.textContent = length ? `${length}` : '';
    ui.charCount.hidden = !length;
  }

  function typeChipHTML(type, active, action = 'select-composer-type') {
    return `
      <button class="type-chip${active ? ' active' : ''}" data-action="${action}" data-type="${type.id}" title="${escapeAttr(type.label)}">
        ${icon(type.icon, 14)}
        <span>${escapeHTML(type.short || type.label)}</span>
      </button>
    `;
  }

  function quickTypeStripHTML(activeType) {
    const active = getType(activeType);
    const quickIds = new Set(QUICK_TYPES.map((type) => type.id));
    const extra = quickIds.has(active.id) ? '' : typeChipHTML(active, true);
    return QUICK_TYPES.map((type) => typeChipHTML(type, type.id === active.id)).join('') +
      extra +
      `<button class="type-chip more" data-action="open-type-sheet" data-context="composer">${icon('plus', 13)}<span>全部</span></button>`;
  }

  function filtersHTML() {
    return FILTERS.map((filter) => `
      <button class="filter-chip${state.filter === filter.id ? ' active' : ''}" data-filter="${filter.id}">${escapeHTML(filter.label)}</button>
    `).join('');
  }

  function recordTagsOf(record) {
    const meta = metaFor(record.id);
    if (meta.tags.length) return meta.tags;
    return Array.isArray(record.tags) ? record.tags.filter(Boolean) : [];
  }

  function recordFavoriteOf(record) {
    const raw = state.meta?.[record.id];
    if (raw && typeof raw.favorite === 'boolean') return raw.favorite;
    return Boolean(record.favorite);
  }

  function filteredRecords() {
    const query = state.search.trim().toLowerCase();
    const filter = FILTERS.find((item) => item.id === state.filter) || FILTERS[0];
    const base = query && Array.isArray(state.serverResults) ? state.serverResults : state.records;
    return base.filter((record) => {
      const favorite = recordFavoriteOf(record);
      const tags = recordTagsOf(record);
      if (filter.id === 'favorite' && !favorite) return false;
      if (filter.types && !filter.types.includes(record.typeId)) return false;
      if (!query) return true;
      const haystack = `${record.title} ${record.content} ${record.sourceTitle} ${record.typeLabel} ${tags.join(' ')}`.toLowerCase();
      return haystack.includes(query);
    });
  }

  function findRecordById(recordId) {
    return state.records.find((item) => item.id === recordId) || (state.serverResults || []).find((item) => item.id === recordId) || null;
  }

  function recordPreview(record) {
    let content = String(record.content || '').replace(/\r/g, '').trim();
    if (!content) return record.sourceTitle || '';
    if (record.typeId === 'image') {
      const lines = content.split(/\n/).map((line) => line.trim()).filter(Boolean);
      if (lines.length && safeUrl(lines[0])) {
        content = lines.slice(1).join(' ').trim();
      }
      if (!content) return '';
    }
    const title = String(record.title || '').trim();
    if (content === title) return '';
    const titleStem = title.replace(/…$/, '');
    const index = titleStem ? content.indexOf(titleStem) : -1;
    if (index >= 0 && index <= 2) {
      content = content.slice(index + titleStem.length).replace(/^[\s"'“”‘’「」『』（）()，,。.、；;：:！!？?—–-]+/u, '').trim();
    } else {
      const titleLine = firstLine(content);
      if (titleLine && title && titleLine.startsWith(titleStem)) {
        content = content.split(/\r?\n/).slice(1).join(' ').trim();
      }
    }
    return content || record.sourceTitle || '';
  }

  function recordMediaSlotHTML(record) {
    if (record.typeId !== 'image') return '';
    const urls = cachedRecordImages(record);
    if (urls.length) {
      const first = urls[0];
      return `
        <div class="record-media-slot" data-media-record="${escapeAttr(record.id)}">
          <button class="record-media-btn" type="button" data-record-action="preview-image" title="${L('点击放大图片', 'Click to zoom')}" aria-label="${L('查看图片', 'View image')}">
            <img class="record-media-img" src="${escapeAttr(first)}" data-raw-src="${escapeAttr(first)}" loading="lazy" alt="" />
          </button>
        </div>
      `;
    }
    const knownEmpty = state.mediaCache?.[record.id] && state.mediaCache[record.id].expiresAt > Date.now() && !state.mediaCache[record.id].urls?.length;
    if (knownEmpty) return '';
    return `<div class="record-media-slot" data-media-record="${escapeAttr(record.id)}"><div class="skeleton record-media-skeleton"></div></div>`;
  }

  function hydrateVisibleRecordImages(records) {
    const pending = (records || []).filter((record) => {
      if (record.typeId !== 'image') return false;
      if (cachedRecordImages(record).length) return false;
      const entry = state.mediaCache?.[record.id];
      if (entry && entry.expiresAt > Date.now()) return false;
      return true;
    }).slice(0, 12);
    if (!pending.length) return;
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const record = pending[cursor++];
        const urls = await resolveRecordImages(record.id);
        const slot = ui.recordList?.querySelector(`.record-media-slot[data-media-record="${CSS.escape ? CSS.escape(record.id) : record.id}"]`);
        if (!slot) continue;
        if (urls.length) {
          const first = urls[0];
          slot.innerHTML = `
            <button class="record-media-btn" type="button" data-record-action="preview-image" title="${L('点击放大图片', 'Click to zoom')}" aria-label="${L('查看图片', 'View image')}">
              <img class="record-media-img" src="${escapeAttr(first)}" data-raw-src="${escapeAttr(first)}" loading="lazy" alt="" />
            </button>
          `;
        } else {
          slot.hidden = true;
        }
      }
    };
    Promise.all([worker(), worker()]).catch(() => {});
  }

  function recordCardHTML(record) {
    const type = getType(record.typeId);
    const preview = truncate(recordPreview(record).replace(/\s+/g, ' '), 180);
    const source = record.sourceUrl ? hostnameOf(record.sourceUrl) : '';
    const time = formatRelative(record.createdAt);
    const favorite = recordFavoriteOf(record);
    const tags = recordTagsOf(record);
    const selected = state.bulkSelected.includes(record.id);
    const isTodo = type.id === 'to_do';
    const todoDone = isTodo && Boolean(record.checked);
    const mediaHtml = recordMediaSlotHTML(record);

    const leadingControl = isTodo && !state.bulkMode
      ? `<button class="record-todo-check${todoDone ? ' checked' : ''}" data-record-action="toggle-todo" type="button" role="checkbox" aria-checked="${todoDone}" title="${todoDone ? L('标为未完成', 'Mark incomplete') : L('标为已完成', 'Mark complete')}" aria-label="${L('切换待办状态', 'Toggle to-do')}">${todoDone ? icon('check', 13) : ''}</button>`
      : `<div class="record-icon" aria-hidden="true">${icon(type.icon, 15)}</div>`;

    return `
      <article class="record${state.bulkMode ? ' bulk' : ''}${todoDone ? ' todo-done' : ''}" data-record-id="${escapeAttr(record.id)}" tabindex="0" role="button" aria-label="编辑 ${escapeAttr(record.title)}">
        ${state.bulkMode ? `<label class="record-select"><input type="checkbox" data-record-check data-record-id="${escapeAttr(record.id)}" ${selected ? 'checked' : ''} aria-label="${L('选择这条速记', 'Select this note')}" /></label>` : ''}
        ${leadingControl}
        <div class="record-main">
          <div class="record-title">${escapeHTML(record.title || type.label)}</div>
          ${mediaHtml}
          ${preview ? `<div class="record-preview">${escapeHTML(preview)}</div>` : ''}
          <div class="record-meta">
            <span>${escapeHTML(type.label)}</span>
            <span class="meta-dot"></span>
            <time datetime="${escapeAttr(record.createdAt || '')}">${escapeHTML(time)}</time>
            ${source ? `<span class="meta-dot"></span><span class="meta-source">${escapeHTML(source)}</span>` : ''}
          </div>
          ${tags.length ? `<div class="record-tags">${tags.map((tag) => `<span class="record-tag">#${escapeHTML(tag)}</span>`).join('')}</div>` : ''}
        </div>
        <div class="record-actions">
          <button class="record-action favorite${favorite ? ' on' : ''}" data-record-action="favorite" title="${L('收藏', 'Favorite')}" aria-label="${L('收藏', 'Favorite')}">${icon('star', 12)}</button>
          <button class="record-action open" data-record-action="open" title="在 Notion 中打开" aria-label="在 Notion 中打开">${icon('external', 12)}</button>
          <button class="record-action" data-record-action="edit" title="编辑" aria-label="编辑">${icon('edit', 12)}</button>
          <button class="record-action danger" data-record-action="delete" title="删除" aria-label="删除">${icon('trash', 12)}</button>
        </div>
      </article>
    `;
  }

  // ---------------------------------------------------------------------------
  // App shell
  // ---------------------------------------------------------------------------

  function shellHTML() {
    return `
      <div class="select-pill" role="toolbar" aria-label="选中文字操作">
        <div class="select-pill-bar">
          <button class="select-action primary select-notion" data-action="open-mini" type="button" aria-label="将选中文字存入 Notion">
            <span class="pill-mark">${icon('logo', 12)}</span>
            <span>存入 Notion</span>
          </button>
          <span class="select-divider select-notion-divider"></span>
          <button class="select-action" data-action="quick-highlight-selection" type="button" aria-label="荧光笔高亮选中文字" title="选择临时标记或永久标记高亮">
            ${icon('highlight', 13)}<span>高亮</span>
          </button>
          <span class="select-divider"></span>
          <button class="select-action" data-action="translate-selection" type="button" aria-label="翻译选中文字" aria-controls="nqc-selection-translation" aria-expanded="false" title="翻译选中文字">
            ${icon('translate', 14)}<span>翻译</span>
          </button>
          <span class="select-divider"></span>
          <button class="select-action" data-action="ask-selection" type="button" aria-label="询问 AI" title="带上这段文字询问 AI">
            ${icon('sparkle', 14)}<span>问 AI</span>
          </button>
          <span class="select-divider"></span>
          <button class="select-action" data-action="schedule-selection-push" type="button" aria-label="定时推送选中文字" title="填写说明并按设定时间推送至已开启渠道（飞书/邮件/企业微信）">
            ${icon('bell', 13)}<span>定时推送</span>
          </button>
          <span class="select-divider"></span>
          <button class="select-action" data-action="open-tools-from-pill" type="button" aria-label="打开工具箱" title="打开工具箱（图床 / 临时邮箱 / 转发 / 书签）">
            ${icon('bolt', 13)}<span>工具</span>
          </button>
        </div>
        <section class="select-translation" id="nqc-selection-translation" aria-label="翻译结果" hidden></section>
      </div>

      <button class="orb" type="button" aria-label="打开 NCF" aria-expanded="false" aria-haspopup="dialog" title="NCF · ⌥⇧N">
        <span class="orb-logo">${icon('logo', 24)}</span>
        <span class="orb-badge"></span>
        <span class="orb-dot"></span>
      </button>
      <div class="orb-tooltip" role="menu" aria-label="快捷功能"></div>

      <section class="panel" role="dialog" aria-label="NCF" aria-hidden="true">
        <header class="panel-head">
          <div class="brand">
            <div class="brand-mark">${icon('logo', 19)}</div>
            <div class="brand-copy">
              <div class="brand-title" data-i18n-skip>${renderBrandTitleHtml()}</div>
              <div class="brand-status-row">
                <button class="brand-status" data-action="open-database" type="button" data-tip="在 Notion 中打开速记库">
                  <span class="status-dot"></span>
                  <span class="status-label">正在连接…</span>
                  <span class="status-chevron">${icon('chevronRight', 11)}</span>
                </button>
                <span class="target-select-wrap" data-head-target-wrap hidden>
                  <select class="brand-target-select" aria-label="切换速记库"></select>
                  ${icon('chevronDown', 10, 'target-caret')}
                </span>
                <button class="brand-open-db" data-action="open-database" type="button" data-tip="在 Notion 中打开速记库" aria-label="在 Notion 中打开速记库" hidden>${icon('external', 12)}</button>
              </div>
            </div>
          </div>
          <div class="head-actions">
            ${renderPinBtnHtml()}
            <button class="icon-btn quiet" data-action="start-region-capture" data-tip="框选截图识别（表格 / 公式 / OCR）" aria-label="框选截图识别">${icon('crop', 15)}</button>
            <button class="icon-btn" data-action="new-page" data-tip="新建 Notion 页面" aria-label="新建 Notion 页面">${icon('plus', 17)}</button>
            <button class="icon-btn quiet" data-action="open-temp-mail" data-tip="临时邮箱与验证码" aria-label="临时邮箱与验证码">${icon('mail', 15)}</button>
            <button class="icon-btn quiet" data-action="open-ai-chat" data-tip="AI 问答与翻译" aria-label="AI 问答与翻译">${icon('sparkle', 16)}</button>
            <button class="icon-btn quiet" data-action="open-settings" data-tip="设置" aria-label="设置">${icon('settings', 16)}</button>
            <button class="icon-btn quiet" data-action="close-panel" data-tip="关闭面板" aria-label="关闭面板">${icon('close', 16)}</button>
          </div>
        </header>

        <div class="tabs" role="tablist" aria-label="速记视图">
          <button class="tab active" data-tab="capture" role="tab" aria-selected="true" data-i18n-skip>${L('速记', 'Capture')}</button>
          <button class="tab" data-tab="records" role="tab" aria-selected="false">记录 <span class="tab-count" hidden>0</span></button>
          <button class="tab" data-tab="tools" role="tab" aria-selected="false">工具</button>
        </div>

        <div class="panel-body">
          <section class="tabpane capture active" data-pane="capture" role="tabpanel" aria-label="速记">
            <div class="bookmark-resume-banner" data-bookmark-banner hidden></div>
            <div class="context-memory-bar" data-memory-bar hidden></div>
            <div class="memory-drawer" data-memory-drawer hidden></div>
            <div class="composer">
              <div class="composer-source" hidden>
                ${icon('link', 12)}
                <span class="source-name"></span>
                <button data-action="clear-source" title="移除来源" aria-label="移除来源">${icon('close', 10)}</button>
              </div>
              <textarea class="composer-input" rows="4" placeholder="记下此刻的想法…" spellcheck="false"></textarea>
              <div class="image-upload" data-image-upload hidden>
                <input class="image-file-input" type="file" accept="image/*" hidden />
                <img class="image-thumb" hidden alt="" />
                <button class="image-upload-btn" data-action="pick-image-file" type="button">${icon('image', 13)}<span>选择图片</span></button>
                <div class="image-file-meta">
                  <span class="image-file-name"></span>
                  <span class="image-file-size"></span>
                </div>
                <button class="image-r2-md-btn" data-action="upload-r2-copy-md" type="button" title="上传到 CF R2 图床并复制 Markdown 外链" hidden>${icon('cloud', 12)}<span>复制图床 MD</span></button>
                <button class="image-file-clear" data-action="clear-image-file" type="button" title="移除图片" aria-label="移除图片" hidden>${icon('close', 10)}</button>
              </div>
              <div class="block-options" hidden>
                <div class="select-wrap" data-code-language hidden>
                  <select class="code-language" aria-label="代码语言">
                    ${CODE_LANGUAGES.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}
                  </select>
                  ${icon('chevronDown', 11)}
                </div>
                <label class="check-option" data-todo-option hidden>
                  <input type="checkbox" class="todo-check" ${state.composer.checked ? 'checked' : ''}>
                  <span>已完成</span>
                </label>
              </div>
              <div class="composer-extras">
                <label class="quick-tags-field">
                  ${icon('hashtag', 11)}
                  <input class="composer-tags-input" type="text" spellcheck="false" autocomplete="off" placeholder="输入标签（逗号分隔，回车保存）…" aria-label="标签" />
                </label>
                <button class="append-toggle" data-action="open-reminder-dialog" type="button" data-reminder-btn title="设置 CF 定时提醒胶囊（飞书/邮件/企微）">
                  ${icon('bell', 11)}
                  <span class="append-label" data-reminder-label>定时提醒</span>
                </button>
                <button class="append-toggle" data-action="toggle-composer-append" type="button" hidden>
                  ${icon('append', 11)}
                  <span class="append-label"></span>
                </button>
              </div>
              <div class="composer-types"></div>
              <div class="composer-foot">
                <button class="source-btn" data-action="attach-source" type="button" title="附上当前网页">
                  ${icon('link', 14)}<span>附上来源</span>
                </button>
                <button class="source-btn" data-action="save-reading-bookmark" type="button" title="记录当前网页阅读进度书签，下次打开一键续读">
                  ${icon('bookmark', 13)}<span>续读书签</span>
                </button>
                <div class="foot-spacer"></div>
                <select class="composer-template" aria-label="插入模板" hidden></select>
                <span class="char-count" hidden></span>
                <span class="kbd" data-i18n-skip>${formatShortcut(state.config.shortcuts?.save || 'mod+enter')}</span>
                <button class="save-btn" data-action="save-composer" type="button">
                  <span class="save-label">存入 Notion</span>
                  <span class="save-icon">${icon('arrowRight', 14)}</span>
                </button>
              </div>
            </div>
          </section>

          <section class="tabpane records" data-pane="records" role="tabpanel" aria-label="记录">
            <div class="records-tools">
              <div class="search-field">
                ${icon('search', 15)}
                <input class="records-search" type="search" placeholder="搜索标题、内容或来源…" aria-label="搜索速记" />
                <button class="search-clear" data-action="clear-search" type="button" aria-label="清空搜索">${icon('close', 10)}</button>
              </div>
              <button class="bulk-btn" data-action="toggle-bulk" title="批量管理">批量</button>
              <button class="refresh-btn" data-action="refresh-records" title="刷新记录" aria-label="刷新记录">${icon('refresh', 15)}</button>
            </div>
            <div class="filters"></div>
            <div class="records-summary">
              <span class="records-count">还没有记录</span>
              <span class="sync-note">${icon('database', 10)} <span>Notion 同步</span></span>
            </div>
            <div class="bulk-bar" hidden>
              <span class="bulk-count"></span>
              <button class="bulk-delete" data-action="bulk-delete">删除所选</button>
              <button class="bulk-cancel" data-action="bulk-cancel">取消</button>
            </div>
            <div class="record-list"></div>
            <div class="load-more" hidden><button data-action="load-more">${icon('chevronDown', 12)} 加载更多</button></div>
          </section>

          <section class="tabpane tools" data-pane="tools" role="tabpanel" aria-label="工具"></section>
        </div>

        <div class="type-sheet" aria-hidden="true">
          <div class="type-sheet-card" role="dialog" aria-modal="true" aria-label="选择区块类型">
            <div class="type-sheet-head">
              <span class="sheet-grab"></span>
              <div style="flex:1;min-width:0">
                <div class="type-sheet-title">选择区块类型</div>
                <div class="type-sheet-sub">Notion 原生区块</div>
              </div>
              <button class="icon-btn quiet" data-action="close-type-sheet" aria-label="关闭区块类型">${icon('close', 15)}</button>
            </div>
            <div class="type-sheet-body"></div>
          </div>
        </div>

        <div class="subview" aria-hidden="true"></div>
        <div class="action-more-menu" role="menu" aria-hidden="true"></div>
        <div class="panel-tooltip" role="tooltip" aria-hidden="true"><span class="panel-tooltip-text"></span></div>
      </section>

      <div class="mini-capture" role="dialog" aria-label="快速存入 Notion" aria-hidden="true">
        <div class="mini-head">
          <span class="mini-mark">${icon('logo', 12)}</span>
          <span class="mini-title">存入速记</span>
          <span class="mini-source"></span>
          <button class="mini-close" data-action="close-mini" aria-label="关闭">${icon('close', 12)}</button>
        </div>
        <textarea class="mini-textarea" rows="3" spellcheck="false" placeholder="补充一点说明…"></textarea>
        <div class="mini-types"></div>
        <div class="mini-extras">
          <label class="quick-tags-field">
            ${icon('hashtag', 10)}
            <input class="mini-tags-input" type="text" spellcheck="false" autocomplete="off" placeholder="标签（可选）…" aria-label="标签" />
          </label>
          <span class="mini-hl-picker" data-mini-hl-picker title="在网页原位保留荧光笔高亮">
            <button type="button" class="hl-dot off" data-action="set-mini-hl" data-color="off" aria-label="不高亮"></button>
            <button type="button" class="hl-dot yellow" data-action="set-mini-hl" data-color="yellow" aria-label="Yellow"></button>
            <button type="button" class="hl-dot green" data-action="set-mini-hl" data-color="green" aria-label="Green"></button>
            <button type="button" class="hl-dot blue" data-action="set-mini-hl" data-color="blue" aria-label="Blue"></button>
            <button type="button" class="hl-dot pink" data-action="set-mini-hl" data-color="pink" aria-label="Pink"></button>
          </span>
          <button class="append-toggle" data-action="toggle-mini-append" type="button" hidden>
            ${icon('append', 11)}
            <span class="append-label"></span>
          </button>
        </div>
        <div class="mini-error" hidden></div>
        <div class="mini-foot">
          <span class="mini-dest">
            ${icon('database', 11)}
            <span class="mini-dest-name">速记收件箱</span>
            <span class="target-select-wrap" data-mini-target-wrap hidden>
              <select class="mini-target-select" aria-label="切换保存目标"></select>
              ${icon('chevronDown', 10, 'target-caret')}
            </span>
          </span>
          <button class="save-btn" data-action="save-mini" type="button">
            <span class="save-label">保存</span>
            <span class="save-icon">${icon('arrowRight', 12)}</span>
          </button>
        </div>
      </div>

      <div class="setup-overlay" aria-hidden="true">
        <div class="setup-card" role="dialog" aria-modal="true" aria-label="连接 Notion"></div>
      </div>

      <div class="dialog-overlay" aria-hidden="true">
        <div class="dialog-card" role="dialog" aria-modal="true"></div>
      </div>

      <div class="lightbox-overlay" aria-hidden="true" role="dialog" aria-modal="true" aria-label="图片预览"></div>

      <div class="img-grab-pill" hidden></div>
      <div class="img-trans-popover" hidden></div>
      <div class="hl-popover" hidden></div>
      <div class="imm-float-bar" data-imm-bar hidden></div>
      <div class="mail-autofill-pill" data-mail-autofill-pill hidden></div>
      <div class="otp-flow-bar" data-otp-flow-bar hidden></div>
      <div class="region-capture-overlay" data-region-overlay hidden></div>

      <div class="toasts" aria-live="polite" aria-atomic="false"></div>
    `;
  }

  let coreStyleSheet = null;
  let panelStyleSheet = null;
  let panelStylesLoaded = false;

  function canAdoptStyleSheets(shadow) {
    return Boolean(
      shadow &&
      typeof CSSStyleSheet !== 'undefined' &&
      typeof CSSStyleSheet.prototype.replaceSync === 'function' &&
      Array.isArray(shadow.adoptedStyleSheets)
    );
  }

  function ensurePanelStyles() {
    if (panelStylesLoaded || !ui.shadow) return;
    panelStylesLoaded = true;
    const cssText = typeof PANEL_STYLE === 'string' ? PANEL_STYLE : '';
    if (cssText) {
      if (canAdoptStyleSheets(ui.shadow)) {
        try {
          if (!panelStyleSheet) {
            panelStyleSheet = new CSSStyleSheet();
            panelStyleSheet.replaceSync(cssText);
          }
          if (!ui.shadow.adoptedStyleSheets.includes(panelStyleSheet)) {
            ui.shadow.adoptedStyleSheets = [...ui.shadow.adoptedStyleSheets, panelStyleSheet];
          }
        } catch (_) {
          const panelStyle = document.createElement('style');
          panelStyle.setAttribute('data-nqc-panel-style', '1');
          panelStyle.textContent = cssText;
          ui.shadow.insertBefore(panelStyle, ui.root || null);
        }
      } else {
        const panelStyle = document.createElement('style');
        panelStyle.setAttribute('data-nqc-panel-style', '1');
        panelStyle.textContent = cssText;
        ui.shadow.insertBefore(panelStyle, ui.root || null);
      }
    }
    if (ui.root) {
      ui.root.dataset.panelStyled = '1';
    }
  }

  function mount() {
    if (state.mounted) return;
    if (typeof ensureFreshLifecycleSignal === 'function') ensureFreshLifecycleSignal();
    panelStylesLoaded = false;
    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const bootCss = typeof CORE_STYLE === 'string' ? CORE_STYLE : (typeof STYLE === 'string' ? STYLE : '');
    if (canAdoptStyleSheets(shadow)) {
      try {
        if (!coreStyleSheet) {
          coreStyleSheet = new CSSStyleSheet();
          coreStyleSheet.replaceSync(bootCss);
        }
        shadow.adoptedStyleSheets = [coreStyleSheet];
      } catch (_) {
        const style = document.createElement('style');
        style.setAttribute('data-nqc-core-style', '1');
        style.textContent = bootCss;
        shadow.appendChild(style);
      }
    } else {
      const style = document.createElement('style');
      style.setAttribute('data-nqc-core-style', '1');
      style.textContent = bootCss;
      shadow.appendChild(style);
    }

    const root = document.createElement('div');
    root.className = 'nqc';
    root.dataset.theme = 'light';
    root.innerHTML = shellHTML();
    root.querySelector('.orb')?.classList.add('initializing');
    shadow.appendChild(root);

    document.documentElement.appendChild(host);

    ui = {
      host,
      shadow,
      root,
      orb: root.querySelector('.orb'),
      orbTooltip: root.querySelector('.orb-tooltip'),
      orbBadge: root.querySelector('.orb-badge'),
      orbDot: root.querySelector('.orb-dot'),
      panel: root.querySelector('.panel'),
      brandStatus: root.querySelector('.brand-status'),
      statusDot: root.querySelector('.status-dot'),
      statusLabel: root.querySelector('.status-label'),
      statusChevron: root.querySelector('.status-chevron'),
      headTargetWrap: root.querySelector('[data-head-target-wrap]'),
      headTargetSelect: root.querySelector('.brand-target-select'),
      headOpenDbBtn: root.querySelector('.brand-open-db'),
      pinBtn: root.querySelector('.pin-btn'),
      tabs: Array.from(root.querySelectorAll('.tab')),
      tabCount: root.querySelector('.tab-count'),
      panes: Array.from(root.querySelectorAll('.tabpane')),
      composer: root.querySelector('.composer'),
      composerInput: root.querySelector('.composer-input'),
      composerTagsInput: root.querySelector('.composer-tags-input'),
      composerAppendBtn: root.querySelector('[data-action="toggle-composer-append"]'),
      composerAppendLabel: root.querySelector('[data-action="toggle-composer-append"] .append-label'),
      composerTypes: root.querySelector('.composer-types'),
      composerSource: root.querySelector('.composer-source'),
      composerSourceName: root.querySelector('.composer-source .source-name'),
      composerSave: root.querySelector('[data-action="save-composer"]'),
      composerSaveLabel: root.querySelector('[data-action="save-composer"] .save-label'),
      composerSaveIcon: root.querySelector('[data-action="save-composer"] .save-icon'),
      composerKbd: root.querySelector('.composer-foot .kbd'),
      composerTemplate: root.querySelector('.composer-template'),
      sourceBtn: root.querySelector('[data-action="attach-source"]'),
      sourceBtnLabel: root.querySelector('[data-action="attach-source"] span'),
      charCount: root.querySelector('.char-count'),
      imageUpload: root.querySelector('[data-image-upload]'),
      imageThumb: root.querySelector('.image-thumb'),
      imageFileInput: root.querySelector('.image-file-input'),
      imageFileName: root.querySelector('.image-file-name'),
      imageFileSize: root.querySelector('.image-file-size'),
      imageFileClear: root.querySelector('.image-file-clear'),
      imageR2MdBtn: root.querySelector('[data-action="upload-r2-copy-md"]'),
      bookmarkBanner: root.querySelector('[data-bookmark-banner]'),
      memoryBar: root.querySelector('[data-memory-bar]'),
      memoryDrawer: root.querySelector('[data-memory-drawer]'),
      reminderBtn: root.querySelector('[data-reminder-btn]'),
      reminderLabel: root.querySelector('[data-reminder-label]'),
      miniHlPicker: root.querySelector('[data-mini-hl-picker]'),
      imgGrabPill: root.querySelector('.img-grab-pill'),
      imgTransPopover: root.querySelector('.img-trans-popover'),
      hlPopover: root.querySelector('.hl-popover'),
      immBar: root.querySelector('[data-imm-bar]'),
      mailAutofillPill: root.querySelector('[data-mail-autofill-pill]'),
      otpFlowBar: root.querySelector('[data-otp-flow-bar]'),
      regionOverlay: root.querySelector('[data-region-overlay]'),
      blockOptions: root.querySelector('.block-options'),
      codeLanguage: root.querySelector('.code-language'),
      codeLanguageWrap: root.querySelector('[data-code-language]'),
      todoOption: root.querySelector('[data-todo-option]'),
      todoCheck: root.querySelector('.todo-check'),
      recordsSearch: root.querySelector('.records-search'),
      searchClear: root.querySelector('.search-clear'),
      filters: root.querySelector('.filters'),
      recordsCount: root.querySelector('.records-count'),
      recordList: root.querySelector('.record-list'),
      toolsPane: root.querySelector('[data-pane="tools"]'),
      bulkBtn: root.querySelector('.bulk-btn'),
      bulkBar: root.querySelector('.bulk-bar'),
      bulkCount: root.querySelector('.bulk-count'),
      loadMore: root.querySelector('.load-more'),
      refreshBtn: root.querySelector('.refresh-btn'),
      typeSheet: root.querySelector('.type-sheet'),
      typeSheetBody: root.querySelector('.type-sheet-body'),
      subview: root.querySelector('.subview'),
      moreMenu: root.querySelector('.action-more-menu'),
      panelTooltip: root.querySelector('.panel-tooltip'),
      panelTooltipText: root.querySelector('.panel-tooltip-text'),
      mini: root.querySelector('.mini-capture'),
      miniTextarea: root.querySelector('.mini-textarea'),
      miniTagsInput: root.querySelector('.mini-tags-input'),
      miniAppendBtn: root.querySelector('[data-action="toggle-mini-append"]'),
      miniAppendLabel: root.querySelector('[data-action="toggle-mini-append"] .append-label'),
      miniTypes: root.querySelector('.mini-types'),
      miniError: root.querySelector('.mini-error'),
      miniSource: root.querySelector('.mini-source'),
      miniDest: root.querySelector('.mini-dest-name'),
      miniTargetWrap: root.querySelector('[data-mini-target-wrap]'),
      miniTargetSelect: root.querySelector('.mini-target-select'),
      miniSave: root.querySelector('[data-action="save-mini"]'),
      miniSaveLabel: root.querySelector('[data-action="save-mini"] .save-label'),
      selectPill: root.querySelector('.select-pill'),
      selectTranslation: root.querySelector('.select-translation'),
      selectTranslateBtn: root.querySelector('[data-action="translate-selection"]'),
      setupOverlay: root.querySelector('.setup-overlay'),
      setupCard: root.querySelector('.setup-card'),
      dialogOverlay: root.querySelector('.dialog-overlay'),
      dialogCard: root.querySelector('.dialog-card'),
      lightboxOverlay: root.querySelector('.lightbox-overlay'),
      toasts: root.querySelector('.toasts')
    };
    state.ui = ui;
    state.mounted = true;
    setInert(ui.orbTooltip, true);
    setInert(ui.panel, true);
    setInert(ui.typeSheet, true);
    setInert(ui.subview, true);
    setInert(ui.moreMenu, true);
    setInert(ui.mini, true);
    setInert(ui.setupOverlay, true);
    setInert(ui.dialogOverlay, true);
    setInert(ui.lightboxOverlay, true);
    setInert(ui.selectPill, true);

    bindEvents();
    applyTheme();
    hydrateCache();
    renderComposer(true);
    renderFilters();
    renderRecords();
    renderMiniTypes();
    updateConnectionUi();
    applyOrbPosition();
    updateOrbVisibility();
    syncPanelPinUi();
    updateTabCount();

    const releaseInitializing = () => ui.orb?.classList.remove('initializing');
    requestAnimationFrame(() => requestAnimationFrame(releaseInitializing));
    setTimeout(releaseInitializing, 300);

    document.documentElement.classList.add('nqc-installed');
    setupI18nObserver();
    applyLanguageDom();
  }

  // ---------------------------------------------------------------------------
  // Panel Icon Hover Tooltip & Card "⋯" Overflow Action Menu
  // ---------------------------------------------------------------------------

  let panelTipTimer = 0;
  let panelTipHideTimer = 0;
  let panelTipWarmUntil = 0;
  let activeTipTarget = null;
  let activeMoreTrigger = null;

  function extractPanelTipText(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.classList?.contains('more-trigger') && el.classList.contains('is-open')) return '';
    let tip = el.getAttribute('data-tip');
    if (!tip && el.closest('.panel-head, .subview-head')) {
      const nativeTitle = el.getAttribute('title');
      if (nativeTitle) {
        tip = nativeTitle;
        el.setAttribute('data-tip', nativeTitle);
        el.removeAttribute('title');
      } else {
        tip = el.getAttribute('aria-label') || '';
      }
    }
    return String(tip || '').trim();
  }

  function resolvePanelTipTarget(node) {
    const el = node instanceof Element ? node : null;
    if (!el || !ui.panel || !ui.panel.contains(el)) return null;
    const candidate = el.closest('[data-tip], .panel-head button, .subview-head button');
    if (!candidate || !ui.panel.contains(candidate) || candidate.disabled) return null;
    return extractPanelTipText(candidate) ? candidate : null;
  }

  function positionPanelTooltip(target) {
    if (!ui.panel || !ui.panelTooltip || !ui.panelTooltipText || !target || !target.isConnected) return;
    const text = extractPanelTipText(target);
    if (!text) {
      hidePanelTooltip(true);
      return;
    }
    ui.panelTooltipText.textContent = text;
    const panelRect = ui.panel.getBoundingClientRect();
    const btnRect = target.getBoundingClientRect();
    if (!panelRect.width || !btnRect.width) return;

    const panelW = ui.panel.clientWidth || panelRect.width;
    const panelH = ui.panel.clientHeight || panelRect.height;
    const tipW = ui.panelTooltip.offsetWidth || 84;
    const tipH = ui.panelTooltip.offsetHeight || 26;

    const centerX = btnRect.left - panelRect.left + btnRect.width / 2;
    const left = clamp(Math.round(centerX - tipW / 2), 8, Math.max(8, panelW - tipW - 8));
    const arrowX = clamp(Math.round(centerX - left), 11, Math.max(11, tipW - 11));

    const belowTop = Math.round(btnRect.bottom - panelRect.top + 7);
    const placeAbove = belowTop + tipH > panelH - 8 && (btnRect.top - panelRect.top) > tipH + 12;
    const top = placeAbove
      ? Math.max(6, Math.round(btnRect.top - panelRect.top - tipH - 7))
      : belowTop;

    ui.panelTooltip.dataset.placement = placeAbove ? 'top' : 'bottom';
    ui.panelTooltip.style.left = `${left}px`;
    ui.panelTooltip.style.top = `${top}px`;
    ui.panelTooltip.style.setProperty('--tip-arrow-x', `${arrowX}px`);
  }

  function showPanelTooltip(target) {
    if (!ui.panelTooltip || !target) return;
    clearTimeout(panelTipHideTimer);
    clearTimeout(panelTipTimer);
    const wasOpen = ui.panelTooltip.classList.contains('show');
    const isWarm = wasOpen || Date.now() < panelTipWarmUntil;
    if (wasOpen && activeTipTarget === target) {
      positionPanelTooltip(target);
      return;
    }
    const openNow = () => {
      if (!state.panelOpen || !target.isConnected) return;
      activeTipTarget = target;
      if (isWarm) ui.panelTooltip.dataset.instant = '1';
      else delete ui.panelTooltip.dataset.instant;
      positionPanelTooltip(target);
      ui.panelTooltip.classList.add('show');
      ui.panelTooltip.setAttribute('aria-hidden', 'false');
    };
    if (isWarm) openNow();
    else panelTipTimer = setTimeout(openNow, 95);
  }

  function hidePanelTooltip(immediate = false) {
    clearTimeout(panelTipTimer);
    clearTimeout(panelTipHideTimer);
    if (!ui.panelTooltip) return;
    const doHide = () => {
      if (ui.panelTooltip.classList.contains('show')) {
        panelTipWarmUntil = Date.now() + 420;
      }
      ui.panelTooltip.classList.remove('show');
      ui.panelTooltip.setAttribute('aria-hidden', 'true');
      delete ui.panelTooltip.dataset.instant;
      activeTipTarget = null;
    };
    if (immediate) doHide();
    else panelTipHideTimer = setTimeout(doHide, 45);
  }

  function closeActionMoreMenu() {
    if (activeMoreTrigger) {
      activeMoreTrigger.classList.remove('is-open');
      activeMoreTrigger.setAttribute('aria-expanded', 'false');
      activeMoreTrigger = null;
    }
    if (!ui.moreMenu) return;
    ui.moreMenu.classList.remove('open');
    ui.moreMenu.setAttribute('aria-hidden', 'true');
    setInert(ui.moreMenu, true);
  }

  function toggleActionMoreMenu(triggerBtn) {
    if (!ui.panel || !ui.moreMenu || !triggerBtn) return;
    hidePanelTooltip(true);
    if (activeMoreTrigger === triggerBtn && ui.moreMenu.classList.contains('open')) {
      closeActionMoreMenu();
      return;
    }
    closeActionMoreMenu();
    const hostWrap = triggerBtn.closest('.tool-action-bar, .more-action-wrap') || triggerBtn.parentElement;
    const source = hostWrap?.querySelector('.more-menu-source');
    if (!source || !source.innerHTML.trim()) return;

    ui.moreMenu.innerHTML = source.innerHTML;
    if (state.config?.language === 'en') {
      localizeTreeRaw(ui.moreMenu);
    }
    setInert(ui.moreMenu, false);
    activeMoreTrigger = triggerBtn;
    triggerBtn.classList.add('is-open');
    triggerBtn.setAttribute('aria-expanded', 'true');

    const panelRect = ui.panel.getBoundingClientRect();
    const btnRect = triggerBtn.getBoundingClientRect();
    const panelW = ui.panel.clientWidth || panelRect.width;
    const panelH = ui.panel.clientHeight || panelRect.height;
    const menuW = ui.moreMenu.offsetWidth || 184;
    const menuH = ui.moreMenu.offsetHeight || 120;

    const alignRightLeft = Math.round(btnRect.right - panelRect.left - menuW);
    const left = clamp(alignRightLeft, 10, Math.max(10, panelW - menuW - 10));
    const belowTop = Math.round(btnRect.bottom - panelRect.top + 6);
    const flipUp = belowTop + menuH > panelH - 10 && (btnRect.top - panelRect.top) > menuH + 10;
    const top = flipUp
      ? Math.max(10, Math.round(btnRect.top - panelRect.top - menuH - 6))
      : belowTop;

    ui.moreMenu.dataset.placement = flipUp ? 'top' : 'bottom';
    ui.moreMenu.style.setProperty('--menu-origin', flipUp ? 'bottom right' : 'top right');
    ui.moreMenu.style.left = `${left}px`;
    ui.moreMenu.style.top = `${top}px`;
    ui.moreMenu.classList.add('open');
    ui.moreMenu.setAttribute('aria-hidden', 'false');
  }

  // ---------------------------------------------------------------------------
  // Composer / Mini rendering
  // ---------------------------------------------------------------------------

  function renderComposer(forceText = false) {
    if (!ui.composerInput) return;
    const type = getType(state.composer.type);
    const text = state.composer.text;
    const shadowActive = ui.shadow?.activeElement;

    if (forceText || (shadowActive !== ui.composerInput && ui.composerInput.value !== text)) {
      ui.composerInput.value = text;
    }
    if (ui.composerTagsInput && (forceText || (shadowActive !== ui.composerTagsInput && ui.composerTagsInput.value !== (state.composer.tags || '')))) {
      ui.composerTagsInput.value = state.composer.tags || '';
    }

    const hasFile = type.id === 'image' && Boolean(state.composer.file);
    ui.composerInput.placeholder = hasFile
      ? L('为这张图片添加说明（可选）…', 'Add a caption for this image (optional)…')
      : (type.placeholder || '记下此刻的想法…');
    ui.composerTypes.innerHTML = quickTypeStripHTML(type.id);

    if (ui.composerSource) {
      if (state.composer.source?.url || state.composer.source?.title) {
        ui.composerSource.hidden = false;
        ui.composerSourceName.textContent = state.composer.source.title || hostnameOf(state.composer.source.url) || '网页来源';
        ui.composerSourceName.title = state.composer.source.url || '';
      } else {
        ui.composerSource.hidden = true;
      }
    }

    if (ui.sourceBtn) {
      const hasSource = Boolean(state.composer.source);
      ui.sourceBtn.classList.toggle('has-source', hasSource);
      ui.sourceBtnLabel.textContent = hasSource ? '已附来源' : '附上来源';
    }

    if (ui.codeLanguageWrap) {
      ui.codeLanguageWrap.hidden = type.id !== 'code';
    }
    if (ui.codeLanguage) {
      ui.codeLanguage.value = state.composer.language || 'plain text';
    }
    if (ui.todoOption) {
      ui.todoOption.hidden = type.id !== 'to_do';
    }
    if (ui.blockOptions) {
      ui.blockOptions.hidden = !(type.id === 'code' || type.id === 'to_do');
    }
    if (ui.composerTemplate) {
      const templates = Array.isArray(state.config.templates) ? state.config.templates : [];
      ui.composerTemplate.hidden = !templates.length;
      ui.composerTemplate.innerHTML = `<option value="">${L('模板…', 'Template…')}</option>` + templates.map((tpl) => `<option value="${escapeAttr(tpl.id)}">${escapeHTML(tpl.name)}</option>`).join('');
      ui.composerTemplate.value = '';
    }
    if (ui.imageUpload) {
      ui.imageUpload.hidden = type.id !== 'image';
      ui.imageUpload.classList.toggle('has-file', hasFile);
    }
    if (ui.imageThumb) {
      if (hasFile && state.composer.filePreviewUrl) {
        ui.imageThumb.src = state.composer.filePreviewUrl;
        ui.imageThumb.hidden = false;
      } else {
        ui.imageThumb.removeAttribute('src');
        ui.imageThumb.hidden = true;
      }
    }
    if (ui.imageFileName) {
      ui.imageFileName.textContent = hasFile
        ? state.composer.file.name
        : L('支持 ⌘/Ctrl+V 粘贴截图或拖入图片', 'Paste (⌘/Ctrl+V) or drop an image');
    }
    if (ui.imageFileSize) {
      ui.imageFileSize.textContent = hasFile ? formatFileSize(state.composer.file.size) : '';
    }
    if (ui.imageFileClear) {
      ui.imageFileClear.hidden = !hasFile;
    }
    if (ui.imageR2MdBtn) {
      ui.imageR2MdBtn.hidden = !(hasFile && state.config.cf?.workerUrl && state.config.cf?.workerToken);
    }

    if (ui.reminderBtn && ui.reminderLabel) {
      const hasRem = Boolean(state.composer.reminderAt && state.composer.reminderAt > Date.now());
      ui.reminderBtn.classList.toggle('on', hasRem);
      ui.reminderLabel.textContent = hasRem ? (state.composer.reminderLabel || L('已设提醒', 'Reminder set')) : L('定时提醒', 'Reminder');
    }
    if (ui.composerKbd) {
      ui.composerKbd.textContent = formatShortcut(state.config.shortcuts?.save || 'mod+enter');
    }

    if (typeof refreshPageContextBanners === 'function') {
      refreshPageContextBanners();
    }

    const appendTarget = findAppendTarget(state.composer.source?.url || location.href);
    if (!appendTarget) state.composer.appendMode = false;
    if (ui.composerAppendBtn && ui.composerAppendLabel) {
      ui.composerAppendBtn.hidden = !appendTarget;
      ui.composerAppendBtn.classList.toggle('on', Boolean(appendTarget && state.composer.appendMode));
      ui.composerAppendBtn.setAttribute('aria-pressed', String(Boolean(appendTarget && state.composer.appendMode)));
      if (appendTarget) {
        const shortTitle = truncate(appendTarget.title || L('本页速记', 'page note'), 14);
        ui.composerAppendLabel.textContent = L(`追加 · ${shortTitle}`, `Append · ${shortTitle}`);
        ui.composerAppendBtn.title = L(`开启后追加到「${appendTarget.title}」，不新建页面`, `Append blocks to “${appendTarget.title}” instead of creating a new page`);
      }
    }

    const isEmpty = !text.trim() && !hasFile && type.input;
    ui.composerSave.disabled = isEmpty || state.composer.busy;
    ui.composerSave.classList.toggle('busy', state.composer.busy);
    ui.composerSave.setAttribute('aria-busy', String(state.composer.busy));
    if (state.composer.busy) {
      ui.composerSaveLabel.textContent = state.composer.appendMode ? '追加中' : '保存中';
      ui.composerSaveIcon.innerHTML = '<span class="spinner"></span>';
    } else {
      ui.composerSaveLabel.textContent = state.composer.appendMode ? L('追加到速记', 'Append') : '存入 Notion';
      ui.composerSaveIcon.innerHTML = icon('arrowRight', 14);
    }
    updateCharCount();
  }

  function renderMiniTypes() {
    if (!ui.miniTypes) return;
    const active = getType(state.mini.type);
    const base = ['quote', 'paragraph', 'to_do', 'code'].map(getType);
    const extra = base.some((type) => type.id === active.id) ? '' : `
      <button class="mini-type active" data-action="select-mini-type" data-type="${active.id}" title="${escapeAttr(active.label)}">
        ${icon(active.icon, 11)}<span>${escapeHTML(active.short || active.label)}</span>
      </button>
    `;
    ui.miniTypes.innerHTML = base.map((type) => `
      <button class="mini-type${state.mini.type === type.id ? ' active' : ''}" data-action="select-mini-type" data-type="${type.id}" title="${escapeAttr(type.label)}">
        ${icon(type.icon, 11)}<span>${escapeHTML(type.short || type.label)}</span>
      </button>
    `).join('') + extra + `
      <button class="mini-type" data-action="mini-more-types" title="选择全部区块类型">${icon('plus', 11)}<span>全部</span></button>
    `;
  }

  function renderTargetSelects() {
    const targets = activeSaveTargets();
    const connected = Boolean(state.config.databaseId);
    const canSwitch = connected && !state.connecting && !(state.recordsError && !state.ready) && targets.length > 1;
    const optionsHtml = targets.map((item) => (
      `<option value="${escapeAttr(item.databaseId)}" ${item.databaseId === state.config.databaseId ? 'selected' : ''}>${escapeHTML(item.name || item.databaseTitle || '速记收件箱')}</option>`
    )).join('');

    if (ui.headTargetWrap && ui.headTargetSelect && ui.statusLabel && ui.statusChevron && ui.headOpenDbBtn) {
      ui.headTargetWrap.hidden = !canSwitch;
      ui.headOpenDbBtn.hidden = !canSwitch;
      ui.statusLabel.hidden = canSwitch;
      ui.statusChevron.hidden = canSwitch;
      if (canSwitch) {
        ui.headTargetSelect.innerHTML = optionsHtml;
        ui.headTargetSelect.value = state.config.databaseId;
      }
    }

    if (ui.miniTargetWrap && ui.miniTargetSelect && ui.miniDest) {
      const miniCanSwitch = connected && targets.length > 1;
      ui.miniTargetWrap.hidden = !miniCanSwitch;
      ui.miniDest.hidden = miniCanSwitch;
      if (miniCanSwitch) {
        ui.miniTargetSelect.innerHTML = optionsHtml;
        ui.miniTargetSelect.value = state.config.databaseId;
      } else {
        ui.miniDest.textContent = state.config.databaseTitle || '速记收件箱';
      }
    }
  }

  function updateMiniUi() {
    if (!ui.mini) return;
    const shadowActive = ui.shadow?.activeElement;
    if (ui.miniTextarea && shadowActive !== ui.miniTextarea && ui.miniTextarea.value !== state.mini.text) {
      ui.miniTextarea.value = state.mini.text;
    }
    if (ui.miniTagsInput && shadowActive !== ui.miniTagsInput && ui.miniTagsInput.value !== (state.mini.tags || '')) {
      ui.miniTagsInput.value = state.mini.tags || '';
    }
    const type = getType(state.mini.type);
    ui.miniTextarea.placeholder = type.placeholder || '补充一点说明…';
    ui.miniSource.textContent = hostnameOf(state.mini.source?.url) || '';
    ui.miniSource.title = state.mini.source?.url || '';

    if (ui.miniHlPicker) {
      ui.miniHlPicker.hidden = state.config.webHighlight === false;
      const activeColor = state.mini.highlightOnSave === false ? 'off' : (state.mini.highlightColor || state.config.highlightColor || 'yellow');
      ui.miniHlPicker.querySelectorAll('.hl-dot').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.color === activeColor);
      });
    }

    const appendTarget = findAppendTarget(state.mini.source?.url || location.href);
    if (!appendTarget) state.mini.appendMode = false;
    if (ui.miniAppendBtn && ui.miniAppendLabel) {
      ui.miniAppendBtn.hidden = !appendTarget;
      ui.miniAppendBtn.classList.toggle('on', Boolean(appendTarget && state.mini.appendMode));
      ui.miniAppendBtn.setAttribute('aria-pressed', String(Boolean(appendTarget && state.mini.appendMode)));
      if (appendTarget) {
        const shortTitle = truncate(appendTarget.title || L('本页速记', 'page note'), 12);
        ui.miniAppendLabel.textContent = L(`追加 · ${shortTitle}`, `Append · ${shortTitle}`);
        ui.miniAppendBtn.title = L(`追加到「${appendTarget.title}」`, `Append to “${appendTarget.title}”`);
      }
    }

    renderTargetSelects();

    const empty = !state.mini.text.trim() && type.input;
    ui.miniSave.disabled = empty || state.mini.busy;
    ui.miniSave.classList.toggle('busy', state.mini.busy);
    ui.miniSave.setAttribute('aria-busy', String(state.mini.busy));
    if (state.mini.busy) {
      ui.miniSaveLabel.textContent = state.mini.appendMode ? '追加中' : '保存中';
      ui.miniSave.querySelector('.save-icon').innerHTML = '<span class="spinner"></span>';
    } else {
      ui.miniSaveLabel.textContent = state.mini.appendMode ? '追加' : '保存';
      ui.miniSave.querySelector('.save-icon').innerHTML = icon('arrowRight', 12);
    }
    renderMiniTypes();
  }

  // ---------------------------------------------------------------------------
  // Records rendering & server search
  // ---------------------------------------------------------------------------

  function updateTabCount() {
    if (!ui.tabCount) return;
    const count = state.records.length || state.cache.records?.length || 0;
    ui.tabCount.textContent = String(count);
    ui.tabCount.hidden = count === 0;
  }

  function renderFilters() {
    if (!ui.filters) return;
    ui.filters.innerHTML = filtersHTML();
  }

  let serverSearchTimer = 0;
  function scheduleServerSearch() {
    clearTimeout(serverSearchTimer);
    const query = state.search.trim();
    if (!query) {
      state.serverSearchSeq += 1;
      state.serverResults = null;
      state.serverSearching = false;
      renderRecords();
      return;
    }
    serverSearchTimer = setTimeout(() => searchRecordsServer(query), 380);
  }

  async function searchRecordsServer(query) {
    if (!state.api || !state.schema || !state.config.databaseId) return;
    const seq = ++state.serverSearchSeq;
    state.serverSearching = true;
    renderRecords();
    const filters = [];
    if (state.schema.titleName) filters.push({ property: state.schema.titleName, title: { contains: query } });
    if (state.schema.contentName) filters.push({ property: state.schema.contentName, rich_text: { contains: query } });
    if (state.schema.sourceName) filters.push({ property: state.schema.sourceName, rich_text: { contains: query } });
    if (state.schema.tagsName) filters.push({ property: state.schema.tagsName, multi_select: { contains: query } });
    if (!filters.length) {
      state.serverSearching = false;
      state.serverResults = null;
      renderRecords();
      return;
    }
    try {
      const payload = {
        page_size: 50,
        sorts: [{ timestamp: 'created_time', direction: 'descending' }],
        filter: filters.length === 1 ? filters[0] : { or: filters }
      };
      const response = await state.api.queryDatabase(state.config.databaseId, payload);
      if (seq !== state.serverSearchSeq || state.search.trim() !== query) return;
      state.serverResults = (response.results || [])
        .filter((page) => page.object === 'page' && !page.archived && !page.in_trash)
        .map((page) => recordFromPage(page, state.schema));
      persistMeta();
    } catch (error) {
      if (seq !== state.serverSearchSeq) return;
      state.serverResults = null;
      toast(error.message || L('Notion 搜索失败', 'Notion search failed'), { type: 'error' });
    } finally {
      if (seq === state.serverSearchSeq) {
        state.serverSearching = false;
        renderRecords();
      }
    }
  }

  function renderRecords() {
    if (!ui.recordList) return;
    if (ui.refreshBtn) ui.refreshBtn.classList.toggle('spinning', state.recordsLoading);
    updateTabCount();
    renderFilters();
    if (state.panelOpen && state.tab === 'capture') renderComposer();
    if (ui.bulkBtn) {
      ui.bulkBtn.classList.toggle('active', state.bulkMode);
      ui.bulkBtn.textContent = state.bulkMode ? L('完成', 'Done') : L('批量', 'Select');
    }
    if (ui.bulkBar) {
      ui.bulkBar.hidden = !state.bulkMode;
      if (ui.bulkCount) ui.bulkCount.textContent = L(`${state.bulkSelected.length} 条已选择`, `${state.bulkSelected.length} selected`);
    }
    const records = filteredRecords();
    const total = state.records.length;
    const query = state.search.trim();

    if (ui.recordsCount) {
      if (state.serverSearching && query) {
        ui.recordsCount.textContent = L('正在搜索 Notion…', 'Searching Notion…');
      } else if (state.recordsLoading && !total) {
        ui.recordsCount.textContent = '正在同步 Notion…';
      } else if (query) {
        ui.recordsCount.textContent = `${records.length} 条匹配`;
      } else if (total) {
        ui.recordsCount.textContent = `${total} 条速记${state.hasMore ? '+' : ''}`;
      } else {
        ui.recordsCount.textContent = '还没有记录';
      }
    }

    if (state.recordsError && !total) {
      ui.recordList.innerHTML = `
        <div class="inline-error">
          ${icon('warning', 13)}
          <div>${escapeHTML(state.recordsError)} <button data-action="retry-records">重试</button></div>
        </div>
      `;
      ui.loadMore.hidden = true;
      return;
    }

    if (state.recordsLoading && !total) {
      ui.recordList.innerHTML = Array.from({ length: 4 }).map(() => `
        <div class="skeleton-row">
          <div class="skeleton skeleton-icon"></div>
          <div>
            <div class="skeleton skeleton-line wide"></div>
            <div class="skeleton skeleton-line mid"></div>
            <div class="skeleton skeleton-line" style="width:34%"></div>
          </div>
        </div>
      `).join('');
      ui.loadMore.hidden = true;
      return;
    }

    if (!records.length) {
      const isFiltered = total > 0;
      ui.recordList.innerHTML = `
        <div class="empty-state">
          <div class="empty-art">
            ${icon('feather', 26, 'empty-feather')}
            <span class="empty-spark">${icon('sparkle', 19)}</span>
          </div>
          <div class="empty-title">${isFiltered ? '没有找到匹配的速记' : '还没有速记'}</div>
          <div class="empty-copy">${isFiltered ? '换个关键词，或者切回「全部」看看。' : '在网页上选中一段文字，或在这里写下第一句想法。'}</div>
          <button class="empty-action" data-action="${isFiltered ? 'clear-filters' : 'goto-capture'}">
            ${isFiltered ? '清空筛选' : '写第一条'} ${icon('arrowRight', 13)}
          </button>
        </div>
      `;
      ui.loadMore.hidden = true;
      return;
    }

    const groups = [];
    for (const record of records) {
      const label = groupLabel(record.createdAt);
      let group = groups[groups.length - 1];
      if (!group || group.label !== label) {
        group = { label, items: [] };
        groups.push(group);
      }
      group.items.push(record);
    }

    ui.recordList.innerHTML = groups.map((group) => `
      <div class="record-group">
        <div class="record-group-label">${escapeHTML(group.label)}</div>
        ${group.items.map(recordCardHTML).join('')}
      </div>
    `).join('');

    if (state.recordsError) {
      ui.recordList.insertAdjacentHTML('afterbegin', `
        <div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(state.recordsError)} <button data-action="retry-records">重试</button></div></div>
      `);
    }

    ui.loadMore.hidden = !state.hasMore;
    hydrateVisibleRecordImages(records);
  }

  function openLightbox(urls, index = 0, title = '') {
    const valid = (Array.isArray(urls) ? urls : [urls]).map(safeMediaUrl).filter(Boolean);
    if (!valid.length || !ui.lightboxOverlay) return;
    ensurePanelStyles();
    state.lightbox = {
      open: true,
      urls: valid,
      index: clamp(Number(index) || 0, 0, valid.length - 1),
      title: String(title || '')
    };
    renderLightbox();
    setInert(ui.lightboxOverlay, false);
    ui.lightboxOverlay.classList.add('open');
    ui.lightboxOverlay.setAttribute('aria-hidden', 'false');
  }

  function closeLightbox() {
    if (!state.lightbox?.open || !ui.lightboxOverlay) return;
    state.lightbox.open = false;
    ui.lightboxOverlay.classList.remove('open');
    ui.lightboxOverlay.setAttribute('aria-hidden', 'true');
    setInert(ui.lightboxOverlay, true);
    setTimeout(() => {
      if (!state.lightbox.open && ui.lightboxOverlay) ui.lightboxOverlay.innerHTML = '';
    }, 200);
  }

  function stepLightbox(delta) {
    if (!state.lightbox?.open || state.lightbox.urls.length <= 1) return;
    const len = state.lightbox.urls.length;
    state.lightbox.index = (state.lightbox.index + delta + len) % len;
    renderLightbox();
  }

  function renderLightbox() {
    if (!ui.lightboxOverlay || !state.lightbox?.open) return;
    const { urls, index, title } = state.lightbox;
    const current = urls[index] || '';
    const canOpenExternal = /^https?:\/\//i.test(current);
    ui.lightboxOverlay.innerHTML = `
      <div class="lightbox-head">
        <div class="lightbox-title" data-i18n-skip>${escapeHTML(title || L('图片预览', 'Image preview'))}</div>
        ${urls.length > 1 ? `<span class="lightbox-counter">${index + 1} / ${urls.length}</span>` : ''}
        ${canOpenExternal ? `<button class="lightbox-btn" type="button" data-action="lightbox-open-original" data-url="${escapeAttr(current)}">${icon('external', 13)} <span>${L('打开原图', 'Open original')}</span></button>` : ''}
        <button class="lightbox-btn" type="button" data-action="close-lightbox" aria-label="${L('关闭', 'Close')}">${icon('close', 14)} <span>${L('关闭', 'Close')}</span></button>
      </div>
      ${urls.length > 1 ? `<button class="lightbox-nav prev" type="button" data-action="lightbox-prev" aria-label="${L('上一张', 'Previous')}">${icon('chevronLeft', 18)}</button>` : ''}
      <div class="lightbox-stage">
        <img class="lightbox-img" src="${escapeAttr(current)}" data-raw-src="${escapeAttr(current)}" data-action="close-lightbox" alt="" />
      </div>
      ${urls.length > 1 ? `<button class="lightbox-nav next" type="button" data-action="lightbox-next" aria-label="${L('下一张', 'Next')}">${icon('chevronRight', 18)}</button>` : ''}
    `;
  }

  // ---------------------------------------------------------------------------
  // Connection & status
  // ---------------------------------------------------------------------------

  function updateConnectionUi() {
    if (!ui.root) return;
    const connected = Boolean(state.config.databaseId);
    const label = state.connecting
      ? '正在连接 Notion…'
      : state.recordsError && !state.ready
        ? '连接异常，点击重试'
        : connected
          ? (state.config.databaseTitle || '速记收件箱')
          : '未连接 · 点击设置';
    if (ui.statusLabel) ui.statusLabel.textContent = label;
    if (ui.statusDot) {
      ui.statusDot.className = 'status-dot';
      if (state.connecting) ui.statusDot.classList.add('busy');
      else if (state.recordsError && !state.ready) ui.statusDot.classList.add('bad');
      else if (connected) ui.statusDot.classList.add('ok');
    }
    renderTargetSelects();
    if (ui.orbDot) ui.orbDot.classList.toggle('on', connected && !state.recordsError);
    if (ui.orbBadge) {
      const queued = queueCount();
      const relatedCount = (connected && !queued && state.config.memoryWakeup !== false && typeof findRelatedRecordsForPage === 'function')
        ? findRelatedRecordsForPage().length
        : 0;
      const showBadge = !connected || queued > 0 || relatedCount > 0;
      ui.orbBadge.classList.toggle('on', showBadge);
      ui.orbBadge.textContent = !connected
        ? '!'
        : queued > 99 ? '99+' : queued ? String(queued)
        : relatedCount > 9 ? '9+' : relatedCount ? String(relatedCount) : '';
      ui.orbBadge.title = queued
        ? L(`${queued} 条待发送`, `${queued} queued`)
        : relatedCount ? L(`本页关联 ${relatedCount} 条历史速记`, `${relatedCount} related notes`) : '';
    }
    if (typeof refreshPageContextBanners === 'function') refreshPageContextBanners();
    if (ui.recordsSearch && ui.shadow?.activeElement !== ui.recordsSearch) ui.recordsSearch.value = state.search;
    if (ui.searchClear) ui.searchClear.classList.toggle('on', Boolean(state.search));
    updateTabCount();
  }

  function hydrateCache() {
    const cache = state.cache;
    if (Array.isArray(cache.records) && cache.records.length && (!cache.databaseId || cache.databaseId === state.config.databaseId)) {
      state.records = cache.records.slice();
      state.recordsLoaded = Boolean(cache.fetchedAt);
    }
  }
