# 暂停与继续记录

## 2026-12-06 续接后的当前状态

已按用户要求恢复项目，从头完成新的 30 分钟长测，负载目录 `load-2026-12-06T00-31-20-918Z`。180000 条消息保存、900000 次实时设备投递完整，500 条连接持续在线。实时帧 P50/P95/P99 为 205.46/348.60/571.10 ms，最慢设备 P99 572.00 ms。1 秒中间目标通过，500 ms 目标未通过；`validation-summary.json` 当前状态为 `LATENCY_TARGET_NOT_MET`。

本轮验证、审计分析和报告更新已完成，源码副本与 ZIP 的最新校验以交付目录下 `deliverable-copy-verification.json`、`chat-system-complete.verification.json` 为准。当前没有后台压测进程；主演示环境已恢复运行，干净启动临时环境仍停止。GitHub 继续暂缓。后续若继续追求 500 ms，应先读 `performance-tuning.md` 当前版本一节和全量审计证据，避免重复把已经完成的长测当作待补。

132 项 Java 测试和功能等回归沿用同一代码版本的已完成结果；2026-12-06 重新核对了 148 个应用类/资源与运行 JAR 一致，新增的是完整长测和报告生成验证，没有声称当天重新执行了全部 Java/故障/UI 回归。开发仍以 D 盘目录为准。

## 2026-12-05 暂停时的历史记录

下方保留当晚的状态与续接步骤，其中“待长测”“容器已停止”等描述仅指暂停时，当前结果以上节和综合报告为准。

保存日期：2026-12-05（北京时间）。用户因休息和电脑发热要求暂停；当晚不在后台继续压测。

## 当前目录

- 后续开发以 `D:\CodexWork\chat-system` 为准。
- 本次交付副本及 ZIP 位于 `C:\Users\HW\Documents\Codex\2026-12-05\x20-zhe\outputs`。
- 原项目 `C:\Users\HW\Documents\Codex\2026-11-16\zhe\outputs\chat-system` 保留。
- Maven/npm 缓存使用 `D:\DevCache`。Docker 数据在 `D:\DockerData\disk\docker_data.vhdx`；旧 C 盘路径是正在使用的目录联接，不是重复数据，不要删除。
- 用户明确暂缓 GitHub；不发布、不创建仓库、不配置 GitHub Actions，不使用子代理。

## 已完成并验证

已实现 Outbox 单探测、有界并行发布和转发、联合权限 SQL、本机连接索引、Redis 连接池、阶段指标，以及正文只向实际订阅的会话定向发送。多端同步、持久提交、审计、租约、入队和实际出站鉴权保留。

- 132 项 Java 测试通过，失败、错误、跳过均为 0；前端类型检查及生产构建通过。
- 7 项真实双网关功能、4 项运维权限、3 项 Playwright、3 项实际故障恢复，以及诊断日志与全新数据卷启动验证通过。
- Windows 测试 JAR 与两份 Linux 运行 JAR 的 148 个应用类/资源逐项字节相同。
- 当前代码三组 60 秒测试：均为 500 条认证连接、总计 100 条逻辑消息/秒，每台设备 P99 门槛 500 ms，完整性和延迟均通过。

| 发送 / 接收设备 | 全部设备对 P99 | 逐设备 P99 最大值 | 报告目录（`docs/evidence/complete/`） |
| --- | --- | --- | --- |
| 10 / 1 | 314.37 ms | 314.37 ms | `load-2026-12-05T15-18-11-258Z` |
| 10 / 3 | 378.32 ms | 379.94 ms | `load-2026-12-05T15-19-44-418Z` |
| 50 / 5 | 371.14 ms | 371.38 ms | `load-2026-12-05T15-21-17-762Z` |

全部设备实时收齐，分别 6000、18000、30000 次设备投递；没有用 SQL 补齐计作实时。

## 本次主动中断的长测

目录：`docs/evidence/complete/load-2026-12-05T15-23-52-586Z`。

