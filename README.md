# Notion 速记 · Quick Capture

> 网页划词存入 Notion，悬浮速记，随时翻看、编辑、删除。支持 23 种 Notion 原生区块与多个页面。

![速记面板](shots/panel.jpg)

一个单文件 Tampermonkey 油猴脚本。它不复制 Notion 的编辑器，而是把「捕捉」这件事做得足够轻：选中一段文字、点一下，或者随时打开贴在屏幕边缘的小图标。

---

## 功能

- **划词即存**：选中网页文字后出现黑色小浮窗「存入 Notion」，进入轻量保存卡片；默认存为「引用」，可切换文本、待办、代码等类型。
- **贴边悬浮速记**：速记按钮可以拖到页面任意位置；靠近浏览器左右两侧时自动缩成一条小标签，悬停再展开。点击打开玻璃质感面板，支持 `⌥⇧N` 全局唤起。输入区会撑满面板。
- **点击空白处收起**：默认开启；点击面板外的页面区域自动隐藏，也可以在设置里关闭，只保留右上角 × 收起。
- **23 种原生区块**：文本、H1–H3、无序/有序列表、待办、折叠、引用、标注、分隔线、代码、公式、表格、目录、链接页面、图片、书签、嵌入、视频、音频、文件、PDF。
- **历史记录**：从 Notion 数据库读取最近的速记，支持搜索、按类型筛选、加载更多、在 Notion 打开、编辑、删除。
- **完整编辑**：修改正文、切换区块类型、代码语言、待办完成状态，保留来源信息。
- **多个页面**：每条速记都是一个独立的 Notion 页面；右上角 `+` 还可以在存放位置下新建空白 Notion 页面。
- **深色 / 浅色 / 跟随系统**：响应系统主题，支持减少动态效果、减少透明度等偏好。
- **移动端自适应**：窄屏下自动变为近全屏底部面板，划词卡片也变为底部形式。

![记录列表](shots/records.jpg)

---

## 数据模型

首次连接时，脚本会在你选择的 Notion 页面下创建一个数据库 **「速记收件箱」**，并自动配置这些属性：

| 属性 | 类型 | 用途 |
| --- | --- | --- |
| 标题 | Title | 从内容第一行生成，便于在 Notion 中浏览 |
| 内容 | Rich text | 速记正文，供列表预览和搜索 |
| 类型 | Select | 23 种区块类型 |
| 链接 | URL | 来源网页地址 |
| 来源 | Rich text | 来源网页标题 |
| 创建时间 | Created time | 记录时间 |
| 完成 | Checkbox | 待办完成状态 |
| 语言 | Select | 代码块语言 |

每条速记在 Notion 中都是一个数据库页面，页面正文包含对应的区块。编辑时会更新正文和属性；删除时移动到 Notion 回收站，可在 Notion 中恢复。

> 插件只维护每条速记的「主区块」。如果你在 Notion 页面里额外添加了别的区块，插件编辑时会保留它们。

---

## 安装

### 1. 安装 Tampermonkey

