# NCF · Notion × Cloudflare 云端工作台

> **N**otion × **C**loud**F**lare —— 不再只是网页速记插件，而是运行在浏览器与你个人 Cloudflare 免费边缘网络上的**一体化知识捕捉、AI 助手、永久图床、临时邮箱与多渠道自动化工作台**。

![主面板预览](shots/panel.jpg)

`NCF` 由一个零依赖单文件 Tampermonkey 油猴脚本（[`notion-quick-capture.user.js`](notion-quick-capture.user.js)）与一个完全跑在 **Cloudflare Free Tier（免费额度）** 内的单文件服务端（[`cloudflare-worker/worker.js`](cloudflare-worker/worker.js)）组成。所有数据与密钥完全掌握在你自己的 Notion 工作区与 Cloudflare 账号中，不经过任何第三方中转服务器。

---

## 核心能力全景

### 1. 网页划词全能胶囊 & 阅读增强
选中任意网页文字自动弹出极简操作栏（顺序：`存入 Notion` · `高亮` · `翻译` · `问 AI` · `定时推送` · `工具`）：
- **富文本划词入库 & 同页连续追加**：自动保留原文超链接、加粗、行内代码与列表结构；支持一键将同一篇文章的多处划线连续追加到同一篇 Notion 页面中，支持 **23 种 Notion 原生区块**、多数据库目标切换、标签与收藏双向同步。
- **双模式网页原位荧光笔高亮**：点击「高亮」弹出选择框，支持 **临时标记**（仅本次浏览生效，刷新即清，零残留）与 **永久标记**（跨刷新、跨重开自动原位恢复，支持黄/绿/蓝/粉四色切换、临时一键转永久与单条移除）。
- **断点续读书签 & 历史记忆唤醒**：一键记录当前阅读滚动百分比与楼层位置，重开网页提示续读；浏览曾摘录过的站点时自动唤醒关联旧笔记。
- **Linux.do 深度适配**：帖子页支持一键归档楼主主楼或「主楼 + 高赞精选回复」至 Notion。

### 2. 零配置 Cloudflare 免费 AI & 速记库 RAG 问答
- **连接 CF 即开即用（免填 API Key）**：只要连接了你的 Cloudflare Worker，「询问 AI」与「划词翻译」自动走 Worker 内置的免费 Workers AI 网关（支持 `GM_xmlhttpRequest` SSE 实时流式输出与随时中断），无需再手动配置 Account ID 或第三方密钥。
- **底部快捷切换免费大模型**：聊天窗口底部可直接切换 `Llama 3.3 70B Fast`、`Llama 4 Scout 17B`、`Qwen 3 30B`、`Qwen 2.5 Coder 32B`、`Mistral Small 3.1 24B`；同时也完全兼容自定义 OpenAI / DeepSeek / Claude 接口与有道智云翻译覆盖。
- **结合我的速记库（RAG）**：开启后提问会自动检索你的 Notion 历史笔记作为个人知识上下文，并在回答下方附上可点击跳转的引用卡片。

### 3. 双轨图片采集 & R2 永久图床管理器
严格区分 **「存 Notion」** 与 **「存入图床」** 两条独立链路，支持网页大图悬停按钮、`Alt + 点击`、`⌘/Ctrl + V` 粘贴截图与拖拽上传（完整兼容普通 URL、`blob:` 与 `data:image/...;base64` 图片）：
- **存 Notion**：通过 Notion 官方 File Upload API 原生直传至 Notion 速记库，生成「记录」卡片。
- **存入图床（CF R2）**：独立上传至你的 Cloudflare R2 存储桶（不污染 Notion 记录列表），自动生成永久外链与 Markdown。
- **内置图床管理器**：位于「工具 → R2 永久图床管理」，支持 **双列 / 三列 / 紧凑列表** 布局切换、**6 种排序**（最新/最早、名称 A→Z / Z→A、体积大→小 / 小→大）、实时搜索、全屏 Lightbox 预览、一键复制 Markdown/直链、在线重命名以及**真实物理删除**（直接调用 `env.R2_BUCKET.delete(key)` 彻底删除云端对象与 KV 元数据，释放存储空间）。