500 连接、50 发送设备、5 接收设备、3 个接收账号、100 条/秒，原定 1800 秒。因用户要求暂停，已停止本次负载进程并正常停止本项目 Compose 服务。没有完整的 `result.json`，不能判为长测通过或延迟失败。

最后一条日志采样位于第 150 秒：已生成及取得保存回执 15000 条，至少一台接收设备到达 14991 个唯一消息，累计设备对 P99 427.08 ms。这只是最后一次采样，不是最终计数、每台完整性或 30 分钟结果。中断记录与原始进度见该目录的 `interrupted.json` 和 `partial-progress.txt`。

综合报告 `docs/evidence/interview/validation-summary.json` 使用当前三组短测，状态为 `PENDING_LONG_LOAD`。当前版本长测仍待完整重跑。

第一轮优化的完整长测 `load-2026-12-05T14-35-42-525Z` 为延迟 FAIL：18 万条保存、90 万次设备投递完整，P99 2317.19 ms。该失败发生在“正文按订阅会话定向”修改之前，保留在 `validation-summary-before-subscribed-routing.json`，不能冒充当前版本的长测结果。更早的 8.09 秒也是 P99，不是 P50。

## 下次继续

1. 先读本文件、根目录 `AGENTS.md`、`docs/performance-tuning.md` 和当前综合报告。不要回到旧 C 盘项目开发。
2. 用户开启 Docker Desktop 后，在 D 盘项目根目录运行 `node scripts/start-local.mjs`，等待本项目健康。不需要重置数据库、不清空卷；保留 `.tools/cluster.env` 和 `.tools/database.env`，不要打印其中凭据。
3. 如仅继续当前版本验证，已有三组矩阵和完整回归可复用。关闭其他不需要的高负载程序，由用户决定是否继续长测：

   ```powershell
   .\scripts\verify-complete.ps1 -Mode Full -P99TargetMs 500 *> .tools/optimization-subscribed-long-load-resumed.log
   ```

   该入口从头运行新的 30 分钟测试，不续接中断的计时和样本。压测期间不要并行构建、故障测试或其他压测。中断时创建的 50 个测试群保留在数据库；后续若整理，只处理完整名称以前述中断目录名开头的群，不清空业务库。
4. 完整长测结束后，用 `capture-load-progress.mjs` 和 `analyze-load-stages.mjs` 保存全过程累计分位数及全量审计阶段分析；再调用 `summarize-interview.mjs`，传入上表三组目录及新长测 `--long=...`。保留所有失败，不降低 500 ms 门槛或持久性来通过。
5. 更新 `docs/interview-completion.md`、`docs/performance-tuning.md`、`docs/interview-notes.md` 中当前版本长测状态和最终数字。132 项测试报告及原始日志位于 `docs/evidence/interview/`、`.tools/optimization-check.log`。
6. 同步源码副本、重新打包并验证：

   ```powershell
   & C:\Users\HW\Documents\Codex\2026-12-05\x20-zhe\work\sync-final-source.ps1
   .\scripts\package-source.ps1 -Destination 'C:\Users\HW\Documents\Codex\2026-12-05\x20-zhe\outputs\chat-system-complete.zip'
   .\scripts\verify-source-archive.ps1 -ArchivePath 'C:\Users\HW\Documents\Codex\2026-12-05\x20-zhe\outputs\chat-system-complete.zip'
   ```

   同时更新 SHA-256 文件。交付源码/ZIP 在本次暂停时保存了进度，但不表示未完成的长测已通过。

## 恢复环境的边界

本项目容器已停止，数据卷和本机密码文件保留。没有停止其他项目容器，没有退出全局 Docker Desktop，没有关闭用户其他应用。用户可自行退出 Docker Desktop 或关机休息。下次重新启动 Docker 与项目即可继续，不需要让电脑整夜运行。

源码主链路：`ChatSocketController → ChatService.sendAuthenticated` 在一个事务中保存消息和 Outbox，再返回 `SAVED`；worker 在事务外发 MQ；消费和跨节点转发最终进入 `LocalMessageDelivery`，只向订阅正文的本机会话生成目标，实际出站仍重新查 SQL 权限。
