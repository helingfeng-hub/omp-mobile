# Issue tracker: GitLab

本仓库的 issue 和任务要求存放在极狐 GitLab 的 Issues 中，实例是 `jihulab.com`。所有操作使用 [`glab`](https://gitlab.com/gitlab-org/cli) CLI。

## 约定

- 创建 issue：`glab issue create --title "..." --description "..."`。多行描述用 heredoc。传 `--description -` 打开编辑器。
- AI 贡献标记：AI 提交的 issue 与 MR 标题以 `[AI Generated][<类型>]` 开头（类型是大写标签，如 `[FIX]`、`[DOCS]`）。AI 写的评论在最后一行加标记，语言跟正文一致，写明 harness 与模型：中文用 `> 本评论由 <Harness> 的 <模型> 完成。` 或 `> 本评论由 <Harness> 的 <模型> 辅助完成。`，英文用 `> Written by <Harness> using <model>.` 或 `> Drafted by <Harness> using <model>, edited by a human.`
- 读取 issue：`glab issue view <number> --comments`。用 `-F json` 获取机器可读输出。
- 列出 issue：`glab issue list -O json`，按需加 `--label` 过滤。`-F` 对 `issue list` 是 `ids`、`urls`、`details`，JSON 用 `-O json`。
- 评论 issue：`glab issue note <number> --message "..."`。GitLab 把评论叫作 note。
- 添加 / 移除标签：`glab issue update <number> --label "..."` / `--unlabel "..."`。多个标签用逗号分隔或重复该 flag。
- 关闭：`glab issue close <number>`。`glab issue close` 不接受关闭评论，所以先用 `glab issue note <number> --message "..."` 发说明，再关闭。
- Merge request：GitLab 把合并请求叫作 merge request。用 `glab mr create`、`glab mr view`、`glab mr diff` 等，`mr` 是子命令。评论用 `glab mr note create <number> --message "..."`，`glab mr note` 是父命令，读评论用 `glab mr note list`。

从 `git remote -v` 推断仓库，`glab` 在 clone 内运行时自动识别。

## 自建实例与极狐 GitLab

`glab` 默认连 `gitlab.com`。本仓库用极狐 GitLab，先登录并设置 host：

```bash
export GITLAB_HOST=jihulab.com
glab auth login --hostname jihulab.com
```

之后在仓库内运行 `glab` 会自动读取 `origin`。个人访问令牌在个人设置的“访问令牌”页创建，范围勾选 `api`。

## issue / MR / 评论的格式

文字质量由注入 `AGENTS.md` 的写作要求管，本节管结构与流程。分类、标签与推进面板见下文各节，本节不重复。

### 提案先行

- 动手写代码之前先发 issue 提案，末尾写明是否已有可用实现，得到维护者回应再动手。错别字、修法唯一的明显 bug 等小改动可以直接提 MR。
- 发 issue 前先搜：文档、README、既有 issue 与 MR。已有答案或已有进行中的讨论，评论到既有帖子里，不发新帖。

### issue

- 标题说清对象和目的，不写方案。
- 正文三段：Problem 讲现状与问题，用文档、代码行、真实实例作证据，不写抽象抱怨。Proposal 讲打算怎么改，具体到可判断（关键参数与默认值、保守用户退回现状的开关、为什么安全），有多个选项时给推荐和理由。上下文列出相关的前序 issue、commit、ADR。
- 需要维护者决策的点单独列出（待决策），没写就视为没有。后续在 MR 里落地的，合并前回 issue 评论决策结果。决策记在 issue，不记在 MR 描述里。

### MR

- 标题回应 issue 标题：解决哪个 issue，就用它的词说同一件事，不按实现手段另起名字。
- Closes 置顶，其后五段：Summary 一段话讲做了什么。Motivation 为什么值得做，呼应 issue 的 Problem。Changes 逐个文件讲改动点与动机。Why this is safe 说明不变量未动、退路与边界情况。Test plan 逐项报结果，只报事实（命令、数字、截图），既存失败标注 pre-existing。
- 与 issue 方案不一致的落法单独交代。对不上账的，`Closes` 改 `Related to`。

### 评论

- 按身份说话：维护者评审外部 MR 时给结论（我认可 / 需要改 / 此条撤回），不用商量式的口气，也不替对方解释动机。
- 先立主线再展开：先说这条 issue / MR 在解决什么问题，用文件职责与流程对账作支撑。修了什么，先讲因果再讲改法。
- 收尾简短闭环。靠分析说服，不靠篇幅。不用引号包裹术语，不用破折号，不用装饰性符号。
- 不代改他人提交的内容：别人的 issue 正文、MR 描述、评论有问题，以评论提出请作者自己改。维护者直接改的只有 MR 标题、标签、里程碑这类元数据。
- AI 生成的 issue、MR 与评论按“约定”一节的标记规则标识。

## Merge request 作为分诊渠道

MR 作为请求渠道：是。

MR 与 issue 走相同的标签和状态，使用 `glab mr` 等价命令：

- 读取 MR：`glab mr view <number> --comments`，`glab mr diff <number>` 看 diff。
- 列出待分诊的外部 MR：`glab mr list -O json`，只保留作者不是项目成员或所有者的（贡献者的 MR，而非维护者进行中的工作）。
- 评论 / 打标签 / 关闭：`glab mr note create`、`glab mr update --label`/`--unlabel`、`glab mr close`。

GitLab 的 issue 和 MR 编号各自独立，所以只要知道 `#42` 指哪个渠道，编号就是明确的。

## 当技能说“发布到 issue tracker”时

创建一个 GitLab issue。

## 当技能说“读取某个 issue”时

运行 `glab issue view <number> --comments`。
