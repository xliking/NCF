# NCF · Cloudflare 免费服务端部署与接口指南

本目录包含与 **NCF（Notion × Cloudflare 云端工作台）** 配套的零依赖单文件 Cloudflare Worker（[`worker.js`](./worker.js)），完全在 **Cloudflare 免费额度（Free Tier）** 内运行，解锁以下全套云端能力：

- **零配置免费 AI 网关（`/api/ai/v1/chat/completions`）**：连接 Worker 后，「询问 AI」与「划词翻译」免填任何密钥即可直接调用 Cloudflare 免费大模型（支持 SSE 流式输出）
- **全部设置自动云端保存（`GET / PUT /api/settings`）**：自动备份 Notion Token、数据库、推送渠道、邮箱列表、模板、黑名单与网页永久高亮，脚本更新或换浏览器连接即自动恢复
- **R2 永久图床与管理（`/api/r2/*` + `/r2/*`）**：支持直传图片、列表查询、在线改名，以及**真实物理删除**（同步调用 `R2_BUCKET.delete(key)` 与清理 KV `r2:meta`）
- **临时邮箱接码 + 开放 API 文档（`/api/mail/*` + `/docs`）**：基于 CF Email Routing 接收 `*@你的域名` 邮件，自动解析验证码与验证链接，内置 `/docs` 在线交互接口文档与 `/api/openapi.json`
- **定时多渠道推送 & 每日知识日报（`/api/reminders` + `/api/digest/*`）**：通过 Cron Triggers 准点并发推送至飞书机器人、企业微信机器人与邮件（Resend / SMTP2GO / Webhook）
- **在线版本托管与源码查看（`/code` + `/notion-quick-capture.user.js` + `/ncf.user.js`）**：浏览器直接查看最新脚本源码、复制代码或一键触发 Tampermonkey 更新
- **端到端加密同步槽（`/api/sync/:slot`）& 阅后即焚私密短链（`/s/:id`）**

---

## 🌟 方式零：GitHub Actions 零命令行全自动部署（最适合新手小白！）

无需本地装 Node.js / Wrangler，无需手动查 `Account ID`，无需自己去控制台建 KV 或 R2！[`../.github/workflows/deploy-cloudflare.yml`](../.github/workflows/deploy-cloudflare.yml) 配合 [`../tools/auto-deploy-cf.mjs`](../tools/auto-deploy-cf.mjs) 会自动完成一切：

1. **Fork 本仓库** 到你的 GitHub 账号。
2. 进入仓库 **Settings → Secrets and variables → Actions → New repository secret**，添加 **2 个密钥**：
   - `CF_API_TOKEN`：前往 [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token** → 选择 **Edit Cloudflare Workers** 模板（建议在 Permissions 追加 `Account - Workers R2 Storage - Edit` 和 `Account - Workers AI - Read`；Account Resources 选 `All accounts`，Zone Resources 选 `All zones`）。
   - `AUTH_TOKEN`：你自己随便起一串访问密码（如 `ncf_secret_123456`）。
3. 进入仓库顶部的 **Actions** → 选择 **🚀 一键部署 NCF 到 Cloudflare（小白免配置）** → 点击 **Run workflow**。
4. 部署完成后打开运行页面的 Summary 摘要，点击里面的 **`https://<你的Worker>/setup`** 向导链接：
   - 一键安装专属于你的油猴脚本（自动指向你自己的更新源）
   - 输入 `AUTH_TOKEN` 点击 **「🚀 验证并一键自动连接 NCF」**，插件会自动完成绑定！

---

## 方式一：网页控制台手动部署

1. **创建 KV 与 R2**
   - 登录 Cloudflare 控制台 → **Storage & Databases → KV** → *Create a namespace*，名称填 `nqc-kv`。
   - 进入 **R2 Object Storage** → *Create bucket*，名称填 `nqc-images`。
2. **创建并粘贴 Worker 代码**
   - 进入 **Workers & Pages** → *Create application* → *Create Worker* → 部署后点击右上角 **Edit code**，将 [`worker.js`](./worker.js) 的全部内容粘贴进去并点击 **Deploy**。
3. **配置变量与绑定（Settings → Bindings / Variables）**
   - **Secret 密钥**：添加 `AUTH_TOKEN`（自定义一串高强度访问密钥，供 NCF 脚本与 API 鉴权使用）。
   - **Plaintext 变量（可选）**：
     - `MAIL_DOMAIN`：你的临时邮箱域名，如 `example.com`
     - `R2_PUBLIC_BASE`：自定义图床外链前缀，如 `https://你的Worker域名/r2`
   - **Bindings 资源绑定**：
     - **KV Namespace**：变量名填 `KV` → 绑定 `nqc-kv`
     - **R2 Bucket**：变量名填 `R2_BUCKET` → 绑定 `nqc-images`
     - **Workers AI**：变量名填 `AI`
   - **Triggers → Cron Triggers**：添加 `*/1 * * * *`（每分钟检查定时推送）或 `*/5 * * * *`。
4. **绑定临时邮箱路由（Email Routing）**
   - 进入你的 Cloudflare 域名 → **Email → Email Routing → Routing rules** → 开启 **Catch-all address** → Action 选择 **Send to a Worker** → 选择该 Worker。
5. **连接 NCF 脚本**
   - 打开任意网页上的 `NCF → 工具`（或 `设置 → CF Worker 连接配置`），填入 Worker 地址与 `AUTH_TOKEN` 保存，所有云端功能与免费 AI 即刻生效！

---

## 方式二：Wrangler 命令行部署

```bash
cd cloudflare-worker
npx wrangler kv namespace create KV
npx wrangler r2 bucket create nqc-images
npx wrangler secret put AUTH_TOKEN
npx wrangler deploy
```

发布最新油猴脚本版本到 Worker 在线更新中心：

```bash
CF_WORKER_URL="https://你的Worker域名" CF_AUTH_TOKEN="你的密钥" node ../tools/publish-cf.mjs "版本更新说明"
```
