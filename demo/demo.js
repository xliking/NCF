/* Local demo harness for notion-quick-capture.user.js.
   It mocks the tiny slice of the Notion API that the userscript uses, so the
   complete interface can be reviewed without a token. */
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const showConnection = !params.has('setup');
  const now = Date.now();
  const DB_ID = '11111111-1111-4111-8111-111111111111';
  const PARENT_ID = '22222222-2222-4222-8222-222222222222';

  const tx = (content) => [{ type: 'text', text: { content } }];

  const dbProperties = {
    '标题': { id: 'title', name: '标题', type: 'title', title: {} },
    '内容': { id: 'content', name: '内容', type: 'rich_text', rich_text: {} },
    '类型': { id: 'type', name: '类型', type: 'select', select: { options: [] } },
    '链接': { id: 'link', name: '链接', type: 'url', url: {} },
    '来源': { id: 'source', name: '来源', type: 'rich_text', rich_text: {} },
    '创建时间': { id: 'created', name: '创建时间', type: 'created_time', created_time: {} },
    '完成': { id: 'done', name: '完成', type: 'checkbox', checkbox: {} },
    '语言': { id: 'language', name: '语言', type: 'select', select: { options: [] } }
  };

  const database = {
    object: 'database',
    id: DB_ID,
    url: 'https://www.notion.so/11111111111141118111111111111111',
    title: tx('速记收件箱'),
    icon: { type: 'emoji', emoji: '⚡️' },
    properties: dbProperties,
    parent: { type: 'page_id', page_id: PARENT_ID },
    created_time: new Date(now - 86400000 * 40).toISOString(),
    last_edited_time: new Date(now - 60000).toISOString()
  };

  const state = {
    records: [],
    blocks: new Map(),
    parentPages: []
  };

  function blockForType(typeLabel, content, id) {
    const map = {
      '文本': 'paragraph',
      '标题 1': 'heading_1',
      '标题 2': 'heading_2',
      '标题 3': 'heading_3',
      '无序列表': 'bulleted_list_item',
      '有序列表': 'numbered_list_item',
      '待办事项': 'to_do',
      '折叠列表': 'toggle',
      '引用': 'quote',
      '标注': 'callout',
      '分隔线': 'divider',
      '代码': 'code',
      '公式': 'equation',
      '表格': 'table',
      '目录': 'table_of_contents',
      '链接到页面': 'link_to_page',
      '图片': 'image',
      '书签': 'bookmark',
      '嵌入': 'embed',
      '视频': 'video',
      '音频': 'audio',
      '文件': 'file',
      'PDF': 'pdf'
    };
    const type = map[typeLabel] || 'paragraph';
    const base = { object: 'block', id: id || `block-${Math.random().toString(36).slice(2, 9)}`, type };
    if (type === 'divider') return Object.assign(base, { divider: {} });
    if (type === 'table_of_contents') return Object.assign(base, { table_of_contents: {} });
    if (type === 'equation') return Object.assign(base, { equation: { expression: content } });
    if (type === 'code') return Object.assign(base, { code: { rich_text: tx(content), language: 'javascript', caption: [] } });
    if (type === 'to_do') return Object.assign(base, { to_do: { rich_text: tx(content), checked: false } });
    if (type === 'callout') return Object.assign(base, { callout: { rich_text: tx(content), icon: { type: 'emoji', emoji: '💡' }, color: 'gray_background' } });
    if (type === 'quote') return Object.assign(base, { quote: { rich_text: tx(content) } });
    if (type === 'bookmark') return Object.assign(base, { bookmark: { url: content.split('\n')[0], caption: [] } });
    if (type === 'image') return Object.assign(base, { image: { type: 'external', external: { url: content.split('\n')[0] }, caption: [] } });
    return Object.assign(base, { [type]: { rich_text: tx(content) } });
  }

  function makeRecord(config) {
    const createdAt = new Date(now - config.minutesAgo * 60000).toISOString();
    const id = config.id;
    const page = {
      object: 'page',
      id,
      created_time: createdAt,
      last_edited_time: createdAt,
      archived: false,
      url: `https://www.notion.so/${id.replace(/-/g, '')}`,
      icon: { type: 'emoji', emoji: config.emoji },
      parent: { type: 'database_id', database_id: DB_ID },
      properties: {
        '标题': { id: 'title', type: 'title', title: tx(config.title) },
        '内容': { id: 'content', type: 'rich_text', rich_text: tx(config.content) },
        '类型': { id: 'type', type: 'select', select: { name: config.type } },
        '链接': { id: 'link', type: 'url', url: config.url || null },
        '来源': { id: 'source', type: 'rich_text', rich_text: tx(config.source || '') },
        '创建时间': { id: 'created', type: 'created_time', created_time: createdAt },
        '完成': { id: 'done', type: 'checkbox', checkbox: Boolean(config.checked) },
        '语言': { id: 'language', type: 'select', select: { name: config.language || 'plain text' } }
      }
    };
    state.records.push(page);
    state.blocks.set(id, [blockForType(config.type, config.content, `${id}-b1`)]);
    return page;
  }

  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    title: '工具的价值，不在于它替你思考',
    type: '引用',
    emoji: '💬',
    minutesAgo: 3,
    source: 'Marginalia · 把慢下来的想法留在手边',
    url: 'http://127.0.0.1:8765/demo/',
    content: '“工具的价值，不在于它替你思考，而在于它不打断你的思考。”\n\n读到这句时，立刻想到了速记面板应该有的样子：轻、快、不抢注意力。'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    title: '发布前检查清单',
    type: '待办事项',
    emoji: '✅',
    checked: true,
    minutesAgo: 38,
    source: 'Notion 速记 · 产品计划',
    content: '检查暗色模式对比度\n跑一遍移动端布局\n补充第一次使用引导\n更新 README 截图'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    title: '先投影落点，再用弹簧接住速度',
    type: '代码',
    emoji: '💻',
    minutesAgo: 128,
    source: 'Apple Design · Fluid Interfaces',
    language: 'javascript',
    content: 'const project = (v, d = 0.998) =>\n  (v / 1000) * d / (1 - d);\n\n// 先投影出落点，再用当前速度接住\nconst target = nearestSnap(current + project(velocity));'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    title: '书签 · The Design of Everyday Things',
    type: '书签',
    emoji: '🔖',
    minutesAgo: 315,
    source: 'Nielsen Norman Group',
    url: 'https://www.nngroup.com/articles/design-of-everyday-things/',
    content: 'https://www.nngroup.com/articles/design-of-everyday-things/\nDon Norman 关于 affordance 与 signifier 的经典讨论。'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
    title: '灵感：速记面板应该是一个轻量收件箱',
    type: '标注',
    emoji: '💡',
    minutesAgo: 1440,
    source: '自己的草稿',
    content: '速记面板不只是输入框。它应该能快速回看、编辑、删除，还要保留来源和类型。不要做成另一个需要维护的笔记应用。'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
    title: '版本 | 状态 | 负责人',
    type: '表格',
    emoji: '🧮',
    minutesAgo: 1620,
    source: 'Notion 速记 · 里程碑',
    content: '版本 | 状态 | 负责人\nv0.9 | 内测 | 林一\nv1.0 | 待发布 | 团队'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
    title: '下次评审先问：这个功能让用户少做哪一步？',
    type: '文本',
    emoji: '📝',
    minutesAgo: 2880,
    source: '产品复盘',
    content: '下次做产品评审时，先问：这个功能会让用户少做哪一步？如果答案是「没有」，那它可能只是增加了功能，而没有减少摩擦。'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
    title: '图片 · 书桌与便签',
    type: '图片',
    emoji: '🖼️',
    minutesAgo: 7200,
    source: 'Are.na',
    content: 'https://images.unsplash.com/photo-1512314889357-e157c22f938d\n一张有纸张、铅笔和自然光的书桌。'
  });

  state.records.sort((a, b) => new Date(b.created_time) - new Date(a.created_time));
  if (params.has('empty')) state.records = [];

  function parentPage(id, title, emoji, parentType = 'workspace') {
    return {
      object: 'page',
      id,
      created_time: new Date(now - 86400000 * 20).toISOString(),
      last_edited_time: new Date(now - 3600000).toISOString(),
      archived: false,
      url: `https://www.notion.so/${id.replace(/-/g, '')}`,
      icon: { type: 'emoji', emoji },
      parent: parentType === 'workspace'
        ? { type: 'workspace', workspace: true }
        : { type: 'page_id', page_id: PARENT_ID },
      properties: {
        'title': { id: 'title', type: 'title', title: tx(title) }
      }
    };
  }

  state.parentPages = [
    parentPage(PARENT_ID, '阅读与灵感', '📚'),
    parentPage('33333333-3333-4333-8333-333333333333', '产品工作台', '🛠️'),
    parentPage('44444444-4444-4444-8444-444444444444', '个人知识库', '🌿'),
    parentPage('55555555-5555-4555-8555-555555555555', '写作素材', '✍️', 'page')
  ];

  const initialOrbPosition = (() => {
    const raw = params.get('orb');
    if (!raw) return null;
    if (raw === 'left' || raw === 'right') return { side: raw, x: null, y: 400 };
    const [side, y] = raw.split(':');
    if (side === 'left' || side === 'right') {
      const value = Number(y);
      return { side, x: null, y: Number.isFinite(value) ? value : 400 };
    }
    const [x, yValue] = raw.split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(yValue)) return { side: null, x, y: yValue };
    return null;
  })();

  const aiEnabled = params.get('ai') !== 'off';
  const aiFails = params.get('ai') === 'fail';
  const youdaoEnabled = params.get('youdao') === '1' || params.get('youdao') === 'fail';
  const youdaoFails = params.get('youdao') === 'fail';
  const demoAI = {
    translate: {
      baseUrl: aiEnabled ? 'https://api.demo.local/v1' : '',
      apiKey: aiEnabled ? 'sk-demo-translate' : '',
      model: aiEnabled ? (aiFails ? 'fail-model' : 'demo-translate') : '',
      temperature: 0.2,
      target: 'auto',
      priority: params.get('priority') === 'youdao' ? 'youdao' : 'model',
      youdaoAppKey: youdaoEnabled ? 'demo-youdao-app' : '',
      youdaoAppSecret: youdaoEnabled ? 'demo-youdao-secret' : ''
    },
    general: {
      baseUrl: aiEnabled ? 'https://api.demo.local/v1' : '',
      apiKey: aiEnabled ? 'sk-demo-chat' : '',
      model: aiEnabled ? (aiFails ? 'fail-model' : 'demo-chat') : '',
      temperature: 0.7,
      systemPrompt: ''
    }
  };

  const config = Object.assign({
    version: 1,
    token: showConnection ? 'ntn_demo_token' : (params.get('setup') === '2' ? 'ntn_demo_token' : ''),
    parentPageId: showConnection ? PARENT_ID : '',
    parentPageTitle: showConnection ? '阅读与灵感' : '',
    databaseId: showConnection ? DB_ID : '',
    databaseTitle: showConnection ? '速记收件箱' : '速记收件箱',
    databaseUrl: showConnection ? database.url : '',
    workspaceName: showConnection ? '林一的 Notion' : '',
    botName: showConnection ? 'Notion 速记 Demo' : '',
    theme: params.get('theme') === 'dark' ? 'dark' : 'auto',
    language: params.get('lang') === 'en' ? 'en' : 'zh',
    showOrb: true,
    selectionPopup: true,
    welcomeDismissed: showConnection,
    connectedAt: showConnection ? new Date(now - 86400000 * 3).toISOString() : '',
    lastUsedType: 'paragraph',
    orbPosition: initialOrbPosition,
    ai: demoAI
  });

  const browserStore = {};

  window.GM_setClipboard = function (text) {
    window.__NQC_CLIPBOARD__ = String(text || '');
  };

  window.GM_getValue = function (key, fallback) {
    if (key === 'nqc.config.v1') {
      return Object.prototype.hasOwnProperty.call(browserStore, key) ? browserStore[key] : JSON.stringify(config);
    }
    if (key === 'nqc.cache.v1') return JSON.stringify({ records: [], fetchedAt: 0 });
    return Object.prototype.hasOwnProperty.call(browserStore, key) ? browserStore[key] : fallback;
  };
  window.GM_setValue = function (key, value) {
    browserStore[key] = value;
    if (key === 'nqc.config.v1') {
      try {
        Object.assign(config, JSON.parse(value));
      } catch (_) {}
    }
  };
  window.GM_deleteValue = function (key) {
    delete browserStore[key];
  };
  window.GM_openInTab = function () {};
  window.GM_info = { script: { version: '1.0.14-demo' } };

  const mockDelay = params.has('slow') ? 2500 : 160;

  function responseOptions(options, status, data) {
    setTimeout(() => {
      options.onload?.({
        status,
        responseHeaders: 'content-type: application/json\r\n',
        responseText: JSON.stringify(data),
        finalUrl: options.url
      });
    }, mockDelay);
  }

  function bodyOf(options) {
    if (!options.data) return {};
    try {
      return JSON.parse(options.data);
    } catch (_) {
      return {};
    }
  }

  function makePage(body) {
    const nowIso = new Date().toISOString();
    const id = `bbbbbbbb-bbbb-4bbb-8bbb-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`;
    const page = {
      object: 'page',
      id,
      created_time: nowIso,
      last_edited_time: nowIso,
      archived: false,
      url: `https://www.notion.so/${id.replace(/-/g, '')}`,
      icon: body.icon || { type: 'emoji', emoji: '📝' },
      parent: body.parent,
      properties: body.properties || {}
    };
    if (body.parent?.database_id) {
      state.records.unshift(page);
      const children = Array.isArray(body.children) && body.children.length
        ? body.children
        : [blockForType('文本', 'Demo 内容')];
      state.blocks.set(page.id, children.map((child, index) => Object.assign({}, child, { id: `${id}-b${index + 1}` })));
    } else {
      state.parentPages.unshift(page);
    }
    return page;
  }

  window.GM_xmlhttpRequest = function (options) {
    const url = new URL(options.url, location.href);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const body = bodyOf(options);

    if (method === 'POST' && url.hostname === 'openapi.youdao.com' && path === '/api') {
      const form = new URLSearchParams(String(options.data || ''));
      const q = form.get('q') || '';
      if (youdaoFails) {
        responseOptions(options, 200, { errorCode: '202', query: q });
        return;
      }
      if (!form.get('appKey') || !form.get('sign') || form.get('signType') !== 'v3' || !form.get('salt') || !form.get('curtime')) {
        responseOptions(options, 200, { errorCode: '101', query: q });
        return;
      }
      const translation = String(q).trim().toLowerCase() === 'hello'
        ? '你好'
        : (/[\u3400-\u9fff]/.test(q)
          ? 'The value of a tool is not that it thinks for you, but that it does not interrupt your thinking.'
          : '工具的价值，不在于它替你思考，而在于它不打断你的思考。');
      responseOptions(options, 200, {
        errorCode: '0',
        query: q,
        translation: [translation],
        l: /[\u3400-\u9fff]/.test(q) ? 'zh-CHS2en' : 'en2zh-CHS'
      });
      return;
    }

    if (method === 'POST' && /\/chat\/completions$/.test(path)) {
      if (body.model === 'fail-model') {
        responseOptions(options, 401, { error: { message: 'Invalid API key', type: 'authentication_error' } });
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system = String(messages[0]?.content || '');
      const last = String(messages[messages.length - 1]?.content || '');
      let content;
      if (/connection test/i.test(system)) {
        content = 'OK';
      } else if (/professional translator/i.test(system)) {
        content = String(last).trim().toLowerCase() === 'hello'
          ? '你好'
          : (/[\u3400-\u9fff]/.test(last)
            ? 'The value of a tool is not that it thinks for you, but that it does not interrupt your thinking.\n\nThis line immediately made me think about what a quick-capture panel should feel like: light, fast, and never demanding attention.'
            : '工具的价值，不在于它替你思考，而在于它不打断你的思考。\n\n这句话让我立刻想到速记面板该有的样子：轻、快、不抢注意力。');
      } else {
        content = `关于「${last.slice(0, 40)}」，我的理解是：\n\n- **核心判断**：真正有用的速记工具，应该把“记录”这一步压缩到几乎无感。\n- **值得注意**：如果入口需要解释，它就不够轻。\n\n> 这是 Demo 模式下的模拟回答，正式使用时由你配置的模型生成。\n\n\`\`\`js\nconst capture = (idea) => save(idea, { source: location.href });\n\`\`\``;
      }
      responseOptions(options, 200, {
        id: 'chatcmpl-demo',
        object: 'chat.completion',
        model: body.model || 'demo-chat',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
      });
      return;
    }

    if (method === 'GET' && path === '/v1/users/me') {
      responseOptions(options, 200, {
        object: 'bot',
        id: 'bot-demo',
        name: 'Notion 速记 Demo',
        bot: { owner: { type: 'workspace', workspace: true }, workspace_name: '林一的 Notion' }
      });
      return;
    }

    if (method === 'GET' && path.startsWith('/v1/databases/') && path.split('/').length === 4) {
      const id = path.split('/').pop();
      responseOptions(options, 200, Object.assign({}, database, {
        id,
        properties: database.properties
      }));
      return;
    }

    if (method === 'POST' && path === `/v1/databases/${DB_ID}/query`) {
      responseOptions(options, 200, {
        object: 'list',
        results: state.records.filter((page) => !page.archived),
        next_cursor: null,
        has_more: false
      });
      return;
    }

    if (method === 'POST' && path === '/v1/pages') {
      responseOptions(options, 200, makePage(body));
      return;
    }

    const pageMatch = path.match(/^\/v1\/pages\/([^/]+)$/);
    if (pageMatch && method === 'GET') {
      const page = state.records.concat(state.parentPages).find((item) => item.id === pageMatch[1]);
      responseOptions(options, page ? 200 : 404, page || { object: 'error', code: 'object_not_found', message: 'Not found' });
      return;
    }

    if (pageMatch && method === 'PATCH') {
      const page = state.records.concat(state.parentPages).find((item) => item.id === pageMatch[1]);
      if (!page) {
        responseOptions(options, 404, { object: 'error', code: 'object_not_found', message: 'Not found' });
        return;
      }
      if (body.archived) page.archived = true;
      if (body.properties) page.properties = body.properties;
      page.last_edited_time = new Date().toISOString();
      responseOptions(options, 200, page);
      return;
    }

    const blockMatch = path.match(/^\/v1\/blocks\/([^/]+)(\/children)?$/);
    if (blockMatch) {
      const blockId = blockMatch[1];
      const childrenMatch = Boolean(blockMatch[2]);
      if (method === 'GET' && childrenMatch) {
        const parentRecord = state.records.find((item) => item.id === blockId);
        const blocks = parentRecord ? state.blocks.get(blockId) || [] : [];
        responseOptions(options, 200, {
          object: 'list',
          results: blocks.filter((block) => !block.archived),
          next_cursor: null,
          has_more: false
        });
        return;
      }
      if (method === 'PATCH' && childrenMatch) {
        const newBlocks = (body.children || []).map((block, index) => Object.assign({}, block, {
          id: `new-block-${Date.now()}-${index}`
        }));
        const existing = state.blocks.get(blockId) || [];
        state.blocks.set(blockId, existing.concat(newBlocks));
        responseOptions(options, 200, {
          object: 'list',
          results: newBlocks,
          next_cursor: null,
          has_more: false
        });
        return;
      }
      if (method === 'PATCH') {
        const record = state.records.find((item) => (state.blocks.get(item.id) || []).some((block) => block.id === blockId));
        if (record) {
          const blocks = state.blocks.get(record.id) || [];
          state.blocks.set(record.id, blocks.map((block) => block.id === blockId ? Object.assign({}, block, body) : block));
        }
        responseOptions(options, 200, { object: 'block', id: blockId });
        return;
      }
      if (method === 'DELETE') {
        for (const [pageId, blocks] of state.blocks.entries()) {
          state.blocks.set(pageId, blocks.map((block) => block.id === blockId ? Object.assign({}, block, { archived: true }) : block));
        }
        responseOptions(options, 200, { object: 'block', id: blockId, archived: true });
        return;
      }
    }

    if (method === 'POST' && path === '/v1/search') {
      responseOptions(options, 200, {
        object: 'list',
        results: state.parentPages,
        next_cursor: null,
        has_more: false
      });
      return;
    }

    if (method === 'POST' && path === '/v1/databases') {
      responseOptions(options, 200, Object.assign({}, database, {
        id: '99999999-9999-4999-8999-999999999999',
        title: body.title || database.title,
        properties: body.properties || database.properties
      }));
      return;
    }

    responseOptions(options, 404, {
      object: 'error',
      code: 'object_not_found',
      message: `Demo mock does not handle ${method} ${path}`
    });
  };
})();
