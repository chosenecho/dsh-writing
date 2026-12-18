# 测试

本仓库遵循 [Try Together 测试约定](https://github.com/ChosenEcho/try-together/blob/main/docs/testing.md)，包括分层、放行门槛、报告格式和测试规则。

## 本地

将 [try-together](https://github.com/ChosenEcho/try-together) 与本仓库并排检出。

~~~powershell
npm test                                          # L1 单元测试，唯一入口
node ../try-together/testkit/check_plugin.mjs .   # L0 静态检查
~~~

`npm test` 会先安装 `markdown/` 的依赖。直接运行 `node --test` 会因缺少 `@lezer/markdown` 而失败。

## 实际宿主和真实模型

L2 至 L4 由 try-together 的 testkit 运行。
