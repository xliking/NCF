# NCF · 线上构建、部署与同步指南（AI / 开发者通用手册）

本文档用于说明在修改本项目代码后，如何**重新构建油猴脚本、部署 Cloudflare Worker 服务端、发布线上版本，以及如何让其他 AI 助手自动完成线上同步**。

> [!CAUTION]
> **密钥安全规范**：本仓库已配置 [`.gitignore`](.gitignore) 自动忽略 `.env.local` 与 `DEPLOY.local.md`。**严禁**将真实 `CF_API_TOKEN`、`CF_AUTH_TOKEN` 或 `Notion Token` 直接写入本文件（`DEPLOY.md`）或任何会被 Git 追踪提交到 GitHub 的源码与配置文件中。

---

## 一、快速决策：修改了什么，就执行哪一步

| 本次修改范围 | 需要执行的脚本 | 作用 |
| :--- | :--- | :--- |
| 只改了前端源码 `src/*` | `node tools/build.mjs` → `node tools/publish-cf.mjs` | 重新打包单文件脚本，并推送新版源码与版本号到线上 `/api/version` 与 `/ncf.user.js`（触发客户端发现新版本与免刷新热升级） |
| 只改了服务端 `cloudflare-worker/worker.js` | `node tools/auto-deploy-cf.mjs` | 更新 Cloudflare Worker 路由、KV/R2/AI 绑定与 Cron 定时器 |
| **同时改了 `src/*` 与 `worker.js`（或不确定改了哪些）** | **`node tools/auto-deploy-cf.mjs` → `node tools/publish-cf.mjs`** | 全量构建、更新 Worker 并发布最新脚本版本（推荐，幂等安全） |

---

## 二、环境与环境变量准备

本地私有密钥与生产环境参数保存在被 Git 忽略的本地文件中（二选一，内容互通）：
- **`.env.local`**：供终端 `source .env.local` 一键导入环境变量。
- **`DEPLOY.local.md`**：供开发者与其他 AI 助手直接阅读的私有配置凭证文档。

需要的环境变量说明：

| 变量名 | 用途 | 适用工具 |
| :--- | :--- | :--- |
| `CF_API_TOKEN` | Cloudflare REST API 令牌（用于更新 Worker 脚本与写 KV） | `tools/auto-deploy-cf.mjs` |
| `CF_ACCOUNT_ID` | Cloudflare Account ID（不传也会自动探测） | `tools/auto-deploy-cf.mjs` |
| `AUTH_TOKEN` / `CF_AUTH_TOKEN` | 自定义 Worker API 鉴权密码 | `auto-deploy-cf.mjs` & `publish-cf.mjs` |
| `WORKER_NAME` | 目标 Cloudflare Worker 名称 | `tools/auto-deploy-cf.mjs` |
| `CUSTOM_DOMAIN` | Worker 绑定的自定义域名（不含 `https://`） | `tools/auto-deploy-cf.mjs` |
| `MAIL_DOMAIN` | 临时邮箱主域名（不含 `@`） | `tools/auto-deploy-cf.mjs` |
| `CRON_SCHEDULE` | 定时任务 Cron 表达式（如 `*/5 * * * *`） | `tools/auto-deploy-cf.mjs` |
| `CF_WORKER_URL` | 已上线 Worker 完整地址（如 `https://your-worker.example.com`） | `tools/publish-cf.mjs` |

---

## 三、标准同步流程（可直接复制执行）

### 1. 修改版本号与更新日志（重要）
如果本次改动需要向浏览器端推送更新提示，发布前请务必同步修改版本号（**三处保持一致**）：
1. `src/00-header.js` 中的 `// @version      X.Y.Z`（**禁止修改 `@name` 与 `@namespace`**，否则 Tampermonkey 本地存储隔离会丢配置）。
2. `src/01-constants-i18n.js` 中 `APP.version: 'X.Y.Z'`。
3. 新建对应版本的更新日志 `updates/vX.Y.Z.md`。

### 2. 构建与语法校验
```bash
node --check cloudflare-worker/worker.js && node tools/build.mjs
```
- `tools/build.mjs` 会将 `src/00-header.js` ～ `src/14-boot.js`、`06a-styles-core.css`、`06b-styles-panel.css` 按顺序拼接生成根目录产物 `notion-quick-capture.user.js`，并自动执行语法检查。

### 3. 导入本地变量并部署到 Cloudflare 线上
```bash
set -a && source .env.local && set +a

# 全量部署 Worker + KV/R2/AI/Cron 绑定 + 上传托管脚本
node tools/auto-deploy-cf.mjs

# 更新 /api/version、/code、/script/raw.txt 与 R2 中的发布记录（写入简短 changelog）
node tools/publish-cf.mjs "vX.Y.Z：本次更新摘要说明"
```

### 4. 验证线上是否真正生效
> [!NOTE]
> Cloudflare KV 全球边缘节点存在约 **5～30 秒**的最终一致性同步延迟；刚执行完发布立刻 `curl /api/version` 若仍看到旧版本号，等待数秒加随机查询参数 `?t=$(date +%s)` 再请求即可看到最新版。

```bash
# 1. 校验云端脚本版本号与更新时间
curl -sS "${CF_WORKER_URL}/api/version?t=$(date +%s)" | head -c 400

# 2. 校验 Worker 健康状态与各项绑定 (kv / r2 / ai / rag)
curl -sS -H "Authorization: Bearer ${CF_AUTH_TOKEN}" "${CF_WORKER_URL}/api/ping"

# 3. 校验对外下载脚本头部 @version
curl -sS "${CF_WORKER_URL}/ncf.user.js?t=$(date +%s)" | head -n 10
```

### 5. 提交 Git 与触发 GitHub Actions 自动同步（可选）
本仓库已配置 [`.github/workflows/deploy-cloudflare.yml`](.github/workflows/deploy-cloudflare.yml)。当本地提交并推送到 GitHub `main` 分支，且仓库已在 `Settings → Secrets and variables → Actions` 配好 `CF_API_TOKEN` 与 `AUTH_TOKEN` 后，Actions 会自动执行部署。

```bash
# 提交前先检查不包含真实密钥
git status -s
git push origin main
```

---

## 四、给其他 AI 助手的标准化提示词（可直接复用）

当你开启一个新的 AI 会话（如 Antigravity / Claude Code / Cursor / Codex）接手本项目时，只需直接对它说：

> 请阅读项目根目录下的 [`DEPLOY.md`](DEPLOY.md) 和本地私密配置 [`DEPLOY.local.md`](DEPLOY.local.md)（或 `.env.local`），按其中流程完成代码语法检查、重新打包构建，并把最新的客户端脚本和 Cloudflare Worker 服务端部署发布到线上、校验 `/api/version` 与 `/api/ping` 生效。注意不要把 `.env.local` 或 `DEPLOY.local.md` 中的任何密钥提交到 Git 或写入公开文档。
