/* Local demo harness for notion-quick-capture.user.js.
   It mocks the Notion API, OpenAI-compatible streaming/non-streaming chat,
   and Youdao NMT endpoints so every v1.0.20 feature works offline. */
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const showConnection = !params.has('setup');
  const legacySchema = params.get('legacy_schema') === '1';
  const now = Date.now();
  const DB_ID = '11111111-1111-4111-8111-111111111111';
  const DB2_ID = '66666666-6666-4666-8666-666666666666';
  const PARENT_ID = '22222222-2222-4222-8222-222222222222';

  const tx = (content) => [{ type: 'text', text: { content } }];

  const baseProperties = {
    '标题': { id: 'title', name: '标题', type: 'title', title: {} },
    '内容': { id: 'content', name: '内容', type: 'rich_text', rich_text: {} },
    '类型': { id: 'type', name: '类型', type: 'select', select: { options: [] } },
    '链接': { id: 'link', name: '链接', type: 'url', url: {} },
    '来源': { id: 'source', name: '来源', type: 'rich_text', rich_text: {} },
    '创建时间': { id: 'created', name: '创建时间', type: 'created_time', created_time: {} },
    '完成': { id: 'done', name: '完成', type: 'checkbox', checkbox: {} },
    '语言': { id: 'language', name: '语言', type: 'select', select: { options: [] } }
  };

  if (!legacySchema) {
    baseProperties['标签'] = { id: 'tags', name: '标签', type: 'multi_select', multi_select: { options: [] } };
    baseProperties['收藏'] = { id: 'favorite', name: '收藏', type: 'checkbox', checkbox: {} };
  }

  const databases = new Map([
    [DB_ID, {
      object: 'database',
      id: DB_ID,
      url: 'https://www.notion.so/11111111111141118111111111111111',
      title: tx('速记收件箱'),
      icon: { type: 'emoji', emoji: '⚡️' },
      properties: Object.assign({}, baseProperties),
      parent: { type: 'page_id', page_id: PARENT_ID },
      created_time: new Date(now - 86400000 * 40).toISOString(),
      last_edited_time: new Date(now - 60000).toISOString()
    }],
    [DB2_ID, {
      object: 'database',
      id: DB2_ID,
      url: 'https://www.notion.so/66666666666646668666666666666666',
      title: tx('稍后阅读与灵感'),
      icon: { type: 'emoji', emoji: '🌿' },
      properties: Object.assign({}, baseProperties),
      parent: { type: 'page_id', page_id: PARENT_ID },
      created_time: new Date(now - 86400000 * 20).toISOString(),
      last_edited_time: new Date(now - 120000).toISOString()
    }]
  ]);

  const state = {
    records: [],
    blocks: new Map(),
    parentPages: []
  };

  function blockForType(typeLabel, content, id, checked = false) {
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
    if (type === 'to_do') return Object.assign(base, { to_do: { rich_text: tx(content), checked: Boolean(checked) } });
    if (type === 'callout') return Object.assign(base, { callout: { rich_text: tx(content), icon: { type: 'emoji', emoji: '💡' }, color: 'gray_background' } });
    if (type === 'quote') return Object.assign(base, { quote: { rich_text: tx(content) } });
    if (type === 'bookmark') return Object.assign(base, { bookmark: { url: content.split('\n')[0], caption: [] } });
    if (type === 'image') return Object.assign(base, { image: { type: 'external', external: { url: content.split('\n')[0] }, caption: [] } });
    return Object.assign(base, { [type]: { rich_text: tx(content) } });
  }

  function makeRecord(config) {
    const createdAt = new Date(now - config.minutesAgo * 60000).toISOString();
    const id = config.id;
    const dbId = config.databaseId || DB_ID;
    const properties = {
      '标题': { id: 'title', type: 'title', title: tx(config.title) },
      '内容': { id: 'content', type: 'rich_text', rich_text: tx(config.content) },
      '类型': { id: 'type', type: 'select', select: { name: config.type } },
      '链接': { id: 'link', type: 'url', url: config.url || null },
      '来源': { id: 'source', type: 'rich_text', rich_text: tx(config.source || '') },
      '创建时间': { id: 'created', type: 'created_time', created_time: createdAt },
      '完成': { id: 'done', type: 'checkbox', checkbox: Boolean(config.checked) },
      '语言': { id: 'language', type: 'select', select: { name: config.language || 'plain text' } }
    };
    if (!legacySchema) {
      properties['标签'] = {
        id: 'tags',
        type: 'multi_select',
        multi_select: (config.tags || []).map((name) => ({ name }))
      };
      properties['收藏'] = {
        id: 'favorite',
        type: 'checkbox',
        checkbox: Boolean(config.favorite)
      };
    }
    const page = {
      object: 'page',
      id,
      created_time: createdAt,
      last_edited_time: createdAt,
      archived: false,
      url: `https://www.notion.so/${id.replace(/-/g, '')}`,
      icon: { type: 'emoji', emoji: config.emoji },
      parent: { type: 'database_id', database_id: dbId },
      properties
    };
    state.records.push(page);
    state.blocks.set(id, [blockForType(config.type, config.content, `${id}-b1`, config.checked)]);
    return page;
  }

  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    title: '工具的价值，不在于它替你思考',
    type: '引用',
    emoji: '💬',
    minutesAgo: 3,
    favorite: true,
    tags: ['设计', '阅读'],
    source: 'Marginalia · 把慢下来的想法留在手边',
    url: window.location.origin + window.location.pathname,
    content: '“工具的价值，不在于它替你思考，而在于它不打断你的思考。”\n\n读到这句时，立刻想到了速记面板应该有的样子：轻、快、不抢注意力。'
  });
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    title: '发布前检查清单',
    type: '待办事项',
    emoji: '✅',
    checked: false,
    tags: ['待办', '发布'],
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
    tags: ['动画'],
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
  makeRecord({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
    databaseId: DB2_ID,
    title: 'As We May Think · Vannevar Bush',
    type: '引用',
    emoji: '🌿',
    minutesAgo: 120,
    tags: ['Memex', '经典'],
    favorite: true,
    source: 'The Atlantic',
    url: 'https://www.theatlantic.com/magazine/archive/1945/07/as-we-may-think/303881/',
    content: 'A memex is a device in which an individual stores all his books, records, and communications, and which is mechanized so that it may be consulted with exceeding speed and flexibility.'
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

  const singleTarget = params.get('targets') === '1';
  const config = Object.assign({
    version: 1,
    token: showConnection ? 'ntn_demo_token' : (params.get('setup') === '2' ? 'ntn_demo_token' : ''),
    parentPageId: showConnection ? PARENT_ID : '',
    parentPageTitle: showConnection ? '阅读与灵感' : '',
    databaseId: showConnection ? DB_ID : '',
    databaseTitle: showConnection ? '速记收件箱' : '速记收件箱',
    databaseUrl: showConnection ? databases.get(DB_ID).url : '',
    workspaceName: showConnection ? '林一的 Notion' : '',
    botName: showConnection ? 'Notion 速记 Demo' : '',
    theme: params.get('theme') === 'dark' ? 'dark' : 'auto',
    language: params.get('lang') === 'en' ? 'en' : 'zh',
    showOrb: true,
    selectionPopup: true,
    richSelection: true,
    saveTargets: showConnection
      ? (singleTarget
          ? [{ databaseId: DB_ID, name: '速记收件箱', databaseTitle: '速记收件箱' }]
          : [
              { databaseId: DB_ID, name: '速记收件箱', databaseTitle: '速记收件箱' },
              { databaseId: DB2_ID, name: '稍后阅读与灵感', databaseTitle: '稍后阅读与灵感' }
            ])
      : [],
    welcomeDismissed: showConnection,
    connectedAt: showConnection ? new Date(now - 86400000 * 3).toISOString() : '',
    lastUsedType: 'paragraph',
    orbPosition: initialOrbPosition,
    ai: demoAI
  });

  const browserStore = {};
  const valueListeners = new Map();
  let listenerSeq = 0;

  window.GM_setClipboard = function (text) {
    window.__NQC_CLIPBOARD__ = String(text || '');
  };

  window.GM_getValue = function (key, fallback) {
    if (key === 'nqc.config.v1') {
      return Object.prototype.hasOwnProperty.call(browserStore, key) ? browserStore[key] : JSON.stringify(config);
    }
    if (key === 'nqc.cache.v1') {
      return Object.prototype.hasOwnProperty.call(browserStore, key)
        ? browserStore[key]
        : JSON.stringify({ records: [], fetchedAt: 0 });
    }
    return Object.prototype.hasOwnProperty.call(browserStore, key) ? browserStore[key] : fallback;
  };
  window.GM_setValue = function (key, value) {
    const oldVal = browserStore[key];
    browserStore[key] = value;
    if (key === 'nqc.config.v1') {
      try {
        Object.assign(config, JSON.parse(value));
      } catch (_) {}
    }
    const callbacks = valueListeners.get(key) || [];
    for (const cb of callbacks) {
      try { cb(key, oldVal, value, false); } catch (_) {}
    }
  };
  window.GM_addValueChangeListener = function (key, callback) {
    const list = valueListeners.get(key) || [];
    list.push(callback);
    valueListeners.set(key, list);
    return ++listenerSeq;
  };
  window.__NQC_SIMULATE_REMOTE_STORAGE__ = function (key, value) {
    const oldVal = browserStore[key];
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    browserStore[key] = serialized;
    const callbacks = valueListeners.get(key) || [];
    for (const cb of callbacks) {
      cb(key, oldVal, serialized, true);
    }
  };
  window.GM_deleteValue = function (key) {
    delete browserStore[key];
  };
  window.GM_openInTab = function (url) {
    window.__NQC_LAST_OPENED_URL__ = url;
  };
  window.GM_info = { script: { version: '1.0.20-demo' } };
  window.__NQC_MENUS__ = {};
  window.GM_registerMenuCommand = function (name, callback) {
    window.__NQC_MENUS__[name] = callback;
  };

  const mockDelay = params.has('slow') ? 2500 : 120;

  function responseOptions(options, status, data) {
    const timer = setTimeout(() => {
      options.onload?.({
        status,
        responseHeaders: 'content-type: application/json\r\n',
        responseText: JSON.stringify(data),
        finalUrl: options.url
      });
    }, mockDelay);
    return {
      abort() {
        clearTimeout(timer);
        options.onabort?.();
      }
    };
  }

  function bodyOf(options) {
    if (!options.data) return {};
    try {
      return JSON.parse(options.data);
    } catch (_) {
      return {};
    }
  }

  function normalizeMockBlock(child, id) {
    const copy = Object.assign({ object: 'block' }, child, { id });
    if (copy.type === 'image' && copy.image?.type === 'file_upload') {
      copy.image = {
        type: 'file',
        file: {
          url: 'https://images.unsplash.com/photo-1517842645767-c639042777db?auto=format&fit=crop&w=900&q=80',
          expiry_time: new Date(Date.now() + 3600000).toISOString()
        },
        caption: copy.image.caption || []
      };
    }
    return copy;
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
      state.blocks.set(page.id, children.map((child, index) => normalizeMockBlock(child, `${id}-b${index + 1}`)));
    } else {
      state.parentPages.unshift(page);
      if (Array.isArray(body.children) && body.children.length) {
        state.blocks.set(page.id, body.children.map((child, index) => normalizeMockBlock(child, `${id}-b${index + 1}`)));
      }
    }
    return page;
  }

  const mockCloud = {
    r2Objects: [],
    drops: [],
    syncSlots: new Map(),
    shares: new Map(),
    reminders: [],
    digestConfig: { enabled: false, pushTime: '08:30' },
    autoSettings: null,
    mailboxes: new Map(),
    forwarded: [],
    ankiNotes: []
  };

  const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (url, options) {
    if (String(url).startsWith('https://upload.demo.local/')) {
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    return nativeFetch ? nativeFetch(url, options) : Promise.reject(new Error('fetch unavailable'));
  };

  window.GM_xmlhttpRequest = function (options) {
    const url = new URL(options.url, location.href);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const body = bodyOf(options);

    // Mock CF Companion Worker (`cf.demo.local` and `nqc.mcxlike.com` public version check in tests)
    if (url.hostname === 'cf.demo.local' || url.hostname === 'nqc.mcxlike.com') {
      if (path === '/api/version' && method === 'GET') {
        const ver = mockCloud.remoteVersion || '1.1.5';
        return responseOptions(options, 200, {
          ok: true,
          hasRelease: true,
          version: ver,
          updatedAt: Date.now(),
          changelog: mockCloud.changelog || '新增多邮箱管理、HTML 邮件转译详情与在线版本管理',
          size: 768000,
          codeUrl: `https://${url.hostname}/code`,
          rawUrl: `https://${url.hostname}/script/raw.txt`,
          installUrl: `https://${url.hostname}/notion-quick-capture.user.js`
        });
      }
      if (path === '/script/raw.txt' && method === 'GET') {
        const timer = setTimeout(() => {
          options.onload?.({
            status: 200,
            responseText: `// ==UserScript==\n// @name NCF · Notion × Cloudflare 云端工作台\n// @version ${mockCloud.remoteVersion || '1.2.1'}\n// ==/UserScript==\nconsole.log('cloud latest');`
          });
        }, 20);
        return { abort: () => clearTimeout(timer) };
      }
      const auth = options.headers?.Authorization || options.headers?.authorization || '';
      if (path.startsWith('/api/') && !/^Bearer\s+\S+/.test(auth)) {
        return responseOptions(options, 401, { ok: false, error: 'Unauthorized' });
      }
      if (path === '/api/ping') {
        return responseOptions(options, 200, { ok: true, capabilities: { kv: true, r2: true, ai: true, rag: true, mailDomain: 'mail.demo.local' } });
      }
      if (path === '/api/r2/upload' && method === 'POST') {
        const rawName = decodeURIComponent(options.headers?.['X-NQC-Filename'] || 'demo.png');
        const key = `2026/11/${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`;
        const pubUrl = `https://cf.demo.local/r2/${key}`;
        const size = options.data?.size || options.data?.byteLength || 1024;
        const item = {
          key,
          name: rawName,
          size,
          contentType: 'image/png',
          uploadedAt: Date.now(),
          url: pubUrl,
          markdown: `![${rawName}](${pubUrl})`
        };
        mockCloud.r2Objects.unshift(item);
        return responseOptions(options, 200, Object.assign({ ok: true }, item));
      }
      if (path === '/api/r2/list' && method === 'GET') {
        return responseOptions(options, 200, { ok: true, items: mockCloud.r2Objects.slice() });
      }
      if (path === '/api/r2/item' && method === 'PATCH') {
        const target = mockCloud.r2Objects.find((x) => x.key === body.key);
        if (target && body.name) {
          target.name = body.name;
          target.markdown = `![${body.name}](${target.url})`;
        }
        return responseOptions(options, 200, { ok: true, key: body.key, name: body.name, markdown: target?.markdown || '' });
      }
      if (path === '/api/r2/item' && method === 'DELETE') {
        const delKey = url.searchParams.get('key') || '';
        mockCloud.r2Objects = mockCloud.r2Objects.filter((x) => x.key !== delKey);
        return responseOptions(options, 200, { ok: true, deleted: delKey });
      }
      if (path === '/api/drop/upload' && method === 'POST') {
        const dropId = Math.random().toString(36).slice(2, 10);
        const now = Date.now();
        let record;
        if (body && (body.kind === 'text' || typeof body.text === 'string')) {
          const ttlSec = Math.max(0, Number(body.ttlSeconds ?? 86400) || 0);
          record = {
            id: dropId,
            kind: 'text',
            name: String(body.title || body.text.split('\n')[0] || '文本快传').slice(0, 80),
            size: String(body.text || '').length,
            contentType: 'text/plain; charset=utf-8',
            createdAt: now,
            expiresAt: ttlSec > 0 ? now + ttlSec * 1000 : 0,
            burnAfterRead: Boolean(body.burnAfterRead),
            pageUrl: `https://cf.demo.local/d/${dropId}`,
            rawUrl: `https://cf.demo.local/d/${dropId}/raw`
          };
        } else {
          const rawName = decodeURIComponent(options.headers?.['X-NCF-Filename'] || 'file.zip');
          const ttlSec = Math.max(0, Number(options.headers?.['X-NCF-TTL'] ?? 86400) || 0);
          const burn = options.headers?.['X-NCF-Burn'] === '1';
          record = {
            id: dropId,
            kind: 'file',
            name: rawName,
            size: options.data?.size || options.data?.byteLength || 2048,
            contentType: options.headers?.['X-NCF-Content-Type'] || 'application/octet-stream',
            createdAt: now,
            expiresAt: ttlSec > 0 ? now + ttlSec * 1000 : 0,
            burnAfterRead: burn,
            pageUrl: `https://cf.demo.local/d/${dropId}`,
            rawUrl: `https://cf.demo.local/d/${dropId}/raw`
          };
        }
        mockCloud.drops.unshift(record);
        return responseOptions(options, 200, { ok: true, item: record });
      }
      if (path === '/api/drop/list' && method === 'GET') {
        return responseOptions(options, 200, { ok: true, items: mockCloud.drops.slice() });
      }
      if (path === '/api/drop/item' && method === 'DELETE') {
        const delId = url.searchParams.get('id') || '';
        mockCloud.drops = mockCloud.drops.filter((x) => x.id !== delId);
        return responseOptions(options, 200, { ok: true, deleted: delId });
      }
      if (path === '/api/mail/addresses' && method === 'GET') {
        const list = Array.from(mockCloud.mailboxes.entries()).map(([address, msgs]) => ({
          address,
          createdAt: Date.now(),
          count: msgs.length,
          latestSubject: msgs[0]?.subject || '',
          latestCode: msgs[0]?.code || '',
          latestAt: msgs[0]?.receivedAt || 0
        }));
        return responseOptions(options, 200, { ok: true, addresses: list });
      }
      if (path === '/api/mail/address' && method === 'POST') {
        const domain = body.domain || 'mail.demo.local';
        const addr = `${body.prefix || 'nqc-' + Math.random().toString(36).slice(2, 6)}@${domain}`.toLowerCase();
        mockCloud.mailboxes.set(addr, [
          {
            id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            to: addr,
            from: 'Acme Cloud <noreply@acme.dev>',
            subject: '您的登录验证码是 684920',
            text: '您好，您的安全验证码为 684920，请在 10 分钟内完成验证。',
            html: '<html><head><style>body{background:#000}</style><script>window.__XSS__=1</script></head><body><div class="card"><h2>安全登录确认</h2><p>您好，您的安全验证码为 <strong>684920</strong>，或点击 <a href="https://acme.dev/u/confirm-email/demo-token" onclick="evil()">立即激活账号</a>。</p></div></body></html>',
            isHtml: true,
            code: '684920',
            verifyUrl: 'https://acme.dev/u/confirm-email/demo-token',
            receivedAt: Date.now()
          }
        ]);
        return responseOptions(options, 200, { ok: true, address: addr });
      }
      if (path === '/api/mail/address' && method === 'DELETE') {
        const addr = (url.searchParams.get('address') || '').toLowerCase();
        mockCloud.mailboxes.delete(addr);
        return responseOptions(options, 200, { ok: true, addresses: [] });
      }
      if (path === '/api/mail/latest' && method === 'GET') {
        const addr = (url.searchParams.get('address') || '').toLowerCase();
        const since = Number(url.searchParams.get('since') || 0);
        const list = mockCloud.mailboxes.get(addr) || [];
        const filtered = since > 0 ? list.filter((m) => Number(m.receivedAt || 0) > since) : list;
        const latest = filtered[0] || null;
        return responseOptions(options, 200, {
          ok: true,
          address: addr,
          hasMail: Boolean(latest),
          code: latest?.code || '',
          verifyUrl: latest?.verifyUrl || '',
          message: latest
        });
      }
      if (path === '/api/mail/messages' && method === 'GET') {
        const addr = (url.searchParams.get('address') || '').toLowerCase();
        return responseOptions(options, 200, { ok: true, address: addr, messages: mockCloud.mailboxes.get(addr) || [] });
      }
      if (path === '/api/mail/messages' && method === 'DELETE') {
        const addr = (url.searchParams.get('address') || '').toLowerCase();
        const msgId = url.searchParams.get('id') || '';
        if (msgId) {
          const next = (mockCloud.mailboxes.get(addr) || []).filter((m) => m.id !== msgId);
          mockCloud.mailboxes.set(addr, next);
          return responseOptions(options, 200, { ok: true, messages: next });
        }
        mockCloud.mailboxes.set(addr, []);
        return responseOptions(options, 200, { ok: true, messages: [] });
      }
      if (path === '/api/reminders' && method === 'GET') {
        return responseOptions(options, 200, { ok: true, reminders: mockCloud.reminders });
      }
      if (path === '/api/reminders' && method === 'POST') {
        const ch = body.channels || {};
        const targetChannels = [ch.feishuEnabled && '飞书', ch.wecomEnabled && '企业微信', ch.emailEnabled && '邮件'].filter(Boolean);
        const rem = Object.assign({ id: `rem-${Date.now()}`, targetChannels }, body);
        if (!body.immediate) mockCloud.reminders.push(rem);
        return responseOptions(options, 200, { ok: true, reminder: rem, targetChannels });
      }
      const remDel = path.match(/^\/api\/reminders\/([^/]+)$/);
      if (remDel && method === 'DELETE') {
        mockCloud.reminders = mockCloud.reminders.filter((r) => r.id !== remDel[1]);
        return responseOptions(options, 200, { ok: true, reminders: mockCloud.reminders });
      }
      if (path === '/api/notify/test' && method === 'POST') {
        const ch = body.channels || {};
        const sent = [ch.feishuEnabled && 'feishu', ch.wecomEnabled && 'wecom', ch.emailEnabled && 'email'].filter(Boolean);
        return responseOptions(options, 200, { ok: true, sent });
      }
      if (path === '/api/digest/config' && method === 'PUT') {
        mockCloud.digestConfig = Object.assign({}, mockCloud.digestConfig, body);
        return responseOptions(options, 200, { ok: true, enabled: Boolean(mockCloud.digestConfig.enabled), pushTime: mockCloud.digestConfig.pushTime });
      }
      if (path === '/api/digest/run' && method === 'POST') {
        return responseOptions(options, 200, { ok: true, skipped: false, sent: ['feishu', 'email'], recentCount: 2, randomCount: 3 });
      }
      if (path === '/api/settings') {
        if (method === 'GET') {
          if (!mockCloud.autoSettings) {
            return responseOptions(options, 200, { ok: true, hasSettings: false, settings: null });
          }
          return responseOptions(options, 200, { ok: true, hasSettings: true, settings: mockCloud.autoSettings });
        }
        if (method === 'PUT' || method === 'POST') {
          const updatedAt = Number(body.updatedAt) || Date.now();
          if (body.encrypted && body.envelope) {
            mockCloud.autoSettings = {
              version: 2,
              encrypted: true,
              updatedAt,
              envelope: body.envelope
            };
          } else {
            mockCloud.autoSettings = {
              version: 1,
              updatedAt,
              config: body.config || {},
              pageStore: body.pageStore || {},
              meta: body.meta || {}
            };
          }
          return responseOptions(options, 200, { ok: true, updatedAt, encrypted: Boolean(body.encrypted) });
        }
      }
      if (path === '/api/rag/sync' && method === 'POST') {
        if (!mockCloud.ragDocs) mockCloud.ragDocs = new Map();
        for (const pid of (body.pruneIds || [])) mockCloud.ragDocs.delete(pid);
        let indexed = 0;
        for (const it of (body.items || [])) {
          if (it?.id) {
            mockCloud.ragDocs.set(it.id, it);
            indexed += 1;
          }
        }
        return responseOptions(options, 200, { ok: true, indexed, total: mockCloud.ragDocs.size });
      }
      if (path === '/api/rag/query' && method === 'POST') {
        const q = String(body.query || '').toLowerCase();
        const matches = [];
        if (mockCloud.ragDocs) {
          for (const [id, doc] of mockCloud.ragDocs.entries()) {
            const hay = `${doc.title || ''} ${(doc.tags || []).join(' ')} ${doc.content || ''}`.toLowerCase();
            // Simulate semantic similarity (including conceptual synonyms for demo tests)
            let score = 0;
            const words = q.match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2}/g) || [];
            for (const w of words) {
              if (hay.includes(w)) score += 0.25;
            }
            if (/部署|上线|边缘|serverless/.test(q) && /cloudflare|worker|边缘/.test(hay)) score += 0.65;
            if (/缓存|内存|泄露/.test(q) && /lru|blob|revoke/.test(hay)) score += 0.65;
            if (score > 0.2) matches.push({ id, score: Math.min(0.99, score), title: doc.title || '' });
          }
        }
        matches.sort((a, b) => b.score - a.score);
        return responseOptions(options, 200, { ok: true, matches: matches.slice(0, Number(body.topK) || 8) });
      }
      const syncSlotMatch = path.match(/^\/api\/sync\/([^/]+)$/);
      if (syncSlotMatch) {
        if (method === 'PUT') {
          mockCloud.syncSlots.set(syncSlotMatch[1], body);
          return responseOptions(options, 200, { ok: true, updatedAt: Date.now() });
        }
        if (method === 'GET') {
          const stored = mockCloud.syncSlots.get(syncSlotMatch[1]);
          if (!stored) return responseOptions(options, 404, { ok: false, error: 'Slot empty' });
          return responseOptions(options, 200, { ok: true, payload: stored });
        }
      }
      if (path === '/api/share' && method === 'GET') {
        const rid = url.searchParams.get('recordId') || '';
        const list = [];
        for (const [id, data] of mockCloud.shares.entries()) {
          if (data.recordId === rid) {
            list.push({ id, url: `https://cf.demo.local/s/${id}`, createdAt: Date.now(), burnAfterRead: Boolean(data.burnAfterRead) });
          }
        }
        return responseOptions(options, 200, { ok: true, recordId: rid, shares: list });
      }
      if (path === '/api/share' && method === 'DELETE') {
        const sid = url.searchParams.get('id') || body.id || '';
        const rid = url.searchParams.get('recordId') || body.recordId || '';
        let deletedCount = 0;
        if (sid && mockCloud.shares.has(sid)) {
          mockCloud.shares.delete(sid);
          deletedCount += 1;
        }
        if (rid) {
          for (const [id, data] of Array.from(mockCloud.shares.entries())) {
            if (data.recordId === rid) {
              mockCloud.shares.delete(id);
              deletedCount += 1;
            }
          }
        }
        return responseOptions(options, 200, { ok: true, deletedCount });
      }
      if (path === '/api/share' && method === 'POST') {
        const id = `sh${Date.now().toString(36)}`;
        mockCloud.shares.set(id, body);
        return responseOptions(options, 200, { ok: true, id, recordId: body.recordId || '', url: `https://cf.demo.local/s/${id}`, burnAfterRead: Boolean(body.burnAfterRead) });
      }
    }

    // Mock Forwarders: AnkiConnect, Obsidian REST, Feishu, WeCom, Telegram
    if (url.hostname === '127.0.0.1' && url.port === '8765' && method === 'POST') {
      mockCloud.ankiNotes.push(body?.params?.note);
      return responseOptions(options, 200, { result: Date.now(), error: null });
    }
    if (url.hostname === '127.0.0.1' && url.port === '27123' && method === 'PUT') {
      mockCloud.forwarded.push({ channel: 'obsidian', path, body: options.data });
      return responseOptions(options, 200, { ok: true });
    }
    if (url.hostname === 'open.feishu.cn' && method === 'POST') {
      mockCloud.forwarded.push({ channel: 'feishu', body });
      return responseOptions(options, 200, { code: 0, msg: 'success' });
    }
    if (url.hostname === 'qyapi.weixin.qq.com' && method === 'POST') {
      mockCloud.forwarded.push({ channel: 'wecom', body });
      return responseOptions(options, 200, { errcode: 0, errmsg: 'ok' });
    }
    if (url.hostname === 'api.telegram.org' && method === 'POST') {
      mockCloud.forwarded.push({ channel: 'telegram', body });
      return responseOptions(options, 200, { ok: true, result: { message_id: 1 } });
    }
    // Mock binary image fetch for #16 Web Image Grabber
    if (options.responseType === 'blob' && /\.(png|jpg|jpeg|webp)/i.test(path)) {
      const timer = setTimeout(() => {
        options.onload?.({
          status: 200,
          response: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
          finalUrl: options.url
        });
      }, 40);
      return { abort: () => clearTimeout(timer) };
    }

    if (method === 'POST' && url.hostname === 'openapi.youdao.com' && path === '/api') {
      const form = new URLSearchParams(String(options.data || ''));
      const q = form.get('q') || '';
      if (youdaoFails) {
        return responseOptions(options, 200, { errorCode: '202', query: q });
      }
      if (!form.get('appKey') || !form.get('sign') || form.get('signType') !== 'v3' || !form.get('salt') || !form.get('curtime')) {
        return responseOptions(options, 200, { errorCode: '101', query: q });
      }
      const translation = String(q).trim().toLowerCase() === 'hello'
        ? '你好'
        : (/[\u3400-\u9fff]/.test(q)
          ? 'The value of a tool is not that it thinks for you, but that it does not interrupt your thinking.'
          : '工具的价值，不在于它替你思考，而在于它不打断你的思考。');
      return responseOptions(options, 200, {
        errorCode: '0',
        query: q,
        translation: [translation],
        l: /[\u3400-\u9fff]/.test(q) ? 'zh-CHS2en' : 'en2zh-CHS'
      });
    }

    if (method === 'POST' && path === '/v1/file_uploads') {
      const uploadId = `file-upload-${Date.now()}`;
      return responseOptions(options, 200, {
        object: 'file_upload',
        id: uploadId,
        upload_url: `https://api.notion.com/v1/file_uploads/${uploadId}/send`,
        status: 'pending'
      });
    }

    const fileSendMatch = path.match(/^\/v1\/file_uploads\/([^/]+)\/send$/);
    if (method === 'POST' && fileSendMatch) {
      const hdrs = options.headers || {};
      const auth = hdrs.Authorization || hdrs.authorization || '';
      const version = hdrs['Notion-Version'] || hdrs['notion-version'] || '';
      if (!/^Bearer\s+\S+/.test(auth) || !version) {
        return responseOptions(options, 401, {
          object: 'error',
          status: 401,
          code: 'unauthorized',
          message: 'API token is invalid.'
        });
      }
      return responseOptions(options, 200, {
        object: 'file_upload',
        id: fileSendMatch[1],
        status: 'uploaded'
      });
    }

    if (method === 'POST' && /\/chat\/completions$/.test(path)) {
      if (body.model === 'fail-model') {
        return responseOptions(options, 401, { error: { message: 'Invalid API key', type: 'authentication_error' } });
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system = String(messages[0]?.content || '');
      const rawLastContent = messages[messages.length - 1]?.content;
      const isVisionReq = Array.isArray(rawLastContent) && rawLastContent.some((p) => p && p.type === 'image_url' && String(p.image_url?.url || '').startsWith('data:image/'));
      const last = Array.isArray(rawLastContent)
        ? rawLastContent.map((p) => p?.text || '').join('\n')
        : String(rawLastContent || '');
      let content;
      if (isVisionReq) {
        if (/Markdown 管道表格|Pipe Table/i.test(last)) {
          content = [
            '| 季度 | 营收 (万元) | 同比增长 | 核心驱动指标 |',
            '| --- | --- | --- | --- |',
            '| 2026 Q1 | 1,280 | +18.4% | 基础订阅稳步增长 |',
            '| 2026 Q2 | 1,640 | +28.1% | 多模态视觉工作流上线 |',
            '| 2026 Q3 | 2,190 | +33.5% | 向量 RAG 与企业联动爆发 |'
          ].join('\n');
        } else if (/纯 LaTeX 数学表达式|纯 LaTeX 公式源码/i.test(last)) {
          content = '\\mathcal{L}(\\theta) = \\mathbb{E}_{x \\sim p_{\\text{data}}}[\\log D(x)] + \\mathbb{E}_{z \\sim p_z}[\\log(1 - D(G(z)))]';
        } else if (/深度解析这张图片/.test(last)) {
          content = [
            '1. **核心结论**：图中红框标注的通知说明 Opus 5.5 已在付费 Pro 与 Ultra 订阅中开放，且当前计划自 2026 年 11 月 18 日起停止第三方模型访问。',
            '2. **关键细节**：',
            '- 升级 Pro / Ultra 套餐可继续使用最新 Opus 5.5 模型；',
            '- 建议提前调整依赖第三方模型的工作流配置。'
          ].join('\n');
        } else {
          const toJapanese = /日本語/.test(last);
          const toEnglish = /翻译为自然地道的English/.test(last);
          content = [
            '[[OCR]]',
            'One of the funny reasons for the difference in vibes between the influencers and the crowd today on 6.2 Sol/Astra is that we made a lot of changes in the last 3-4 days.',
            '[[TRANS]]',
            toJapanese
              ? '今日の 6.2 Sol/Astra におけるインフルエンサーと一般層の温度差の面白い理由の一つは、過去3〜4日間で多くの変更を加えたことです。'
              : (toEnglish
                  ? 'One interesting reason for the difference in reaction on 6.2 Sol/Astra today is the rapid improvements shipped over the past 3-4 days.'
                  : '今天大家对 6.2 Sol/Astra 反响存在差异的一个有趣原因是：我们在过去 3-4 天内做了大量改动与优化。')
          ].join('\n');
        }
      } else if (/connection test/i.test(system)) {
        content = 'OK';
      } else if (/short tags for the note|简短标签/i.test(system)) {
        content = '写作, 灵感, 产品';
      } else if (/Summarize the note|总结下面这条速记/i.test(system)) {
        content = '真正有用的速记工具应该把记录压缩到几乎无感，同时不打断阅读与思考。';
      } else if (/Rewrite the note|改写得更清晰/i.test(system)) {
        content = '好的速记工具应该足够轻，让记录几乎不打断阅读和思考。';
      } else if (/\[\[#0\]\]/.test(last)) {
        content = last.replace(/\[\[#(\d+)\]\]\s*([\s\S]*?)\s*\[\[\/#\1\]\]/g, (_m, idx, txt) => `[[#${idx}]]【译】${txt.trim()}[[/#${idx}]]`);
      } else if (/professional translator/i.test(system)) {
        content = String(last).trim().toLowerCase() === 'hello'
          ? '你好'
          : (/[\u3400-\u9fff]/.test(last)
            ? 'The value of a tool is not that it thinks for you, but that it does not interrupt your thinking.\n\nThis line immediately made me think about what a quick-capture panel should feel like: light, fast, and never demanding attention.'
            : '工具的价值，不在于它替你思考，而在于它不打断你的思考。\n\n这句话让我立刻想到速记面板该有的样子：轻、快、不抢注意力。');
      } else {
        content = `### 关于「${last.slice(0, 32)}」\n\n- **核心判断**：真正有用的速记工具，应该把“记录”压缩到几乎无感。\n- **连续摘录**：同一篇文章的摘录可以直接追加到同一页。\n\n> 这是 Demo 模式下的流式模拟回答。\n\n\`\`\`js\nconst capture = (idea) => save(idea, { source: location.href });\n\`\`\``;
      }

      if (body.stream) {
        const stepDelay = params.has('slow') ? 70 : 16;
        const tokens = content.match(/.{1,3}/gs) || [content];
        let index = 0;
        let responseText = '';
        let aborted = false;
        const timer = setInterval(() => {
          if (aborted) {
            clearInterval(timer);
            return;
          }
          if (index >= tokens.length) {
            clearInterval(timer);
            responseText += 'data: [DONE]\n\n';
            options.onprogress?.({ status: 200, responseText });
            options.onload?.({
              status: 200,
              responseHeaders: 'content-type: text/event-stream\r\n',
              responseText,
              finalUrl: options.url
            });
            return;
          }
          responseText += `data: ${JSON.stringify({ choices: [{ delta: { content: tokens[index++] } }] })}\n\n`;
          options.onprogress?.({ status: 200, responseText });
        }, stepDelay);
        return {
          abort() {
            if (aborted) return;
            aborted = true;
            clearInterval(timer);
            options.onabort?.();
          }
        };
      }

      return responseOptions(options, 200, {
        id: 'chatcmpl-demo',
        object: 'chat.completion',
        model: body.model || 'demo-chat',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
      });
    }

    if (method === 'GET' && path === '/v1/users/me') {
      return responseOptions(options, 200, {
        object: 'bot',
        id: 'bot-demo',
        name: 'Notion 速记 Demo',
        bot: { owner: { type: 'workspace', workspace: true }, workspace_name: '林一的 Notion' }
      });
    }

    if (path.startsWith('/v1/databases/') && path.split('/').length === 4) {
      const id = path.split('/').pop();
      const db = databases.get(id) || Object.assign({}, databases.get(DB_ID), { id });
      if (method === 'GET') {
        return responseOptions(options, 200, db);
      }
      if (method === 'PATCH') {
        const mergedProps = Object.assign({}, db.properties);
        for (const [propName, descriptor] of Object.entries(body.properties || {})) {
          const type = Object.keys(descriptor)[0] || 'rich_text';
          mergedProps[propName] = Object.assign({ id: propName, name: propName, type }, descriptor);
        }
        const updatedDb = Object.assign({}, db, { properties: mergedProps, last_edited_time: new Date().toISOString() });
        databases.set(id, updatedDb);
        return responseOptions(options, 200, updatedDb);
      }
    }

    if (method === 'POST' && /^\/v1\/databases\/[^/]+\/query$/.test(path)) {
      const dbId = path.split('/')[3];
      let results = state.records.filter((page) => !page.archived && (!page.parent?.database_id || page.parent.database_id === dbId));
      const filters = body.filter?.or || (body.filter ? [body.filter] : []);
      const queries = filters.map((filter) => filter.title?.contains || filter.rich_text?.contains || filter.multi_select?.contains).filter(Boolean);
      if (queries.length) {
        const needle = String(queries[0]).toLowerCase();
        results = results.filter((page) => {
          const props = page.properties || {};
          const text = Object.values(props).map((prop) => {
            if (prop.type === 'title') return (prop.title || []).map((part) => part.plain_text || part.text?.content || '').join('');
            if (prop.type === 'rich_text') return (prop.rich_text || []).map((part) => part.plain_text || part.text?.content || '').join('');
            if (prop.type === 'multi_select') return (prop.multi_select || []).map((opt) => opt.name || '').join(' ');
            return '';
          }).join(' ').toLowerCase();
          return text.includes(needle);
        });
      }
      return responseOptions(options, 200, {
        object: 'list',
        results,
        next_cursor: null,
        has_more: false
      });
    }

    if (method === 'POST' && path === '/v1/pages') {
      return responseOptions(options, 200, makePage(body));
    }

    const pageMatch = path.match(/^\/v1\/pages\/([^/]+)$/);
    if (pageMatch && method === 'GET') {
      const page = state.records.concat(state.parentPages).find((item) => item.id === pageMatch[1]);
      return responseOptions(options, page ? 200 : 404, page || { object: 'error', code: 'object_not_found', message: 'Not found' });
    }

    if (pageMatch && method === 'PATCH') {
      const page = state.records.concat(state.parentPages).find((item) => item.id === pageMatch[1]);
      if (!page) {
        return responseOptions(options, 404, { object: 'error', code: 'object_not_found', message: 'Not found' });
      }
      if (typeof body.archived === 'boolean') page.archived = body.archived;
      if (body.properties) {
        const nextProps = Object.assign({}, page.properties);
        for (const [key, val] of Object.entries(body.properties)) {
          const type = val.type || Object.keys(val).find((k) => k !== 'id') || nextProps[key]?.type;
          nextProps[key] = Object.assign({}, nextProps[key] || {}, val, type ? { type } : {});
        }
        page.properties = nextProps;
      }
      page.last_edited_time = new Date().toISOString();
      return responseOptions(options, 200, page);
    }

    const blockMatch = path.match(/^\/v1\/blocks\/([^/]+)(\/children)?$/);
    if (blockMatch) {
      const blockId = blockMatch[1];
      const childrenMatch = Boolean(blockMatch[2]);
      if (method === 'GET' && childrenMatch) {
        const parentRecord = state.records.concat(state.parentPages).find((item) => item.id === blockId);
        const blocks = parentRecord ? state.blocks.get(blockId) || [] : [];
        return responseOptions(options, 200, {
          object: 'list',
          results: blocks.filter((block) => !block.archived),
          next_cursor: null,
          has_more: false
        });
      }
      if (method === 'PATCH' && childrenMatch) {
        const newBlocks = (body.children || []).map((block, index) => normalizeMockBlock(block, `new-block-${Date.now()}-${index}`));
        const existing = state.blocks.get(blockId) || [];
        state.blocks.set(blockId, existing.concat(newBlocks));
        return responseOptions(options, 200, {
          object: 'list',
          results: newBlocks,
          next_cursor: null,
          has_more: false
        });
      }
      if (method === 'PATCH') {
        const record = state.records.concat(state.parentPages).find((item) => (state.blocks.get(item.id) || []).some((block) => block.id === blockId));
        if (record) {
          const blocks = state.blocks.get(record.id) || [];
          state.blocks.set(record.id, blocks.map((block) => {
            if (block.id !== blockId) return block;
            const merged = Object.assign({}, block, body);
            if (body.image && block.image) {
              merged.image = Object.assign({}, block.image, body.image);
            }
            return merged;
          }));
        }
        return responseOptions(options, 200, { object: 'block', id: blockId });
      }
      if (method === 'DELETE') {
        for (const [pageId, blocks] of state.blocks.entries()) {
          state.blocks.set(pageId, blocks.map((block) => block.id === blockId ? Object.assign({}, block, { archived: true }) : block));
        }
        return responseOptions(options, 200, { object: 'block', id: blockId, archived: true });
      }
    }

    if (method === 'POST' && path === '/v1/search') {
      const q = String(body.query || '').trim().toLowerCase();
      let list = state.parentPages.concat(state.records).filter((p) => !p.archived);
      if (q) {
        list = list.filter((p) => {
          const props = p.properties || {};
          const titleStr = Object.values(props).map((prop) => {
            if (prop.type === 'title' || Array.isArray(prop.title)) {
              return (prop.title || []).map((part) => part.plain_text || part.text?.content || '').join('');
            }
            return '';
          }).join(' ').toLowerCase();
          return titleStr.includes(q);
        });
      } else {
        list = state.parentPages;
      }
      return responseOptions(options, 200, {
        object: 'list',
        results: list,
        next_cursor: null,
        has_more: false
      });
    }

    if (method === 'POST' && path === '/v1/databases') {
      const newId = '99999999-9999-4999-8999-999999999999';
      const createdProps = {};
      for (const [key, desc] of Object.entries(body.properties || baseProperties)) {
        const type = desc.type || Object.keys(desc)[0] || 'rich_text';
        createdProps[key] = Object.assign({ id: key, name: key, type }, desc);
      }
      const newDb = Object.assign({}, databases.get(DB_ID), {
        id: newId,
        title: body.title || databases.get(DB_ID).title,
        properties: createdProps
      });
      databases.set(newId, newDb);
      return responseOptions(options, 200, newDb);
    }

    return responseOptions(options, 404, {
      object: 'error',
      code: 'object_not_found',
      message: `Demo mock does not handle ${method} ${path}`
    });
  };

  window.__NQC_MOCK__ = { state, databases, mockCloud };
})();