### 4. CF 临时邮箱矩阵 · HTML 安全转译 · 开放 API 文档
配合 Cloudflare Email Routing Catch-All，在任意注册页面随手生成无限个 `*@你的域名` 临时邮箱：
- **多邮箱列表管理**：所有生成过的邮箱统一持久化展示，每行提供 **复制 / 邮件（直达该邮箱专属收件箱）/ 删除** 三个快捷按钮。
- **验证码自动弹窗 & HTML 邮件转译详情**：后台每 15 秒静默轮询新邮件，自动提取 4–8 位验证码弹窗复制；点击任意邮件可查看完整详情，支持**安全清洗转译 HTML 富文本邮件**与纯文本源码一键切换，还可将重要邮件一键转存 Notion。
- **内置开放 API 与在线交互文档（`/docs`）**：对外暴露标准 REST API 与 OpenAPI 3.0 规范（`/api/openapi.json`），方便外部脚本、自动化测试流直接调用接码。

### 5. 全部设置自动云端保存 & 多端加密同步
- **设置自动持久化到 CF KV（`/api/settings`）**：一旦启用 CF Worker，你的 Notion Token、数据库列表、飞书/企微/邮件推送渠道、已生成邮箱、自定义模板、划词黑名单、快捷键、深浅色主题与网页永久高亮都会自动备份到你的 Cloudflare KV。**脚本升级、重装浏览器或换新电脑后，只需填入 CF Worker 地址与密钥，全套配置即刻自动找回，无需重新输入。**
- **AES-GCM 端到端加密槽（`/api/sync/:slot`）**：额外提供基于 PBKDF2 + AES-GCM 256 位的口令加密配置槽，云端仅存密文。

### 6. CF Cron 定时多渠道推送 & 多端联动
- **选中文字定时推送**：划词点击「定时推送」，填写推送说明并选择推送时间（CF Cron 分钟级触发或立即推送），到点自动并发推送到所有已开启渠道（**飞书机器人 / 企业微信机器人 / Resend & SMTP2GO 邮件**）。
- **每日 AI 知识日报（默认关闭，按需开启）**：按设定时间自动汇总近 24 小时新笔记 + 随机漫步历史笔记并由 AI 提炼摘要推送。
- **私密短链分享（`/s/:id`）**：为单条笔记生成独立阅读网页，支持有效期、访问密码与防社交软件预览爬虫误触发的**阅后即焚**。
- **五端联动转发槽**：支持一键或保存时自动转发至 **Obsidian Local REST API**、**Telegram Bot**、**飞书**、**企业微信** 与 **AnkiConnect 桌面制卡**。

### 7. 在线版本管理与源码透明审查（`/code`）
- 面板顶部版本号内置更新检测，云端发布新版时自动亮起 **「发现新版本」** 红色徽章。
- 新版本代码托管在你自己的 Cloudflare Worker + R2 中：访问 `/code` 可直接在浏览器阅读完整高亮源码、一键复制代码或点击跳转 Tampermonkey 一键覆盖更新。

---

## 架构概览

```mermaid
flowchart LR
  subgraph Browser["浏览器端 · NCF 油猴工作台"]
    UI["Shadow DOM 玻璃面板 / 划词胶囊"]
    Clip["富文本摘录 · 临时/永久高亮 · 抓图"]
    AIUI["流式 AI 问答 (RAG) & 划词翻译"]
  end

  subgraph Notion["Notion 官方 API"]
    NDB[("速记收件箱 (23 种原生区块)")]
    NFile[("Notion 原生图片存储")]
  end

  subgraph CF["Cloudflare 免费边缘网络 (Worker)"]
    WAI["Workers AI 免费大模型网关"]
    R2[("R2 永久图床 + 脚本仓库")]
    KV[("KV: 自动设置备份 / 邮箱 / 短链 / 提醒")]
    Mail["Email Routing Catch-All 收件解析"]
    Cron["Cron Triggers 定时推送 & 日报"]
  end

  Clip -->|存 Notion| NDB
  Clip -->|存 Notion 图片| NFile
  Clip -->|存入图床 / 真实删除| R2
  AIUI -->|零配置 SSE 流式| WAI
  AIUI -->|检索个人笔记| NDB
  UI <-->|自动备份与恢复 /api/settings| KV
  Mail --> KV
  Cron --> KV
```

---

## 快速安装与部署（3 分钟零命令行搞定）

### 🌟 方式 A：GitHub Actions 一键全自动部署（推荐）

