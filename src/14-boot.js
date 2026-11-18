  // ---------------------------------------------------------------------------
  // Boot, Menu Commands & Public API
  // ---------------------------------------------------------------------------

  function boot() {
    if (state.mounted) return;
    try {
      state.config = loadConfig();
      state.cache = loadCache();
      loadExtras();
      state.records = Array.isArray(state.cache.records) ? state.cache.records.slice() : [];
      state.composer.type = getType(state.config.lastUsedType || 'paragraph').id;
      state.composer.language = 'plain text';
      state.mini.highlightColor = state.config.highlightColor || 'yellow';
      restoreComposerDraft();
      state.setup.token = state.config.token || '';
      state.setup.databaseName = state.config.databaseTitle || '速记收件箱';
      mount();
      bindHostEnhancementEvents();
      setupStorageSync();
      setTimeout(() => {
        const entry = currentPageStoreEntry();
        if (entry?.highlights?.length) {
          restorePageHighlights();
          setTimeout(() => restorePageHighlights(), 1150);
          setTimeout(() => restorePageHighlights(), 2950);
        }
        refreshPageContextBanners();
        const bm = entry?.bookmark;
        if (bm && (bm.ratio > 0.05 || bm.postNumber) && !isHostBlocked(location.hostname)) {
          const pct = `${Math.round((bm.ratio || 0) * 100)}%`;
          const floorLabel = bm.postNumber ? ` · #${bm.postNumber}楼` : '';
          toast(L(`检测到上次阅读进度（${pct}${floorLabel}）`, `Saved reading position (${pct}${floorLabel})`), {
            timeout: 7500,
            actionLabel: L('跳转续读', 'Resume'),
            onAction: () => jumpToReadingBookmark()
          });
        }
      }, 450);
      startTempMailAutoPoll();
      setTimeout(async () => {
        if (state.config.token && (!cfWorkerReady() || !state.config.databaseId) && typeof pullCFConfigFromNotion === 'function') {
          await pullCFConfigFromNotion(state.config.token, { silent: true });
        } else if (typeof cfWorkerReady === 'function' && cfWorkerReady() && typeof pullAndMergeAutoCloudSettings === 'function') {
          await pullAndMergeAutoCloudSettings({ silent: true, bootAuto: true });
          if (state.config.token && !state.config.notionConfigPageId && typeof syncCFConfigToNotion === 'function') {
            syncCFConfigToNotion({ silent: true });
          }
        }
      }, 650);
      setTimeout(() => {
        if (typeof checkScriptVersion === 'function') {
          checkScriptVersion({ silent: true });
        }
      }, 900);
      if (!state.config.databaseId && !state.config.welcomeDismissed && location.pathname !== '/setup') {
        setTimeout(() => {
          if (!state.setup.open && !state.panelOpen && document.visibilityState !== 'hidden') {
            openSetup(1);
          }
        }, 1000);
      }
      window.addEventListener('ncf:auto-connect', (ev) => {
        const detail = ev?.detail || {};
        const workerUrl = normalizeWorkerBase(detail.workerUrl || '');
        const workerToken = String(detail.workerToken || '').trim();
        if (!workerUrl || !workerToken || workerUrl !== normalizeWorkerBase(location.origin)) return;
        cfWorkerRequest('GET', '/api/ping', undefined, { workerUrl, workerToken })
          .then(async () => {
            saveConfig({ cf: Object.assign({}, state.config.cf, { workerUrl, workerToken, r2Enabled: true }) }, { fromCloudSync: true });
            await pullAndMergeAutoCloudSettings({ workerUrl, workerToken, onConnect: true, silent: true });
            if (state.config.token && typeof syncCFConfigToNotion === 'function') {
              syncCFConfigToNotion({ workerUrl, workerToken, silent: true });
            }
            openPanel('tools', { allowDisconnected: true });
            renderToolsPane();
            toast(L('🎉 NCF 云端已自动连接成功！免费 AI 与云端设置保存已全部开启', 'NCF Cloud connected automatically!'), { type: 'success', duration: 6000 });
          })
          .catch((err) => {
            toast(err.message || L('自动连接验证失败', 'Auto-connect failed'), { type: 'error' });
          });
      });
      exposeApi();
      registerMenuCommands();
      if (DEMO) demoHooks();
      window.__NQC_READY__ = true;
      document.documentElement.setAttribute('data-nqc-ready', '1');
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
    try {
      GM_registerMenuCommand(L('打开 / 关闭速记', 'Open / close capture'), () => togglePanel());
      GM_registerMenuCommand(L('保存选中文字到 Notion', 'Save selection to Notion'), () => menuSaveSelection());
      GM_registerMenuCommand(L('翻译选中文字', 'Translate selection'), () => menuTranslateSelection());
      GM_registerMenuCommand(L('询问 AI', 'Ask AI'), () => menuAskSelection());
      GM_registerMenuCommand(L('记录当前阅读进度书签', 'Save reading bookmark'), () => saveReadingProgressBookmark());
      GM_registerMenuCommand(L('打开 CF 临时邮箱', 'Open CF Temp Mail'), () => openTempMailView());
      GM_registerMenuCommand(L('版本管理 / 检查在线更新', 'Check for updates'), () => openVersionManager());
      if (isLinuxDoTopicPage()) {
        GM_registerMenuCommand('归档当前 Linux.do 帖子（主楼+精选回复）', () => archiveLinuxDoTopic('full'));
      }
      GM_registerMenuCommand(L('屏蔽当前网站', 'Block this site'), () => menuBlockSite());
    } catch (_) {}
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
      openTempMailView,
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
      archiveLinuxDoTopic,
      pushAutoCloudSettingsNow,
      pullAndMergeAutoCloudSettings,
      syncCFConfigToNotion,
      pullCFConfigFromNotion,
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
        isHostHighlightObserving: () => hostDomObserving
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
