# 第一次把这个聊天项目上传到 GitHub

适用环境：Windows PowerShell。核对日期：2026-12-08。

项目目录：`D:\CodexWork\chat-system`。

本文说明将现有项目首次导入 GitHub 的操作流程，适用于尚未初始化 Git 的源码目录。命令需要在项目根目录逐步执行，发布前检查暂存文件与仓库地址。

## 1. 先认识整个过程

```text
项目文件
  → git init：让 Git 开始管理这个目录
  → .gitignore：指定不纳入版本的本机文件
  → git add：选定本次提交的文件内容，放进暂存区
  → git commit：在本机生成一个版本记录
  → git remote add：记住 GitHub 仓库地址
  → git push：把本地版本推送到 GitHub
```

Git 是本机版本管理工具，GitHub 是远程托管平台。`commit` 成功还没有上传，执行 `push` 才会联系远程服务器。

本教程统一使用 PowerShell 和 HTTPS。你电脑上已经有 Git 及 Git Credential Manager，不需要为了完成这次上传再安装 GitHub CLI。

每一小段命令依次执行。某条命令出现错误时，先处理错误，不要直接把剩下的所有命令粘贴执行。

## 2. 当前项目的检查结果

截至本次检查：

| 项目 | 结果 |
| --- | --- |
| 正式源码位置 | `D:\CodexWork\chat-system` |
| Git | 已安装，版本 `2.54.0.windows.1` |
| 项目 Git 仓库 | 还没有初始化 |
| Git 提交姓名、邮箱 | 提交前按第 7 步确认本项目使用的身份 |
| HTTPS 凭据助手 | 已配置 `manager` |
| 按现有忽略规则列出的候选文件 | 456 个、合计约 6.8 MiB；后续新增和忽略文件会改变数量 |
| 大于 50 MiB 的候选单文件 | 未发现 |
| 当前 `.gitignore` | 已忽略 `.tools/`、前端依赖与构建产物、各模块 target、文档临时预览、日志、环境文件及部分密钥格式 |

检查未发现个人姓名、电话号码或几种常见密钥格式。原始性能报告中的 `password`、`token_hash` 命中出现在 SQL 语句字段名里，不能据此判断泄露了真实密码。本次检查不是完整安全审计，第一次暂存时仍要看文件清单。

GitHub 的常规 Git 文件超过 50 MiB 会警告，超过 100 MiB 会阻止推送。这份项目当前不需要因为文件大小使用 Git LFS。

## 3. 在浏览器创建一个空仓库

### 3.1 注册或登录

在浏览器地址栏输入：

```text
https://github.com
```

已有账号时点击 `Sign in` 登录；没有账号时点击 `Sign up`，按页面要求填写邮箱、密码和用户名，完成邮箱验证及其他页面验证。

记住 GitHub 用户名，它会出现在仓库地址里。使用将来展示这个项目的账号创建仓库，并在首次推送的浏览器授权时使用同一个账号。

### 3.2 创建项目仓库

仓库可以理解为 GitHub 上专门存放这个项目文件与版本记录的位置。

1. 点击页面右上角的 `+`，选择 `New repository`。
2. `Owner` 选择你自己的账号。
3. `Repository name` 填 `chat-system`。
4. `Description` 可以填写：

```text
多节点即时通信系统：Netty WebSocket、事务 Outbox、RocketMQ、Redis 与消息补齐。
```

5. 选择可见性。用于给面试官直接看源码可以选 `Public`；还想先检查内容可以选 `Private`，正式展示时再调整。
6. 不预先生成 README：`Add README` 保持关闭。
7. `.gitignore` 不选择模板，保持 `None`。
8. License 暂不选择，保持 `None`。项目许可证可以之后单独决定。
9. 如果页面提供哈希算法选择，保持默认；不要为了本教程改其他高级选项。
10. 点击 `Create repository`。

这里刻意创建空仓库，因为你本地已有 README 和 `.gitignore`。GitHub 官方导入说明也要求避免预先生成这些文件，以减少首次推送时的历史冲突。

创建后页面会显示 `Quick setup`。选择 `HTTPS`，复制仓库地址，格式类似：

