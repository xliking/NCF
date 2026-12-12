<div align="center">

# NCF · Notion × Cloudflare 云端工作台

**运行在浏览器与个人 Cloudflare 免费边缘网络上的一体化知识捕捉、多模态 AI、永久图床、跨端空投与临时邮箱工作台**

[![Version](https://img.shields.io/badge/version-v1.5.8-dd6848?style=flat-square)](updates/v1.5.8.md)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![Userscript](https://img.shields.io/badge/Tampermonkey-Manifest_V3-1f1d1a?style=flat-square)](notion-quick-capture.user.js)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers_%7C_R2_%7C_KV_%7C_AI-f38020?style=flat-square)](cloudflare-worker/worker.js)
[![Notion API](https://img.shields.io/badge/Notion_API-2022--06--28-000000?style=flat-square)](https://developers.notion.com/)

[核心特性](#-核心特性) · [系统架构](#-系统架构) · [快速部署](#-快速部署指南) · [开放 API](#-开放-api-参考) · [目录与构建](#-项目结构与本地构建) · [快捷键](#-快捷键与菜单命令) · [常见问题](#-常见问题-faq)

</div>

---

## 简介

**NCF（Notion × Cloudflare Workspace）** 由两部分组成：

1. **浏览器端单文件油猴脚本**（[`notion-quick-capture.user.js`](notion-quick-capture.user.js)）：基于 Shadow DOM 完全隔离宿主样式，零第三方前端运行时依赖，在任意网页提供速记面板、划词胶囊、沉浸双语翻译与图片多模态悬浮工具。
2. **个人无服务器边缘后端**（[`cloudflare-worker/worker.js`](cloudflare-worker/worker.js)）：100% 运行在 **Cloudflare Free Tier（免费额度）** 内，集成 Workers AI 免费大模型网关、R2 永久图床、跨端扫码空投箱、Email Routing 临时邮箱接码、KV 配置云同步、Cron 多渠道定时推送与在线热更新服务。

> [!IMPORTANT]
> **数据主权与隐私安全**：所有笔记直连 Notion 官方接口，所有图床文件、邮件与加密配置均存储在你自己的 Cloudflare 账号下，不经过任何第三方中转服务器。

<div align="center">
  <img src="shots/panel.jpg" alt="NCF 主面板预览" width="820" />
</div>

<details>
<summary>📸 查看更多界面截图（深色模式 / 划词翻译 / AI 工作台 / 记录管理）</summary>
<br />
<table>
  <tr>
    <td align="center"><img src="shots/dark.jpg" alt="深色模式" width="380" /><br /><sub>自适应浅色 / 深色主题</sub></td>
    <td align="center"><img src="shots/pill-translate.jpg" alt="划词胶囊与原位翻译" width="380" /><br /><sub>网页划词胶囊与原位译文框</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="shots/ai.jpg" alt="AI 流式问答" width="380" /><br /><sub>流式 AI 问答与个人笔记 RAG</sub></td>
    <td align="center"><img src="shots/records.jpg" alt="Notion 记录管理" width="380" /><br /><sub>多数据库记录检索、编辑与灯箱预览</sub></td>
  </tr>
</table>
</details>

---

## ✨ 核心特性

### 1. 网页划词捕捉 · 原位荧光笔高亮 · 滚动稳固翻译
选中任意网页文字自动弹出快捷胶囊（`存入 Notion` · `高亮` · `翻译` · `问 AI` · `定时推送` · `工具`）：
- **富文本摘录与同页连续追加**：自动保留原文超链接、加粗、代码与列表结构，支持 **23 种 Notion 原生区块**、多数据库目标切换、模板变量渲染以及标签/收藏双向同步。
- **双模式网页荧光笔高亮**：支持 **临时标记**（仅当次浏览生效，刷新自动清除）与 **永久标记**（跨刷新、跨重开原位恢复，支持黄/绿/蓝/粉四色切换与一键转永久）。
- **滚动不消失的划词翻译框**：点击「翻译」后，页面滚动或虚拟列表（如 X / Twitter）重排均不会关闭或打断翻译；支持随段落平滑跟随、滚出可视区自动边缘停靠、标题栏自由拖动、`📌` 一键固定，以及最近 50 条译文 **LRU 内存缓存（再次查看 `0ms` 秒出）**。
- **断点续读与历史笔记唤醒**：一键保存当前网页阅读进度百分比与段落锚点；访问曾摘录过的网页或域名时自动提示关联旧笔记。

### 2. 网页任意区域框选截图多模态 & 图片悬浮工具（转表格 · 转 LaTeX 公式 · 翻译 · 总结）
支持快捷键 `Alt + Shift + S`（或面板顶部裁剪按钮 / 工具页）直接拖拽框选网页任意区域（包括 `<canvas>` ECharts 图表、SVG 流程图、论文 PDF/KaTeX 公式、复杂数据表），同时保留网页大图右上角悬浮操作栏：
- **📊 图表 / 截图一键转表格**：自动提取柱状图/折线图数值序列或截图表格行列，渲染交互式 HTML 表格预览，支持复制 Markdown 表格、复制 TSV（直接粘贴进 Excel / 飞书表格），或一键存为 **Notion 原生 `table` 区块 + 原图**。
- **∑ 论文公式一键转 LaTeX**：精准识别数学方程、矩阵与微积分推导为标准纯 LaTeX，支持复制 `$$...$$` 块或一键存为 **Notion 原生 `equation` 公式区块 + 原图**。
- **🌐 流式图片 OCR 翻译 & ✨ 解析总结**：通过油猴跨域通道突破防盗链与 CSP 限制，流式输出识别译文与结构化要点，同一张图/框选区在「翻译 / 总结 / 转表格 / 公式」4 个标签间支持 `0ms` 缓存秒切。
- **双轨独立存储 & WebP 智能瘦身**：严格区分 **「存 Notion」** 与 **「存入图床」**（上传 R2 前可选用 Canvas 自动无损级压缩为更轻量的 WebP）。

### 3. AI 网页精读总结 · 沉浸式双语对照 · 免费向量混合 RAG
- **✨ AI 总结当前网页**：智能提取正文结构，流式输出结构化核心摘要与要点，支持一键 **「⚡ 直存 Notion」**。
- **🌐 沉浸式双语对照翻译**：基于 `IntersectionObserver` 视口懒加载与 6 段落合并并发请求，在英文网页原文下方柔和插入中文译文，自动跳过 `<pre>` / `<code>` 代码块与纯中文段落，右下角悬浮胶囊支持一键恢复原文。
- **零配置免费 AI & `bge-m3` 语义向量混合 RAG**：连接 Cloudflare Worker 后自动启用免费 Workers AI 大模型与 `@cf/baai/bge-m3` 多语言向量模型；开启「结合我的速记库」即可通过 **RRF（语义向量 + 关键词双路融合）** 精准召回表述不同但语义一致的历史笔记并附带引用跳转。

### 4. R2 永久图床管理器 & 跨端文件扫码空投箱
- **R2 永久图床管理**：支持双列 / 三列 / 列表视图、6 种排序规则、WebP 智能压缩开关、3 路并发批量上传、全屏灯箱预览、无锁在线重命名，以及**真实物理删除**。
- **📦 R2 跨端文件/文本空投箱（`/d/:id`）**：内置纯离线 ISO-18004 SVG 二维码引擎，支持将任意格式文件或长文本/代码片段一键生成短链与二维码，手机相机扫码即下；支持自定义有效期、防预览爬虫误触发的 **🔥 1 次即焚**，到期由 Cloudflare Cron 自动从 R2 物理清理。

### 5. CF 临时邮箱「真·全自动接码填表流」& 开放 REST API
配合 Cloudflare Email Routing Catch-All 规则，随时生成无限个 `*@你的域名` 临时邮箱：
- **⚡ 真·全自动接码填表流**：鼠标点击任意网页注册/登录邮箱输入框时自动浮现 `⚡ 一键接码填入` 胶囊，一键生成邮箱并兼容 React / Vue 填入表单 -> 自动进入 **2 分钟高频（每 3 秒）查信会话** -> 邮件到达瞬间自动识别并填入 **4–8 位分格验证码框（`maxlength="1"`）或单框验证码**（即使进入下一步延迟渲染也会通过 `MutationObserver` 自动回填！），若为激活链接则支持后台静默请求激活。
- **多邮箱持久化管理与开放 API（`/docs`）**：提供收件箱切换、安全的 **HTML 富文本邮件清洗渲染 / 纯文本切换**，以及内置 OpenAPI 3.0 规范（`/api/openapi.json`）。

### 6. 首屏样式按需加载 · 多标签页零刷新热升级 · 全链路加密云备份
- **🚀 极速首屏与零内存泄漏**：拆分为轻量首屏核心样式（`AdoptedStyleSheets`）与按需面板样式，配合有界 LRU Blob 句柄自动回收，在任意网页保持零卡顿常驻。
- **📌 面板固定拖拽 & ⚡ 免刷新实时热升级**：支持图钉固定任意位置与跨标签页零刷新原地热升级。
- **全链路 AES-GCM-256 凭据加密保护**：本机跨页凭据保险箱 + Cloudflare KV 自动加密云备份（`/api/settings` 静态密文存储）+ Notion 私密配置页密钥加密存储（`⚙️ NCF 系统配置`）+ PBKDF2 / AES-GCM 端到端加密同步槽（`/api/sync/:slot`）。

---

## 🏗 系统架构

```mermaid
flowchart LR
  subgraph Browser["浏览器端 · NCF 油猴脚本 (Shadow DOM)"]
    Shell["可钉住拖拽主面板 / 划词胶囊"]
    Vision["图片悬停抓图 · OCR 翻译 · 看图总结"]
    Reader["沉浸双语对照 · 网页精读 · 原位高亮"]
    HotSwap["多标签页零刷新热升级引擎"]
  end

  subgraph Notion["Notion 官方 API"]
    NDB[("速记数据库 (23 种原生区块)")]
    NUpload[("Notion File Upload 存储")]
  end

  subgraph Edge["Cloudflare 免费边缘网络 (Worker)"]
    WAI["Workers AI 多模态与文本网关"]
    R2[("R2 存储桶: 永久图床 / 空投箱 / 脚本仓库")]
    KV[("KV: 设置备份 / 邮箱 / 提醒 / 分享短链")]
    Email["Email Routing Catch-All 解析器"]
    Cron["Cron Triggers: 定时推送 / 日报 / 过期空投物理清理"]
  end

  Shell -->|富文本速记 / RAG 检索| NDB
  Vision -->|存 Notion 原图| NUpload
  Vision -->|存入图床 / 视觉推理| WAI
  Vision -->|R2 上传与物理删除| R2
  Reader -->|流式总结 / 批量段落翻译| WAI
  Shell <-->|自动云备份 / 空投二维码 / 接码| KV
  HotSwap <-->|拉取新版与跨标签广播| R2
  Email --> KV
  Cron --> KV
  Cron -->|清理过期空投文件| R2
```

---

## 🚀 快速部署指南

### 方式一：GitHub Actions 全自动部署 + 自动追更（推荐）

无需在本地配置 Node.js 或 Wrangler 环境，Actions 会自动创建并幂等绑定 Cloudflare KV、R2 存储桶、Workers AI 与 Cron 触发器，并在原作者发布新版本时**自动同步升级你的私有 Worker 与油猴脚本**。

1. **Fork 仓库**：点击右上角 **Fork** 将本仓库复制到你的 GitHub 账号下。
2. **配置仓库 Secrets**：进入 `Settings → Secrets and variables → Actions → New repository secret`，添加以下两项：
   - **`CF_API_TOKEN`**：前往 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) 使用 **Edit Cloudflare Workers** 模板创建令牌，并建议附加以下权限以完整启用图床、免费 AI 与邮箱路由：
     - `Account` → `Workers R2 Storage` → `Edit`
     - `Account` → `Workers AI` → `Read`
     - `Zone` → `Email Routing Rules` → `Edit`（可选，用于临时邮箱）
   - **`AUTH_TOKEN`**：自定义的云端服务访问密钥（例如一串高强度随机字符串）。
3. **运行部署工作流**：
   - 打开仓库顶部的 **Actions** 标签页（首次进入 Fork 仓库需点击绿色按钮启用 Workflows），选择左侧 **一键部署与自动追更 NCF 到 Cloudflare**，点击 **Run workflow**（可按需选填自定义域名 `custom_domain` 与邮箱主域名 `mail_domain`，留空则默认使用免费 `workers.dev` 域名）。
4. **一键安装与自动配对**：
   - 部署完成后打开 Actions 运行摘要中的 `https://<你的域名>/setup` 向导页（浏览器需提前安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展）：
     1. 点击安装油猴脚本；
     2. 输入 `AUTH_TOKEN` 点击验证连接，页面将自动唤醒脚本并完成全套配置写入（或复制 `ncf://connect?...` 连接串在任意设备粘贴连接）。
5. **后续全自动无感更新**：
   - 工作流内置每 12 小时上游检查（无更新时 2 秒直接跳过，不消耗任何 Cloudflare / KV 配额）；当上游仓库发布新版本时，你的 Fork 会自动合并最新代码并升级你的 Cloudflare Worker，随后浏览器插件即会自动提示或热升级至最新版。（如你希望自行二开并关闭自动同步，可在仓库 `Actions → Variables` 新增 `DISABLE_UPSTREAM_SYNC=true`。）

### 方式二：仅安装浏览器油猴脚本（免部署 Cloudflare）

如果只需使用网页划词存入 Notion、原位高亮、阅读书签及自定义 OpenAI / 有道翻译，可直接安装单文件脚本，后续自动跟随本仓库更新：

- **一键直装 / 自动更新地址**：[`https://raw.githubusercontent.com/xliking/Notion_Quick_Capture/main/notion-quick-capture.user.js`](https://raw.githubusercontent.com/xliking/Notion_Quick_Capture/main/notion-quick-capture.user.js)

### 方式三：命令行一键部署

克隆仓库后，在本地执行单条命令即可通过 Cloudflare REST API 自动完成资源发现、创建与部署：

```bash
git clone https://github.com/xliking/Notion_Quick_Capture.git
cd Notion_Quick_Capture

CF_API_TOKEN="<YOUR_CF_API_TOKEN>" \
AUTH_TOKEN="<YOUR_AUTH_TOKEN>" \
CUSTOM_DOMAIN="ncf.example.com" \
MAIL_DOMAIN="example.com" \
node tools/auto-deploy-cf.mjs
```

如需使用官方 Wrangler CLI 手动部署，请参阅 [`cloudflare-worker/README.md`](cloudflare-worker/README.md)。

### 连接 Notion 速记数据库

1. 前往 [Notion Developer Connections](https://app.notion.com/developers/connections) 点击 **New connection**，类型选择 **Internal（内部集成 API Token）**，开启 `Read / Update / Insert content` 权限。
2. 打开准备存放速记库的目标 Notion 页面，点击右上角 `··· → Connections` 关联刚创建的集成。
3. 点击网页右侧 **NCF** 悬浮球，按引导填入 `ntn_...` Token 并选择目标页面，系统将自动创建包含完整属性列的「速记收件箱」数据库并同步备份至云端。

---

## 📡 开放 API 参考

部署完成后，可在浏览器访问 `https://<你的Worker域名>/docs` 查看交互式接口文档（OpenAPI 3.0 规范地址：`/api/openapi.json`）。

**鉴权方式**（任选其一）：
- 请求头：`Authorization: Bearer <AUTH_TOKEN>`
- 请求头：`X-API-Key: <AUTH_TOKEN>`
- 查询参数：`?token=<AUTH_TOKEN>`

| 模块 | 方法与路径 | 说明 |
| :--- | :--- | :--- |
| **健康与版本** | `GET /api/ping` | 检查 Worker 在线状态以及 KV / R2 / AI 绑定能力 |
| | `GET /api/version` | 获取当前托管在云端的最新油猴脚本版本号与更新日志 |
| **临时邮箱** | `POST /api/mail/address` | 生成随机或指定前缀邮箱 `{ "prefix": "dev", "domain": "example.com" }` |
| | `GET /api/mail/latest` | 获取指定邮箱最新邮件及自动提取的 `code` / `verifyUrl`（`?address=...`） |
| | `GET /api/mail/messages` | 分页查询收件箱邮件列表及清洗后的详情（`?address=...&page=1&pageSize=10`） |
| | `DELETE /api/mail/messages` | 删除单封邮件（传 `&id=`）或清空指定邮箱收件箱 |
| | `DELETE /api/mail/address` | 删除邮箱地址并同步清空其下全部邮件 |
| **R2 永久图床** | `POST /api/r2/upload` | 上传二进制图片并返回公开访问 URL 与 Markdown |
| | `GET /api/r2/list` | 获取 R2 图床文件列表与元数据 |
| | `DELETE /api/r2/item` | 从 R2 存储桶与 KV 元数据中物理删除指定图片（`?key=...`） |
| **跨端空投箱** | `POST /api/drop/upload` | 上传任意文件或文本生成短链与过期策略（支持阅后即焚） |
| | `GET /api/drop/list` | 查询当前有效期内的空投列表 |
| | `DELETE /api/drop/item` | 立即物理销毁指定空投文件与短链记录（`?id=...`） |
| **AI 网关** | `POST /api/ai/v1/chat/completions` | OpenAI 兼容聊天与多模态视觉接口（支持 SSE 流式输出） |

---

## 📂 项目结构与本地构建

```text
.
├── notion-quick-capture.user.js     # 构建产物：单文件 Tampermonkey 脚本
├── src/                             # 模块化前端源码（按序号拼接为单文件 IIFE）
│   ├── 00-header.js                 # UserScript 元数据头与权限声明
│   ├── 01-constants-i18n.js         # 全局常量、默认配置与中英双语词典
│   ├── 02-blocks-markdown.js        # Markdown 解析器与 23 种 Notion 区块构建器
│   ├── 03-storage-sync.js           # 存储封装、跨标签页同步与凭据保险箱
│   ├── 04-api-schema.js             # Notion API 客户端、Schema 自适应映射与文件上传
│   ├── 05-state.js                  # 集中式运行时状态树
│   ├── 06-styles.css                # Shadow DOM 完整样式表（亮/暗双主题 + 动效）
│   ├── 07-ui-shell.js               # 面板骨架挂载、图标库与本地化树更新
│   ├── 08-orb-selection.js          # 磁吸悬浮球、面板拖拽钉住与划词胶囊跟随定位
│   ├── 09-records-crud.js           # 记录增删改查、批量管理与离线队列刷新
│   ├── 10-ai.js                     # 流式 AI 问答、个人笔记 RAG 与划词译文缓存
│   ├── 11-settings-edit-events.js   # 设置子页面导航栈、开关原位更新与全局事件委托
│   ├── 12-cf-companion.js           # R2 图床、空投箱 SVG 二维码、临时邮箱、加密同步与热升级
│   ├── 13-knowledge-clipper-integrations.js # 图片 OCR 翻译/解析、沉浸双语翻译、高亮与多端转发
│   └── 14-boot.js                   # 生命周期控制器、热卸载/状态恢复与油猴菜单注册
├── cloudflare-worker/
│   ├── worker.js                    # 单文件零依赖 Cloudflare Worker 服务端
│   ├── wrangler.toml                # Wrangler 部署配置模板
│   └── README.md                    # Worker 端配置与调试说明
├── tools/
│   ├── build.mjs                    # 模块打包与 Node VM 语法校验脚本
│   ├── publish-cf.mjs               # 将构建后的脚本直接发布至 Worker 版本中心
│   └── auto-deploy-cf.mjs           # Cloudflare 全资源自动发现、绑定与部署脚本
├── demo/                            # 离线沙盒演示环境与完整 Mock 服务端
├── shots/                           # README 界面预览截图
└── updates/                         # 各版本详细变更记录
```

### 本地开发常用命令

```bash
# 1. 修改 src/ 源码后重新构建 notion-quick-capture.user.js 并执行语法检查
node tools/build.mjs

# 2. 将构建产物一键发布至个人 Cloudflare Worker 在线更新中心
CF_WORKER_URL="https://ncf.example.com" \
CF_AUTH_TOKEN="<YOUR_AUTH_TOKEN>" \
node tools/publish-cf.mjs "发布说明"
```

---

## ⌨️ 快捷键与菜单命令

### 键盘快捷键

| 功能操作 | 默认快捷键（可在「设置 → 快捷键」中自定义） |
| :--- | :--- |
| 打开 / 收起 NCF 主面板 | `⌥ ⇧ N`（Windows / Linux：`Alt + Shift + N`） |
| 保存速记 / 提交编辑 | `⌘ + Enter` / `Ctrl + Enter` |
| AI 对话发送 / 换行 | `Enter` / `Shift + Enter` |
| 快速抓取网页图片入 Notion | `Alt + 鼠标左键点击图片` |
| 关闭当前浮窗或返回上级 | `Esc` |

### Tampermonkey 扩展菜单快捷项
点击浏览器工具栏 Tampermonkey 图标可直接触发：
- `打开 / 关闭速记`
- `✨ AI 总结当前网页`
- `🌐 开启 / 关闭整页双语对照翻译`
- `📦 跨端文件空投箱（R2 扫码快传）`
- `保存选中文字到 Notion` / `翻译选中文字` / `询问 AI`
- `记录当前阅读进度书签` / `打开 CF 临时邮箱` / `版本管理 / 检查在线更新`

---

## ❓ 常见问题 (FAQ)

<details>
<summary><strong>1. 在「R2 图床管理」或「跨端空投箱」中点击删除，云端文件会被彻底删除吗？</strong></summary>
<p><strong>会的，执行的是真实物理删除。</strong> 删除操作会直接调用 Cloudflare R2 原生 <code>env.R2_BUCKET.delete(key)</code> 接口删除存储桶中的二进制对象，并同步清除 KV 索引与元数据，立即释放 R2 存储配额，原外链随即返回 <code>404</code>。空投箱中到期的文件同样由 Cron 定时任务在后台执行物理清理。</p>
</details>

<details>
<summary><strong>2. 打开了多个浏览器标签页时点击升级脚本，需要逐个手动刷新网页吗？</strong></summary>
<p><strong>不需要。</strong> 自 <code>v1.3.2+</code> 起内置了跨标签页零刷新热升级机制：在任意页面点击「⚡ 一键升级并同步全部页面」，其余已打开页面会自动通过存储广播在后台卸载旧实例并挂载新版代码，面板开关状态与阅读位置均完整保留；遇到极少数严格 CSP 限制内联执行的站点，也会先检测页面是否存在未保存的输入内容再安全同步。</p>
</details>

<details>
<summary><strong>3. 这个脚本常驻浏览器，对网页滚动与内存性能有影响吗？</strong></summary>
<p>经过专项性能优化：界面完全隔离在 Shadow DOM 中；<code>scroll</code> 监听采用 <code>{ passive: true }</code> 与 <code>O(1)</code> 隐藏态短路返回；在没有保存永久高亮的普通网页上 <strong>0 个宿主 <code>MutationObserver</code> 运行</strong>；版本检查与云同步具备跨标签页冷却缓存，临时邮箱轮询仅在当前聚焦窗口激活自适应频率。</p>
</details>

<details>
<summary><strong>4. 重装浏览器或更换新电脑后如何快速恢复全部配置？</strong></summary>
<p>只要此前连接过你的 Cloudflare Worker，全套配置（Notion 数据库、推送渠道、模板、快捷键、永久高亮等）均已自动备份在你的 Cloudflare KV 中。在新设备安装脚本后，只需粘贴 <code>ncf://connect?...</code> 连接串（或填入 Worker 地址与 <code>AUTH_TOKEN</code>），所有设置即刻自动拉取恢复。</p>
</details>

---

## 📄 开源协议

本项目基于 [MIT License](LICENSE) 开源。
