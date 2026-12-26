<div align="center">

# NCF · Notion × Cloudflare 云端工作台

**在任意网页划词速记到 Notion，用你自己的 Cloudflare 免费额度跑 AI、图床、临时邮箱和跨端空投。**

[![Version](https://img.shields.io/badge/version-v1.5.8-dd6848?style=flat-square)](updates/v1.5.8.md)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![Tampermonkey](https://img.shields.io/badge/Tampermonkey-Userscript-1f1d1a?style=flat-square)](notion-quick-capture.user.js)
[![Cloudflare](https://img.shields.io/badge/Cloudflare-Workers%20%7C%20R2%20%7C%20KV%20%7C%20AI-f38020?style=flat-square)](cloudflare-worker/worker.js)

[功能](#功能) · [快速开始](#快速开始) · [自动更新](#自动更新) · [开放 API](#开放-api) · [本地开发](#本地开发) · [常见问题](#常见问题)

**[English](README.en.md)** · 简体中文

<img src="shots/panel.jpg" alt="NCF 主面板" width="820" />

</div>

## 简介

NCF 由两部分组成，数据只经过你自己的账号，不经过任何第三方中转服务器：

| 部分 | 文件 | 说明 |
| --- | --- | --- |
| 浏览器脚本 | [`notion-quick-capture.user.js`](notion-quick-capture.user.js) | Tampermonkey 单文件脚本，Shadow DOM 隔离宿主样式，零第三方运行时依赖 |
| 边缘后端 | [`cloudflare-worker/worker.js`](cloudflare-worker/worker.js) | 单文件零依赖 Cloudflare Worker，设计为完整运行在 Cloudflare 免费额度内 |

笔记直连 Notion 官方 API；图片、文件、邮件和加密配置存放在你自己的 Cloudflare R2 / KV 中。

## 功能

### 捕捉与阅读

- **划词速记**：选中文字弹出胶囊，一键存入 Notion，保留链接、加粗、代码和列表结构；支持 23 种 Notion 原生区块、多数据库切换、模板变量、标签与收藏同步。
- **原位高亮**：临时标记（刷新清除）与永久标记（跨刷新恢复，黄 / 绿 / 蓝 / 粉四色）。
- **划词翻译**：滚动不消失的翻译框，支持固定、拖动和最近 50 条译文缓存秒开。
- **沉浸双语对照**：英文网页段落下方插入中文译文，自动跳过代码块，视口懒加载。
- **断点续读**：保存阅读进度与段落锚点；再次访问摘录过的页面时提示关联旧笔记。

### 多模态与 AI

- **框选截图**（`Alt + Shift + S`）：框选任意区域，包括 Canvas 图表、SVG、论文公式和数据表。
- **图表转表格**：提取数值序列，复制 Markdown / TSV，或存为 Notion 原生表格区块。
- **公式转 LaTeX**：识别为标准 LaTeX，复制或存为 Notion 公式区块。
- **图片 OCR 翻译与总结**：网页大图悬浮工具栏，翻译 / 总结 / 转表格 / 公式四种模式缓存秒切。
- **AI 网页精读**：流式生成结构化摘要，一键存入 Notion。
- **笔记 RAG**：基于 Cloudflare Workers AI 与 `@cf/baai/bge-m3` 向量模型，语义 + 关键词混合召回历史速记并附引用。

### 云端工具

- **R2 永久图床**：多视图、排序、WebP 压缩、批量上传、在线重命名和真实物理删除。
- **跨端空投箱**：文件或文本生成短链与二维码，手机扫码即下；支持有效期与阅后即焚，到期自动清理。
- **临时邮箱接码**：配合 Cloudflare Email Routing 生成无限 `*@你的域名` 邮箱；点击网页邮箱框一键填入，验证码到达后自动填入分格或单框验证码。
- **定时推送**：Cron 多渠道提醒与每日知识日报。
- **加密同步**：配置以 AES-GCM-256 加密备份到你自己的 KV，换设备粘贴连接串即可恢复。

<details>
<summary>更多界面截图</summary>
<br>
<table>
  <tr>
    <td align="center"><img src="shots/dark.jpg" alt="深色模式" width="380" /><br /><sub>深色模式</sub></td>
    <td align="center"><img src="shots/pill-translate.jpg" alt="划词翻译" width="380" /><br /><sub>划词胶囊与翻译</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="shots/ai.jpg" alt="AI 问答" width="380" /><br /><sub>AI 问答与笔记 RAG</sub></td>
    <td align="center"><img src="shots/records.jpg" alt="记录管理" width="380" /><br /><sub>Notion 记录管理</sub></td>
  </tr>
</table>
</details>

## 快速开始

### 方式一：Deploy to Cloudflare 一键部署（推荐，含自动更新）

不需要本地 Node.js，不需要自己创建 Cloudflare API 令牌。点击按钮后，Cloudflare 会把本仓库克隆到你的 GitHub 账号，自动创建并绑定 KV、R2、Workers AI 与 Cron，并部署 Worker；之后上游更新会自动同步到你的仓库并重新部署。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/xliking/NCF)

1. 点击按钮，登录 Cloudflare 与 GitHub（没有账号先免费注册）。
2. 设置页只需填一个 `AUTH_TOKEN`：自己编一个高强度随机字符串，它是脚本与你的 Worker 之间的配对密码；`MAIL_DOMAIN` 等可选变量可留空。
3. 部署完成后打开 `https://<你的 Worker 域名>/setup`（需先安装 [Tampermonkey](https://www.tampermonkey.net/)），按向导安装脚本并输入同一个 `AUTH_TOKEN` 完成配对。

> 提示：图床与空投文件用到 R2。Cloudflare 账号首次启用 R2 需要绑定支付方式（有免费额度，超额才收费）；若部署在 R2 步骤失败，先到 Cloudflare 控制台启用 R2 再重试，或改用下面的 Fork 方式。

### 方式二：Fork + GitHub Actions 部署（可自定义域名 / 邮箱域名）

不需要本地 Node.js 环境，GitHub Actions 会自动创建并绑定 Cloudflare KV、R2、Workers AI 与 Cron。

1. **Fork 本仓库**：https://github.com/xliking/NCF
2. 在你 Fork 的仓库进入 `Settings → Secrets and variables → Actions`，添加两个 Secrets：
   - `CF_API_TOKEN`：在 https://dash.cloudflare.com/profile/api-tokens 用 **Edit Cloudflare Workers** 模板创建，并附加 `Workers R2 Storage: Edit`、`Workers AI: Read`；使用临时邮箱再加 `Email Routing Rules: Edit`。
   - `AUTH_TOKEN`：你自定义的云端访问密钥，建议使用高强度随机字符串。
3. 打开 `Actions` 标签页（首次需点击启用 Workflows），选择 **一键部署与自动追更 NCF 到 Cloudflare**，点击 **Run workflow**。自定义域名与邮箱域名可留空，默认使用免费 `workers.dev` 域名。
4. 部署完成后打开运行摘要中的 `https://<你的域名>/setup`（需先安装 [Tampermonkey](https://www.tampermonkey.net/)），按向导安装脚本并输入 `AUTH_TOKEN` 完成配对。

### 方式三：仅安装浏览器脚本

只需要划词存 Notion、高亮和翻译时，可直接安装单文件脚本：

https://raw.githubusercontent.com/xliking/NCF/main/notion-quick-capture.user.js

### 方式四：命令行部署

```bash
git clone https://github.com/xliking/NCF.git
cd NCF

CF_API_TOKEN="<YOUR_CF_API_TOKEN>" \
AUTH_TOKEN="<YOUR_AUTH_TOKEN>" \
CUSTOM_DOMAIN="ncf.example.com" \
MAIL_DOMAIN="example.com" \
node tools/auto-deploy-cf.mjs
```

手动使用 Wrangler 部署见 [`cloudflare-worker/README.md`](cloudflare-worker/README.md)，完整部署与同步流程见 [`DEPLOY.md`](DEPLOY.md)。

### 连接 Notion

1. 前往 https://app.notion.com/developers/connections 创建 **Internal** 类型集成，开启 `Read / Update / Insert content` 权限。
2. 打开存放速记的目标 Notion 页面，通过右上角 `··· → Connections` 关联该集成。
3. 点击网页右侧 NCF 悬浮球，按引导填入 `ntn_...` Token 并选择目标页面，系统会自动创建「速记收件箱」数据库。

## 自动更新

Fork 部署的用户无需手动追版本：

- Fork 仓库的 GitHub Actions **每 12 小时**检查上游 `xliking/NCF`，无更新时直接跳过，不消耗 Cloudflare 配额；
- 有更新时自动合并上游代码、重新构建脚本，并部署到你自己的 Cloudflare Worker；
- 浏览器脚本支持多标签页零刷新热升级，面板状态与阅读位置保留。

如需自行二开并关闭自动同步，在 Fork 仓库 `Actions → Variables` 新增 `DISABLE_UPSTREAM_SYNC=true`。

## 开放 API

部署后访问 `https://<你的 Worker 域名>/docs` 查看交互式文档，OpenAPI 规范在 `/api/openapi.json`。

鉴权任选其一：`Authorization: Bearer <AUTH_TOKEN>` 或 `X-API-Key: <AUTH_TOKEN>`。

| 模块 | 接口 | 说明 |
| --- | --- | --- |
| 健康检查 | `GET /api/ping` | Worker 状态与 KV / R2 / AI 绑定 |
| 版本 | `GET /api/version` | 云端托管的脚本版本与更新日志 |
| 临时邮箱 | `POST /api/mail/address` | 生成邮箱地址 |
| 临时邮箱 | `GET /api/mail/latest` | 最新邮件与自动提取的验证码 / 激活链接 |
| 临时邮箱 | `GET /api/mail/messages` | 收件箱列表 |
| 图床 | `POST /api/r2/upload` | 上传图片，返回 URL 与 Markdown |
| 图床 | `GET /api/r2/list` | 图床文件列表 |
| 空投箱 | `POST /api/drop/upload` | 上传文件或文本，生成短链 |
| AI 网关 | `POST /api/ai/v1/chat/completions` | OpenAI 兼容接口，支持 SSE 流式输出 |

## 快捷键

| 操作 | 默认快捷键 |
| --- | --- |
| 打开 / 收起主面板 | `Alt + Shift + N`（macOS：`⌥ ⇧ N`） |
| 框选截图 | `Alt + Shift + S` |
| 保存速记 | `⌘ / Ctrl + Enter` |
| 抓取网页图片 | `Alt + 点击图片` |
| 关闭浮窗 | `Esc` |

快捷键可在「设置 → 快捷键」中自定义。

## 本地开发

```text
.
├── notion-quick-capture.user.js   # 构建产物：单文件 Tampermonkey 脚本
├── src/                           # 前端源码，按序号拼接为单文件
│   ├── 00-header.js               # UserScript 元数据（勿改 @name / @namespace）
│   ├── 01-constants-i18n.js       # 常量、默认配置与双语词典
│   ├── 02-blocks-markdown.js      # Markdown 解析与 Notion 区块构建
│   ├── 03-storage-sync.js         # 存储、跨标签同步与凭据保险箱
│   ├── 04-api-schema.js           # Notion API 客户端与文件上传
│   ├── 05-state.js                # 运行时状态
│   ├── 06a-styles-core.css         # 首屏核心样式
│   ├── 06b-styles-panel.css        # 面板样式（按需加载）
│   ├── 07-ui-shell.js             # 面板骨架与图标
│   ├── 08-orb-selection.js        # 悬浮球、拖拽与划词胶囊
│   ├── 09-records-crud.js         # 记录管理与离线队列
│   ├── 10-ai.js                   # AI 问答、RAG 与翻译缓存
│   ├── 11-settings-edit-events.js # 设置页面与事件委托
│   ├── 12-cf-companion.js         # 图床、空投、临时邮箱与热升级
│   ├── 13-knowledge-clipper-integrations.js # 多模态、双语翻译与转发集成
│   └── 14-boot.js                 # 生命周期与菜单注册
├── cloudflare-worker/
│   ├── worker.js                  # 单文件 Cloudflare Worker
│   └── wrangler.toml              # Wrangler 配置模板
├── tools/
│   ├── build.mjs                  # 打包 src/ 并做语法校验
│   ├── publish-cf.mjs             # 发布脚本到 Worker 版本中心
│   └── auto-deploy-cf.mjs         # 自动创建资源并部署到 Cloudflare
├── demo/                          # 离线演示与 Mock 服务端
├── shots/                         # 界面截图
└── updates/                       # 各版本更新记录
```

```bash
# 修改 src/ 后重新构建并校验
node --check cloudflare-worker/worker.js
node tools/build.mjs

# 发布到自己的 Worker 版本中心
CF_WORKER_URL="https://ncf.example.com" \
CF_AUTH_TOKEN="<YOUR_AUTH_TOKEN>" \
node tools/publish-cf.mjs "发布说明"
```

发版时请同步三处版本号：`src/00-header.js` 的 `@version`、`src/01-constants-i18n.js` 的 `APP.version`，并新增 `updates/vX.Y.Z.md`。详细流程见 [`DEPLOY.md`](DEPLOY.md)。

> **密钥安全**：真实 `CF_API_TOKEN`、`AUTH_TOKEN`、Notion Token 只放在本地 `.env.local` / `DEPLOY.local.md`（已被 `.gitignore` 忽略）或 GitHub Secrets 中，切勿提交到仓库。

## 常见问题

**删除图床或空投文件是真实删除吗？**
是。直接调用 R2 删除对象并清除 KV 索引，原链接随即 404；过期空投由 Cron 物理清理。

**多个标签页打开时升级脚本，需要逐个刷新吗？**
不需要。跨标签页热升级会在后台卸载旧实例并挂载新版，保留面板状态与阅读位置。

**脚本常驻会影响网页性能吗？**
界面运行在 Shadow DOM 中，滚动监听为 passive 且隐藏态短路；无永久高亮的页面不运行宿主 MutationObserver；轮询仅在相关页面激活。

**换电脑如何恢复配置？**
连接过 Worker 后配置已加密备份在你的 KV 中。新设备安装脚本后粘贴 `ncf://connect?...` 连接串，或填入 Worker 地址与 `AUTH_TOKEN`，即可自动恢复。

## 参与贡献

欢迎提交 Issue 和 Pull Request。提交前请运行 `node tools/build.mjs` 确认构建与语法校验通过，并说明改动影响的模块。涉及版本号的改动请同步更新三处版本号与 `updates/` 更新记录。

## 许可证

[MIT License](LICENSE) © xlike