```text
https://github.com/YOUR_USERNAME/chat-system.git
```

`YOUR_USERNAME` 是示意文字，要换成你自己的真实账号。更稳妥的做法是直接使用页面复制出的完整地址。

保留这个浏览器页面，接下来打开 PowerShell 操作本机项目。此时不需要点击网页的上传文件按钮，也不需要把整个项目压缩成 ZIP。

## 4. 打开 PowerShell，进入正确目录

可以在 Windows 开始菜单搜索 PowerShell 打开，也可以用 IDE 的 Terminal，前提是使用 PowerShell。

执行：

```powershell
Set-Location -LiteralPath 'D:\CodexWork\chat-system'
Get-Location
```

预期当前路径为：

```text
D:\CodexWork\chat-system
```

再确认这是根目录：

```powershell
Get-ChildItem -Name
```

应能看到 `backend`、`frontend`、`deploy`、`scripts`、`docs`、`README.md` 等。

不要只在 `backend` 里初始化，也不要到 `D:\` 或整个 `CodexWork` 目录执行。你要上传的是这一整个项目。

## 5. 确认忽略规则（已补齐）

忽略规则用于告诉 Git：本机依赖、构建产物、密码配置与临时文件不纳入版本管理。项目根目录的 `.gitignore` 已包含本次上传所需规则，可以打开查看：

```powershell
notepad .gitignore
```

其中已经包含：

```gitignore
**/target/
docs/learning/.qa/
```

这两条无需重复添加，查看后关闭记事本即可。

第一条覆盖各个 Maven 模块的构建产物，包括 `loadtest/target/`。第二条排除历史教材渲染检查使用的 PDF、截图等临时材料。它们不影响业务源码运行。

原文件中的 `.tools/` 规则要保留。`.tools/cluster.env` 中有与你本机数据库卷配套的随机配置，需要本机妥善保留，但不应上传到仓库。

下面这些应当保留进仓库：后端 Java、前端 `src`、`pom.xml`、`package.json`、`package-lock.json`、数据库迁移 SQL、Lua、Dockerfile、Compose、启动脚本、测试和有用文档。不要为了“精简”忽略全部 `.sql`、`.json` 或整个 `docs/`。

`.gitignore` 主要阻止未跟踪文件被加入。文件已经提交以后，只补一条规则不会自动把它从已有版本历史中移除。

## 6. 初始化本地 Git 仓库

在项目根目录执行：

```powershell
git init -b main
git status
```

第一次初始化通常会显示创建 `.git` 的位置。状态应表示当前是 `main` 分支、尚无提交，并列出未跟踪文件。

`.git` 是版本记录和设置的保存位置，不是让你手工上传的代码目录。

本教程基于当前“还没有 Git”的检查结果。如果你已经完成过初始化，再次操作时先看 `git status` 和 `git log -1`，从尚未完成的步骤继续，不需要删除 `.git` 重来。

## 7. 确认提交者姓名和邮箱

查看当前生效配置：

```powershell
git config user.name
git config user.email
```

它们记录版本作者身份，不是用于登录 GitHub 的账号密码。

如果希望这个项目使用指定身份，可以只配置本项目：

```powershell
git config user.name "你的姓名或GitHub用户名"
git config user.email "你的GitHub已验证邮箱或noreply邮箱"
```

请先替换引号中的示意内容。没有使用 `--global`，所以这两条不会修改其他项目的默认配置。

不想在公开提交里显示日常邮箱时，到 GitHub 头像菜单的 `Settings → Emails`，按页面说明开启邮箱隐私，复制 GitHub 提供的完整 `noreply` 邮箱用于上述命令。不要自己猜邮箱格式。

GitHub 用关联邮箱识别提交归属；本机提交邮箱与页面上编辑文件使用的邮箱设置也要区分。

## 8. 检查将被上传的清单

先确认本机环境文件被忽略：

```powershell
git check-ignore -v -- .tools/cluster.env
```

预期显示 `.gitignore` 中的 `.tools/` 规则。若没有输出，先确认根目录 `.gitignore` 内容和当前路径，不要继续暂存该环境文件。

预览哪些文件会加入，暂时不修改暂存区：

```powershell
git add --dry-run .
```

应看到 Java、Vue、TypeScript、SQL、脚本、文档等项目文件，不应看到 `.tools/cluster.env`、`frontend/node_modules`、`frontend/dist` 或 Maven `target` 内的文件。

不应把个人简历、真实登录 Cookie、数据库导出、私钥或个人访问令牌作为项目源码上传。本项目启动所需的随机配置由脚本在本机生成，不需要把现有凭据上传到仓库。

## 9. 暂存，再创建第一次本地提交

执行：

```powershell
git add .
git diff --cached --stat
```

`git add .` 把当前目录下符合规则的变化放入暂存区。`--cached --stat` 查看这次计划提交的文件与改动统计；它还没有上传。

检查不应入库的目录：

```powershell
git ls-files -- .tools/ backend/target/ frontend/node_modules/ frontend/dist/ loadtest/target/ docs/learning/.qa/
```

**这条命令预期没有输出。** 如果有输出，先处理这些文件为什么被纳入，再提交。

确认清单后执行：

```powershell
git commit -m "Initial import of chat system"
```

成功时会看到提交编号、分支和新增文件数量。

再检查：

```powershell
git log -1 --oneline
git status
```

预期有一条提交记录，工作区显示 `nothing to commit, working tree clean`。如果你在提交后又修改了文件，会显示新的改动，这不等于首次提交失败。

这是本地首次版本记录，**现在 GitHub 仍然还没收到这些文件**。

## 10. 关联 GitHub 仓库

把第 3 步复制的真实 HTTPS 地址用于下面的命令：

```powershell
git remote add origin https://github.com/YOUR_USERNAME/chat-system.git
git remote -v
```

执行前替换 `YOUR_USERNAME`，仓库名也必须与你实际创建的相同。

预期 `remote -v` 显示两行，同一个地址分别用于 `(fetch)` 和 `(push)`。

`origin` 只是这个远程仓库在本机的简称，不是 GitHub 用户名。

## 11. 推送并完成浏览器登录

执行：

```powershell
git push -u origin main
```

首次通过 HTTPS 操作时，Git Credential Manager 可能弹出登录窗口。选择浏览器登录，确认使用的是拥有这个仓库的 GitHub 账号，完成页面要求的授权或双重验证，再回到 PowerShell 等待命令结束。

如果此前已有正确凭据，可能不会再弹登录窗口。

不要把 GitHub 登录密码、个人访问令牌放在仓库 URL、代码或聊天消息里。当前安装的凭据管理器支持浏览器认证，无需为了这次上传先手工创建 token。

成功输出通常包含：

```text
main -> main
branch 'main' set up to track 'origin/main'
```

这次 `-u` 建立本地 `main` 与远程分支的跟踪关系，之后通常可以直接使用 `git push`。

## 12. 在网页和本机确认成功

刷新浏览器中的仓库页面。

1. 默认分支显示 `main`。
2. 根目录出现 `backend`、`frontend`、`deploy`、`scripts`、`docs` 和 `README.md`。
3. 页面显示第一次提交信息。
4. README 能展开。
5. 页面中没有 `.tools`、`node_modules`、`target` 及本机环境文件。

本机再执行：

```powershell
git status -sb
git log -1 --oneline
```

工作区没有后续修改时，`status -sb` 通常显示：

```text
## main...origin/main
```

它表示本地分支已经配置跟踪远程分支；若有 `[ahead 1]` 等标记，要继续判断是否有未推送提交。

上传源码不等于自动部署聊天服务。别人需要按 README 的依赖和启动说明运行项目；仅打开仓库网页不会自动运行 Java、MySQL、Redis 和 RocketMQ。

## 13. 面试展示前，补这个项目已经确认的文档问题

部分学习文档包含指向 `D:/CodexWork/chat-system/...` 的绝对链接。这些链接适合你本机阅读，在面试官的 GitHub 页面上不能用。

准备公开展示时，把对外文档的本机链接改为相对链接。例如在 `docs/source-reading-map.md` 中：

```markdown
[ChatApplication.java](../backend/src/main/java/com/example/chat/ChatApplication.java)
```

相对链接从当前 Markdown 文件所在目录计算。根目录 README 引用后端文件时则从 `backend/...` 开始，不要全部机械加同一个 `../`。

本轮只记录了这个问题，没有批量修改已有教程。它不妨碍推送代码，但会影响面试官顺着文档阅读源码。

README 的性能描述继续保留真实口径：500 个认证连接、系统总计每秒 100 条、30 分钟、实时帧 P99 约 571 ms，500 ms 目标未通过。不要在仓库简介中改写成 500 用户同时高频发送或全部性能目标通过。

## 14. 以后改完代码，怎样更新 GitHub

每次修改后在根目录：

```powershell
git status
git diff
git add .
git diff --cached --stat
git commit -m "Describe the change"
git push
```

把提交信息改成这次实际做了什么，例如 `Fix reconnect sync handling`，不要每次都写 `update`。

如果 `git diff` 内容较长进入分页器，按 `q` 返回终端。

你自己在 GitHub 网页上改过 README，或者别人也向这个分支提交过内容时，本地与远程可能分叉；先看状态并处理远程变化，再推送。首次学习时尽量在本机编辑、提交、推送，减少来回修改造成的冲突。

## 15. 常见错误，按具体提示处理

### `git` 不是可识别的命令

这次检查 Git 已安装。如果新开的终端找不到，先关闭并重新打开终端或 IDE，再运行 `git --version`。

### `fatal: not a git repository`

先检查 `Get-Location`。如果还没完成初始化，回到第 6 步；如果初始化在别的目录，不要乱删文件，先定位实际的 `.git`。

### `Author identity unknown`

完成第 7 步的姓名和邮箱配置，然后重新执行 `git commit`。

### `remote origin already exists`

查看已有地址：

```powershell
git remote -v
```

地址正确就跳过 `remote add`。确定写错了才执行：

```powershell
git remote set-url origin https://github.com/YOUR_USERNAME/chat-system.git
```

仍然要替换示意账号与仓库名。

### `src refspec main does not match any`

常见原因是还没有成功提交，或当前分支不叫 `main`。先执行：

```powershell
git branch --show-current
git log -1 --oneline
```

不要在没有确认分支和提交前反复推送。

### `Repository not found` / `403`

检查远程地址拼写、仓库是否存在、浏览器授权的是不是有权限的账号。私有仓库使用错误账号时也可能报找不到。单纯浏览器能登录 GitHub，不等于 Git 使用的凭据一定正确。

### `rejected` / `fetch first`

如果错误明确表示远程已有你本地没有的提交，可能是创建仓库时预先添加了 README 等文件。此时不要直接加 `--force`，把完整错误和 `git status`、`git remote -v` 的结果提供出来，再根据实际历史处理。

### 无法连接或超时

先确认浏览器能打开仓库。命令行与浏览器的网络设置可能不同；这类错误不表示源码坏了。不要为了绕过网络报错关闭 HTTPS 证书验证。

### GitHub 检测到凭据或超大文件

先按提示定位具体文件及提交；不要直接绕过保护。已经进入提交历史的内容，不会因为在最新版本删掉或补 `.gitignore` 就自动从历史消失。

## 16. 你第一次操作的验收标准

完成后应同时满足：

- 本机有 `main` 分支和至少一个提交。
- `origin` 指向你自己的目标仓库。
- `git push` 成功，网页能看到当前源码。
- 本机状态没有意外未提交或未推送的变化。
- 本机凭据和下载的依赖没有进入提交。
- 如果仓库作为公开面试链接，退出账号或用未登录窗口也能查看应公开的内容。

## 官方依据

以下官方文档已于本教程编写时查阅，具体网页按钮与认证界面可能随 GitHub 更新。

```text
本地项目导入：
https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github

网页创建仓库：
https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository

Git Credential Manager：
https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git

.gitignore：
https://docs.github.com/en/get-started/git-basics/ignoring-files

提交邮箱：
https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address

大文件限制：
https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github

git add：
https://git-scm.com/docs/git-add

git status：
https://git-scm.com/docs/git-status
```
