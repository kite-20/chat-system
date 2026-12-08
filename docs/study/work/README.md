# 个人学习记录与证据

本目录为你的学习作业区。初始没有任何轮次被替你判为通过。

1. 每轮把[模板](D:/CodexWork/chat-system/docs/study/notes-template.md)另存为本目录的`round-00-notes.md`等文件，填写实际日期、预测、代码理解、结果和未解决问题。
2. 定向测试入口自动在`evidence/java-时间戳-随机/`记录run.json及本次所选报告；Preview不生成运行证据。
3. 其余测试自己建`evidence/round-XX-时间戳/`，先保存旧的固定文件名报告，再运行入口，结束立即归档新的JSON、退出码、需要的日志和说明。
4. 不保存密码、Cookie、运维令牌、完整环境文件、聊天正文数据集。只保留测试生成的可公开标记和必要的元数据。
5. 证据说明至少包含：运行入口、时间、源码版本或哈希、参数、退出码、实际结果、结论边界。运行失败照实记录，修复后新建目录保留第二份。

建议目录：

```text
work/
  round-00-notes.md
  round-01-notes.md
  ...
  graduation.md
  evidence/
    java-时间戳-随机/
    round-13-时间戳/
    round-14-时间戳/
```

学习包自己的静态检查报告位于`study/pack-verification.json`，只证明资料检查结果，不是你已完成实操的证据。不要把源码里的历史报告或本学习包校验当作自己的验收通过。
