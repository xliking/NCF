  // ---------------------------------------------------------------------------
  // Boot, Menu Commands & Public API
  // ---------------------------------------------------------------------------

  const bootTimers = [];

  function scheduleBootTimer(fn, delay) {
    const id = setTimeout(() => {
      const idx = bootTimers.indexOf(id);
      if (idx >= 0) bootTimers.splice(idx, 1);
      if (!state.mounted) return;
      fn();
    }, delay);
    bootTimers.push(id);
    return id;
  }

  function unmountCurrentInstance(preserveUi = true, extra = {}) {
    while (bootTimers.length) {
      try { clearTimeout(bootTimers.pop()); } catch (_) {}
    }
    if (!state.mounted) {
      delete window.__NQC_UNMOUNT__;
      delete window.__NQC_LOADED__;
      delete window.__NQC_READY__;
      return;
    }
    try {
      if (preserveUi) {
        window.__NQC_HOTSWAP_STATE__ = {
          panelOpen: Boolean(state.panelOpen),
          tab: state.tab || 'capture',
          view: state.view || 'main',
          settingsPage: state.settingsPage || '',
          settingsNavStack: Array.isArray(state.settingsNavStack) ? state.settingsNavStack.slice() : [],
          upgradedTo: extra.upgradedTo || '',
          silentToast: Boolean(extra.silentToast)
        };
      }
      saveDraftNow('composer');
      if (state.edit) saveDraftNow('edit');
    } catch (_) {}
    try { if (typeof stopAIRequest === 'function') stopAIRequest(); } catch (_) {}
    try { state.selectionTranslate?.abortCurrent?.(); } catch (_) {}
    try { lifecycleController?.abort(); } catch (_) {}
    try { clearInterval(tempMailPollTimer); } catch (_) {}
    try { if (typeof stopAutoOtpFillFlow === 'function') stopAutoOtpFillFlow(); } catch (_) {}
    try { if (typeof cancelRegionCapture === 'function') cancelRegionCapture(); } catch (_) {}
    try { clearTimeout(selectionPillTimer); } catch (_) {}
    try { clearTimeout(orbTooltipTimer); } catch (_) {}
    try { clearTimeout(autoCloudPushTimer); } catch (_) {}
    try { clearTimeout(draftTimer); } catch (_) {}
    try { if (typeof teardownStorageSync === 'function') teardownStorageSync(); } catch (_) {}
    try { i18nObserver?.disconnect(); } catch (_) {}
    try { hostDomObserver?.disconnect(); hostDomObserving = false; } catch (_) {}
    try { if (typeof stopImmersivePageTranslation === 'function' && state.immersiveTranslate?.active) stopImmersivePageTranslation({ silent: true }); } catch (_) {}
    try { if (typeof revokeAllObjectUrls === 'function') revokeAllObjectUrls(); } catch (_) {}
    try { ui?.host?.remove?.(); } catch (_) {}
    state.mounted = false;
    delete window.__NQC_UNMOUNT__;
    delete window.__NQC_LOADED__;
    delete window.__NQC_READY__;
  }

  function restorePostUpgradeUiState() {
    let snap = window.__NQC_HOTSWAP_STATE__ || null;
    let fromReload = false;
    delete window.__NQC_HOTSWAP_STATE__;
    if (!snap && typeof sessionStorage !== 'undefined') {
      try {
        const raw = sessionStorage.getItem('nqc:reopen_after_update');
        if (raw) {
          sessionStorage.removeItem('nqc:reopen_after_update');
          const parsed = JSON.parse(raw);
          if (parsed && Date.now() - Number(parsed.at || 0) < 60000) {
            const didUpgrade = !parsed.version || compareSemver(APP.version, String(parsed.version)) >= 0;
            snap = Object.assign({ panelOpen: true }, parsed, {
              upgradedTo: didUpgrade ? APP.version : ''
            });
            fromReload = true;
          }
        }
      } catch (_) {}
    }
    if (!snap) return false;
    if (snap.panelOpen) {
      openPanel(snap.tab || 'capture', { allowDisconnected: true });
      if (snap.view === 'settings') {
        if (snap.settingsPage) {
          const savedNavStack = Array.isArray(snap.settingsNavStack) && snap.settingsNavStack.length
            ? snap.settingsNavStack.slice()
            : ['__SETTINGS_ROOT__'];
          openCFSettingsPage(snap.settingsPage);
          state.settingsNavStack = savedNavStack;
        } else {
          openSettings();
        }
      }
    }
    if (snap.upgradedTo && !snap.silentToast) {
      const msg = fromReload
        ? L(`🎉 已同步升级至 v${APP.version}`, `🎉 Updated to v${APP.version}!`)
        : L(`🎉 已自动热升级至 v${APP.version}（无需手动刷新页面）`, `🎉 Live-upgraded to v${APP.version} without page reload!`);
      toast(msg, {
        type: 'success',
        timeout: 4500
      });
    }
    return true;
  }

  function boot() {
    if (state.mounted) return;
    // Fast-path: if a newer hot-swapped bundle is stored across tabs and Tampermonkey hasn't updated yet, boot directly into the newer bundle!
    if (!window.__NQC_BOOT_FROM_HOT__) {
      try {
        const hotBundle = storage.get(APP.hotBundleKey, null);
        if (hotBundle?.code && hotBundle?.version && compareSemver(String(hotBundle.version), APP.version) > 0) {
          let originValid = true;
          if (hotBundle.sourceKind !== 'github' && hotBundle.origin) {
            const rawSavedCfg = storage.get(APP.storageKey, null);
            const storedWorkerOrigin = normalizeWorkerBase(rawSavedCfg?.cf?.workerUrl || APP.defaultUpdateOrigin || '');
            if (storedWorkerOrigin && normalizeWorkerBase(hotBundle.origin) !== storedWorkerOrigin) {
              originValid = false;
            }
          }
          if (originValid) {
            const prevHotswapSnap = window.__NQC_HOTSWAP_STATE__;
            if (!state.mounted) {
              delete window.__NQC_LOADED__;
            }
            window.__NQC_BOOT_FROM_HOT__ = true;
            const bootedNew = tryHotSwapWithCode(hotBundle.code, hotBundle.version, { silent: true });
            window.__NQC_BOOT_FROM_HOT__ = false;
            if (bootedNew?.ok && window.__NQC_LOADED__) return;
            window.__NQC_LOADED__ = true;
            if (prevHotswapSnap !== undefined) {
              window.__NQC_HOTSWAP_STATE__ = prevHotswapSnap;
            } else {
              delete window.__NQC_HOTSWAP_STATE__;
            }
            if (typeof ensureFreshLifecycleSignal === 'function') {
              ensureFreshLifecycleSignal();
            }
          }
        }
      } catch (_) {
        window.__NQC_BOOT_FROM_HOT__ = false;
        window.__NQC_LOADED__ = true;
        if (typeof ensureFreshLifecycleSignal === 'function') {
          ensureFreshLifecycleSignal();
        }
      }
    }
    if (typeof window.__NQC_UNMOUNT__ === 'function') {
      try { window.__NQC_UNMOUNT__(true); } catch (_) {}
    }
    window.__NQC_LOADED__ = true;
    if (typeof ensureFreshLifecycleSignal === 'function') {
      ensureFreshLifecycleSignal();
    }
    try {
      state.config = loadConfig();
      state.cache = loadCache();
      loadExtras();
      state.records = Array.isArray(state.cache.records) ? state.cache.records.slice() : [];
      state.composer.type = getType(state.config.lastUsedType || 'paragraph').id;
      state.composer.language = 'plain text';
      state.mini.highlightColor = state.config.highlightColor || 'yellow';
      state.imgTranslate.target = state.config.imgTranslateTarget || 'en';
      restoreComposerDraft();
      state.setup.token = state.config.token || '';
      state.setup.databaseName = state.config.databaseTitle || '速记收件箱';
      mount();
      bindHostEnhancementEvents();
      setupStorageSync();
      window.__NQC_UNMOUNT__ = unmountCurrentInstance;

      // Announce highest active version across tabs & clean stale hot bundle only once Tampermonkey itself caught up
      try {
        const hotBundle = storage.get(APP.hotBundleKey, null);
        const tmVer = typeof GM_info !== 'undefined' ? String(GM_info?.script?.version || '').trim() : '';
        if (
          !window.__NQC_BOOT_FROM_HOT__
          && hotBundle?.version
          && tmVer
          && compareSemver(tmVer, String(hotBundle.version)) >= 0
        ) {
          storage.remove(APP.hotBundleKey);
        }
        const prevHighest = String(storage.get(APP.highestVerKey, '') || '');
        if (!prevHighest || compareSemver(APP.version, prevHighest) > 0) {
          storage.set(APP.highestVerKey, APP.version);
        }
      } catch (_) {}

      window.addEventListener('focus', onUpgradeWindowFocusReturn, sigOpt({ passive: true }));
      document.addEventListener('visibilitychange', onUpgradeWindowFocusReturn, sigOpt({ passive: true }));
      restorePostUpgradeUiState();
      scheduleBootTimer(() => {
        const entry = currentPageStoreEntry();
        if (entry?.highlights?.length) {
          restorePageHighlights();
          scheduleBootTimer(() => restorePageHighlights(), 1150);
          scheduleBootTimer(() => restorePageHighlights(), 2950);
        }
        refreshPageContextBanners();
        const bm = entry?.bookmark;
        if (bm && bm.ratio > 0.05 && !isHostBlocked(location.hostname)) {
          const pct = `${Math.round((bm.ratio || 0) * 100)}%`;
          toast(L(`检测到上次阅读进度（${pct}）`, `Saved reading position (${pct})`), {
            timeout: 7500,
            actionLabel: L('跳转续读', 'Resume'),
            onAction: () => jumpToReadingBookmark()
          });
        }
      }, 450);
      startTempMailAutoPoll();
      scheduleBootTimer(async () => {
        if (state.config.token && (!cfWorkerReady() || !state.config.databaseId) && typeof pullCFConfigFromNotion === 'function') {
          await pullCFConfigFromNotion(state.config.token, { silent: true });
        } else if (typeof cfWorkerReady === 'function' && cfWorkerReady() && typeof pullAndMergeAutoCloudSettings === 'function') {
          await pullAndMergeAutoCloudSettings({ silent: true, bootAuto: true });
          if (!state.mounted) return;
          if (state.config.token && !state.config.notionConfigPageId && typeof syncCFConfigToNotion === 'function') {
            syncCFConfigToNotion({ silent: true });
          }
        }
      }, 650);
      scheduleBootTimer(() => {
        if (typeof checkScriptVersion === 'function') {
          checkScriptVersion({ silent: true });
        }
      }, 900);
      const isWorkerSetupRoute = () => /^\/(?:setup|guide|init)\/?$/.test(location.pathname || '');
      if (!state.config.databaseId && !state.config.welcomeDismissed && !isWorkerSetupRoute()) {
        scheduleBootTimer(() => {
          if (!state.setup.open && !state.panelOpen && document.visibilityState !== 'hidden') {
            openSetup(1);
          }
        }, 1000);
      }
      const syncSetupDomFlags = () => {
        try {
          document.documentElement.setAttribute('data-nqc-ready', '1');
          document.documentElement.setAttribute('data-nqc-version', APP.version);
          if (isWorkerSetupRoute()) {
            const sameWorker = typeof cfWorkerReady === 'function'
              && cfWorkerReady()
              && normalizeWorkerBase(state.config.cf?.workerUrl) === normalizeWorkerBase(location.origin);
            document.documentElement.setAttribute('data-nqc-cf-connected', sameWorker ? '1' : '0');
          }
        } catch (_) {}
      };
      let setupAutoConnectInflight = false;
      let lastAutoConnectedKey = '';
      const handleSetupAutoConnectPayload = (detail) => {
        const workerUrl = normalizeWorkerBase(detail?.workerUrl || '');
        const workerToken = String(detail?.workerToken || '').trim();
        if (!workerUrl || !workerToken || workerUrl !== normalizeWorkerBase(location.origin)) return;
        const connectKey = `${workerUrl}|${workerToken}`;
        if (setupAutoConnectInflight || lastAutoConnectedKey === connectKey) return;
        setupAutoConnectInflight = true;
        cfWorkerRequest('GET', '/api/ping', undefined, { workerUrl, workerToken })
          .then(async (pingRes) => {
            if (!state.mounted) return;
            lastAutoConnectedKey = connectKey;
            const r2Enabled = Boolean(pingRes?.capabilities?.r2 || state.config.cf?.r2Enabled);
            saveConfig({ cf: Object.assign({}, state.config.cf, { workerUrl, workerToken, r2Enabled }) }, { fromCloudSync: true });
            syncSetupDomFlags();
            await pullAndMergeAutoCloudSettings({ workerUrl, workerToken, onConnect: true, silent: true });
            if (!state.mounted) return;
            if (state.config.token && typeof syncCFConfigToNotion === 'function') {
              syncCFConfigToNotion({ workerUrl, workerToken, silent: true });
            }
            if (state.setup?.open) closeSetup({ silent: true });
            openPanel('tools', { allowDisconnected: true });
            renderToolsPane();
            toast(L('🎉 NCF 云端已自动连接成功！免费 AI 与云端设置保存已全部开启', 'NCF Cloud connected automatically!'), { type: 'success', duration: 6000 });
          })
          .catch((err) => {
            if (!state.mounted) return;
            toast(err.message || L('自动连接验证失败', 'Auto-connect failed'), { type: 'error' });
          })
          .finally(() => {
            setupAutoConnectInflight = false;
          });
      };
      window.addEventListener('ncf:auto-connect', (ev) => {
        if (ev?.detail) handleSetupAutoConnectPayload(ev.detail);
      }, sigOpt());
      window.addEventListener('message', (ev) => {
        if (ev.origin !== location.origin) return;
        const data = ev.data;
        if (data && typeof data === 'object' && data.source === 'ncf-setup-page' && data.type === 'ncf:auto-connect') {
          handleSetupAutoConnectPayload(data);
        }
      }, sigOpt());
      exposeApi();
      registerMenuCommands();
      if (DEMO) demoHooks();
      window.__NQC_READY__ = true;
      syncSetupDomFlags();
    } catch (error) {
      console.error('[NCF] boot failed', error);
    }
  }

  function menuReadSelection() {
    const selection = readingSelection();
    if (!selection) {
      toast(L('先选中一段网页文字', 'Select some text on the page first'), { type: 'error' });
      return null;
    }
    return selection;
  }

  function menuSaveSelection() {
    const selection = menuReadSelection();
    if (!selection) return;
    state.selection = selection;
    state.mini.text = state.config.richSelection !== false ? (selection.markdown || selection.text) : selection.text;
    state.mini.type = defaultMiniTypeForSelection(selection);
    state.mini.source = currentPageSource();
    state.mini.rect = selection.rect;
    state.mini.error = '';
    openMini();
  }

  function menuTranslateSelection() {
    const selection = menuReadSelection();
    if (!selection) return;
    openAIWorkspace('translate', selection);
  }

  function menuAskSelection() {
    const selection = menuReadSelection();
    if (!selection) return;
    openAIWorkspace('ask', selection);
  }

  function menuBlockSite() {
    if (!location.hostname) return;
    addBlockedDomain(location.hostname);
  }

  function registerMenuCommands() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (window.__NQC_MENU_REGISTERED__) return;
    try {
      window.__NQC_MENU_REGISTERED__ = true;
      GM_registerMenuCommand(L('打开 / 关闭速记', 'Open / close capture'), () => window.__NQC__?.togglePanel?.());
      GM_registerMenuCommand(L('✂️ 框选网页截图识别（图表转表格 / 公式转 LaTeX）', '✂️ Region capture (Chart to Table / Formula to LaTeX)'), () => window.__NQC__?.startRegionCapture?.('auto'));
      GM_registerMenuCommand(L('✨ AI 总结当前网页', '✨ Summarize current page'), () => window.__NQC__?.summarizeCurrentPage?.());
      GM_registerMenuCommand(L('🌐 开启 / 关闭整页双语对照翻译', '🌐 Toggle bilingual page translation'), () => window.__NQC__?.toggleImmersivePageTranslation?.());
      GM_registerMenuCommand(L('📦 跨端文件空投箱（R2 扫码快传）', '📦 Cross-device R2 Airdrop'), () => {
        window.__NQC__?.openPanel?.('tools', { allowDisconnected: true });
        window.__NQC__?.openCFSettingsPage?.('cf-drop');
      });
      GM_registerMenuCommand(L('保存选中文字到 Notion', 'Save selection to Notion'), () => window.__NQC__?.menuSaveSelection?.());
      GM_registerMenuCommand(L('翻译选中文字', 'Translate selection'), () => window.__NQC__?.menuTranslateSelection?.());
      GM_registerMenuCommand(L('询问 AI', 'Ask AI'), () => window.__NQC__?.menuAskSelection?.());
      GM_registerMenuCommand(L('记录当前阅读进度书签', 'Save reading bookmark'), () => window.__NQC__?.saveReadingProgressBookmark?.());
      GM_registerMenuCommand(L('打开 CF 临时邮箱', 'Open CF Temp Mail'), () => window.__NQC__?.openTempMailView?.());
      GM_registerMenuCommand(L('版本管理 / 检查在线更新', 'Check for updates'), () => window.__NQC__?.openVersionManager?.());
      GM_registerMenuCommand(L('屏蔽当前网站', 'Block this site'), () => window.__NQC__?.menuBlockSite?.());
    } catch (_) {
      window.__NQC_MENU_REGISTERED__ = false;
    }
  }

  function exposeApi() {
    window.__NQC__ = {
      openPanel,
      closePanel,
      togglePanel,
      togglePanelPin,
      openSetup,
      closeSetup,
      openSettings,
      openCFSettingsPage,
      openVersionManager: () => openVersionManager(),
      openTempMailView,
      startAutoOtpFillFlow,
      stopAutoOtpFillFlow,
      startRegionCapture,
      cancelRegionCapture,
      finishRegionCaptureRect,
      openAI: openAIWorkspace,
      openAISettings,
      stopAI: stopAIRequest,
      isHostBlocked,
      openEdit,
      openLightbox,
      closeLightbox,
      resolveRecordImages,
      openTypeSheet,
      closeTypeSheet,
      setComposerContent,
      attachComposerImage,
      saveReadingProgressBookmark,
      jumpToReadingBookmark,
      restorePageHighlights,
      pushAutoCloudSettingsNow,
      pullAndMergeAutoCloudSettings,
      syncCFConfigToNotion,
      pullCFConfigFromNotion,
      summarizeCurrentPage,
      toggleImmersivePageTranslation,
      startImmersivePageTranslation,
      stopImmersivePageTranslation,
      uploadFileToCFDrop,
      uploadTextToCFDrop,
      encodeQrSvg,
      menuSaveSelection: () => menuSaveSelection(),
      menuTranslateSelection: () => menuTranslateSelection(),
      menuAskSelection: () => menuAskSelection(),
      menuBlockSite: () => menuBlockSite(),
      showMini(text, rect) {
        const safeRect = rect || {
          left: Math.max(24, window.innerWidth / 2 - 120),
          right: Math.max(24, window.innerWidth / 2 + 120),
          top: 300,
          bottom: 320,
          width: 240,
          height: 20
        };
        state.selection = {
          text,
          markdown: text,
          rect: safeRect
        };
        state.mini.text = text;
        state.mini.type = 'quote';
        state.mini.source = currentPageSource();
        state.mini.rect = safeRect;
        showSelectionPill(safeRect);
        setTimeout(openMini, 120);
      },
      ...(DEMO ? { state } : {}),
      toast
    };
    if (DEMO) {
      window.__NQC_DEBUG__ = {
        buildBlock,
        buildBlocks,
        parseInline,
        selectionToMarkdown,
        propertyPayload,
        resolveSchema,
        richTextToPlain,
        upgradeDatabaseSchema,
        stopAIRequest,
        encryptConfigWithPassphrase,
        decryptConfigWithPassphrase,
        retrieveRelevantNotesForAI,
        dispatchForwardersForRecord,
        sendToAnkiConnect,
        checkScriptVersion,
        readPerfState,
        patchPerfState,
        syncHostHighlightObserver,
        isHostHighlightObserving: () => hostDomObserving,
        tryHotSwapWithCode,
        isPageSafeToAutoReload,
        handleRemoteHotBundleEvent
      };
    }
  }

  function demoHooks() {
    const start = async () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get('setup')) {
        openSetup(Number(params.get('setup')) || 1);
        return;
      }
      if (params.get('settings')) {
        openPanel('capture');
        setTimeout(() => openSettings(), 280);
        return;
      }
      if (params.get('type')) {
        openPanel('capture');
        setTimeout(() => openTypeSheet('composer'), 700);
        return;
      }
      if (params.get('edit')) {
        openPanel('records');
        setTimeout(() => {
          if (state.records[0]) openEdit(state.records[0]);
        }, 800);
        return;
      }
      if (params.get('mini')) {
        setTimeout(() => {
          window.__NQC__.showMini(
            params.get('mini') === '1'
              ? '好的设计不是装饰，而是让每一次交互都显得理所当然。'
              : params.get('mini'),
            { left: 420, right: 820, top: 330, bottom: 358, width: 400, height: 28 }
          );
        }, 260);
        return;
      }
      if (params.get('panel')) {
        openPanel(params.get('tab') === 'records' ? 'records' : 'capture');
      }
    };
    setTimeout(start, 220);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
