  // ---------------------------------------------------------------------------
  // Knowledge Base RAG (#12), Memory Wakeup (#13), Image Grabber (#16),
  // Linux.do Thread Archiver (#18), Web Highlights & Reading Bookmark (#20),
  // and Multi-Channel Forwarders (#22)
  // ---------------------------------------------------------------------------

  // ===========================================================================
  // [#12] Ask My Notion Notes (Hybrid Local + Notion Search Retrieval)
  // ===========================================================================

  function extractSearchTokens(text) {
    const clean = String(text || '').toLowerCase().trim();
    if (!clean) return [];
    const tokens = new Set();
    // Alphanumeric terms >= 2 chars
    const latin = clean.match(/[a-z0-9_.-]{2,}/g) || [];
    for (const w of latin) tokens.add(w);
    // CJK runs -> 2-char bigrams + full short runs
    const cjkRuns = clean.replace(/(?:请问|帮我|我之前|存过|记过|什么|哪些|怎么|如何|关于|的|了|吗|呢|一下)/g, ' ').match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (const run of cjkRuns) {
      if (run.length <= 5) tokens.add(run);
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.add(run.slice(i, i + 2));
      }
    }
    return [...tokens].slice(0, 24);
  }

  async function retrieveRelevantNotesForAI(question) {
    const tokens = extractSearchTokens(question);
    const byId = new Map();
    for (const rec of state.records || []) {
      if (rec?.id) byId.set(rec.id, rec);
    }

    // Also query Notion server for the longest meaningful keyword if connected
    if (state.config.databaseId && state.config.token && state.schema && tokens.length) {
      const primaryKw = [...tokens].sort((a, b) => b.length - a.length)[0];
      if (primaryKw && primaryKw.length >= 2) {
        try {
          if (!state.api) state.api = new NotionAPI(state.config.token);
          const orFilters = [];
          if (state.schema.titleName) orFilters.push({ property: state.schema.titleName, title: { contains: primaryKw } });
          if (state.schema.contentName) orFilters.push({ property: state.schema.contentName, rich_text: { contains: primaryKw } });
          if (orFilters.length) {
            const resp = await state.api.queryDatabase(state.config.databaseId, {
              page_size: 15,
              filter: orFilters.length === 1 ? orFilters[0] : { or: orFilters }
            });
            for (const page of resp.results || []) {
              if (!page.archived && !byId.has(page.id)) {
                byId.set(page.id, recordFromPage(page, state.schema));
              }
            }
          }
        } catch (_) {}
      }
    }

    const pool = [...byId.values()];
    if (!pool.length) return [];
    if (!tokens.length) return pool.slice(0, 5);

    const scored = pool.map((rec) => {
      const title = String(rec.title || '').toLowerCase();
      const content = String(rec.content || '').toLowerCase();
      const tags = recordTagsOf(rec).join(' ').toLowerCase();
      const source = `${rec.sourceTitle || ''} ${rec.sourceUrl || ''}`.toLowerCase();
      let score = 0;
      for (const tk of tokens) {
        const weight = tk.length >= 3 ? 3 : 1.5;
        if (title.includes(tk)) score += weight * 3;
        if (tags.includes(tk)) score += weight * 2.5;
        if (content.includes(tk)) score += weight * 1.4;
        if (source.includes(tk)) score += weight;
      }
      return { rec, score };
    }).filter((item) => item.score > 0);

    scored.sort((a, b) => b.score - a.score);
    return (scored.length ? scored.map((s) => s.rec) : pool.slice(0, 4)).slice(0, 6);
  }

  // ===========================================================================
  // [#13] Contextual Memory Wakeup & [#18] Linux.do Topic Bar & [#20] Banners
  // ===========================================================================

  function isLinuxDoHost(host = location.hostname) {
    return /(^|\.)linux\.do$/i.test(String(host || ''));
  }

  function isLinuxDoTopicPage() {
    if (!isLinuxDoHost()) return false;
    return /^\/t\/(?:[^/]+\/)?\d+/i.test(location.pathname || '');
  }

  function findRelatedRecordsForPage(targetUrl = location.href) {
    const records = state.records || [];
    if (!records.length) return [];
    const normCurrent = normalizePageUrl(targetUrl);
    const currentHost = hostnameOf(targetUrl);
    const genericHosts = new Set(['google.com', 'bing.com', 'baidu.com', 'github.com', 'youtube.com', 'bilibili.com', 'zhihu.com', 'x.com', 'twitter.com']);

    const matches = [];
    for (const rec of records) {
      if (!rec?.id) continue;
      const recNorm = rec.sourceUrl ? normalizePageUrl(rec.sourceUrl) : '';
      if (recNorm && recNorm === normCurrent) {
        matches.push({ rec, exact: true, score: 100 });
        continue;
      }
      const recHost = hostnameOf(rec.sourceUrl || '');
      if (currentHost && recHost && recHost === currentHost && !genericHosts.has(currentHost)) {
        matches.push({ rec, exact: false, score: 30 });
      }
    }
    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, 8).map((m) => m.rec);
  }

  function currentPageStoreEntry(url = location.href) {
    const key = normalizePageUrl(url);
    return key ? (state.pageStore?.[key] || null) : null;
  }

  function refreshPageContextBanners() {
    if (!ui.root) return;

    // 1. [#20] Reading Bookmark Resume Banner
    if (ui.bookmarkBanner) {
      const entry = currentPageStoreEntry();
      const bm = entry?.bookmark;
      if (bm && (bm.ratio > 0.02 || bm.postNumber || bm.snippet)) {
        const pct = `${Math.round((bm.ratio || 0) * 100)}%`;
        const floorText = bm.postNumber ? ` · #${bm.postNumber}楼` : '';
        ui.bookmarkBanner.hidden = false;
        ui.bookmarkBanner.innerHTML = `
          ${icon('bookmark', 13)}
          <span class="bar-title" data-i18n-skip>${L(`上次读到 ${pct}${floorText}`, `Last read at ${pct}${floorText}`)}${bm.snippet ? ` · “${escapeHTML(truncate(bm.snippet, 22))}”` : ''}</span>
          <button type="button" class="bar-chip primary" data-action="jump-reading-bookmark">${L('跳转续读', 'Resume')}</button>
          <button type="button" class="bar-chip" data-action="clear-reading-bookmark" title="${L('清除书签', 'Clear')}">${icon('close', 10)}</button>
        `;
      } else {
        ui.bookmarkBanner.hidden = true;
        ui.bookmarkBanner.innerHTML = '';
      }
    }

    // 2. [#18] Linux.do Exclusive Thread Archiver Bar
    if (ui.linuxdoBar) {
      if (isLinuxDoTopicPage()) {
        ui.linuxdoBar.hidden = false;
        ui.linuxdoBar.innerHTML = `
          ${icon('inbox', 13)}
          <span class="bar-title">Linux.do 帖子归档</span>
          <button type="button" class="bar-chip" data-action="linuxdo-save-op" ${state.linuxdoBusy ? 'disabled' : ''}>${state.linuxdoBusy ? '抓取中…' : '仅存主楼'}</button>
          <button type="button" class="bar-chip primary" data-action="linuxdo-save-full" ${state.linuxdoBusy ? 'disabled' : ''}>${state.linuxdoBusy ? '抓取中…' : '主楼 + 高赞回复'}</button>
        `;
      } else {
        ui.linuxdoBar.hidden = true;
        ui.linuxdoBar.innerHTML = '';
      }
    }

    // 3. [#13] Related Historical Notes Memory Wakeup
    if (ui.memoryBar && ui.memoryDrawer) {
      const related = state.config.memoryWakeup !== false ? findRelatedRecordsForPage() : [];
      if (related.length) {
        ui.memoryBar.hidden = false;
        ui.memoryBar.innerHTML = `
          ${icon('sparkle', 13)}
          <span class="bar-title">${L(`关联 ${related.length} 条历史速记`, `${related.length} related note${related.length === 1 ? '' : 's'}`)}</span>
          <button type="button" class="bar-chip" data-action="toggle-memory-drawer">${state.memoryDrawerOpen ? L('收起', 'Hide') : L('查看', 'View')}</button>
        `;
        ui.memoryDrawer.hidden = !state.memoryDrawerOpen;
        if (state.memoryDrawerOpen) {
          ui.memoryDrawer.innerHTML = related.map((rec) => `
            <button type="button" class="memory-item" data-action="open-cited-note" data-id="${escapeAttr(rec.id)}">
              <span class="memory-item-title" data-i18n-skip>${escapeHTML(rec.title || rec.typeLabel)}</span>
              <span class="memory-item-meta">${escapeHTML(formatRelative(rec.createdAt))}</span>
            </button>
          `).join('');
        }
      } else {
        ui.memoryBar.hidden = true;
        ui.memoryDrawer.hidden = true;
      }
    }
  }

  // ===========================================================================
  // [#18] Linux.do Exclusive Thread Archiver (`linux.do/t/...`)
  // ===========================================================================

  function parseHtmlFragmentToMarkdown(html) {
    const box = document.createElement('div');
    box.innerHTML = String(html || '');
    box.querySelectorAll('.meta, .discourse-footnote-ref, script, style, .cooked-selection-barrier').forEach((n) => n.remove());
    return selectionFragmentToMarkdown(box);
  }

  function extractImagesFromCookedHtml(html) {
    const box = document.createElement('div');
    box.innerHTML = String(html || '');
    const urls = [];
    box.querySelectorAll('img').forEach((img) => {
      if (img.classList.contains('emoji') || img.classList.contains('avatar')) return;
      const w = Number(img.getAttribute('width')) || 999;
      if (w < 48) return;
      const raw = img.getAttribute('src') || '';
      try {
        const abs = new URL(raw, location.origin).href;
        if (/^https?:\/\//i.test(abs) && !urls.includes(abs)) urls.push(abs);
      } catch (_) {}
    });
    return urls.slice(0, 12);
  }

  async function fetchLinuxDoTopicData() {
    const match = location.pathname.match(/^\/t\/(?:([^/]+)\/)?(\d+)/i);
    if (!match) throw new Error('当前页面不是 Linux.do 帖子详情页');
    const topicId = match[2];
    const jsonUrl = `${location.origin}/t/${topicId}.json`;

    const resp = await fetch(jsonUrl, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!resp.ok) throw new Error(`获取帖子数据失败 (HTTP ${resp.status})`);
    return resp.json();
  }

  async function archiveLinuxDoTopic(mode = 'op') {
    if (!isLinuxDoTopicPage()) {
      toast('该功能仅在 linux.do 帖子页生效', { type: 'error' });
      return;
    }
    if (!state.config.databaseId || !state.config.token) {
      toast('请先连接 Notion 速记库', { type: 'error' });
      openSetup(1);
      return;
    }
    if (state.linuxdoBusy) return;
    state.linuxdoBusy = true;
    refreshPageContextBanners();

    try {
      const data = await fetchLinuxDoTopicData();
      const title = String(data.title || data.fancy_title || document.title || 'Linux.do 帖子').replace(/<[^>]+>/g, '').trim();
      const posts = Array.isArray(data.post_stream?.posts) ? data.post_stream.posts : [];
      if (!posts.length) throw new Error('未读取到帖子楼层内容');

      const op = posts.find((p) => p.post_number === 1) || posts[0];
      const opAuthor = op.name ? `${op.name} (@${op.username})` : `@${op.username || '楼主'}`;
      const opMd = parseHtmlFragmentToMarkdown(op.cooked || '');
      const opImages = extractImagesFromCookedHtml(op.cooked || '');

      const blocks = [];
      blocks.push(buildBlock('callout', `🐧 楼主：${opAuthor} · 发布于 ${(op.created_at || '').slice(0, 10)} · 浏览 ${data.views ?? '-'} · 点赞 ${data.like_count ?? 0}`));
      blocks.push(...buildBlocks('paragraph', opMd || '(主楼无文字内容)'));
      for (const imgUrl of opImages) {
        try {
          blocks.push(buildBlock('image', imgUrl));
        } catch (_) {}
      }

      let summaryPreview = opMd.slice(0, 2000);

      if (mode === 'full') {
        const replies = posts
          .filter((p) => p.post_number !== 1 && p.cooked && !p.deleted_at)
          .map((p) => {
            const likeAction = (p.actions_summary || []).find((a) => a.id === 2);
            const likes = likeAction?.count ?? p.score ?? 0;
            return Object.assign({}, p, { _likes: likes });
          })
          .sort((a, b) => (b._likes - a._likes) || (a.post_number - b.post_number))
          .slice(0, 10)
          .sort((a, b) => a.post_number - b.post_number);

        if (replies.length) {
          blocks.push(buildBlock('divider', ''));
          blocks.push(buildBlock('heading_2', `精选高赞回复（${replies.length} 条）`));
          for (const rep of replies) {
            const repText = parseHtmlFragmentToMarkdown(rep.cooked || '').trim();
            if (!repText) continue;
            const header = `#${rep.post_number}楼 @${rep.username}${rep._likes ? ` (❤️ ${rep._likes})` : ''}`;
            blocks.push(buildBlock('callout', `${header}\n${repText.slice(0, 1800)}`));
          }
          summaryPreview += `\n\n--- 已归档 ${replies.length} 条精选回复 ---`;
        }
      }

      const topicTags = ['linux.do', ...(Array.isArray(data.tags) ? data.tags.slice(0, 6) : [])];
      const canonicalUrl = `${location.origin}/t/topic/${data.id}`;

      const record = await createRecord(
        'paragraph',
        summaryPreview,
        { title, url: canonicalUrl },
        {
          tags: topicTags,
          customTitle: truncate(title, 80),
          prebuiltBlocks: blocks
        }
      );

      toast(`已归档帖子「${truncate(title, 22)}」（共 ${blocks.length} 个区块）`, {
        type: 'success',
        actionLabel: '在 Notion 打开',
        onAction: () => openExternal(record.url)
      });
    } catch (err) {
      toast(err.message || '归档 Linux.do 帖子失败', { type: 'error' });
    } finally {
      state.linuxdoBusy = false;
      refreshPageContextBanners();
    }
  }

  // ===========================================================================
  // [#16] Webpage Image Hover Pill & Alt+Click Quick Grabber
  // ===========================================================================

  let hoveredPageImg = null;
  let imgPillHideTimer = 0;

  function fetchWebImageAsFile(imgUrl) {
    const safe = safeUrl(imgUrl);
    if (!safe) return Promise.reject(new Error(L('无效的图片地址', 'Invalid image URL')));
    return new Promise((resolve, reject) => {
      const fallbackName = (() => {
        try {
          const base = new URL(safe).pathname.split('/').pop() || 'web-image.png';
          return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.png`;
        } catch (_) {
          return `web-image-${Date.now()}.png`;
        }
      })();

      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url: safe,
          headers: { Referer: location.href },
          responseType: 'blob',
          timeout: 30000,
          onload(resp) {
            if (resp.status >= 200 && resp.status < 300 && resp.response instanceof Blob) {
              const mime = resp.response.type || 'image/png';
              const file = new File([resp.response], fallbackName, { type: mime });
              resolve(file);
            } else {
              reject(new Error(`抓取图片失败 (HTTP ${resp.status})`));
            }
          },
          onerror: () => reject(new Error(L('网络错误，无法抓取该图片', 'Network error fetching image'))),
          ontimeout: () => reject(new Error(L('抓取图片超时', 'Image fetch timed out')))
        });
        return;
      }

      fetch(safe)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.blob();
        })
        .then((blob) => resolve(new File([blob], fallbackName, { type: blob.type || 'image/png' })))
        .catch((e) => reject(e));
    });
  }

  async function grabWebImage(imgEl, targetMode = 'notion') {
    const src = imgEl?.currentSrc || imgEl?.src || imgEl?.dataset?.src || '';
    if (!src) return;
    hideImgGrabPill();
    toast(L('正在抓取图片…', 'Grabbing image…'));
    try {
      const file = await fetchWebImageAsFile(src);
      if (targetMode === 'r2') {
        const uploaded = await uploadFileToCFR2(file);
        await copyText(uploaded.markdown);
        toast(L('已转存 CF R2 并复制 Markdown！', 'Uploaded to CF R2 & copied Markdown!'), {
          type: 'success',
          actionLabel: L('查看原图', 'Open'),
          onAction: () => openExternal(uploaded.url)
        });
        return;
      }
      if (!state.config.databaseId || !state.config.token) {
        openPanel('capture', { allowDisconnected: true });
        attachComposerImage(file, { announce: true });
        return;
      }
      const altCaption = String(imgEl?.getAttribute('alt') || document.title || '').trim().slice(0, 120);
      const rec = await createRecord('image', altCaption, currentPageSource(), { file, tags: ['网页抓图'] });
      toast(L('图片已转存到 Notion！', 'Image saved to Notion!'), {
        type: 'success',
        actionLabel: L('查看', 'View'),
        onAction: () => {
          openPanel('records');
          openEdit(rec);
        }
      });
    } catch (err) {
      toast(err.message || L('转存图片失败', 'Failed to grab image'), { type: 'error' });
    }
  }

  function showImgGrabPill(imgEl) {
    if (!ui.imgGrabPill || !imgEl) return;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 130 || rect.height < 100 || rect.bottom < 20 || rect.top > window.innerHeight - 20) {
      hideImgGrabPill();
      return;
    }
    hoveredPageImg = imgEl;
    const hasR2 = cfWorkerReady();
    ui.imgGrabPill.innerHTML = `
      <button type="button" data-action="grab-img-notion">${icon('logo', 11)} <span>存 Notion</span></button>
      ${hasR2 ? `<button type="button" data-action="grab-img-r2">${icon('cloud', 11)} <span>转存图床</span></button>` : ''}
    `;
    ui.imgGrabPill.hidden = false;
    const top = clamp(rect.top + 8, 8, window.innerHeight - 40);
    const left = clamp(rect.right - (hasR2 ? 162 : 88), 8, window.innerWidth - 170);
    ui.imgGrabPill.style.top = `${Math.round(top)}px`;
    ui.imgGrabPill.style.left = `${Math.round(left)}px`;
  }

  function hideImgGrabPill() {
    if (ui.imgGrabPill) ui.imgGrabPill.hidden = true;
    hoveredPageImg = null;
  }

  // ===========================================================================
  // [#20] Persistent Web Highlighter & Reading Progress Bookmark
  // ===========================================================================

  function ensureHostHighlightStyle() {
    if (document.getElementById('nqc-host-hl-style')) return;
    const st = document.createElement('style');
    st.id = 'nqc-host-hl-style';
    st.textContent = [
      'mark[data-nqc-hl]{color:inherit;padding:1px 0;border-radius:3px;cursor:pointer;transition:filter .15s ease,box-shadow .25s ease}',
      'mark[data-nqc-hl]:hover{filter:brightness(.94)}',
      'mark[data-nqc-hl="yellow"]{background:rgba(248,216,92,.44);border-bottom:1.5px solid rgba(215,170,24,.65)}',
      'mark[data-nqc-hl="green"]{background:rgba(125,216,155,.38);border-bottom:1.5px solid rgba(58,162,96,.65)}',
      'mark[data-nqc-hl="blue"]{background:rgba(122,184,245,.36);border-bottom:1.5px solid rgba(54,126,204,.65)}',
      'mark[data-nqc-hl="pink"]{background:rgba(245,152,182,.36);border-bottom:1.5px solid rgba(206,82,124,.65)}',
      '.nqc-resume-flash{animation:nqcResumePulse 2.2s ease-out 1}',
      '@keyframes nqcResumePulse{0%{background-color:rgba(221,104,72,.34)}100%{background-color:transparent}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  function wrapRangeWithHighlightMark(range, hlId, color) {
    if (!range || range.collapsed) return false;
    ensureHostHighlightStyle();
    const walker = document.createTreeWalker(
      range.commonAncestorContainer.nodeType === 3 ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent || parent.closest(`#${HOST_ID}, script, style, textarea, input, mark[data-nqc-hl]`)) return NodeFilter.FILTER_REJECT;
          return range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      }
    );
    const textNodes = [];
    let current = walker.nextNode();
    while (current) {
      textNodes.push(current);
      current = walker.nextNode();
    }
    if (!textNodes.length && range.startContainer.nodeType === 3) {
      textNodes.push(range.startContainer);
    }
    let wrapped = false;
    for (const node of textNodes) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;
      const targetNode = start > 0 ? node.splitText(start) : node;
      if (end - start < targetNode.nodeValue.length) {
        targetNode.splitText(end - start);
      }
      const mark = document.createElement('mark');
      mark.setAttribute('data-nqc-hl', color || 'yellow');
      mark.setAttribute('data-nqc-hl-id', hlId);
      targetNode.parentNode?.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      wrapped = true;
    }
    return wrapped;
  }

  function recordWebHighlightFromSelection(options = {}) {
    if (state.config.webHighlight === false || state.mini.highlightOnSave === false) return null;
    const exact = String(options.exactText || state.selection?.text || '').trim();
    if (!exact || exact.length < 2) return null;
    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return null;

    const hlId = `hl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const color = options.color || state.mini.highlightColor || state.config.highlightColor || 'yellow';

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
      try {
        wrapRangeWithHighlightMark(sel.getRangeAt(0), hlId, color);
      } catch (_) {}
    }

    const prev = state.pageStore[pageKey] || { highlights: [] };
    const highlights = Array.isArray(prev.highlights) ? prev.highlights.slice() : [];
    const entry = {
      id: hlId,
      exact: exact.slice(0, 1200),
      color,
      note: String(options.note || '').slice(0, 500),
      recordId: options.recordId || '',
      createdAt: Date.now()
    };
    highlights.push(entry);
    state.pageStore[pageKey] = Object.assign({}, prev, {
      highlights: highlights.slice(-80),
      updatedAt: Date.now()
    });
    persistPageStore();
    return entry;
  }

  function anchorTextQuoteInBody(exact) {
    if (!exact || !document.body) return null;
    const needle = exact.replace(/\s+/g, ' ').trim();
    if (needle.length < 2) return null;
    const snippet = needle.slice(0, 120);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest(`#${HOST_ID}, script, style, noscript, textarea, input, mark[data-nqc-hl]`)) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    let node = walker.nextNode();
    while (node) {
      const idx = node.nodeValue.indexOf(snippet);
      if (idx >= 0) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, Math.min(node.nodeValue.length, idx + snippet.length));
        return range;
      }
      node = walker.nextNode();
    }
    return null;
  }

  function restorePageHighlights() {
    if (state.config.webHighlight === false || !document.body) return;
    const entry = currentPageStoreEntry();
    const list = entry?.highlights;
    if (!Array.isArray(list) || !list.length) return;
    ensureHostHighlightStyle();
    for (const hl of list) {
      if (!hl?.id || !hl.exact) continue;
      if (document.querySelector(`mark[data-nqc-hl-id="${hl.id}"]`)) continue;
      const range = anchorTextQuoteInBody(hl.exact);
      if (range) {
        try {
          wrapRangeWithHighlightMark(range, hl.id, hl.color || 'yellow');
        } catch (_) {}
      }
    }
  }

  function removeWebHighlightById(hlId) {
    if (!hlId) return;
    document.querySelectorAll(`mark[data-nqc-hl-id="${hlId}"]`).forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize?.();
    });
    const pageKey = normalizePageUrl(location.href);
    const prev = state.pageStore[pageKey];
    if (prev && Array.isArray(prev.highlights)) {
      state.pageStore[pageKey] = Object.assign({}, prev, {
        highlights: prev.highlights.filter((h) => h.id !== hlId),
        updatedAt: Date.now()
      });
      persistPageStore();
    }
    if (ui.hlPopover) ui.hlPopover.hidden = true;
  }

  function detectVisibleReadingAnchor() {
    const docEl = document.documentElement;
    const maxScroll = Math.max(1, docEl.scrollHeight - window.innerHeight);
    const ratio = clamp(window.scrollY / maxScroll, 0, 1);
    let postNumber = 0;
    let snippet = '';

    if (isLinuxDoTopicPage()) {
      const posts = Array.from(document.querySelectorAll('article[id^="post_"], .topic-post'));
      for (const el of posts) {
        const r = el.getBoundingClientRect();
        if (r.bottom > 90) {
          const idAttr = el.id || el.querySelector('article[id^="post_"]')?.id || '';
          const m = /post_(\d+)/.exec(idAttr);
          if (m) postNumber = Number(m[1]);
          snippet = (el.querySelector('.cooked')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90);
          break;
        }
      }
    }

    if (!snippet && document.body) {
      const blocks = Array.from(document.body.querySelectorAll('p, h1, h2, h3, li, blockquote, pre'));
      for (const b of blocks) {
        if (b.closest(`#${HOST_ID}`)) continue;
        const r = b.getBoundingClientRect();
        if (r.top >= 40 && r.top <= window.innerHeight * 0.65) {
          const txt = (b.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length >= 12) {
            snippet = txt.slice(0, 90);
            break;
          }
        }
      }
    }

    return { ratio, postNumber, snippet };
  }

  async function saveReadingProgressBookmark() {
    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return;
    const anchor = detectVisibleReadingAnchor();
    const prev = state.pageStore[pageKey] || { highlights: [] };
    const bookmark = {
      ratio: anchor.ratio,
      postNumber: anchor.postNumber || 0,
      snippet: anchor.snippet || '',
      title: document.title || hostnameOf(location.href),
      url: location.href,
      updatedAt: Date.now()
    };
    state.pageStore[pageKey] = Object.assign({}, prev, { bookmark, updatedAt: Date.now() });
    persistPageStore();
    refreshPageContextBanners();

    const pct = `${Math.round(anchor.ratio * 100)}%`;
    const floorLabel = anchor.postNumber ? ` · #${anchor.postNumber}楼` : '';

    // If Notion is connected, also save/update a bookmark note in Notion for cross-device reference
    if (state.config.databaseId && state.config.token) {
      try {
        const bmUrl = (isLinuxDoTopicPage() && anchor.postNumber)
          ? location.href.replace(/(\/t\/(?:[^/]+\/)?\d+)(?:\/\d+)?/, `$1/${anchor.postNumber}`)
          : location.href;
        const noteBody = `🔖 阅读进度：${pct}${floorLabel}${anchor.snippet ? `\n> ${anchor.snippet}` : ''}`;
        await createRecord('bookmark', `${bmUrl}\n${noteBody}`, { title: document.title || '', url: bmUrl }, {
          tags: ['续读书签'],
          customTitle: truncate(`🔖 [读至 ${pct}${floorLabel}] ${document.title || hostnameOf(location.href)}`, 76),
          skipAutoForward: true
        });
      } catch (_) {}
    }

    toast(L(`已记录阅读进度（${pct}${floorLabel}），下次打开可一键续读`, `Saved reading progress (${pct}${floorLabel})`), { type: 'success' });
  }

  function jumpToReadingBookmark() {
    const entry = currentPageStoreEntry();
    const bm = entry?.bookmark;
    if (!bm) return;

    if (bm.postNumber) {
      const postEl = document.getElementById(`post_${bm.postNumber}`) || document.querySelector(`[data-post-number="${bm.postNumber}"]`);
      if (postEl) {
        postEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        postEl.classList.add('nqc-resume-flash');
        setTimeout(() => postEl.classList.remove('nqc-resume-flash'), 2400);
        return;
      }
    }

    if (bm.snippet) {
      const range = anchorTextQuoteInBody(bm.snippet.slice(0, 60));
      const el = range?.startContainer?.parentElement;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        ensureHostHighlightStyle();
        el.classList.add('nqc-resume-flash');
        setTimeout(() => el.classList.remove('nqc-resume-flash'), 2400);
        return;
      }
    }

    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.round((bm.ratio || 0) * maxScroll), behavior: 'smooth' });
  }

  function clearReadingBookmark() {
    const pageKey = normalizePageUrl(location.href);
    const prev = state.pageStore[pageKey];
    if (!prev) return;
    const next = Object.assign({}, prev);
    delete next.bookmark;
    state.pageStore[pageKey] = next;
    persistPageStore();
    refreshPageContextBanners();
    toast(L('已清除本页续读书签', 'Reading bookmark cleared'));
  }

  // ===========================================================================
  // [#22] Multi-Channel Forwarders (Obsidian / Telegram / 飞书 / 企业微信 / Anki)
  // ===========================================================================

  function gmJsonRequest(method, url, body, extraHeaders = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, extraHeaders);
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data,
          timeout: 20000,
          onload(resp) {
            let parsed = null;
            try { parsed = resp.responseText ? JSON.parse(resp.responseText) : {}; } catch (_) {}
            if (resp.status >= 200 && resp.status < 300) resolve({ status: resp.status, data: parsed, text: resp.responseText });
            else reject(new Error(parsed?.description || parsed?.msg || parsed?.errmsg || `HTTP ${resp.status}`));
          },
          onerror: () => reject(new Error(`无法连接 ${url}`)),
          ontimeout: () => reject(new Error(`连接超时: ${url}`))
        });
        return;
      }
      fetch(url, { method, headers, body: data })
        .then(async (r) => {
          const txt = await r.text();
          let parsed = null;
          try { parsed = txt ? JSON.parse(txt) : {}; } catch (_) {}
          if (r.ok) resolve({ status: r.status, data: parsed, text: txt });
          else reject(new Error(parsed?.description || `HTTP ${r.status}`));
        })
        .catch(reject);
    });
  }

  async function sendToAnkiConnect(front, back, tags = []) {
    const fwd = state.config.forwarders || FORWARDER_DEFAULTS;
    const ankiUrl = String(fwd.ankiUrl || 'http://127.0.0.1:8765').trim();
    const deckName = String(fwd.ankiDeck || 'Default').trim() || 'Default';
    const modelName = String(fwd.ankiModel || 'Basic').trim() || 'Basic';

    const res = await gmJsonRequest('POST', ankiUrl, {
      action: 'addNote',
      version: 6,
      params: {
        note: {
          deckName,
          modelName,
          fields: {
            Front: escapeHTML(front).replace(/\n/g, '<br>'),
            Back: escapeHTML(back).replace(/\n/g, '<br>')
          },
          options: { allowDuplicate: false },
          tags: ['NotionQuickCapture', ...tags.map((t) => String(t).replace(/\s+/g, '_'))]
        }
      }
    });
    if (res.data?.error) {
      throw new Error(`AnkiConnect: ${res.data.error}`);
    }
    return res.data?.result;
  }

  async function forwardRecordToObsidian(record, fwd) {
    const folder = String(fwd.obsidianFolder || 'QuickCapture').replace(/^\/+|\/+$/g, '');
    const safeTitle = String(record.title || '速记').replace(/[\\/:*?"<>|]/g, '-').slice(0, 70) || '速记';
    const datePrefix = new Date().toISOString().slice(0, 10);
    const md = [
      '---',
      `title: "${safeTitle.replace(/"/g, '\\"')}"`,
      `created: ${record.createdAt || new Date().toISOString()}`,
      record.sourceUrl ? `source: "${record.sourceUrl}"` : '',
      recordTagsOf(record).length ? `tags: [${recordTagsOf(record).map((t) => `"${t}"`).join(', ')}]` : '',
      '---',
      '',
      record.content || ''
    ].filter((l) => l !== '').join('\n');

    if (fwd.obsidianMode === 'uri') {
      const vaultParam = fwd.obsidianVault ? `vault=${encodeURIComponent(fwd.obsidianVault)}&` : '';
      const fileParam = encodeURIComponent(`${folder ? `${folder}/` : ''}${datePrefix}-${safeTitle}`);
      const uri = `obsidian://new?${vaultParam}file=${fileParam}&content=${encodeURIComponent(md)}`;
      const a = document.createElement('a');
      a.href = uri;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return 'Obsidian URI';
    }

    const base = String(fwd.obsidianApiUrl || 'http://127.0.0.1:27123').replace(/\/+$/, '');
    const targetPath = `${folder ? `${folder}/` : ''}${datePrefix}-${safeTitle}.md`;
    const headers = Object.assign(
      { 'Content-Type': 'text/markdown; charset=utf-8' },
      fwd.obsidianApiKey ? { Authorization: `Bearer ${fwd.obsidianApiKey}` } : {}
    );
    await gmJsonRequest('PUT', `${base}/vault/${encodeURI(targetPath)}`, md, headers);
    return 'Obsidian REST';
  }

  async function forwardRecordToTelegram(record, fwd) {
    const token = String(fwd.telegramBotToken || '').trim();
    const chatId = String(fwd.telegramChatId || '').trim();
    if (!token || !chatId) throw new Error('请填写 Telegram Bot Token 与 Chat ID');
    const tags = recordTagsOf(record);
    const text = [
      `📝 ${record.title || '速记'}`,
      record.content && record.content !== record.title ? `\n${record.content.slice(0, 2800)}` : '',
      tags.length ? `\n${tags.map((t) => `#${t.replace(/\s+/g, '_')}`).join(' ')}` : '',
      record.sourceUrl ? `\n🔗 ${record.sourceUrl}` : ''
    ].filter(Boolean).join('\n');
    await gmJsonRequest('POST', `https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId,
      text,
      disable_web_page_preview: true
    });
    return 'Telegram';
  }

  async function forwardRecordToFeishu(record, fwd) {
    const url = String(fwd.feishuWebhook || '').trim();
    if (!url) throw new Error('请填写飞书 Webhook 地址');
    const text = `【${record.title || 'Notion 速记'}】\n${record.content || ''}${record.sourceUrl ? `\n🔗 ${record.sourceUrl}` : ''}`;
    const res = await gmJsonRequest('POST', url, { msg_type: 'text', content: { text: text.slice(0, 4000) } });
    if (res.data?.code && res.data.code !== 0) throw new Error(res.data.msg || '飞书返回错误');
    return '飞书';
  }

  async function forwardRecordToWeCom(record, fwd) {
    const url = String(fwd.wecomWebhook || '').trim();
    if (!url) throw new Error('请填写企业微信 Webhook 地址');
    const md = `### ${record.title || 'Notion 速记'}\n${record.content || ''}${record.sourceUrl ? `\n> [来源链接](${record.sourceUrl})` : ''}`;
    const res = await gmJsonRequest('POST', url, { msgtype: 'markdown', markdown: { content: md.slice(0, 3800) } });
    if (res.data?.errcode && res.data.errcode !== 0) throw new Error(res.data.errmsg || '企业微信返回错误');
    return '企业微信';
  }

  async function dispatchForwardersForRecord(record, options = {}) {
    const fwd = Object.assign({}, FORWARDER_DEFAULTS, state.config.forwarders || {}, options.overrideFwd || {});
    const targetChannel = options.onlyChannel || '';
    const tasks = [];
    const okList = [];
    const errList = [];

    const runOne = (name, promiseFn) => {
      tasks.push(promiseFn().then(() => okList.push(name)).catch((e) => errList.push(`${name}: ${e.message}`)));
    };

    if ((!targetChannel && fwd.obsidianEnabled) || targetChannel === 'obsidian') {
      runOne('Obsidian', () => forwardRecordToObsidian(record, fwd));
    }
    if ((!targetChannel && fwd.telegramEnabled) || targetChannel === 'telegram') {
      runOne('Telegram', () => forwardRecordToTelegram(record, fwd));
    }
    if ((!targetChannel && fwd.feishuEnabled) || targetChannel === 'feishu') {
      runOne('飞书', () => forwardRecordToFeishu(record, fwd));
    }
    if ((!targetChannel && fwd.wecomEnabled) || targetChannel === 'wecom') {
      runOne('企业微信', () => forwardRecordToWeCom(record, fwd));
    }
    if ((!targetChannel && fwd.ankiEnabled) || targetChannel === 'anki') {
      runOne('Anki', () => sendToAnkiConnect(record.title || '速记', record.content || record.title || '', recordTagsOf(record)));
    }

    if (!tasks.length) {
      throw new Error(L('请先在「设置 → 多端联动转发槽」开启至少一个转发目标', 'Enable at least one forwarder in Settings first'));
    }
    await Promise.all(tasks);
    return { okList, errList };
  }

  async function dispatchAutoForwarders(record) {
    const res = await dispatchForwardersForRecord(record).catch(() => null);
    if (res?.errList?.length) {
      console.warn('[Notion 速记] 部分自动转发失败:', res.errList);
    }
  }

  function collectForwardersFormPatch() {
    const sub = ui.subview;
    if (!sub) return state.config.forwarders || FORWARDER_DEFAULTS;
    const prev = state.config.forwarders || FORWARDER_DEFAULTS;
    return Object.assign({}, prev, {
      obsidianMode: sub.querySelector('.fwd-obs-mode')?.value || prev.obsidianMode || 'rest',
      obsidianApiUrl: String(sub.querySelector('.fwd-obs-url')?.value ?? prev.obsidianApiUrl ?? '').trim(),
      obsidianApiKey: String(sub.querySelector('.fwd-obs-key')?.value ?? prev.obsidianApiKey ?? '').trim(),
      obsidianVault: String(sub.querySelector('.fwd-obs-vault')?.value ?? prev.obsidianVault ?? '').trim(),
      obsidianFolder: String(sub.querySelector('.fwd-obs-folder')?.value ?? prev.obsidianFolder ?? 'QuickCapture').trim(),
      telegramBotToken: String(sub.querySelector('.fwd-tg-token')?.value ?? prev.telegramBotToken ?? '').trim(),
      telegramChatId: String(sub.querySelector('.fwd-tg-chat')?.value ?? prev.telegramChatId ?? '').trim(),
      feishuWebhook: String(sub.querySelector('.fwd-fs-url')?.value ?? prev.feishuWebhook ?? '').trim(),
      wecomWebhook: String(sub.querySelector('.fwd-wc-url')?.value ?? prev.wecomWebhook ?? '').trim(),
      ankiUrl: String(sub.querySelector('.fwd-anki-url')?.value ?? prev.ankiUrl ?? 'http://127.0.0.1:8765').trim(),
      ankiDeck: String(sub.querySelector('.fwd-anki-deck')?.value ?? prev.ankiDeck ?? 'Default').trim(),
      ankiModel: String(sub.querySelector('.fwd-anki-model')?.value ?? prev.ankiModel ?? 'Basic').trim()
    });
  }

  function renderForwardersSettings() {
    const fwd = state.config.forwarders || FORWARDER_DEFAULTS;
    ui.subview.innerHTML = `
      ${settingsPageHead(L('多端联动转发槽', 'Multi-Channel Forwarders'))}
      <div class="subview-body">
        <div class="settings-card">
          <div class="settings-row">
            <span class="row-icon">${icon('bolt', 14)}</span>
            <div class="row-main">
              <div class="row-title">${L('保存速记时自动联动转发', 'Auto-forward when saving notes')}</div>
              <div class="row-sub">${L('开启后，每次存入 Notion 时同步推送给下方已开启的目标；也可在详情页手动点「联动转发」', 'Automatically push newly saved notes to enabled channels below')}</div>
            </div>
            <button class="switch${fwd.autoForwardOnSave ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="autoForwardOnSave" role="switch" aria-checked="${Boolean(fwd.autoForwardOnSave)}"></button>
          </div>
        </div>

        <div class="settings-subhead">Obsidian 本地库</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-row" style="padding:2px 0 6px">
              <div class="row-main"><div class="row-title">启用 Obsidian 同步</div><div class="row-sub">支持 Local REST API 静默写入或 obsidian:// 协议</div></div>
              <button class="switch${fwd.obsidianEnabled ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="obsidianEnabled" role="switch"></button>
            </div>
            <div class="cf-preset-grid">
              <select class="fwd-obs-mode blocklist-input" style="height:36px">
                <option value="rest" ${fwd.obsidianMode === 'rest' ? 'selected' : ''}>Local REST API 插件</option>
                <option value="uri" ${fwd.obsidianMode === 'uri' ? 'selected' : ''}>obsidian:// URI 唤起</option>
              </select>
              <input class="fwd-obs-folder blocklist-input" type="text" placeholder="目录名，如 QuickCapture" value="${escapeAttr(fwd.obsidianFolder || 'QuickCapture')}" />
            </div>
            <div class="cf-preset-grid" style="margin-top:5px">
              <input class="fwd-obs-url blocklist-input" type="text" placeholder="http://127.0.0.1:27123" value="${escapeAttr(fwd.obsidianApiUrl || 'http://127.0.0.1:27123')}" />
              <input class="fwd-obs-key blocklist-input" type="password" placeholder="REST API Key（或 URI 仓库名填下框）" value="${escapeAttr(fwd.obsidianApiKey || '')}" />
            </div>
            <input class="fwd-obs-vault blocklist-input" type="text" placeholder="Obsidian Vault 名称（仅 URI 模式可选）" value="${escapeAttr(fwd.obsidianVault || '')}" style="margin-top:5px" />
            <div style="margin-top:6px"><button class="bar-chip" data-action="test-forwarder" data-channel="obsidian">测试 Obsidian</button></div>
          </div>
        </div>

        <div class="settings-subhead">Telegram / 飞书 / 企业微信</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-row" style="padding:2px 0 4px">
              <div class="row-main"><div class="row-title">Telegram Bot</div></div>
              <button class="switch${fwd.telegramEnabled ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="telegramEnabled" role="switch"></button>
            </div>
            <div class="cf-preset-grid">
              <input class="fwd-tg-token blocklist-input" type="password" placeholder="Bot Token (123456:ABC...)" value="${escapeAttr(fwd.telegramBotToken || '')}" />
              <input class="fwd-tg-chat blocklist-input" type="text" placeholder="Chat ID" value="${escapeAttr(fwd.telegramChatId || '')}" />
            </div>
            <div style="margin-top:5px"><button class="bar-chip" data-action="test-forwarder" data-channel="telegram">测试 Telegram</button></div>

            <div class="settings-row" style="padding:10px 0 4px">
              <div class="row-main"><div class="row-title">飞书机器人 Webhook</div></div>
              <button class="switch${fwd.feishuEnabled ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="feishuEnabled" role="switch"></button>
            </div>
            <input class="fwd-fs-url blocklist-input" type="url" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..." value="${escapeAttr(fwd.feishuWebhook || '')}" />
            <div style="margin-top:5px"><button class="bar-chip" data-action="test-forwarder" data-channel="feishu">测试飞书</button></div>

            <div class="settings-row" style="padding:10px 0 4px">
              <div class="row-main"><div class="row-title">企业微信机器人 Webhook</div></div>
              <button class="switch${fwd.wecomEnabled ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="wecomEnabled" role="switch"></button>
            </div>
            <input class="fwd-wc-url blocklist-input" type="url" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..." value="${escapeAttr(fwd.wecomWebhook || '')}" />
            <div style="margin-top:5px"><button class="bar-chip" data-action="test-forwarder" data-channel="wecom">测试企业微信</button></div>
          </div>
        </div>

        <div class="settings-subhead">Anki 桌面端制卡 (AnkiConnect)</div>
        <div class="settings-card">
          <div class="blocklist-editor">
            <div class="settings-row" style="padding:2px 0 4px">
              <div class="row-main"><div class="row-title">启用 AnkiConnect 联动</div><div class="row-sub">开启后，划词翻译结果旁也会出现一键「Anki」制卡按钮</div></div>
              <button class="switch${fwd.ankiEnabled ? ' on' : ''}" data-action="toggle-fwd-switch" data-key="ankiEnabled" role="switch"></button>
            </div>
            <div class="cf-preset-grid">
              <input class="fwd-anki-deck blocklist-input" type="text" placeholder="牌组名，如 Default" value="${escapeAttr(fwd.ankiDeck || 'Default')}" />
              <input class="fwd-anki-model blocklist-input" type="text" placeholder="笔记类型，如 Basic" value="${escapeAttr(fwd.ankiModel || 'Basic')}" />
            </div>
            <input class="fwd-anki-url blocklist-input" type="url" placeholder="http://127.0.0.1:8765" value="${escapeAttr(fwd.ankiUrl || 'http://127.0.0.1:8765')}" style="margin-top:5px" />
            <div style="display:flex;gap:8px;margin-top:10px">
              <button class="btn-secondary" data-action="test-forwarder" data-channel="anki">测试 AnkiConnect</button>
              <div class="flex-spacer"></div>
              <button class="btn-primary accent" data-action="save-forwarders">${icon('check', 13)} 保存转发设置</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function bindHostEnhancementEvents() {
    // [#16] Hover over webpage image -> show quick grab pill; Alt+Click -> direct save
    document.addEventListener('pointerover', (event) => {
      if (state.config.imageHoverGrab === false || isHostBlocked(location.hostname)) return;
      const target = event.target;
      if (!(target instanceof HTMLImageElement)) return;
      if (target.closest(`#${HOST_ID}`)) return;
      clearTimeout(imgPillHideTimer);
      showImgGrabPill(target);
    }, { passive: true });

    document.addEventListener('pointerout', (event) => {
      const target = event.target;
      if (target === hoveredPageImg) {
        imgPillHideTimer = setTimeout(() => {
          if (!ui.imgGrabPill?.matches(':hover')) hideImgGrabPill();
        }, 320);
      }
    }, { passive: true });

    if (ui.imgGrabPill) {
      ui.imgGrabPill.addEventListener('pointerenter', () => clearTimeout(imgPillHideTimer));
      ui.imgGrabPill.addEventListener('pointerleave', () => {
        imgPillHideTimer = setTimeout(hideImgGrabPill, 220);
      });
    }

    document.addEventListener('click', (event) => {
      const path = event.composedPath?.() || [];
      if (path.includes(ui.host)) return;

      // Alt + Click on any webpage image -> instant save to Notion
      if (event.altKey && event.target instanceof HTMLImageElement && state.config.imageHoverGrab !== false) {
        event.preventDefault();
        event.stopPropagation();
        grabWebImage(event.target, 'notion');
        return;
      }

      // [#20] Click on an in-page highlight `<mark data-nqc-hl-id>` -> show popover
      const mark = event.target instanceof Element ? event.target.closest('mark[data-nqc-hl-id]') : null;
      if (mark && ui.hlPopover) {
        const hlId = mark.getAttribute('data-nqc-hl-id');
        const entry = currentPageStoreEntry();
        const hl = (entry?.highlights || []).find((h) => h.id === hlId);
        const rect = mark.getBoundingClientRect();
        ui.hlPopover.innerHTML = `
          <div style="font-weight:600;margin-bottom:3px">${L('网页荧光笔高亮', 'Web Highlight')}</div>
          <div style="color:var(--ink-2);max-height:72px;overflow:hidden" data-i18n-skip>“${escapeHTML(truncate(hl?.exact || mark.textContent || '', 90))}”</div>
          <div class="hl-popover-actions">
            ${hl?.recordId ? `<button type="button" class="bar-chip primary" data-action="open-cited-note" data-id="${escapeAttr(hl.recordId)}">${L('打开笔记', 'Open note')}</button>` : ''}
            <button type="button" class="bar-chip" data-action="remove-web-hl" data-id="${escapeAttr(hlId)}">${icon('trash', 10)} ${L('移除高亮', 'Remove')}</button>
          </div>
        `;
        ui.hlPopover.hidden = false;
        ui.hlPopover.style.top = `${Math.round(clamp(rect.bottom + 6, 8, window.innerHeight - 110))}px`;
        ui.hlPopover.style.left = `${Math.round(clamp(rect.left, 8, window.innerWidth - 290))}px`;
        return;
      }

      if (ui.hlPopover && !ui.hlPopover.hidden) {
        ui.hlPopover.hidden = true;
      }
    }, true);
  }
