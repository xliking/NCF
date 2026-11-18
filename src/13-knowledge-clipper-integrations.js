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
  let isImgPillHovered = false;
  let imgGrabSuppressUntil = 0;

  function resolveBestWebImageUrls(imgEl) {
    const httpUrls = [];
    const inlineUrls = [];
    const pushCandidate = (val) => {
      const s = String(val || '').trim();
      if (!s) return;
      if (/^data:image\//i.test(s) || /^blob:/i.test(s)) {
        if (!inlineUrls.includes(s)) inlineUrls.push(s);
        return;
      }
      try {
        const resolved = safeUrl(new URL(s, location.href).href);
        if (resolved && !httpUrls.includes(resolved)) httpUrls.push(resolved);
      } catch (_) {}
    };

    const link = imgEl?.closest?.('a.lightbox[href], a[data-download-href]');
    if (link) {
      const href = link.getAttribute('href') || '';
      if (href && /\.(?:png|jpe?g|gif|webp|avif|svg)(?:[?#]|$)/i.test(href)) {
        pushCandidate(href);
      }
    }

    const ds = imgEl?.dataset || {};
    for (const candidate of [ds.original, ds.lazySrc, ds.actualsrc, ds.src, imgEl?.currentSrc, imgEl?.src]) {
      pushCandidate(candidate);
    }

    // Prefer real HTTP(S) originals over blur-placeholder data URIs; fall back to data:/blob: (e.g. Google Images base64 thumbnails)
    return [...httpUrls, ...inlineUrls];
  }

  function extFromMime(mime) {
    const sub = String(mime || 'image/png').split('/')[1]?.toLowerCase() || 'png';
    if (sub === 'jpeg' || sub === 'jpg') return 'jpg';
    if (sub.includes('svg')) return 'svg';
    return sub.replace(/[^a-z0-9]/g, '') || 'png';
  }

  function sanitizeImageBaseName(rawTitle, ext = 'png') {
    const cleaned = String(rawTitle || '')
      .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    const stem = cleaned ? cleaned.replace(/\.[a-z0-9]{2,5}$/i, '') : `web-image-${Date.now()}`;
    return `${stem || 'image'}.${ext}`;
  }

  function parseDataImageUriToFile(dataUri, hintTitle = '') {
    const m = /^data:(image\/[a-zA-Z0-9.+-]+)(?:;charset=[^;,]+)?(;base64)?,([\s\S]*)$/i.exec(String(dataUri || '').trim());
    if (!m) throw new Error(L('无法解析 Base64 图片数据', 'Invalid data:image URI'));
    const mime = m[1].toLowerCase();
    const isBase64 = Boolean(m[2]);
    const payload = m[3] || '';
    const ext = extFromMime(mime);
    const fileName = sanitizeImageBaseName(hintTitle, ext);

    let bytes;
    if (isBase64) {
      const bin = atob(payload.replace(/\s+/g, ''));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    } else {
      const decoded = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decoded);
    }
    return new File([bytes], fileName, { type: mime });
  }

  function rasterizeImgElementToFile(imgEl, hintTitle = '') {
    return new Promise((resolve, reject) => {
      try {
        const w = Number(imgEl?.naturalWidth || imgEl?.width || 0);
        const h = Number(imgEl?.naturalHeight || imgEl?.height || 0);
        if (!w || !h || typeof document.createElement !== 'function') {
          reject(new Error('Image not rasterizable'));
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext?.('2d');
        if (!ctx || typeof canvas.toBlob !== 'function') {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(imgEl, 0, 0, w, h);
        canvas.toBlob((blob) => {
          if (blob) resolve(new File([blob], sanitizeImageBaseName(hintTitle, 'png'), { type: 'image/png' }));
          else reject(new Error('Canvas blob empty'));
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    });
  }

  function fetchWebImageAsFile(imgUrl, hintTitle = '') {
    const raw = String(imgUrl || '').trim();
    if (!raw) return Promise.reject(new Error(L('无效的图片地址', 'Invalid image URL')));

    // 1. Direct support for `data:image/jpeg;base64,/9j/...`, `data:image/png;base64,...`, `data:image/svg+xml,...`
    if (/^data:image\//i.test(raw)) {
      try {
        return Promise.resolve(parseDataImageUriToFile(raw, hintTitle));
      } catch (err) {
        return Promise.reject(err);
      }
    }

    // 2. Direct support for `blob:https://...` object URLs
    if (/^blob:/i.test(raw)) {
      return fetch(raw)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.blob();
        })
        .then((blob) => {
          const mime = blob.type || 'image/png';
          return new File([blob], sanitizeImageBaseName(hintTitle, extFromMime(mime)), { type: mime });
        });
    }

    // 3. Standard HTTP / HTTPS URLs (resolved against current page if relative)
    let safe = '';
    try {
      safe = safeUrl(new URL(raw, location.href).href);
    } catch (_) {
      safe = safeUrl(raw);
    }
    if (!safe) return Promise.reject(new Error(L('无效的图片地址', 'Invalid image URL')));

    return new Promise((resolve, reject) => {
      const fallbackName = (() => {
        try {
          const base = decodeURIComponent(new URL(safe).pathname.split('/').pop() || '');
          if (base && /\.[a-z0-9]{2,5}$/i.test(base)) return base.slice(0, 80);
          return sanitizeImageBaseName(hintTitle || base, 'png');
        } catch (_) {
          return sanitizeImageBaseName(hintTitle, 'png');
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
              const finalName = /\.[a-z0-9]{2,5}$/i.test(fallbackName) ? fallbackName : sanitizeImageBaseName(hintTitle, extFromMime(mime));
              const file = new File([resp.response], finalName, { type: mime });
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
    const candidates = resolveBestWebImageUrls(imgEl);
    if (!candidates.length) return;
    const altHint = String(imgEl?.getAttribute?.('alt') || imgEl?.getAttribute?.('title') || document.title || '').trim().slice(0, 80);
    imgGrabSuppressUntil = Date.now() + 650;
    hideImgGrabPill();
    const loadingToast = toast(L('正在抓取图片…', 'Grabbing image…'), { timeout: 25000 });
    try {
      let file = null;
      let lastErr = null;
      for (const candidateUrl of candidates) {
        try {
          file = await fetchWebImageAsFile(candidateUrl, altHint);
          if (file) break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!file) {
        try {
          file = await rasterizeImgElementToFile(imgEl, altHint);
        } catch (_) {}
      }
      if (!file) throw lastErr || new Error(L('转存图片失败', 'Failed to grab image'));

      if (targetMode === 'r2') {
        const uploaded = await uploadFileToCFR2(file);
        state.cfRuntime.lastR2Key = uploaded.key || '';
        state.cfRuntime.lastR2Url = uploaded.url;
        state.cfRuntime.lastR2Markdown = uploaded.markdown;
        await copyText(uploaded.markdown);
        if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
        removeToast(loadingToast);
        toast(L('已存入 CF 图床并复制 Markdown！', 'Saved to CF R2 & copied Markdown!'), {
          type: 'success',
          actionLabel: L('打开图床', 'Gallery'),
          onAction: () => {
            if (!state.panelOpen) openPanel('tools', { allowDisconnected: true });
            openCFSettingsPage('cf-r2-gallery');
          }
        });
        return;
      }
      if (!state.config.databaseId || !state.config.token) {
        removeToast(loadingToast);
        openPanel('capture', { allowDisconnected: true });
        attachComposerImage(file, { announce: true });
        return;
      }
      const altCaption = String(imgEl?.getAttribute?.('alt') || document.title || '').trim().slice(0, 120);
      const rec = await createRecord('image', altCaption, currentPageSource(), { file, tags: ['网页抓图'] });
      removeToast(loadingToast);
      toast(L('图片已直接存入 Notion！', 'Image saved directly to Notion!'), {
        type: 'success',
        actionLabel: L('查看记录', 'View'),
        onAction: () => {
          openPanel('records');
          openEdit(rec);
        }
      });
    } catch (err) {
      removeToast(loadingToast);
      toast(err.message || L('转存图片失败', 'Failed to grab image'), { type: 'error' });
    }
  }

  function showImgGrabPill(imgEl) {
    if (!ui.imgGrabPill || !imgEl || Date.now() < imgGrabSuppressUntil) return;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 130 || rect.height < 100 || rect.bottom < 48 || rect.top > window.innerHeight - 40) {
      hideImgGrabPill();
      return;
    }
    hoveredPageImg = imgEl;
    ui.imgGrabPill._targetImg = imgEl;
    const hasR2 = cfWorkerReady();
    ui.imgGrabPill.innerHTML = `
      <button type="button" data-action="grab-img-notion" title="${L('直接存入 Notion 速记库（出现在「记录」中）', 'Save directly into Notion database')}">${icon('logo', 11)} <span>存 Notion</span></button>
      ${hasR2 ? `<button type="button" data-action="grab-img-r2" title="${L('仅存入 CF R2 图床并复制外链（出现在「图床管理」中）', 'Upload to CF R2 image host only')}">${icon('cloud', 11)} <span>存入图床</span></button>` : ''}
    `;
    ui.imgGrabPill.hidden = false;
    const pillBox = ui.imgGrabPill.getBoundingClientRect();
    const pillW = pillBox.width > 0 && pillBox.width < 320 ? pillBox.width : (hasR2 ? 182 : 94);
    const pillH = pillBox.height > 0 && pillBox.height < 80 ? pillBox.height : 30;
    const maxTop = Math.min(window.innerHeight - pillH - 8, rect.bottom - pillH - 8);
    if (maxTop < 8) {
      hideImgGrabPill();
      return;
    }
    const top = clamp(Math.max(8, rect.top + 8), 8, maxTop);
    const minLeft = Math.max(8, rect.left + 8);
    const maxLeft = Math.min(window.innerWidth - pillW - 8, rect.right - pillW - 8);
    const left = maxLeft >= minLeft
      ? maxLeft
      : clamp(rect.right - pillW - 8, 8, Math.max(8, window.innerWidth - pillW - 8));
    ui.imgGrabPill.style.top = `${Math.round(top)}px`;
    ui.imgGrabPill.style.left = `${Math.round(left)}px`;
  }

  function hideImgGrabPill() {
    if (ui.imgGrabPill) {
      ui.imgGrabPill.hidden = true;
      ui.imgGrabPill._targetImg = null;
    }
    isImgPillHovered = false;
    hoveredPageImg = null;
  }

  // ===========================================================================
  // [#20] Temporary & Permanent Web Highlighter + Reading Progress Bookmark
  // ===========================================================================

  const tempHighlightsMap = new Map();
  let hlRestoreTimer = 0;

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
      'mark[data-nqc-hl][data-nqc-hl-temp="1"]{border-bottom-style:dashed}',
      '.nqc-resume-flash{animation:nqcResumePulse 2.2s ease-out 1}',
      '@keyframes nqcResumePulse{0%{background-color:rgba(221,104,72,.34)}100%{background-color:transparent}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  function wrapRangeWithHighlightMark(range, hlId, color, options = {}) {
    if (!range || range.collapsed) return false;
    ensureHostHighlightStyle();
    const rootNode = range.commonAncestorContainer.nodeType === 3
      ? range.commonAncestorContainer.parentNode
      : range.commonAncestorContainer;
    if (!rootNode) return false;
    const walker = document.createTreeWalker(
      rootNode,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent || parent.closest?.(`#${HOST_ID}, script, style, textarea, input, mark[data-nqc-hl]`)) return NodeFilter.FILTER_REJECT;
          return typeof range.intersectsNode === 'function'
            ? (range.intersectsNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
            : NodeFilter.FILTER_ACCEPT;
        }
      }
    );
    const textNodes = [];
    let current = walker.nextNode();
    while (current) {
      textNodes.push(current);
      current = walker.nextNode();
    }
    if (!textNodes.length && range.startContainer?.nodeType === 3) {
      textNodes.push(range.startContainer);
    }
    let wrapped = false;
    for (const node of textNodes) {
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
      if (end <= start) continue;
      const targetNode = start > 0 && typeof node.splitText === 'function' ? node.splitText(start) : node;
      if (end - start < targetNode.nodeValue.length && typeof targetNode.splitText === 'function') {
        targetNode.splitText(end - start);
      }
      const mark = document.createElement('mark');
      mark.setAttribute('data-nqc-hl', color || 'yellow');
      mark.setAttribute('data-nqc-hl-id', hlId);
      if (options.temporary) {
        mark.setAttribute('data-nqc-hl-temp', '1');
      }
      targetNode.parentNode?.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      wrapped = true;
    }
    return wrapped;
  }

  function anchorTextQuoteInBody(exact) {
    if (!exact || !document.body || typeof document.createRange !== 'function') return null;
    const needle = exact.replace(/\s+/g, ' ').trim();
    if (needle.length < 2) return null;
    const snippet = needle.slice(0, 180);

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest?.(`#${HOST_ID}, script, style, noscript, textarea, input, mark[data-nqc-hl]`)) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    let node = walker.nextNode();
    while (node) {
      // Fast path: exact match inside a single text node
      const directIdx = node.nodeValue.indexOf(snippet);
      if (directIdx >= 0) {
        const range = document.createRange();
        range.setStart(node, directIdx);
        range.setEnd(node, Math.min(node.nodeValue.length, directIdx + snippet.length));
        return range;
      }
      nodes.push(node);
      node = walker.nextNode();
    }

    // Cross-node match (e.g. table cells like `<span>18.0</span><span> / </span><span>38.893A</span>`)
    if (!nodes.length) return null;
    let normStr = '';
    const charMap = [];
    let prevWasSpace = true;

    for (let nIdx = 0; nIdx < nodes.length && normStr.length < 240000; nIdx += 1) {
      const tNode = nodes[nIdx];
      const raw = tNode.nodeValue || '';
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        if (/\s/.test(ch)) {
          if (!prevWasSpace) {
            normStr += ' ';
            charMap.push({ node: tNode, offset: i });
            prevWasSpace = true;
          }
        } else {
          normStr += ch;
          charMap.push({ node: tNode, offset: i });
          prevWasSpace = false;
        }
      }
      // Virtual space boundary if adjacent inline elements touch without whitespace, only when snippet has spaces
      if (!prevWasSpace && nIdx + 1 < nodes.length) {
        const nextFirst = (nodes[nIdx + 1].nodeValue || '')[0] || '';
        if (/\s/.test(nextFirst)) {
          // next node starts with whitespace, loop will handle it naturally
        }
      }
    }

    let matchIdx = normStr.indexOf(snippet);
    let matchLen = snippet.length;
    if (matchIdx < 0) {
      // Also try whitespace-stripped match in case inline spans have zero literal spaces between them (`<span>18.0</span><span>/</span>`)
      const compactSnippet = snippet.replace(/\s+/g, '');
      if (compactSnippet.length >= 2) {
        let compactStr = '';
        const compactMap = [];
        for (let k = 0; k < normStr.length; k += 1) {
          if (normStr[k] !== ' ') {
            compactStr += normStr[k];
            compactMap.push(charMap[k]);
          }
        }
        const cIdx = compactStr.indexOf(compactSnippet);
        if (cIdx >= 0) {
          const startPos = compactMap[cIdx];
          const endPos = compactMap[cIdx + compactSnippet.length - 1];
          if (startPos && endPos) {
            const range = document.createRange();
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset + 1);
            return range;
          }
        }
      }
      return null;
    }

    const startEntry = charMap[matchIdx];
    const endEntry = charMap[matchIdx + matchLen - 1];
    if (!startEntry || !endEntry) return null;
    const range = document.createRange();
    range.setStart(startEntry.node, startEntry.offset);
    range.setEnd(endEntry.node, endEntry.offset + 1);
    return range;
  }

  function recordWebHighlightFromSelection(options = {}) {
    const isTemporary = Boolean(options.temporary);
    if (!isTemporary && (state.config.webHighlight === false || state.mini.highlightOnSave === false)) return null;
    const exact = String(options.exactText || state.selection?.text || '').trim();
    if (!exact || exact.length < 2) return null;
    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return null;

    const hlId = `${isTemporary ? 'hl-tmp' : 'hl'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const color = options.color || state.mini.highlightColor || state.config.highlightColor || 'yellow';

    let wrapped = false;
    const candidateRange = options.range || state.selection?.range || null;
    if (candidateRange && candidateRange.startContainer?.isConnected !== false) {
      try {
        wrapped = wrapRangeWithHighlightMark(candidateRange, hlId, color, { temporary: isTemporary });
      } catch (_) {}
    }
    if (!wrapped) {
      const sel = window.getSelection?.();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        try {
          wrapped = wrapRangeWithHighlightMark(sel.getRangeAt(0), hlId, color, { temporary: isTemporary });
        } catch (_) {}
      }
    }
    if (!wrapped) {
      const anchored = anchorTextQuoteInBody(exact);
      if (anchored) {
        try {
          wrapped = wrapRangeWithHighlightMark(anchored, hlId, color, { temporary: isTemporary });
        } catch (_) {}
      }
    }

    const entry = {
      id: hlId,
      exact: exact.slice(0, 1200),
      color,
      temporary: isTemporary,
      note: String(options.note || '').slice(0, 500),
      recordId: options.recordId || '',
      createdAt: Date.now()
    };

    if (isTemporary) {
      // Temporary highlight: lives ONLY in current page memory & DOM; cleared automatically on reload/reopen!
      tempHighlightsMap.set(hlId, entry);
      return entry;
    }

    // Permanent highlight: persisted to storage so reopening/refreshing the page always restores it!
    const prev = state.pageStore[pageKey] || { highlights: [] };
    const highlights = Array.isArray(prev.highlights) ? prev.highlights.slice() : [];
    const persistedEntry = {
      id: hlId,
      exact: entry.exact,
      color,
      note: entry.note,
      recordId: entry.recordId,
      createdAt: entry.createdAt
    };
    highlights.push(persistedEntry);
    state.pageStore[pageKey] = Object.assign({}, prev, {
      highlights: highlights.slice(-120),
      updatedAt: Date.now()
    });
    persistPageStore();
    return persistedEntry;
  }

  function openHighlightChoiceDialog(options = {}) {
    const liveSel = window.getSelection?.();
    const liveText = liveSel && !liveSel.isCollapsed ? liveSel.toString().trim() : '';
    const exactText = String(options.exactText || state.selection?.text || liveText || '').trim();
    if (!exactText || exactText.length < 2) {
      toast(L('请先在网页上选中需要标记高亮的文字', 'Select text on the page first'), { type: 'error' });
      return;
    }

    let savedRange = options.range || state.selection?.range || null;
    if (!savedRange && liveSel && liveSel.rangeCount > 0 && !liveSel.isCollapsed) {
      try { savedRange = liveSel.getRangeAt(0).cloneRange(); } catch (_) {}
    }

    hideSelectionPill();
    const initialColor = state.config.highlightColor || 'yellow';
    const colorNames = [
      ['yellow', L('暖黄', 'Yellow')],
      ['green', L('清绿', 'Green')],
      ['blue', L('浅蓝', 'Blue')],
      ['pink', L('樱粉', 'Pink')]
    ];

    showDialog({
      type: 'custom-html',
      hideConfirm: true,
      cancelLabel: L('取消', 'Cancel'),
      title: L('选择高亮标记方式', 'Choose Highlight Mode'),
      hlContext: {
        exactText,
        range: savedRange,
        color: initialColor
      },
      html: `
        <div class="hl-choice-quote" data-i18n-skip>“${escapeHTML(truncate(exactText, 96))}”</div>
        <div class="hl-choice-colors">
          <span>${L('荧光笔颜色', 'Highlighter color')}</span>
          <span style="display:inline-flex;align-items:center;gap:8px">
            ${colorNames.map(([c, label]) => `
              <button type="button" class="hl-dot ${c}${c === initialColor ? ' active' : ''}" data-action="pick-hl-dialog-color" data-color="${c}" title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}"></button>
            `).join('')}
          </span>
        </div>
        <div class="hl-choice-grid">
          <button type="button" class="hl-choice-card temp" data-action="apply-highlight-mode" data-persistence="temporary">
            <span class="hl-choice-icon">${icon('clock', 16)}</span>
            <span class="hl-choice-main">
              <div class="hl-choice-title">${L('临时标记', 'Temporary Highlight')}</div>
              <div class="hl-choice-desc">${L('仅本次浏览显示高亮，刷新或重新打开网页后自动清除', 'Active for this visit only; automatically cleared on reload or reopen')}</div>
            </span>
            ${icon('chevronRight', 14)}
          </button>
          <button type="button" class="hl-choice-card perm" data-action="apply-highlight-mode" data-persistence="permanent">
            <span class="hl-choice-icon">${icon('bookmark', 16)}</span>
            <span class="hl-choice-main">
              <div class="hl-choice-title">${L('永久标记', 'Permanent Highlight')}</div>
              <div class="hl-choice-desc">${L('持久保存在本机，刷新或重新打开网页也不会清除（支持随时手动移除）', 'Saved persistently; automatically restored whenever you reopen this page')}</div>
            </span>
            ${icon('chevronRight', 14)}
          </button>
        </div>
      `
    });
  }

  function upgradeTemporaryHighlightToPermanent(hlId) {
    if (!hlId) return;
    const tempEntry = tempHighlightsMap.get(hlId);
    const marks = Array.from(document.querySelectorAll(`mark[data-nqc-hl-id="${hlId}"]`));
    const exact = String(tempEntry?.exact || marks.map((m) => m.textContent || '').join('')).trim();
    if (!exact) return;
    const color = marks[0]?.getAttribute('data-nqc-hl') || tempEntry?.color || 'yellow';
    marks.forEach((m) => m.removeAttribute('data-nqc-hl-temp'));
    tempHighlightsMap.delete(hlId);

    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return;
    const prev = state.pageStore[pageKey] || { highlights: [] };
    const highlights = Array.isArray(prev.highlights) ? prev.highlights.filter((h) => h.id !== hlId) : [];
    highlights.push({
      id: hlId,
      exact: exact.slice(0, 1200),
      color,
      note: '',
      recordId: '',
      createdAt: Date.now()
    });
    state.config.webHighlight = true;
    state.pageStore[pageKey] = Object.assign({}, prev, {
      highlights: highlights.slice(-120),
      updatedAt: Date.now()
    });
    persistPageStore();
    if (ui.hlPopover) ui.hlPopover.hidden = true;
    if (state.tab === 'tools' && state.view === 'main' && typeof renderToolsPane === 'function') {
      renderToolsPane();
    }
    toast(L('已转为永久标记（重开网页不会清除）', 'Converted to permanent highlight!'), { type: 'success' });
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
          wrapRangeWithHighlightMark(range, hl.id, hl.color || 'yellow', { temporary: false });
        } catch (_) {}
      }
    }
  }

  function scheduleRestoreHighlights(delay = 320) {
    clearTimeout(hlRestoreTimer);
    hlRestoreTimer = setTimeout(() => {
      restorePageHighlights();
    }, delay);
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
    tempHighlightsMap.delete(hlId);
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
    if (state.tab === 'tools' && state.view === 'main' && typeof renderToolsPane === 'function') {
      renderToolsPane();
    }
    toast(L('已移除高亮', 'Highlight removed'), { type: 'success' });
  }

  function clearAllPageHighlights() {
    document.querySelectorAll('mark[data-nqc-hl-id]').forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
      parent.normalize?.();
    });
    tempHighlightsMap.clear();
    const pageKey = normalizePageUrl(location.href);
    const prev = state.pageStore[pageKey];
    if (prev) {
      state.pageStore[pageKey] = Object.assign({}, prev, { highlights: [], updatedAt: Date.now() });
      persistPageStore();
    }
    if (ui.hlPopover) ui.hlPopover.hidden = true;
    if (state.tab === 'tools' && state.view === 'main' && typeof renderToolsPane === 'function') {
      renderToolsPane();
    }
    toast(L('已清空本页全部高亮', 'Cleared all highlights on this page'), { type: 'success' });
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
    const text = `【${record.title || 'NCF'}】\n${record.content || ''}${record.sourceUrl ? `\n🔗 ${record.sourceUrl}` : ''}`;
    const res = await gmJsonRequest('POST', url, { msg_type: 'text', content: { text: text.slice(0, 4000) } });
    if (res.data?.code && res.data.code !== 0) throw new Error(res.data.msg || '飞书返回错误');
    return '飞书';
  }

  async function forwardRecordToWeCom(record, fwd) {
    const url = String(fwd.wecomWebhook || '').trim();
    if (!url) throw new Error('请填写企业微信 Webhook 地址');
    const md = `### ${record.title || 'NCF'}\n${record.content || ''}${record.sourceUrl ? `\n> [来源链接](${record.sourceUrl})` : ''}`;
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
          if (!isImgPillHovered && !ui.imgGrabPill?.matches?.(':hover')) hideImgGrabPill();
        }, 280);
      }
    }, { passive: true });

    if (ui.imgGrabPill) {
      ui.imgGrabPill.addEventListener('pointerenter', () => {
        isImgPillHovered = true;
        clearTimeout(imgPillHideTimer);
      });
      ui.imgGrabPill.addEventListener('pointerleave', () => {
        isImgPillHovered = false;
        imgPillHideTimer = setTimeout(hideImgGrabPill, 200);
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
        const persistedHl = (entry?.highlights || []).find((h) => h.id === hlId);
        const tempHl = tempHighlightsMap.get(hlId);
        const hl = persistedHl || tempHl || null;
        const isTemp = Boolean(mark.getAttribute('data-nqc-hl-temp') === '1' || (!persistedHl && tempHl));
        const rect = mark.getBoundingClientRect();
        const activeCol = mark.getAttribute('data-nqc-hl') || hl?.color || 'yellow';
        ui.hlPopover.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px">
            <span style="display:inline-flex;align-items:center;gap:5px;font-weight:620">
              <span>${L('网页荧光笔高亮', 'Web Highlight')}</span>
              <span class="hl-mode-tag${isTemp ? '' : ' perm'}">${isTemp ? L('临时标记', 'Temp') : L('永久标记', 'Permanent')}</span>
            </span>
            <span style="display:inline-flex;gap:5px">
              ${['yellow', 'green', 'blue', 'pink'].map((c) => `<button type="button" class="hl-dot ${c}${c === activeCol ? ' active' : ''}" data-action="change-web-hl-color" data-id="${escapeAttr(hlId)}" data-color="${c}" aria-label="${c}"></button>`).join('')}
            </span>
          </div>
          <div style="color:var(--ink-2);max-height:72px;overflow:hidden;line-height:1.45" data-i18n-skip>“${escapeHTML(truncate(hl?.exact || mark.textContent || '', 90))}”</div>
          <div class="hl-popover-actions">
            ${hl?.recordId ? `<button type="button" class="tool-btn primary" style="height:26px;padding:0 9px;font-size:11px" data-action="open-cited-note" data-id="${escapeAttr(hl.recordId)}">${L('打开笔记', 'Open note')}</button>` : ''}
            ${isTemp ? `<button type="button" class="tool-btn primary" style="height:26px;padding:0 9px;font-size:11px" data-action="upgrade-temp-hl" data-id="${escapeAttr(hlId)}">${icon('bookmark', 11)} ${L('转为永久', 'Make permanent')}</button>` : ''}
            <button type="button" class="tool-btn" style="height:26px;padding:0 9px;font-size:11px" data-action="remove-web-hl" data-id="${escapeAttr(hlId)}">${icon('trash', 11)} ${L('移除高亮', 'Remove')}</button>
          </div>
        `;
        ui.hlPopover.hidden = false;
        ui.hlPopover.style.top = `${Math.round(clamp(rect.bottom + 6, 8, window.innerHeight - 120))}px`;
        ui.hlPopover.style.left = `${Math.round(clamp(rect.left, 8, window.innerWidth - 290))}px`;
        return;
      }

      if (ui.hlPopover && !ui.hlPopover.hidden) {
        ui.hlPopover.hidden = true;
      }
    }, true);

    // Re-apply permanent highlights when async SPA/table content renders — ONLY attach observer on pages that actually have saved highlights!
    syncHostHighlightObserver();
    const onSpaRouteChange = () => {
      syncHostHighlightObserver();
      if (currentPageStoreEntry()?.highlights?.length) scheduleRestoreHighlights(300);
    };
    window.addEventListener('hashchange', onSpaRouteChange, { passive: true });
    window.addEventListener('popstate', onSpaRouteChange, { passive: true });
  }

  let hostDomObserver = null;
  let hostDomObserving = false;

  function syncHostHighlightObserver() {
    const shouldObserve = Boolean(
      typeof MutationObserver !== 'undefined'
      && document.body
      && state.config.webHighlight !== false
      && currentPageStoreEntry()?.highlights?.length
    );
    if (!shouldObserve) {
      if (hostDomObserver && hostDomObserving) {
        hostDomObserver.disconnect();
        hostDomObserving = false;
      }
      return;
    }
    if (!hostDomObserver) {
      hostDomObserver = new MutationObserver((mutations) => {
        if (state.config.webHighlight === false) return;
        const entry = currentPageStoreEntry();
        if (!entry?.highlights?.length) {
          syncHostHighlightObserver();
          return;
        }
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            const first = m.addedNodes[0];
            if (first?.nodeType === 1 && (first.id === HOST_ID || first.hasAttribute?.('data-nqc-hl') || first.closest?.(`#${HOST_ID}`))) continue;
            scheduleRestoreHighlights(380);
            break;
          }
        }
      });
    }
    if (!hostDomObserving) {
      hostDomObserver.observe(document.body, { childList: true, subtree: true });
      hostDomObserving = true;
    }
  }
