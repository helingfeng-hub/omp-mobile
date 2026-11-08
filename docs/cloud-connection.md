# 通过腾讯云 HTTPS 接入

本文说明如何用一台带域名的公网服务器，把手机 App 接到工作站上的 omp bridge。手机直接访问 HTTPS 地址，不需要 Tailscale，也不需要 WireGuard。

## 拓扑

```text
手机 App
  |
  | HTTPS 443, Bearer token
  v
腾讯云服务器
  Nginx 443
  |
  | 反向代理到 127.0.0.1:8787
  v
frps 127.0.0.1:8787
  |
  | frp 隧道，端口 7000
  v
工作站 frpc
  |
  | 127.0.0.1:8787
  v
bridge
  |
  v
omp 与 tmux
```

bridge 仍然只监听 `127.0.0.1`。公网只暴露 Nginx 的 80 和 443，以及 frps 的 7000。8787 不对外。

## 需要准备

| 项目 | 要求 |
| --- | --- |
| 云服务器 | 腾讯云轻量应用服务器或 CVM，中国内地地域，2 核 2 GB 起步 |
| 域名 | 已经解析到云服务器公网 IP，例如 `ompmobile.example.cn` |
| ICP 备案 | 中国内地服务器绑定域名需要 ICP 备案，并在腾讯云做接入备案 |
| 证书 | 腾讯云免费 SSL 证书，或 Let's Encrypt |
| 工作站 | 能运行 omp、tmux、Node.js 20+，保持开机 |
| frp | 云端 frps 和工作站 frpc 使用同一版本和同一 token |

## 1. 云服务器

安全组或防火墙只放行：

```text
TCP 22    管理
TCP 80    HTTP 跳转和证书校验
TCP 443   HTTPS
TCP 7000  frp
```

不要放行 8787。

安装 Nginx 和 frps。宝塔面板可以用“软件商店”安装 Nginx，也可以用系统包管理器。下面以宝塔 Nginx 为例：

```bash
# 云服务器
mkdir -p /etc/frp
# 将 frps 放到 /usr/local/bin/frps
```

`/etc/frp/frps.toml`：

```toml
bindPort = 7000
auth.method = "token"
auth.token = "<FRP_TOKEN>"
transport.tls.force = true
proxyBindAddr = "127.0.0.1"
allowPorts = [{ start = 8787, end = 8787 }]
```

`/etc/systemd/system/frps.service`：

```ini
[Unit]
Description=frp server
After=network.target

[Service]
ExecStart=/usr/local/bin/frps -c /etc/frp/frps.toml
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now frps
```

## 2. 工作站

bridge 启动方式不变，仍然只监听 `127.0.0.1:8787`：

```bash
cd omp-mobile
npm install
OMP_REMOTE_ROOTS="$HOME/projects" npm start
```

token 在首次启动时生成，保存在：

```text
~/.config/omp-remote/token
```

`/etc/frp/frpc.toml` 或工作站私有目录下的 `frpc.toml`：

```toml
serverAddr = "<云服务器公网 IP>"
serverPort = 7000
auth.method = "token"
auth.token = "<FRP_TOKEN>"
transport.tls.enable = true

[[proxies]]
name = "omp"
type = "tcp"
localIP = "127.0.0.1"
localPort = 8787
remotePort = 8787
```

用 systemd 用户服务常驻：

```ini
[Unit]
Description=frp client for omp mobile
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=%h/.local/bin/frpc -c %h/.config/frp/frpc.toml
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now frpc-omp
```

验证：

```bash
curl -H "Host: ompmobile.example.cn" http://127.0.0.1:8787/healthz
```

返回 `{"ok":true}` 后，云端 Nginx 才能正常反代。

## 3. Nginx 与证书

Nginx 站点：