在 Chrome / Edge / Safari / Firefox 中安装 [Tampermonkey](https://www.tampermonkey.net/)。

### 2. 创建 Notion Connection（API Token）

> **Authentication method 选 API token，不要选 OAuth。**  
> 这是给油猴脚本直接调用的静态 Token。OAuth 需要客户端 Secret 和回调服务器，纯浏览器脚本无法完成整个授权流程。

1. 打开 [Notion Developer portal → Connections](https://app.notion.com/developers/connections)，点击 **New connection**。
2. 填写 Connection name（例如「Notion 速记」），Authentication method 选择 **API token**。
3. 创建后进入 **Configuration**：
   - 复制 **API token**（通常以 `ntn_…` 或 `secret_…` 开头）；
   - 能力开启 **Read / Update / Insert content**。
4. 给这个 Connection 页面权限，二选一：
   - Developer portal → **Content access** → Edit access，选择页面；
   - 或打开 Notion 页面 → 右上角 **··· → Connections → 添加连接**。

> 如果页面没有共享给 Connection，脚本会提示「没有找到页面」或 404。  
> 如果你看到的是旧版 Integrations 页面：**New integration → Internal → 复制 Secret**，同样可用。

### 3. 安装脚本

**方式 A：直接拖入**

把 [`notion-quick-capture.user.js`](notion-quick-capture.user.js) 拖进浏览器窗口，Tampermonkey 会弹出安装页。

**方式 B：手动新建**

1. 打开 Tampermonkey 管理面板 → **+**。
2. 删除模板，粘贴 `notion-quick-capture.user.js` 的全部内容。
3. `Ctrl/Cmd + S` 保存。

### 4. 首次连接

1. 打开任意普通网页，页面边缘会出现一个小图标（默认在右侧）；悬停展开，点击打开，首次使用时自动打开连接向导。
2. 粘贴 API Token，点击「验证并继续」。
3. 选择一个已共享给 Connection 的页面，确认速记库名称。
4. 点击「创建并连接」。

脚本会在该页面下创建「速记收件箱」数据库，并保存连接信息。

> **v1.0.1 修复**：创建数据库时不再发送数据库 icon 字段。若你之前遇到 `body.icon.emoji should be ...` 这一长串 emoji 校验错误，更新脚本后重新点击「创建并连接」即可；不会重复创建数据。  
> **v1.0.2**：类型按钮固定顺序，只切换选中样式；新增「点击空白处收起」；输入区撑满面板。  
> **v1.0.3**：修复「保存中」按钮里的 loading 圆环被裁成半圆的问题，并让按钮文字与转圈图标完整显示。  
> **v1.0.4**：修复输入框 focus outline 在类型按钮上方形成横线、与文字重叠的问题；输入区与类型栏增加间距。  
> **v1.0.5**：修复点击页面空白处后，划词「存入 Notion」小浮窗不消失的问题。  
> **v1.0.6**：修复小浮窗隐藏时瞬间跳到页面左上角、造成文字一闪而过的问题。  
> **v1.0.7**：速记入口改为右侧贴边收起，默认只露出小图标，悬停展开；新增 `updates/` 独立版本记录。  
> **v1.0.8**：速记球恢复自由拖拽；拖到左右边缘会自动缩成小标签，悬停展开；面板跟随速记球位置打开。

![首次连接](shots/setup.jpg)

---

## 使用

### 新建页面

面板顶部右侧的 `+` 用来在「存放位置」页面下创建**空白 Notion 页面**。每条速记本身也会在「速记收件箱」数据库中创建一个独立页面。

> 如果 `+` 提示无法创建，先检查 Connection 是否已获得该页面权限，以及是否开启了 **Insert content**。Token 有效不等于拥有页面权限。

### 划词保存

![划词浮窗](shots/mini.jpg)

![划词小浮窗](shots/pill.jpg)

1. 在网页上选中一段文字。
2. 点击浮窗 **存入 Notion**。
3. 在弹出的小卡片里确认内容、切换类型，点击 **保存**；也可以点 **全部** 打开完整面板继续编辑。
4. 保存成功后，Toast 里的「查看」会打开记录列表。

选中文字会自动附带当前网页标题和 URL；也可以在完整面板里手动「附上来源」。

### 悬浮速记

- 点击速记球打开面板。
- **拖动速记球**可以把它放到任意位置，松手后位置会被记住。
- 靠近浏览器**左侧或右侧**边缘时，它会自动缩成一条小标签；悬停或重新拖出来即可展开。
- `⌥⇧N`（Option + Shift + N）随时打开 / 关闭面板。
- 默认点击面板外的空白区域会自动收起；可在 **设置 → 外观 → 点击空白处收起** 关闭。
- 在输入框内按 `⌘/Ctrl + ↵` 保存。
- 「速记」页可以直接写内容、选区块类型、附来源。
- 「记录」页可以搜索、筛选、编辑、删除，或直接在 Notion 中打开。

![区块选择](shots/types.jpg)

### 支持的区块

| 分类 | 区块 |
| --- | --- |
| 基础 | 文本、标题 1/2/3、无序列表、有序列表、待办事项、折叠列表、引用、标注、分隔线 |
| 进阶 | 代码、公式、表格、目录、链接到页面 |
| 媒体 | 图片、书签、嵌入、视频、音频、文件、PDF |

一些区块需要特定的输入格式：

- **表格**：用 `|` 分列、换行分行，例如：

  ```text
  项目 | 状态 | 负责人
  设计 | 完成 | 林一
  开发 | 进行中 | 团队
  ```

- **图片 / 视频 / 音频 / 文件 / PDF**：粘贴一个 `https://` 外部链接；第二行起会作为说明文字。
- **代码**：选择语言后再保存。
- **链接到页面**：粘贴 Notion 页面链接或 ID。

![编辑速记](shots/edit.jpg)

![深色模式](shots/dark.jpg)

### 移动端

窄屏下速记面板会变成近全屏的底部面板，划词卡片也改为底部卡片；触屏上记录操作按钮始终可见。

![移动端面板](shots/mobile.jpg)

### 设置

![设置面板](shots/settings.jpg)

设置分为连接、外观、快捷键、关于。外观里可以切换主题、关闭「点击空白处收起」、关闭划词浮窗或悬浮速记按钮；连接里可以更新 API Token 而不新建数据库。

---

## 快捷键

| 操作 | 快捷键 |
| --- | --- |
| 打开 / 关闭速记面板 | `⌥ ⇧ N` |
| 保存输入 | `⌘ / Ctrl + ↵` |
| 关闭最上层浮层 | `Esc` |

---

## 隐私与安全

- Token 仅存储于本机。
- 请求通过 Notion 官方 API 发送。
- 不要把 Token 发到聊天、Issue 或截图里，也不要导出包含 Token 的配置分享给别人。
- 如果 Token 泄露：先在 Notion Connection 的 **Configuration** 里刷新 / 撤销旧 Token，然后打开插件 **设置 → API Token → 更新**，粘贴新 Token。这样不会新建数据库，也不会丢失已有速记。
- 如需断开：设置 → 更换速记库 / 重新连接，或直接在 Tampermonkey 中删除脚本和存储。

---

## 设计与细节

- 玻璃质感面板、暖白纸张色、陶土色强调色；深色模式单独调色。
- 面板从速记球的方向展开（`transform-origin` 锚定），划词卡片从选区附近出现。
- 支持 `prefers-reduced-motion`、`prefers-reduced-transparency`、`prefers-contrast`。
- 使用 Shadow DOM 隔离宿主页面样式，不会被网页 CSS 污染。
- 隐藏的浮层设置 `inert`，避免键盘 Tab 进入不可见控件。

---

## 局限

- Notion API 不支持直接通过区块接口创建「HTML embed / 分栏 / 同步块」等少数类型；本脚本覆盖 23 种可写区块。空白页面请使用右上角 `+`。
- 媒体区块使用外部 URL，不支持从本地上传文件。
- 「记录」搜索与筛选针对已经加载的速记（默认最近 50 条，可加载更多）。
- 列表预览读取的是数据库的「内容」属性。如果你直接在 Notion 页面正文里修改文字，插件列表不会立即同步；通过插件编辑时会同步更新。
- 脚本默认不在 `notion.so` / `notion.com` 上运行，避免与 Notion 自身的编辑器交互冲突。
- Notion API 有频率限制；脚本遇到 429 会自动重试。
- 真实 Notion 工作区需要你自己完成 Connection 授权。本仓库的 Demo 使用本地 Mock API 验证交互和视觉效果。
- 如果创建数据库时看到 `body.icon...` 校验错误，说明你使用的是 v1.0.0 旧脚本；v1.0.1 已移除数据库图标字段。更新后重试即可。

---

## 本地演示 / 开发

不需要 Notion Token，Mock API 会模拟数据库、记录和写入。

```bash
# 在仓库根目录
python3 -m http.server 8765

# 浏览器打开
open http://127.0.0.1:8765/demo/
```

可用参数：

| URL | 效果 |
| --- | --- |
| `/demo/?panel=1` | 打开速记面板 |
| `/demo/?panel=1&tab=records` | 打开记录列表 |
| `/demo/?setup=1` | 首次连接向导 |
| `/demo/?setup=2` | Token 步骤 |
| `/demo/?type=1` | 区块选择器 |
| `/demo/?edit=1` | 编辑速记 |
| `/demo/?mini=1` | 划词保存卡片 |
| `/demo/?settings=1` | 设置页 |
| `/demo/?empty=1` | 空记录状态 |
| `/demo/?theme=dark` | 深色模式 |

Mock 数据与 API 在 [`demo/demo.js`](demo/demo.js)；它只模拟脚本用到的 Notion 接口，不会发起网络请求。

---

## 文件结构

```text
notion-quick-capture.user.js   # 可直接安装的单文件油猴脚本
README.md                      # 使用文档
PUBLISHING.md                  # Greasy Fork / 扩展商店发布指南
updates/                       # 每个版本一个独立更新文件
demo/
  index.html                   # 演示页面
  demo.js                      # 本地 Mock Notion API
shots/                         # 界面截图
tools/browser_check.py         # 本地无头浏览器验证脚本（开发用）
```

---

## 版本更新记录

从 v1.0.7 起，每次更新都在 [`updates/`](updates/) 文件夹中新增一个独立的版本文件，例如 `updates/v1.0.8.md`，不覆盖历史版本。

当前版本：**v1.0.8**。

## 技术说明

- Notion API 版本固定为 `2022-06-28`，使用经典的 `/v1/databases`、`/v1/pages`、`/v1/blocks` 接口，兼容性最好。
- 网络层使用 `GM_xmlhttpRequest`，避开浏览器对 `api.notion.com` 的 CORS 限制。
- 区块请求对象在本地构建，支持行内 Markdown（粗体、斜体、删除线、行内代码、链接）到 Notion rich text 注解的映射。
- 长文本会自动切分为多个 rich text 片段（每段 ≤ 1900 字符）。

---

## License

MIT
# Notion_Quick_Capture
