  // ---------------------------------------------------------------------------
  // Orb position, Panel open/close, Rich Selection Capture, Type Sheet & Dialogs
  // ---------------------------------------------------------------------------

  function orbViewport() {
    const root = document.documentElement;
    const width = root.clientWidth || window.innerWidth || 0;
    const height = root.clientHeight || window.innerHeight || 0;
    return {
      width: Math.max(width, 280),
      height: Math.max(height, 240)
    };
  }

  function normalizeOrbPosition(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const side = raw.side === 'left' || raw.side === 'right' ? raw.side : null;
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (side && Number.isFinite(y)) return { side, x: null, y };
    if (!side && Number.isFinite(x) && Number.isFinite(y)) return { side: null, x, y };
    return null;
  }

  function defaultOrbPosition() {
    const viewport = orbViewport();
    return { side: 'right', x: null, y: Math.round(viewport.height * 0.5) };
  }

  function currentOrbPosition() {
    return normalizeOrbPosition(state.config.orbPosition) || defaultOrbPosition();
  }

  function orbIsExpanded() {
    return Boolean(
      state.panelOpen ||
      state.orb.dragging ||
      state.orb.pointerDown ||
      state.orb.hovered ||
      state.orb.menuHovered ||
      state.orb.focused ||
      state.orb.menuFocused
    );
  }

  function orbHasKeyboardFocus() {
    if (!ui.orb || ui.shadow.activeElement !== ui.orb) return false;
    try {
      return ui.orb.matches(':focus-visible');
    } catch (_) {
      return true;
    }
  }

  function applyOrbPosition() {
    if (!ui.orb) return;
    const viewport = orbViewport();
    const position = currentOrbPosition();
    const expanded = orbIsExpanded();

    ui.orb.classList.toggle('expanded', expanded);
    ui.orb.setAttribute('aria-expanded', state.panelOpen ? 'true' : 'false');

    if (position.side) {
      const width = expanded ? ORB.size : ORB.peekWidth;
      const height = expanded ? ORB.size : ORB.peekHeight;
      const centerY = clamp(
        position.y,
        ORB.margin + height / 2,
        viewport.height - ORB.margin - height / 2
      );
      const left = position.side === 'right' ? viewport.width - width : 0;
      const top = centerY - height / 2;

      ui.orb.classList.toggle('peek', !expanded);
      ui.orb.classList.toggle('dock-right', position.side === 'right');
      ui.orb.classList.toggle('dock-left', position.side === 'left');
      ui.orb.classList.remove('floating');
      ui.orb.style.left = `${Math.round(left)}px`;
      ui.orb.style.top = `${Math.round(top)}px`;

      state.orb.side = position.side;
      state.orb.centerY = centerY;
      state.orb.left = left;
      state.orb.top = top;
      state.orb.width = width;
      state.orb.height = height;
      return;
    }

    const left = clamp(
      position.x,
      ORB.margin,
      Math.max(ORB.margin, viewport.width - ORB.size - ORB.margin)
    );
    const top = clamp(
      position.y,
      ORB.margin,
      Math.max(ORB.margin, viewport.height - ORB.size - ORB.margin)
    );

    ui.orb.classList.remove('peek', 'dock-right', 'dock-left');
    ui.orb.classList.add('floating');
    ui.orb.style.left = `${Math.round(left)}px`;
    ui.orb.style.top = `${Math.round(top)}px`;

    state.orb.side = null;
    state.orb.left = left;
    state.orb.top = top;
    state.orb.width = ORB.size;
    state.orb.height = ORB.size;
    state.orb.centerY = top + ORB.size / 2;
  }

  function getOrbQuickActions() {
    return Array.isArray(state.config.orbQuickActions)
      ? state.config.orbQuickActions
      : [...DEFAULT_ORB_QUICK_ACTIONS];
  }

  function resolveOrbQuickAction(entry) {
    if (typeof entry === 'string') {
      const preset = ORB_QUICK_ACTION_PRESETS.find((item) => item.id === entry);
      if (!preset) return null;
      const isBilingualActive = preset.id === 'bilingual-page' && Boolean(state.immersiveTranslate?.active);
      return {
        id: preset.id,
        isCustom: false,
        icon: preset.icon,
        label: isBilingualActive
          ? L(preset.activeLabel || preset.label, preset.enActiveLabel || preset.enLabel)
          : L(preset.label, preset.enLabel),
        desc: L(preset.desc, preset.enDesc),
        active: isBilingualActive
      };
    }
    if (entry && typeof entry === 'object' && entry.id && entry.label) {
      const isUrl = entry.kind === 'url';
      return {
        id: entry.id,
        isCustom: true,
        kind: entry.kind,
        icon: isUrl ? 'external' : 'sparkle',
        label: entry.label,
        desc: isUrl ? entry.url : entry.prompt,
        url: entry.url || '',
        prompt: entry.prompt || '',
        active: false
      };
    }
    return null;
  }

  function renderOrbQuickMenuHtml() {
    const shortcutLabel = formatShortcut(state.config.shortcuts?.panel || 'alt+shift+n');
    const titleText = state.config.databaseId
      ? `${state.config.databaseTitle || L('NCF', 'NCF')} · ${shortcutLabel}`
      : L('连接 Notion，开始速记', 'Connect Notion to start capturing');
    const items = getOrbQuickActions().map(resolveOrbQuickAction).filter(Boolean);
    const listHtml = items.length
      ? `<div class="orb-menu-list">${items.map((item) => `
          <button class="orb-menu-item${item.active ? ' active' : ''}" type="button" role="menuitem" data-action="run-orb-quick-action" data-orb-action-id="${escapeAttr(item.id)}" title="${escapeAttr(item.desc || item.label)}">
            <span class="orb-menu-item-icon">${icon(item.icon, 14)}</span>
            <span class="orb-menu-item-label" data-i18n-skip>${escapeHTML(item.label)}</span>
          </button>
        `).join('')}</div>`
      : '';
    return {
      compact: items.length === 0,
      html: `
        <div class="orb-menu-head">
          <span class="orb-menu-title" data-i18n-skip>${escapeHTML(titleText)}</span>
          <button class="orb-menu-config" type="button" data-action="open-orb-actions-settings" title="${escapeAttr(L('自定义快捷按钮与排序', 'Customize quick buttons & order'))}" aria-label="${escapeAttr(L('自定义快捷按钮', 'Customize quick buttons'))}">${icon('settings', 13)}</button>
        </div>
        ${listHtml}
      `
    };
  }

  async function runCustomPageAIPrompt(titleLabel, customPrompt) {
    if (!aiConfigReady('general')) {
      openAISettings('chat');
      toast(L('请先连接 Cloudflare Worker 或配置 AI 模型', 'Configure AI or CF Worker first'), { type: 'error' });
      return;
    }
    const extracted = typeof extractReadablePageContent === 'function'
      ? extractReadablePageContent(11500)
      : { title: document.title || location.hostname, url: location.href, text: String(document.body?.innerText || '').trim().slice(0, 10000) };
    if (!extracted.text || extracted.text.length < 20) {
      toast(L('当前页面可提取的正文内容过少', 'Not enough readable content on this page'), { type: 'error' });
      return;
    }
    openAIWorkspace('ask', { text: extracted.text });
    state.ai.context = {
      text: extracted.text,
      title: extracted.title || document.title || location.hostname,
      url: extracted.url || location.href
    };
    const prompt = `${customPrompt}\n\n${L(`网页标题：《${state.ai.context.title}》`, `Webpage title: "${state.ai.context.title}"`)}`;
    state.ai.messages = [{ role: 'user', content: `✨ ${titleLabel}：${state.ai.context.title}`, fullPrompt: prompt }];
    await aiRunAnswer({ clearInput: true, overrideUserPrompt: prompt });
  }

  function runOrbQuickAction(actionId) {
    hideOrbTooltip();
    state.orb.hovered = false;
    state.orb.menuHovered = false;
    state.orb.focused = false;
    state.orb.menuFocused = false;
    applyOrbPosition();

    const entries = getOrbQuickActions();
    const matched = entries.find((entry) => (typeof entry === 'string' ? entry === actionId : entry?.id === actionId));
    if (!matched) return;

    if (typeof matched === 'object') {
      if (matched.kind === 'url') {
        openExternal(matched.url);
      } else if (matched.kind === 'ai-prompt') {
        runCustomPageAIPrompt(matched.label, matched.prompt);
      }
      return;
    }

    switch (matched) {
      case 'region-ocr-text':
        startRegionCapture('ocr');
        break;
      case 'region-ocr':
        startRegionCapture('translate');
        break;
      case 'region-table':
        startRegionCapture('table');
        break;
      case 'region-latex':
        startRegionCapture('latex');
        break;
      case 'region-auto':
        startRegionCapture('auto');
        break;
      case 'ai-summarize':
        summarizeCurrentPage();
        break;
      case 'bilingual-page':
        toggleImmersivePageTranslation();
        break;
      case 'open-ai-chat':
        openAIWorkspace('ask');
        break;
      case 'open-temp-mail':
        openTempMailView();
        break;
      case 'open-r2-drop':
        if (!state.panelOpen) openPanel('tools', { allowDisconnected: true });
        openCFSettingsPage('cf-drop');
        break;
      case 'open-r2-gallery':
        if (!state.panelOpen) openPanel('tools', { allowDisconnected: true });
        openCFSettingsPage('cf-r2-gallery');
        break;
      case 'save-bookmark':
        saveReadingProgressBookmark();
        break;
      case 'new-page':
        openNewPageDialog();
        break;
      case 'open-tools':
        openPanel('tools', { allowDisconnected: true });
        break;
      case 'open-settings':
        openSettings();
        break;
      default:
        break;
    }
  }

  function scheduleOrbTooltip(show) {
    clearTimeout(orbTooltipTimer);
    if (!show) {
      orbTooltipTimer = setTimeout(() => {
        if (state.orb.hovered || state.orb.menuHovered || state.orb.focused || state.orb.menuFocused) return;
        positionOrbTooltip(false);
        if (!state.orb.dragging) applyOrbPosition();
      }, 210);
      return;
    }
    orbTooltipTimer = setTimeout(() => {
      if (!state.config.showOrb || state.panelOpen || state.orb.dragging) return;
      const activeEl = ui.shadow?.activeElement;
      const hasFocus = activeEl === ui.orb || Boolean(ui.orbTooltip && activeEl && ui.orbTooltip.contains(activeEl));
      if (!state.orb.hovered && !state.orb.menuHovered && !hasFocus) return;
      positionOrbTooltip(true);
    }, 140);
  }

  function updateOrbVisibility() {
    if (!ui.orb) return;
    ui.orb.classList.toggle('hidden', !state.config.showOrb);
    setInert(ui.orb, !state.config.showOrb);
    if (!state.config.showOrb) {
      hideOrbTooltip();
      return;
    }
    applyOrbPosition();
  }

  let panelDrag = null;

  function syncPanelPinUi() {
    if (!ui?.panel) return;
    const pinned = Boolean(state.config?.panelPinned);
    ui.panel.classList.toggle('pinned', pinned);
    const label = pinned
      ? L('取消固定（当前可拖动）', 'Unpin panel (draggable)')
      : L('固定面板 · 按住顶部可拖动', 'Pin panel · Drag top bar');
    ui.root?.querySelectorAll('.pin-btn').forEach((btn) => {
      btn.classList.toggle('pinned', pinned);
      btn.setAttribute('aria-pressed', String(pinned));
      btn.setAttribute('data-tip', label);
      btn.removeAttribute('title');
      btn.setAttribute('aria-label', label);
    });
  }

  function togglePanelPin() {
    const nextPinned = !state.config.panelPinned;
    let nextPos = null;
    if (nextPinned && ui.panel && !isMobile()) {
      const rect = ui.panel.getBoundingClientRect();
      const curLeft = Number.isFinite(parseFloat(ui.panel.style.left)) ? parseFloat(ui.panel.style.left) : rect.left;
      const curTop = Number.isFinite(parseFloat(ui.panel.style.top)) ? parseFloat(ui.panel.style.top) : rect.top;
      if (Number.isFinite(curLeft) && Number.isFinite(curTop)) {
        nextPos = { x: Math.round(curLeft), y: Math.round(curTop) };
      }
    }
    saveConfig({ panelPinned: nextPinned, panelPosition: nextPos });
    syncPanelPinUi();
    if (!nextPinned && state.panelOpen) {
      positionPanel();
    }
    toast(
      nextPinned
        ? L('📌 已固定在页面：按住顶部栏可任意拖动，点击空白处不会消失', '📌 Panel pinned: drag the top bar freely; outside clicks will not close it')
        : L('已取消固定面板', 'Panel unpinned'),
      { type: 'success', timeout: 2600 }
    );
  }

  function onPanelHeadPointerDown(event) {
    if (!state.panelOpen || !state.config.panelPinned || isMobile()) return;
    if (event.button !== undefined && event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const head = target.closest('.panel-head, .subview-head');
    if (!head) return;
    if (target.closest('button, select, input, textarea, a, label, [role="button"]')) return;

    const rect = ui.panel.getBoundingClientRect();
    const startLeft = Number.isFinite(parseFloat(ui.panel.style.left)) ? parseFloat(ui.panel.style.left) : rect.left;
    const startTop = Number.isFinite(parseFloat(ui.panel.style.top)) ? parseFloat(ui.panel.style.top) : rect.top;
    const width = ui.panel.offsetWidth || rect.width || 420;
    const height = ui.panel.offsetHeight || rect.height || Math.min(664, orbViewport().height - 124);

    panelDrag = {
      pointerId: event.pointerId,
      handle: head,
      startX: event.clientX,
      startY: event.clientY,
      startLeft,
      startTop,
      currentLeft: startLeft,
      currentTop: startTop,
      width,
      height,
      moved: false
    };
    try {
      head.setPointerCapture?.(event.pointerId);
    } catch (_) {}
  }

  function onPanelHeadPointerMove(event) {
    if (!panelDrag || event.pointerId !== panelDrag.pointerId) return;
    const dx = event.clientX - panelDrag.startX;
    const dy = event.clientY - panelDrag.startY;
    if (!panelDrag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      panelDrag.moved = true;
      state.panelDragging = true;
      ui.panel.classList.add('dragging');
    }
    if (event.cancelable) event.preventDefault();
    const viewport = orbViewport();
    const margin = 8;
    const left = clamp(panelDrag.startLeft + dx, margin, Math.max(margin, viewport.width - panelDrag.width - margin));
    const top = clamp(panelDrag.startTop + dy, margin, Math.max(margin, viewport.height - panelDrag.height - margin));
    panelDrag.currentLeft = left;
    panelDrag.currentTop = top;
    ui.panel.style.left = `${Math.round(left)}px`;
    ui.panel.style.right = 'auto';
    ui.panel.style.top = `${Math.round(top)}px`;
    ui.panel.style.bottom = 'auto';
  }

  function onPanelHeadPointerEnd(event) {
    if (!panelDrag || event.pointerId !== panelDrag.pointerId) return;
    const drag = panelDrag;
    panelDrag = null;
    state.panelDragging = false;
    ui.panel?.classList.remove('dragging');
    try {
      drag.handle?.releasePointerCapture?.(event.pointerId);
    } catch (_) {}
    if (drag.moved) {
      saveConfig({
        panelPosition: {
          x: Math.round(drag.currentLeft),
          y: Math.round(drag.currentTop)
        }
      });
    }
  }

  function positionPanel() {
    if (!ui.panel) return;
    syncPanelPinUi();
    if (isMobile()) {
      ui.panel.style.left = '';
      ui.panel.style.right = '';
      ui.panel.style.top = '';
      ui.panel.style.bottom = '';
      ui.panel.style.transformOrigin = '50% calc(100% + 100px)';
      return;
    }

    const viewport = orbViewport();
    const panelRect = ui.panel.getBoundingClientRect();
    const panelWidth = ui.panel.offsetWidth || panelRect.width || 420;
    const panelHeight = ui.panel.offsetHeight || panelRect.height || Math.min(664, viewport.height - 124);

    if (state.config.panelPinned && state.config.panelPosition) {
      const margin = 8;
      const left = clamp(state.config.panelPosition.x, margin, Math.max(margin, viewport.width - panelWidth - margin));
      const top = clamp(state.config.panelPosition.y, margin, Math.max(margin, viewport.height - panelHeight - margin));
      ui.panel.style.left = `${Math.round(left)}px`;
      ui.panel.style.right = 'auto';
      ui.panel.style.top = `${Math.round(top)}px`;
      ui.panel.style.bottom = 'auto';
      ui.panel.style.transformOrigin = '50% 24px';
      return;
    }

    const orbRect = {
      left: state.orb.left,
      top: state.orb.top,
      width: state.orb.width || ORB.size,
      height: state.orb.height || ORB.size
    };
    const gap = 12;
    const margin = 16;

    const orbCenter = orbRect.left + orbRect.width / 2;
    const openOnRight = orbCenter < viewport.width / 2;
    let left = openOnRight
      ? orbRect.left + orbRect.width + gap
      : orbRect.left - panelWidth - gap;
    left = clamp(left, margin, Math.max(margin, viewport.width - panelWidth - margin));
    const top = clamp(
      orbRect.top + orbRect.height / 2 - panelHeight / 2,
      margin,
      Math.max(margin, viewport.height - panelHeight - margin)
    );

    ui.panel.style.left = `${Math.round(left)}px`;
    ui.panel.style.right = 'auto';
    ui.panel.style.top = `${Math.round(top)}px`;
    ui.panel.style.bottom = 'auto';

    const originY = clamp(
      orbRect.top + orbRect.height / 2 - top,
      44,
      Math.max(44, panelHeight - 44)
    );
    ui.panel.style.transformOrigin = `${openOnRight ? '0%' : '100%'} ${Math.round(originY)}px`;
  }

  function positionOrbTooltip(show) {
    if (!ui.orbTooltip) return;
    if (!show) {
      ui.orbTooltip.classList.remove('show');
      setInert(ui.orbTooltip, true);
      return;
    }
    const rendered = renderOrbQuickMenuHtml();
    ui.orbTooltip.innerHTML = rendered.html;
    ui.orbTooltip.classList.toggle('compact', rendered.compact);
    setInert(ui.orbTooltip, false);
    ui.orbTooltip.classList.add('show');

    const viewport = orbViewport();
    const orbLeft = Number.isFinite(state.orb.left) ? state.orb.left : ui.orb.getBoundingClientRect().left;
    const orbTop = Number.isFinite(state.orb.top) ? state.orb.top : ui.orb.getBoundingClientRect().top;
    const orbWidth = state.orb.width || ORB.size;
    const orbHeight = state.orb.height || ORB.size;
    const tooltipRect = ui.orbTooltip.getBoundingClientRect();
    const gap = 8;
    const preferRight = state.orb.side === 'left' || (!state.orb.side && orbLeft + orbWidth / 2 < viewport.width / 2);
    let left = preferRight
      ? orbLeft + orbWidth + gap
      : orbLeft - tooltipRect.width - gap;
    if (left < 8) left = orbLeft + orbWidth + gap;
    if (left + tooltipRect.width > viewport.width - 8) {
      left = Math.max(8, orbLeft - tooltipRect.width - gap);
    }
    let top = orbTop + (orbHeight - tooltipRect.height) / 2;
    top = clamp(top, 8, Math.max(8, viewport.height - tooltipRect.height - 8));
    ui.orbTooltip.style.left = `${Math.round(left)}px`;
    ui.orbTooltip.style.top = `${Math.round(top)}px`;
  }

  function dockedPositionForRect(rect) {
    const viewport = orbViewport();
    const leftGap = rect.left;
    const rightGap = viewport.width - (rect.left + rect.width);
    if (leftGap > ORB.snap && rightGap > ORB.snap) return null;
    const side = leftGap <= rightGap ? 'left' : 'right';
    const height = ORB.peekHeight;
    return {
      side,
      x: null,
      y: clamp(
        rect.top + rect.height / 2,
        ORB.margin + height / 2,
        viewport.height - ORB.margin - height / 2
      )
    };
  }

  function onOrbPointerDown(event) {
    if (!state.config.showOrb) return;
    if (event.button !== undefined && event.button !== 0) return;

    if (!ui.orb.classList.contains('expanded')) {
      state.orb.pointerDown = true;
      applyOrbPosition();
    }

    const rect = ui.orb.getBoundingClientRect();
    orbDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      moved: false,
      pointerType: event.pointerType || 'mouse'
    };
    state.orb.pointerDown = true;
    hideOrbTooltip();
    try {
      ui.orb.setPointerCapture(event.pointerId);
    } catch (_) {}
  }

  function onOrbPointerMove(event) {
    if (!orbDrag || event.pointerId !== orbDrag.pointerId) return;
    const dx = event.clientX - orbDrag.startX;
    const dy = event.clientY - orbDrag.startY;

    if (!orbDrag.moved) {
      if (Math.hypot(dx, dy) < ORB.dragThreshold) return;
      orbDrag.moved = true;
      state.orb.dragging = true;
      ui.orb.classList.add('dragging');
      ui.orb.classList.remove('dock-left', 'dock-right', 'peek');
      ui.orb.classList.add('floating');
      hideOrbTooltip();
    }

    if (event.cancelable) event.preventDefault();

    const viewport = orbViewport();
    const left = clamp(
      orbDrag.startLeft + dx,
      ORB.minVisible - ORB.size,
      viewport.width - ORB.minVisible
    );
    const top = clamp(
      orbDrag.startTop + dy,
      ORB.margin,
      viewport.height - ORB.size - ORB.margin
    );

    ui.orb.style.left = `${Math.round(left)}px`;
    ui.orb.style.top = `${Math.round(top)}px`;

    state.orb.side = null;
    state.orb.left = left;
    state.orb.top = top;
    state.orb.width = ORB.size;
    state.orb.height = ORB.size;
    state.orb.centerY = top + ORB.size / 2;
  }

  function onOrbPointerEnd(event) {
    if (!orbDrag || event.pointerId !== orbDrag.pointerId) return;
    const drag = orbDrag;
    orbDrag = null;
    state.orb.pointerDown = false;
    try {
      ui.orb.releasePointerCapture(event.pointerId);
    } catch (_) {}

    if (!drag.moved) {
      return;
    }

    state.orb.dragging = false;
    ui.orb.classList.remove('dragging');
    state.orb.suppressClick = true;
    setTimeout(() => {
      state.orb.suppressClick = false;
    }, 400);

    const viewport = orbViewport();
    const rect = {
      left: Number.isFinite(state.orb.left) ? state.orb.left : ui.orb.getBoundingClientRect().left,
      top: Number.isFinite(state.orb.top) ? state.orb.top : ui.orb.getBoundingClientRect().top,
      width: ORB.size,
      height: ORB.size
    };
    const docked = dockedPositionForRect(rect);
    const position = docked || {
      side: null,
      x: clamp(rect.left, ORB.margin, Math.max(ORB.margin, viewport.width - ORB.size - ORB.margin)),
      y: clamp(rect.top, ORB.margin, Math.max(ORB.margin, viewport.height - ORB.size - ORB.margin))
    };

    if (drag.pointerType !== 'touch') {
      state.orb.hovered = ui.orb.matches(':hover');
      state.orb.focused = orbHasKeyboardFocus();
    }

    saveConfig({ orbPosition: position });
    applyOrbPosition();
    if (state.panelOpen) positionPanel();

    if (drag.pointerType === 'touch') {
      setTimeout(() => {
        if (!state.panelOpen && !state.orb.dragging && !state.orb.hovered) applyOrbPosition();
      }, 380);
    }
  }

  function onOrbClick(event) {
    if (state.orb.suppressClick) {
      state.orb.suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    togglePanel();
  }

  // ---------------------------------------------------------------------------
  // Panel open / close / tabs
  // ---------------------------------------------------------------------------

  function openPanel(tab = state.tab, options = {}) {
    if (!state.mounted) return false;
    ensurePanelStyles();
    closeSelectionUi();
    closeMini();
    hideOrbTooltip();

    const resumeAI = Boolean(state.ai.resumeOnOpen) && state.ai.view === 'chat' && tab !== 'records' && tab !== 'tools';
    if (tab === 'records' || tab === 'tools') state.ai.resumeOnOpen = false;

    const disconnected = !state.config.databaseId || !state.config.token;
    if (disconnected && !options.allowDisconnected && tab !== 'tools' && !resumeAI) {
      openSetup(1);
      return false;
    }
    state.panelOpen = true;
    if (!resumeAI && state.view !== 'main' && !options.keepSubView) {
      closeSubView();
    }
    applyOrbPosition();
    setInert(ui.panel, false);
    positionPanel();
    ui.panel.classList.add('open');
    ui.panel.setAttribute('aria-hidden', 'false');
    switchTab(tab || 'capture', { skipReady: true });
    if (!disconnected) {
      ensureReady({ refresh: false }).then(() => flushQueue({ silent: true })).catch(() => {});
    } else updateConnectionUi();
    if (typeof checkScriptVersion === 'function' && Date.now() - (state.versionInfo?.checkedAt || 0) > 300000) {
      checkScriptVersion({ silent: true });
    }
    if (resumeAI) resumeAIView();
    else if (!isMobile() && tab !== 'records' && !disconnected) {
      setTimeout(() => {
        if (state.panelOpen && state.tab === 'capture' && state.view === 'main') ui.composerInput.focus();
      }, 320);
    }
    return true;
  }

  function closePanel() {
    if (!state.panelOpen) return;
    state.shortcutCapture = '';
    const ai = state.ai;
    const resumeAI = Boolean(
      ai.resumeOnOpen
      || ai.askBusy
      || ai.translation.busy
      || (state.view === 'ai' && ai.view === 'chat' && (
        ai.messages.length
        || Boolean(String(ai.question || '').trim())
        || Boolean(ai.translation.text)
        || Boolean(ai.translation.error)
      ))
    );
    if (resumeAI) ai.resumeOnOpen = true;
    state.panelOpen = false;
    ai.detached = false;
    ui.panel.classList.remove('open');
    setInert(ui.panel, true);
    applyOrbPosition();
    ui.panel.setAttribute('aria-hidden', 'true');
    if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
    if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    closeTypeSheet();
    closeSubView();
    closeMini();
  }

  function resumeAIView() {
    if (!state.panelOpen) return false;
    state.ai.resumeOnOpen = false;
    state.ai.view = 'chat';
    renderAIView();
    openSubView('ai');
    return true;
  }

  function togglePanel() {
    if (state.panelOpen) closePanel();
    else openPanel('capture');
  }

  function switchTab(tab, options = {}) {
    if (typeof closeActionMoreMenu === 'function') closeActionMoreMenu();
    if (typeof hidePanelTooltip === 'function') hidePanelTooltip(true);
    state.tab = tab === 'records' ? 'records' : tab === 'tools' ? 'tools' : 'capture';
    for (const button of ui.tabs) {
      const active = button.dataset.tab === state.tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const pane of ui.panes) {
      pane.classList.toggle('active', pane.dataset.pane === state.tab);
    }
    const panelBody = ui.panel.querySelector('.panel-body');
    if (panelBody) {
      panelBody.scrollTop = 0;
      panelBody.classList.toggle('capture-mode', state.tab === 'capture');
    }
    if (state.tab === 'records') {
      renderRecords();
      if (!options.skipReady) ensureReady({ refresh: false }).catch(() => {});
    } else if (state.tab === 'tools') {
      if (typeof renderToolsPane === 'function') renderToolsPane();
    } else {
      renderComposer();
    }
  }

  function hideOrbTooltip() {
    clearTimeout(orbTooltipTimer);
    state.orb.menuHovered = false;
    state.orb.menuFocused = false;
    if (ui.orbTooltip) {
      ui.orbTooltip.classList.remove('show');
      setInert(ui.orbTooltip, true);
    }
  }

  // ---------------------------------------------------------------------------
  // Selection capture popover (preserving hyperlinks & inline formatting)
  // ---------------------------------------------------------------------------

  function readingSelection() {
    try {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
      const text = selection.toString().trim();
      if (text.length < 2 || text.length > APP.maxSelection) return null;
      const anchor = selection.anchorNode;
      if (!anchor) return null;
      const anchorElement = anchor.nodeType === 1 ? anchor : anchor.parentElement;
      if (!anchorElement || anchorElement.closest('input, textarea, select, [contenteditable="true"]')) return null;
      const range = selection.getRangeAt(0);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
      if (!rects.length) {
        const rect = range.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        rects.push(rect);
      }
      const first = rects[0];
      const last = rects[rects.length - 1];
      const markdown = state.config.richSelection !== false ? selectionToMarkdown(range) : '';
      let clonedRange = null;
      try { clonedRange = range.cloneRange(); } catch (_) {}
      const quoteContext = typeof extractRangeQuoteContext === 'function' ? extractRangeQuoteContext(range) : null;
      return {
        text,
        markdown: markdown && markdown.length <= APP.maxSelection * 1.5 ? markdown : text,
        range: clonedRange,
        quoteContext,
        rect: {
          left: last.left,
          right: last.right,
          top: first.top,
          bottom: last.bottom,
          width: last.width,
          height: first.height
        }
      };
    } catch (_) {
      return null;
    }
  }

  function defaultMiniTypeForSelection(selection) {
    const md = String(selection?.markdown || '');
    if (/^```[\s\S]+```$/.test(md.trim())) return 'paragraph';
    if (/(?:^|\n)(?:#{1,3}\s|[-*+]\s|\d+\.\s)/.test(md)) return 'paragraph';
    return 'quote';
  }

  function onSelectionCandidate(event) {
    if (event?.target && (event.target === ui.host || ui.host.contains(event.target) || event.composedPath?.().includes(ui.host))) {
      return;
    }
    if (isHostBlocked(location.hostname)) {
      hideSelectionPill();
      return;
    }
    if (!state.config.selectionPopup) return;
    const notionReady = Boolean(state.config.databaseId && state.config.token);
    const cfReady = typeof cfWorkerReady === 'function' && cfWorkerReady();
    if (!notionReady && !anyAIConfigReady() && !cfReady) return;
    if (state.panelOpen || state.setup.open || state.dialog) return;
    window.setTimeout(() => {
      const selection = readingSelection();
      if (!selection) {
        if (!state.selectionTranslate.active) {
          hideSelectionPill();
        }
        return;
      }
      if (state.selectionTranslate.active && state.selectionTranslate.pinned && selection.text === state.selectionTranslate.source) {
        return;
      }
      if (state.mini.open) {
        closeMini();
      }
      state.selection = selection;
      state.mini.text = state.config.richSelection !== false ? (selection.markdown || selection.text) : selection.text;
      state.mini.type = defaultMiniTypeForSelection(selection);
      state.mini.source = currentPageSource();
      state.mini.appendMode = Boolean(state.appendPreference && findAppendTarget(location.href));
      state.mini.rect = selection.rect;
      state.mini.error = '';
      showSelectionPill(selection.rect);
      renderMiniTypes();
    }, 10);
  }

  let selectScrollRaf = 0;

  function positionSelectionPill(rect) {
    if (!ui.selectPill) return;
    const pill = ui.selectPill;
    const width = pill.offsetWidth || 236;
    const height = pill.offsetHeight || 39;

    if (state.selectionTranslate.active && state.selectionTranslate.draggedPos) {
      const dLeft = clamp(state.selectionTranslate.draggedPos.left, 9, Math.max(9, window.innerWidth - width - 9));
      const dTop = clamp(state.selectionTranslate.draggedPos.top, 8, Math.max(8, window.innerHeight - Math.min(height, 150) - 8));
      pill.classList.remove('above');
      pill.classList.add('detached');
      pill.style.left = `${Math.round(dLeft)}px`;
      pill.style.top = `${Math.round(dTop)}px`;
      delete pill.dataset.placement;
      return;
    }

    if (!rect) return;
    const left = clamp(
      rect.left + rect.width / 2 - width / 2,
      9,
      Math.max(9, window.innerWidth - width - 9)
    );
    let top = rect.top - height - 8;
    let below = false;
    if (top < 8) {
      top = rect.bottom + 9;
      below = true;
    }
    const maxTop = window.innerHeight - height - 8;
    const offscreen = state.selectionTranslate.active && (rect.bottom < 8 || rect.top > window.innerHeight - 8);
    top = maxTop >= 8 ? clamp(top, 8, maxTop) : 8;
    pill.classList.toggle('above', below && !offscreen);
    pill.classList.toggle('detached', Boolean(offscreen));
    pill.style.left = `${Math.round(left)}px`;
    pill.style.top = `${Math.round(top)}px`;
    pill.style.transformOrigin = below ? '50% 0' : '50% 100%';
    const arrow = clamp(rect.left + rect.width / 2 - left, 15, Math.max(15, width - 15));
    pill.style.setProperty('--pill-arrow-x', `${Math.round(arrow)}px`);
    if (below && !offscreen) pill.dataset.placement = 'below';
    else delete pill.dataset.placement;
  }

  function syncSelectionPillOnScroll() {
    selectScrollRaf = 0;
    if (!ui.selectPill?.classList.contains('open') || !state.selectionTranslate.active) return;
    if (state.selectionTranslate.draggedPos) {
      positionSelectionPill(null);
      return;
    }
    const range = state.selection?.range;
    if (range && range.startContainer?.isConnected !== false) {
      try {
        const rects = Array.from(range.getClientRects?.() || []).filter((r) => r.width > 0 && r.height > 0);
        if (!rects.length && typeof range.getBoundingClientRect === 'function') {
          const single = range.getBoundingClientRect();
          if (single && single.width > 0 && single.height > 0) rects.push(single);
        }
        if (rects.length) {
          const first = rects[0];
          const last = rects[rects.length - 1];
          state.selection.rect = {
            left: last.left,
            right: last.right,
            top: first.top,
            bottom: last.bottom,
            width: last.width,
            height: first.height
          };
          positionSelectionPill(state.selection.rect);
          return;
        }
      } catch (_) {}
    }
    // Virtualized timeline unmounted the node off-screen -> keep translation card stably parked on screen!
    ui.selectPill.classList.add('detached');
  }

  function scheduleSelectionPillScrollFollow() {
    if (selectScrollRaf) return;
    selectScrollRaf = requestAnimationFrame(syncSelectionPillOnScroll);
  }

  function showSelectionPill(rect) {
    if (!ui.selectPill) return;
    clearTimeout(selectionPillTimer);
    resetSelectionTranslation();
    const pill = ui.selectPill;
    setInert(pill, false);
    pill.classList.toggle('notion-off', !(state.config.databaseId && state.config.token));
    pill.classList.add('open');
    pill.classList.remove('above');
    positionSelectionPill(rect);
  }

  function resetSelectionTranslation() {
    const st = state.selectionTranslate;
    st.seq += 1;
    const abort = st.abortCurrent;
    st.abortCurrent = null;
    try { abort?.(); } catch (_) {}
    st.active = false;
    st.busy = false;
    st.pinned = false;
    st.draggedPos = null;
    st.text = '';
    st.error = '';
    st.missingConfig = false;
    st.source = '';
    st.target = 'auto';
    st.lang = '';
    if (!ui.selectPill) return;
    ui.selectPill.setAttribute('aria-label', L('选中文字操作', 'Selection actions'));
    ui.selectPill.classList.remove('has-translation', 'translating', 'detached');
    if (ui.selectTranslation) {
      ui.selectTranslation.hidden = true;
      ui.selectTranslation.innerHTML = '';
      ui.selectTranslation.setAttribute('aria-busy', 'false');
    }
    if (ui.selectTranslateBtn) {
      ui.selectTranslateBtn.classList.remove('active');
      ui.selectTranslateBtn.setAttribute('aria-expanded', 'false');
      ui.selectTranslateBtn.title = L('翻译选中文字', 'Translate selection');
    }
  }

  function hideSelectionPill() {
    if (!ui.selectPill) return;
    const pill = ui.selectPill;
    clearTimeout(selectionPillTimer);
    resetSelectionTranslation();
    pill.classList.remove('open');
    setInert(pill, true);
    selectionPillTimer = setTimeout(() => {
      if (!pill.classList.contains('open')) {
        pill.style.left = '';
        pill.style.top = '';
      }
    }, 200);
  }

  function clearPageSelection() {
    try {
      const selection = window.getSelection();
      if (selection && selection.rangeCount) selection.removeAllRanges();
    } catch (_) {}
  }

  function hideSelectionUi() {
    hideSelectionPill();
    if (state.mini.open) closeMini();
  }

  function closeSelectionUi() {
    hideSelectionUi();
  }

  function openMini() {
    if (!state.selection) return;
    ensurePanelStyles();
    hideSelectionPill();
    state.mini.open = true;
    state.mini.error = '';
    if (findAppendTarget(state.mini.source?.url || location.href) && state.appendPreference) {
      state.mini.appendMode = true;
    }
    setInert(ui.mini, false);
    ui.mini.classList.add('open');
    ui.mini.setAttribute('aria-hidden', 'false');
    updateMiniUi();
    positionMini();
    // Ensure records cache is hydrated/refreshed in background so append target appears if available
    if (state.config.databaseId && state.config.token && !state.recordsLoaded) {
      ensureReady({ refresh: false, silent: true }).then(() => {
        if (state.mini.open) {
          updateMiniUi();
          positionMini();
        }
      }).catch(() => {});
    }
    setTimeout(() => {
      if (!state.mini.open) return;
      ui.miniTextarea.focus();
      const length = ui.miniTextarea.value.length;
      ui.miniTextarea.setSelectionRange(length, length);
    }, 180);
  }

  function closeMini() {
    if (!ui.mini) return;
    state.mini.open = false;
    ui.mini.classList.remove('open');
    ui.mini.setAttribute('aria-hidden', 'true');
    setInert(ui.mini, true);
    ui.miniError.hidden = true;
    ui.miniError.textContent = '';
  }

  function positionMini() {
    if (!state.mini.open || !state.mini.rect) return;
    if (isMobile()) {
      ui.mini.style.left = '';
      ui.mini.style.top = '';
      return;
    }
    const rect = state.mini.rect;
    const width = 354;
    const height = ui.mini.offsetHeight || 275;
    let left = clamp(rect.left + rect.width / 2 - width / 2, 10, window.innerWidth - width - 10);
    let top = rect.top - height - 10;
    if (top < 10) top = rect.bottom + 10;
    top = clamp(top, 10, window.innerHeight - height - 10);
    ui.mini.style.left = `${Math.round(left)}px`;
    ui.mini.style.top = `${Math.round(top)}px`;
    const originX = clamp(rect.left + rect.width / 2 - left, 20, width - 20);
    ui.mini.style.transformOrigin = `${originX}px 100%`;
  }

  // ---------------------------------------------------------------------------
  // Type sheet
  // ---------------------------------------------------------------------------

  function openTypeSheet(context) {
    ensurePanelStyles();
    state.typeContext = context || 'composer';
    renderTypeSheet();
    setInert(ui.typeSheet, false);
    ui.typeSheet.classList.add('open');
    ui.typeSheet.setAttribute('aria-hidden', 'false');
    const close = ui.typeSheet.querySelector('[data-action="close-type-sheet"]');
    if (close) close.focus({ preventScroll: true });
  }

  function closeTypeSheet() {
    if (!ui.typeSheet) return;
    ui.typeSheet.classList.remove('open');
    ui.typeSheet.setAttribute('aria-hidden', 'true');
    setInert(ui.typeSheet, true);
    state.typeContext = '';
  }

  function currentTypeForSheet() {
    if (state.typeContext === 'edit' && state.edit) return state.edit.typeId;
    return state.composer.type;
  }

  function renderTypeSheet() {
    if (!ui.typeSheetBody) return;
    const current = currentTypeForSheet();
    ui.typeSheetBody.innerHTML = BLOCK_GROUPS.map((group) => `
      <div class="type-group">
        <div class="type-group-label">${escapeHTML(group.label)}</div>
        <div class="type-grid">
          ${BLOCK_TYPES.filter((type) => type.group === group.id).map((type) => `
            <button class="type-option${current === type.id ? ' active' : ''}" data-action="select-type" data-type="${type.id}">
              <span class="type-icon">${icon(type.icon, 13)}</span>
              <span>${escapeHTML(type.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `).join('');
  }

  // ---------------------------------------------------------------------------
  // Toasts / dialogs
  // ---------------------------------------------------------------------------

  function toast(message, options = {}) {
    if (!ui.toasts) return;
    while (ui.toasts.children.length >= 3) {
      ui.toasts.firstElementChild?.remove();
    }
    const type = options.type || 'default';
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'warning' : 'info';
    const node = document.createElement('div');
    node.className = `toast ${type}`;
    node.innerHTML = `
      <span class="toast-icon">${icon(iconName, 11)}</span>
      <span class="toast-text"></span>
      ${options.actionLabel ? '<button class="toast-action" type="button"></button>' : ''}
      <button class="toast-close" type="button" aria-label="关闭">${icon('close', 10)}</button>
    `;
    node.querySelector('.toast-text').textContent = message;
    const actionButton = node.querySelector('.toast-action');
    if (actionButton) {
      actionButton.textContent = options.actionLabel;
      actionButton.addEventListener('click', () => {
        try {
          options.onAction?.();
        } catch (error) {
          console.error('[Notion 速记] toast action failed', error);
        } finally {
          removeToast(node);
        }
      });
    }
    node.querySelector('.toast-close').addEventListener('click', () => removeToast(node));
    ui.toasts.appendChild(node);
    const timeout = options.timeout || options.duration || (options.actionLabel ? 6500 : 3600);
    const timer = setTimeout(() => removeToast(node), timeout);
    node._nqcTimer = timer;
    return node;
  }

  function removeToast(node) {
    if (!node || !node.isConnected) return;
    clearTimeout(node._nqcTimer);
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 210);
  }

  function showDialog(config) {
    ensurePanelStyles();
    state.dialog = config;
    renderDialog();
    setInert(ui.dialogOverlay, false);
    setInert(ui.panel, true);
    ui.dialogOverlay.classList.add('open');
    ui.dialogOverlay.setAttribute('aria-hidden', 'false');
    setTimeout(() => {
      const focusable = ui.dialogCard.querySelector('input:not([type="checkbox"]):not([type="datetime-local"]), textarea')
        || ui.dialogCard.querySelector('.dialog-actions .btn-primary, .dialog-actions button');
      focusable?.focus({ preventScroll: true });
    }, 80);
  }

  function closeDialog() {
    state.dialog = null;
    if (!ui.dialogOverlay) return;
    ui.dialogOverlay.classList.remove('open');
    ui.dialogOverlay.setAttribute('aria-hidden', 'true');
    setInert(ui.dialogOverlay, true);
    if (state.panelOpen) setInert(ui.panel, false);
    setTimeout(() => {
      if (!state.dialog) ui.dialogCard.innerHTML = '';
    }, 220);
  }

  function renderDialog() {
    const dialog = state.dialog;
    if (!dialog || !ui.dialogCard) return;
    if (dialog.type === 'new-page') {
      ui.dialogCard.innerHTML = `
        <div class="dialog-icon" style="background:var(--accent-soft);color:var(--accent-strong)">${icon('page', 18)}</div>
        <div class="dialog-title">新建 Notion 页面</div>
        <div class="dialog-copy">页面会创建在「${escapeHTML(state.config.parentPageTitle || 'Notion')}」下，生成后自动打开。</div>
        <div style="margin-top:14px">
          <input class="text-input dialog-page-title" type="text" placeholder="页面标题" maxlength="120" value="${escapeAttr(dialog.titleValue || '')}" />
        </div>
        ${dialog.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(dialog.error)}</div></div>` : ''}
        <div class="dialog-actions">
          <button class="btn-secondary" data-action="close-dialog">取消</button>
          <button class="btn-primary" data-action="create-page" ${dialog.busy ? 'disabled' : ''}>${dialog.busy ? '<span class="spinner"></span> 创建中' : '创建页面'}</button>
        </div>
      `;
      return;
    }
    if (dialog.type === 'update-token') {
      ui.dialogCard.innerHTML = `
        <div class="dialog-icon" style="background:var(--hover);color:var(--ink-2)">${icon('lock', 18)}</div>
        <div class="dialog-title">更新 API Token</div>
        <div class="dialog-copy">只替换连接凭证，不会新建数据库。当前速记库：${escapeHTML(state.config.databaseTitle || '速记收件箱')}</div>
        <div style="margin-top:14px">
          <input class="text-input dialog-token" type="password" spellcheck="false" autocomplete="off" placeholder="粘贴新的 ntn_… 或 secret_…" value="${escapeAttr(dialog.token || '')}" />
        </div>
        ${dialog.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(dialog.error)}</div></div>` : ''}
        <div class="dialog-actions">
          <button class="btn-secondary" data-action="close-dialog">取消</button>
          <button class="btn-primary" data-action="update-token" ${dialog.busy ? 'disabled' : ''}>${dialog.busy ? '<span class="spinner"></span> 验证中' : '更新 Token'}</button>
        </div>
      `;
      return;
    }
    if (dialog.type === 'confirm') {
      ui.dialogCard.innerHTML = `
        <div class="dialog-icon">${icon(dialog.icon || 'trash', 18)}</div>
        <div class="dialog-title">${escapeHTML(dialog.title || '确认操作')}</div>
        <div class="dialog-copy">${escapeHTML(dialog.copy || '')}</div>
        <div class="dialog-actions">
          <button class="btn-secondary" data-action="close-dialog">取消</button>
          <button class="${dialog.danger === false ? 'btn-primary' : 'btn-danger'}" data-action="confirm-dialog">${escapeHTML(dialog.confirmLabel || '确认')}</button>
        </div>
      `;
      return;
    }
    if (dialog.type === 'custom-html') {
      ui.dialogCard.innerHTML = `
        ${dialog.icon ? `<div class="dialog-icon" style="background:var(--accent-soft);color:var(--accent-strong)">${icon(dialog.icon, 18)}</div>` : ''}
        <div class="dialog-title">${escapeHTML(dialog.title || '操作')}</div>
        <div style="margin-top:8px">${dialog.html || ''}</div>
        ${dialog.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(dialog.error)}</div></div>` : ''}
        <div class="dialog-actions">
          <button class="btn-secondary" data-action="close-dialog">${escapeHTML(dialog.cancelLabel || '取消')}</button>
          ${dialog.secondaryLabel && dialog.secondaryAction ? `<button class="btn-secondary" data-action="${escapeAttr(dialog.secondaryAction)}">${escapeHTML(dialog.secondaryLabel)}</button>` : ''}
          ${dialog.hideConfirm ? '' : `<button class="btn-primary accent" data-action="confirm-dialog">${escapeHTML(dialog.confirmLabel || '确定')}</button>`}
        </div>
      `;
      return;
    }
    if (dialog.type === 'message') {
      ui.dialogCard.innerHTML = `
        <div class="dialog-icon" style="background:var(--accent-soft);color:var(--accent-strong)">${icon('info', 18)}</div>
        <div class="dialog-title">${escapeHTML(dialog.title || '提示')}</div>
        <div class="dialog-copy">${escapeHTML(dialog.copy || '')}</div>
        <div class="dialog-actions">
          <button class="btn-primary" data-action="close-dialog">${escapeHTML(dialog.confirmLabel || '知道了')}</button>
        </div>
      `;
    }
  }