```nginx
server {
    listen 80;
    server_name ompmobile.example.cn;

    location ^~ /.well-known/acme-challenge/ {
        root /www/wwwroot/omp;
        try_files $uri =404;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl http2;
    server_name ompmobile.example.cn;

    ssl_certificate /etc/letsencrypt/live/ompmobile.example.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ompmobile.example.cn/privkey.pem;

    client_max_body_size 32m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

证书可以用腾讯云免费证书，也可以：

```bash
certbot certonly --webroot -w /www/wwwroot/omp -d ompmobile.example.cn
```

证书申请前，Nginx 必须已经能通过 80 端口提供 `/.well-known/acme-challenge/`，否则 Let's Encrypt 会返回 404。

验证：

```bash
curl -sS https://ompmobile.example.cn/healthz
curl -sSI http://ompmobile.example.cn/healthz
```

第一条应返回 `{"ok":true}`，第二条应返回 301。

## 4. App

通用 APK 不内嵌任何 URL 或 token。安装后首次打开会进入连接设置：

```text
Bridge URL: https://ompmobile.example.cn/
Token: 你的 bridge token
```

已经有旧 URL 的 App 可以在右上角齿轮里修改，不需要重装。改完后打开 App 直接走 HTTPS，不需要先开 Tailscale 或 WireGuard。

如果要给其他人使用，推荐每人部署自己的 bridge，使用自己的域名和 token。不要把自己的 token 和 APK 一起发给别人。

## 5. 多人使用

当前 bridge 只有一个 token，不是多租户系统。

- 共用同一个 URL 和同一个 token，等于共用同一台工作站，能看会话、读文件、开终端。
- 共用 URL 但换一个 token 不可用，bridge 只认一个 token。
- 每人独立使用，应该各自部署 bridge，各自生成 token，各自使用自己的域名或子域名。
- 如果要在一个云服务器上承载多人，需要给每个人增加子域名和独立的 frpc 端口，并保持各自的 token 隔离。这仍然不是同一 bridge 内的多用户权限系统。

## 6. 安全

- 只暴露 80、443、7000。8787 只绑定 loopback。
- frp token 和 bridge token 都使用长随机值。
- 公网地址必须使用受信任证书。不要用自签证书，否则 Android WebView 会拦截。
- 收紧 omp 审批：

```bash
omp config set tools.approvalMode write
```

- 不要把带 token 的 APK 或 URL 发到公开群。
- 云服务器 SSH 只用密钥，管理面板不要暴露给所有人。
- 定期更新 Nginx、frp 和证书。

## 7. 排障

| 现象 | 检查 |
| --- | --- |
| 502 | 云端 `curl -H "Host: 域名" http://127.0.0.1:8787/healthz`，再看 frpc 是否连上 |
| 401 | App 里的 token 与 `~/.config/omp-remote/token` 不一致 |
| 证书错误 | 证书是否覆盖当前域名，80 端口是否能完成 ACME 校验 |
| WebSocket 断开 | Nginx 是否带 `Upgrade` 和 `Connection` 头，`proxy_read_timeout` 是否足够 |
| 图片上传失败 | `client_max_body_size` 和 `OMP_REMOTE_MAX_UPLOAD` |
| frpc 登录失败 | 7000 是否放行，frp token 是否一致，云端 frps 是否 active |
| 域名被拦截 | ICP 备案和腾讯云接入备案是否完成 |

## 8. 仍然存在的依赖

聊天 iframe 和 Collab relay 默认使用 `my.omp.sh`。这一层不由腾讯云和 Nginx 解决。要做到完全不依赖国外服务，需要单独确认 `my.omp.sh` 能否替换为自建 relay，或者接受只使用原生输入框和终端。

工作站到 relay 的 IPv6 路径不通时，omp 会先连 AAAA 记录并在连接超时后放弃，启动会话表现为等待 host 超时。分别用 `curl -4` 与 `curl -6` 访问 relay 域名可以确认，规避方式见 README 的“自动启动失败 / 504”。
