# Usage Insights Desktop 冒烟验收

- 记录日期：2026-12-05
- 状态：**真实 Desktop 验收未执行**
- 原因：用户明确要求“不要安装到我的电脑里”，因此本轮不安装或启用插件、不写 DSH profile、不运行依赖安装，也不读取个人会话数据。

## 已执行的默认验证

在项目根目录、Node.js v24.16.0 下执行：

- `npm test`：237 个用例，235 通过、0 失败、2 个真实缓存用例按默认条件跳过。
- `npm run check`：`usage-insights` 与 `session-search` 均为 0 错误、0 警告。
- `git diff --check`：无 whitespace 错误。
- `node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights`：在面板各任务检查点均为 0 错误、0 警告。

这些结果覆盖模拟 Host、纯逻辑、报告契约、模拟 Client，以及 devkit 输出根/嵌套/失效符号链接的临时目录安全回归；不证明真实 Loader、React 渲染或 Desktop 下载链路。

## 未执行的 Desktop 项目

以下项目均因上述授权边界未执行：

- 插件安装、bundle 启用与 Host active 状态。
- 面板打开、slot crash 与 Client 模块同步检查。
- 工作区选择、清除和时间窗组合的真实 GUI 操作。
- summary/workspace/daily/sessions 四种 CSV 的真实浏览器下载及 sessions 行数核对。
- 缺缓存警告在真实数据上的出现和消失。
- zh/en、亮/暗主题、窄面板和真实 GET/HEAD 验证。
- 真实日志、截图或脱敏 GUI 证据采集。

未运行 `dsh-devkit install`，未用 Web/ACP 结果替代 Desktop，也未将本文件写成通过记录。后续若要完成验收，需要用户单独明确授权真实安装及相应 profile 操作。

## 当前结论

面板与 devkit 路径安全代码及默认自动验证已完成，但 **GUI 未验收**。本文件不构成真实 Desktop 兼容或发布完成的证明。
