# 一起写作 · dsh-writing

<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/dsh-writing/main/icons/icon.png" width="112" height="112" alt="一起写作"></p>

<p align="center"><strong>把写作放进对话，也把文稿留在眼前。</strong><br>Standalone DeepSeek Harness editor for Markdown and plain-text documents.</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Together With Me</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">插件索引</a></p>

---

## 插件简介

dsh-writing 是 DeepSeek Harness 的独立写作编辑器。你可以让 AI 起草、查找、定位和修改工作区文稿，也可以直接在编辑器里接着写。

## 安装

运行以下 Harness 官方 CLI 命令安装到 Web profile。

    dsh plugin --profile web add github:ChosenEcho/dsh-writing

也可将仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 和 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 dsh plugin --profile web remove dsh-writing，不会删除工作区文稿。

## 对话示例

- “帮我写一篇关于父亲的文章。”
- “打开 notes/draft.md，找到第二次写到父亲背影的地方。”
- “把这段改得克制一点，然后撤销上一步。”

## 主要能力

- 编辑 UTF-8 Markdown 和纯文本文件，单文件上限为 1 MiB。
- 通过对话读取、查找、定位、插入、替换或删除文本，并支持 AI 编辑的撤销与重做。
- 在 Markdown 排版与源码间切换，保存或另存副本。
- 安全渲染常见 Markdown，不加载远程图片、不渲染原始 HTML，也不运行嵌入内容。

## 兼容性与限制

面向 Harness Web profile，Node.js 24+，并声明依赖 @deepseek-ai/dsh-tools。0.3.6 面向 Harness Web 0.3.0-rc.3，隔离复验使用本地模拟模型。这不代表真实模型质量、桌面端或所有 Harness 版本均已验证。启用后始终提供写作工具，由模型根据对话决定何时使用。浏览器暂存仅在当前浏览器和工作区有效，工作区文件是保存依据。

## 构建与测试

    npm test
    npm run build:editor

构建过程在 markdown/ 使用锁文件安装依赖。编辑器产物已包含在 bundle.js 中。第三方许可见 THIRD-PARTY-NOTICES.md。离线测试和构建不能单独证明所有模型、宿主版本或设备上的表现。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文稿、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。

## 0.3.2

Fix Desktop HTTP requests after the Host validates the application origin and strips Origin and Sec-Fetch-Site. Preserve Host authentication, custom request headers, POST-only access and explicit origin checks. Added HTTP regression coverage. Offline tests passed. Full Desktop UI workflow remains unverified.

## 0.3.3

写作工具常驻，切换稿件时确认正文。升级后请完整重启 Harness，以便前后端同时生效。持续断线仍可能超时。

## 0.3.4 至 0.3.5

更新版本及安装包图标。

## 0.3.6

- 另存副本成功后清理本次修改对应的暂存。已经自动保存到原件的改动不会回退。
- 每个编辑窗口独立暂存。同一会话只有一份暂存且文件版本未变时自动恢复。其他会话、旧版或存在冲突的暂存可按时间和摘要选择。想同时保留两份内容时，选择「另存暂存」。选择「恢复暂存」后保存或切稿会更新原文件。
- 暂存保存在当前浏览器中，清理站点数据会丢失暂存。存储不足时请保持页面打开并先复制正文。升级前保存文稿并完整重启 Harness。
- 修复长稿分页拆分字符、无效定位参数和同轮关闭后重开。编辑失败后停止并报告。安装包排除本机构建依赖。
