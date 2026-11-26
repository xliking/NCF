  // ---------------------------------------------------------------------------
  // Constants & Localization
  // ---------------------------------------------------------------------------

  const APP = Object.freeze({
    name: 'NCF',
    shortName: 'NCF',
    version: '1.4.1',
    defaultUpdateOrigin: 'https://nqc.mcxlike.com',
    notionVersion: '2022-06-28',
    apiBase: 'https://api.notion.com/v1',
    storageKey: 'nqc.config.v1',
    vaultKey: 'ncf.core.credentials.v1',
    perfKey: 'ncf.perf.state.v1',
    hotBundleKey: 'ncf.hot.bundle.v1',
    syncReloadKey: 'ncf.sync.reload.v1',
    highestVerKey: 'ncf.highest.version.v1',
    notionConfigTitle: '⚙️ NCF 系统配置',
    cacheKey: 'nqc.cache.v1',
    draftKey: 'nqc.drafts.v1',
    queueKey: 'nqc.queue.v1',
    metaKey: 'nqc.meta.v1',
    highlightsKey: 'nqc.highlights.v1',
    hostId: 'nqc-host',
    integrationUrl: 'https://app.notion.com/developers/connections',
    docsUrl: 'https://developers.notion.com/guides/get-started/internal-connections',
    repoUrl: 'https://github.com/xliking/Notion_Quick_Capture',
    maxSelection: 6000,
    defaultTheme: 'auto'
  });

  const CF_FREE_MODELS = Object.freeze([
    ['@cf/meta/llama-3.1-8b-instruct-fast', 'Llama 3.1 8B Fast（极速划词与双语翻译首选）'],
    ['@cf/google/gemma-3-12b-it', 'Gemma 3 12B IT（多语种自然翻译推荐）'],
    ['@cf/meta/llama-4-scout-17b-16e-instruct', 'Llama 4 Scout 17B（多模态看图与视觉识别默认）'],
    ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', 'Llama 3.3 70B Fast（通用问答与中文总结默认）'],
    ['@cf/qwen/qwen3-30b-a3b-fp8', 'Qwen 3 30B FP8（千问中文增强）'],
    ['@cf/qwen/qwen2.5-coder-32b-instruct', 'Qwen 2.5 Coder 32B（代码专精）'],
    ['@cf/mistralai/mistral-small-3.1-24b-instruct', 'Mistral Small 3.1 24B（长上下文）']
  ]);

  const CF_NOTIFY_DEFAULTS = Object.freeze({
    feishuEnabled: false,
    feishuWebhook: '',
    feishuSecret: '',
    wecomEnabled: false,
    wecomWebhook: '',
    emailEnabled: false,
    emailProvider: 'resend',
    emailApiKey: '',
    emailFrom: '',
    emailTo: '',
    emailWebhookUrl: ''
  });

  const CF_DEFAULTS = Object.freeze({
    accountId: '',
    apiToken: '',
    aiModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    translateAiModel: '@cf/meta/llama-3.1-8b-instruct-fast',
    translateModelCustomized: false,
    autoCloudSync: true,
    workerUrl: '',
    workerToken: '',
    r2Enabled: false,
    r2PublicBase: '',
    r2CompressWebp: true,
    r2Layout: 'grid-2',
    r2SortBy: 'time-desc',
    mailDomain: '',
    mailActiveAddress: '',
    mailAddresses: [],
    mailAutoPoll: true,
    mailAutoFillFlow: true,
    syncSlot: 'default',
    digestEnabled: false, // Must be explicitly turned ON by user to push daily digest!
    digestTime: '08:30',
    digestRandomCount: 3,
    notifyChannels: CF_NOTIFY_DEFAULTS
  });

  const FORWARDER_DEFAULTS = Object.freeze({
    autoForwardOnSave: false,
    obsidianEnabled: false,
    obsidianMode: 'rest',
    obsidianApiUrl: 'http://127.0.0.1:27123',
    obsidianApiKey: '',
    obsidianVault: '',
    obsidianFolder: 'QuickCapture',
    telegramEnabled: false,
    telegramBotToken: '',
    telegramChatId: '',
    feishuEnabled: false,
    feishuWebhook: '',
    wecomEnabled: false,
    wecomWebhook: '',
    ankiEnabled: false,
    ankiUrl: 'http://127.0.0.1:8765',
    ankiDeck: 'Default',
    ankiModel: 'Basic'
  });

  // Translation can use an OpenAI-compatible endpoint or Youdao text
  // translation; general questions use an OpenAI-compatible endpoint.
  // Credentials stay in local userscript storage.
  const AI_DEFAULTS = Object.freeze({
    translate: Object.freeze({
      baseUrl: '',
      apiKey: '',
      model: '',
      temperature: 0.2,
      target: 'auto',
      priority: 'model',
      youdaoAppKey: '',
      youdaoAppSecret: ''
    }),
    general: Object.freeze({
      baseUrl: '',
      apiKey: '',
      model: '',
      temperature: 0.7,
      systemPrompt: ''
    })
  });

  const DEFAULT_CONFIG = Object.freeze({
    version: 1,
    configUpdatedAt: 0,
    token: '',
    parentPageId: '',
    parentPageTitle: '',
    notionConfigPageId: '',
    databaseId: '',
    databaseTitle: '速记收件箱',
    databaseUrl: '',
    workspaceName: '',
    botName: '',
    theme: 'auto',
    language: 'zh',
    blockedDomains: [],
    blockMode: 'strict',
    shortcuts: { panel: 'alt+shift+n', save: 'mod+enter', region: 'alt+shift+s' },
    desktopNotifications: false,
    streaming: true,
    richSelection: true,
    saveTargets: [],
    templates: [],
    showOrb: true,
    selectionPopup: true,
    autoHidePanel: true,
    panelPinned: false,
    panelPosition: null,
    welcomeDismissed: false,
    connectedAt: '',
    lastUsedType: 'paragraph',
    orbPosition: null,
    memoryWakeup: true,
    imageHoverGrab: true,
    webHighlight: true,
    highlightColor: 'yellow',
    askWithNotes: false,
    cf: CF_DEFAULTS,
    forwarders: FORWARDER_DEFAULTS,
    ai: AI_DEFAULTS
  });

  const DEMO = Boolean(window.__NQC_DEMO__);
  const HOST_ID = APP.hostId;
  const lifecycleController = typeof AbortController === 'function' ? new AbortController() : null;
  const lifecycleSignal = lifecycleController?.signal;
  const sigOpt = (opts = {}) => (lifecycleSignal ? Object.assign({}, opts, { signal: lifecycleSignal }) : opts);

  function L(zh, en) {
    return state.config?.language === 'en' ? en : zh;
  }

  const EN_TEXT = Object.freeze({
    "设置": "Settings",
    "翻译": "Translate",
    "问 AI": "Ask AI",
    "文本": "Text",
    "还没有速记": "No notes yet",
    "没有找到匹配的速记": "No matching notes",
    "在网页上选中一段文字，或在这里写下第一句想法。": "Select text on a page, or write your first thought here.",
    "写第一条": "Write the first note",
    "写下一段文字…": "Write something…",
    "列表项": "List item",
    "要做的事": "To-do",
    "折叠标题": "Toggle title",
    "引用一段话": "Quote a passage",
    "需要被看见的提示": "Callout",
    "粘贴一段代码…": "Paste code…",
    "标题 1 | 标题 2\n内容 1 | 内容 2": "Heading 1 | Heading 2\nContent 1 | Content 2",
    "粘贴 Notion 页面链接": "Paste a Notion page link",
    "粘贴图片 URL": "Paste image URL",
    "粘贴网页 URL": "Paste web URL",
    "粘贴可嵌入 URL": "Paste embed URL",
    "粘贴视频 URL": "Paste video URL",
    "粘贴音频 URL": "Paste audio URL",
    "粘贴文件 URL": "Paste file URL",
    "粘贴 PDF URL": "Paste PDF URL",
    "清空筛选": "Clear filters",
    "把网页里的灵感，": "Save inspiration from the web,",
    "收进": "into",
    "Notion。": "Notion.",
    "连接 Notion Connection": "Connect Notion",
    "速记通过 Notion 官方 API 读写。创建一个 Internal Connection，把 API Token 粘贴到下面即可。": "Notion Quick Capture uses the official Notion API. Create an Internal Connection and paste the API token below.",
    "，点击「New connection」。": ", then click “New connection”.",
    "名称随意（如「Notion 速记」），Authentication method 选择": "Name it anything (e.g. “Notion Quick Capture”), set Authentication method to",
    "不要选 OAuth": "Do not choose OAuth",
    "创建后在": "After creating, open the",
    "标签复制 API token，并开启 Read / Update / Insert content。": "tab, copy the API token, and enable Read / Update / Insert content.",
    "在目标页面右上角": "In the target page, open",
    "（或 Developer portal 的 Content access）添加这个连接。": " (or Content access in the Developer portal) and add this connection.",
    "如果你看到的是旧版 Integrations 页面：New integration → Internal → 复制 Secret，同样可用。": "If you see the old Integrations page: New integration → Internal → copy the Secret; it also works.",
    "查看官方文档": "View official docs",
    "“把灵感留在手边。”": "“Keep inspiration close.”",
    "选中文字一键保存，随时用悬浮速记记录想法。你的 Notion 是唯一的数据源。": "Save selected text in one click and capture ideas anytime. Your Notion is the only data source.",
    "划词即存": "Save on select",
    "轻巧浮窗，选中即可保存": "A light popover saves any selection",
    "悬浮速记": "Floating capture",
    "不离开当前页面，随手记录": "Capture without leaving the page",
    "原生区块": "Native blocks",
    "23 种 Notion 区块完整接入": "All 23 Notion block types",
    "连接我的 Notion": "Connect my Notion",
    "稍后设置": "Set up later",
    "连接 Notion": "Connect Notion",
    "验证并继续": "Verify and continue",
    "返回": "Back",
    "下一步": "Next",
    "完成": "Done",
    "复制链接": "Copy link",
    "打开 Notion": "Open Notion",
    "已连接": "Connected",
    "连接成功": "Connected",
    "连接完成": "Connected",
    "开始速记": "Start capturing",
    "授权成功": "Authorized",
    "选择页面": "Choose a page",
    "选择速记存放位置": "Choose capture location",
    "新建速记库": "Create a capture database",
    "使用现有数据库": "Use an existing database",
    "粘贴 Token": "Paste token",
    "从 Notion 获取 Token": "Get a token from Notion",
    "把目标页面共享给 Integration": "Share the target page with the Integration",
    "在 Notion 页面右上角 ··· → 连接，添加 Integration 后刷新。": "In Notion, open ··· → Connections in the top-right, add the Integration, then refresh.",
    "还没有找到已共享的页面": "No shared pages found yet",
    "没有匹配的页面": "No matching pages",
    "刷新页面列表": "Refresh page list",
    "重新加载": "Reload",
    "搜索页面": "Search pages",
    "搜索已共享的页面…": "Search shared pages…",
    "未命名页面": "Untitled page",
    "无标题页面": "Untitled page",
    "连接后可将速记写入 Notion": "Connect to save notes to Notion",
    "尚未连接速记库": "Not connected",
    "尚未选择 Notion 页面": "No Notion page selected",
    "换个关键词，或者切回「全部」看看。": "Try another keyword, or switch back to All.",
    "连接": "Connection",
    "速记收件箱": "Inbox",
    "打开": "Open",
    "存放位置": "Location",
    "更换": "Change",
    "替换 Token，保留当前速记库": "Replace token, keep current database",
    "更新": "Update",
    "新建 Notion 页面": "New Notion page",
    "在存放位置下创建空白页面": "Create a blank page under the location",
    "新建": "New",
    "AI 设置": "AI settings",
    "外观": "Appearance",
    "主题": "Theme",
    "跟随系统或手动切换": "Follow system or choose manually",
    "自动": "Auto",
    "浅色": "Light",
    "深色": "Dark",
    "语言": "Language",
    "中文": "Chinese",
    "日本語": "Japanese",
    "한국어": "Korean",
    "繁體中文": "Traditional Chinese",
    "界面语言": "Interface language",
    "点击空白处收起": "Click outside to close",
    "点击面板外区域自动隐藏；× 始终可关闭": "Hide when clicking outside; × always closes",
    "划词快捷操作": "Selection actions",
    "选中网页文字时显示「存入 Notion / 翻译 / 问 AI」": "Show Save / Translate / Ask AI",
    "划词保留富文本格式": "Preserve rich selection formatting",
    "保存选中文字时保留超链接、加粗与代码格式": "Keep links, bold text, and code formatting when saving selections",
    "悬浮速记按钮": "Floating capture button",
    "可拖到任意位置；靠近左右边缘自动收起，悬停展开": "Drag anywhere; docks at the edges, hover to expand",
    "快捷键": "Shortcuts",
    "打开 / 关闭速记": "Open / close capture",
    "在任何网页快速唤起": "Quick access on any page",
    "保存并收起": "Save and close",
    "输入框内快速提交": "Submit from the composer",
    "关于": "About",
    "Notion 速记": "Notion Quick Capture",
    "数据直接写入你的 Notion": "Writes directly to your Notion",
    "Token 仅存储于本机。": "Token stays on this device.",
    "Token 与 AI Key 仅存储于本机。": "Token and AI key stay on this device.",
    "更换速记库 / 重新连接": "Change database / reconnect",
    "打开速记库": "Open database",
    "在 Notion 中打开速记库": "Open database in Notion",
    "打开速记": "Open capture",
    "连接 Notion，开始速记": "Connect Notion to start capturing",
    "关闭": "Close",
    "询问 AI": "Ask AI",
    "停止生成": "Stop generating",
    "记录": "Records",
    "收藏": "Favorites",
    "已配置": "Configured",
    "未配置": "Not configured",
    "尚未配置": "Not configured",
    "配置翻译": "Set up translation",
    "配置模型": "Set up model",
    "修改配置": "Edit configuration",
    "翻译服务": "Translation",
    "常规模型": "General model",
    "翻译服务配置": "Translation settings",
    "常规模型配置": "General model settings",
    "优先使用": "Preferred engine",
    "AI 模型优先": "Prefer AI model",
    "有道翻译优先": "Prefer Youdao",
    "两种方式都配置时按这个顺序使用；只配置一种时自动使用已配置的一种。": "When both are configured this order is used; if only one is configured it is used automatically.",
    "AI 模型": "AI model",
    "可选": "Optional",
    "待完善": "Incomplete",
    "OpenAI 兼容接口，适合自定义模型或本地网关。": "OpenAI-compatible endpoint for custom models or local gateways.",
    "接口地址": "Base URL",
    "填写 OpenAI 兼容接口的 Base URL；脚本会自动补上 /chat/completions。": "Enter the OpenAI-compatible base URL; /chat/completions is added automatically.",
    "仅保存在本机": "Stored locally",
    "模型名称": "Model",
    "温度": "Temperature",
    "有道翻译": "Youdao",
    "有道智云文本翻译（NMT），使用应用 ID 和应用密钥。": "Youdao text translation (NMT), using an app ID and app secret.",
    "应用 ID": "App ID",
    "应用密钥": "App secret",
    "默认目标语言": "Default target language",
    "选择「自动」时，中文内容翻译为英文，其他语言翻译成中文。": "With Auto, Chinese is translated to English and other languages to Chinese.",
    "「测试翻译」会用 hello 分别测试已填写的引擎，结果显示在下方。": "Test translation sends hello to each configured engine and shows the result below.",
    "测试翻译": "Test translation",
    "测试连接": "Test connection",
    "保存": "Save",
    "保存中": "Saving",
    "追加": "Append",
    "追加中": "Appending",
    "测试中": "Testing",
    "系统提示词": "System prompt",
    "留空使用默认：清晰、务实的中文助手…": "Leave blank for the default concise assistant…",
    "用于划词翻译。可配置 OpenAI 兼容模型、有道文本翻译，或两者都配置并设置优先级。": "For selection translation. Use an OpenAI-compatible model, Youdao text translation, or both with a priority.",
    "用于 AI 问答、总结和追问。建议选择能力更强、上下文更长的模型。": "For AI chat, summaries, and follow-ups. A stronger model with a longer context is recommended.",
    "翻译与常规模型均已配置": "Translation and general model configured",
    "已配置翻译服务 · 常规模型待配置": "Translation ready · general model needed",
    "问答使用 OpenAI 兼容接口；翻译可以使用 AI 模型、有道文本翻译，或两者都配置。API Key / 应用密钥仅保存在本机，请求直接发送到对应服务。": "Q&A uses an OpenAI-compatible endpoint; translation can use an AI model, Youdao, or both. Credentials stay on this device; requests go directly to the selected service.",
    "AI 模型 + 有道 · 优先AI 模型": "AI model + Youdao · AI preferred",
    "已配置常规模型 · 翻译服务待配置": "General model ready · translation needed",
    "配置翻译服务与常规模型，支持划词翻译和 AI 问答": "Set up translation and a general model for selection translation and AI chat",
    "翻译服务已保存": "Translation settings saved",
    "常规模型已保存": "General model saved",
    "记下此刻的想法…": "Capture a thought…",
    "一级标题": "Heading 1",
    "二级标题": "Heading 2",
    "三级标题": "Heading 3",
    "标题 1": "Heading 1",
    "标题 2": "Heading 2",
    "标题 3": "Heading 3",
    "无序列表": "Bulleted list",
    "列表": "List",
    "有序列表": "Numbered list",
    "待办事项": "To-do",
    "待办": "To-do",
    "折叠列表": "Toggle list",
    "引用": "Quote",
    "标注": "Callout",
    "分隔线": "Divider",
    "代码": "Code",
    "公式": "Equation",
    "表格": "Table",
    "目录": "Table of contents",
    "链接到页面": "Link to page",
    "图片": "Image",
    "书签": "Bookmark",
    "嵌入": "Embed",
    "视频": "Video",
    "音频": "Audio",
    "文件": "File",
    "基础区块": "Basic blocks",
    "进阶区块": "Advanced blocks",
    "媒体与链接": "Media & links",
    "全部": "All",
    "文字": "Text",
    "清单": "Lists",
    "媒体": "Media",
    "其他": "Other",
    "附上来源": "Add source",
    "存入 Notion": "Save to Notion",
    "已完成": "Done",
    "移除来源": "Remove source",
    "附上当前网页": "Attach current page",
    "搜索标题、内容或来源…": "Search titles, content, or sources…",
    "搜索速记": "Search notes",
    "清空搜索": "Clear search",
    "刷新记录": "Refresh notes",
    "还没有记录": "No notes yet",
    "正在同步 Notion…": "Syncing Notion…",
    "Notion 同步": "Notion sync",
    "加载更多": "Load more",
    "选择区块类型": "Select block type",
    "Notion 原生区块": "Native Notion blocks",
    "关闭区块类型": "Close block type",
    "存入速记": "Save note",
    "补充一点说明…": "Add a note…",
    "选择全部区块类型": "Choose all block types",
    "刚刚": "Just now",
    "昨天": "Yesterday",
    "今天": "Today",
    "最近一周": "Last 7 days",
    "更早": "Earlier",
    "无标题": "Untitled",
    "正在连接…": "Connecting…",
    "正在连接 Notion…": "Connecting to Notion…",
    "连接异常，点击重试": "Connection issue, click to retry",
    "未连接 · 点击设置": "Not connected · Open settings",
    "已连接 · 开始记录你的第一个想法": "Connected · Capture your first thought",
    "翻译选中文字": "Translate selection",
    "带上这段文字询问 AI": "Ask AI about this text",
    "选中文字操作": "Selection actions",
    "选中文字操作与翻译结果": "Selection actions and translation",
    "译文": "Translation",
    "正在翻译…": "Translating…",
    "重试": "Retry",
    "翻译设置": "Translation settings",
    "关闭翻译": "Close translation",
    "收起翻译": "Hide translation",
    "复制译文": "Copy translation",
    "在完整面板中翻译": "Open in full panel",
    "面板": "Panel",
    "复制": "Copy",
    "目标语言": "Target language",
    "翻译结果": "Translation result",
    "正在思考": "Thinking…",
    "你": "You",
    "输入问题，Enter 发送…": "Ask a question, Enter to send…",
    "配置模型后开始提问…": "Set up a model to start asking…",
    "总结要点": "Summarize",
    "解释一下": "Explain",
    "换个说法": "Rephrase",
    "找出问题": "Find issues",
    "存为速记": "Save as note",
    "重新翻译": "Translate again",
    "开始翻译": "Start translation",
    "重试翻译": "Retry translation",
    "原文": "Source",
    "固定语言": "Fixed language",
    "选择目标语言后开始翻译": "Choose a target language to start",
    "上下文": "Context",
    "移除": "Remove",
    "AI 回答已完成": "AI answer complete",
    "AI 回答失败": "AI answer failed",
    "查看": "View",
    "查看记录": "View notes",
    "编辑": "Edit",
    "删除": "Delete",
    "撤销": "Undo",
    "在 Notion 中打开": "Open in Notion",
    "速记视图": "Capture view",
    "页面标题": "Page title",
    "新建页面": "New page",
    "创建": "Create",
    "创建页面": "Create page",
    "取消": "Cancel",
    "确认": "Confirm",
    "删除这条速记？": "Delete this note?",
    "已移到 Notion 回收站": "Moved to Notion Trash",
    "已恢复速记": "Note restored",
    "删除失败": "Delete failed",
    "更换速记库？": "Change database?",
    "不会删除现有速记。你可以重新选择存放页面，并创建新的速记库。": "Existing notes will not be deleted. Choose a page again and create a new capture database.",
    "继续": "Continue",
    "更新 API Token": "Update API token",
    "确认操作": "Confirm action",
    "提示": "Notice",
    "保存失败": "Save failed",
    "操作失败": "Operation failed",
    "保存修改": "Save changes",
    "编辑速记": "Edit note",
    "来源": "Source",
    "网页来源": "Web source",
    "已附来源": "Source attached",
    "创建于": "Created",
    "编辑于": "Edited",
    "内容…": "Content…",
    "分隔线不需要文字内容。保存后会更新为新的区块。": "Dividers do not need text. Saving will replace the block.",
    "目录会基于当前页面的标题自动生成。": "The table of contents is generated from the current page headings.",
    "翻译已完成": "Translation complete",
    "未配置模型": "No model configured",
    "思考中": "Thinking",
    "连接正常": "Connection OK",
    "返回 AI 设置": "Back to AI settings",
    "翻译服务还没有配置": "Translation is not set up",
    "配置翻译服务": "Set up translation",
    "还没有配置翻译服务。配置 AI 模型或有道翻译后，就能在这里直接查看译文。": "Translation is not set up. Configure an AI model or Youdao, then translations appear here.",
    "还没有配置翻译服务。支持 AI 模型或有道文本翻译，填写任意一种即可；密钥只保存在本机。": "Translation is not set up. Use an AI model or Youdao text translation; credentials stay on this device.",
    "翻译失败，请稍后重试。": "Translation failed. Try again later.",
    "翻译失败": "Translation failed",
    "AI 暂时没有回应，请稍后重试。": "AI did not respond. Try again later.",
    "回答已复制": "Answer copied",
    "译文已复制": "Translation copied",
    "原文已复制": "Source copied",
    "已复制": "Copied",
    "已保存到 Notion": "Saved to Notion",
    "已删除": "Deleted",
    "已更新": "Updated",
    "速记已更新": "Note updated",
    "已保存": "Saved",
    "复制失败，请手动选择文本": "Copy failed. Select the text manually.",
    "Notion 速记 · ⌥⇧N": "NCF · ⌥⇧N",
    "打开 Notion 速记": "Open NCF",
    "NCF · ⌥⇧N": "NCF · ⌥⇧N",
    "打开 NCF": "Open NCF",
    "快速存入 Notion": "Quick Save to Notion",
    "记下此刻的想法": "Capture a thought",
    "点击放大图片": "Click to zoom",
    "查看图片": "View image",
    "点击放大查看": "Click to zoom",
    "放大查看图片": "Zoom image",
    "放大": "Zoom",
    "原图": "Original",
    "打开原图": "Open original",
    "图片预览": "Image preview",
    "上一张": "Previous",
    "下一张": "Next",
    "图片说明（或粘贴外部图片 URL）…": "Image caption (or paste external image URL)…"
  });

  // Floating capture button geometry. Docked buttons shrink to a slim tab and
  // grow back on hover; dragging one away from the edge makes it float again.
  const ORB = Object.freeze({
    size: 56,
    peekWidth: 18,
    peekHeight: 48,
    snap: 34,
    minVisible: 18,
    margin: 8,
    dragThreshold: 4
  });

  // ---------------------------------------------------------------------------
  // Tiny DOM & formatting helpers
  // ---------------------------------------------------------------------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function escapeHTML(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeAttr(value) {
    return escapeHTML(value).replace(/`/g, '&#96;');
  }

  function safeUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(String(value));
      return /^https?:$/.test(url.protocol) ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  function normalizePageUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(String(value), location.href);
      // Preserve SPA hash-router paths (`#/route` or `#!/route`), strip normal `#anchor` fragments
      if (url.hash && !/^#(?:\/|!)/.test(url.hash)) {
        url.hash = '';
      }
      return url.href;
    } catch (_) {
      return String(value || '').split('#')[0];
    }
  }

  function formatFileSize(bytes) {
    const size = Number(bytes) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function setInert(element, inert) {
    if (!element) return;
    try {
      if ('inert' in element) element.inert = Boolean(inert);
      else if (inert) element.setAttribute('inert', '');
      else element.removeAttribute('inert');
    } catch (_) {}
  }

  function focusableElements(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.getClientRects().length > 0);
  }

  function trapFocus(container, event) {
    const items = focusableElements(container);
    if (!items.length) return;
    const active = ui.shadow?.activeElement;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey) {
      if (active === first || !container.contains(active)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (active === last || !container.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function debounce(fn, wait = 180) {
    let timer = 0;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function truncate(value, max = 80) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  function firstLine(value) {
    return String(value || '').split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
  }

  function hostnameOf(value) {
    try {
      return new URL(value).hostname.replace(/^www\./, '');
    } catch (_) {
      return '';
    }
  }

  function formatRelative(dateString) {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return '';
    const diff = Date.now() - date.getTime();
    if (diff < 45 * 1000) return L('刚刚', 'Just now');
    if (diff < 60 * 60 * 1000) {
      const minutes = Math.max(1, Math.floor(diff / 60000));
      return L(`${minutes} 分钟前`, `${minutes} min ago`);
    }
    if (diff < 24 * 60 * 60 * 1000) {
      const hours = Math.floor(diff / 3600000);
      return L(`${hours} 小时前`, `${hours} hr ago`);
    }
    if (diff < 48 * 60 * 60 * 1000) return L('昨天', 'Yesterday');
    if (diff < 7 * 24 * 60 * 60 * 1000) {
      const days = Math.floor(diff / 86400000);
      return L(`${days} 天前`, `${days} days ago`);
    }
    return new Intl.DateTimeFormat(L('zh-CN', 'en-US'), {
      month: 'short',
      day: 'numeric'
    }).format(date);
  }

  function formatDateTime(dateString) {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat(L('zh-CN', 'en-US'), {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(date);
  }

  function normalizeDomain(value) {
    let raw = String(value || '').trim().toLowerCase();
    if (!raw) return '';
    raw = raw.replace(/^\*\./, '');
    try {
      const input = /^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`;
      const host = new URL(input).hostname.toLowerCase().replace(/\.$/, '');
      if (!host || host.length > 253) return '';
      if (!/^[a-z0-9.-]+$/.test(host)) return '';
      if (host.startsWith('.') || host.includes('..')) return '';
      return host;
    } catch (_) {
      return '';
    }
  }

  function isHostBlocked(hostname = location.hostname) {
    const host = normalizeDomain(hostname);
    if (!host) return false;
    const domains = Array.isArray(state.config.blockedDomains) ? state.config.blockedDomains : [];
    if (!domains.length) return false;
    if (state.config.blockMode === 'loose') return domains.includes(host);
    return domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
  }

  function groupLabel(dateString) {
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return L('更早', 'Earlier');
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const day = 86400000;
    if (target === today) return L('今天', 'Today');
    if (target === today - day) return L('昨天', 'Yesterday');
    if (target > today - 7 * day) return L('最近一周', 'Last 7 days');
    return new Intl.DateTimeFormat(L('zh-CN', 'en-US'), { year: 'numeric', month: 'long' }).format(date);
  }

  // ---------------------------------------------------------------------------
  // Icons — all inline, stroke based, 24×24. No external assets.
  // ---------------------------------------------------------------------------

  const ICON_PATHS = {
    logo: '<path d="M7 18V6h3.1l6.8 9.2V6H20v12h-3.1l-6.8-9.2V18H7Z" fill="currentColor" stroke="none"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    settings: '<path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.86a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.5a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.14 4.65a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.5 9c.05.42.25.8.56 1.09.3.29.7.47 1.12.49H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15Z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.2 4.2"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.34 6.34"/><path d="M20 5v6h-6"/>',
    trash: '<path d="M4 7h16M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7m-9 0 1 13h10l1-13M10 11v5M14 11v5"/>',
    edit: '<path d="M13.5 6.5 17.5 10.5M4 20l4.2-.9L20 7.3a2 2 0 0 0 0-2.8l-.5-.5a2 2 0 0 0-2.8 0L4.9 15.8 4 20Z"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    chevronDown: '<path d="m7 9.5 5 5 5-5"/>',
    chevronRight: '<path d="m9.5 7 5 5-5 5"/>',
    chevronLeft: '<path d="m14.5 7-5 5 5 5"/>',
    check: '<path d="m5 12.5 4.2 4.2L19 6.5"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
    sparkle: '<path d="M12 3.5c.5 4.5 2 6 6.5 6.5-4.5.5-6 2-6.5 6.5-.5-4.5-2-6-6.5-6.5 4.5-.5 6-2 6.5-6.5Z"/><path d="M19 15.5c.2 1.8.8 2.4 2.5 2.5-1.7.2-2.3.8-2.5 2.5-.2-1.7-.8-2.3-2.5-2.5 1.7-.1 2.3-.7 2.5-2.5Z"/>',
    translate: '<path d="M4 5.5h8M8 5.5v2.2c0 3.1-1.8 5.7-4.2 7M5.8 9.2c1 1.7 2.5 3.1 4.4 4"/><path d="m13 19 3.8-9 3.8 9M14.4 16.2h4.8"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.7 0 2.4-1 2.4-2.1 0-1.7-1.7-1.9-1.7-3.2 0-1 .9-1.7 2.2-1.7h1.6a3.5 3.5 0 0 0 3.5-3.5c0-3.6-3.6-6.5-8-6.5Z"/><circle cx="8" cy="9" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.2" r="1" fill="currentColor" stroke="none"/><circle cx="15.8" cy="9" r="1" fill="currentColor" stroke="none"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M15 6.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h1.5"/>',
    send: '<path d="M20.5 3.5 10 14M20.5 3.5l-6.2 17-4.3-6.5L3.5 9.7l17-6.2Z"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>',
    dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
    star: '<path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.2 1 5.9-5.2-2.7-5.2 2.7 1-5.9-4.3-4.2 5.9-.9L12 3.6Z"/>',
    bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6Z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5S9.6 5.8 12 3.5Z"/>',
    link: '<path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.4-2.4a4 4 0 1 0-5.7-5.7l-1.3 1.3"/><path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.4 2.4a4 4 0 1 0 5.7 5.7l1.3-1.3"/>',
    database: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3V6"/><path d="M4.5 12v6c0 1.66 3.36 3 7.5 3s7.5-1.34 7.5-3v-6"/>',
    page: '<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20V3.5Z"/><path d="M14 3.5v4h4"/>',
    append: '<path d="M6 4h8l4 4v5"/><path d="M14 4v4h4"/><path d="M6 4v16h7"/><path d="M17 15v6M14 18h6"/>',
    eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.7"/>',
    eyeOff: '<path d="m3 3 18 18"/><path d="M10.6 5.2A10.7 10.7 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-2.1 2.8M6.2 6.2C3.9 8 2.5 12 2.5 12s3.5 7 9.5 7c1.6 0 3-.4 4.3-1.1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10.5" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    keyboard: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 10h.01M10 10h.01M13 10h.01M16 10h.01M7 13.5h.01M10 13.5h.01M13 13.5h.01M16 13.5h.01M7.5 16h9"/>',
    more: '<circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    warning: '<path d="M12 4 2.8 20h18.4L12 4Z"/><path d="M12 9v4.5M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 7.8h.01"/>',
    undo: '<path d="M9 8 4 12l5 4"/><path d="M4 12h9a6 6 0 0 1 6 6v1"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5M5 21h14"/>',
    // Block icons
    text: '<path d="M5 6h14M5 12h10M5 18h13"/>',
    h1: '<path d="M5 5v14M13 5v14M5 12h8"/><path d="m16.5 9 2-1.2V19"/>',
    h2: '<path d="M4 5v14M12 5v14M4 12h8"/><path d="M16 10.2a2.3 2.3 0 1 1 3.8 1.8L16 16h4.5"/>',
    h3: '<path d="M4 5v14M12 5v14M4 12h8"/><path d="M16 9.2h4l-2.2 3.2a2.5 2.5 0 1 1-1.3 4.6"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1" fill="currentColor" stroke="none"/>',
    orderedList: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 5h1v3M4 8h2M4 11.5h2l-2 2h2M4 16h2l-2 2h2"/>',
    todo: '<rect x="3.5" y="4" width="6" height="6" rx="1.6"/><path d="m4.8 7 1.2 1.2 2-2.4M13 7h7.5M13 17h7.5"/><rect x="3.5" y="14" width="6" height="6" rx="1.6"/>',
    toggle: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="m8.5 10 3.5 3.5L15.5 10"/>',
    quote: '<path d="M9.5 7H5v6h5V9.5C10 6.8 8.8 5.3 7 4.5M19 7h-4.5v6h5V9.5c0-2.7-1.2-4.2-3-5"/>',
    callout: '<path d="M9 17.5h6M9.8 20h4.4"/><path d="M12 3.5a6 6 0 0 0-3.4 10.9c.6.4.9 1.1.9 1.8v.3h5v-.3c0-.7.3-1.4.9-1.8A6 6 0 0 0 12 3.5Z"/>',
    divider: '<path d="M3 12h18" stroke-width="2"/>',
    code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
    sigma: '<path d="M17 5H7l5 7-5 7h10"/>',
    table: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9.5h17M9.5 9.5V20M15 9.5V20"/>',
    toc: '<path d="M4 6h1M7 6h13M4 12h1M7 12h10M4 18h1M7 18h7"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="m4 17 5-4.5 4 3 2.5-2 4.5 4"/>',
    bookmark: '<path d="M6.5 3.5h11v17l-5.5-3.8-5.5 3.8v-17Z"/>',
    embed: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="m9 9-3 3 3 3M15 9l3 3-3 3"/>',
    video: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m10 8.8 5 3.2-5 3.2V8.8Z" fill="currentColor" stroke="none"/>',
    music: '<path d="M9 18V6.5L19 4v11.5"/><circle cx="6.3" cy="18" r="2.7"/><circle cx="16.3" cy="15.5" r="2.7"/>',
    file: '<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20V3.5Z"/><path d="M14 3.5v4h4M9 13h6M9 16.5h4"/>',
    pdf: '<path d="M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20V3.5Z"/><path d="M14 3.5v4h4"/><path d="M8 16.5h1.2a1.3 1.3 0 0 0 0-2.6H8v4M12 16.5v-4h1a2 2 0 0 1 0 4h-1M16 12.5v4"/>',
    inbox: '<path d="M4 5.5h16l1.5 9.5v4.5h-19V15L4 5.5Z"/><path d="M3 15h5l1.5 2.2h5L16 15h5"/>',
    hashtag: '<path d="M9 3.5 7 20.5M17 3.5l-2 17M4 8.5h16M3 15.5h16"/>',
    feather: '<path d="M20 4.5c-3.5-2-8.5-.5-11 3L5 12v6l3-1 5.5-5.5c2.5-2.5 3.5-5 3.5-7Z"/><path d="M5 19 15 9"/>',
    cloud: '<path d="M6.5 18.5h11a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.3 9.2 4.3 4.3 0 0 0 6.5 18.5Z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 6.5 8.5 6.2 8.5-6.2"/>',
    share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.3 13.3 7.4 4.4M15.7 6.3l-7.4 4.4"/>',
    highlight: '<path d="m14.5 4.5 5 5-9.5 9.5H5v-5l9.5-9.5Z"/><path d="M4 21h16"/>',
    bolt: '<path d="M13 2.5 4.5 13.5h6.5l-1 8 9.5-11h-6.5l1-8Z"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1v3.76Z"/>',
    qrcode: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><path d="M6.5 6.5h1M16.5 6.5h1M6.5 16.5h1M13.5 13.5h3v3h-3zM18.5 13.5v2M14 19.5h6.5v-3"/>',
    airdrop: '<path d="M12 3v11M8 8l4-5 4 5"/><path d="M4.5 14.5v4a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
    crop: '<path d="M6.5 3v12.5A2 2 0 0 0 8.5 17.5H21"/><path d="M3 6.5h12.5a2 2 0 0 1 2 2V21"/>'
  };

  function icon(name, size = 18, className = '') {
    const paths = ICON_PATHS[name] || ICON_PATHS.dot;
    return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  }
