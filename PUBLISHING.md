# 发布与上架指南

> 先说结论：**油猴脚本不是 Chrome 扩展，不能直接提交到 Chrome Web Store。**
> 油猴脚本的「市场」主要是 **Greasy Fork / OpenUserJS / Userscript.Zone**；想上 Chrome 应用商店，需要先把脚本包装成浏览器扩展。

---

## 一、最推荐：Greasy Fork

Greasy Fork 是用户量最大的油猴脚本站，也是搜索引擎和 Userscript.Zone 的主要索引源。

### 1. 注册账号

打开 [Greasy Fork](https://greasyfork.org/)，注册并验证邮箱。

### 2. 发布脚本

1. 登录后点击右上角头像 → **Post script**（发布脚本）。
2. 粘贴 `notion-quick-capture.user.js` 的完整代码。
3. 填写：
   - **Script name**：`Notion 速记 · Quick Capture`
   - **Description**：见下方「推荐文案」
   - **Language**：中文
   - **License**：MIT
4. 提交后等待审核/自动发布。
5. 发布成功后会得到一个 Greasy Fork 脚本页 URL，这就是别人安装和搜索到的入口。

### 3. 更新版本

以后每次修改脚本：

1. 把文件头部的 `@version` 从 `1.0.8` 改成 `1.0.9`（或更高的语义化版本）。
2. 在 Greasy Fork 脚本页点 **Edit script**，粘贴新代码并保存。
3. 用户会在 Tampermonkey 中自动收到更新。

> 在 Greasy Fork 发布时不需要自己添加 `@downloadURL` / `@updateURL`，Greasy Fork 会托管更新。  
> 只有自己用 GitHub 分发时，才需要设置这两个字段。

### 4. 搜索关键词

Greasy Fork 会按标题、描述和语言检索。标题和描述里包含这些词就更容易被搜到：

`Notion`、`速记`、`Quick Capture`、`划词`、`剪藏`、`笔记`、`Tampermonkey`、`23 种区块`

---

## 二、推荐文案

### 简短描述

> 网页划词一键存入 Notion，可拖拽的贴边速记；支持 23 种 Notion 原生区块、历史记录搜索/编辑/删除、代码语言、待办、表格、图片书签与多页面。

### 完整描述

```text
Notion 速记 · Quick Capture

把网页上的灵感和文字，轻量地收进 Notion。

功能：
• 划词保存：选中文字 → 存入 Notion，默认引用，可切换文本/待办/代码等
• 贴边速记：按钮可拖动到任意位置，靠近左右边缘自动缩成小标签，悬停展开；⌥⇧N 随时唤起
• 23 种 Notion 原生区块：标题、列表、待办、折叠、引用、标注、代码、公式、表格、目录、链接页面、图片、书签、嵌入、视频、音频、文件、PDF
• 记录管理：搜索、筛选、编辑、删除、在 Notion 打开
• 自动创建「速记收件箱」数据库，每条速记都是独立 Notion 页面
• 新建空白 Notion 页面
• 深色模式、移动端布局、点击空白处收起

首次使用：
1. 在 Notion 创建一个 Internal Connection（API token）
2. 把目标页面共享给这个连接
3. 在脚本向导里粘贴 Token，选择页面

Token 仅存储于本机。

源码 / 说明：
<你的 GitHub 地址>

截图：
<你的截图链接>
```

> 把 `<你的 GitHub 地址>` 和截图链接换成你自己的地址。

---

## 三、OpenUserJS

[OpenUserJS](https://openuserjs.org/) 是另一个老牌用户脚本站：

1. 注册账号。
2. 点击 **New Script**。
3. 粘贴同一份代码，填写名称、描述、许可证。
4. 提交发布。

它的用户量不如 Greasy Fork，但可以作为第二个入口，也支持从 GitHub 同步脚本。

---

## 四、Userscript.Zone

你截图里的 **Userscript.Zone 不是脚本托管站**，而是一个用户脚本搜索/索引站。它主要收录：

- Greasy Fork
- OpenUserJS
- GitHub / Gist

所以正确顺序是：

1. 先把脚本发布到 Greasy Fork（推荐）或 OpenUserJS；
2. 等待 Userscript.Zone 抓取/索引；
3. 在 Userscript.Zone 里搜索脚本名称或作者，确认是否已经收录。

如果长时间没有收录，可以通过站点底部的 **Give Feedback** 提交脚本 URL，请站长抓取。不要把它当成上传后台。

---

## 五、GitHub 自托管

如果你希望自己控制安装地址，可以：

1. 新建 GitHub 仓库，例如 `notion-quick-capture`。
2. 上传：
   - `notion-quick-capture.user.js`
   - `README.md`
   - `LICENSE`
   - `shots/`
3. 用户可以直接打开 raw 的 `.user.js` 链接安装。
4. 在脚本头部增加：

```js
// @homepageURL  https://github.com/你的用户名/notion-quick-capture
// @supportURL   https://github.com/你的用户名/notion-quick-capture/issues
// @downloadURL  https://raw.githubusercontent.com/你的用户名/notion-quick-capture/main/notion-quick-capture.user.js
// @updateURL    https://raw.githubusercontent.com/你的用户名/notion-quick-capture/main/notion-quick-capture.user.js
```

这样 Tampermonkey 可以检查 GitHub 上的新版本。

> 如果你同时在 Greasy Fork 发布，优先让 Greasy Fork 托管更新，不要两套更新源混用。

---

## 六、想上 Chrome 应用商店？

Chrome Web Store 不接受 `.user.js` 文件，只接受浏览器扩展包（`.zip` / `.crx`）。要上架需要：

1. 把脚本改造成 Manifest V3 扩展：
   - `manifest.json`
   - content script（划词、悬浮面板）
   - service worker（调用 Notion API）
   - options page（Token / 数据库配置）
   - `chrome.storage` 替代 `GM_*`
2. 注册 [Chrome Web Store Developer](https://chrome.google.com/webstore/devconsole)（一次性 5 美元）。
3. 准备：
   - 512×512 图标
   - 至少 1 张截图
   - 隐私政策
   - 权限说明（为什么需要 `https://api.notion.com` 和全站页面权限）
4. 提交审核。

这会比 Greasy Fork 麻烦很多，而且审核可能质疑「全站页面权限 + 访问 Notion Token」的组合。对于个人工具，**Greasy Fork 是更现实的「上架」方式**。

---

## 七、发布前检查清单

- [ ] 文件里没有真实 Notion Token
- [ ] `@license MIT` 已保留
- [ ] `@namespace` 改成你自己的 GitHub/主页地址
- [ ] `@version` 是当前版本
- [ ] 截图里没有 Token、邮箱等隐私信息
- [ ] README 里说明了需要 Notion 连接和 Token
- [ ] 没有把 `ntn_...` / `secret_...` 写进代码
- [ ] 没有混淆/压缩代码
- [ ] 在 Greasy Fork 选择 MIT License
- [ ] 发布后用自己的小号或未登录浏览器实际安装测试一次

---

## 八、最短路径

如果你只想要「别人能搜到并安装」：

1. 注册 Greasy Fork；
2. Post script；
3. 标题写 `Notion 速记 · Quick Capture`；
4. 描述里带 Notion / 速记 / Quick Capture / 划词；
5. 发布；
6. 把 Greasy Fork 链接发给别人；
7. 等 Userscript.Zone 自动收录。

这是成本最低、最容易被搜到的方式。
