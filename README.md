# Zotero AI Sider

一个为 Zotero 提供常驻 AI 侧边栏的插件，当前同时支持 Gemini 和 ChatGPT。

## 项目简介

`Zotero AI Sider` 会在 Zotero 右侧挂载一个 AI 侧边栏，并让 `Gemini` 和 `ChatGPT` 同时在后台保持加载状态。这样切换模型时不需要重新打开网页，更适合阅读论文时边看边问。

这个插件主要面向 Zotero PDF 阅读场景，支持：

- 将划词内容直接插入到 AI 对话框
- 自定义划词菜单按钮、提示词和插入方式
- 对选中的术语做“名词解释”
- 将当前 PDF 发送给当前激活的 AI 页面
- 用全局快捷键快速切换侧边栏和模型

## 主要功能

- Zotero 内嵌常驻 AI 侧边栏
- 同时挂载 Gemini 和 ChatGPT
- PDF 划词菜单
- 每个划词按钮单独设置名称、提示词、插入逻辑
- 内置“名词解释”功能
- 传输当前 PDF
- 可拖拽调整侧边栏宽度
- 全局快捷键
- 简化设置页
- 侧边栏网页内简化右键菜单

## 截图

### ChatGPT 名词解释

左侧是 Zotero PDF 阅读器中的划词菜单，右侧是自动拼好的名词解释提示词插入到 ChatGPT 对话框中的效果。

![ChatGPT 名词解释](docs/screenshots/chatgpt-noun-explainer.png)

### Gemini 名词解释

同样的划词流程在 Gemini 中的效果，提示词会被直接插入输入框中。

![Gemini 名词解释](docs/screenshots/gemini-noun-explainer.png)

### 设置界面

可以直接在设置页中配置快捷键、划词菜单、名词解释和 PDF 提示词。

![设置界面](docs/screenshots/preferences.png)

## 默认快捷键

- `Ctrl + E`：打开或收起侧边栏
- `Ctrl + D`：传输当前 PDF
- `Tab`：切换 `Gemini / ChatGPT`

所有快捷键都可以在 `编辑 -> 设置 -> Zotero AI Sider` 中修改。

## 安装方法

### 从 Release 安装

1. 在 GitHub Releases 下载最新的 `.xpi`
2. 打开 Zotero
3. 进入 `工具 -> 插件`
4. 点击右上角齿轮
5. 选择 `Install Add-on From File...`
6. 选择下载好的 `.xpi`
7. 重启 Zotero

### 本地构建安装

```bash
npm install
npm run build
```

构建完成后，安装下面目录中的 `.xpi` 文件：

```text
.scaffold/build/
```

## 使用说明

### 打开侧边栏

使用 `Ctrl + E` 打开或隐藏右侧 AI 侧边栏。

### 划词发送到 AI

在 Zotero PDF 阅读器中选中文本后，会弹出划词菜单。点击对应按钮后，插件会把你配置好的提示词和选中文本一起插入到当前激活的 AI 页面中。

### 名词解释

如果在设置中启用了“名词解释”，划词菜单会额外出现一个“名词解释”按钮。点击后，插件会尽量读取所选术语所在段落，并生成类似下面的提问：

```text
解释“段落内容”中的“术语”是什么意思？
```

### 传输当前 PDF

使用 `Ctrl + D` 可以打开侧边栏，并把当前 PDF 连同你设置的 PDF 提示词一起发送到当前 AI 页面。

### 切换模型

默认使用 `Tab` 在 `Gemini` 和 `ChatGPT` 之间切换。这个快捷键是全局生效的，默认优先级高于 Zotero 自己的 `Tab` 行为。

## 设置项

在 `编辑 -> 设置 -> Zotero AI Sider` 中可以配置：

- 快捷键
- 划词菜单按钮名称
- 划词提示词
- 每个划词按钮的插入逻辑
- 是否启用“名词解释”
- PDF 提示词

## 开发

### 启动开发模式

```bash
npm install
npm run start
```

### 类型检查

```bash
npm run typecheck
```

### 构建

```bash
npm run build
```

### 发布

```bash
npm run release
```

## 项目结构

```text
addon/                           插件静态资源、manifest、设置页
docs/screenshots/                README 截图目录
src/hooks.ts                     窗口生命周期、快捷键、划词菜单
src/modules/sidebar.ts           AI 侧边栏、网页注入、模型切换
src/modules/prompt-settings.ts   提示词与菜单配置读取
src/modules/shortcut-settings.ts 快捷键配置读取
```

## 兼容性

- Zotero 7.x
- Zotero 8.x

## 注意事项

- 需要你自己登录 Gemini 和 ChatGPT
- 插件依赖当前网页结构；如果 Gemini 或 ChatGPT 改版，注入逻辑可能需要调整
- 如果你不想用 `Tab` 覆盖 Zotero 自己的行为，可以在设置页里改成别的快捷键

## 开源前说明

如果你现在直接在文本编辑器里打开 `README.md`，看到的是 Markdown 源文件，不会像网页那样直接渲染图片。  
图片会在下面这些场景里正常显示：

- GitHub 仓库首页
- GitHub 的 README 预览
- 支持 Markdown 预览的编辑器

## License

[MIT](./LICENSE)
