  // ---------------------------------------------------------------------------
  // Knowledge Base RAG (#12), Memory Wakeup (#13), Image Grabber (#16),
  // Web Highlights & Reading Bookmark (#20), and Multi-Channel Forwarders (#22)
  // ---------------------------------------------------------------------------

  // ===========================================================================
  // [#12] Ask My Notion Notes (Hybrid BGE-M3 Semantic Vector + Keyword RRF RAG)
  // ===========================================================================

  let ragSyncTimer = 0;
  let ragSyncInflight = null;
  const ragPendingItems = new Map();
  const ragPendingPruneIds = new Set();

  function getRagHashesStorageKey() {
    return APP.ragHashesKey || 'ncf.rag.hashes.v1';
  }

  function readWorkerRagHashes(workerBase) {
    const key = normalizeWorkerBase(workerBase || state.config?.cf?.workerUrl);
    if (!key) return new Map();
    const raw = storage.get(getRagHashesStorageKey(), null);
    const bucket = raw && typeof raw === 'object' && raw[key] && typeof raw[key] === 'object' ? raw[key] : {};
    return new Map(Object.entries(bucket));
  }

  function writeWorkerRagHashes(workerBase, updates = [], pruneIds = []) {
    const key = normalizeWorkerBase(workerBase || state.config?.cf?.workerUrl);
    if (!key) return;
    const storageKey = getRagHashesStorageKey();
    const raw = storage.get(storageKey, null);
    const root = raw && typeof raw === 'object' ? Object.assign({}, raw) : {};
    const map = new Map(Object.entries(root[key] && typeof root[key] === 'object' ? root[key] : {}));
    for (const pid of pruneIds) {
      if (pid) map.delete(pid);
    }
    for (const it of updates) {
      if (it?.id && it.hash) {
        map.delete(it.id);
        map.set(it.id, it.hash);
      }
    }
    while (map.size > 300) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    root[key] = Object.fromEntries(map);
    const workerKeys = Object.keys(root);
    while (workerKeys.length > 8) {
      delete root[workerKeys.shift()];
    }
    storage.set(storageKey, root);
  }

  function quickRecordHash(rec) {
    const raw = `${rec?.title || ''}\n${recordTagsOf(rec).join(',')}\n${rec?.sourceTitle || ''}\n${String(rec?.content || '').slice(0, 1800)}`;
    let h = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function buildRagSyncItem(rec) {
    if (!rec?.id) return null;
    return {
      id: rec.id,
      title: rec.title || '',
      content: String(rec.content || '').slice(0, 1800),
      tags: recordTagsOf(rec),
      sourceTitle: rec.sourceTitle || '',
      updatedAt: Date.parse(rec.lastEditedAt || rec.createdAt || '') || Date.now(),
      hash: quickRecordHash(rec)
    };
  }

  function scheduleRagIndexSync(records = state.records, pruneIds = []) {
    if (typeof cfWorkerReady !== 'function' || !cfWorkerReady()) return;
    const workerBase = normalizeWorkerBase(state.config?.cf?.workerUrl);
    if (!workerBase) return;
    const syncedMap = readWorkerRagHashes(workerBase);
    const askEnabled = Boolean(state.config?.askWithNotes);

    for (const pid of pruneIds) {
      if (!pid) continue;
      ragPendingItems.delete(pid);
      if (askEnabled || syncedMap.has(pid)) {
        ragPendingPruneIds.add(pid);
      }
    }

    if (askEnabled && Array.isArray(records)) {
      for (const rec of records.slice(0, 60)) {
        const item = buildRagSyncItem(rec);
        if (!item) continue;
        ragPendingPruneIds.delete(item.id);
        if (syncedMap.get(item.id) === item.hash) continue;
        ragPendingItems.set(item.id, item);
      }
    }

    if (!ragPendingItems.size && !ragPendingPruneIds.size) return;

    clearTimeout(ragSyncTimer);
    ragSyncTimer = setTimeout(async () => {
      if (!cfWorkerReady()) return;
      if (ragSyncInflight) {
        await ragSyncInflight.catch(() => {});
      }
      const activeWorkerBase = normalizeWorkerBase(state.config?.cf?.workerUrl);
      if (!activeWorkerBase) return;
      const latestHashes = readWorkerRagHashes(activeWorkerBase);
      const items = [];
      for (const [id, it] of ragPendingItems.entries()) {
        if (latestHashes.get(id) === it.hash) {
          ragPendingItems.delete(id);
          continue;
        }
        items.push(it);
        if (items.length >= 60) break;
      }
      const prunes = Array.from(ragPendingPruneIds);
      if (!items.length && !prunes.length) return;

      const syncPromise = (async () => {
        await cfWorkerRequest('POST', '/api/rag/sync', { items, pruneIds: prunes }, { timeout: 25000 });
        writeWorkerRagHashes(activeWorkerBase, items, prunes);
        for (const it of items) {
          if (ragPendingItems.get(it.id)?.hash === it.hash) {
            ragPendingItems.delete(it.id);
          }
        }
        for (const pid of prunes) {
          ragPendingPruneIds.delete(pid);
        }
      })();
      ragSyncInflight = syncPromise;
      try {
        await syncPromise;
      } catch (_) {
      } finally {
        if (ragSyncInflight === syncPromise) ragSyncInflight = null;
      }
    }, 1800);
  }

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

    // Run semantic vector query (`/api/rag/query`) & Notion keyword query in parallel!
    const vectorTask = (typeof cfWorkerReady === 'function' && cfWorkerReady() && String(question || '').trim())
      ? (async () => {
          try {
            if (ragSyncInflight) {
              await ragSyncInflight.catch(() => {});
            }
            const workerBase = normalizeWorkerBase(state.config?.cf?.workerUrl);
            if (workerBase && (state.records?.length || ragPendingPruneIds.size)) {
              const syncedMap = readWorkerRagHashes(workerBase);
              const unsynced = (state.records || []).slice(0, 30).filter((r) => r?.id && syncedMap.get(r.id) !== quickRecordHash(r));
              const prunes = Array.from(ragPendingPruneIds);
              if (unsynced.length || prunes.length) {
                const syncItems = unsynced.map((rec) => ({
                  id: rec.id,
                  title: rec.title || '',
                  content: String(rec.content || '').slice(0, 1800),
                  tags: recordTagsOf(rec),
                  sourceTitle: rec.sourceTitle || '',
                  updatedAt: Date.parse(rec.lastEditedAt || rec.createdAt || '') || Date.now(),
                  hash: quickRecordHash(rec)
                }));
                const inlineSync = (async () => {
                  await cfWorkerRequest('POST', '/api/rag/sync', { items: syncItems, pruneIds: prunes }, { timeout: 8000 });
                  writeWorkerRagHashes(workerBase, syncItems, prunes);
                  for (const it of syncItems) {
                    if (ragPendingItems.get(it.id)?.hash === it.hash) ragPendingItems.delete(it.id);
                  }
                  for (const pid of prunes) ragPendingPruneIds.delete(pid);
                })();
                ragSyncInflight = inlineSync;
                try {
                  await inlineSync;
                } finally {
                  if (ragSyncInflight === inlineSync) ragSyncInflight = null;
                }
              }
            }
            const vRes = await cfWorkerRequest('POST', '/api/rag/query', { query: String(question).slice(0, 800), topK: 8 }, { timeout: 6500 });
            return Array.isArray(vRes?.matches) ? vRes.matches : [];
          } catch (_) {
            return [];
          }
        })()
      : Promise.resolve([]);

    const notionKeywordTask = (state.config.databaseId && state.config.token && state.schema && tokens.length)
      ? (async () => {
          const primaryKw = [...tokens].sort((a, b) => b.length - a.length)[0];
          if (!primaryKw || primaryKw.length < 2) return;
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
        })()
      : Promise.resolve();

    const [vectorMatches] = await Promise.all([vectorTask, notionKeywordTask]);

    // Hydrate up to 4 vector-matched Notion pages that aren't in local `byId` yet
    if (vectorMatches.length && state.config.token && state.schema) {
      const missingIds = vectorMatches.map((m) => m.id).filter((id) => id && !byId.has(id)).slice(0, 4);
      if (missingIds.length) {
        if (!state.api) state.api = new NotionAPI(state.config.token);
        await Promise.all(missingIds.map(async (id) => {
          try {
            const page = await state.api.retrievePage(id);
            if (page && !page.archived && !page.in_trash) {
              byId.set(page.id, recordFromPage(page, state.schema));
            }
          } catch (_) {}
        }));
      }
    }

    const pool = [...byId.values()];
    if (!pool.length) return [];
    if (!tokens.length && !vectorMatches.length) return pool.slice(0, 5);

    const lexicalScored = pool.map((rec) => {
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
    lexicalScored.sort((a, b) => b.score - a.score);

    // Reciprocal Rank Fusion (RRF: k = 60) fusing Semantic Vector Rank + Lexical Rank
    const rrfScores = new Map();
    const RRF_K = 60;
    vectorMatches.forEach((m, idx) => {
      if (!byId.has(m.id)) return;
      const prev = rrfScores.get(m.id) || 0;
      rrfScores.set(m.id, prev + (1.35 / (RRF_K + idx + 1)) + (Number(m.score) || 0) * 0.008);
    });
    lexicalScored.forEach((item, idx) => {
      const prev = rrfScores.get(item.rec.id) || 0;
      rrfScores.set(item.rec.id, prev + (1.0 / (RRF_K + idx + 1)));
    });

    if (!rrfScores.size) return pool.slice(0, 4);
    const fused = Array.from(rrfScores.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => byId.get(id))
      .filter(Boolean);
    return fused.slice(0, 6);
  }

  // ===========================================================================
  // [#13] Contextual Memory Wakeup & [#20] Reading Banners
  // ===========================================================================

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
      if (bm && (bm.ratio > 0.02 || bm.snippet)) {
        const pct = `${Math.round((bm.ratio || 0) * 100)}%`;
        ui.bookmarkBanner.hidden = false;
        ui.bookmarkBanner.innerHTML = `
          ${icon('bookmark', 13)}
          <span class="bar-title" data-i18n-skip>${L(`上次读到 ${pct}`, `Last read at ${pct}`)}${bm.snippet ? ` · “${escapeHTML(truncate(bm.snippet, 22))}”` : ''}</span>
          <button type="button" class="bar-chip primary" data-action="jump-reading-bookmark">${L('跳转续读', 'Resume')}</button>
          <button type="button" class="bar-chip" data-action="clear-reading-bookmark" title="${L('清除书签', 'Clear')}">${icon('close', 10)}</button>
        `;
      } else {
        ui.bookmarkBanner.hidden = true;
        ui.bookmarkBanner.innerHTML = '';
      }
    }

    // 2. [#13] Related Historical Notes Memory Wakeup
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
    for (const candidate of [
      ds.zoomSrc,
      ds.original,
      ds.fullSrc,
      ds.largeFile,
      imgEl?.currentSrc,
      ds.src,
      ds.lazySrc,
      ds.actualsrc,
      imgEl?.src
    ]) {
      pushCandidate(candidate);
    }

    // Prefer real HTTP(S) originals over blur-placeholder data URIs; fall back to data:/blob: (e.g. Google Images base64 thumbnails)
    return [...httpUrls, ...inlineUrls];
  }

  function extFromMime(mime) {
    const sub = String(mime || 'image/png').split(';')[0].split('/')[1]?.toLowerCase() || 'png';
    if (sub === 'jpeg' || sub === 'jpg') return 'jpg';
    if (sub.includes('svg')) return 'svg';
    if (sub === 'x-icon' || sub === 'vnd.microsoft.icon') return 'ico';
    return sub.replace(/[^a-z0-9]/g, '') || 'png';
  }

  function mimeFromImageExt(ext) {
    const clean = String(ext || '').toLowerCase().replace(/^\./, '');
    if (clean === 'jpg' || clean === 'jpeg') return 'image/jpeg';
    if (clean === 'svg') return 'image/svg+xml';
    if (clean === 'ico') return 'image/x-icon';
    if (['png', 'gif', 'webp', 'avif', 'bmp'].includes(clean)) return `image/${clean}`;
    return '';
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
          const rawMime = String(blob.type || '').split(';')[0].trim().toLowerCase();
          if (rawMime && !rawMime.startsWith('image/') && rawMime !== 'application/octet-stream') {
            throw new Error(L('目标地址未返回有效图片数据', 'Response is not a valid image'));
          }
          const actualMime = rawMime.startsWith('image/') ? rawMime : 'image/png';
          return new File([blob], sanitizeImageBaseName(hintTitle, extFromMime(actualMime)), { type: actualMime });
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

    const urlExtMatch = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)(?:[?#]|$)/i.exec(safe);
    const urlImpliedMime = urlExtMatch ? mimeFromImageExt(urlExtMatch[1]) : '';

    const buildVerifiedImageFile = (blob, fallbackName) => {
      const rawMime = String(blob?.type || '').split(';')[0].trim().toLowerCase();
      let actualMime = '';
      if (rawMime.startsWith('image/')) {
        actualMime = rawMime;
      } else if ((!rawMime || rawMime === 'application/octet-stream') && urlImpliedMime) {
        actualMime = urlImpliedMime;
      } else {
        throw new Error(L('目标地址未返回有效图片数据', 'Response is not a valid image'));
      }
      const ext = extFromMime(actualMime);
      const stem = String(fallbackName || '').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
      const finalName = stem ? `${stem}.${ext}` : sanitizeImageBaseName(hintTitle, ext);
      return new File([blob], finalName, { type: actualMime });
    };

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
              try {
                resolve(buildVerifiedImageFile(resp.response, fallbackName));
              } catch (mimeErr) {
                reject(mimeErr);
              }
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
        .then((blob) => resolve(buildVerifiedImageFile(blob, fallbackName)))
        .catch((e) => reject(e));
    });
  }

  async function resolveWebImageFile(imgEl) {
    const candidates = resolveBestWebImageUrls(imgEl);
    if (!candidates.length) throw new Error(L('未找到有效的图片地址', 'No valid image source found'));
    const altHint = String(imgEl?.getAttribute?.('alt') || imgEl?.getAttribute?.('title') || document.title || '').trim().slice(0, 80);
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
    if (!file) throw lastErr || new Error(L('抓取图片失败', 'Failed to grab image'));
    return file;
  }

  async function grabWebImage(imgEl, targetMode = 'notion') {
    if (!imgEl) return;
    imgGrabSuppressUntil = Date.now() + 650;
    hideImgGrabPill();
    const loadingToast = toast(L('正在抓取图片…', 'Grabbing image…'), { timeout: 25000 });
    try {
      const file = await resolveWebImageFile(imgEl);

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

  // ---------------------------------------------------------------------------
  // Multimodal Web Image OCR + AI Translation (`grab-img-translate`)
  // ---------------------------------------------------------------------------

  async function fileToVisionDataUrl(file, maxSide = 1560) {
    const rawMime = String(file?.type || '').split(';')[0].trim().toLowerCase();
    const isSvg = rawMime === 'image/svg+xml' || String(file?.name || '').toLowerCase().endsWith('.svg');
    if (
      isSvg
      && typeof document !== 'undefined'
      && typeof document.createElement === 'function'
      && typeof URL !== 'undefined'
      && typeof URL.createObjectURL === 'function'
    ) {
      let objUrl = '';
      try {
        objUrl = URL.createObjectURL(file);
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          const timer = setTimeout(() => reject(new Error('SVG load timeout')), 4000);
          el.onload = () => {
            clearTimeout(timer);
            resolve(el);
          };
          el.onerror = (err) => {
            clearTimeout(timer);
            reject(err);
          };
          el.src = objUrl;
        });
        const srcW = Number(img.naturalWidth || img.width || 800);
        const srcH = Number(img.naturalHeight || img.height || 600);
        const maxDim = Math.max(srcW, srcH, 1);
        const scale = maxDim < 360 ? Math.min(2, maxSide / maxDim) : Math.min(1, maxSide / maxDim);
        const cw = Math.max(1, Math.round(srcW * scale));
        const ch = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext?.('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          const pngOut = canvas.toDataURL('image/png');
          if (typeof pngOut === 'string' && pngOut.startsWith('data:image/')) return pngOut;
        }
      } catch (_) {
      } finally {
        if (objUrl) {
          try { URL.revokeObjectURL(objUrl); } catch (_) {}
        }
      }
    }

    const mime = /^image\/(png|jpeg|jpg|webp|gif)$/i.test(rawMime) ? rawMime : 'image/jpeg';
    if (typeof createImageBitmap === 'function' && typeof document.createElement === 'function') {
      try {
        const bmp = await createImageBitmap(file);
        const w = bmp.width || 0;
        const h = bmp.height || 0;
        if (w > 0 && h > 0 && (w > maxSide || h > maxSide || file.size > 680 * 1024 || !/^image\/(png|jpeg)$/i.test(mime))) {
          const scale = Math.min(1, maxSide / Math.max(w, h));
          const cw = Math.max(1, Math.round(w * scale));
          const ch = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext?.('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(bmp, 0, 0, cw, ch);
            bmp.close?.();
            const out = canvas.toDataURL('image/jpeg', 0.88);
            if (typeof out === 'string' && out.startsWith('data:image/')) return out;
          }
        }
        bmp.close?.();
      } catch (_) {}
    }
    const buf = await file.arrayBuffer();
    return `data:${mime};base64,${bytesToBase64(new Uint8Array(buf))}`;
  }

  function normalizeVisionModelId(modelId) {
    const id = String(modelId || '').trim();
    if (!id.startsWith('@cf/')) return id;
    if (/llama-4-scout|llama-3\.2.*vision|mistral-small-3\.1|llava/i.test(id)) return id;
    return '@cf/meta/llama-4-scout-17b-16e-instruct';
  }

  function visionModelConfigs() {
    const list = [];
    const seen = new Set();
    const pushUnique = (cfg) => {
      if (!cfg) return;
      const key = `${String(cfg.baseUrl || '').trim().replace(/\/+$/, '')}|${String(cfg.model || '').trim()}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push(cfg);
    };
    const customGeneral = rawAiConfigOf('general');
    const customTranslate = rawAiConfigOf('translate');
    if (translationModelReady(customTranslate)) {
      pushUnique(Object.assign({}, customTranslate, {
        model: normalizeVisionModelId(customTranslate.model),
        temperature: 0.15
      }));
    }
    if (translationModelReady(customGeneral)) {
      pushUnique(Object.assign({}, customGeneral, {
        model: normalizeVisionModelId(customGeneral.model),
        temperature: 0.15
      }));
    }
    if (typeof cfWorkerReady === 'function' && cfWorkerReady()) {
      const cf = state.config.cf || CF_DEFAULTS;
      const workerBase = normalizeWorkerBase(cf.workerUrl);
      const workerToken = String(cf.workerToken || '').trim();
      if (workerBase && workerToken) {
        pushUnique({
          baseUrl: `${workerBase}/api/ai/v1`,
          apiKey: workerToken,
          model: '@cf/meta/llama-4-scout-17b-16e-instruct',
          temperature: 0.15,
          _viaCFWorker: true
        });
      }
    }
    return list;
  }

  function parseVisionTranslateOutput(raw) {
    const text = String(raw || '').replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/i, '').trim();
    if (!text || /\[\[EMPTY\]\]/i.test(text)) {
      return { empty: true, ocrText: '', translatedText: '' };
    }
    const tagged = text.match(/\[\[OCR\]\]\s*([\s\S]*?)\s*\[\[TRANS\]\]\s*([\s\S]*)$/i);
    if (tagged) {
      return {
        empty: false,
        ocrText: tagged[1].trim(),
        translatedText: tagged[2].trim()
      };
    }
    const transOnly = text.match(/\[\[TRANS\]\]\s*([\s\S]*)$/i);
    if (transOnly) {
      return { empty: false, ocrText: '', translatedText: transOnly[1].trim() };
    }
    const cleaned = text.replace(/^(以下是图片中文字的[^：\n]*译文[：:]\s*)/i, '').trim();
    return { empty: !cleaned, ocrText: '', translatedText: cleaned };
  }

  function parseVisionTableOutput(raw) {
    let text = String(raw || '').trim();
    if (!text || /\[\[EMPTY\]\]/i.test(text)) return '';
    const fenced = text.match(/```(?:markdown|md|table)?\s*([\s\S]*?)```/i);
    if (fenced) text = fenced[1].trim();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.includes('|'));
    if (lines.length < 2) return '';
    const normalized = lines.map((line) => {
      let row = line;
      if (!row.startsWith('|')) row = `| ${row}`;
      if (!row.endsWith('|')) row = `${row} |`;
      return row;
    });
    // Ensure line[1] is a Markdown separator row (`| --- | --- |`)
    const parseCells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const colCount = Math.max(1, parseCells(normalized[0]).length);
    const isSep = (r) => parseCells(r).every((c) => /^:?-{2,}:?$/.test(c));
    if (!isSep(normalized[1])) {
      const sep = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
      normalized.splice(1, 0, sep);
    }
    return normalized.join('\n');
  }

  function markdownTableToTsv(mdTable) {
    const lines = String(mdTable || '').trim().split(/\r?\n/).filter((l) => l.includes('|'));
    const rows = [];
    for (let i = 0; i < lines.length; i += 1) {
      const cells = lines[i].replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim());
      if (i === 1 && cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      rows.push(cells.map((c) => c.replace(/\t/g, ' ')).join('\t'));
    }
    return rows.join('\n');
  }

  function renderMarkdownPipeTableHTML(mdTable) {
    const lines = String(mdTable || '').trim().split(/\r?\n/).filter((l) => l.includes('|'));
    if (lines.length < 2) return `<div class="img-trans-text" data-i18n-skip>${escapeHTML(mdTable)}</div>`;
    const parseRow = (line) => line.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim());
    const headers = parseRow(lines[0]);
    const startIdx = parseRow(lines[1]).every((c) => /^:?-{2,}:?$/.test(c)) ? 2 : 1;
    const bodyRows = lines.slice(startIdx).map(parseRow);
    return `
      <div class="img-vision-table-wrap" data-i18n-skip>
        <table class="img-vision-table">
          <thead>
            <tr>${headers.map((h) => `<th>${escapeHTML(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${bodyRows.map((r) => `<tr>${headers.map((_, idx) => `<td>${escapeHTML(r[idx] ?? '')}</td>`).join('')}</tr>`).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function parseVisionLatexOutput(raw) {
    let text = String(raw || '').trim();
    if (!text || /\[\[EMPTY\]\]/i.test(text)) return '';
    const fenced = text.match(/```(?:latex|tex|math)?\s*([\s\S]*?)```/i);
    if (fenced) text = fenced[1].trim();
    text = text
      .replace(/^\$\$\s*/, '')
      .replace(/\s*\$\$$/, '')
      .replace(/^\\\[\s*/, '')
      .replace(/\s*\\\]$/, '')
      .replace(/^\$\s*/, '')
      .replace(/\s*\$$/, '')
      .trim();
    return text;
  }

  function resolveImgTranslatePromptLang(targetCode) {
    if (targetCode === 'custom') {
      return String(state.config?.imgTranslateCustomLang || '').trim() || 'English';
    }
    return AI_LANGUAGE_NAMES[targetCode] || 'English';
  }

  function imgTranslateCacheLangKey(targetCode) {
    if (targetCode === 'auto') {
      return `auto:${state.config?.imgTranslateAutoEnTo || 'zh'}->${state.config?.imgTranslateAutoZhTo || 'en'}`;
    }
    if (targetCode === 'custom') {
      return `custom:${String(state.config?.imgTranslateCustomLang || '').trim() || 'English'}`;
    }
    return String(targetCode || 'en');
  }

  function positionImgTransPopover() {
    if (!ui.imgTransPopover || ui.imgTransPopover.hidden) return;
    const it = state.imgTranslate;
    const isWide = it.mode === 'table' || it.mode === 'latex' || it.sourceKind === 'region';
    ui.imgTransPopover.classList.toggle('wide', isWide);
    const cardW = isWide ? Math.min(456, window.innerWidth - 20) : Math.min(420, window.innerWidth - 20);
    const cardH = ui.imgTransPopover.offsetHeight > 40 ? ui.imgTransPopover.offsetHeight : 250;
    if (it.pos && Number.isFinite(it.pos.left) && Number.isFinite(it.pos.top)) {
      const left = clamp(it.pos.left, 8, Math.max(8, window.innerWidth - cardW - 8));
      const top = clamp(it.pos.top, 8, Math.max(8, window.innerHeight - Math.min(cardH, 160) - 8));
      ui.imgTransPopover.style.left = `${Math.round(left)}px`;
      ui.imgTransPopover.style.top = `${Math.round(top)}px`;
      return;
    }
    const rect = it.rect || { top: 80, right: window.innerWidth - 40, left: 40, bottom: 320 };
    const rightSpace = window.innerWidth - rect.right;
    const preferredLeft = rightSpace >= cardW + 20
      ? rect.right + 10
      : Math.min(window.innerWidth - cardW - 10, Math.max(10, rect.left));
    const left = clamp(preferredLeft, 10, Math.max(10, window.innerWidth - cardW - 10));
    const preferredTop = rightSpace >= cardW + 20 ? rect.top + 4 : (rect.bottom + 10 <= window.innerHeight - 220 ? rect.bottom + 10 : rect.top + 8);
    const top = clamp(Math.max(10, preferredTop), 10, Math.max(10, window.innerHeight - Math.min(cardH, 280) - 12));
    ui.imgTransPopover.style.left = `${Math.round(left)}px`;
    ui.imgTransPopover.style.top = `${Math.round(top)}px`;
  }

  let imgVisionCancelFn = null;

  function renderImgTransPopover() {
    if (!ui.imgTransPopover) return;
    const it = state.imgTranslate;
    if (!it.active) {
      ui.imgTransPopover.hidden = true;
      ui.imgTransPopover.innerHTML = '';
      return;
    }
    if (typeof ensurePanelStyles === 'function') ensurePanelStyles();
    const mode = ['ocr', 'translate', 'analyze', 'table', 'latex'].includes(it.mode) ? it.mode : 'translate';
    const curTarget = it.target || state.config?.imgTranslateTarget || 'en';
    const curCustomLang = String(state.config?.imgTranslateCustomLang || '');
    let bodyHtml = '';
    const liveStreamRaw = it.busy && it.streamingText ? String(it.streamingText) : '';
    if (it.busy && liveStreamRaw) {
      if (mode === 'ocr') {
        const cleanLive = liveStreamRaw.replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/i, '').replace(/^\[\[OCR\]\]\s*/i, '').trim();
        bodyHtml = `<div class="img-trans-text" data-i18n-skip>${escapeHTML(cleanLive || '…')}</div>`;
      } else if (mode === 'analyze') {
        const cleanLive = liveStreamRaw.replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/i, '').trim();
        bodyHtml = `<div class="img-trans-md" data-i18n-skip>${renderAIText(cleanLive)}</div>`;
      } else if (mode === 'table') {
        const liveTable = parseVisionTableOutput(liveStreamRaw);
        bodyHtml = liveTable
          ? renderMarkdownPipeTableHTML(liveTable)
          : `<div class="img-vision-latex-box" data-i18n-skip>${escapeHTML(liveStreamRaw)}</div>`;
      } else if (mode === 'latex') {
        bodyHtml = `<div class="img-vision-latex-box" data-i18n-skip>${escapeHTML(parseVisionLatexOutput(liveStreamRaw) || liveStreamRaw)}</div>`;
      } else {
        const transIdx = liveStreamRaw.search(/\[\[TRANS\]\]/i);
        const livePreview = transIdx >= 0
          ? liveStreamRaw.slice(transIdx).replace(/^\[\[TRANS\]\]\s*/i, '').trim()
          : liveStreamRaw.replace(/^\[\[OCR\]\]\s*/i, '').trim();
        bodyHtml = `<div class="img-trans-text" data-i18n-skip>${escapeHTML(livePreview || '…')}</div>`;
      }
    } else if (it.busy) {
      const stageTitle = it.stage === 'fetch'
        ? L('正在合成高清区域画面…', 'Capturing high-DPI image…')
        : mode === 'ocr'
          ? L('AI 正在精准提取图片文字…', 'AI is extracting text from image…')
          : mode === 'table'
            ? L('AI 正在提取图表/截图数据并生成表格…', 'Extracting chart/table data into Markdown table…')
            : mode === 'latex'
              ? L('AI 正在识别数学/物理公式并转为 LaTeX…', 'Converting formula screenshot to LaTeX…')
              : mode === 'analyze'
                ? L('AI 正在看图解析与提炼总结…', 'AI is analyzing & summarizing image…')
                : L('AI 正在识别图片文字并翻译…', 'AI is extracting & translating text…');
      const stageSub = mode === 'ocr'
        ? L('忠实还原原图文字、大小写与段落换行，完成后可一键复制…', 'Preserving exact text, casing and line breaks for 1-click copy…')
        : mode === 'table'
          ? L('自动对齐行列结构与图表数值序列，完成后可直接存入 Notion 原生表格…', 'Aligning columns & chart values for native Notion table…')
          : mode === 'latex'
            ? L('正在提取上下标、分式、矩阵与积分符号，完成后可直存 Notion 公式块…', 'Recognizing symbols & expressions for native Notion equation…')
            : mode === 'analyze'
              ? L('正在识别画面重点、红框标注与核心信息，请稍候…', 'Identifying highlights, annotations & key takeaways…')
              : L('多模态视觉模型正在提取排版与文字，请稍候…', 'Multimodal vision OCR & translation in progress…');
      bodyHtml = `
        <div class="img-vision-loading" role="status" aria-live="polite">
          <div class="img-vision-loading-row">
            <span class="img-vision-ring" aria-hidden="true"></span>
            <div>
              <div class="img-vision-stage-title">${stageTitle}</div>
              <div class="img-vision-stage-sub">${stageSub}</div>
            </div>
          </div>
          <div class="img-vision-skels" aria-hidden="true">
            <div class="img-vision-skel" style="width:94%"></div>
            <div class="img-vision-skel" style="width:81%"></div>
            <div class="img-vision-skel" style="width:62%"></div>
          </div>
        </div>
      `;
    } else if (it.missingConfig) {
      bodyHtml = `
        <div class="img-vision-error">
          ${icon('sparkle', 15)}
          <div>
            <div>${L('尚未配置多模态视觉模型。连接 Cloudflare Worker 即可免费启用框选图表转表格、公式转 LaTeX、OCR 翻译与解析总结（Llama 4 Scout 视觉模型），或在 AI 设置中填写支持视觉的 OpenAI 兼容模型。', 'Connect Cloudflare Worker for zero-config free Chart-to-Table, Formula-to-LaTeX, OCR translation & image analysis.')}</div>
            <div style="display:flex;gap:6px;margin-top:9px;flex-wrap:wrap">
              <button class="img-trans-btn primary" data-action="img-trans-open-cf" type="button">${L('连接 CF 免费 AI', 'Connect CF Free AI')}</button>
              <button class="img-trans-btn" data-action="img-trans-open-settings" type="button">${L('AI 设置', 'AI Settings')}</button>
            </div>
          </div>
        </div>
      `;
    } else if (it.error) {
      bodyHtml = `
        <div class="img-vision-error">
          ${icon('warning', 15)}
          <div>
            <div>${escapeHTML(it.error)}</div>
            <div style="display:flex;gap:6px;margin-top:9px;flex-wrap:wrap">
              <button class="img-trans-btn primary" data-action="retry-img-trans" type="button">${L('重试', 'Retry')}</button>
              ${it.sourceKind === 'region' && typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia ? `<button class="img-trans-btn" data-action="recapture-region-display" type="button">${L('🖥️ 屏幕级重截', 'HD Screen Capture')}</button>` : ''}
              <button class="img-trans-btn" data-action="img-trans-open-settings" type="button">${L('AI 设置', 'AI Settings')}</button>
            </div>
          </div>
        </div>
      `;
    } else if (mode === 'ocr') {
      bodyHtml = `<div class="img-trans-text" data-i18n-skip>${escapeHTML(it.ocrText)}</div>`;
    } else if (mode === 'table') {
      bodyHtml = renderMarkdownPipeTableHTML(it.tableMarkdown);
    } else if (mode === 'latex') {
      bodyHtml = `
        <div class="img-vision-latex-box" data-i18n-skip>${escapeHTML(it.latexText)}</div>
        <div style="margin-top:6px;font-size:10.5px;color:var(--ink-3);display:flex;justify-content:space-between;align-items:center">
          <span>${L('标准 LaTeX 语法 · 可直接粘贴至 Notion / Obsidian / Overleaf', 'Standard LaTeX · Ready for Notion / Obsidian / Overleaf')}</span>
        </div>
      `;
    } else if (mode === 'analyze') {
      bodyHtml = `<div class="img-trans-md" data-i18n-skip>${renderAIText(it.analysisText)}</div>`;
    } else {
      bodyHtml = `
        <div class="img-trans-text" data-i18n-skip>${escapeHTML(it.translatedText)}</div>
        ${it.ocrText ? `
          <div class="img-trans-ocr-wrap">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <button type="button" class="img-trans-ocr-toggle" data-action="toggle-img-trans-ocr">
                ${icon(it.showOcr ? 'chevronDown' : 'chevronRight', 11)}
                <span>${it.showOcr ? L('收起识别原文', 'Hide OCR text') : L('查看识别原文', 'Show OCR source')}</span>
              </button>
              ${it.showOcr ? `<button type="button" class="img-trans-ocr-toggle" data-action="copy-img-trans-ocr">${icon('copy', 10)} <span>${L('复制原文', 'Copy OCR')}</span></button>` : ''}
            </div>
            ${it.showOcr ? `<div class="img-trans-ocr-box" data-i18n-skip>${escapeHTML(it.ocrText)}</div>` : ''}
          </div>
        ` : ''}
      `;
    }

    const activeOutput = mode === 'ocr'
      ? it.ocrText
      : mode === 'table'
        ? it.tableMarkdown
        : mode === 'latex'
          ? it.latexText
          : mode === 'analyze'
            ? it.analysisText
            : it.translatedText;
    const showFoot = Boolean(!it.busy && !it.error && !it.missingConfig && activeOutput);
    const copyBtnLabel = mode === 'ocr'
      ? L('复制文字', 'Copy text')
      : mode === 'table'
        ? L('复制 MD 表格', 'Copy MD')
        : mode === 'latex'
          ? L('复制 LaTeX', 'Copy LaTeX')
          : mode === 'analyze'
            ? L('复制总结', 'Copy')
            : L('复制译文', 'Copy');
    const saveBtnLabel = mode === 'table'
      ? L('存 Notion 原生表格', 'Save Notion Table')
      : mode === 'latex'
        ? L('存 Notion 公式块', 'Save Notion Equation')
        : L('图文存 Notion', 'Save to Notion');

    ui.imgTransPopover.innerHTML = `
      <div class="img-trans-head" title="${L('按住标题栏空白处可拖动位置', 'Drag header to move')}">
        <div class="img-trans-modes" role="tablist" aria-label="${L('多模态视觉模式', 'Multimodal AI mode')}">
          <button type="button" role="tab" aria-selected="${mode === 'ocr'}" class="img-trans-mode${mode === 'ocr' ? ' active' : ''}" data-action="img-trans-mode" data-mode="ocr" ${it.busy ? 'disabled' : ''}>
            ${icon('text', 11.5)} <span>${L('提取文字', 'OCR')}</span>
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'translate'}" class="img-trans-mode${mode === 'translate' ? ' active' : ''}" data-action="img-trans-mode" data-mode="translate" ${it.busy ? 'disabled' : ''}>
            ${icon('translate', 11.5)} <span>${L('翻译', 'Translate')}</span>
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'analyze'}" class="img-trans-mode${mode === 'analyze' ? ' active' : ''}" data-action="img-trans-mode" data-mode="analyze" ${it.busy ? 'disabled' : ''}>
            ${icon('sparkle', 11.5)} <span>${L('总结', 'Analyze')}</span>
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'table'}" class="img-trans-mode${mode === 'table' ? ' active' : ''}" data-action="img-trans-mode" data-mode="table" ${it.busy ? 'disabled' : ''}>
            ${icon('table', 11.5)} <span>${L('转表格', 'Table')}</span>
          </button>
          <button type="button" role="tab" aria-selected="${mode === 'latex'}" class="img-trans-mode${mode === 'latex' ? ' active' : ''}" data-action="img-trans-mode" data-mode="latex" ${it.busy ? 'disabled' : ''}>
            ${icon('sigma', 11.5)} <span>${L('公式', 'LaTeX')}</span>
          </button>
        </div>
        <div class="img-trans-head-right">
          ${it.sourceKind === 'region' ? `<button type="button" class="img-trans-icon-btn" data-action="start-region-capture" data-mode="${escapeAttr(mode)}" title="${L('重新框选区域', 'Re-select region')}" aria-label="${L('重新框选区域', 'Re-select region')}">${icon('crop', 12)}</button>` : ''}
          ${it.sourceKind === 'region' && typeof navigator !== 'undefined' && navigator.mediaDevices?.getDisplayMedia && mode !== 'translate' ? `<button type="button" class="img-trans-icon-btn hd" data-action="recapture-region-display" title="${L('使用浏览器屏幕共享接口对跨域 iframe / 复杂渲染区进行像素级重截', 'Pixel-exact screen capture for iframes/WebGL')}">HD</button>` : ''}
          <button type="button" class="img-trans-close" data-action="close-img-trans" title="${L('关闭 (Esc)', 'Close (Esc)')}" aria-label="${L('关闭', 'Close')}">${icon('close', 14)}</button>
        </div>
      </div>
      ${mode === 'translate' ? (() => {
        const savedDefault = state.config?.imgTranslateTarget || 'en';
        const isPrimaryPill = curTarget === 'en' || curTarget === 'zh' || curTarget === 'auto';
        const isCurrentDefault = curTarget === savedDefault;
        const autoEnTo = state.config?.imgTranslateAutoEnTo || 'zh';
        const autoZhTo = state.config?.imgTranslateAutoZhTo || 'en';
        const autoPillLabel = (autoEnTo === 'zh' && autoZhTo === 'en')
          ? L('英↔中互译', 'EN↔ZH Auto')
          : L('双向互译', 'Auto Pair');
        return `
        <div class="img-trans-langbar">
          <div class="img-trans-langbar-main">
            <div class="img-trans-langs" role="group" aria-label="${L('翻译方向', 'Translation target')}">
              <button type="button" class="img-trans-lang${curTarget === 'en' ? ' active' : ''}" data-action="img-trans-target" data-target="en" title="${L('中文/其他语言 → 译为英语', 'Translate to English')}" ${it.busy ? 'disabled' : ''}>${L('译为英语', 'To EN')}</button>
              <button type="button" class="img-trans-lang${curTarget === 'zh' ? ' active' : ''}" data-action="img-trans-target" data-target="zh" title="${L('英语/其他语言 → 译为简体中文', 'Translate to Chinese')}" ${it.busy ? 'disabled' : ''}>${L('译为中文', 'To 中文')}</button>
              <button type="button" class="img-trans-lang${curTarget === 'auto' ? ' active' : ''}" data-action="img-trans-target" data-target="auto" title="${L('智能双向互译：识别源语言自动按默认规则互译', 'Bidirectional auto translation')}" ${it.busy ? 'disabled' : ''}>${autoPillLabel}</button>
            </div>
            <select class="img-trans-more-select${!isPrimaryPill ? ' active' : ''}" aria-label="${L('其他目标语言', 'Other languages')}" ${it.busy ? 'disabled' : ''}>
              <option value="" ${isPrimaryPill ? 'selected' : ''} disabled>${L('其他语种…', 'More…')}</option>
              ${IMG_TRANSLATE_EXTRA_TARGETS.map((item) => `<option value="${item.id}" ${curTarget === item.id ? 'selected' : ''}>${item.label}</option>`).join('')}
            </select>
            <div class="img-trans-langbar-right">
              ${isCurrentDefault
                ? `<span class="img-trans-default-badge" title="${L('当前翻译方向已是默认配置', 'Current target is default')}">${L('默认', 'Default')}</span>`
                : `<button type="button" class="img-trans-default-btn" data-action="set-img-trans-default" title="${L('将当前翻译方向保存为默认', 'Save as default target')}" ${it.busy ? 'disabled' : ''}>${L('设为默认', 'Set default')}</button>`}
              <button type="button" class="img-trans-icon-btn" data-action="open-img-trans-lang-settings" title="${L('配置默认翻译方向与英中双向规则', 'Translation language settings')}" aria-label="${L('翻译语言设置', 'Translation language settings')}">${icon('settings', 12)}</button>
            </div>
          </div>
          ${curTarget === 'custom' ? `
            <div class="img-trans-custom-row">
              <input class="img-trans-custom-input" type="text" placeholder="${L('输入要翻译成的语言（如：法语 / 阿拉伯语）', 'Enter target language (e.g. Arabic)')}" value="${escapeAttr(curCustomLang)}" ${it.busy ? 'disabled' : ''} />
              <button type="button" class="img-trans-btn primary" style="height:24px;padding:0 10px;flex:none" data-action="apply-img-trans-custom-lang" ${it.busy ? 'disabled' : ''}>${L('翻译并保存', 'Apply')}</button>
            </div>
          ` : ''}
        </div>
        `;
      })() : ''}
      ${it.busy ? `<div class="img-vision-bar" role="progressbar" aria-label="${L('正在处理', 'Loading')}"><span class="img-vision-bar-fill"></span></div>` : ''}
      <div class="img-trans-body">${bodyHtml}</div>
      ${showFoot ? `
        <div class="img-trans-foot">
          <button type="button" class="img-trans-btn" data-action="copy-img-trans">${icon('copy', 11)} <span>${copyBtnLabel}</span></button>
          ${mode === 'table' ? `<button type="button" class="img-trans-btn" data-action="copy-img-table-tsv" title="${L('复制为制表符分隔格式，可直接粘贴进 Excel / 飞书表格 / Google Sheets', 'Copy TSV for Excel / Sheets')}">${icon('table', 11)} <span>TSV</span></button>` : ''}
          ${mode === 'latex' ? `<button type="button" class="img-trans-btn" data-action="copy-img-latex-block" title="${L('复制带 $$ 包裹的块级公式', 'Copy $$...$$ block')}"><span>$$</span></button>` : ''}
          <button type="button" class="img-trans-btn primary" data-action="save-img-trans-notion" ${it.savingNotion ? 'disabled' : ''}>
            ${it.savingNotion ? `<span class="spinner" style="width:11px;height:11px;border-width:1.6px"></span>` : icon('logo', 11)}
            <span>${it.savingNotion ? L('保存中…', 'Saving…') : saveBtnLabel}</span>
          </button>
          <button type="button" class="img-trans-btn" data-action="retry-img-trans" title="${L('重新生成', 'Regenerate')}">${icon('refresh', 11)}</button>
          <button type="button" class="img-trans-btn" data-action="ask-img-trans-ai" style="margin-left:auto">${icon('sparkle', 11)} <span>${L('问 AI', 'Ask AI')}</span></button>
        </div>
      ` : ''}
    `;
    ui.imgTransPopover.hidden = false;
    positionImgTransPopover();
  }

  function closeImgTransPopover() {
    if (typeof imgVisionCancelFn === 'function') {
      try { imgVisionCancelFn(); } catch (_) {}
      imgVisionCancelFn = null;
    }
    const it = state.imgTranslate;
    it.seq += 1;
    it.active = false;
    it.busy = false;
    it.stage = '';
    it.streamingText = '';
    it.savingNotion = false;
    renderImgTransPopover();
  }

  async function runWebImageVision(imgEl, options = {}) {
    const it = state.imgTranslate;
    const nextMode = ['ocr', 'translate', 'analyze', 'table', 'latex'].includes(options.mode) ? options.mode : 'translate';
    const nextTarget = options.target || state.config?.imgTranslateTarget || it.target || 'en';
    const nextCacheLangKey = imgTranslateCacheLangKey(nextTarget);
    const preloadedFile = options.preloadedFile || null;
    const sameImg = Boolean(imgEl && it.imgEl === imgEl && it.dataUrl && it.file);
    const reuseLoaded = Boolean(!preloadedFile && (options.reuseImage || sameImg) && it.dataUrl && it.file);
    const targetImg = imgEl || it.imgEl;
    if (!targetImg && !reuseLoaded && !preloadedFile) return;

    // Instant cache hit when switching tabs on the exact same already-processed image/region (unless forceRefresh)
    if (reuseLoaded && !options.forceRefresh) {
      const hasCached = (nextMode === 'ocr' && it.ocrText)
        || (nextMode === 'analyze' && it.analysisText)
        || (nextMode === 'table' && it.tableMarkdown)
        || (nextMode === 'latex' && it.latexText)
        || (nextMode === 'translate' && it.translatedText && it.translatedLang === nextCacheLangKey);
      if (hasCached) {
        it.active = true;
        it.busy = false;
        it.mode = nextMode;
        it.error = '';
        it.missingConfig = false;
        imgGrabSuppressUntil = Date.now() + 650;
        hideImgGrabPill();
        renderImgTransPopover();
        return;
      }
    }

    if (typeof imgVisionCancelFn === 'function') {
      try { imgVisionCancelFn(); } catch (_) {}
      imgVisionCancelFn = null;
    }

    const seq = ++it.seq;
    it.active = true;
    it.busy = true;
    it.mode = nextMode;
    it.target = nextTarget;
    it.stage = reuseLoaded ? 'ai' : 'fetch';
    it.streamingText = '';
    it.error = '';
    it.missingConfig = false;

    if (!reuseLoaded) {
      it.sourceKind = options.sourceKind || (preloadedFile ? 'region' : 'image');
      it.regionRect = options.regionRect || null;
      it.imgEl = preloadedFile ? null : targetImg;
      it.rect = options.rect || (targetImg ? targetImg.getBoundingClientRect() : { top: 80, left: 80, right: 320, bottom: 260 });
      it.pos = null;
      it.file = preloadedFile || null;
      it.dataUrl = '';
      it.ocrText = '';
      it.translatedText = '';
      it.translatedLang = '';
      it.analysisText = '';
      it.tableMarkdown = '';
      it.latexText = '';
      it.showOcr = false;
    }
    imgGrabSuppressUntil = Date.now() + 650;
    hideImgGrabPill();

    const candidates = visionModelConfigs();
    if (!candidates.length) {
      it.busy = false;
      it.stage = '';
      it.missingConfig = true;
      renderImgTransPopover();
      return;
    }

    // Render loading animation immediately before any async fetch/encode work!
    renderImgTransPopover();
    await new Promise((r) => setTimeout(r, 0));
    if (seq !== it.seq || !it.active) return;

    try {
      if (!reuseLoaded) {
        const file = preloadedFile || await resolveWebImageFile(targetImg);
        if (seq !== it.seq || !it.active) return;
        const dataUrl = await fileToVisionDataUrl(file);
        if (seq !== it.seq || !it.active) return;
        it.file = file;
        it.dataUrl = dataUrl;
        it.stage = 'ai';
        renderImgTransPopover();
      }

      let visionPrompt = '';
      if (nextMode === 'ocr') {
        visionPrompt = [
          '请精准、完整地逐字提取这张图片中的所有文字内容（OCR）。',
          '要求：',
          '1. 忠实保留原文语言、标点符号、大小写、数字与原有的段落/换行排版，严禁翻译、改写、总结或补全不存在的内容。',
          '2. 直接输出纯文本本身，不要添加任何开场白、说明文字或 Markdown 代码块反引号。',
          '3. 仅当图片中完全没有任何可识别的文字时，才输出 [[EMPTY]]。'
        ].join('\n');
      } else if (nextMode === 'table') {
        visionPrompt = [
          '请仔细识别这张图片中的【统计图表（柱状图/折线图/饼图/散点图）或数据表格】，将其结构化还原为标准的 Markdown 管道表格（Pipe Table）。',
          '要求：',
          '1. 如果是图表（如 ECharts / 财报图 / 论文实验对比图），请准确读取坐标轴刻度、图例名称与数据点数值，整理为清晰的行列对比表；如果是表格截图，请完整保留表头与所有单元格数值。',
          '2. 只输出纯 Markdown 表格本身（形如 `| 列1 | 列2 |` 及分隔行 `| --- | --- |`），严禁输出任何开场白、代码块反引号或额外解释。',
          '3. 仅当图片中完全没有任何可整理为表格的数据、指标或对比项时，才输出 [[EMPTY]]。'
        ].join('\n');
      } else if (nextMode === 'latex') {
        visionPrompt = [
          '请精准识别这张图片中的【数学公式、物理方程、矩阵、微积分推导或化学方程式】，将其转换为标准、可直接编译的纯 LaTeX 数学表达式。',
          '要求：',
          '1. 只输出纯 LaTeX 公式源码本身，不要包裹外层 `$$`、`$...$` 或 Markdown 代码块，也不要输出任何中文解释或开场白。',
          '2. 若图中有多行公式或推导过程，请使用 `\\begin{aligned} ... \\end{aligned}` 对齐排版。',
          '3. 仅当图片中完全不含任何数学符号、公式或科学表达式时，才输出 [[EMPTY]]。'
        ].join('\n');
      } else if (nextMode === 'analyze') {
        visionPrompt = [
          '请仔细观察并深度解析这张图片，使用清晰简洁的简体中文输出结构化总结（可使用 **加粗** 与 `- ` 要点列表，不要输出无关寒暄）：',
          '1. **核心结论**：一句话精准概括这张图片表达的核心内容、公告意图或问题结论（若图中有红框、箭头、高亮区域、弹窗提示或报错日志，请优先重点解读被标记区域；若包含英文/外文关键信息，请直接给出准确的中文含义）。',
          '2. **关键细节**：用 2～5 条精炼要点提炼图中的重要细节、数值/日期变化、功能对比或后续应对建议。'
        ].join('\n');
      } else {
        const autoEnToLang = resolveImgTranslatePromptLang(state.config?.imgTranslateAutoEnTo || 'zh');
        const autoZhToLang = resolveImgTranslatePromptLang(state.config?.imgTranslateAutoZhTo || 'en');
        const targetInstruction = nextTarget === 'auto'
          ? `自动判断图片主要语言并按双向互译规则翻译：若图片包含英文或其他非中文外语（包括中英混排界面中的英文提示框、红框标注的英文段落或外文推文），请将其准确翻译为自然流畅的 ${autoEnToLang}；若图片文字主要是中文（且无需要翻译的外文段落），请将其准确翻译为自然地道的 ${autoZhToLang}。`
          : `请将图片中的所有文字准确翻译为自然地道的 ${resolveImgTranslatePromptLang(nextTarget)}。`;

        visionPrompt = [
          '请完整识别这张图片中的所有正文与提示框文字（忽略无关的浏览器按钮水印），并完成翻译（若图中有红框或箭头重点标注的文字，请务必完整准确翻译）。',
          targetInstruction,
          '如果图片中完全没有任何可识别的文字，只输出 [[EMPTY]]。',
          '否则请严格按照以下标记格式输出，不要添加任何开场白、说明或多余解释：',
          '[[OCR]]',
          '（识别出的原始文字，保留原有段落换行）',
          '[[TRANS]]',
          '（对应的译文，保留原有段落换行）'
        ].join('\n');
      }

      const messages = [
        {
          role: 'user',
          content: [
            { type: 'text', text: visionPrompt },
            { type: 'image_url', image_url: { url: it.dataUrl } }
          ]
        }
      ];

      let rawOutput = '';
      let lastModelErr = null;
      let lastStreamRenderAt = 0;
      const registerCancel = (cancel) => {
        if (seq === it.seq) imgVisionCancelFn = cancel;
      };
      for (const modelCfg of candidates) {
        try {
          if (typeof aiRequestStreamWithConfig === 'function') {
            try {
              rawOutput = await aiRequestStreamWithConfig(modelCfg, messages, {
                maxTokens: 1800,
                timeout: 45000,
                onCancelRegister: registerCancel,
                onDelta(partial) {
                  if (seq !== it.seq || !it.active) return;
                  it.streamingText = partial;
                  const now = Date.now();
                  if (now - lastStreamRenderAt >= 75) {
                    lastStreamRenderAt = now;
                    renderImgTransPopover();
                  }
                }
              });
              if (!String(rawOutput || '').trim()) throw new Error('Empty stream');
            } catch (streamErr) {
              if (streamErr?.aborted || seq !== it.seq || !it.active) throw streamErr;
              rawOutput = await aiRequestWithConfig(modelCfg, messages, {
                maxTokens: 1800,
                timeout: 45000,
                onCancelRegister: registerCancel
              });
            }
          } else {
            rawOutput = await aiRequestWithConfig(modelCfg, messages, {
              maxTokens: 1800,
              timeout: 45000,
              onCancelRegister: registerCancel
            });
          }
          if (String(rawOutput || '').trim()) break;
        } catch (err) {
          if (err?.aborted) return;
          lastModelErr = err;
        } finally {
          if (seq === it.seq) imgVisionCancelFn = null;
        }
      }
      if (seq !== it.seq || !it.active) return;
      if (!rawOutput) {
        throw lastModelErr || new Error(L('多模态视觉识别失败，请稍后重试', 'Multimodal vision recognition failed'));
      }

      if (nextMode === 'ocr') {
        const cleanedOcr = String(rawOutput || '')
          .replace(/^```[a-z]*\s*/i, '')
          .replace(/\s*```$/i, '')
          .replace(/^\[\[OCR\]\]\s*/i, '')
          .trim();
        if (!cleanedOcr || /^\[\[EMPTY\]\]$/i.test(cleanedOcr)) {
          it.error = L('未在该图片中检测到可识别的文字内容，可切换至「总结」进行画面解读', 'No text detected — switch to Analyze tab');
        } else {
          it.ocrText = cleanedOcr;
        }
      } else if (nextMode === 'table') {
        const mdTable = parseVisionTableOutput(rawOutput);
        if (!mdTable) {
          it.error = L('未在该区域检测到可结构化的图表或表格数据，可切换至「总结」或「翻译」模式查看', 'No structured chart or table detected — try Analyze or Translate tab');
        } else {
          it.tableMarkdown = mdTable;
        }
      } else if (nextMode === 'latex') {
        const latex = parseVisionLatexOutput(rawOutput);
        if (!latex) {
          it.error = L('未在该区域检测到数学或科学公式，可切换至「转表格」或「翻译」模式', 'No formula detected — try Table or Translate tab');
        } else {
          it.latexText = latex;
        }
      } else if (nextMode === 'analyze') {
        it.analysisText = String(rawOutput || '').replace(/^```[a-z]*\s*/i, '').replace(/\s*```$/i, '').trim();
      } else {
        const parsed = parseVisionTranslateOutput(rawOutput);
        if (parsed.empty) {
          it.error = L('未在该图片中检测到可识别的文字内容，可点击上方「总结」或「转表格」进行画面解读', 'No text detected — switch to Analyze or Table tab');
        } else {
          it.ocrText = parsed.ocrText;
          it.translatedText = parsed.translatedText;
          it.translatedLang = nextCacheLangKey;
        }
      }
    } catch (err) {
      if (seq !== it.seq || !it.active) return;
      it.error = err?.message || L('多模态识别失败，请稍后重试', 'Multimodal vision failed');
    } finally {
      if (seq === it.seq && it.active) {
        it.busy = false;
        it.stage = '';
        it.streamingText = '';
        renderImgTransPopover();
      }
    }
  }

  function ocrWebImage(imgEl, options = {}) {
    return runWebImageVision(imgEl, Object.assign({}, options, { mode: 'ocr' }));
  }

  function translateWebImage(imgEl, options = {}) {
    return runWebImageVision(imgEl, Object.assign({}, options, { mode: 'translate' }));
  }

  function analyzeWebImage(imgEl, options = {}) {
    return runWebImageVision(imgEl, Object.assign({}, options, { mode: 'analyze' }));
  }

  async function askWebImage(imgEl) {
    if (!imgEl) return;
    imgGrabSuppressUntil = Date.now() + 650;
    hideImgGrabPill();
    closeImgTransPopover();
    const candidates = visionModelConfigs();
    if (!candidates.length && !aiConfigReady('general')) {
      openAISettings('chat');
      toast(L('请先连接 Cloudflare Worker 或配置支持视觉的 AI 模型', 'Configure CF Worker or a vision AI model first'), { type: 'error' });
      return;
    }
    try {
      const file = await resolveWebImageFile(imgEl);
      const dataUrl = await fileToVisionDataUrl(file);
      const page = currentPageSource();
      openAIWorkspace('ask', {
        imageDataUrl: dataUrl,
        title: L(`图片提问 · ${page.title || location.hostname}`, `Ask Image · ${page.title || location.hostname}`),
        url: page.url
      });
    } catch (err) {
      toast(err?.message || L('读取图片失败，请重试或使用框选识别', 'Failed to read image'), { type: 'error' });
    }
  }

  async function saveTranslatedImageToNotion() {
    const it = state.imgTranslate;
    const mode = it.mode || 'translate';
    const mainBody = mode === 'ocr'
      ? it.ocrText
      : mode === 'table'
        ? it.tableMarkdown
        : mode === 'latex'
          ? it.latexText
          : mode === 'analyze'
            ? it.analysisText
            : it.translatedText;
    if (!mainBody || it.savingNotion) return;

    let combinedMd = '';
    let extraBlocks = [];
    let noteTag = '图片翻译';
    let titleEmoji = '🖼️';
    let fallbackTitle = '图片翻译摘录';

    if (mode === 'ocr') {
      combinedMd = `### 📝 图片提取文字\n\n${it.ocrText}`;
      extraBlocks = buildBlocks('paragraph', combinedMd);
      noteTag = '图片提取文字';
      titleEmoji = '📝';
      fallbackTitle = '图片文字提取';
    } else if (mode === 'table') {
      combinedMd = it.tableMarkdown;
      extraBlocks = [buildBlock('table', it.tableMarkdown)];
      noteTag = '图表转表格';
      titleEmoji = '📊';
      fallbackTitle = '图表提取表格';
    } else if (mode === 'latex') {
      combinedMd = `$$\n${it.latexText}\n$$`;
      extraBlocks = [buildBlock('equation', it.latexText)];
      noteTag = '公式LaTeX';
      titleEmoji = '∑';
      fallbackTitle = '论文公式摘录';
    } else if (mode === 'analyze') {
      const mdParts = [`### ✨ 图片解析总结\n\n${it.analysisText}`];
      if (it.translatedText) mdParts.push(`### 🌐 图片译文\n\n${it.translatedText}`);
      combinedMd = mdParts.join('\n\n');
      extraBlocks = buildBlocks('paragraph', combinedMd);
      noteTag = '图片解析';
      titleEmoji = '✨';
      fallbackTitle = '图片解析总结';
    } else {
      const mdParts = [`### 🌐 图片译文\n\n${it.translatedText}`];
      if (it.ocrText) mdParts.push(`### 🔎 识别原文\n\n${it.ocrText}`);
      combinedMd = mdParts.join('\n\n');
      extraBlocks = buildBlocks('paragraph', combinedMd);
    }

    const cleanFirstLine = mainBody
      .replace(/^\s*\|/gm, '')
      .replace(/\|/g, ' · ')
      .replace(/\*\*/g, '')
      .replace(/^【[^】]+】\s*/, '')
      .split('\n')
      .find((l) => l.trim() && !/^[-:\s·]+$/.test(l)) || '';
    const summaryTitle = truncate(cleanFirstLine || document.title || fallbackTitle, 72);

    if (!state.config.databaseId || !state.config.token) {
      openPanel('capture', { allowDisconnected: true });
      state.composer.text = combinedMd;
      if (it.file) attachComposerImage(it.file, { announce: false });
      else if (mode === 'table') state.composer.type = 'table';
      else if (mode === 'latex') state.composer.type = 'equation';
      renderComposer();
      toast(L('已填入速记面板，连接 Notion 后即可保存', 'Loaded into composer — connect Notion to save'));
      return;
    }

    it.savingNotion = true;
    renderImgTransPopover();
    try {
      const recordType = it.file ? 'image' : (mode === 'table' ? 'table' : mode === 'latex' ? 'equation' : 'paragraph');
      const rec = await createRecord(
        recordType,
        combinedMd,
        currentPageSource(),
        {
          file: it.file || null,
          imageCaption: truncate(cleanFirstLine.replace(/\s+/g, ' '), 140),
          extraBlocks: it.file ? extraBlocks : undefined,
          customTitle: `${titleEmoji} ${summaryTitle}`,
          tags: [noteTag]
        }
      );
      const okMsg = mode === 'ocr'
        ? L('图片与提取的文字已一并存入 Notion！', 'Image & extracted text saved to Notion!')
        : mode === 'table'
          ? L('截图与 Notion 原生表格已一并保存！', 'Screenshot & native Notion table saved!')
          : mode === 'latex'
            ? L('截图与 Notion 原生公式块已一并保存！', 'Screenshot & native Notion equation saved!')
            : mode === 'analyze'
              ? L('图片与解析总结已一并存入 Notion！', 'Image & analysis saved to Notion!')
              : L('图片与译文已一并存入 Notion！', 'Image & translation saved to Notion!');
      toast(okMsg, {
        type: 'success',
        actionLabel: L('查看记录', 'View'),
        onAction: () => {
          openPanel('records');
          openEdit(rec);
        }
      });
    } catch (err) {
      toast(err?.message || L('存入 Notion 失败', 'Failed to save to Notion'), { type: 'error' });
    } finally {
      it.savingNotion = false;
      if (it.active) renderImgTransPopover();
    }
  }

  function askAIAboutTranslatedImage() {
    const it = state.imgTranslate;
    if (!it.translatedText && !it.ocrText && !it.analysisText && !it.tableMarkdown && !it.latexText) return;
    const ctxBody = [
      it.tableMarkdown ? `【识别出的表格数据】\n${it.tableMarkdown}` : '',
      it.latexText ? `【识别出的 LaTeX 公式】\n$$\n${it.latexText}\n$$` : '',
      it.analysisText ? `【图片解析总结】\n${it.analysisText}` : '',
      it.ocrText ? `【图片原文】\n${it.ocrText}` : '',
      it.translatedText ? `【图片译文】\n${it.translatedText}` : ''
    ].filter(Boolean).join('\n\n');
    const savedImgDataUrl = it.dataUrl || '';
    closeImgTransPopover();
    openAIWorkspace('ask', {
      text: ctxBody,
      imageDataUrl: savedImgDataUrl,
      title: `多模态解读 · ${document.title || location.hostname}`,
      url: location.href
    });
  }

  // ===========================================================================
  // [#16 Pro] Arbitrary Webpage Region Screenshot Compositor (DOM / Canvas / SVG / Video)
  // ===========================================================================

  let regionPreferredMode = 'auto';

  function detectBestVisionModeForRect(rect) {
    if (!rect || !document.body) return 'analyze';
    try {
      const mathEls = document.querySelectorAll('math, .katex, .MathJax, mjx-container, [class*="math" i], [class*="latex" i], [class*="equation" i], img[alt*="\\\\"]');
      for (const el of mathEls) {
        if (el.closest?.(`#${HOST_ID}`)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 4 && r.height > 4 && r.right > rect.left && r.left < rect.right && r.bottom > rect.top && r.top < rect.bottom) {
          return 'latex';
        }
      }
      const chartTableEls = document.querySelectorAll('canvas, table, svg, [class*="chart" i], [class*="echarts" i], [class*="plot" i]');
      for (const el of chartTableEls) {
        if (el.closest?.(`#${HOST_ID}`)) continue;
        const r = el.getBoundingClientRect();
        const overlapW = Math.min(r.right, rect.right) - Math.max(r.left, rect.left);
        const overlapH = Math.min(r.bottom, rect.bottom) - Math.max(r.top, rect.top);
        if (overlapW > 28 && overlapH > 24) {
          return 'table';
        }
      }
    } catch (_) {}
    return 'analyze';
  }

  function isDrawableSourceTaintSafe(source) {
    try {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      const pctx = probe.getContext('2d');
      pctx.drawImage(source, 0, 0, 1, 1);
      pctx.getImageData(0, 0, 1, 1);
      return true;
    } catch (_) {
      return false;
    }
  }

  function drawRoundedBoxPath(ctx, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius || 0, w / 2, h / 2));
    ctx.beginPath();
    if (r > 0 && typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
  }

  async function rasterizeSvgElementToBitmap(svgEl, width, height) {
    try {
      const clone = svgEl.cloneNode(true);
      const cs = window.getComputedStyle?.(svgEl);
      if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', String(Math.max(1, Math.round(width))));
      clone.setAttribute('height', String(Math.max(1, Math.round(height))));
      if (cs?.color) clone.style.color = cs.color;
      const xml = new XMLSerializer().serializeToString(clone);
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
      return await new Promise((resolve) => {
        const img = new Image();
        const timer = setTimeout(() => resolve(null), 2200);
        img.onload = () => {
          clearTimeout(timer);
          resolve(img);
        };
        img.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
        img.src = dataUrl;
      });
    } catch (_) {
      return null;
    }
  }

  async function rasterizeViewportRegionToFile(rect) {
    const w = Math.max(16, Math.round(rect.width));
    const h = Math.max(16, Math.round(rect.height));
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.scale(dpr, dpr);

    // 1. Base page background
    let pageBg = '#ffffff';
    for (const rootEl of [document.body, document.documentElement]) {
      if (!rootEl) continue;
      const bg = window.getComputedStyle?.(rootEl)?.backgroundColor || '';
      if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
        pageBg = bg;
        break;
      }
    }
    ctx.fillStyle = pageBg;
    ctx.fillRect(0, 0, w, h);

    // 2. Collect visible intersecting elements in DOM tree order (excluding NCF host & SVG internal children)
    const allElements = Array.from(document.body?.querySelectorAll('*') || []);
    const intersecting = [];
    for (const el of allElements) {
      if (el.id === HOST_ID || el.closest?.(`#${HOST_ID}`)) continue;
      if (el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg') continue;
      const cs = window.getComputedStyle?.(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right <= rect.left || r.left >= rect.right || r.bottom <= rect.top || r.top >= rect.bottom) continue;
      intersecting.push({ el, cs, r });
      if (intersecting.length >= 900) break;
    }

    // 3. Paint element backgrounds, borders, Canvas charts, Videos, Images & SVGs
    for (const { el, cs, r } of intersecting) {
      const x = r.left - rect.left;
      const y = r.top - rect.top;
      const radius = parseFloat(cs.borderTopLeftRadius) || 0;

      const bgColor = cs.backgroundColor;
      if (bgColor && bgColor !== 'transparent' && bgColor !== 'rgba(0, 0, 0, 0)') {
        ctx.save();
        drawRoundedBoxPath(ctx, x, y, r.width, r.height, radius);
        ctx.fillStyle = bgColor;
        ctx.fill();
        ctx.restore();
      }

      const borderW = parseFloat(cs.borderTopWidth) || parseFloat(cs.borderBottomWidth) || parseFloat(cs.borderLeftWidth) || 0;
      if (borderW > 0 && cs.borderTopStyle !== 'none' && cs.borderTopColor && cs.borderTopColor !== 'rgba(0, 0, 0, 0)') {
        ctx.save();
        drawRoundedBoxPath(ctx, x, y, r.width, r.height, radius);
        ctx.strokeStyle = cs.borderTopColor;
        ctx.lineWidth = Math.min(4, borderW);
        ctx.stroke();
        ctx.restore();
      }

      const tag = el.tagName.toLowerCase();
      if (tag === 'canvas' && el instanceof HTMLCanvasElement && el.width > 0 && el.height > 0) {
        if (isDrawableSourceTaintSafe(el)) {
          try { ctx.drawImage(el, x, y, r.width, r.height); } catch (_) {}
        }
      } else if (tag === 'video' && el instanceof HTMLVideoElement && el.videoWidth > 0) {
        if (isDrawableSourceTaintSafe(el)) {
          try { ctx.drawImage(el, x, y, r.width, r.height); } catch (_) {}
        }
      } else if (tag === 'img' && el instanceof HTMLImageElement) {
        let drawnDirect = false;
        if (el.complete && el.naturalWidth > 0 && isDrawableSourceTaintSafe(el)) {
          try {
            ctx.drawImage(el, x, y, r.width, r.height);
            drawnDirect = true;
          } catch (_) {}
        }
        if (!drawnDirect) {
          try {
            const imgFile = await resolveWebImageFile(el);
            if (imgFile && typeof createImageBitmap === 'function') {
              const bmp = await createImageBitmap(imgFile);
              ctx.drawImage(bmp, x, y, r.width, r.height);
              bmp.close?.();
            }
          } catch (_) {}
        }
      } else if (tag === 'svg') {
        const svgImg = await rasterizeSvgElementToBitmap(el, r.width, r.height);
        if (svgImg) {
          try { ctx.drawImage(svgImg, x, y, r.width, r.height); } catch (_) {}
        }
      } else if (tag === 'input' || tag === 'textarea') {
        const val = String(el.value || el.placeholder || '').trim();
        if (val) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x + 4, y + 2, Math.max(1, r.width - 8), Math.max(1, r.height - 4));
          ctx.clip();
          ctx.font = `${cs.fontStyle || 'normal'} ${cs.fontWeight || '400'} ${cs.fontSize || '13px'} ${cs.fontFamily || 'sans-serif'}`;
          ctx.fillStyle = el.value ? (cs.color || '#1f1d1a') : '#9a938a';
          ctx.textBaseline = 'middle';
          ctx.fillText(val, x + (parseFloat(cs.paddingLeft) || 8), y + r.height / 2);
          ctx.restore();
        }
      }
    }

    // 4. Paint positioned DOM text runs (exact per-line Range client rects!)
    if (document.body) {
      const textWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          const p = node.parentElement;
          if (!p || p.closest?.(`#${HOST_ID}, script, style, noscript, svg, textarea, option`)) {
            return NodeFilter.FILTER_REJECT;
          }
          const pcs = window.getComputedStyle?.(p);
          if (!pcs || pcs.display === 'none' || pcs.visibility === 'hidden' || Number(pcs.opacity) === 0) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const lineRange = document.createRange();
      let tNode = textWalker.nextNode();
      let textGuard = 0;
      while (tNode && textGuard < 1400) {
        textGuard += 1;
        const p = tNode.parentElement;
        const pr = p.getBoundingClientRect();
        if (pr.right > rect.left && pr.left < rect.right && pr.bottom > rect.top && pr.top < rect.bottom) {
          const pcs = window.getComputedStyle(p);
          const rawText = tNode.nodeValue;
          ctx.save();
          ctx.font = `${pcs.fontStyle || 'normal'} ${pcs.fontWeight || '400'} ${pcs.fontSize || '14px'} ${pcs.fontFamily || 'sans-serif'}`;
          ctx.fillStyle = pcs.color || '#1f1d1a';
          ctx.textBaseline = 'top';

          // Measure contiguous non-newline words/lines accurately via Range
          lineRange.selectNodeContents(tNode);
          const clientRects = Array.from(lineRange.getClientRects()).filter((cr) => cr.width > 0 && cr.height > 0);
          if (clientRects.length === 1) {
            const cr = clientRects[0];
            if (cr.right > rect.left && cr.left < rect.right && cr.bottom > rect.top && cr.top < rect.bottom) {
              const normTxt = rawText.replace(/\s+/g, ' ');
              ctx.fillText(normTxt, cr.left - rect.left, cr.top - rect.top + 1);
            }
          } else if (clientRects.length > 1) {
            // Multi-line wrapped text node: step token-by-token so each line paints at its exact wrapped coordinate
            const tokenRe = /\S+\s*/g;
            let m;
            while ((m = tokenRe.exec(rawText)) !== null) {
              try {
                lineRange.setStart(tNode, m.index);
                lineRange.setEnd(tNode, m.index + m[0].length);
                const tr = lineRange.getBoundingClientRect();
                if (tr.width > 0 && tr.right > rect.left && tr.left < rect.right && tr.bottom > rect.top && tr.top < rect.bottom) {
                  ctx.fillText(m[0].replace(/\s+/g, ' '), tr.left - rect.left, tr.top - rect.top + 1);
                }
              } catch (_) {}
            }
          }
          ctx.restore();
        }
        tNode = textWalker.nextNode();
      }
    }

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Region canvas export failed'))), 'image/png');
    });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return new File([blob], `region-${stamp}.png`, { type: 'image/png' });
  }

  async function recaptureRegionViaDisplayMedia() {
    const it = state.imgTranslate;
    const rect = it.regionRect || it.rect;
    if (!rect || !navigator.mediaDevices?.getDisplayMedia) return;
    closeImgTransPopover();
    await new Promise((r) => setTimeout(r, 80));
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'browser' },
        audio: false,
        preferCurrentTab: true
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const scaleX = video.videoWidth / Math.max(1, window.innerWidth);
      const scaleY = video.videoHeight / Math.max(1, window.innerHeight);
      const sx = Math.max(0, Math.round(rect.left * scaleX));
      const sy = Math.max(0, Math.round(rect.top * scaleY));
      const sw = Math.max(16, Math.round(rect.width * scaleX));
      const sh = Math.max(16, Math.round(rect.height * scaleY));
      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Empty screen capture');
      const file = new File([blob], `screen-region-${Date.now()}.png`, { type: 'image/png' });
      await runWebImageVision(null, {
        mode: it.mode || 'table',
        preloadedFile: file,
        sourceKind: 'region',
        regionRect: rect,
        rect
      });
    } catch (err) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (err?.name !== 'NotAllowedError') {
        toast(err?.message || L('屏幕级重截已取消或失败', 'Screen capture cancelled'), { type: 'error' });
      }
    }
  }

  function renderRegionOverlay() {
    if (!ui.regionOverlay) return;
    const rc = state.regionCapture;
    if (!rc?.active) {
      ui.regionOverlay.hidden = true;
      ui.regionOverlay.innerHTML = '';
      return;
    }
    const left = Math.min(rc.startX, rc.curX);
    const top = Math.min(rc.startY, rc.curY);
    const width = Math.abs(rc.curX - rc.startX);
    const height = Math.abs(rc.curY - rc.startY);
    ui.regionOverlay.innerHTML = `
      <div class="region-capture-hint">
        ${icon('crop', 14)}
        <span>${L('拖拽框选任意区域（图表转表格 · 公式转 LaTeX · Canvas 识别）· 按 Esc 取消', 'Drag to select any region (Chart → Table · Formula → LaTeX · Canvas OCR) · Esc to cancel')}</span>
      </div>
      ${rc.dragging && width >= 4 && height >= 4 ? `
        <div class="region-capture-box" style="left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.round(width)}px;height:${Math.round(height)}px">
          <span class="region-capture-size">${Math.round(width)} × ${Math.round(height)}</span>
        </div>
      ` : ''}
    `;
    ui.regionOverlay.hidden = false;
  }

  function startRegionCapture(preferredMode = 'auto') {
    if (!ui.regionOverlay) return;
    regionPreferredMode = ['ocr', 'translate', 'analyze', 'table', 'latex', 'auto'].includes(preferredMode) ? preferredMode : 'auto';
    if (state.panelOpen && !state.config.panelPinned) closePanel();
    closeSelectionUi();
    hideImgGrabPill();
    closeImgTransPopover();
    const rc = state.regionCapture;
    rc.active = true;
    rc.dragging = false;
    rc.startX = 0;
    rc.startY = 0;
    rc.curX = 0;
    rc.curY = 0;
    renderRegionOverlay();
  }

  function cancelRegionCapture() {
    const rc = state.regionCapture;
    if (!rc) return;
    rc.active = false;
    rc.dragging = false;
    renderRegionOverlay();
  }

  async function finishRegionCaptureRect(rect, preferredMode = regionPreferredMode) {
    cancelRegionCapture();
    if (!rect || rect.width < 16 || rect.height < 16) return;
    const resolvedMode = preferredMode === 'auto' ? detectBestVisionModeForRect(rect) : preferredMode;
    try {
      const file = await rasterizeViewportRegionToFile(rect);
      await runWebImageVision(null, {
        mode: resolvedMode,
        preloadedFile: file,
        sourceKind: 'region',
        regionRect: rect,
        rect
      });
    } catch (err) {
      toast(err?.message || L('区域截图合成失败', 'Failed to capture region'), { type: 'error' });
    }
  }

  let imgPillPosRaf = 0;

  function positionImgGrabPill() {
    imgPillPosRaf = 0;
    if (!ui.imgGrabPill || ui.imgGrabPill.hidden) return;
    const imgEl = ui.imgGrabPill._targetImg || hoveredPageImg;
    if (!imgEl || !imgEl.isConnected) {
      hideImgGrabPill();
      return;
    }
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 130 || rect.height < 100 || rect.bottom < 48 || rect.top > window.innerHeight - 40 || rect.right < 24 || rect.left > window.innerWidth - 24) {
      hideImgGrabPill();
      return;
    }
    const hasR2 = cfWorkerReady();
    const pillBox = ui.imgGrabPill.getBoundingClientRect();
    const pillW = pillBox.width > 0 && pillBox.width < 600 ? pillBox.width : (hasR2 ? 428 : 340);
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

  function scheduleImgGrabPillPosition() {
    if (!ui.imgGrabPill || ui.imgGrabPill.hidden || imgPillPosRaf) return;
    imgPillPosRaf = requestAnimationFrame(positionImgGrabPill);
  }

  function showImgGrabPill(imgEl) {
    if (!ui.imgGrabPill || !imgEl || Date.now() < imgGrabSuppressUntil) return;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width < 130 || rect.height < 100 || rect.bottom < 48 || rect.top > window.innerHeight - 40 || rect.right < 24 || rect.left > window.innerWidth - 24) {
      hideImgGrabPill();
      return;
    }
    hoveredPageImg = imgEl;
    ui.imgGrabPill._targetImg = imgEl;
    const hasR2 = cfWorkerReady();
    ui.imgGrabPill.innerHTML = `
      <button type="button" data-action="grab-img-notion" title="${L('直接存入 Notion 速记库（出现在「记录」中）', 'Save directly into Notion database')}">${icon('logo', 11)} <span>存 Notion</span></button>
      ${hasR2 ? `<button type="button" data-action="grab-img-r2" title="${L('仅存入 CF R2 图床并复制外链（出现在「图床管理」中）', 'Upload to CF R2 image host only')}">${icon('cloud', 11)} <span>存入图床</span></button>` : ''}
      <span class="pill-sep" aria-hidden="true"></span>
      <button type="button" data-action="grab-img-ocr" title="${L('原样 OCR 提取图片中的所有文字（不翻译，方便直接复制）', 'Extract exact text from this image (OCR only)')}">${icon('text', 11)} <span>提取文字</span></button>
      <button type="button" data-action="grab-img-translate" title="${L('AI 识别图片中的文字并翻译（支持推文截图 / 英文弹窗）', 'OCR & translate text inside this image')}">${icon('translate', 11)} <span>翻译</span></button>
      <button type="button" data-action="grab-img-analyze" title="${L('AI 深度看图解析并提炼核心结论与要点（优先解读红框 / 箭头标注）', 'Analyze image & summarize key points')}">${icon('sparkle', 11)} <span>总结</span></button>
      <button type="button" data-action="grab-img-table" title="${L('将图表或数据截图提取为 Markdown / Notion 原生表格', 'Extract chart/table into Notion table')}">${icon('table', 11)} <span>转表</span></button>
      <button type="button" data-action="grab-img-latex" title="${L('识别图片中的数学/论文公式并转为 LaTeX', 'Convert formula image to LaTeX')}">${icon('sigma', 11)} <span>公式</span></button>
      <button type="button" data-action="grab-img-ask" title="${L('带着这张图片打开 AI 对话，自由提问或追问', 'Ask AI about this image')}">${icon('send', 11)} <span>问 AI</span></button>
    `;
    ui.imgGrabPill.hidden = false;
    positionImgGrabPill();
  }

  function hideImgGrabPill() {
    if (imgPillPosRaf) {
      cancelAnimationFrame(imgPillPosRaf);
      imgPillPosRaf = 0;
    }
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
  const pageHighlightAttempts = new Map();
  const MAX_HL_RESTORE_ATTEMPTS = 6;
  let pageHighlightAttemptsUrl = '';
  let suppressHighlightObserver = false;
  let hlRestoreTimer = 0;

  function flushHighlightObserverRecords() {
    if (hostDomObserver && typeof hostDomObserver.takeRecords === 'function') {
      try { hostDomObserver.takeRecords(); } catch (_) {}
    }
  }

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
    const prevSuppress = suppressHighlightObserver;
    suppressHighlightObserver = true;
    try {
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
            if (!parent || parent.closest?.(`#${HOST_ID}, script, style, textarea, input, mark[data-nqc-hl], [data-nqc-imm]`)) return NodeFilter.FILTER_REJECT;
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
        const startParent = range.startContainer.parentElement;
        if (startParent && !startParent.closest?.(`#${HOST_ID}, script, style, textarea, input, mark[data-nqc-hl], [data-nqc-imm]`)) {
          textNodes.push(range.startContainer);
        }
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
    } finally {
      if (!prevSuppress) {
        flushHighlightObserverRecords();
        suppressHighlightObserver = false;
      }
    }
  }

  function buildHighlightElementSelector(el) {
    if (!el || el.nodeType !== 1 || !document.body) return '';
    let cur = el;
    while (cur && cur.matches?.('mark[data-nqc-hl]')) {
      cur = cur.parentElement;
    }
    if (!cur || cur === document.documentElement) return '';
    const parts = [];
    let depth = 0;
    while (cur && cur !== document.body && depth < 5) {
      const tag = cur.tagName.toLowerCase();
      if (cur.id && /^[a-zA-Z][\w-]{0,48}$/.test(cur.id) && !cur.id.startsWith('nqc')) {
        parts.unshift(`#${CSS.escape ? CSS.escape(cur.id) : cur.id}`);
        break;
      }
      let nth = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName && !sib.matches?.('mark[data-nqc-hl]')) nth += 1;
        sib = sib.previousElementSibling;
      }
      parts.unshift(`${tag}:nth-of-type(${nth})`);
      cur = cur.parentElement;
      depth += 1;
    }
    return parts.join(' > ').slice(0, 180);
  }

  function extractRangeQuoteContext(range, contextLen = 32) {
    const empty = { prefix: '', suffix: '', selector: '' };
    if (!range || !document.body) return empty;
    try {
      let containerEl = range.commonAncestorContainer;
      if (containerEl && containerEl.nodeType !== 1) containerEl = containerEl.parentElement;
      const selector = buildHighlightElementSelector(containerEl);

      const createContextWalker = () => document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const p = node.parentElement;
          if (!p || p.closest?.(`#${HOST_ID}, script, style, noscript, textarea, input, [data-nqc-imm]`)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let prefixRaw = '';
      const preWalker = createContextWalker();
      if (range.startContainer.nodeType === Node.TEXT_NODE) {
        prefixRaw = (range.startContainer.nodeValue || '').slice(0, range.startOffset);
        preWalker.currentNode = range.startContainer;
      } else {
        const refChild = range.startContainer.childNodes?.[range.startOffset];
        if (refChild) {
          preWalker.currentNode = refChild;
        } else {
          let last = range.startContainer;
          while (last.lastChild) last = last.lastChild;
          preWalker.currentNode = last;
          if (last.nodeType === Node.TEXT_NODE && !last.parentElement?.closest?.(`#${HOST_ID}, script, style, noscript, textarea, input, [data-nqc-imm]`)) {
            prefixRaw = last.nodeValue || '';
          }
        }
      }
      let guard = 0;
      while (prefixRaw.replace(/\s+/g, ' ').trim().length < contextLen + 12 && guard < 80) {
        const prev = preWalker.previousNode();
        if (!prev) break;
        prefixRaw = (prev.nodeValue || '') + prefixRaw;
        guard += 1;
      }

      let suffixRaw = '';
      const postWalker = createContextWalker();
      if (range.endContainer.nodeType === Node.TEXT_NODE) {
        suffixRaw = (range.endContainer.nodeValue || '').slice(range.endOffset);
        postWalker.currentNode = range.endContainer;
      } else {
        const endIdx = Math.max(0, (range.endOffset || 0) - 1);
        const endChild = range.endContainer.childNodes?.[endIdx];
        if (endChild) {
          let last = endChild;
          while (last.lastChild) last = last.lastChild;
          postWalker.currentNode = last;
        } else {
          postWalker.currentNode = range.endContainer;
        }
      }
      guard = 0;
      while (suffixRaw.replace(/\s+/g, ' ').trim().length < contextLen + 12 && guard < 80) {
        const nxt = postWalker.nextNode();
        if (!nxt) break;
        suffixRaw += nxt.nodeValue || '';
        guard += 1;
      }

      const prefix = prefixRaw.replace(/\s+/g, ' ').trimEnd().slice(-contextLen);
      const suffix = suffixRaw.replace(/\s+/g, ' ').trimStart().slice(0, contextLen);
      return { prefix, suffix, selector };
    } catch (_) {
      return empty;
    }
  }

  function scoreQuoteCandidate(textBuf, charMap, mIdx, mLen, context, compactMode = false) {
    if (!context) return 0;
    let score = 0;
    const wantPrefixRaw = String(context.prefix || '').replace(/\s+/g, compactMode ? '' : ' ').trim();
    const wantSuffixRaw = String(context.suffix || '').replace(/\s+/g, compactMode ? '' : ' ').trim();

    if (wantPrefixRaw) {
      const before = textBuf.slice(Math.max(0, mIdx - wantPrefixRaw.length - 16), mIdx).trimEnd();
      let matched = 0;
      const maxCheck = Math.min(before.length, wantPrefixRaw.length);
      while (matched < maxCheck && before[before.length - 1 - matched] === wantPrefixRaw[wantPrefixRaw.length - 1 - matched]) {
        matched += 1;
      }
      score += matched * 3;
      if (before.endsWith(wantPrefixRaw)) score += 30;
      else if (wantPrefixRaw.length >= 6 && before.includes(wantPrefixRaw.slice(-Math.min(12, wantPrefixRaw.length)))) score += 14;
    }

    if (wantSuffixRaw) {
      const after = textBuf.slice(mIdx + mLen, mIdx + mLen + wantSuffixRaw.length + 16).trimStart();
      let matched = 0;
      const maxCheck = Math.min(after.length, wantSuffixRaw.length);
      while (matched < maxCheck && after[matched] === wantSuffixRaw[matched]) {
        matched += 1;
      }
      score += matched * 3;
      if (after.startsWith(wantSuffixRaw)) score += 30;
      else if (wantSuffixRaw.length >= 6 && after.includes(wantSuffixRaw.slice(0, Math.min(12, wantSuffixRaw.length)))) score += 14;
    }

    if (context.selector) {
      const startNode = charMap[mIdx]?.node;
      const el = startNode?.parentElement;
      if (el) {
        try {
          if (el.matches(context.selector) || el.closest(context.selector)) {
            score += 25;
          }
        } catch (_) {}
      }
    }
    return score;
  }

  function anchorTextQuoteInBody(exact, context = null) {
    if (!exact || !document.body || typeof document.createRange !== 'function') return null;
    const needle = exact.replace(/\s+/g, ' ').trim();
    if (needle.length < 2) return null;
    const snippet = needle;
    const hasContext = Boolean(context && (context.prefix || context.suffix || context.selector));

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest?.(`#${HOST_ID}, script, style, noscript, textarea, input, mark[data-nqc-hl], [data-nqc-imm]`)) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    let node = walker.nextNode();
    while (node) {
      // Fast path only when no disambiguation context is supplied
      if (!hasContext) {
        const directIdx = node.nodeValue.indexOf(snippet);
        if (directIdx >= 0) {
          const range = document.createRange();
          range.setStart(node, directIdx);
          range.setEnd(node, Math.min(node.nodeValue.length, directIdx + snippet.length));
          return range;
        }
      }
      nodes.push(node);
      node = walker.nextNode();
    }

    // Normalized full-document character map (handles cross-node & context disambiguation)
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
    }

    let compactStr = null;
    let compactMap = null;
    const ensureCompact = () => {
      if (compactStr !== null) return;
      compactStr = '';
      compactMap = [];
      for (let k = 0; k < normStr.length; k += 1) {
        if (normStr[k] !== ' ') {
          compactStr += normStr[k];
          compactMap.push(charMap[k]);
        }
      }
    };

    const matchSnippetInMap = (targetSnippet) => {
      if (!targetSnippet || targetSnippet.length < 2) return null;
      const candidates = [];
      let searchFrom = 0;
      while (candidates.length < 200) {
        const idx = normStr.indexOf(targetSnippet, searchFrom);
        if (idx < 0) break;
        candidates.push(idx);
        if (!hasContext) break;
        searchFrom = idx + Math.max(1, targetSnippet.length);
      }

      if (candidates.length > 0) {
        let bestIdx = candidates[0];
        if (candidates.length > 1 && hasContext) {
          let bestScore = -1;
          for (const cIdx of candidates) {
            const sc = scoreQuoteCandidate(normStr, charMap, cIdx, targetSnippet.length, context, false);
            if (sc > bestScore) {
              bestScore = sc;
              bestIdx = cIdx;
            }
          }
        }
        const startEntry = charMap[bestIdx];
        const endEntry = charMap[bestIdx + targetSnippet.length - 1];
        if (startEntry && endEntry) {
          const range = document.createRange();
          range.setStart(startEntry.node, startEntry.offset);
          range.setEnd(endEntry.node, endEntry.offset + 1);
          return range;
        }
      }

      // Fallback: whitespace-stripped match in case inline spans have zero literal spaces between them (`<span>18.0</span><span>/</span>`)
      const compactSnippet = targetSnippet.replace(/\s+/g, '');
      if (compactSnippet.length >= 2) {
        ensureCompact();
        const compactCandidates = [];
        let cSearch = 0;
        while (compactCandidates.length < 200) {
          const cIdx = compactStr.indexOf(compactSnippet, cSearch);
          if (cIdx < 0) break;
          compactCandidates.push(cIdx);
          if (!hasContext) break;
          cSearch = cIdx + Math.max(1, compactSnippet.length);
        }
        if (compactCandidates.length > 0) {
          let bestCIdx = compactCandidates[0];
          if (compactCandidates.length > 1 && hasContext) {
            let bestScore = -1;
            for (const cIdx of compactCandidates) {
              const sc = scoreQuoteCandidate(compactStr, compactMap, cIdx, compactSnippet.length, context, true);
              if (sc > bestScore) {
                bestScore = sc;
                bestCIdx = cIdx;
              }
            }
          }
          const startPos = compactMap[bestCIdx];
          const endPos = compactMap[bestCIdx + compactSnippet.length - 1];
          if (startPos && endPos) {
            const range = document.createRange();
            range.setStart(startPos.node, startPos.offset);
            range.setEnd(endPos.node, endPos.offset + 1);
            return range;
          }
        }
      }
      return null;
    };

    const exactRange = matchSnippetInMap(snippet);
    if (exactRange) return exactRange;
    if (needle.length > 240) {
      return matchSnippetInMap(needle.slice(0, 240));
    }
    return null;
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

    let quoteCtx = {
      prefix: String(options.prefix ?? state.selection?.quoteContext?.prefix ?? ''),
      suffix: String(options.suffix ?? state.selection?.quoteContext?.suffix ?? ''),
      selector: String(options.selector ?? state.selection?.quoteContext?.selector ?? '')
    };

    let wrapped = false;
    const candidateRange = options.range || state.selection?.range || null;
    if (candidateRange && candidateRange.startContainer?.isConnected !== false) {
      if (!quoteCtx.prefix && !quoteCtx.suffix) {
        quoteCtx = extractRangeQuoteContext(candidateRange);
      }
      try {
        wrapped = wrapRangeWithHighlightMark(candidateRange, hlId, color, { temporary: isTemporary });
      } catch (_) {}
    }
    if (!wrapped) {
      const sel = window.getSelection?.();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const liveRange = sel.getRangeAt(0);
        if (!quoteCtx.prefix && !quoteCtx.suffix) {
          quoteCtx = extractRangeQuoteContext(liveRange);
        }
        try {
          wrapped = wrapRangeWithHighlightMark(liveRange, hlId, color, { temporary: isTemporary });
        } catch (_) {}
      }
    }
    if (!wrapped) {
      const anchored = anchorTextQuoteInBody(exact, quoteCtx);
      if (anchored) {
        if (!quoteCtx.prefix && !quoteCtx.suffix) {
          quoteCtx = extractRangeQuoteContext(anchored);
        }
        try {
          wrapped = wrapRangeWithHighlightMark(anchored, hlId, color, { temporary: isTemporary });
        } catch (_) {}
      }
    }

    const entry = {
      id: hlId,
      exact: exact.slice(0, 1200),
      prefix: quoteCtx.prefix,
      suffix: quoteCtx.suffix,
      selector: quoteCtx.selector,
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
      prefix: entry.prefix,
      suffix: entry.suffix,
      selector: entry.selector,
      color,
      note: entry.note,
      recordId: entry.recordId,
      createdAt: entry.createdAt
    };
    highlights.push(persistedEntry);
    pageHighlightAttempts.delete(hlId);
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

    let quoteCtx = {
      prefix: tempEntry?.prefix || '',
      suffix: tempEntry?.suffix || '',
      selector: tempEntry?.selector || ''
    };
    if (!quoteCtx.prefix && !quoteCtx.suffix && marks.length) {
      try {
        const markRange = document.createRange();
        markRange.setStartBefore(marks[0]);
        markRange.setEndAfter(marks[marks.length - 1]);
        quoteCtx = extractRangeQuoteContext(markRange);
      } catch (_) {}
    }

    const prevSuppress = suppressHighlightObserver;
    suppressHighlightObserver = true;
    try {
      marks.forEach((m) => m.removeAttribute('data-nqc-hl-temp'));
    } finally {
      if (!prevSuppress) {
        flushHighlightObserverRecords();
        suppressHighlightObserver = false;
      }
    }
    tempHighlightsMap.delete(hlId);
    pageHighlightAttempts.delete(hlId);

    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return;
    const prev = state.pageStore[pageKey] || { highlights: [] };
    const highlights = Array.isArray(prev.highlights) ? prev.highlights.filter((h) => h.id !== hlId) : [];
    highlights.push({
      id: hlId,
      exact: exact.slice(0, 1200),
      prefix: quoteCtx.prefix,
      suffix: quoteCtx.suffix,
      selector: quoteCtx.selector,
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
    const pageKey = normalizePageUrl(location.href);
    if (pageKey !== pageHighlightAttemptsUrl) {
      pageHighlightAttemptsUrl = pageKey;
      pageHighlightAttempts.clear();
    }
    const entry = currentPageStoreEntry();
    const list = entry?.highlights;
    if (!Array.isArray(list) || !list.length) return;
    const prevSuppress = suppressHighlightObserver;
    suppressHighlightObserver = true;
    try {
      ensureHostHighlightStyle();
      for (const hl of list) {
        if (!hl?.id || !hl.exact) continue;
        if (document.querySelector(`mark[data-nqc-hl-id="${hl.id}"]`)) continue;
        const attempts = pageHighlightAttempts.get(hl.id) || 0;
        if (attempts >= MAX_HL_RESTORE_ATTEMPTS) continue;
        pageHighlightAttempts.set(hl.id, attempts + 1);
        const range = anchorTextQuoteInBody(hl.exact, hl);
        if (range) {
          try {
            wrapRangeWithHighlightMark(range, hl.id, hl.color || 'yellow', { temporary: false });
          } catch (_) {}
        }
      }
    } finally {
      if (!prevSuppress) {
        flushHighlightObserverRecords();
        suppressHighlightObserver = false;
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
    const prevSuppress = suppressHighlightObserver;
    suppressHighlightObserver = true;
    try {
      document.querySelectorAll(`mark[data-nqc-hl-id="${hlId}"]`).forEach((mark) => {
        const parent = mark.parentNode;
        if (!parent) return;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
        parent.normalize?.();
      });
    } finally {
      if (!prevSuppress) {
        flushHighlightObserverRecords();
        suppressHighlightObserver = false;
      }
    }
    tempHighlightsMap.delete(hlId);
    pageHighlightAttempts.delete(hlId);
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
    const prevSuppress = suppressHighlightObserver;
    suppressHighlightObserver = true;
    try {
      document.querySelectorAll('mark[data-nqc-hl-id]').forEach((mark) => {
        const parent = mark.parentNode;
        if (!parent) return;
        while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
        parent.removeChild(mark);
        parent.normalize?.();
      });
    } finally {
      if (!prevSuppress) {
        flushHighlightObserverRecords();
        suppressHighlightObserver = false;
      }
    }
    tempHighlightsMap.clear();
    pageHighlightAttempts.clear();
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

  const clearAllHighlightsOnCurrentPage = clearAllPageHighlights;

  function detectVisibleReadingAnchor() {
    const docEl = document.documentElement;
    const maxScroll = Math.max(1, docEl.scrollHeight - window.innerHeight);
    const ratio = clamp(window.scrollY / maxScroll, 0, 1);
    let snippet = '';

    if (document.body) {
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

    return { ratio, snippet };
  }

  async function saveReadingProgressBookmark() {
    const pageKey = normalizePageUrl(location.href);
    if (!pageKey) return;
    const anchor = detectVisibleReadingAnchor();
    const prev = state.pageStore[pageKey] || { highlights: [] };
    const bookmark = {
      ratio: anchor.ratio,
      snippet: anchor.snippet || '',
      title: document.title || hostnameOf(location.href),
      url: location.href,
      updatedAt: Date.now()
    };
    state.pageStore[pageKey] = Object.assign({}, prev, { bookmark, updatedAt: Date.now() });
    persistPageStore();
    refreshPageContextBanners();

    const pct = `${Math.round(anchor.ratio * 100)}%`;

    // If Notion is connected, also save/update a bookmark note in Notion for cross-device reference
    if (state.config.databaseId && state.config.token) {
      try {
        const bmUrl = location.href;
        const noteBody = `🔖 阅读进度：${pct}${anchor.snippet ? `\n> ${anchor.snippet}` : ''}`;
        await createRecord('bookmark', `${bmUrl}\n${noteBody}`, { title: document.title || '', url: bmUrl }, {
          tags: ['续读书签'],
          customTitle: truncate(`🔖 [读至 ${pct}] ${document.title || hostnameOf(location.href)}`, 76),
          skipAutoForward: true
        });
      } catch (_) {}
    }

    toast(L(`已记录阅读进度（${pct}），下次打开可一键续读`, `Saved reading progress (${pct})`), { type: 'success' });
  }

  function jumpToReadingBookmark() {
    const entry = currentPageStoreEntry();
    const bm = entry?.bookmark;
    if (!bm) return;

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
    }, sigOpt({ passive: true }));

    document.addEventListener('pointerout', (event) => {
      const target = event.target;
      if (target === hoveredPageImg) {
        imgPillHideTimer = setTimeout(() => {
          if (!isImgPillHovered && !ui.imgGrabPill?.matches?.(':hover')) hideImgGrabPill();
        }, 280);
      }
    }, sigOpt({ passive: true }));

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

    if (ui.imgTransPopover) {
      let dragState = null;
      ui.imgTransPopover.addEventListener('pointerdown', (event) => {
        if (event.button && event.button !== 0) return;
        const t = event.target instanceof Element ? event.target : null;
        if (!t || !t.closest('.img-trans-head') || t.closest('button, select, input')) return;
        const box = ui.imgTransPopover.getBoundingClientRect();
        dragState = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          origLeft: parseFloat(ui.imgTransPopover.style.left) || box.left || 40,
          origTop: parseFloat(ui.imgTransPopover.style.top) || box.top || 80
        };
        try { ui.imgTransPopover.setPointerCapture?.(event.pointerId); } catch (_) {}
      });
      ui.imgTransPopover.addEventListener('pointermove', (event) => {
        if (!dragState || event.pointerId !== dragState.pointerId) return;
        state.imgTranslate.pos = {
          left: dragState.origLeft + (event.clientX - dragState.startX),
          top: dragState.origTop + (event.clientY - dragState.startY)
        };
        positionImgTransPopover();
      });
      const endImgTransDrag = (event) => {
        if (!dragState || (event?.pointerId != null && event.pointerId !== dragState.pointerId)) return;
        try { ui.imgTransPopover.releasePointerCapture?.(dragState.pointerId); } catch (_) {}
        dragState = null;
      };
      ui.imgTransPopover.addEventListener('pointerup', endImgTransDrag);
      ui.imgTransPopover.addEventListener('pointercancel', endImgTransDrag);
    }

    if (ui.regionOverlay) {
      ui.regionOverlay.addEventListener('pointerdown', (event) => {
        if (!state.regionCapture?.active || (event.button && event.button !== 0)) return;
        event.preventDefault();
        event.stopPropagation();
        const rc = state.regionCapture;
        rc.dragging = true;
        rc.startX = event.clientX;
        rc.startY = event.clientY;
        rc.curX = event.clientX;
        rc.curY = event.clientY;
        try { ui.regionOverlay.setPointerCapture?.(event.pointerId); } catch (_) {}
        renderRegionOverlay();
      });
      ui.regionOverlay.addEventListener('pointermove', (event) => {
        if (!state.regionCapture?.active || !state.regionCapture.dragging) return;
        state.regionCapture.curX = event.clientX;
        state.regionCapture.curY = event.clientY;
        renderRegionOverlay();
      });
      const finishDrag = (event) => {
        const rc = state.regionCapture;
        if (!rc?.active || !rc.dragging) return;
        rc.dragging = false;
        try { ui.regionOverlay.releasePointerCapture?.(event.pointerId); } catch (_) {}
        const left = Math.min(rc.startX, event.clientX);
        const top = Math.min(rc.startY, event.clientY);
        const width = Math.abs(event.clientX - rc.startX);
        const height = Math.abs(event.clientY - rc.startY);
        if (width < 16 || height < 16) {
          cancelRegionCapture();
          return;
        }
        finishRegionCaptureRect({ left, top, right: left + width, bottom: top + height, width, height });
      };
      ui.regionOverlay.addEventListener('pointerup', finishDrag);
      ui.regionOverlay.addEventListener('pointercancel', () => cancelRegionCapture());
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
        showHighlightPopover(mark);
        return;
      }

      if (ui.hlPopover && !ui.hlPopover.hidden) {
        ui.hlPopover.hidden = true;
      }
    }, sigOpt({ capture: true }));

    // [#4 Pro] Focus on webpage email `<input>` -> show 1-click Temp Mail + Auto OTP pill
    document.addEventListener('focusin', (event) => {
      const target = event.target;
      if (typeof isLikelyWebEmailInput === 'function' && isLikelyWebEmailInput(target)) {
        showMailAutofillPill(target);
      }
    }, sigOpt({ passive: true }));

    document.addEventListener('focusout', (event) => {
      if (event.target === activeEmailInputEl) {
        clearTimeout(mailPillBlurTimer);
        mailPillBlurTimer = setTimeout(() => {
          if (!ui.mailAutofillPill?.matches?.(':hover') && document.activeElement !== activeEmailInputEl) {
            hideMailAutofillPill();
          }
        }, 220);
      }
    }, sigOpt({ passive: true }));

    window.addEventListener('scroll', () => {
      if (typeof scheduleMailPillPosition === 'function') scheduleMailPillPosition();
      scheduleImgGrabPillPosition();
    }, sigOpt({ capture: true, passive: true }));
    window.addEventListener('resize', () => {
      if (typeof scheduleMailPillPosition === 'function') scheduleMailPillPosition();
      scheduleImgGrabPillPosition();
    }, sigOpt({ passive: true }));

    // Re-apply permanent highlights when async SPA/table content renders — ONLY attach observer on pages that actually have saved highlights!
    syncHostHighlightObserver();
    const onSpaRouteChange = () => {
      pageHighlightAttemptsUrl = normalizePageUrl(location.href);
      pageHighlightAttempts.clear();
      syncHostHighlightObserver();
      if (currentPageStoreEntry()?.highlights?.length) scheduleRestoreHighlights(300);
    };
    window.addEventListener('hashchange', onSpaRouteChange, sigOpt({ passive: true }));
    window.addEventListener('popstate', onSpaRouteChange, sigOpt({ passive: true }));
  }

  function showHighlightPopover(mark) {
    if (!mark || !ui.hlPopover) return;
    if (typeof ensurePanelStyles === 'function') ensurePanelStyles();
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
  }

  let hostDomObserver = null;
  let hostDomObserving = false;

  function isInternalHighlightOrHostElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === HOST_ID || el.id === 'nqc-host-hl-style' || el.id === 'nqc-imm-style') return true;
    if (el.matches?.('mark[data-nqc-hl], [data-nqc-imm]')) return true;
    return Boolean(el.closest?.(`#${HOST_ID}, mark[data-nqc-hl], [data-nqc-imm]`));
  }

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
        if (suppressHighlightObserver || state.config.webHighlight === false) return;
        const pageKey = normalizePageUrl(location.href);
        if (pageKey !== pageHighlightAttemptsUrl) {
          pageHighlightAttemptsUrl = pageKey;
          pageHighlightAttempts.clear();
        }
        const entry = currentPageStoreEntry();
        if (!entry?.highlights?.length) {
          syncHostHighlightObserver();
          return;
        }
        const hasPendingUnmounted = entry.highlights.some((hl) => (
          hl?.id
          && hl.exact
          && (pageHighlightAttempts.get(hl.id) || 0) < MAX_HL_RESTORE_ATTEMPTS
          && !document.querySelector(`mark[data-nqc-hl-id="${hl.id}"]`)
        ));
        if (!hasPendingUnmounted) return;

        for (const m of mutations) {
          if (!m.addedNodes || m.addedNodes.length === 0) continue;
          const targetEl = m.target?.nodeType === 1 ? m.target : m.target?.parentElement;
          if (isInternalHighlightOrHostElement(targetEl)) continue;
          let hasExternalAdded = false;
          for (const node of m.addedNodes) {
            const el = node.nodeType === 1 ? node : node.parentElement;
            if (!isInternalHighlightOrHostElement(el)) {
              hasExternalAdded = true;
              break;
            }
          }
          if (!hasExternalAdded) continue;
          scheduleRestoreHighlights(380);
          break;
        }
      });
    }
    if (!hostDomObserving) {
      hostDomObserver.observe(document.body, { childList: true, subtree: true });
      hostDomObserving = true;
    }
  }

  // ===========================================================================
  // [Feature #1] Smart Webpage Main Content Extractor (for AI Page Summary)
  // ===========================================================================

  function extractReadablePageContent(maxChars = 11500) {
    const title = String(document.title || location.hostname || '网页正文').trim();
    const url = location.href;
    if (!document.body) return { title, url, text: '' };

    const prioritySelectors = [
      'article[id^="post_1"] .cooked',
      '.topic-post .cooked',
      '#js_content',
      'article.markdown-body',
      '.markdown-body',
      'article',
      'main',
      '[role="main"]',
      '.post-content',
      '.article-content',
      '.entry-content',
      '#content'
    ];
    let root = null;
    for (const sel of prioritySelectors) {
      const candidate = document.querySelector?.(sel);
      const candidateText = String(candidate?.innerText || candidate?.textContent || '').trim();
      if (candidate && candidateText.length >= 120) {
        root = candidate;
        break;
      }
    }
    if (!root) root = document.body;

    const skipSel = `#${HOST_ID}, script, style, noscript, svg, nav, footer, aside, form, [hidden], [aria-hidden="true"], [data-nqc-imm]`;
    const blockNodes = root.querySelectorAll?.('h1, h2, h3, h4, p, li, blockquote, pre') || [];
    const lines = [];
    const seen = new Set();

    for (const el of blockNodes) {
      if (el.closest?.(skipSel)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag !== 'PRE' && el.querySelector?.('p, ul, ol, pre, blockquote')) continue;
      const raw = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (raw.length < 3 || seen.has(raw)) continue;
      seen.add(raw);
      if (tag === 'H1') lines.push(`# ${raw}`);
      else if (tag === 'H2') lines.push(`## ${raw}`);
      else if (tag === 'H3' || tag === 'H4') lines.push(`### ${raw}`);
      else if (tag === 'LI') lines.push(`- ${raw}`);
      else if (tag === 'BLOCKQUOTE') lines.push(`> ${raw}`);
      else if (tag === 'PRE') lines.push(`\`\`\`\n${String(el.textContent || '').trim().slice(0, 900)}\n\`\`\``);
      else lines.push(raw);
      if (lines.join('\n\n').length >= maxChars) break;
    }

    let finalBody = lines.join('\n\n').trim();
    if (finalBody.length < 60) {
      finalBody = String(root.innerText || root.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    }
    return {
      title,
      url,
      text: finalBody.slice(0, maxChars)
    };
  }

  // ===========================================================================
  // [Feature #4] Immersive Bilingual Page Translation (Viewport-First + Lazy)
  // ===========================================================================

  let immObserver = null;
  let immPendingSet = new Set();
  let immFlushTimer = 0;
  let immChunkQueue = [];
  let immActiveWorkers = 0;
  let immErrorShown = false;
  const immCancelFns = new Set();
  const IMM_BATCH_SIZE = 5;
  const IMM_CONCURRENCY = 3;

  function ensureHostImmersiveStyle() {
    if (document.getElementById?.('nqc-imm-style')) return;
    const style = document.createElement('style');
    style.id = 'nqc-imm-style';
    style.textContent = `
      .nqc-imm-trans {
        display: block;
        margin: 6px 0 8px;
        padding: 5px 10px;
        border-left: 2.5px solid #dd6848;
        background: rgba(221, 104, 72, 0.065);
        border-radius: 0 6px 6px 0;
        font-size: 0.94em;
        line-height: 1.62;
        color: inherit;
        opacity: 0.92;
        font-weight: normal;
        text-align: start;
      }
      .nqc-imm-trans.loading {
        opacity: 0.52;
        font-size: 0.86em;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function renderImmersiveFloatBar() {
    if (!ui?.immBar) return;
    const imm = state.immersiveTranslate;
    if (!imm?.active) {
      ui.immBar.hidden = true;
      ui.immBar.innerHTML = '';
      return;
    }
    ui.immBar.hidden = false;
    const statusText = imm.busy
      ? L(`双语译文中 ${imm.done}/${imm.total}`, `Translating ${imm.done}/${imm.total}`)
      : L(`双语对照 ${imm.done}/${imm.total}`, `Bilingual ${imm.done}/${imm.total}`);
    ui.immBar.innerHTML = `
      ${imm.busy ? '<span class="spinner"></span>' : icon('globe', 13)}
      <span>${escapeHTML(statusText)}</span>
      <button type="button" class="imm-stop-btn" data-action="stop-immersive-translate">${L('恢复原文', 'Restore')}</button>
    `;
  }

  function isMostlyTargetLang(text, targetLang) {
    const clean = String(text || '').replace(/https?:\/\/\S+/g, '').replace(/[0-9\s\p{P}\p{S}]/gu, '');
    if (!clean) return true;
    const cjkCount = (clean.match(/[\u3400-\u9fff]/g) || []).length;
    const cjkRatio = cjkCount / clean.length;
    if (targetLang === 'zh' || targetLang === 'zh-CHS' || targetLang === 'zh-tw' || targetLang === 'zh-CHT') {
      return cjkRatio > 0.58;
    }
    if (targetLang === 'en') {
      const asciiLetters = (clean.match(/[A-Za-z]/g) || []).length;
      return asciiLetters / clean.length > 0.78 && cjkCount === 0;
    }
    return false;
  }

  function extractBlockTextPreservingInlineCode(el) {
    const walk = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      if (node.hasAttribute?.('data-nqc-imm')) return '';
      if (node.matches?.('[aria-hidden="true"], .katex-mathml, math, .MathJax_Preview, script, style, svg')) return '';
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG' || tag === 'MATH') return '';
      if (tag === 'BR') return '\n';
      if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') {
        const codeTxt = String(node.textContent || '').trim();
        return codeTxt ? `\`${codeTxt}\`` : '';
      }
      let out = '';
      for (const child of (node.childNodes || [])) out += walk(child);
      return out;
    };
    return walk(el).replace(/[ \t]+/g, ' ').trim();
  }

  function resolveImmersiveContentRoot() {
    if (!document.body) return null;
    const mainRoot = document.querySelector?.('main, [role="main"], #main-outlet, .markdown-body, #content, .post-content, .article-content');
    if (mainRoot && String(mainRoot.textContent || '').trim().length >= 8) return mainRoot;
    const articles = document.querySelectorAll?.('article');
    if (articles && articles.length === 1) return articles[0];
    return document.body;
  }

  function collectImmersiveTranslatableBlocks(targetLang) {
    if (!document.body) return [];
    const root = resolveImmersiveContentRoot() || document.body;
    const skipSel = `#${HOST_ID}, pre, code, kbd, samp, script, style, noscript, svg, math, .katex, .MathJax, .highlight, .hljs, nav, footer, form, textarea, input, select, button, [contenteditable="true"], [data-nqc-imm]`;
    const candidates = Array.from(root.querySelectorAll?.('p, li, h1, h2, h3, h4, h5, blockquote, figcaption, dd') || []);
    const result = [];
    for (const el of candidates) {
      if (el.closest?.(skipSel)) continue;
      if (el.querySelector?.('p, ul, ol, pre, table, blockquote, h1, h2, h3, h4, h5, div')) continue;
      if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) continue;
      if (el.querySelector?.(':scope > .nqc-imm-trans') || el.nextElementSibling?.classList?.contains('nqc-imm-trans')) continue;
      const text = extractBlockTextPreservingInlineCode(el);
      if (text.length < 4 || /^https?:\/\/\S+$/i.test(text)) continue;
      if (targetLang && isMostlyTargetLang(text, targetLang)) continue;
      result.push({ el, text: text.slice(0, 1400) });
      if (result.length >= 260) break;
    }
    return result;
  }

  function parseImmersiveTaggedText(rawText, count, isStreaming = false) {
    const cleaned = typeof stripModelThinking === 'function'
      ? stripModelThinking(rawText, isStreaming)
      : String(rawText || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '');
    const values = new Array(count).fill('');
    const closed = new Array(count).fill(false);
    let matchedCount = 0;
    let lastClosedEnd = 0;

    const strictRe = /\[\[#(\d+)\]\]\s*([\s\S]*?)\s*\[\[\/#\1\]\]/g;
    let m;
    while ((m = strictRe.exec(cleaned))) {
      const idx = Number(m[1]);
      if (idx >= 0 && idx < count) {
        values[idx] = m[2].trim();
        closed[idx] = true;
        matchedCount += 1;
      }
      lastClosedEnd = strictRe.lastIndex;
    }

    if (!isStreaming && matchedCount < count) {
      const looseRe = /\[\[#(\d+)\]\]\s*([\s\S]*?)(?=\[\[#\d+\]\]|\[\[\/#\d+\]\]|$)/g;
      let lm;
      while ((lm = looseRe.exec(cleaned))) {
        const idx = Number(lm[1]);
        if (idx >= 0 && idx < count && !closed[idx]) {
          const val = lm[2].trim();
          if (val) {
            values[idx] = val;
            closed[idx] = true;
            matchedCount += 1;
          }
        }
      }
      if (matchedCount === 0 && count === 1 && cleaned.trim()) {
        values[0] = cleaned.trim();
        closed[0] = true;
      }
    }

    let liveIdx = -1;
    let liveText = '';
    if (isStreaming) {
      const tail = cleaned.slice(lastClosedEnd);
      const openMatch = /\[\[#(\d+)\]\]\s*([\s\S]*)$/.exec(tail);
      if (openMatch) {
        const idx = Number(openMatch[1]);
        if (idx >= 0 && idx < count && !closed[idx]) {
          liveIdx = idx;
          liveText = openMatch[2].replace(/\[(?:\[(?:\/(?:#\d*\]?)?)?)?$/, '').trim();
        }
      } else if (count === 1 && !closed[0] && !/\[\[#/.test(cleaned)) {
        liveIdx = 0;
        liveText = cleaned.trim();
      }
    }

    return { values, closed, liveIdx, liveText };
  }

  async function translateImmersiveBatch(batchItems, targetLang, hooks = {}) {
    const config = aiConfigOf('translate');
    const engine = translationEngineOf(config);
    const targetName = AI_LANGUAGE_NAMES[targetLang] || (targetLang === 'zh-CHT' ? '繁體中文' : '简体中文');

    if (engine === 'youdao') {
      const YOUDAO_MAX_CHARS = 4200;
      const outputs = new Array(batchItems.length).fill('');
      const subBatches = [];
      let curGroup = [];
      let curLen = 0;
      batchItems.forEach((it, idx) => {
        const cleanLine = String(it.text || '').replace(/\n+/g, ' ').slice(0, YOUDAO_MAX_CHARS);
        const addLen = curGroup.length > 0 ? cleanLine.length + 1 : cleanLine.length;
        if (curGroup.length > 0 && curLen + addLen > YOUDAO_MAX_CHARS) {
          subBatches.push(curGroup);
          curGroup = [];
          curLen = 0;
        }
        curGroup.push({ idx, line: cleanLine });
        curLen += curGroup.length > 1 ? cleanLine.length + 1 : cleanLine.length;
      });
      if (curGroup.length) subBatches.push(curGroup);

      for (const group of subBatches) {
        const joined = group.map((g) => g.line).join('\n');
        const res = await youdaoTranslateWithConfig(config, joined, {
          target: targetLang,
          onCancelRegister: hooks.onCancelRegister
        });
        const lines = String(res || '').split('\n');
        group.forEach((g, localIdx) => {
          const val = (lines[localIdx] || (group.length === 1 ? lines[0] : '') || '').trim();
          outputs[g.idx] = val;
          if (val) hooks.onSegmentDone?.(g.idx, val);
        });
      }
      return outputs;
    }

    const promptBody = batchItems.map((it, idx) => `[[#${idx}]]\n${it.text}\n[[/#${idx}]]`).join('\n\n');
    const sys = `Translate every [[#N]]...[[/#N]] segment into ${targetName}. Keep inline \`code\` and technical terms intact. Output ONLY [[#N]]translation[[/#N]] blocks.`;
    const totalChars = batchItems.reduce((sum, it) => sum + String(it.text || '').length, 0);
    const maxTokens = clamp(Math.ceil(totalChars * 2.5) + batchItems.length * 36 + 120, 256, 2400);
    const messages = [
      { role: 'system', content: sys },
      { role: 'user', content: promptBody }
    ];

    const emittedDone = new Array(batchItems.length).fill(false);
    let rawReply = '';

    if (state.config.streaming !== false && config.baseUrl) {
      let lastLiveAt = 0;
      try {
        rawReply = await aiRequestStreamWithConfig(config, messages, {
          maxTokens,
          timeout: 40000,
          disableThinking: true,
          onCancelRegister: hooks.onCancelRegister,
          onDelta: (acc) => {
            const parsed = parseImmersiveTaggedText(acc, batchItems.length, true);
            for (let i = 0; i < batchItems.length; i += 1) {
              if (parsed.closed[i] && !emittedDone[i] && parsed.values[i]) {
                emittedDone[i] = true;
                hooks.onSegmentDone?.(i, parsed.values[i]);
              }
            }
            if (parsed.liveIdx >= 0 && parsed.liveText.length >= 2) {
              const now = Date.now();
              if (now - lastLiveAt >= 45) {
                lastLiveAt = now;
                hooks.onSegmentLive?.(parsed.liveIdx, parsed.liveText);
              }
            }
          }
        });
      } catch (streamErr) {
        if (streamErr?.aborted) throw streamErr;
        if ([401, 403, 404, 429].includes(Number(streamErr?.status))) throw streamErr;
        rawReply = await aiRequestWithConfig(config, messages, {
          maxTokens,
          timeout: 35000,
          disableThinking: true,
          onCancelRegister: hooks.onCancelRegister
        });
      }
    } else {
      rawReply = await aiRequestWithConfig(config, messages, {
        maxTokens,
        timeout: 35000,
        disableThinking: true,
        onCancelRegister: hooks.onCancelRegister
      });
    }

    const finalParsed = parseImmersiveTaggedText(rawReply, batchItems.length, false);
    for (let i = 0; i < batchItems.length; i += 1) {
      if (finalParsed.values[i] && !emittedDone[i]) {
        emittedDone[i] = true;
        hooks.onSegmentDone?.(i, finalParsed.values[i]);
      }
    }
    return finalParsed.values;
  }

  async function processImmersiveQueue(runId, targetLang) {
    if (state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
    if (immPendingSet.size > 0) {
      const pending = Array.from(immPendingSet).filter((item) => item && !item.translated && !item._queued && !item._failed);
      immPendingSet.clear();
      for (const it of pending) it._queued = true;
      const isYoudao = translationEngineOf(aiConfigOf('translate')) === 'youdao';
      if (isYoudao) {
        let curChunk = [];
        let curLen = 0;
        for (const it of pending) {
          const itemLen = String(it.text || '').replace(/\n+/g, ' ').length;
          const nextLen = curChunk.length > 0 ? curLen + 1 + itemLen : itemLen;
          if (curChunk.length > 0 && (curChunk.length >= IMM_BATCH_SIZE || nextLen > 4200)) {
            immChunkQueue.push(curChunk);
            curChunk = [];
            curLen = 0;
          }
          curChunk.push(it);
          curLen = curChunk.length > 1 ? curLen + 1 + itemLen : itemLen;
        }
        if (curChunk.length) immChunkQueue.push(curChunk);
      } else {
        for (let i = 0; i < pending.length; i += IMM_BATCH_SIZE) {
          const chunk = pending.slice(i, i + IMM_BATCH_SIZE);
          if (chunk.length) immChunkQueue.push(chunk);
        }
      }
    }
    if (!immChunkQueue.length) return;

    state.immersiveTranslate.busy = true;
    renderImmersiveFloatBar();

    const runSingleChunk = async (chunk) => {
      if (state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
      const activeChunk = chunk.filter((item) => item && !item.translated);
      if (!activeChunk.length) return;

      for (const item of activeChunk) {
        if (!item.node) {
          const span = document.createElement('span');
          span.className = 'nqc-imm-trans loading';
          span.setAttribute('data-nqc-imm', '1');
          span.textContent = L('译文中…', 'Translating…');
          item.el.appendChild(span);
          item.node = span;
        }
      }

      let cancelThisBatch = null;
      try {
        const translations = await translateImmersiveBatch(activeChunk, targetLang, {
          onCancelRegister: (fn) => {
            cancelThisBatch = fn;
            immCancelFns.add(fn);
          },
          onSegmentLive: (idx, liveTrans) => {
            if (state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
            const item = activeChunk[idx];
            if (item?.node && !item.translated && liveTrans) {
              item.node.classList.remove('loading');
              item.node.textContent = liveTrans;
            }
          },
          onSegmentDone: (idx, finalTrans) => {
            if (state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
            const item = activeChunk[idx];
            const clean = String(finalTrans || '').trim();
            if (clean && item?.node && !item.translated) {
              item.node.classList.remove('loading');
              item.node.textContent = clean;
              item.translated = true;
              state.immersiveTranslate.done += 1;
              renderImmersiveFloatBar();
            }
          }
        });
        if (state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
        activeChunk.forEach((item, idx) => {
          if (item.translated) return;
          const trans = String(translations[idx] || '').trim();
          if (trans && item.node) {
            item.node.classList.remove('loading');
            item.node.textContent = trans;
            item.translated = true;
            state.immersiveTranslate.done += 1;
          } else if (item.node) {
            item.node.remove?.();
            item.node = null;
            item._queued = false;
          }
        });
        renderImmersiveFloatBar();
      } catch (err) {
        if (err?.aborted || state.immersiveTranslate.runId !== runId || !state.immersiveTranslate.active) return;
        const status = Number(err?.status) || 0;
        const errMsg = String(err?.message || '');
        const isAuthOrQuotaErr = [401, 403, 429].includes(status)
          || /\b(?:401|403|429)\b/.test(errMsg)
          || /(?:unauthorized|forbidden|rate.?limit|quota|insufficient.*balance|余额不足|频率受限|密钥)/i.test(errMsg);

        if (isAuthOrQuotaErr) {
          activeChunk.forEach((item) => {
            if (!item.translated) {
              item.node?.remove?.();
              item.node = null;
              item._queued = false;
            }
          });
          immChunkQueue.length = 0;
          immPendingSet.clear();
          if (!immErrorShown) {
            immErrorShown = true;
            toast(err.message || L('沉浸式翻译已停止（鉴权或额度限制）', 'Immersive translation stopped (auth/quota error)'), { type: 'error' });
          }
        } else {
          activeChunk.forEach((item) => {
            if (!item.translated) {
              item._failed = true;
              if (item.node) {
                item.node.classList.remove('loading');
                item.node.textContent = L('⚠️ 该段翻译失败', '⚠️ Translation failed');
              }
            }
          });
          if (!immErrorShown) {
            immErrorShown = true;
            toast(err.message || L('部分段落翻译失败，继续翻译其余段落…', 'Some paragraphs failed; continuing remaining…'), { type: 'error' });
          }
        }
      } finally {
        if (cancelThisBatch) immCancelFns.delete(cancelThisBatch);
      }
    };

    const workersToSpawn = Math.min(IMM_CONCURRENCY - immActiveWorkers, immChunkQueue.length);
    if (workersToSpawn <= 0) return;

    const workerPromises = [];
    for (let w = 0; w < workersToSpawn; w += 1) {
      immActiveWorkers += 1;
      workerPromises.push((async () => {
        try {
          while (immChunkQueue.length > 0 && state.immersiveTranslate.runId === runId && state.immersiveTranslate.active) {
            const nextChunk = immChunkQueue.shift();
            if (nextChunk) await runSingleChunk(nextChunk);
          }
        } finally {
          immActiveWorkers = Math.max(0, immActiveWorkers - 1);
          if (immActiveWorkers === 0 && immChunkQueue.length === 0 && state.immersiveTranslate.runId === runId) {
            state.immersiveTranslate.busy = false;
            renderImmersiveFloatBar();
            if (state.tab === 'tools' && state.view === 'main') renderToolsPane();
          }
        }
      })());
    }
    await Promise.all(workerPromises);
  }

  function stopImmersivePageTranslation(options = {}) {
    clearTimeout(immFlushTimer);
    immPendingSet.clear();
    immChunkQueue = [];
    immErrorShown = false;
    for (const cancelFn of Array.from(immCancelFns)) {
      try { cancelFn?.(); } catch (_) {}
    }
    immCancelFns.clear();
    immActiveWorkers = 0;
    if (immObserver) {
      immObserver.disconnect();
      immObserver = null;
    }
    state.immersiveTranslate.runId += 1;
    state.immersiveTranslate.active = false;
    state.immersiveTranslate.busy = false;
    state.immersiveTranslate.total = 0;
    state.immersiveTranslate.done = 0;
    if (options.removeDom !== false && document.body) {
      document.body.querySelectorAll?.('[data-nqc-imm="1"]').forEach((el) => {
        if (typeof el.remove === 'function') el.remove();
        else el.parentNode?.removeChild?.(el);
      });
    }
    renderImmersiveFloatBar();
    if (state.tab === 'tools' && state.view === 'main' && typeof renderToolsPane === 'function') renderToolsPane();
    if (state.view === 'ai' && state.ai.mode === 'translate') renderAIView();
    if (!options.silent) {
      toast(L('已移除双语译文，恢复网页原貌', 'Original webpage restored'), { type: 'success' });
    }
  }

  async function startImmersivePageTranslation(customTarget) {
    if (!aiConfigReady('translate')) {
      openAISettings('chat');
      toast(L('请先连接 Cloudflare Worker 或配置翻译引擎', 'Connect CF Worker or configure translation first'), { type: 'error' });
      return;
    }
    stopImmersivePageTranslation({ silent: true });
    const cfgTarget = aiConfigOf('translate').target;
    let targetLang = customTarget || (cfgTarget && cfgTarget !== 'auto' ? cfgTarget : '');
    if (!targetLang) {
      const contentRoot = resolveImmersiveContentRoot() || document.body;
      const sampleBlocks = collectImmersiveTranslatableBlocks('');
      const sampleSource = sampleBlocks.length
        ? sampleBlocks.slice(0, 16).map((b) => b.text).join(' ')
        : String(contentRoot?.innerText || contentRoot?.textContent || '');
      const sample = sampleSource.slice(0, 1600);
      const cleanSample = sample.replace(/https?:\/\/\S+/g, '').replace(/[0-9\s\p{P}\p{S}]/gu, '');
      const cjkCount = (cleanSample.match(/[\u3400-\u9fff]/g) || []).length;
      targetLang = cleanSample.length > 0 && cjkCount > cleanSample.length * 0.25 ? 'en' : 'zh';
    }

    const blocks = collectImmersiveTranslatableBlocks(targetLang);
    if (!blocks.length) {
      toast(L('当前页面没有需要翻译的外文段落（或已是目标语言）', 'No paragraphs need translation on this page'), { type: 'info' });
      return;
    }

    ensureHostImmersiveStyle();
    const runId = ++state.immersiveTranslate.runId;
    Object.assign(state.immersiveTranslate, {
      active: true,
      busy: true,
      target: targetLang,
      total: blocks.length,
      done: 0
    });
    renderImmersiveFloatBar();
    if (state.tab === 'tools' && state.view === 'main' && typeof renderToolsPane === 'function') renderToolsPane();
    if (state.view === 'ai' && state.ai.mode === 'translate') renderAIView();

    const itemMap = new WeakMap();
    const immediate = [];
    const lazy = [];
    const vh = window.innerHeight || 900;

    for (const item of blocks) {
      itemMap.set(item.el, item);
      const rect = typeof item.el.getBoundingClientRect === 'function' ? item.el.getBoundingClientRect() : { top: 0, bottom: 100 };
      if (rect.top < vh + 420 && rect.bottom > -200) {
        immediate.push(item);
      } else {
        lazy.push(item);
      }
    }

    for (const it of (immediate.length ? immediate : blocks.slice(0, 12))) {
      immPendingSet.add(it);
    }

    if (lazy.length && typeof IntersectionObserver === 'function') {
      immObserver = new IntersectionObserver((entries) => {
        if (!state.immersiveTranslate.active || state.immersiveTranslate.runId !== runId) return;
        let added = false;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const item = itemMap.get(entry.target);
          immObserver?.unobserve(entry.target);
          if (item && !item.translated) {
            immPendingSet.add(item);
            added = true;
          }
        }
        if (added) {
          clearTimeout(immFlushTimer);
          immFlushTimer = setTimeout(() => processImmersiveQueue(runId, targetLang), 120);
        }
      }, { rootMargin: '480px 0px' });
      for (const it of lazy) immObserver.observe(it.el);
    }

    await processImmersiveQueue(runId, targetLang);
  }

  function toggleImmersivePageTranslation() {
    if (state.immersiveTranslate?.active) {
      stopImmersivePageTranslation({ silent: false });
    } else {
      startImmersivePageTranslation();
    }
  }
