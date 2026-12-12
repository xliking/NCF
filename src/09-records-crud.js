  // ---------------------------------------------------------------------------
  // Connection readiness, Record CRUD (Multi-block, Append, Inline Todo, Undo) & Setup
  // ---------------------------------------------------------------------------

  async function ensureReady(options = {}) {
    if (!state.config.databaseId || !state.config.token) {
      state.lastEnsureError = null;
      if (!options.silent) openSetup(1);
      return false;
    }
    if (!state.api) state.api = new NotionAPI(state.config.token);

    if (!state.ready) {
      state.connecting = true;
      state.recordsError = '';
      updateConnectionUi();
      try {
        const database = await state.api.retrieveDatabase(state.config.databaseId);
        state.database = database;
        state.schema = resolveSchema(database);
        state.ready = true;
        state.lastEnsureError = null;
        state.connectionError = '';
        if (database.title) {
          const title = richTextToPlain(database.title);
          if (title) state.config.databaseTitle = title;
        }
        updateConnectionUi();
      } catch (error) {
        state.lastEnsureError = error;
        state.connectionError = error.message || L('连接 Notion 失败', 'Failed to connect to Notion');
        state.recordsError = state.connectionError;
        state.connecting = false;
        updateConnectionUi();
        renderRecords();
        return false;
      } finally {
        state.connecting = false;
        updateConnectionUi();
      }
    }

    const stale = !state.cache.fetchedAt || (Date.now() - state.cache.fetchedAt > 60000);
    if (options.refresh || !state.recordsLoaded || stale) {
      await refreshRecords({ silent: Boolean(options.silent) });
    }
    return true;
  }

  async function refreshRecords(options = {}) {
    if (!state.api || !state.schema || !state.config.databaseId) return;
    state.serverSearchSeq += 1;
    state.serverResults = null;
    if (state.recordsLoading) return;
    state.recordsLoading = true;
    state.recordsError = '';
    updateConnectionUi();
    if (!options.silent) renderRecords();

    try {
      const payload = {
        page_size: 50,
        sorts: [{ timestamp: 'created_time', direction: 'descending' }]
      };
      const response = await state.api.queryDatabase(state.config.databaseId, payload);
      const records = (response.results || [])
        .filter((page) => page.object === 'page' && !page.archived && !page.in_trash)
        .map((page) => recordFromPage(page, state.schema))
        .filter((record) => record.title !== APP.notionConfigTitle);
      persistMeta();
      if (!state.schema.createdName) {
        records.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      }
      state.records = records;
      state.recordsLoaded = true;
      state.nextCursor = response.next_cursor || null;
      state.hasMore = Boolean(response.has_more);
      state.recordsError = '';
      saveCache({
        records: records.slice(0, 60),
        fetchedAt: Date.now(),
        databaseId: state.config.databaseId
      });
      if (typeof scheduleRagIndexSync === 'function') scheduleRagIndexSync(records);
    } catch (error) {
      state.recordsError = error.message || L('读取速记失败', 'Failed to load notes');
      if (!state.records.length) {
        state.records = state.cache.records || [];
      }
    } finally {
      state.recordsLoading = false;
      updateConnectionUi();
      renderRecords();
    }
  }

  async function loadMoreRecords() {
    if (!state.hasMore || !state.nextCursor || state.recordsLoading || !state.api) return;
    state.recordsLoading = true;
    renderRecords();
    try {
      const payload = {
        page_size: 50,
        start_cursor: state.nextCursor,
        sorts: [{ timestamp: 'created_time', direction: 'descending' }]
      };
      const response = await state.api.queryDatabase(state.config.databaseId, payload);
      const more = (response.results || [])
        .filter((page) => page.object === 'page' && !page.archived && !page.in_trash)
        .map((page) => recordFromPage(page, state.schema))
        .filter((record) => record.title !== APP.notionConfigTitle);
      persistMeta();
      const existing = new Set(state.records.map((record) => record.id));
      state.records = state.records.concat(more.filter((record) => !existing.has(record.id)));
      state.nextCursor = response.next_cursor || null;
      state.hasMore = Boolean(response.has_more);
      saveCache({ records: state.records.slice(0, 60), fetchedAt: Date.now(), databaseId: state.config.databaseId });
    } catch (error) {
      toast(error.message || L('加载更多失败', 'Failed to load more notes'), { type: 'error' });
    } finally {
      state.recordsLoading = false;
      renderRecords();
    }
  }

  function isFileLike(value) {
    return Boolean(value && typeof value === 'object' && typeof value.size === 'number' && typeof value.type === 'string');
  }

  async function createRecord(typeId, text, source, options = {}) {
    const ready = await ensureReady();
    if (!ready || !state.schema) {
      if (state.lastEnsureError) throw state.lastEnsureError;
      throw new Error(L('速记库尚未连接', 'Database is not connected'));
    }
    const type = getType(typeId);
    const rawText = String(text || '');
    const content = type.input
      ? (type.id === 'code' ? rawText.replace(/^(?:\r?\n)+|\s+$/g, '') : rawText.trim())
      : '';
    const hasFile = type.id === 'image' && isFileLike(options.file);
    if (type.input && !content && !hasFile) throw new Error(L('内容不能为空', 'Content cannot be empty'));

    let fileUploadId = '';
    if (hasFile) {
      // Strictly upload directly to Notion (keep Notion notes & CF R2 image host completely separate)
      fileUploadId = await uploadFileToNotion(options.file);
    }
    const tags = Array.isArray(options.tags) ? options.tags : parseTags(options.tags || '');
    const favorite = Boolean(options.favorite);

    const baseBlocks = Array.isArray(options.prebuiltBlocks) && options.prebuiltBlocks.length
      ? options.prebuiltBlocks
      : hasFile
        ? [buildBlock('image', String(options.imageCaption ?? content).slice(0, 200), { fileUploadId, hasUploadedFileName: false })]
        : buildBlocks(type.id, content, {
            language: options.language || state.composer.language || 'plain text',
            checked: Boolean(options.checked)
          });
    const blocks = Array.isArray(options.extraBlocks) && options.extraBlocks.length
      ? baseBlocks.concat(options.extraBlocks)
      : baseBlocks;

    const { properties } = propertyPayload(state.schema, type, content, source, {
      language: options.language || state.composer.language || 'plain text',
      checked: Boolean(options.checked),
      fileName: hasFile ? options.file.name : '',
      tags,
      favorite
    });
    if (options.customTitle && state.schema.titleName) {
      properties[state.schema.titleName] = {
        title: plainRichText(String(options.customTitle).slice(0, 100)).map((item) => ({ type: 'text', text: item.text }))
      };
    }

    const page = await state.api.createPage({
      parent: { database_id: state.config.databaseId },
      icon: { type: 'emoji', emoji: type.emoji },
      properties,
      children: blocks.slice(0, 100)
    });

    if (blocks.length > 100) {
      await appendBlocksInChunks(page.id, blocks.slice(100));
    }

    if (hasFile) {
      try {
        const previewUrl = trackObjectUrl(URL.createObjectURL(options.file));
        state.mediaCache[page.id] = {
          urls: [previewUrl],
          expiresAt: Date.now() + 6 * 3600 * 1000
        };
      } catch (_) {}
    }

    if (tags.length || favorite) {
      setRecordMeta(page.id, {
        tags,
        favorite,
        notionSynced: Boolean(state.schema.tagsName || state.schema.favoriteName)
      });
    }

    let record = recordFromPage(page, state.schema);
    if (!record.content && content) record.content = content;
    if (!record.title) record.title = noteTitle(type, content, source, { fileName: hasFile ? options.file.name : '' });
    if (!record.url) record.url = page.url || '';
    if (!record.createdAt) record.createdAt = new Date().toISOString();
    record.typeId = type.id;
    record.typeLabel = type.label;
    record.language = normalizeLanguage(options.language || 'plain text');
    record.checked = Boolean(options.checked);
    record.tags = tags;
    record.favorite = favorite;
    record.icon = type.emoji;
    state.records = [record].concat(state.records.filter((item) => item.id !== record.id));
    state.recordsLoaded = true;
    state.recordsError = '';
    saveCache({
      records: state.records.slice(0, 60),
      fetchedAt: Date.now(),
      databaseId: state.config.databaseId
    });
    renderRecords();
    updateConnectionUi();
    if (typeof scheduleRagIndexSync === 'function') scheduleRagIndexSync([record]);
    if (!options.skipAutoForward && state.config.forwarders?.autoForwardOnSave && typeof dispatchAutoForwarders === 'function') {
      dispatchAutoForwarders(record).catch(() => {});
    }
    return record;
  }

  async function appendToRecord(targetRecord, typeId, text, options = {}) {
    const ready = await ensureReady();
    if (!ready || !state.schema) {
      if (state.lastEnsureError) throw state.lastEnsureError;
      throw new Error(L('速记库尚未连接', 'Database is not connected'));
    }
    if (!targetRecord?.id) throw new Error(L('未找到可追加的速记', 'Target note not found'));
    const type = getType(typeId);
    const rawText = String(text || '');
    const content = type.input
      ? (type.id === 'code' ? rawText.replace(/^(?:\r?\n)+|\s+$/g, '') : rawText.trim())
      : '';
    const hasFile = type.id === 'image' && isFileLike(options.file);
    if (type.input && !content && !hasFile) throw new Error(L('内容不能为空', 'Content cannot be empty'));

    let fileUploadId = '';
    if (hasFile) {
      fileUploadId = await uploadFileToNotion(options.file);
    }

    const blocks = hasFile
      ? [buildBlock('image', String(options.imageCaption ?? content).slice(0, 200), { fileUploadId, hasUploadedFileName: false })]
      : buildBlocks(type.id, content, {
          language: options.language || state.composer.language || 'plain text',
          checked: Boolean(options.checked)
        });

    await appendBlocksInChunks(targetRecord.id, blocks);

    if (hasFile) {
      try {
        const previewUrl = trackObjectUrl(URL.createObjectURL(options.file));
        const prevUrls = cachedRecordImages(targetRecord);
        state.mediaCache[targetRecord.id] = {
          urls: [...prevUrls, previewUrl],
          expiresAt: Date.now() + 6 * 3600 * 1000
        };
      } catch (_) {}
    } else {
      delete state.mediaCache[targetRecord.id];
    }

    const existing = findRecordById(targetRecord.id) || targetRecord;
    const mergedContent = [String(existing.content || '').trim(), content].filter(Boolean).join('\n\n');
    const incomingTags = Array.isArray(options.tags) ? options.tags : parseTags(options.tags || '');
    const mergedTags = [...new Set([...recordTagsOf(existing), ...incomingTags])].slice(0, 12);

    const patchProps = {};
    if (state.schema.contentName) {
      patchProps[state.schema.contentName] = {
        rich_text: plainRichText(mergedContent.slice(0, 38000), 20)
      };
    }
    if (state.schema.tagsName && incomingTags.length) {
      patchProps[state.schema.tagsName] = {
        multi_select: mergedTags.map((name) => ({ name: String(name).replace(/,/g, ' ').trim() })).filter((item) => item.name)
      };
    }
    if (Object.keys(patchProps).length) {
      try {
        await state.api.updatePage(targetRecord.id, { properties: patchProps });
      } catch (_) {}
    }

    if (mergedTags.length) {
      setRecordMeta(targetRecord.id, {
        tags: mergedTags,
        notionSynced: Boolean(state.schema.tagsName || state.schema.favoriteName)
      });
    }

    const updated = Object.assign({}, existing, {
      content: mergedContent,
      tags: mergedTags,
      lastEditedAt: new Date().toISOString()
    });
    state.records = [updated].concat(state.records.filter((item) => item.id !== updated.id));
    saveCache({
      records: state.records.slice(0, 60),
      fetchedAt: Date.now(),
      databaseId: state.config.databaseId
    });
    renderRecords();
    updateConnectionUi();
    if (typeof scheduleRagIndexSync === 'function') scheduleRagIndexSync([updated]);
    return updated;
  }

  async function updateRecord(record, typeId, text, source, options = {}) {
    const ready = await ensureReady();
    if (!ready || !state.schema) {
      if (state.lastEnsureError) throw state.lastEnsureError;
      throw new Error(L('速记库尚未连接', 'Database is not connected'));
    }
    const type = getType(typeId);
    const rawText = String(text || '');
    const content = type.input
      ? (type.id === 'code' ? rawText.replace(/^(?:\r?\n)+|\s+$/g, '') : rawText.trim())
      : '';

    const children = await state.api.retrieveAllBlockChildren(record.id);
    const existing = (children.results || []).filter((item) => !item.archived && !item.in_trash);
    const primary = existing.find((item) => item.type === type.id) || null;
    const primaryImgType = primary?.type === 'image' ? primary.image?.type : '';

    // Hosted Notion image block: text is caption rather than an external URL
    const isHostedImageEdit =
      type.id === 'image' &&
      Boolean(primary && (primaryImgType === 'file' || primaryImgType === 'file_upload')) &&
      !safeUrl(firstLine(content));

    if (type.input && !content && !isHostedImageEdit) {
      throw new Error(L('内容不能为空', 'Content cannot be empty'));
    }

    if (isHostedImageEdit) {
      await state.api.updateBlock(primary.id, {
        image: {
          caption: content ? parseInline(content) : []
        }
      });
    } else {
      const desiredBlocks = buildBlocks(type.id, content, {
        language: options.language || 'plain text',
        checked: Boolean(options.checked)
      });
      const patchableTypes = new Set([
        'paragraph', 'heading_1', 'heading_2', 'heading_3',
        'bulleted_list_item', 'numbered_list_item', 'to_do',
        'quote', 'callout', 'code', 'equation'
      ]);
      // Preserve attached image/file blocks when editing non-image/non-file notes so attachments are never lost
      const editableBlocks = existing.filter((item) => {
        if (type.id !== 'image' && item.type === 'image') {
          const imgObj = item.image;
          if (imgObj?.type === 'file' || imgObj?.type === 'file_upload' || imgObj?.type === 'external') {
            return false;
          }
        }
        if (type.id !== 'file' && item.type === 'file') {
          const fileObj = item.file;
          if (fileObj?.type === 'file' || fileObj?.type === 'file_upload') {
            return false;
          }
        }
        return true;
      });

      let commonPatchCount = 0;
      while (
        commonPatchCount < editableBlocks.length &&
        commonPatchCount < desiredBlocks.length &&
        editableBlocks[commonPatchCount].type === desiredBlocks[commonPatchCount].type &&
        patchableTypes.has(desiredBlocks[commonPatchCount].type) &&
        !editableBlocks[commonPatchCount].has_children
      ) {
        commonPatchCount += 1;
      }

      // 1. Patch matching leading blocks sequentially (avoids sibling 409 conflict_error)
      for (let idx = 0; idx < commonPatchCount; idx += 1) {
        const bType = desiredBlocks[idx].type;
        await state.api.updateBlock(editableBlocks[idx].id, {
          [bType]: desiredBlocks[idx][bType]
        });
      }

      const toDelete = editableBlocks.slice(commonPatchCount);
      const toAppend = desiredBlocks.slice(commonPatchCount);
      const deleteObsoleteBlocks = async () => {
        for (const blk of toDelete) {
          try {
            await state.api.deleteBlock(blk.id);
          } catch (err) {
            if (err?.status !== 404) throw err;
          }
        }
      };

      // 2. When replacing all blocks (commonPatchCount === 0), append new blocks BEFORE deleting old ones
      // so existing content is never lost if Notion rejects the new block payload.
      if (commonPatchCount === 0 && toAppend.length > 0) {
        await appendBlocksInChunks(record.id, toAppend);
        await deleteObsoleteBlocks();
      } else {
        await deleteObsoleteBlocks();
        if (toAppend.length > 0) {
          await appendBlocksInChunks(record.id, toAppend);
        }
      }
      if (type.id === 'image') delete state.mediaCache[record.id];
    }

    const tags = Array.isArray(options.tags) ? options.tags : recordTagsOf(record);
    const favorite = options.favorite !== undefined ? Boolean(options.favorite) : recordFavoriteOf(record);

    const { properties } = propertyPayload(state.schema, type, content, source, {
      language: options.language || 'plain text',
      checked: Boolean(options.checked),
      tags,
      favorite
    });
    await state.api.updatePage(record.id, { properties });

    const updated = Object.assign({}, record, {
      content,
      title: noteTitle(type, content, source),
      typeId: type.id,
      typeLabel: type.label,
      language: type.id === 'code' ? normalizeLanguage(options.language || 'plain text') : record.language,
      checked: type.id === 'to_do' ? Boolean(options.checked) : record.checked,
      tags,
      favorite,
      icon: type.emoji,
      sourceTitle: source?.title || '',
      sourceUrl: source?.url || '',
      lastEditedAt: new Date().toISOString()
    });
    state.records = state.records.map((item) => item.id === record.id ? updated : item);
    if (Array.isArray(state.serverResults)) {
      state.serverResults = state.serverResults.map((item) => item.id === record.id ? updated : item);
    }
    saveCache({
      records: state.records.slice(0, 60),
      fetchedAt: Date.now(),
      databaseId: state.config.databaseId
    });
    renderRecords();
    if (typeof scheduleRagIndexSync === 'function') scheduleRagIndexSync([updated]);
    return updated;
  }

  async function toggleRecordTodo(record) {
    if (!record || record.typeId !== 'to_do') return;
    const prevChecked = Boolean(record.checked);
    const nextChecked = !prevChecked;

    const applyLocal = (checkedVal) => {
      state.records = state.records.map((item) => item.id === record.id ? Object.assign({}, item, { checked: checkedVal }) : item);
      if (Array.isArray(state.serverResults)) {
        state.serverResults = state.serverResults.map((item) => item.id === record.id ? Object.assign({}, item, { checked: checkedVal }) : item);
      }
      saveCache({
        records: state.records.slice(0, 60),
        fetchedAt: Date.now(),
        databaseId: state.config.databaseId
      });
      renderRecords();
    };

    applyLocal(nextChecked);
    try {
      await ensureReady({ silent: true });
      if (!state.api || !state.schema) throw new Error(L('尚未连接 Notion', 'Notion not connected'));
      const tasks = [];
      if (state.schema.doneName) {
        tasks.push(state.api.updatePage(record.id, {
          properties: { [state.schema.doneName]: { checkbox: nextChecked } }
        }));
      }
      tasks.push((async () => {
        const children = await state.api.retrieveBlockChildren(record.id, { pageSize: 50 });
        const todoBlock = (children.results || []).find((item) => item.type === 'to_do' && !item.archived);
        if (todoBlock) {
          await state.api.updateBlock(todoBlock.id, {
            to_do: {
              rich_text: todoBlock.to_do?.rich_text || parseInline(record.content || ''),
              checked: nextChecked
            }
          });
        }
      })());
      await Promise.all(tasks);
    } catch (error) {
      applyLocal(prevChecked);
      toast(error.message || L('更新待办状态失败', 'Failed to update to-do status'), { type: 'error' });
    }
  }

  function blockUpdatePayload(typeId, text, options = {}) {
    const rawText = String(text ?? '');
    const content = typeId === 'code' ? rawText.replace(/^(?:\r?\n)+|\s+$/g, '') : rawText.trim();
    const rich = parseInline(content);
    if (typeId === 'code') {
      return {
        code: {
          rich_text: plainRichText(content),
          language: normalizeLanguage(options.language || 'plain text')
        }
      };
    }
    if (typeId === 'callout') {
      return {
        callout: {
          rich_text: rich,
          icon: { type: 'emoji', emoji: options.emoji || '💡' },
          color: options.color || 'gray_background'
        }
      };
    }
    if (typeId === 'to_do') {
      return {
        to_do: {
          rich_text: rich,
          checked: Boolean(options.checked)
        }
      };
    }
    return { [typeId]: { rich_text: rich } };
  }

  async function deleteRecord(record, options = {}) {
    if (!state.api) state.api = new NotionAPI(state.config.token);
    await state.api.updatePage(record.id, { archived: true });
    if (typeof revokeShareLinksForRecord === 'function') {
      revokeShareLinksForRecord(record.id).catch(() => {});
    }
    if (typeof scheduleRagIndexSync === 'function') {
      scheduleRagIndexSync([], [record.id]);
    }
    state.records = state.records.filter((item) => item.id !== record.id);
    if (Array.isArray(state.serverResults)) {
      state.serverResults = state.serverResults.filter((item) => item.id !== record.id);
    }
    if (!options.silent) {
      saveCache({
        records: state.records.slice(0, 60),
        fetchedAt: Date.now(),
        databaseId: state.config.databaseId
      });
      renderRecords();
      updateConnectionUi();
    }
  }

  async function undoDeleteRecord(record, restorePos = {}) {
    const rawIndex = typeof restorePos === 'number' ? restorePos : (restorePos?.rawIndex ?? 0);
    const serverIndex = typeof restorePos === 'object' && restorePos !== null ? (restorePos.serverIndex ?? -1) : -1;
    try {
      if (!state.api) state.api = new NotionAPI(state.config.token);
      await state.api.updatePage(record.id, { archived: false });
      if (rawIndex >= 0 && !state.records.some((item) => item.id === record.id)) {
        const next = state.records.slice();
        const insertAt = clamp(rawIndex, 0, next.length);
        next.splice(insertAt, 0, record);
        state.records = next;
      }
      if (serverIndex >= 0 && Array.isArray(state.serverResults) && !state.serverResults.some((item) => item.id === record.id)) {
        const nextServer = state.serverResults.slice();
        const insertServerAt = clamp(serverIndex, 0, nextServer.length);
        nextServer.splice(insertServerAt, 0, record);
        state.serverResults = nextServer;
      }
      saveCache({
        records: state.records.slice(0, 60),
        fetchedAt: Date.now(),
        databaseId: state.config.databaseId
      });
      if (typeof scheduleRagIndexSync === 'function') {
        scheduleRagIndexSync([record]);
      }
      renderRecords();
      updateConnectionUi();
      toast(L('已恢复速记', 'Note restored'), { type: 'success' });
    } catch (error) {
      toast(error.message || L('恢复失败，请在 Notion 回收站恢复', 'Restore failed; restore it from Notion Trash'), { type: 'error' });
    }
  }

  async function deleteRecordWithUndo(record) {
    if (!record) return;
    const rawIndex = state.records.findIndex((item) => item.id === record.id);
    const serverIndex = Array.isArray(state.serverResults)
      ? state.serverResults.findIndex((item) => item.id === record.id)
      : -1;
    state.records = state.records.filter((item) => item.id !== record.id);
    if (Array.isArray(state.serverResults)) {
      state.serverResults = state.serverResults.filter((item) => item.id !== record.id);
    }
    if (state.view === 'edit' && state.edit?.record?.id === record.id) {
      state.edit = null;
      closeSubView();
    }
    saveCache({
      records: state.records.slice(0, 60),
      fetchedAt: Date.now(),
      databaseId: state.config.databaseId
    });
    renderRecords();
    updateConnectionUi();

    try {
      if (!state.api) state.api = new NotionAPI(state.config.token);
      await state.api.updatePage(record.id, { archived: true });
      if (typeof scheduleRagIndexSync === 'function') {
        scheduleRagIndexSync([], [record.id]);
      }
      let undone = false;
      const shareRevokeTimer = setTimeout(() => {
        if (!undone && typeof revokeShareLinksForRecord === 'function') {
          revokeShareLinksForRecord(record.id).catch(() => {});
        }
      }, 7200);
      toast(L('已移到 Notion 回收站', 'Moved to Notion Trash'), {
        type: 'success',
        timeout: 7000,
        actionLabel: L('撤销', 'Undo'),
        onAction: () => {
          undone = true;
          clearTimeout(shareRevokeTimer);
          return undoDeleteRecord(record, { rawIndex, serverIndex });
        }
      });
    } catch (error) {
      if (rawIndex >= 0 && !state.records.some((item) => item.id === record.id)) {
        const restored = state.records.slice();
        restored.splice(clamp(rawIndex, 0, restored.length), 0, record);
        state.records = restored;
      }
      if (serverIndex >= 0 && Array.isArray(state.serverResults) && !state.serverResults.some((item) => item.id === record.id)) {
        const restoredServer = state.serverResults.slice();
        restoredServer.splice(clamp(serverIndex, 0, restoredServer.length), 0, record);
        state.serverResults = restoredServer;
      }
      saveCache({
        records: state.records.slice(0, 60),
        fetchedAt: Date.now(),
        databaseId: state.config.databaseId
      });
      renderRecords();
      updateConnectionUi();
      toast(error.message || L('删除失败', 'Delete failed'), { type: 'error' });
    }
  }

  // ---------------------------------------------------------------------------
  // First-run setup
  // ---------------------------------------------------------------------------

  function openSetup(step = 1) {
    ensurePanelStyles();
    closeSelectionUi();
    closeMini();
    state.setup.open = true;
    state.setup.success = false;
    state.setup.error = '';
    state.setup.step = step;
    if (!state.setup.token && state.config.token) state.setup.token = state.config.token;
    if (!state.setup.databaseName) state.setup.databaseName = '速记收件箱';
    setInert(ui.setupOverlay, false);
    setInert(ui.panel, true);
    ui.setupOverlay.classList.add('open');
    ui.setupOverlay.setAttribute('aria-hidden', 'false');
    renderSetup();
    updateConnectionUi();
  }

  function closeSetup(options = {}) {
    if (!ui.setupOverlay) return;
    state.setup.open = false;
    ui.setupOverlay.classList.remove('open');
    ui.setupOverlay.setAttribute('aria-hidden', 'true');
    setInert(ui.setupOverlay, true);
    if (state.panelOpen) setInert(ui.panel, false);
    if (state.config.token) {
      state.api = new NotionAPI(state.config.token);
    } else {
      state.api = null;
    }
    if (!state.config.databaseId) {
      saveConfig({ welcomeDismissed: true });
      if (!options.silent) {
        toast(L('随时点击速记按钮，继续连接 Notion', 'Click the capture button anytime to connect Notion'), { type: 'default' });
      }
    }
    if (options.openPanel && state.config.databaseId) {
      setTimeout(() => openPanel('capture'), 180);
    }
  }

  function setupStepDots() {
    const step = state.setup.success ? 4 : state.setup.step;
    return [1, 2, 3].map((index) => `<span class="setup-step-dot${step >= index ? ' active' : ''}"></span>`).join('');
  }

  function setupHeaderHTML() {
    return `
      <div class="setup-head">
        <div class="brand-mark">${icon('logo', 17)}</div>
        <div class="setup-brand">
          <div class="setup-brand-name">NCF</div>
          <div class="setup-brand-sub">Notion × Cloudflare</div>
        </div>
        <div class="setup-steps">${setupStepDots()}</div>
        <button class="setup-close" data-action="close-setup" aria-label="关闭">${icon('close', 15)}</button>
      </div>
    `;
  }

  function renderSetup() {
    if (!ui.setupCard) return;
    const setup = state.setup;
    let body = '';

    if (setup.success) {
      body = `
        <div class="setup-success">
          <div class="success-orb">${icon('check', 30)}</div>
          <div class="success-title">连接完成</div>
          <div class="success-copy">${L('你的速记库已经准备好了。选中网页文字，或在悬浮面板里直接记录。', 'Your capture database is ready. Select text on any page or capture thoughts from the floating panel.')}</div>
          <div class="success-summary">
            <span>${icon('database', 12)} ${escapeHTML(state.config.databaseTitle || '速记收件箱')}</span>
            <span>${icon('page', 12)} ${escapeHTML(state.config.parentPageTitle || 'Notion 页面')}</span>
            <span>${icon('sparkle', 12)} ${L('23 种 Notion 区块 + 标签收藏同步已就绪', '23 Notion blocks + Tags & Favorites sync ready')}</span>
          </div>
          <button class="btn-primary accent" data-action="finish-setup" style="height:40px;padding:0 18px">开始速记 ${icon('arrowRight', 14)}</button>
        </div>
      `;
    } else if (setup.step === 1) {
      body = `
        <div class="setup-art">
          <div class="art-page">
            <div class="art-page-line head"></div>
            <div class="art-page-line w90"></div>
            <div class="art-page-line w80"></div>
            <div class="art-selection"></div>
            <div class="art-page-line w62"></div>
            <div class="art-page-line w90"></div>
          </div>
          <div class="art-spark">${icon('sparkle', 25)}</div>
          <div class="art-pill">${icon('logo', 14)} 存入 Notion</div>
          <div class="art-note">“把灵感留在手边。”</div>
        </div>
        <h1 class="setup-title">${L('把网页里的灵感，', 'Save inspiration from the web,')}<br />${L('收进 ', 'into ')}<em>Notion</em>${L('。', '.')}</h1>
        <p class="setup-subtitle">选中文字一键保存，随时用悬浮速记记录想法。你的 Notion 是唯一的数据源。</p>
        <div class="feature-grid">
          <div class="feature">
            <div class="feature-icon">${icon('quote', 13)}</div>
            <div class="feature-title">划词即存</div>
            <div class="feature-copy">轻巧浮窗，选中即可保存</div>
          </div>
          <div class="feature">
            <div class="feature-icon">${icon('feather', 13)}</div>
            <div class="feature-title">悬浮速记</div>
            <div class="feature-copy">不离开当前页面，随手记录</div>
          </div>
          <div class="feature">
            <div class="feature-icon">${icon('database', 13)}</div>
            <div class="feature-title">原生区块</div>
            <div class="feature-copy">23 种 Notion 区块完整接入</div>
          </div>
        </div>
        <div class="setup-actions">
          <button class="btn-primary accent" data-action="setup-next">连接我的 Notion ${icon('arrowRight', 14)}</button>
          <button class="setup-skip" data-action="close-setup">稍后设置</button>
        </div>
      `;
    } else if (setup.step === 2) {
      body = `
        <button class="setup-back" data-action="setup-back">${icon('chevronLeft', 12)} 返回</button>
        <h1 class="setup-step-title">连接 Notion Connection</h1>
        <p class="setup-step-copy">速记通过 Notion 官方 API 读写。创建一个 Internal Connection，把 API Token 粘贴到下面即可。</p>
        <div class="setup-help">
          <ol>
            <li>打开 <a href="${APP.integrationUrl}" target="_blank" rel="noopener">Notion Developer portal → Connections</a>，点击「New connection」。</li>
            <li>名称随意（如「Notion 速记」），Authentication method 选择 <b>API token</b>，<b>不要选 OAuth</b>。</li>
            <li>创建后在 <b>Configuration</b> 标签复制 API token，并开启 Read / Update / Insert content。</li>
            <li>在目标页面右上角 <b>··· → Connections</b>（或 Developer portal 的 Content access）添加这个连接。</li>
          </ol>
          <div style="margin-top:6px;color:var(--ink-3)">如果你看到的是旧版 Integrations 页面：New integration → Internal → 复制 Secret，同样可用。</div>
        </div>
        <div class="field-label" style="margin-top:16px">API Token <span class="optional">仅保存在本机</span></div>
        <div class="token-field">
          <input class="text-input setup-token" type="${setup.tokenVisible ? 'text' : 'password'}" spellcheck="false" autocomplete="off" placeholder="secret_… 或 ntn_…" value="${escapeAttr(setup.token)}" />
          <button class="token-eye" data-action="toggle-token" aria-label="${setup.tokenVisible ? '隐藏 Token' : '显示 Token'}">${icon(setup.tokenVisible ? 'eyeOff' : 'eye', 15)}</button>
        </div>
        ${setup.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(setup.error)}</div></div>` : ''}
        <div class="setup-actions">
          <button class="btn-primary accent" data-action="verify-token" ${setup.checking ? 'disabled' : ''}>
            ${setup.checking ? '<span class="spinner"></span> 验证中…' : `验证并继续 ${icon('arrowRight', 14)}`}
          </button>
          <a class="setup-skip" href="${APP.docsUrl}" target="_blank" rel="noopener">查看官方文档</a>
        </div>
        <div class="settings-note" style="margin-top:14px">${icon('lock', 10)}<span>Token 仅存储于本机。</span></div>
      `;
    } else if (setup.step === 3) {
      const safeSetupDbName = escapeHTML(setup.databaseName || L('速记收件箱', 'Quick Capture'));
      body = `
        <button class="setup-back" data-action="setup-back">${icon('chevronLeft', 12)} 返回</button>
        <h1 class="setup-step-title">选择速记存放位置</h1>
        <p class="setup-step-copy">${L(`选一个已经共享给 Integration 的页面。我会在它下面创建一个「${safeSetupDbName}」数据库，每条速记都是独立的 Notion 页面。`, `Choose a page shared with your Integration. A “${safeSetupDbName}” database will be created inside it.`)}</p>
        <div class="page-search">
          <div class="search-field">
            ${icon('search', 15)}
            <input class="setup-page-search" type="search" placeholder="搜索已共享的页面…" value="${escapeAttr(setup.search)}" />
          </div>
        </div>
        <div class="page-list" id="nqc-setup-pages"></div>
        <div class="custom-page">
          <input class="text-input setup-custom-input" type="text" placeholder="${L('或粘贴页面链接 / ID', 'Or paste a page URL / ID')}" value="${escapeAttr(setup.customPageInput)}" spellcheck="false" />
          <button class="btn-secondary" data-action="use-custom-page">${L('使用', 'Use')}</button>
        </div>
        <div class="setup-custom-error" hidden></div>
        <div class="field-label" style="margin-top:16px">${L('速记库名称', 'Database name')} <span class="optional">${L('可修改', 'Editable')}</span></div>
        <input class="text-input setup-db-name" type="text" maxlength="60" value="${escapeAttr(setup.databaseName)}" />
        ${setup.selectedPage ? `
          <div class="setup-help" style="display:flex;align-items:center;gap:7px">
            ${icon('check', 12)}
            <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${L('将创建在：', 'Will be created in: ')}<b class="setup-selected-summary">${escapeHTML(setup.selectedPageTitle || titleOfPage(setup.selectedPage))}</b></span>
          </div>
        ` : ''}
        ${setup.error ? `<div class="inline-error">${icon('warning', 13)}<div>${escapeHTML(setup.error)}</div></div>` : ''}
        <div class="setup-actions">
          <button class="btn-primary accent" data-action="complete-setup" ${(!setup.selectedPage || setup.creating) ? 'disabled' : ''}>
            ${setup.creating ? `<span class="spinner"></span> ${L('创建中…', 'Creating…')}` : `${L('创建并连接', 'Create & connect')} ${icon('arrowRight', 14)}`}
          </button>
          <button class="setup-skip" data-action="setup-refresh-pages">${setup.pagesLoading ? L('刷新中…', 'Refreshing…') : '刷新页面列表'}</button>
        </div>
      `;
    }

    ui.setupCard.innerHTML = `${setupHeaderHTML()}${body ? `<div class="setup-body">${body}</div>` : ''}`;
    if (setup.step === 3 && !setup.success) {
      renderSetupPageList();
    }
    if (setup.step === 2 && !setup.checking) {
      setTimeout(() => {
        const input = ui.setupCard.querySelector('.setup-token');
        if (input && state.setup.open) input.focus({ preventScroll: true });
      }, 80);
    }
  }

  function renderSetupPageList() {
    const list = ui.setupCard?.querySelector('#nqc-setup-pages');
    if (!list) return;
    const setup = state.setup;

    if (setup.pagesLoading) {
      list.innerHTML = Array.from({ length: 3 }).map(() => `
        <div class="skeleton-row" style="padding:10px">
          <div class="skeleton skeleton-icon" style="width:24px;height:24px"></div>
          <div>
            <div class="skeleton skeleton-line wide"></div>
            <div class="skeleton skeleton-line mid" style="height:7px"></div>
          </div>
        </div>
      `).join('');
      return;
    }

    if (setup.pagesError) {
      list.innerHTML = `
        <div class="page-list-empty">
          ${escapeHTML(setup.pagesError)}<br />
          <button data-action="setup-refresh-pages" style="color:var(--accent-strong);margin-top:6px">重新加载</button>
        </div>
      `;
      return;
    }

    const query = setup.search.trim().toLowerCase();
    const pages = setup.pages.filter((page) => {
      if (!query) return true;
      const haystack = `${titleOfPage(page)} ${page.url || ''}`.toLowerCase();
      return haystack.includes(query);
    });

    if (!pages.length) {
      list.innerHTML = `
        <div class="page-list-empty">
          ${setup.pages.length ? '没有匹配的页面' : '还没有找到已共享的页面'}<br />
          <span style="opacity:.8">在 Notion 页面右上角 ··· → 连接，添加 Integration 后刷新。</span>
        </div>
      `;
      return;
    }

    list.innerHTML = pages.map((page) => {
      const selected = setup.selectedPage?.id === page.id;
      const emoji = page.icon?.type === 'emoji' ? page.icon.emoji : '📄';
      const title = titleOfPage(page) || '无标题页面';
      const edited = page.last_edited_time ? formatRelative(page.last_edited_time) : '';
      return `
        <button class="page-option${selected ? ' selected' : ''}" data-page-id="${escapeAttr(page.id)}">
          <span class="page-emoji">${escapeHTML(emoji)}</span>
          <span class="page-copy">
            <span class="page-name">${escapeHTML(title)}</span>
            <span class="page-meta">${edited ? `${L('最近编辑', 'Edited')} · ${escapeHTML(edited)}` : L('Notion 页面', 'Notion page')}</span>
          </span>
          <span class="page-check">${icon('check', 10)}</span>
        </button>
      `;
    }).join('');
  }

  function updateSetupSelectionUi() {
    const setup = state.setup;
    if (!ui.setupCard) return;
    for (const option of ui.setupCard.querySelectorAll('.page-option')) {
      option.classList.toggle('selected', option.dataset.pageId === setup.selectedPage?.id);
    }
    const create = ui.setupCard.querySelector('[data-action="complete-setup"]');
    if (create) create.disabled = !setup.selectedPage || setup.creating;
    const summary = ui.setupCard.querySelector('.setup-selected-summary');
    if (summary && setup.selectedPage) {
      summary.textContent = setup.selectedPageTitle || titleOfPage(setup.selectedPage);
    }
  }

  async function verifySetupToken() {
    const setup = state.setup;
    const token = setup.token.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      setup.error = L('请先粘贴 Notion Integration Token。', 'Paste your Notion Integration token first.');
      renderSetup();
      return;
    }
    setup.checking = true;
    setup.error = '';
    renderSetup();
    try {
      const api = new NotionAPI(token);
      const me = await api.me();
      state.api = api;
      setup.token = token;
      setup.botName = me.name || 'Notion Integration';
      setup.workspaceName = me.bot?.workspace_name || me.workspace_name || '';

      // Auto-recover database & Cloudflare Worker config from Notion (`⚙️ NCF 系统配置`) if not yet connected locally!
      if (!state.config.databaseId && typeof pullCFConfigFromNotion === 'function') {
        const recovered = await pullCFConfigFromNotion(token, { silent: true });
        if (recovered && state.config.databaseId) {
          setup.checking = false;
          setup.success = true;
          setup.error = '';
          renderSetup();
          updateConnectionUi();
          toast(L('🎉 已从 Notion 自动找回速记库与 Cloudflare Worker 配置！', 'Recovered database & Cloudflare Worker config from Notion!'), { type: 'success' });
          return;
        }
      }

      setup.step = 3;
      setup.checking = false;
      setup.selectedPage = null;
      setup.pages = [];
      setup.error = '';
      renderSetup();
      await loadSetupPages();
    } catch (error) {
      setup.checking = false;
      setup.error = error.message || L('Token 验证失败，请检查后重试。', 'Token verification failed.');
      renderSetup();
    }
  }

  async function loadSetupPages() {
    const setup = state.setup;
    if (!state.api) {
      setup.pagesError = L('请先验证 Token。', 'Verify your token first.');
      renderSetupPageList();
      return;
    }
    setup.pagesLoading = true;
    setup.pagesError = '';
    renderSetupPageList();
    try {
      const pages = [];
      const seenIds = new Set();
      let cursor = '';
      let pageNum = 0;
      while (pageNum < 4) {
        const response = await state.api.search('', {
          filter: { property: 'object', value: 'page' },
          pageSize: 100,
          startCursor: cursor || undefined
        });
        const batch = (response.results || [])
          .filter((page) => page.object === 'page' && !page.archived && !page.in_trash)
          .filter((page) => page.parent?.type !== 'database_id')
          .filter((page) => titleOfPage(page) !== APP.notionConfigTitle);
        for (const page of batch) {
          if (!seenIds.has(page.id)) {
            seenIds.add(page.id);
            pages.push(page);
          }
        }
        pageNum += 1;
        if (pages.length >= 20 || !response.has_more || !response.next_cursor) break;
        cursor = response.next_cursor;
      }
      setup.pages = pages;
      if (setup.selectedPage) {
        const fresh = pages.find((page) => page.id === setup.selectedPage.id);
        if (fresh) setup.selectedPage = fresh;
      }
      setup.pagesLoading = false;
      renderSetupPageList();
      updateSetupSelectionUi();
    } catch (error) {
      setup.pagesLoading = false;
      setup.pagesError = error.message || L('读取页面失败', 'Failed to load pages');
      renderSetupPageList();
    }
  }

  async function useCustomSetupPage() {
    const setup = state.setup;
    const input = ui.setupCard?.querySelector('.setup-custom-input');
    const raw = (input?.value || setup.customPageInput).trim();
    const id = normalizeNotionId(raw);
    const errorNode = ui.setupCard?.querySelector('.setup-custom-error');
    if (!id) {
      if (errorNode) {
        errorNode.hidden = false;
        errorNode.className = 'inline-error';
        errorNode.innerHTML = `${icon('warning', 13)}<div>${L('请粘贴有效的 Notion 页面链接或 ID。', 'Paste a valid Notion page URL or ID.')}</div>`;
      }
      return;
    }
    if (!state.api) {
      if (errorNode) {
        errorNode.hidden = false;
        errorNode.className = 'inline-error';
        errorNode.innerHTML = `${icon('warning', 13)}<div>${L('请先验证 Token。', 'Verify your token first.')}</div>`;
      }
      return;
    }
    try {
      const page = await state.api.retrievePage(id);
      if (page.object !== 'page') throw new Error(L('这个对象不是页面。', 'This object is not a Notion page.'));
      setup.selectedPage = page;
      setup.selectedPageTitle = titleOfPage(page) || 'Notion 页面';
      setup.customPageInput = raw;
      if (!setup.pages.some((item) => item.id === page.id)) setup.pages.unshift(page);
      if (errorNode) errorNode.hidden = true;
      renderSetup();
    } catch (error) {
      if (errorNode) {
        errorNode.hidden = false;
        errorNode.className = 'inline-error';
        errorNode.innerHTML = `${icon('warning', 13)}<div>${escapeHTML(error.message || L('无法读取这个页面', 'Cannot access this page'))}</div>`;
      }
    }
  }

  async function completeSetup() {
    const setup = state.setup;
    if (!setup.selectedPage) {
      setup.error = L('请选择一个页面作为速记库的位置。', 'Select a page for your capture database.');
      renderSetup();
      return;
    }
    if (!setup.token) {
      setup.step = 2;
      setup.error = L('请先连接 Notion Token。', 'Connect your Notion token first.');
      renderSetup();
      return;
    }
    const name = (setup.databaseName || '速记收件箱').trim() || '速记收件箱';
    setup.creating = true;
    setup.error = '';
    renderSetup();
    try {
      const api = new NotionAPI(setup.token);
      const database = await api.createDatabase(setup.selectedPage.id, name, DATABASE_PROPERTIES);
      const completeDatabase = await api.retrieveDatabase(database.id);
      const schema = resolveSchema(completeDatabase);
      if (!schema.complete) {
        throw new Error(L('速记库创建成功，但属性不完整。请在 Notion 中删除后重试。', 'Database created with incomplete properties. Delete it in Notion and try again.'));
      }
      const parentTitle = setup.selectedPageTitle || titleOfPage(setup.selectedPage) || 'Notion 页面';
      const targets = (Array.isArray(state.config.saveTargets) ? state.config.saveTargets : []).filter((item) => item.databaseId !== database.id);
      targets.unshift({ databaseId: database.id, name, databaseTitle: name });
      saveConfig({
        token: setup.token,
        parentPageId: setup.selectedPage.id,
        parentPageTitle: parentTitle,
        databaseId: database.id,
        databaseTitle: name,
        databaseUrl: database.url || completeDatabase.url || '',
        workspaceName: setup.workspaceName || '',
        botName: setup.botName || '',
        welcomeDismissed: true,
        connectedAt: new Date().toISOString(),
        saveTargets: targets.slice(0, 20)
      });
      state.api = api;
      state.database = completeDatabase;
      state.schema = schema;
      state.ready = true;
      state.connecting = false;
      state.records = [];
      state.recordsLoaded = false;
      state.recordsError = '';
      saveCache({ records: [], fetchedAt: 0, databaseId: database.id });
      setup.creating = false;
      setup.success = true;
      setup.error = '';
      renderSetup();
      updateConnectionUi();
      renderRecords();
      if (typeof cfWorkerReady === 'function' && cfWorkerReady() && typeof syncCFConfigToNotion === 'function') {
        syncCFConfigToNotion({ silent: true });
      }
    } catch (error) {
      setup.creating = false;
      setup.error = error.message || L('创建速记库失败，请稍后重试。', 'Failed to create database.');
      renderSetup();
    }
  }

  async function finishSetup() {
    closeSetup();
    closeSubView();
    updateConnectionUi();
    openPanel('capture');
    toast(L('已连接 · 开始记录你的第一个想法', 'Connected · Capture your first thought'), { type: 'success' });
  }
