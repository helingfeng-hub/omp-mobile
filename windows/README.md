# Windows 主机安装

这套安装让 Windows 笔记本作为 omp 主机，手机通过 Tailscale 连接：

```text
手机 omp mobile
  -> Tailscale HTTPS
  -> Windows 笔记本 127.0.0.1:8787
  -> wsl.exe
  -> WSL2 里的 omp + tmux
```

bridge 仍然只监听 `127.0.0.1`，由 Windows 上的 Tailscale Serve 发布到同一个 tailnet。不要用 `tailscale funnel`，也不要把 8787 映射到公网。

## 前置条件

| 项 | 要求 |
| --- | --- |
| Windows | Windows 10 或 11，64 位，允许安装 WSL2 和 Tailscale |
| WSL2 | 已安装 Ubuntu，`wsl -l -v` 显示 VERSION 2 |
| omp | 在 WSL 内安装并完成 `omp login` |
| tmux | `sudo apt install -y tmux` |
| fuser | `sudo apt install -y psmisc` |
| Node.js | Windows 原生 Node.js 20 或更高 |
| Tailscale | Windows 和手机登录同一个 tailnet，开启 MagicDNS 和 HTTPS |
| 电源 | 笔记本插电且不睡眠，否则手机连不上 |

WSL 内准备：

```bash
sudo apt update
sudo apt install -y curl git tmux psmisc
curl -fsSL https://omp.sh/install | sh
omp login
mkdir -p ~/projects
```

确认：

```bash
which omp
tmux -V
fuser -V
```

## 安装 bridge

在仓库根目录运行：

```powershell
powershell -ExecutionPolicy Bypass -File windows\Install-OmpMobile.ps1 -Distro Ubuntu -RegisterTask -ConfigureTailscale
```

脚本会：

1. 检查 Windows Node.js 20+、WSL 发行版、omp、tmux、fuser。
2. 在 WSL 内创建 `~/projects`。
3. 写入 `%USERPROFILE%\.config\omp-remote\config.json`：
   - `adapter: wsl`
   - `wslDistro`
   - `roots`
   - `ompBin`，WSL 内绝对路径
   - `sessionDir`，指向 `\\wsl$\<distro>\home\<user>\.omp\agent\sessions`
4. 执行 `npm ci`。
5. 生成并打印 bridge token。
6. 可选注册“登录时”计划任务。
7. 可选执行 `tailscale serve --bg 8787`。

如果不想自动注册计划任务或配置 Tailscale，去掉对应开关，之后手动执行：

```powershell
powershell -ExecutionPolicy Bypass -File windows\Register-OmpMobileTask.ps1
powershell -ExecutionPolicy Bypass -File windows\Enable-Tailscale.ps1 -Port 8787
```

## 启动和验证

前台启动：

```powershell
powershell -ExecutionPolicy Bypass -File windows\Start-OmpMobile.ps1
```

另开 PowerShell 验证：

```powershell
curl.exe http://127.0.0.1:8787/healthz
tailscale status
tailscale serve status
```

`tailscale serve status` 应显示 443 转发到 `http://127.0.0.1:8787`。

手机安装 Tailscale，登录同一 tailnet，然后打开：

```text
https://<host>.<tailnet>.ts.net/
```

首次打开粘贴安装脚本打印的 token。Android 可以从 Releases 下载通用 APK，长按页面可以改地址。不要安装带 token 的个人 APK。PWA 直接添加到主屏幕。

## 配置说明

安装脚本写入的 `sessionDir` 必须是：

```text
\\wsl$\<distro>\home\<user>\.omp\agent\sessions
```

不要用 `\\wsl.localhost\`。WSL 的 `wslpath` 不接受 `\\wsl.localhost`，会让 `sessionInUse` 的路径转换失败。

`ompBin` 必须是 WSL 内绝对路径，例如：

```text
/home/<user>/.local/bin/omp
```

`wsl.exe` 直接执行命令时不走登录 shell，PATH 里通常没有 `~/.local/bin`。

如果手动启动而不使用安装脚本，至少设置：

```bat
set OMP_REMOTE_ADAPTER=wsl
set OMP_REMOTE_WSL_DISTRO=Ubuntu
set OMP_REMOTE_ROOTS=/home/<user>/projects
node src\index.js
```

bridge 首次启动会自动探测 WSL 的 `$HOME`、`~/projects`、`omp` 路径和会话目录。显式配置优先，不会被覆盖。

## 常见问题

### omp/tmux/fuser 找不到

```powershell
wsl -d Ubuntu -- sh -c "command -v omp tmux fuser"
```

缺什么就在 WSL 里安装什么：

```bash
sudo apt install -y tmux psmisc
curl -fsSL https://omp.sh/install | sh
```

### 手机 401

token 不一致。查看：

```powershell
Get-Content "$env:USERPROFILE\.config\omp-remote\token"
```

在 App 设置里重新粘贴。

### Tailscale 地址打不开

```powershell
tailscale status
tailscale serve status
```

确认：

- Windows 和手机在同一个 tailnet
- tailnet 已开启 MagicDNS 和 HTTPS 证书
- 没有使用 `tailscale funnel`
- bridge 本机 `curl.exe http://127.0.0.1:8787/healthz` 正常

### 终端不可用

Windows 原生 Node 的 `node-pty` 需要 ConPTY。`npm ci` 如果跳过了安装脚本，可以：

```powershell
npm install-scripts approve node-pty
npm rebuild node-pty
```

仍然不可用时，在 `config.json` 里加 `"terminal": false`。聊天和提示词注入不受影响。

### 笔记本睡眠

```powershell
powercfg /change standby-timeout-ac 0
```

合盖动作也要设为“不睡眠”或“仅关屏”。WireGuard/Tailscale 都不能远程唤醒笔记本。

### 计划任务

任务必须以当前用户运行，登录类型为 Interactive。不要用 SYSTEM，否则拿不到 WSL 用户和 omp 凭据。注册任务可能需要管理员 PowerShell。

## 安全边界

- bridge 只监听 `127.0.0.1`，由 Tailscale Serve 暴露给 tailnet。
- 不要用 `tailscale funnel`。
- API token 是第二道门，不要发到聊天或录屏里。
- 个人 APK 内嵌地址和 token，只装在自己设备上。
- 远程输入等于电脑的远程执行权限。长期使用建议收紧 omp 审批：

```bash
omp config set tools.approvalMode write
```
