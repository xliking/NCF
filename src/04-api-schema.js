  // ---------------------------------------------------------------------------
  // Notion API client & Database Schema (with Tags & Favorite two-way sync)
  // ---------------------------------------------------------------------------

  class NotionError extends Error {
    constructor(message, status = 0, code = '') {
      super(message);
      this.name = 'NotionError';
      this.status = status;
      this.code = code;
    }
  }

  function friendlyApiError(status, code, message) {
    if (status === 401) return L('Notion Token 无效或已被撤销，请重新连接。', 'Invalid or revoked Notion token. Reconnect to continue.');
    if (status === 403) return L('没有权限访问或修改这个 Notion 对象。请把页面共享给 Integration，并在 Integration 设置中开启 Update / Insert content。', 'No permission to access this Notion object. Share the page with your Integration and enable Update / Insert content.');
    if (status === 404) return L('没有找到这个 Notion 对象。请确认 Integration 已获得页面权限。', 'Notion object not found. Make sure the Integration has access to the page.');
    if (status === 429) return L('Notion 请求太频繁，请稍后再试。', 'Notion rate limit reached. Try again shortly.');
    if (status >= 500) return L('Notion 服务暂时不可用，请稍后重试。', 'Notion is temporarily unavailable. Try again later.');
    if (code === 'validation_error') {
      if (/body\.icon/i.test(message)) {
        return L('Notion 拒绝了图标格式（emoji 无效）。请更新到最新脚本后重试。', 'Notion rejected the icon format. Update the script and try again.');
      }
      return truncate(message, 360) || L('内容不符合 Notion API 要求，请检查后重试。', 'Content failed Notion API validation.');
    }
    return message || L('Notion 请求失败，请稍后重试。', 'Notion request failed. Try again later.');
  }

  class NotionAPI {
    constructor(token) {
      this.token = String(token || '').replace(/^Bearer\s+/i, '').trim();
      this.retryCount = 2;
    }

    rawRequest(method, path, body, timeout = 25000) {
      return new Promise((resolve, reject) => {
        const url = path.startsWith('http') ? path : `${APP.apiBase}${path}`;
        const headers = {
          Authorization: `Bearer ${this.token}`,
          'Notion-Version': APP.notionVersion,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        };

        if (typeof GM_xmlhttpRequest === 'function') {
          GM_xmlhttpRequest({
            method,
            url,
            headers,
            data: body === undefined ? undefined : JSON.stringify(body),
            timeout,
            onload(response) {
              resolve({
                status: response.status,
                headers: response.responseHeaders || '',
                text: response.responseText || ''
              });
            },
            onerror() {
              reject(new NotionError(L('网络连接失败，请检查网络后重试。', 'Network connection failed.'), 0, 'network_error'));
            },
            ontimeout() {
              reject(new NotionError(L('请求超时，请稍后重试。', 'Request timed out.'), 0, 'timeout'));
            },
            onabort() {
              reject(new NotionError(L('请求已取消。', 'Request cancelled.'), 0, 'aborted'));
            }
          });
          return;
        }

        fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body)
        })
          .then(async (response) => {
            resolve({
              status: response.status,
              headers: '',
              text: await response.text()
            });
          })
          .catch((error) => reject(new NotionError(error.message || L('网络连接失败。', 'Network error.'), 0, 'network_error')));
      });
    }

    async request(method, path, body) {
      const maxRetries = Math.max(this.retryCount, 3);
      let attempt = 0;
      while (attempt <= maxRetries) {
        let response;
        try {
          response = await this.rawRequest(method, path, body);
        } catch (error) {
          if (error instanceof NotionError) throw error;
          throw new NotionError(error.message || L('网络错误', 'Network error'), 0, 'network_error');
        }

        if (response.status === 429 && attempt < this.retryCount) {
          const retryAfter = this.parseRetryAfter(response.headers);
          await sleep(retryAfter || 700 * (attempt + 1));
          attempt += 1;
          continue;
        }

        if (response.status === 409 && attempt < 3) {
          await sleep(350 * (attempt + 1) + Math.random() * 200);
          attempt += 1;
          continue;
        }

        let payload = {};
        try {
          payload = response.text ? JSON.parse(response.text) : {};
        } catch (_) {
          payload = {};
        }

        if (response.status >= 200 && response.status < 300) {
          return payload;
        }

        const code = payload.code || '';
        const message = payload.message || '';
        throw new NotionError(friendlyApiError(response.status, code, message), response.status, code);
      }
      throw new NotionError(L('Notion 请求失败，请稍后重试。', 'Notion request failed.'), 0, 'unknown');
    }

    parseRetryAfter(headers) {
      const match = /(?:^|\r?\n)retry-after:\s*([0-9.]+)/i.exec(headers || '');
      if (!match) return 0;
      return Math.min(10000, Math.max(200, Number(match[1]) * 1000));
    }

    me() {
      return this.request('GET', '/users/me');
    }

    search(query = '', options = {}) {
      const body = {
        query,
        page_size: options.pageSize || 100,
        sort: options.sort === false ? undefined : {
          direction: 'descending',
          timestamp: 'last_edited_time'
        }
      };
      if (options.filter) body.filter = options.filter;
      if (options.startCursor) body.start_cursor = options.startCursor;
      return this.request('POST', '/search', body);
    }

    retrievePage(pageId) {
      return this.request('GET', `/pages/${pageId}`);
    }

    createDatabase(parentPageId, title, properties) {
      return this.request('POST', '/databases', {
        parent: { type: 'page_id', page_id: parentPageId },
        title: plainRichText(title).map((item) => ({ type: 'text', text: item.text })),
        properties
      });
    }

    retrieveDatabase(databaseId) {
      return this.request('GET', `/databases/${databaseId}`);
    }

    updateDatabase(databaseId, payload) {
      return this.request('PATCH', `/databases/${databaseId}`, payload);
    }

    queryDatabase(databaseId, payload = {}) {
      return this.request('POST', `/databases/${databaseId}/query`, payload);
    }

    createPage(payload) {
      return this.request('POST', '/pages', payload);
    }

    createFileUpload(filename, contentType) {
      return this.request('POST', '/file_uploads', {
        mode: 'single_part',
        filename,
        content_type: contentType || 'application/octet-stream'
      });
    }

    updatePage(pageId, payload) {
      return this.request('PATCH', `/pages/${pageId}`, payload);
    }

    retrieveBlockChildren(blockId, options = {}) {
      const params = new URLSearchParams();
      params.set('page_size', String(options.pageSize || 100));
      if (options.startCursor) params.set('start_cursor', options.startCursor);
      return this.request('GET', `/blocks/${blockId}/children?${params.toString()}`);
    }

    async retrieveAllBlockChildren(blockId, maxPages = 10) {
      const results = [];
      let cursor = '';
      let hasMore = false;
      let page = 0;
      while (page < maxPages) {
        const response = await this.retrieveBlockChildren(blockId, {
          pageSize: 100,
          startCursor: cursor || undefined
        });
        if (Array.isArray(response?.results)) {
          results.push(...response.results);
        }
        hasMore = Boolean(response?.has_more);
        cursor = response?.next_cursor || '';
        page += 1;
        if (!hasMore || !cursor) break;
      }
      return { results, has_more: hasMore, next_cursor: cursor || null };
    }

    appendBlockChildren(blockId, children) {
      return this.request('PATCH', `/blocks/${blockId}/children`, { children });
    }

    updateBlock(blockId, payload) {
      return this.request('PATCH', `/blocks/${blockId}`, payload);
    }

    deleteBlock(blockId) {
      return this.request('DELETE', `/blocks/${blockId}`);
    }
  }

  async function appendBlocksInChunks(blockId, blocks) {
    const list = Array.isArray(blocks) ? blocks.filter(Boolean) : [];
    for (let index = 0; index < list.length; index += 100) {
      await state.api.appendBlockChildren(blockId, list.slice(index, index + 100));
    }
  }

  async function buildManualMultipartBlob(file, safeName, contentType) {
    const boundary = `----NQCBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const encoder = new TextEncoder();
    const head = encoder.encode(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${safeName}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`
    );
    const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
    const fileBytes = new Uint8Array(await file.arrayBuffer());
    const merged = new Uint8Array(head.length + fileBytes.length + tail.length);
    merged.set(head, 0);
    merged.set(fileBytes, head.length);
    merged.set(tail, head.length + fileBytes.length);
    return {
      boundary,
      blob: new Blob([merged], { type: `multipart/form-data; boundary=${boundary}` })
    };
  }

  async function uploadFileToNotion(file) {
    if (!file || !state.api) throw new Error(L('请选择图片文件', 'Choose an image file'));
    if (file.size > 20 * 1024 * 1024) throw new Error(L('文件不能超过 20 MB', 'File must be under 20 MB'));
    const contentType = file.type || 'application/octet-stream';
    const safeName = String(file.name || 'image.png').replace(/[\r\n"]/g, '_');
    const created = await state.api.createFileUpload(safeName, contentType);
    const fileUploadId = created?.id;
    const uploadUrl = created?.upload_url || (fileUploadId ? `${APP.apiBase}/file_uploads/${fileUploadId}/send` : '');
    if (!uploadUrl || !fileUploadId) throw new Error(L('Notion 没有返回上传地址', 'Notion did not return an upload URL'));

    // `/v1/file_uploads/{id}/send` is an authenticated Notion API endpoint and
    // requires Bearer token + Notion-Version headers (never set Content-Type
    // manually when passing FormData so the multipart boundary is preserved).
    const authHeaders = {
      Authorization: `Bearer ${state.api.token}`,
      'Notion-Version': APP.notionVersion,
      Accept: 'application/json'
    };

    const form = new FormData();
    form.append('file', file, safeName);

    if (typeof GM_xmlhttpRequest === 'function') {
      const gmSend = (bodyData, extraHeaders = {}) => new Promise((resolve) => {
        GM_xmlhttpRequest({
          method: 'POST',
          url: uploadUrl,
          headers: Object.assign({}, authHeaders, extraHeaders),
          data: bodyData,
          timeout: 60000,
          onload: (response) => resolve({
            ok: response.status >= 200 && response.status < 300,
            status: response.status || 0,
            text: response.responseText || ''
          }),
          onerror: () => resolve({ ok: false, status: 0, text: '' }),
          ontimeout: () => resolve({ ok: false, status: 408, text: '' }),
          onabort: () => resolve({ ok: false, status: 0, text: '' })
        });
      });

      let result = await gmSend(form);

      // Fallback for userscript managers whose IPC drops File parts inside FormData
      if (!result.ok && (result.status === 400 || result.status === 415 || result.status === 0) && typeof file.arrayBuffer === 'function') {
        try {
          const manual = await buildManualMultipartBlob(file, safeName, contentType);
          result = await gmSend(manual.blob, {
            'Content-Type': `multipart/form-data; boundary=${manual.boundary}`
          });
        } catch (_) {}
      }

      if (result.ok) return fileUploadId;

      let errPayload = {};
      try { errPayload = result.text ? JSON.parse(result.text) : {}; } catch (_) {}
      const detail = result.status
        ? friendlyApiError(result.status, errPayload.code || '', errPayload.message || '')
        : '';
      throw new NotionError(
        detail || (L('图片上传失败，请重试', 'Image upload failed. Try again.') + (result.status ? ` (HTTP ${result.status})` : '')),
        result.status,
        errPayload.code || ''
      );
    }

    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: authHeaders,
      body: form
    });
    if (!response.ok) {
      let errPayload = {};
      try { errPayload = await response.json(); } catch (_) {}
      throw new NotionError(
        friendlyApiError(response.status, errPayload.code || '', errPayload.message || ''),
        response.status,
        errPayload.code || ''
      );
    }
    return fileUploadId;
  }

  // ---------------------------------------------------------------------------
  // Database schema & record mapping
  // ---------------------------------------------------------------------------

  const DATABASE_PROPERTIES = {
    '标题': { title: {} },
    '内容': { rich_text: {} },
    '类型': {
      select: {
        options: BLOCK_TYPES.map((type) => ({ name: type.label }))
      }
    },
    '标签': {
      multi_select: { options: [] }
    },
    '收藏': { checkbox: {} },
    '链接': { url: {} },
    '来源': { rich_text: {} },
    '创建时间': { created_time: {} },
    '完成': { checkbox: {} },
    '语言': {
      select: {
        options: CODE_LANGUAGES.map(([, label]) => ({ name: label }))
      }
    }
  };

  function resolveSchema(database) {
    const properties = database?.properties || {};
    const entries = Object.entries(properties);
    const used = new Set();

    const findExact = (names, type) => {
      for (const name of names) {
        if (properties[name]?.type === type && !used.has(name)) {
          used.add(name);
          return name;
        }
      }
      const lowerSet = new Set(names.map((item) => item.toLowerCase()));
      const match = entries.find(([key, prop]) => prop.type === type && !used.has(key) && lowerSet.has(key.toLowerCase()));
      if (match) {
        used.add(match[0]);
        return match[0];
      }
      return '';
    };

    const findFallback = (type) => {
      const match = entries.find(([key, prop]) => prop.type === type && !used.has(key));
      if (match) {
        used.add(match[0]);
        return match[0];
      }
      return '';
    };

    const titleName = findExact(['标题', 'Name', 'Title', '名称'], 'title') || findFallback('title');
    const exactContentName = findExact(['内容', 'Content', 'Body', '正文'], 'rich_text');
    const exactSourceName = findExact(['来源', 'Source', 'Origin'], 'rich_text');
    const contentName = exactContentName || findFallback('rich_text');
    const sourceName = exactSourceName || findFallback('rich_text');
    const typeName = findExact(['类型', 'Type', '区块类型'], 'select');
    const languageName = findExact(['语言', 'Language', '代码语言'], 'select');
    const urlName = findExact(['链接', 'Link', 'URL'], 'url') || findFallback('url');
    const createdName = findExact(['创建时间', 'Created', 'Created time'], 'created_time') || findFallback('created_time');
    const doneName = findExact(['完成', 'Done', 'Completed'], 'checkbox');
    const favoriteName = findExact(['收藏', '星标', 'Favorite', 'Favorites', 'Starred', 'Star'], 'checkbox');
    const tagsName = findExact(['标签', 'Tags', 'Tag', '分类'], 'multi_select') || findFallback('multi_select');

    if (!titleName) {
      throw new Error(L('速记库缺少标题属性（title），请重新创建速记库。', 'Database is missing a Title property. Recreate the database.'));
    }

    return {
      titleName,
      contentName,
      typeName,
      urlName,
      sourceName,
      createdName,
      languageName,
      doneName,
      favoriteName,
      tagsName,
      complete: Boolean(titleName && contentName)
    };
  }

  function titleOfPage(page) {
    const properties = page?.properties || {};
    for (const prop of Object.values(properties)) {
      if (prop?.type === 'title' || Array.isArray(prop?.title)) {
        return richTextToPlain(prop.title);
      }
    }
    return '';
  }

  function selectValue(page, schema, key) {
    const propName = schema[key];
    if (!propName) return '';
    const prop = page?.properties?.[propName];
    if (!prop) return '';
    const expected = {
      typeName: 'select',
      urlName: 'url',
      contentName: 'rich_text',
      sourceName: 'rich_text',
      titleName: 'title',
      createdName: 'created_time',
      languageName: 'select',
      doneName: 'checkbox',
      favoriteName: 'checkbox',
      tagsName: 'multi_select'
    }[key];
    const type = prop.type || expected;
    if (type === 'select') return prop.select?.name || '';
    if (type === 'multi_select') {
      return Array.isArray(prop.multi_select)
        ? prop.multi_select.map((item) => item?.name || '').filter(Boolean)
        : [];
    }
    if (type === 'url') return prop.url || '';
    if (type === 'rich_text') return richTextToPlain(prop.rich_text);
    if (type === 'title') return richTextToPlain(prop.title);
    if (type === 'created_time') return prop.created_time || '';
    if (type === 'checkbox') return Boolean(prop.checkbox);
    return '';
  }

  function recordFromPage(page, schema) {
    const typeLabel = schema.typeName ? selectValue(page, schema, 'typeName') : '';
    const type = getTypeByLabel(typeLabel || '文本');
    const content = schema.contentName ? selectValue(page, schema, 'contentName') : '';
    const sourceTitle = schema.sourceName ? selectValue(page, schema, 'sourceName') : '';
    const sourceUrl = schema.urlName ? selectValue(page, schema, 'urlName') : '';
    const createdAt = (schema.createdName && selectValue(page, schema, 'createdName')) || page.created_time;
    const title = schema.titleName ? selectValue(page, schema, 'titleName') : titleOfPage(page);
    const language = normalizeLanguage((schema.languageName && selectValue(page, schema, 'languageName')) || 'plain text');
    const checked = schema.doneName ? Boolean(selectValue(page, schema, 'doneName')) : false;

    const existingMeta = state.meta?.[page.id];
    let tags = Array.isArray(existingMeta?.tags) ? existingMeta.tags.filter(Boolean) : [];
    let favorite = Boolean(existingMeta?.favorite);
    let metaDirty = false;

    if (schema.tagsName) {
      const notionTags = selectValue(page, schema, 'tagsName');
      if (Array.isArray(notionTags) && (notionTags.length > 0 || existingMeta?.notionSynced || !tags.length)) {
        if (JSON.stringify(tags) !== JSON.stringify(notionTags)) {
          tags = notionTags;
          metaDirty = true;
        }
      }
    }
    if (schema.favoriteName) {
      const notionFav = Boolean(selectValue(page, schema, 'favoriteName'));
      if (notionFav || existingMeta?.notionSynced || !favorite) {
        if (favorite !== notionFav) {
          favorite = notionFav;
          metaDirty = true;
        }
      }
    }

    if (metaDirty || ((schema.tagsName || schema.favoriteName) && existingMeta && !existingMeta.notionSynced)) {
      state.meta[page.id] = {
        favorite,
        tags,
        notionSynced: Boolean(schema.tagsName || schema.favoriteName),
        updatedAt: Date.now()
      };
    }

    return {
      id: page.id,
      url: page.url || '',
      title: title || truncate(firstLine(content), 48) || type.label,
      content,
      typeId: type.id,
      typeLabel: type.label,
      language,
      checked,
      tags,
      favorite,
      sourceTitle,
      sourceUrl,
      createdAt,
      lastEditedAt: page.last_edited_time || createdAt,
      icon: page.icon?.type === 'emoji' ? page.icon.emoji : type.emoji,
      notionPage: page
    };
  }

  function noteTitle(type, text, source, options = {}) {
    const clean = String(text || '').trim();
    if (options.fileName && !clean) return truncate(options.fileName, 52);
    if (type.id === 'divider') return '分隔线';
    if (type.id === 'table_of_contents') return '目录';
    if (type.id === 'table') {
      const first = firstLine(clean).split('|').map((part) => part.trim()).filter(Boolean).join(' · ');
      return truncate(first || '表格', 52);
    }
    if (type.media) {
      const first = firstLine(clean);
      const host = hostnameOf(first);
      if (host) return `${type.label} · ${host}`;
      if (first) return truncate(first, 52);
      if (options.fileName) return truncate(options.fileName, 52);
      return type.label;
    }
    if (!clean) {
      const host = hostnameOf(source?.url);
      return host ? `${type.label} · ${host}` : type.label;
    }
    const line = firstLine(clean)
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/^>\s*/, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/(\*\*|~~|`)/g, '');
    return truncate(line || type.label, 52);
  }

  function propertyPayload(schema, type, text, source, options = {}) {
    const title = noteTitle(type, text, source, options);
    const payload = {};
    if (schema.titleName) {
      payload[schema.titleName] = {
        title: plainRichText(title).map((item) => ({ type: 'text', text: item.text }))
      };
    }
    if (schema.contentName) {
      payload[schema.contentName] = { rich_text: plainRichText(String(text || '').slice(0, 38000), 20) };
    }
    if (schema.typeName) {
      payload[schema.typeName] = { select: { name: type.label } };
    }
    if (schema.urlName) {
      payload[schema.urlName] = { url: source?.url ? safeUrl(source.url) || null : null };
    }
    if (schema.sourceName) {
      payload[schema.sourceName] = { rich_text: plainRichText(source?.title || '') };
    }
    if (schema.languageName && type.id === 'code') {
      payload[schema.languageName] = {
        select: { name: LANGUAGE_LABEL_BY_ID.get(normalizeLanguage(options.language || 'plain text')) || 'Plain text' }
      };
    }
    if (schema.doneName && type.id === 'to_do') {
      payload[schema.doneName] = { checkbox: Boolean(options.checked) };
    }
    if (schema.tagsName && Array.isArray(options.tags)) {
      payload[schema.tagsName] = {
        multi_select: options.tags
          .map((tag) => String(tag || '').replace(/,/g, ' ').trim())
          .filter(Boolean)
          .slice(0, 12)
          .map((name) => ({ name }))
      };
    }
    if (schema.favoriteName && options.favorite !== undefined) {
      payload[schema.favoriteName] = { checkbox: Boolean(options.favorite) };
    }
    return { title, properties: payload };
  }

  async function syncRecordMetaToNotion(recordId, patch = {}) {
    if (!recordId || !state.api || !state.schema) return;
    const properties = {};
    if (patch.favorite !== undefined && state.schema.favoriteName) {
      properties[state.schema.favoriteName] = { checkbox: Boolean(patch.favorite) };
    }
    if (Array.isArray(patch.tags) && state.schema.tagsName) {
      properties[state.schema.tagsName] = {
        multi_select: patch.tags
          .map((tag) => String(tag || '').replace(/,/g, ' ').trim())
          .filter(Boolean)
          .slice(0, 12)
          .map((name) => ({ name }))
      };
    }
    if (!Object.keys(properties).length) return;
    await state.api.updatePage(recordId, { properties });
    const current = metaFor(recordId);
    state.meta[recordId] = Object.assign({}, current, patch, { notionSynced: true, updatedAt: Date.now() });
    persistMeta();
  }

  async function upgradeDatabaseSchema() {
    if (!state.config.databaseId || !state.config.token) {
      toast(L('请先连接 Notion 速记库', 'Connect Notion first'), { type: 'error' });
      return;
    }
    await ensureReady();
    if (!state.api || !state.schema) return;
    const patchProps = {};
    if (!state.schema.tagsName) patchProps['标签'] = { multi_select: { options: [] } };
    if (!state.schema.favoriteName) patchProps['收藏'] = { checkbox: {} };
    if (!Object.keys(patchProps).length) {
      toast(L('当前速记库已包含「标签」和「收藏」属性', 'Database already has Tags and Favorite properties'), { type: 'success' });
      return;
    }
    try {
      const updatedDb = await state.api.updateDatabase(state.config.databaseId, { properties: patchProps });
      state.database = updatedDb;
      state.schema = resolveSchema(updatedDb);
      // Push any existing local favorites/tags for loaded records to Notion
      const toSync = state.records.filter((rec) => {
        const meta = metaFor(rec.id);
        return meta.favorite || meta.tags.length > 0;
      });
      const pool = toSync.slice(0, 30);
      let cursor = 0;
      const worker = async () => {
        while (cursor < pool.length) {
          const item = pool[cursor++];
          const meta = metaFor(item.id);
          try {
            await syncRecordMetaToNotion(item.id, { favorite: meta.favorite, tags: meta.tags });
          } catch (_) {}
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (state.view === 'settings') refreshSettingsView();
      toast(L('已添加「标签」与「收藏」列并完成同步', 'Added Tags & Favorite columns and synced notes'), { type: 'success' });
    } catch (error) {
      toast(error.message || L('升级数据库属性失败', 'Failed to upgrade database properties'), { type: 'error' });
    }
  }

  const mediaInflight = new Map();
  const blobUrlCache = new Map();
  const MAX_BLOB_CACHE = 40;
  const trackedObjectUrls = new Set();

  function trackObjectUrl(url) {
    if (typeof url === 'string' && url.startsWith('blob:')) {
      trackedObjectUrls.add(url);
    }
    return url;
  }

  function revokeTrackedObjectUrl(url) {
    if (!url || typeof url !== 'string' || !url.startsWith('blob:')) return;
    trackedObjectUrls.delete(url);
    try { URL.revokeObjectURL(url); } catch (_) {}
  }

  function revokeAllObjectUrls() {
    for (const url of blobUrlCache.values()) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    blobUrlCache.clear();
    for (const url of trackedObjectUrls) {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }
    trackedObjectUrls.clear();
    if (state.mediaCache && typeof state.mediaCache === 'object') {
      for (const entry of Object.values(state.mediaCache)) {
        if (Array.isArray(entry?.urls)) {
          for (const u of entry.urls) {
            if (typeof u === 'string' && u.startsWith('blob:')) {
              try { URL.revokeObjectURL(u); } catch (_) {}
            }
          }
        }
      }
      state.mediaCache = {};
    }
    if (state.composer?.filePreviewUrl) {
      try { URL.revokeObjectURL(state.composer.filePreviewUrl); } catch (_) {}
      state.composer.filePreviewUrl = '';
    }
  }

  function safeMediaUrl(value) {
    if (typeof value === 'string' && value.startsWith('blob:')) return value;
    return safeUrl(value);
  }

  function cachedRecordImages(record) {
    if (!record) return [];
    const entry = state.mediaCache?.[record.id];
    if (entry && Array.isArray(entry.urls) && entry.urls.length && entry.expiresAt > Date.now()) {
      return entry.urls;
    }
    if (record.typeId === 'image') {
      const ext = safeUrl(firstLine(record.content || ''));
      if (ext) return [ext];
    }
    return [];
  }

  async function resolveRecordImages(recordId, options = {}) {
    if (!recordId) return [];
    const cached = state.mediaCache?.[recordId];
    if (!options.force && cached && Array.isArray(cached.urls) && cached.expiresAt > Date.now()) {
      return cached.urls;
    }
    if (mediaInflight.has(recordId)) {
      return mediaInflight.get(recordId);
    }
    const task = (async () => {
      try {
        if (!state.api && state.config.token) state.api = new NotionAPI(state.config.token);
        if (!state.api) return [];
        const response = await state.api.retrieveAllBlockChildren(recordId);
        const blocks = (response.results || []).filter((item) => !item.archived && !item.in_trash);
        const urls = [];
        let minExpiry = Date.now() + 45 * 60 * 1000;
        for (const block of blocks) {
          if (block.type !== 'image' || !block.image) continue;
          const img = block.image;
          if (img.type === 'file' && img.file?.url) {
            const safe = safeUrl(img.file.url);
            if (safe) {
              urls.push(safe);
              const parsedExp = Date.parse(img.file.expiry_time || '');
              if (Number.isFinite(parsedExp) && parsedExp > Date.now() + 60000) {
                minExpiry = Math.min(minExpiry, parsedExp - 30000);
              }
            }
          } else if (img.type === 'external' && img.external?.url) {
            const safe = safeUrl(img.external.url);
            if (safe) urls.push(safe);
          }
        }
        state.mediaCache[recordId] = {
          urls,
          expiresAt: minExpiry
        };
        return urls;
      } catch (_) {
        return cached?.urls || [];
      } finally {
        mediaInflight.delete(recordId);
      }
    })();
    mediaInflight.set(recordId, task);
    return task;
  }

  function fetchImageBlobUrl(rawUrl) {
    const safe = safeUrl(rawUrl);
    if (!safe) return Promise.resolve('');
    if (blobUrlCache.has(safe)) {
      const hit = blobUrlCache.get(safe);
      blobUrlCache.delete(safe);
      blobUrlCache.set(safe, hit);
      return Promise.resolve(hit);
    }
    if (typeof GM_xmlhttpRequest !== 'function') return Promise.resolve('');
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url: safe,
        responseType: 'blob',
        timeout: 30000,
        onload(response) {
          if (response.status >= 200 && response.status < 300 && response.response instanceof Blob) {
            try {
              const objUrl = trackObjectUrl(URL.createObjectURL(response.response));
              if (blobUrlCache.size >= MAX_BLOB_CACHE) {
                const oldestKey = blobUrlCache.keys().next().value;
                const oldUrl = blobUrlCache.get(oldestKey);
                blobUrlCache.delete(oldestKey);
                revokeTrackedObjectUrl(oldUrl);
              }
              blobUrlCache.set(safe, objUrl);
              resolve(objUrl);
              return;
            } catch (_) {}
          }
          resolve('');
        },
        onerror: () => resolve(''),
        ontimeout: () => resolve(''),
        onabort: () => resolve('')
      });
    });
  }

  function currentPageSource() {
    const title = document.title || hostnameOf(location.href) || '网页';
    return { title: truncate(title, 120), url: location.href };
  }
