# 聊天系统第 0 阶段验收记录

日期：2026-11-05（Asia/Shanghai）。本阶段目标：中文首页真实请求 Java 健康接口；能够停止、重启并重复操作。

## 已实现

- Spring Boot Java 程序、`GET /api/health`，响应包含 `status`、`service`、`message`、`timestamp`。
- Vue 3 + TypeScript 中文首页，初次挂载自动检查，支持手动重新检查、5 秒超时、HTTP 和 JSON 格式错误提示。
- Vite `/api` 开发代理，转发到本机 Java 8080 端口。
- 项目内 JDK 21 和 Maven，前后端启动、停止、环境准备和检查脚本。
- README 启动指南、请求流程学习说明、自动化验收脚本及截图。

## 已验证

| 检查 | 实际结果 | 证据 |
| --- | --- | --- |
| JDK / javac | Temurin 21.0.13+9 / javac 21.0.13 | setup-tools 脚本实际输出 |
| Maven | 3.9.16，实际使用本项目 JDK 21 | setup-tools 脚本实际输出 |
| 后端构建 | Maven verify 成功，生成可运行 JAR | `backend/target/chat-backend-0.0.1-SNAPSHOT.jar` |
| 后端真实 HTTP 测试 | 1 项通过，0 失败，0 错误，0 跳过 | `backend/target/surefire-reports/com.example.chat.health.HealthControllerTest.txt` |
| 前端检查和构建 | vue-tsc 与 vite build 均成功 | `frontend/dist/` 实际构建产物 |
| Java 直连和代理 | 两个地址均返回 UP 和中文响应 | `evidence/stage0-result.json` |
| 真浏览器首页 | Edge 156.0.4314.58 显示“后端连接成功” | `evidence/stage0-desktop.png` |
| 后端停止 | 页面点击检查后显示中文失败，清空旧健康结果 | `evidence/stage0-backend-stopped.png` |
| 后端重启 | 点击检查后恢复成功 | `evidence/stage0-result.json` |
| 前端重启 | 停止、重启 Vite 后刷新恢复成功 | `evidence/stage0-result.json` |
| 窄屏 | 390 像素视口无横向溢出，截图已人工查看 | `evidence/stage0-mobile.png` |
| 页面脚本异常 | 未捕获异常 0 个 | `evidence/stage0-result.json` 的 pageErrors |
| 用户启动与停止脚本 | start 构建并启动 → 代理健康通过 → stop → 8080/5173 释放 → start 重启 → 健康通过 | `evidence/lifecycle-result.json` |

自动化浏览器首次检查在北京时间 10:28 左右完成，启动脚本检查随后完成。脚本验证结束时保留前后端运行，供用户打开验收；这是交付时的观察，后续退出程序或重启电脑后仍需按 README 重新启动。

## 仍需用户亲手验证

1. 打开 `http://127.0.0.1:5173`，看到中文首页和“后端连接成功”。
2. 按 README 执行停止和重新启动，确认自己能复现。
3. 通过两个终端分别启动，体验停止 Java 后端、点击检查、重启 Java 后恢复。
4. 确认已经理解：前端请求文件、Vite 代理配置、Java Controller、Vue 状态更新各负责哪一步。

自动验收证明代码在本机测试条件下运行成功，用户是否已经掌握操作需要用户反馈确认。

## 本轮取舍和已知问题

- 现有 Node 24.16.0、npm 11.13.0、Git 2.54.0.windows.1 直接复用。PyCharm 自带 JDK 25.0.3 可找到，但项目按设计书固定 JDK 21。
- JDK 与 Maven 放在 `.tools`；脚本只在当前进程设置 JAVA_HOME，不写系统 PATH，所以外部新终端直接输入 `java` 或 `mvn` 仍可能找不到。用项目脚本启动即可。
- 第一次 Maven 构建和 npm 安装需要联网，下载速度影响等待时间。依赖缓存保存在本项目中，后续通常更快。
- 沙箱内 Java 编译和 Vite 构建曾遇到访问拒绝；在获得授权的普通运行环境中已完成构建、测试。本阶段不把沙箱失败归咎于框架版本不兼容。
- 健康接口只检查当前 Java HTTP 服务可响应；尚未接数据库、登录、消息存储或 WebSocket。
- 页面不轮询后台，状态表示最近一次检查结果。停止后端后点击“重新检查”才会更新。
- 只监听 `127.0.0.1`，没有验证局域网和公网访问；只有本机可以使用当前地址。
- 测试覆盖本机 Edge，不宣称所有浏览器、所有设备均已测试；窄屏测试是桌面浏览器模拟视口。
- JUnit 启动时会出现测试依赖 Mockito 动态 Java Agent 的提示，不影响当前 JDK 21 下测试通过。后续升级 JDK 或调整测试依赖时再处理。
- 根目录尚非 Git 仓库，本轮已提供 chat-system 的 `.gitignore`，尚未创建提交。

## 验证工具

| 能力 | 观察到的状态 | 本轮用途 |
| --- | --- | --- |
| Playwright | 已作为项目开发依赖安装并成功调用 | 自动化控制本机 Edge 验收实际页面 |
| 本机 Edge | 已发现并成功启动独立测试会话 | 复用现有浏览器，未依赖额外 Chromium 下载 |

Playwright 来源：微软维护的官方项目 <https://playwright.dev/>。本阶段用于页面和停启验收，安装由 `frontend/package.json` 与 `npm ci` 管理，验证命令 `npm run test:stage0`。

## 下一阶段（计划，尚未实现）

按照设计书推进“登录与持久化”：先核实现有 MySQL 环境，锁定数据库和 MyBatis 版本，完成账号表、登录页面和正确/错误密码的验收。第 0 阶段骨架继续保留可运行。
