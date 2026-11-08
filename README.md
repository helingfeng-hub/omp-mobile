# omp mobile

[![license](https://img.shields.io/badge/license-MIT-4b5563)](LICENSE)
[![platform](https://img.shields.io/badge/computer-Linux%20%C2%B7%20WSL2-4b5563)](#你需要什么)

**把电脑里的 [omp](https://github.com/can1357/oh-my-pi) 搬到手机上。**

omp mobile 是 omp 的远程控制面板：电脑上跑一个 bridge，手机经带域名和受信任证书的 HTTPS 入口连进来，查看并继续电脑上的 omp 会话。公网入口放在腾讯云服务器，云端 Nginx 终止 TLS，frp 把请求转发到工作站上的 bridge。打开 App 时如果还没有会话，会自动在默认目录启动一个；已有会话直接列出。默认聊天是 bridge 读取会话文件的实时视图，提示词从 bridge 注入 tmux；ask 提问直接在会话页显示为选项，不需要切换页面。

> 云服务器部署、Nginx 证书和 frp 配置见 [docs/cloud-connection.md](docs/cloud-connection.md)。

适合已经在电脑上用 omp 写代码、但人经常不在工位的人：地铁上补一句需求、夜里盯长任务、出门前审一眼 diff。

> 第一次听说 omp？omp 是终端里的 AI 编码 agent——读仓库、改文件、跑命令、开子代理、跑测试，自带 LSP/DAP 和计划模式。一条命令安装：
>
> ```bash
> curl -fsSL https://omp.sh/install | sh
> ```
>
> omp mobile 不替代它，也不自带模型。模型、凭据、代码始终留在你的电脑上；手机只是一块远程屏幕。

## 能做什么

| 功能 | 说明 |
| --- | --- |
| 自动会话 | 打开 App 时没有会话就自动在默认目录启动；已有会话直接列出，不用再点启动 |
| 实时对话 | 流式文本、thinking、工具卡片、表格/代码块、子代理进度、模型与上下文状态 |
| 会话状态 | 当前会话顶部显示会话名、模型和上下文使用量 |
| 启动画面 | 冷启动短暂展示 omp mobile Logo，再进入会话列表 |
| 远程控制 | 原生输入框发提示词；ask 提问直接显示选项，点选或自定义回答 |
| 图片输入 | 原生输入框可选一张 JPEG、PNG 或 WebP，压缩后上传到 bridge，再由 omp 读取 |
| 会话列表 | 显示主机名和会话标题；点任意会话；不是 bridge 托管、电脑上正在运行的会话先只读，托管 control 房间时提供进入房间的入口，停止后手机自动接管；已结束的会话直接恢复输入；手机创建的 tmux 会话右侧 ✕ 可停止并删除 |
| 工作站会话 | 工作站缓存的历史会话也在同一个列表；恢复使用会话记录的 cwd，不需要手机重新创建，host 重建后自动刷新链接 |
| 实时进度 | 运行中的会话显示只读实时进度，托管 control 房间时顶部“房间”按钮可进入房间发消息；恢复后底部是原生输入框，多行自动增高，消息区独立滚动 |
| 连接提示 | 打开 Collab 房间时短暂显示连接提示；guest 加入提示 0.75 秒后隐藏 |
| 文本复制 | 长按对话文本使用系统选择菜单，可选择复制、全选复制 |
| 设置 | 主界面右上角齿轮打开设置面板，连接、通知、外观、行为、bridge 参数都在这里，APK 的原生连接页仍可从面板进入 |
| 自动标题 | 显示 omp 自动生成的会话标题，跟随电脑端的标题更新，不用手动重命名 |
| 完成通知 | Android 壳在后台轮询手机当前会话；回合结束（`busy=false`）后发系统通知，点通知回到会话 |
| 更新 | 每次启动检查版本，只有远端版本更高才弹窗；点“稍后”当天不再重复提示，下载由系统浏览器安装 |
| 两种壳 | Android APK 或 PWA（添加到主屏幕），同一套深色移动端 UI |
| 只读分享 | 生成 view-only 链接给朋友围观进度，不给执行权限 |

## 它不是什么

- **不是云服务**：没有服务器托管你的会话、代码或凭据；bridge 跑在你自己电脑上。
- **bridge 不直接暴露公网**：bridge 默认只监听 `127.0.0.1`，公网入口只放在云端 Nginx 的 443，由 frp 转发。不要把 8787 直接映射到公网。
- **不是多租户平台**：一个 bridge 一个 token，适合个人或“每人各自部署一套”。不要拿它给互不信任的人共用。

## 你需要什么

| 项 | 要求 |
| --- | --- |
| 电脑 | Linux（已验证）或 Windows + WSL2；macOS 理论可用但未验证 |
| 常开 | 电脑休眠时手机连不上，frp 也无法远程唤醒 |
| Node.js | 20 或更高（`node -v`） |
| omp | 已安装并完成模型登录（`omp --version`） |
| tmux | 用于托管会话，`tmux -V` |
| 模型账号 | 你自己的 provider API key 或 OAuth；费用由各自账号承担 |
| 网络 | 一台带域名的云服务器，手机通过 HTTPS 连接；云端 Nginx 和 frp 见 [docs/cloud-connection.md](docs/cloud-connection.md) |
| 手机 | Android 6 及以上（APK 的 `minSdkVersion` 为 23）；或支持 PWA 的浏览器（iOS 未验证） |

## 15 分钟上手

以 Linux 为例，Windows/WSL2 见[常见问题](#windows--wsl2)。

### 1. 电脑：安装并登录 omp

```bash
curl -fsSL https://omp.sh/install | sh
omp --version
omp login          # 选择 provider；也可以直接运行 omp 走首次引导
```

验证：终端里 `omp` 能正常对话。

**先完成这一步。** 否则手机上启动的会话会停在 omp 的登录/选模型界面。

### 2. 电脑：启动 bridge

```bash
mkdir -p ~/projects
git clone https://jihulab.com/helingfenghub/omp-mobile.git
cd omp-mobile
npm install
OMP_REMOTE_ROOTS="$HOME/projects" npm start
```

- 首次启动会生成并打印一次 API token，之后从 `~/.config/omp-remote/token` 读取（权限 `0600`）。
- `OMP_REMOTE_ROOTS` 是手机新建会话的目录白名单，别设成 `/` 或整个 `$HOME`。
- 恢复工作站历史会话时使用会话文件记录的 cwd，不受这个白名单限制；新建会话仍受限制。
- 验证：电脑浏览器打开 `http://127.0.0.1:8787`，输入 token，能看到主机名和会话列表。

### 3. 云端：配置 HTTPS 与 frp

在腾讯云服务器上安装 Nginx 和 frps，配置域名 `ompmobile.example.cn`、受信任证书和 7000 端口的 frp 隧道。工作站运行 frpc，把 `127.0.0.1:8787` 转发到云端。完整步骤见 [docs/cloud-connection.md](docs/cloud-connection.md)。

云端只暴露 80、443、7000。8787 只绑定 loopback。手机不需要 Tailscale 或 WireGuard。

### 4. 手机：安装壳

两种任选：

- **APK**：从 JihuLab 仓库的 `public/omp-mobile-3.0.0.apk` 下载通用包，允许“未知来源”后安装。通用包没有内嵌 URL 或 token。
- **PWA**：Chrome 打开 bridge 的 HTTPS 地址 → 菜单 → 添加到主屏幕。

首次打开填 bridge 地址（例如 `https://ompmobile.example.cn/`）；进入后在右上角 ⚙ 填 API token。APK 里**长按页面**可重新设置地址。

### 5. 打开第一个会话

App 打开后会显示主机名和会话列表。没有会话时，bridge 会自动在 `OMP_REMOTE_ROOTS` 的第一个目录里启动一个 omp 会话；已经有会话时直接列出，不会重复启动。

点会话卡片进入 Collab。bridge 最多等 30 秒，直到 omp 发布 Collab host；失败时页面会给出“重试”入口。

验证：手机发一句“这个仓库是做什么的？”，同时在电脑上 `tmux attach -t omp-xxxx`，能看到同一个会话。

## 和朋友一起用

推荐**各自部署一套**：每人自己的电脑、自己的 omp 账号和模型费用、自己的 bridge token 和域名或子域名。代码相同，互不影响。不要共用同一个 bridge token。

想互相看进度时，在自己电脑上执行：

```bash
omp collab list                          # 找 instanceId / pid
omp collab link <instanceId|pid> --view  # 只读链接
omp collab link <instanceId|pid>         # control 链接（等于执行权限）
```

也可以从 bridge 取：`GET /api/sessions/<name>/link?access=view`（需要 token）。

分享 **view** 链接就够了。**不要把带 token 的个人 APK 发给别人**——它内嵌了你的 bridge 地址和 API token。

## 架构

```mermaid
flowchart LR
  P["手机 APK / PWA"] -->|"HTTPS + Bearer"| B["bridge 127.0.0.1:8787"]
  B -->|"读会话文件 / api/live"| P
  P -->|"原生输入框 / prompt 或图片"| B
  B -->|"tmux send-keys"| O["omp"]
  P -.->|"WSS + 一次性 ticket"| B -->|"PTY"| T["tmux / shell"]
  P -->|"Collab 按钮 / WSS E2E"| R["my.omp.sh relay"] --> O
  B -->|"tmux new-session"| O
  O --> F["你的项目 / 命令 / 子代理"]
```

启动链路：

1. 手机 `POST /api/sessions {cwd}`。
2. bridge 在 tmux 里运行 `omp --config <overlay> --cwd <cwd>`；overlay 设置 `collab.autoStart: control`。
3. bridge 轮询 `omp collab list --json`，找到对应 host。
4. 手机默认 `GET /api/live?session=<name>` 拉实时消息；原生输入框先按需 `POST /api/sessions/<name>/image` 保存图片，再 `POST /api/sessions/<name>/prompt {text, image?}`，bridge 用 `tmux set-buffer`、`paste-buffer` 和 Enter 注入 host。
5. 需要完整 Collab 房间或审批时，手机 `GET /api/sessions/<name>/link?access=control|view`，在 iframe 打开该链接。
6. `/new`、`/resume` 会轮换 generation；链接过期时 bridge 自动重新获取。

从工作站历史会话继续时，链路是：

1. 手机点会话；bridge 判断该会话是否仍在电脑上运行。有 host，或会话文件仍被打开，或最后一条事件还不是 `session_exit`，手机进入只读实时视图，不启动 writer。若该 host 的 access 为 control，顶部出现“房间”按钮，进入 Collab 控制房间发消息。host 只共享 view 或没有 host 时保持只读并说明原因。
2. 电脑上的会话结束后，omp 写入 `session_exit`；手机检测到文件已结束且没有进程占用，自动 `POST /api/sessions {resume: "<sessionId>"}`。
3. bridge 读取该会话的 cwd，确认会话已结束且没有被占用，在 tmux 里运行 `omp --config <overlay> --cwd <cwd> --resume=<sessionId>`。
4. bridge 等到该 `sessionId` 对应的 host 出现；手机从只读视图自动切到原生输入框。

## 安全（务必读）

- **bridge 只监听 loopback**，公网只到云端 Nginx 的 443，由 frp 转发；不要把 8787 暴露到公网。
- **API token 是第二道门**。它保存在手机 localStorage；共用设备或录屏时注意。
- **原生输入框等于电脑的远程执行权限。** 提示词经 bridge 直接注入 tmux，不是 Collab guest，能触发 host 的所有工具；远程使用时按下面的方式收紧 omp 审批。
- **Collab control 链接也等于远程执行权限。** 只围观就用 view 链接。手机对托管 control 房间的工作站会话申请 control，其余情况取 view。
- **远程使用时收紧 omp 审批**：

  ```bash
  omp config set tools.approvalMode write   # always-ask | always-ask-cached | write | yolo
  omp config get bash.patterns              # 可追加 deny 规则
  ```

  不要长期 `yolo`。
- **个人 APK 内嵌 token**，只在自己设备上安装。构建脚本的默认签名口令是公开的；自己发布 APK 前用 `OMP_ANDROID_KEYSTORE_PASS` 换掉，并备份 `~/.config/omp-mobile/android.keystore`（升级必须用同一把 key）。
- **`update.json` 无鉴权**，不要往里放敏感信息。通用 APK 不内嵌 URL 或 token。

## 常见问题

### 手机打不开 bridge 地址

1. 在公网执行 `curl -sS https://ompmobile.example.cn/healthz`，应返回 `{"ok":true}`。
2. 云端检查 `systemctl is-active frps` 和 7000 端口。
3. 工作站检查 `systemctl --user status frpc-omp`，日志里应有 `login to server success`。
4. 云端执行 `curl -H "Host: ompmobile.example.cn" http://127.0.0.1:8787/healthz`，排除 Nginx 或 bridge 问题。

### 返回 401

手机里的 token 和电脑不一致：

```bash
cat ~/.config/omp-remote/token
```

在 App 的 ⚙ 里重新粘贴；或网页端“清除 token”后重连。

### 自动启动失败 / 504

- 自动启动使用的是 `OMP_REMOTE_ROOTS` 的第一个目录。确认它存在且可写。
- 常见原因是 omp 未登录模型，或 `omp collab` 连不上 relay。连接失败时错误响应会带出 omp 的 `Collab auto-start failed` 原因。
- 首次启动慢可以调大 `OMP_REMOTE_START_TIMEOUT_MS`，然后点页面上的“重试”。这个设置只延长 bridge 的等待时间，改变不了 omp 自己的 relay 连接超时。
- 怀疑 IPv6 不通时，分别执行 `curl -4 -sSI https://my.omp.sh/` 与 `curl -6 -sSI https://my.omp.sh/`。IPv4 返回 200 而 IPv6 超时，说明这台机器到 relay 的 IPv6 路径被丢弃，omp 按 DNS 顺序先连不通的 AAAA 记录。
- 上述情况下，把运行 omp 的进程的 `PI_PROXY_COLLAB` 设为只解析 IPv4 的本地 CONNECT 代理，例如 `http://127.0.0.1:8899`。Linux 适配器下它是 bridge 进程的环境。WSL 适配器下 omp 在发行版内运行，变量要设在发行版里。该变量只影响 Collab 的 WebSocket 连接，模型请求不走代理。使用自定义 relay 时，把命令里的域名换成 `OMP_REMOTE_RELAY` 的主机名。

### 聊天区域空白

聊天面板是 `my.omp.sh` 的 iframe。点右上角 ↗ 在浏览器打开；或在手机上确认能访问 `https://my.omp.sh`。企业网络/广告拦截器可能拦掉 WebSocket。

### 锁屏后不动了

手机挂起会断开 WebSocket，但电脑上的 tmux 会话和任务继续跑。重新打开页面即可补齐历史；当前没有推送通知。

### 电脑休眠 / 关机

无法远程冷启动，frp 不能唤醒。需要常开、Wake-on-LAN 或智能插座。

### Windows / WSL2

omp 和 tmux 跑在 WSL2，bridge 跑在 Windows 原生 Node，通过 `wsl.exe` 操作；frpc 也放在 Windows 上，把 `127.0.0.1:8787` 转发到云端。

```bat
set OMP_REMOTE_ADAPTER=wsl
set OMP_REMOTE_WSL_DISTRO=Ubuntu
set OMP_REMOTE_ROOTS=/home/youruser/projects
node src\index.js
```

用“登录时”的 Task Scheduler 任务运行，**不要**用 SYSTEM 账户（拿不到 WSL 用户和 omp 凭据）。`node-pty` 需要可用的 ConPTY；装不上时 bridge 仍可聊天。

### 想换端口 / 管多台电脑

改 `OMP_REMOTE_PORT` 并同步改 frpc 的 `localPort`。APK 只记一个地址，长按页面可切换；多台电脑建议分别用 PWA 图标。

## 进阶

### 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `OMP_REMOTE_HOST` | `127.0.0.1` | bridge 监听地址；保持 loopback |
| `OMP_REMOTE_PORT` | `8787` | 端口 |
| `OMP_REMOTE_TOKEN` | 自动生成 | API token；也可写入 `~/.config/omp-remote/token` |
| `OMP_REMOTE_STATE_DIR` | `~/.config/omp-remote` | token、overlay 配置 |
| `OMP_REMOTE_ROOTS` | `$HOME` | 手机新建会话的工作目录白名单；恢复历史会话使用记录的 cwd；逗号或分号分隔 |
| `OMP_REMOTE_ADAPTER` | 自动 | `linux` 或 `wsl` |
| `OMP_REMOTE_WSL_DISTRO` | 空 | WSL 发行版名，如 `Ubuntu` |
| `OMP_REMOTE_WSL` | `wsl.exe` | WSL 可执行文件 |
| `OMP_REMOTE_OMP` | `omp` | omp 路径/命令 |
| `OMP_REMOTE_TMUX` | `tmux` | tmux 路径 |
| `OMP_REMOTE_RELAY` | `wss://my.omp.sh` | Collab relay |
| `OMP_REMOTE_WEB` | 空 | Collab web UI；空则从 relay 推导 |
| `OMP_REMOTE_NAME` | 主机名 | 手机端显示名 |
| `OMP_REMOTE_TERMINAL` | `1` | `0` 关闭 Shell |
| `OMP_REMOTE_START_TIMEOUT_MS` | `30000` | 等待 Collab host 的超时 |
| `OMP_REMOTE_MAX_UPLOAD` | `8388608` | 单张图片上传上限，单位字节 |
| `OMP_REMOTE_SESSION_DIR` | `~/.omp/agent/sessions` | 读取 omp 会话标题，用于手机端显示和活跃会话判断 |
| `OMP_REMOTE_MAX_BODY` | `65536` | `/api/*` 请求体上限，单位字节 |
| `OMP_REMOTE_LINK_TIMEOUT_MS` | `20000` | 取 Collab 链接的超时 |
| `DEEPSEEK_API_KEY` | 空 | DeepSeek 余额查询的 key；空则不查余额，只显示用量 |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | DeepSeek API 地址 |
| `USD_CNY_RATE` | `7.2` | 用量金额换算人民币的汇率 |
| `OMP_PROFILE` | 空 | 传给 omp 的 profile；用于隔离会话/凭据 |
| `PI_CODING_AGENT_DIR` | 空 | 传给 omp 的会话目录变量 |

### 手机端设置

右上角齿轮打开设置面板，分五组：

- 连接：bridge 地址、访问令牌、保存前测试连接。APK 内可直接改地址，PWA 的地址由当前页面决定，只做展示。
- 通知（仅 APK）：完成提醒开关、后台轮询间隔（1、2、5、15、30 秒）、免打扰时段。PWA 没有后台轮询，这组置灰。
- 外观：字号（小、标准、大）、主题（深色、浅色、跟随系统）、消息密度。
- 行为：连接后自动进入最近会话、新建会话的默认目录、发送快捷键（Enter 或 Ctrl+Enter）。
- bridge 参数：读取 `/api/config` 列出的参数与来源，写入 stateDir 下的 `config.json`。环境变量控制的项置灰。保存后需要重启 bridge，面板里的“重启 bridge”通过退出进程交给守护进程拉起，没有 systemd 或 `node --watch` 时不建议使用。

外观和行为保存在本机 localStorage，连接与通知参数在 APK 中写入原生偏好设置。

### 常驻运行（systemd user）

```bash
mkdir -p ~/.config/systemd/user
cp deploy/omp-mobile.service.example ~/.config/systemd/user/omp-mobile.service
# 按需修改路径/用户/环境变量；ExecStart 的 node 换成 `which node` 的输出
systemctl --user daemon-reload
systemctl --user enable --now omp-mobile
loginctl enable-linger "$USER"      # 注销后继续运行
```

### API

所有 `/api/*` 需要 `Authorization: Bearer <token>`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/health` | bridge/omp/tmux 状态 |
| GET | `/api/state?refresh=1` | 会话、host、roots、health；`refresh=1` 强制重新读取会话列表，跳过 1 秒缓存 |
| GET | `/api/config` | 可配置参数、各自来源（env、file、default），不含 token |
| PUT | `/api/config` | 写入 `stateDir/config.json`，返回 `restartRequired` 与被环境变量覆盖的键 |
| POST | `/api/config/restart` | `{confirm:true}`，响应后退出进程，依赖守护进程拉起 |
| GET | `/api/live?session=` | 当前 omp 会话文件的最新消息、工具进度和上下文；ws 会话附带 `inUse`、`ended` |
| GET | `/api/monitor?session=` | 会话的忙碌状态、是否需要输入、最后一条消息与最后一条 assistant 消息 |
| GET | `/api/deepseek?refresh=1` | DeepSeek 余额与当日用量；`refresh=1` 跳过 60 秒缓存 |
| POST | `/api/sessions` | `{cwd}` 新建 tmux + omp；`{resume}` 恢复工作站会话；运行中返回 409 `session_in_use` |
| DELETE | `/api/sessions/:name` | 停止会话 |
| POST | `/api/sessions/:name/stop` | 停止会话，与 DELETE 等价，供只支持 POST 的客户端使用 |
| GET | `/api/sessions/:name/link?access=control\|view` | 取 Collab 链接。ws 会话请求 control 时 host 必须共享 control 权限，否则返回 409 `collab_access_unavailable` |
| GET | `/api/sessions/:name/status` | 会话当前的模型与上下文占用 |
| POST | `/api/sessions/:name/image` | 原始图片字节，`Content-Type` 为 `image/jpeg`、`image/png` 或 `image/webp`，返回保存路径 |
| POST | `/api/sessions/:name/prompt` | `{text, image?}`，把提示词和可选图片注入该 tmux 会话 |
| POST | `/api/sessions/:name/ask` | `{toolCallId, answers}`，回答会话里等待处理的 ask 弹窗，`answers` 为 `[{id, selected, custom}]` |
| POST | `/api/sessions/:name/ask/cancel` | `{toolCallId}`，取消等待处理的 ask 弹窗 |
| GET | `/api/sessions/:name/output?lines=100` | tmux 最近输出 |
| POST | `/api/terminal/ticket` | `{session?}` 或 `{cwd?}`，一次性终端 ticket |
| WS | `/ws/terminal?ticket=...` | PTY 输出（binary）和输入（JSON） |

`/healthz` 不需要 token，只返回 `{"ok":true}`，方便监控探活。

配置优先级是环境变量、`stateDir/config.json`、默认值。`PUT /api/config` 只写 `config.json`，由环境变量控制的键会在响应的 `ignoredByEnv` 里列出，改文件不会覆盖环境变量。

### 自己构建 APK

需要 Android SDK：build-tools（`aapt2`、`d8`、`zipalign`、`apksigner`）、platform `android.jar`、JDK 的 `javac`/`keytool`。

通用包（首次启动手填地址和 token）：

```bash
ANDROID_HOME=/path/to/android-sdk \
VERSION="3.0.0" VERSION_NAME="3.0.0" VERSION_CODE=33 \
./scripts/build-android.sh
```

个人包（内嵌地址和 token，**不要提交或分享**）：

```bash
OMP_MOBILE_URL="https://ompmobile.example.cn/" \
OMP_MOBILE_TOKEN="$(cat ~/.config/omp-remote/token)" \
VERSION="0.1.2-personal" VERSION_NAME="0.1.2" VERSION_CODE=4 \
OMP_MOBILE_UPDATE_NOTES="修复..." \
./scripts/build-android.sh
```

只有设置 `OMP_MOBILE_URL` 时才会生成 `public/update.json` 和 `public/omp-mobile-latest.apk`。App 发现新版本后不再自行下载安装，而是用浏览器打开 `update.json` 里的 APK 链接，由系统浏览器和安装器完成更新。通用 APK 直接从仓库的 `public/` 目录下载，不依赖这两个文件。

签名 key 默认在 `~/.config/omp-mobile/android.keystore`。升级必须用同一把 key，否则要先卸载旧版。

### 开发与测试

```bash
npm test        # 单元 + API 测试（不需要真实 omp）
npm run smoke   # 真实 omp + tmux + 本地 relay；创建并清理临时 profile/session
```

`npm run smoke` 需要本机有 `omp`、`tmux`，会启动隔离的 `OMP_PROFILE=omp-mobile-smoke-<pid>-<时间戳>`，覆盖 start/list/link/stop 和 PTY，结束后删除该 profile 与临时 state 目录。

### 目录

```text
src/            bridge（Node ESM）
public/         PWA 控制台 + xterm 资源
android/        Android WebView 壳
scripts/        本地 relay、smoke、Android 构建
test/           node:test
deploy/         systemd 示例
```

## 已知边界

- 电脑休眠/关机时无法远程冷启动。
- 不是由本 bridge 托管的电脑端会话，默认只读。bridge 用 host、会话文件句柄和最后事件 `session_exit` 判断。近期没有结束标记的会话按运行中处理，超过 7 天按已放弃处理。会话正常结束后手机自动恢复并取得输入。若该会话在电脑上执行了 `/collab`，或启动前把 `collab.autoStart` 设为 `control`，手机会提供进入控制房间的入口，消息在房间输入框里发送，由原 omp 进程处理。host 只共享 view 或没有开房间时保持只读。
- 手机接管后不要再在电脑上向同一会话输入，否则两个 omp 进程会同时写会话文件。
- 原生输入框通过 tmux 直接输入 host，能执行 `/model`、`/compact`、`!` 等 host-only 命令；ask 提问会在会话页底部原生显示，点选或输入答案后提交。其它类型的确认弹窗仍只在电脑端 TUI 处理。
- markdown 表格会渲染成原生 HTML 表格；代码和图示用等宽块显示。mermaid/svg 不渲染成图，仍以源码块展示。
- 图片输入第一版每次一张，支持 JPEG、PNG、WebP，客户端压缩到最长边 2048 px、最大 5 MB。上传文件保存在 `stateDir/uploads`，24 小时后清理。APK 的 WebView 还没有文件选择器，图片输入目前只在 Chrome/PWA 可用。
- `/new`、`/resume` 后 room generation 会轮换；Collab 视图里点“重新连接”即可让 bridge 取新链接。
- 没有内置推送；锁屏后 WebSocket 可能断开，重开页面恢复。
- APK 只保存一个 bridge 地址；多主机用 PWA 分别添加。
- macOS 未验证；iOS/PWA 未验证。

## License

[MIT](LICENSE) © 2026 helingfeng

感谢 [omp](https://github.com/can1357/oh-my-pi) 及其 Collab 协议、[xterm.js](https://xtermjs.org)、[node-pty](https://github.com/microsoft/node-pty) 和 [ws](https://github.com/websockets/ws)。