> **无需安装任何本地环境、无需敲一行命令、无需手动查找 Account ID、无需手动创建 KV 命名空间或 R2 存储桶！**

1. **Fork 本仓库**：点击本页面右上角的 **Fork** 按钮，将仓库复制到你自己的 GitHub 账号下。
2. **只填 2 个 GitHub Secrets**：
   在你 Fork 后的仓库顶部打开 **`Settings` → `Secrets and variables` → `Actions` → `New repository secret`**：
   - **第 1 个 Secret —— `CF_API_TOKEN`**（让 Actions 自动帮你在 Cloudflare 创建和绑定资源）：
     1. 点击打开 [Cloudflare API 令牌页面](https://dash.cloudflare.com/profile/api-tokens) → 点击 **Create Token（创建令牌）**
     2. 找到 **Edit Cloudflare Workers（编辑 Cloudflare Workers）** 模板 → 点击右侧 **Use template（使用模板）**
     3. *(推荐顺手点三下以自动开启图床、免费 AI 与临时邮箱路由)*：在页面上方 **Permissions（权限）** 处点击 `+ Add more`，追加：
        - `Account（账户）` - `Workers R2 Storage` - `Edit（编辑）`
        - `Account（账户）` - `Workers AI` - `Read（读取）`
        - `Zone（区域）` - `Email Routing Rules（电子邮件路由规则）` - `Edit（编辑）`
     4. 下方 **Account Resources** 选 `Include - All accounts`，**Zone Resources** 选 `Include - All zones` → 点击底部 **Continue to summary → Create Token**，复制生成的那串 `cfat_...` 填入即可！
   - **第 2 个 Secret —— `AUTH_TOKEN`**（你自己给云端服务设的连接密码）：
     - 自己随便设一串好记的密码（例如 `ncf_my_secret_888`），填进去保存即可！
3. **点击 Actions 一键运行**：
   - 打开你仓库顶部的 **`▶ Actions`** 标签页（如提示启用 Workflows 点击绿色按钮启用）
   - 点击左侧 **`一键部署 NCF 到 Cloudflare`** → 点击右侧 **`Run workflow`**（如需绑定自定义二级域名或邮箱域名也可在弹窗里选填，不填则自动分配免费 `workers.dev` 域名）
4. **打开 `/setup` 向导页 10 秒完成安装与自动连接**：
   - 等待约 20 秒变成绿色 ✅，点进本次运行记录底部的 **Summary 摘要面板**，点击里面的 **`https://xxx.workers.dev/setup`** 专属引导链接：
   - 点 **「第 1 步：⚡ 一键安装 NCF 油猴脚本」**（需先装好 [Tampermonkey](https://www.tampermonkey.net/) 扩展）
   - 输入你刚才设的 `AUTH_TOKEN` 密码，点 **「第 2 步：🚀 验证并一键自动连接 NCF」** —— 浏览器上的 NCF 插件会自动唤醒并完成全套连接（连面板设置都不用自己手动去填！换电脑时还可直接粘贴 `ncf://connect?...` 一键口令）！
   - **后续升级同样全自动**：以后上游有新功能，你只需在 GitHub 点一下 **Sync fork**，Actions 就会自动把最新服务端与脚本同步部署到你的 Cloudflare！

---

### 连接 Notion 速记库（可选但强烈推荐）
1. 打开 [Notion Developer Connections](https://app.notion.com/developers/connections) → **New connection**，认证方式选 **API token**（内部集成，不要选 OAuth），开启 `Read / Update / Insert content`。
2. 在 Notion 目标页面右上角 `··· → Connections` 授权给刚刚创建的集成。
3. 打开网页右侧 `NCF` 悬浮球，按向导粘贴 `ntn_...` Token 并选择页面，即可自动创建「速记收件箱」数据库（且连接信息会自动备份到你的 Cloudflare 云端）。

---

### 方式 B：手动控制台或本地命令行部署（进阶用户）
详见 [`cloudflare-worker/README.md`](cloudflare-worker/README.md)，也可在本地仅凭一条命令免 Wrangler 完成全自动创建与部署：
```bash
CF_API_TOKEN="你的CF令牌" AUTH_TOKEN="你的自定义密码" node tools/auto-deploy-cf.mjs
```

---

## 临时邮箱开放 API 速查

部署后可直接浏览器访问 **`https://<你的Worker域名>/docs`** 查看在线交互调试文档（OpenAPI 规范位于 `/api/openapi.json`）。支持以下任意一种鉴权方式：
- `Authorization: Bearer <AUTH_TOKEN>`
- `X-API-Key: <AUTH_TOKEN>`
- URL 查询参数 `?token=<AUTH_TOKEN>`

| 功能 | 方法与路径 | 核心参数 |
| --- | --- | --- |
| **1. 生成邮箱** | `POST /api/mail/address` | JSON `{ "prefix": "可选前缀", "domain": "可选域名" }` |
| **2. 获取最新一封邮件** | `GET /api/mail/latest` | `?address=xxx@domain`（可选 `&since=毫秒时间戳`），直接返回提取好的 `code` 与 `verifyUrl` |
| **3. 分页获取邮件** | `GET /api/mail/messages` | `?address=xxx@domain&page=1&pageSize=10` |
| **4. 删除邮件 / 清空** | `DELETE /api/mail/messages` | `?address=xxx@domain&id=邮件ID`（不传 `id` 则清空该邮箱收件箱） |
| **5. 删除邮箱** | `DELETE /api/mail/address` | `?address=xxx@domain`（同时清理邮箱记录与收件箱全部邮件） |

---

## 常见问题说明

- **从图床管理里删除图片，会真实删除 Cloudflare 中的数据吗？**
  **会的，100% 物理删除。** 在「R2 永久图床管理」点击删除确认后，请求 `DELETE /api/r2/item?key=...` 会直接调用 Cloudflare R2 原生 `env.R2_BUCKET.delete(key)` 删除存储桶内的图片二进制文件，同时清理 Cloudflare KV `r2:meta` 中的自定义名称记录，立即释放 R2 空间且原外链立刻失效（返回 `404`）。
- **「存 Notion」和「存入图床」有什么区别？**
  两者完全独立分流：**存 Notion** 会把图片上传到 Notion 官方存储并在你的「记录」列表生成一条速记；**存入图床** 只把图片上传到你的 Cloudflare R2 永久图床并复制 Markdown 外链，可在「工具 → R2 永久图床管理」中独立按布局/名称/时间管理，不会混入 Notion 速记记录。
- **脚本更新或重装后需要重新填配置吗？**
  不需要。只要连接过一次 Cloudflare Worker，你的全套配置都会自动保存在 CF KV（`/api/settings`）中；更新脚本自动保留配置，换新浏览器也只需填入 CF Worker 地址与密钥即可一键自动恢复全部 Notion Token、推送渠道、模板与高亮。

---

## 目录结构与开发构建

```text
notion-quick-capture.user.js   # 构建产物：单文件 Tampermonkey 脚本（NCF 主程序）
src/                           # 模块化前端源码（00-header.js ~ 14-boot.js + 06-styles.css）
cloudflare-worker/
  worker.js                    # 零依赖 Cloudflare Worker 服务端（AI / R2 / 邮箱 / 同步 / 推送 / 文档 / 版本托管）
  wrangler.toml                # Wrangler 部署配置模板
  README.md                    # Cloudflare 服务端部署与绑定说明
tools/
  build.mjs                    # 零依赖模块化打包与语法校验工具
  publish-cf.mjs               # 一键将最新油猴脚本发布到 CF 云端版本管理
demo/                          # 本地离线交互演示与全套 Mock API
updates/                       # 历次版本独立更新日志
```

常用命令：

```bash
# 1. 修改 src/ 后重新打包单文件油猴脚本并执行语法检查
node tools/build.mjs

# 2. 将最新打包的脚本一键发布到你的 Cloudflare Worker（触发客户端「发现新版本」）
CF_WORKER_URL="https://你的Worker域名" CF_AUTH_TOKEN="你的密钥" node tools/publish-cf.mjs "本次更新说明"
```

---

## 快捷键

| 操作 | 默认快捷键（支持在设置中自定义） |
| --- | --- |
| 打开 / 关闭 NCF 面板 | `⌥ ⇧ N` (`Alt + Shift + N`) |
| 快速保存速记 / 提交编辑 | `⌘ / Ctrl + ↵` |
| AI 问答发送 / 换行 | `↵` / `Shift + ↵` |
| 网页图片快捷抓取 | `Alt + 左键点击图片`（或悬停大图右上角胶囊） |
| 关闭当前最上层浮窗 | `Esc` |

---

## License

[MIT](LICENSE)
