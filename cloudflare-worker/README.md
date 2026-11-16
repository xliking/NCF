# Notion 速记 · Cloudflare 免费伴侣服务端部署指南

本目录包含与 `notion-quick-capture.user.js` 配套的零依赖单文件 Cloudflare Worker（[`worker.js`](./worker.js)），完全在 **Cloudflare 免费额度（Free Tier）** 内运行，解锁以下 6 项云端能力：

- **#3 R2 永久图床**：截图直传 R2，自动返回永久外链与 Markdown（无需额外绑域名也能直接通过 Worker `/r2/...` 访问）
- **#4 临时邮箱 + 验证码提取**：基于 CF Email Routing 接收 `*@你的域名` 邮件，自动解析 4–8 位验证码与激活链接并在脚本端弹窗
- **#5 定时提醒胶囊**：支持 **飞书机器人 / 邮件（Resend / SMTP2GO / Webhook）/ 企业微信机器人** 到点推送
- **#6 每日 AI 知识日报 & 随机漫步**：**默认关闭**，在脚本设置中打开开关后才会按设定时间汇总近 24h 速记 + 随机历史笔记推送
- **#8 多端配置端到端加密云同步**：客户端先通过 AES-GCM 口令加密，云端 KV 只存密文
- **#9 单条速记短链分享**：支持访问密码、过期自动销毁、以及防聊天软件预览爬虫误触发的**阅后即焚**

---

## 方式一：网页控制台 3 分钟零命令行部署（推荐）

1. **创建 KV 与 R2（按需）**
   - 登录 Cloudflare 控制台 → **Storage & Databases → KV** → 点击 *Create a namespace*，名称填 `nqc-kv`。
   - （如需图床）进入 **R2 Object Storage** → 点击 *Create bucket*，名称填 `nqc-images`。
2. **创建并粘贴 Worker 代码**
   - 进入 **Workers & Pages** → *Create application* → *Create Worker* → 命名为 `nqc-worker` → 点击 *Deploy*。
   - 点击右上角 **Edit code**，把本目录下 [`worker.js`](./worker.js) 的全部内容粘贴进去，点击右上角 **Deploy**。
3. **绑定变量与权限**
   - 回到该 Worker 的 **Settings（设置）**：
     - **Variables and Secrets**：添加一个 Secret，名称填 `AUTH_TOKEN`，值填你自己设的一串密码（待会儿填进油猴脚本）。如有临时邮箱域名可再加一个 Text 变量 `MAIL_DOMAIN` = `你的域名.com`。
     - **Bindings（绑定）**：
       - 添加 **KV Namespace**：Variable name 填 `KV`，选择刚才建的 `nqc-kv`。
       - 添加 **R2 Bucket**（可选）：Variable name 填 `R2_BUCKET`，选择 `nqc-images`。
       - 添加 **Workers AI**（可选）：Variable name 填 `AI`。
     - **Trigger Events（触发器）→ Cron Triggers**：添加定时计划 `*/5 * * * *`（每 5 分钟检查一次提醒与日报）。
4. **（如需 #4 临时邮箱）绑定 Email Routing**
   - 进入你在 Cloudflare 托管的域名 → **Email → Email Routing → Routing rules**。
   - 开启 **Catch-all address**，Action 选择 **Send to a Worker**，目标选择刚才创建的 `nqc-worker`。
5. **填入油猴脚本**
   - 打开网页上的「Notion 速记 → 设置 → Cloudflare 云端增强」，填入 Worker 地址（如 `https://nqc-worker.xxx.workers.dev`）和 `AUTH_TOKEN`，点击「测试连接」即可！

---

## 方式二：命令行一键部署（Wrangler）

```bash
cd cloudflare-worker
npx wrangler kv namespace create KV
# 将输出的 id 填入 wrangler.toml 对应位置
npx wrangler r2 bucket create nqc-images
npx wrangler secret put AUTH_TOKEN
npx wrangler deploy
```
