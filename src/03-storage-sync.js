  // ---------------------------------------------------------------------------
  // Storage & Multi-tab Synchronization
  // ---------------------------------------------------------------------------

  const storage = {
    get(key, fallback) {
      try {
        if (typeof GM_getValue === 'function') {
          const value = GM_getValue(key, null);
          if (value == null) return fallback;
          return typeof value === 'string' ? JSON.parse(value) : value;
        }
        const raw = localStorage.getItem(`nqc:${key}`);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        const serialized = JSON.stringify(value);
        if (typeof GM_setValue === 'function') {
          GM_setValue(key, serialized);
          return;
        }
        localStorage.setItem(`nqc:${key}`, serialized);
      } catch (_) {
        // Storage can be unavailable in private windows; the app still works
        // for the current page.
      }
    },
    remove(key) {
      try {
        if (typeof GM_deleteValue === 'function') {
          GM_deleteValue(key);
          return;
        }
        localStorage.removeItem(`nqc:${key}`);
      } catch (_) {}
    }
  };

  function normalizeAIConfig(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const merge = (kind) => {
      const value = source[kind] && typeof source[kind] === 'object' ? source[kind] : {};
      return Object.assign({}, AI_DEFAULTS[kind], value);
    };
    return { translate: merge('translate'), general: merge('general') };
  }

  function copyAIConfig(source) {
    const ai = source || AI_DEFAULTS;
    return {
      translate: Object.assign({}, AI_DEFAULTS.translate, ai.translate || {}),
      general: Object.assign({}, AI_DEFAULTS.general, ai.general || {})
    };
  }

  function normalizeConfigObject(saved) {
    const config = Object.assign({}, DEFAULT_CONFIG, saved || {});
    config.ai = normalizeAIConfig(saved?.ai);
    const domains = Array.isArray(saved?.blockedDomains)
      ? saved.blockedDomains.map(normalizeDomain).filter(Boolean)
      : [];
    config.blockedDomains = [...new Set(domains)].slice(0, 200);
    config.blockMode = saved?.blockMode === 'loose' ? 'loose' : 'strict';
    config.richSelection = saved?.richSelection !== false;
    config.panelPinned = Boolean(saved?.panelPinned);
    config.panelPosition = (
      saved?.panelPosition
      && Number.isFinite(Number(saved.panelPosition.x))
      && Number.isFinite(Number(saved.panelPosition.y))
    )
      ? { x: Math.round(Number(saved.panelPosition.x)), y: Math.round(Number(saved.panelPosition.y)) }
      : null;
    const shortcuts = saved?.shortcuts && typeof saved.shortcuts === 'object' ? saved.shortcuts : {};
    config.shortcuts = {
      panel: normalizeShortcut(shortcuts.panel, DEFAULT_CONFIG.shortcuts.panel),
      save: normalizeShortcut(shortcuts.save, DEFAULT_CONFIG.shortcuts.save),
      region: normalizeShortcut(shortcuts.region, DEFAULT_CONFIG.shortcuts.region)
    };
    config.saveTargets = Array.isArray(saved?.saveTargets)
      ? saved.saveTargets.filter((item) => item && item.databaseId).map((item) => ({
        databaseId: String(item.databaseId),
        name: String(item.name || item.databaseTitle || 'Notion 数据库'),
        databaseTitle: String(item.databaseTitle || item.name || '速记收件箱')
      })).slice(0, 20)
      : [];
    if (config.databaseId && !config.saveTargets.some((item) => item.databaseId === config.databaseId)) {
      config.saveTargets.unshift({
        databaseId: config.databaseId,
        name: config.databaseTitle || '速记收件箱',
        databaseTitle: config.databaseTitle || '速记收件箱'
      });
    }
    config.templates = Array.isArray(saved?.templates)
      ? saved.templates.filter((item) => item && item.text).map((item) => ({
        id: String(item.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
        name: String(item.name || '模板'),
        text: String(item.text)
      })).slice(0, 30)
      : [];
    const savedCf = saved?.cf && typeof saved.cf === 'object' ? saved.cf : {};
    const savedNotify = savedCf.notifyChannels && typeof savedCf.notifyChannels === 'object' ? savedCf.notifyChannels : {};
    const seenAddrs = new Set();
    const normMailAddrs = [];
    const rawMailAddrs = Array.isArray(savedCf.mailAddresses) ? savedCf.mailAddresses : [];
    for (const item of rawMailAddrs) {
      const addr = String(typeof item === 'string' ? item : item?.address || '').trim().toLowerCase();
      if (!addr || !addr.includes('@') || seenAddrs.has(addr)) continue;
      seenAddrs.add(addr);
      normMailAddrs.push({
        address: addr,
        createdAt: Number(item?.createdAt) || Date.now()
      });
    }
    const activeAddr = String(savedCf.mailActiveAddress || '').trim().toLowerCase();
    if (activeAddr && activeAddr.includes('@') && !seenAddrs.has(activeAddr)) {
      normMailAddrs.unshift({ address: activeAddr, createdAt: Date.now() });
    }
    const translateModelCustomized = Boolean(savedCf.translateModelCustomized);
    const resolvedTranslateAiModel = (!translateModelCustomized && (!savedCf.translateAiModel || savedCf.translateAiModel === '@cf/meta/llama-4-scout-17b-16e-instruct'))
      ? CF_DEFAULTS.translateAiModel
      : (savedCf.translateAiModel || CF_DEFAULTS.translateAiModel);
    config.cf = Object.assign({}, CF_DEFAULTS, savedCf, {
      translateAiModel: resolvedTranslateAiModel,
      translateModelCustomized,
      digestEnabled: Boolean(savedCf.digestEnabled), // Explicit opt-in only
      r2Enabled: Boolean(savedCf.r2Enabled),
      r2CompressWebp: savedCf.r2CompressWebp !== false,
      autoCloudSync: savedCf.autoCloudSync !== false,
      r2Layout: ['grid-2', 'grid-3', 'list'].includes(savedCf.r2Layout) ? savedCf.r2Layout : 'grid-2',
      r2SortBy: ['time-desc', 'time-asc', 'name-asc', 'name-desc', 'size-desc', 'size-asc'].includes(savedCf.r2SortBy) ? savedCf.r2SortBy : 'time-desc',
      mailAutoPoll: savedCf.mailAutoPoll !== false,
      mailAutoFillFlow: savedCf.mailAutoFillFlow !== false,
      mailActiveAddress: activeAddr || (normMailAddrs[0]?.address || ''),
      mailAddresses: normMailAddrs.slice(0, 100),
      notifyChannels: Object.assign({}, CF_NOTIFY_DEFAULTS, savedNotify)
    });
    config.configUpdatedAt = Number(saved?.configUpdatedAt) || 0;
    const savedFwd = saved?.forwarders && typeof saved.forwarders === 'object' ? saved.forwarders : {};
    config.forwarders = Object.assign({}, FORWARDER_DEFAULTS, savedFwd);
    config.memoryWakeup = saved?.memoryWakeup !== false;
    config.imageHoverGrab = saved?.imageHoverGrab !== false;
    config.webHighlight = saved?.webHighlight !== false;
    config.highlightColor = ['yellow', 'green', 'blue', 'pink'].includes(saved?.highlightColor) ? saved.highlightColor : 'yellow';
    config.askWithNotes = Boolean(saved?.askWithNotes);
    return config;
  }

  function loadCredentialVault() {
    const v = storage.get(APP.vaultKey, null);
    if (v && typeof v === 'object') return v;
    // Rescue fallback from current origin's localStorage if GM storage was freshly created
    try {
      const legacyRaw = localStorage.getItem(`nqc:${APP.storageKey}`);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (parsed && typeof parsed === 'object' && (parsed.token || parsed.cf?.workerUrl)) {
          return {
            token: parsed.token || '',
            databaseId: parsed.databaseId || '',
            databaseTitle: parsed.databaseTitle || '',
            databaseUrl: parsed.databaseUrl || '',
            parentPageId: parsed.parentPageId || '',
            parentPageTitle: parsed.parentPageTitle || '',
            notionConfigPageId: parsed.notionConfigPageId || '',
            workerUrl: parsed.cf?.workerUrl || '',
            workerToken: parsed.cf?.workerToken || '',
            r2PublicBase: parsed.cf?.r2PublicBase || '',
            mailDomain: parsed.cf?.mailDomain || ''
          };
        }
      }
    } catch (_) {}
    return {};
  }

  function persistCredentialVault(config, options = {}) {
    if (!config || typeof config !== 'object') return;
    const prev = loadCredentialVault();
    const allowClear = Boolean(options.allowClearVault);
    const keepOrUpdate = (nextVal, prevVal) => {
      const s = String(nextVal ?? '').trim();
      if (s) return s;
      return allowClear ? '' : String(prevVal ?? '').trim();
    };
    const nextVault = {
      token: keepOrUpdate(config.token, prev.token),
      databaseId: keepOrUpdate(config.databaseId, prev.databaseId),
      databaseTitle: keepOrUpdate(config.databaseTitle, prev.databaseTitle),
      databaseUrl: keepOrUpdate(config.databaseUrl, prev.databaseUrl),
      parentPageId: keepOrUpdate(config.parentPageId, prev.parentPageId),
      parentPageTitle: keepOrUpdate(config.parentPageTitle, prev.parentPageTitle),
      notionConfigPageId: keepOrUpdate(config.notionConfigPageId, prev.notionConfigPageId),
      workerUrl: keepOrUpdate(config.cf?.workerUrl, prev.workerUrl),
      workerToken: keepOrUpdate(config.cf?.workerToken, prev.workerToken),
      r2PublicBase: allowClear ? String(config.cf?.r2PublicBase || '').trim() : keepOrUpdate(config.cf?.r2PublicBase, prev.r2PublicBase),
      mailDomain: keepOrUpdate(config.cf?.mailDomain, prev.mailDomain),
      updatedAt: Date.now()
    };
    storage.set(APP.vaultKey, nextVault);
  }

  function hydrateConfigFromVault(config) {
    const vault = loadCredentialVault();
    if (!vault || typeof vault !== 'object') return config;
    const next = Object.assign({}, config);
    if (!next.token && vault.token) next.token = vault.token;
    if (!next.databaseId && vault.databaseId) next.databaseId = vault.databaseId;
    if ((!next.databaseTitle || next.databaseTitle === '速记收件箱') && vault.databaseTitle) next.databaseTitle = vault.databaseTitle;
    if (!next.databaseUrl && vault.databaseUrl) next.databaseUrl = vault.databaseUrl;
    if (!next.parentPageId && vault.parentPageId) next.parentPageId = vault.parentPageId;
    if (!next.parentPageTitle && vault.parentPageTitle) next.parentPageTitle = vault.parentPageTitle;
    if (!next.notionConfigPageId && vault.notionConfigPageId) next.notionConfigPageId = vault.notionConfigPageId;
    if (next.databaseId) next.welcomeDismissed = true;
    next.cf = Object.assign({}, next.cf || {});
    if (!next.cf.workerUrl && vault.workerUrl) next.cf.workerUrl = vault.workerUrl;
    if (!next.cf.workerToken && vault.workerToken) next.cf.workerToken = vault.workerToken;
    if (!next.cf.r2PublicBase && vault.r2PublicBase) next.cf.r2PublicBase = vault.r2PublicBase;
    if (!next.cf.mailDomain && vault.mailDomain) next.cf.mailDomain = vault.mailDomain;
    return normalizeConfigObject(next);
  }

  function loadConfig() {
    const base = normalizeConfigObject(storage.get(APP.storageKey, {}));
    const hydrated = hydrateConfigFromVault(base);
    persistCredentialVault(hydrated);
    return hydrated;
  }

  let suppressStorageSync = false;
  let lastSelfSavedConfigRaw = '';

  function saveConfig(patch, options = {}) {
    // Merge against latest stored config first so concurrent edits in other
    // tabs (e.g. adding a template or blocklist entry) are never overwritten.
    const latestStored = storage.get(APP.storageKey, null);
    const base = latestStored && typeof latestStored === 'object'
      ? normalizeConfigObject(latestStored)
      : state.config;
    const stampedPatch = Object.assign({}, patch || {});
    if (!options.fromCloudSync) {
      stampedPatch.configUpdatedAt = Date.now();
    }
    state.config = normalizeConfigObject(Object.assign({}, base, state.config, stampedPatch));
    lastSelfSavedConfigRaw = JSON.stringify(state.config);
    suppressStorageSync = true;
    try {
      storage.set(APP.storageKey, state.config);
      persistCredentialVault(state.config, options);
    } finally {
      suppressStorageSync = false;
    }
    applyTheme();
    updateConnectionUi();
    if (typeof syncPanelPinUi === 'function') {
      syncPanelPinUi();
    }
    if (typeof syncHostHighlightObserver === 'function') {
      syncHostHighlightObserver();
    }
    if (!options.fromCloudSync && typeof scheduleAutoCloudSettingsPush === 'function') {
      scheduleAutoCloudSettingsPush();
    }
  }

  function loadCache() {
    const cache = storage.get(APP.cacheKey, {});
    return Object.assign({ records: [], fetchedAt: 0 }, cache || {});
  }

  function saveCache(patch) {
    state.cache = Object.assign({}, state.cache, patch || {});
    suppressStorageSync = true;
    try {
      storage.set(APP.cacheKey, state.cache);
    } finally {
      suppressStorageSync = false;
    }
  }

  function loadExtras() {
    const drafts = storage.get(APP.draftKey, {});
    const queue = storage.get(APP.queueKey, []);
    const meta = storage.get(APP.metaKey, {});
    const pageStore = storage.get(APP.highlightsKey, {});
    state.drafts = drafts && typeof drafts === 'object' ? drafts : {};
    state.queue = Array.isArray(queue) ? queue.filter((item) => item && item.text && item.databaseId) : [];
    state.meta = meta && typeof meta === 'object' ? meta : {};
    state.pageStore = pageStore && typeof pageStore === 'object' ? pageStore : {};
  }

  function persistPageStore(options = {}) {
    const latest = storage.get(APP.highlightsKey, {});
    const merged = Object.assign({}, latest && typeof latest === 'object' ? latest : {}, state.pageStore || {});
    // Keep at most 180 recent page entries to prevent storage bloat
    const entries = Object.entries(merged)
      .filter(([, val]) => val && ((Array.isArray(val.highlights) && val.highlights.length) || val.bookmark))
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
      .slice(0, 180);
    state.pageStore = Object.fromEntries(entries);
    suppressStorageSync = true;
    try {
      storage.set(APP.highlightsKey, state.pageStore);
    } finally {
      suppressStorageSync = false;
    }
    if (typeof syncHostHighlightObserver === 'function') {
      syncHostHighlightObserver();
    }
    if (!options.fromCloudSync && typeof scheduleAutoCloudSettingsPush === 'function') {
      scheduleAutoCloudSettingsPush();
    }
  }

  function persistDrafts() {
    const latest = storage.get(APP.draftKey, {});
    const merged = Object.assign({}, latest && typeof latest === 'object' ? latest : {}, state.drafts || {});
    if (!state.drafts?.composer) delete merged.composer;
    merged.edits = Object.assign(
      {},
      latest?.edits && typeof latest.edits === 'object' ? latest.edits : {},
      state.drafts?.edits && typeof state.drafts.edits === 'object' ? state.drafts.edits : {}
    );
    state.drafts = merged;
    suppressStorageSync = true;
    try {
      storage.set(APP.draftKey, state.drafts);
    } finally {
      suppressStorageSync = false;
    }
  }

  function persistQueue() {
    suppressStorageSync = true;
    try {
      storage.set(APP.queueKey, state.queue || []);
    } finally {
      suppressStorageSync = false;
    }
    updateConnectionUi();
  }

  function persistMeta(options = {}) {
    const latest = storage.get(APP.metaKey, {});
    const base = latest && typeof latest === 'object' ? latest : {};
    const merged = Object.assign({}, base);
    for (const [id, entry] of Object.entries(state.meta || {})) {
      const prev = merged[id];
      if (!prev || (entry?.updatedAt || 0) >= (prev?.updatedAt || 0)) {
        merged[id] = entry;
      }
    }
    state.meta = merged;
    suppressStorageSync = true;
    try {
      storage.set(APP.metaKey, state.meta);
    } finally {
      suppressStorageSync = false;
    }
    if (typeof syncHostHighlightObserver === 'function') {
      syncHostHighlightObserver();
    }
    if (!options.fromCloudSync && typeof scheduleAutoCloudSettingsPush === 'function') {
      scheduleAutoCloudSettingsPush();
    }
  }

  function handleExternalStorageChange(key, rawNewValue) {
    if (suppressStorageSync || !state.mounted) return;
    let parsed = null;
    try {
      parsed = typeof rawNewValue === 'string' ? JSON.parse(rawNewValue) : rawNewValue;
    } catch (_) {
      return;
    }
    if (!parsed) return;

    if (key === APP.storageKey) {
      const incomingRaw = typeof rawNewValue === 'string' ? rawNewValue : JSON.stringify(parsed);
      if (lastSelfSavedConfigRaw && incomingRaw === lastSelfSavedConfigRaw) {
        return;
      }
      const prevDb = state.config.databaseId;
      const prevToken = state.config.token;
      const prevLang = state.config.language;
      state.config = normalizeConfigObject(parsed);
      if (state.config.token !== prevToken) {
        state.api = state.config.token ? new NotionAPI(state.config.token) : null;
        state.ready = false;
      }
      if (state.config.databaseId !== prevDb) {
        state.ready = false;
        state.schema = null;
        state.recordsLoaded = false;
      }
      applyTheme();
      updateOrbVisibility();
      updateConnectionUi();
      renderComposer();
      if (isHostBlocked(location.hostname)) hideSelectionPill();
      if (state.view === 'settings') refreshSettingsView();
      if (state.config.language !== prevLang) applyLanguageDom();
      return;
    }

    if (key === APP.metaKey && typeof parsed === 'object') {
      state.meta = parsed;
      if (ui.recordList) renderRecords();
      return;
    }

    if (key === APP.queueKey && Array.isArray(parsed)) {
      state.queue = parsed.filter((item) => item && item.text && item.databaseId);
      updateConnectionUi();
      if (state.view === 'settings') refreshSettingsView();
      return;
    }

    if (key === APP.cacheKey && typeof parsed === 'object') {
      state.cache = Object.assign({ records: [], fetchedAt: 0 }, parsed);
      if (Array.isArray(parsed.records) && (!parsed.databaseId || parsed.databaseId === state.config.databaseId)) {
        state.records = parsed.records.slice();
        if (ui.recordList) renderRecords();
        updateConnectionUi();
      }
      return;
    }

    if (key === APP.highlightsKey && typeof parsed === 'object') {
      state.pageStore = parsed;
      if (typeof restorePageHighlights === 'function') restorePageHighlights();
      if (typeof refreshPageContextBanners === 'function') refreshPageContextBanners();
      return;
    }

    if (key === APP.hotBundleKey && parsed && typeof parsed === 'object') {
      if (typeof handleRemoteHotBundleEvent === 'function') handleRemoteHotBundleEvent(parsed);
      return;
    }

    if (key === APP.syncReloadKey && parsed && typeof parsed === 'object') {
      if (typeof handleRemoteSyncReloadEvent === 'function') handleRemoteSyncReloadEvent(parsed);
      return;
    }

    if (key === APP.highestVerKey && typeof parsed === 'string') {
      if (typeof handleRemoteHighestVersionEvent === 'function') handleRemoteHighestVersionEvent(parsed);
    }
  }

  const gmSyncListenerIds = [];

  function teardownStorageSync() {
    if (typeof GM_removeValueChangeListener === 'function') {
      while (gmSyncListenerIds.length) {
        const id = gmSyncListenerIds.pop();
        try { GM_removeValueChangeListener(id); } catch (_) {}
      }
    }
  }

  function setupStorageSync() {
    const keys = [
      APP.storageKey,
      APP.metaKey,
      APP.queueKey,
      APP.cacheKey,
      APP.highlightsKey,
      APP.hotBundleKey,
      APP.syncReloadKey,
      APP.highestVerKey
    ];
    if (typeof GM_addValueChangeListener === 'function') {
      for (const key of keys) {
        try {
          const listenerId = GM_addValueChangeListener(key, (_name, _oldVal, newVal, remote) => {
            if (!suppressStorageSync && remote !== false) handleExternalStorageChange(key, newVal);
          });
          if (listenerId != null) gmSyncListenerIds.push(listenerId);
        } catch (_) {}
      }
    }
    window.addEventListener('storage', (event) => {
      if (!event.key || !event.key.startsWith('nqc:')) return;
      handleExternalStorageChange(event.key.slice(4), event.newValue);
    }, sigOpt({ passive: true }));
  }

  function metaFor(recordId) {
    const value = state.meta?.[recordId];
    return {
      favorite: Boolean(value?.favorite),
      tags: Array.isArray(value?.tags) ? value.tags.filter(Boolean) : []
    };
  }

  function setRecordMeta(recordId, patch) {
    if (!recordId) return;
    const current = metaFor(recordId);
    state.meta[recordId] = Object.assign({}, current, patch || {}, { updatedAt: Date.now() });
    persistMeta();
  }

  function parseTags(value) {
    return [...new Set(
      String(value || '')
        .split(/[,，;\n]/)
        .map((tag) => tag.replace(/^[#\s-]+|[.。]+$/g, '').trim())
        .filter((tag) => tag && tag.length <= 30)
    )].slice(0, 12);
  }

  let draftTimer = 0;
  function scheduleDraftSave(kind) {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => saveDraftNow(kind), 420);
  }

  function saveDraftNow(kind) {
    const databaseId = state.config.databaseId || '';
    if (kind === 'composer') {
      const composer = state.composer;
      const hasContent = Boolean(composer.text.trim() || composer.tags.trim() || composer.source || composer.type !== 'paragraph');
      if (!hasContent) {
        if (state.drafts.composer) {
          delete state.drafts.composer;
          persistDrafts();
        }
        return;
      }
      state.drafts.composer = {
        databaseId,
        text: composer.text,
        tags: composer.tags || '',
        type: composer.type,
        source: composer.source || null,
        language: composer.language,
        checked: composer.checked,
        updatedAt: Date.now()
      };
      persistDrafts();
      return;
    }
    if (kind === 'edit' && state.edit?.record?.id) {
      const edit = state.edit;
      state.drafts.edits = state.drafts.edits && typeof state.drafts.edits === 'object' ? state.drafts.edits : {};
      state.drafts.edits[edit.record.id] = {
        databaseId,
        text: edit.text,
        typeId: edit.typeId,
        checked: edit.checked,
        language: edit.language,
        updatedAt: Date.now()
      };
      persistDrafts();
    }
  }

  function clearComposerDraft() {
    if (!state.drafts.composer) return;
    delete state.drafts.composer;
    persistDrafts();
  }

  function clearEditDraft(recordId) {
    if (!recordId || !state.drafts.edits?.[recordId]) return;
    const latest = storage.get(APP.draftKey, {});
    if (latest?.edits?.[recordId]) {
      delete latest.edits[recordId];
      storage.set(APP.draftKey, latest);
    }
    delete state.drafts.edits[recordId];
  }

  function restoreComposerDraft() {
    const draft = state.drafts?.composer;
    if (!draft || (!draft.text?.trim() && !draft.tags?.trim())) return false;
    if (draft.databaseId && draft.databaseId !== state.config.databaseId) return false;
    state.composer.text = String(draft.text || '');
    state.composer.tags = String(draft.tags || '');
    state.composer.type = getType(draft.type).id;
    state.composer.source = draft.source || null;
    state.composer.language = normalizeLanguage(draft.language || 'plain text');
    state.composer.checked = Boolean(draft.checked);
    return true;
  }

  function queueCount(databaseId = state.config.databaseId) {
    return (state.queue || []).filter((item) => !databaseId || item.databaseId === databaseId).length;
  }

  function queueableError(error) {
    const status = Number(error?.status);
    if (!status) return true;
    return status === 408 || status === 429 || status >= 500;
  }

  function enqueueRecord(item, error) {
    const entry = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      databaseId: item.databaseId || state.config.databaseId,
      mode: item.mode === 'append' ? 'append' : 'create',
      targetRecordId: item.targetRecordId || '',
      typeId: item.typeId || 'paragraph',
      text: String(item.text || ''),
      source: item.source || null,
      options: item.options || {},
      createdAt: new Date().toISOString(),
      attempts: 0,
      lastError: error?.message || ''
    };
    if (!entry.databaseId || !entry.text.trim()) return false;
    const latest = storage.get(APP.queueKey, []);
    state.queue = (Array.isArray(latest) ? latest : state.queue || []).concat(entry);
    persistQueue();
    return true;
  }

  async function flushQueue(options = {}) {
    if (state.queueFlushing || !state.api || !state.config.databaseId) return;
    const pending = (state.queue || []).filter((item) => item.databaseId === state.config.databaseId);
    if (!pending.length) return;
    state.queueFlushing = true;
    let sent = 0;
    let failed = 0;
    try {
      for (const item of pending) {
        try {
          if (item.mode === 'append' && item.targetRecordId) {
            const target = findRecordById(item.targetRecordId) || { id: item.targetRecordId, content: '', title: '' };
            await appendToRecord(target, item.typeId, item.text, Object.assign({}, item.options, { fromQueue: true }));
          } else {
            await createRecord(item.typeId, item.text, item.source, Object.assign({}, item.options, { fromQueue: true }));
          }
          state.queue = state.queue.filter((entry) => entry.id !== item.id);
          sent += 1;
          persistQueue();
        } catch (error) {
          failed += 1;
          item.attempts = (item.attempts || 0) + 1;
          item.lastError = error?.message || '';
          persistQueue();
          if (!queueableError(error)) break;
        }
      }
    } finally {
      state.queueFlushing = false;
      updateConnectionUi();
      renderRecords();
    }
    if (sent && !options.silent) {
      toast(L(`已发送 ${sent} 条离线速记`, `Sent ${sent} queued note${sent === 1 ? '' : 's'}`), { type: 'success' });
    } else if (failed && !options.silent) {
      toast(L(`还有 ${queueCount()} 条待发送，稍后自动重试`, `${queueCount()} note${queueCount() === 1 ? '' : 's'} still queued`), { type: 'error' });
    }
  }
