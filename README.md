# 一起写作 · dsh-writing

**把写作交给对话，把文稿留在眼前。** dsh-writing 是 DeepSeek Harness 的独立写作插件。你可以让 AI 起草、查找、定位和修改工作区文稿，也可以直接在编辑器里接着写。它支持 Markdown 和纯文本，提供局部撤销与重做。

English summary: dsh-writing is a standalone DeepSeek Harness writing editor for Markdown and plain text. Ask your assistant to install this repository, then draft, locate, revise, and save documents in your workspace.

## 安装

DeepSeek Harness 插件采用 npm 包格式。package.json 中的 dsh 字段声明 Web 客户端入口和 dsh.bundle.patch，Harness 会在安装插件时把补丁加载到当前 profile。

推荐使用 Harness 官方插件命令：

```sh
dsh plugin --profile web add github:ChosenEcho/dsh-writing
```

命令会从 GitHub 获取 npm 包，把它加入 web profile，并根据 package.json 中的 dsh.bundle 声明自动更新 dsh.profile.bundles。具体 profile 名称和命令选项以你安装的 Harness 版本为准，可先运行 dsh plugin --help。安装后可用 dsh plugin --profile web list 检查包名和版本。

官方参考：[Package and install a plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish.html) · [CLI plugin reference](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md)

## 通过对话安装

将仓库地址 https://github.com/ChosenEcho/dsh-writing 发给 DeepSeek Harness 中有本机 profile 文件访问权限的 AI 助手，并要求：

> 请按这个仓库的 README 安装 dsh-writing。先确认当前 DeepSeek Harness profile 和版本，再安装为独立 bundle，保留 profile 备份，重启后验证插件已加载。不要改动其他插件。

安装会修改当前 Harness profile，并通常需要重启。AI 应先检查 Harness 版本、Node.js 版本和 profile 路径，展示将要修改的文件，再执行官方插件命令。升级前备份 profile 配置和插件目录。卸载时使用 dsh plugin --profile web remove dsh-writing，只移除插件注册，保留用户文稿。

## 手动安装与兼容性

当前 0.3.0 版本面向 DeepSeek Harness Web profile，依赖 Node.js 24+ 和 Harness Web 0.3.0-rc.2 的插件接口。不同 Harness 版本的目录结构可能变化，安装前请核对宿主文档。

官方 CLI 不可用时，才使用宿主文档规定的 profile 安装方式。不要只复制 cordis.patch.yml，必须把完整 npm 包安装到 profile，并让 dsh.profile.bundles 引用 dsh-writing。

已在最新版 DeepSeek Harness Web 隔离 profile 中验证包可以加载，服务重启后保持 active，日志没有出现 dsh-writing 加载错误。该验证覆盖插件加载和宿主启动，不代表所有版本或桌面端兼容。

运行编辑器已包含在 bundle.js 中，运行时不需联网下载编辑器代码。Markdown 源码与编辑器构建文件保留在仓库中，便于审查和重建。

## 开始使用

在 Harness 会话中可以这样说：

- “帮我写一篇关于父亲的文章。”
- “打开工作区里的 notes/draft.md。”
- “找到第二次写到父亲背影的地方，改得克制一点。”
- “撤销刚才的修改。”

也可以在侧栏打开「写作」，直接编辑正文，切换「源码 / 排版」，保存或另存副本。

## 能力与限制

- 支持工作区内 UTF-8 .md 和 .txt 文件，单文件最多 1 MiB。创建文件不会覆盖同名文件。
- AI 可读取、查找、定位和局部修改文稿，并可撤销或重做最近的 AI 编辑。
- Markdown 排版只处理安全的常见语法。不会请求远程图片、渲染原始 HTML 或运行嵌入内容。
- 工具仅在当前用户输入被判断为写作相关时提供。分类采用本地中英文规则，含糊请求可能漏判。
- 编辑器未适配桌面端、跨会话记忆或跨设备暂存同步。
- 浏览器暂存只用于当前浏览器和工作区，保存状态应以工作区文件为准。

## 许可证

项目代码使用 MIT License。第三方依赖及其许可声明见 THIRD-PARTY-NOTICES.md 和 bundle.js 文件头。

## 开发与验证

要求 Node.js 24 或更高版本。

npm test
npm run build:editor

npm test 运行离线单元和模拟宿主测试，不代表真实模型体验或所有 Harness 版本均已验证。构建命令会在 markdown/ 安装锁定依赖并重新生成 bundle.js。构建后请运行 npm test，并在隔离 Harness profile 中按 Release 验收清单完成宿主复验。

## 版本与反馈

版本遵循语义化版本。每个 GitHub Release 应附带版本标签、简短变更说明、兼容 Harness 版本，以及对应源代码归档。问题反馈请在 GitHub Issues 中提供 Harness 版本、Node.js 版本、复现步骤和脱敏日志。请勿上传个人文稿、账号凭证或私密会话记录。
