# 磁盘故障复盘与 D 盘运行

2026-12-05，干净源码构建期间 C 盘可用空间降为 0，Docker 存储报告 `input/output error` 和 `read-only file system`，随后 Java 回归出现数据库通信与 Spring 上下文错误。这是磁盘容量问题，不是必须在 C 盘开发，也不能据此认定代码通过了验收。

用户授权后，项目、缓存与 Docker 数据已迁移到 D 盘。迁移后容器写入、原数据库读取、完整回归、源码容器构建、新数据卷双网关启动及故障恢复均已实际执行。综合结果见 [本轮完成记录](interview-completion.md) 和 `docs/evidence/interview/validation-summary.json`。

## 实际目录

| 内容 | 路径 |
| --- | --- |
| 后续开发与运行 | `D:\CodexWork\chat-system` |
| Maven 依赖仓库 | `D:\DevCache\maven-repository` |
| npm 缓存 | `D:\DevCache\npm-cache` |
| Docker 实际虚拟磁盘 | `D:\DockerData\disk\docker_data.vhdx` |
| 停机备份与迁移记录 | `D:\CodexWork\chat-migration-20261205` |

Docker 原路径 `C:\Users\HW\AppData\Local\Docker\wsl\disk` 现在是指向 D 盘的 NTFS 目录联接。Docker 设置可能仍显示 C 盘路径；真正的大文件在 D 盘。不要将这个联接当成重复数据清理。Docker 程序、配置及少量日志仍在 C 盘。

本次没有依赖未生效的 Docker 设置项；尝试过但不受支持的存储配置键已移除。迁移后 C 盘恢复约 21 GB 可用空间。备份和迁移中间副本约占额外 42 GB，暂时保留。

## 数据保留

- 迁移前记录的 34 个容器 ID、16 个数据卷名称全部保留。
- 停机备份经 SHA-256 核对一致，原聊天库的 228531 条消息可读取；此数字是后续测试写入前的迁移检查值。
- 项目的 `.tools/cluster.env`、`.tools/database.env` 已随工作目录保留，应与对应数据卷一起备份。
- 原始项目目录保留；本轮交付目录是源码副本，后续开发以 D 盘工作目录为准。
- 这些检查覆盖本次迁移与聊天项目，不代表其他 Docker 应用的业务验收。

不要为了修复环境执行数据卷清空或全局 Docker 清理。也不要重新生成随机密码去连接已有卷。

## 日常运行与验收

在 `D:\CodexWork\chat-system` 打开 PowerShell：

```powershell
node scripts/start-local.mjs
node scripts/start-local.mjs status
node scripts/diagnose.mjs metrics
node scripts/start-local.mjs stop
```

页面地址为 `http://127.0.0.1:5190/`。停止保留数据卷。交付目录另有 `start-chat-on-d.ps1`，会设置 D 盘缓存并进入工作目录；`-Check` 执行完整后端回归与前端构建。

需要重新验收时，按顺序执行；故障测试、诊断重启和负载测试不要并行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\check.ps1
node frontend/tests/cluster.mjs
node frontend/tests/cluster-operations.mjs
node scripts/verify-clean-local.mjs
node frontend/tests/cluster-ui.mjs
node frontend/tests/cluster-faults.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-load-matrix.ps1 -Profile Extended
```

`check.ps1` 每次创建新的 `chat_verify_*` 测试库，避免磁盘故障中断后残留事件污染 Outbox 用例。库名写入 `.tools/last-verification.json`，测试库保留供排查，不清空演示数据。干净启动测试使用新源码快照、新配置和新卷，结束后停止临时环境。

完整回归成功后，运行 `scripts/record-local-verification.ps1` 核对测试与部署 JAR 的应用类/资源。只有最终三组负载及其他验收都通过，才用其实际目录执行 `scripts/summarize-interview.mjs`。历史磁盘故障、旧负载失败证据继续保留，不覆盖为成功。
