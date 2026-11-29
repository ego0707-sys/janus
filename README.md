# Janus / 清澜书

版本 **v1.0.0**

清澜书（Janus）是一份开源情报线索台账。网站公开发布后，团队成员打开页面并刷新，即可查看当前已收录的境外线索、配图与跟进记录。无需安装客户端。

本版本在 v1.0.0 之后持续更新。当前站点对应截至 2026 年 11 月 29 日 20:47（北京时间）已立案的线索。

## 如何查看

- 在浏览器中打开仓库根目录的 `index.html`，或等待公开站点地址就绪后直接访问。
- 图片存放在 `media/`，与页面分离，刷新即可看到已发布的最新内容。
- 页面保持打开时（后台标签页亦可），若站点发布了新内容，会在页内提示「台账有更新」，点「刷新查看」即可看到新内容，无需反复手动刷新。关闭页面后无法继续提醒。

## 目录说明

```
.
├── index.html          # 公开站点首页（GitHub Pages 从仓库根目录发布）
├── update.json         # 每次构建生成的版本清单，供已打开的页面检查更新
├── ledger.json         # 每次构建生成的编号与样本计数，供消息通知比对
├── media/              # 线索配图（JPEG）与标志 SVG
├── firebase/           # Firestore 规则，以及登录后的通知分发函数
├── src/                # 构建与产品源码
│   ├── build.py        # 生成首页、update.json、ledger.json 与 media/
│   ├── template.html
│   ├── firebase-config.json          # 公开 Web 配置；留空则登录关闭
│   ├── firebase-config.example.json  # 配置字段示例
│   ├── logo.py / professionalize.py
│   ├── clues-raw.json  # 立案原始数据
│   ├── clues.json      # 构建后的线索数据
│   ├── icon_paths.json
│   ├── assets/         # 方案 C 徽章、预生成字标等
│   └── fonts/          # 构建字标所需的西文字体
├── firebase.json
├── .firebaserc.example
├── README.md
├── VERSION
└── .gitignore
```

## 重新构建

在仓库根目录执行：

```bash
python3 src/build.py
```

构建结果写入根目录 `index.html`、`update.json` 和 `media/`。依赖：Python 3、Pillow、fontTools，以及本机已安装的 CJK 等系统字体（用于生成平台标志）。配图来源目录可通过环境变量 `JANUS_PATROL` 指定。

增量更新时，只需提交新增或变更的 `media/` 图片，以及重新生成的 `index.html`、`update.json`、`ledger.json` 与 `src/clues.json`，不必再打包成单一大文件。`update.json` 须与本次 `index.html` 一并发布，否则已打开的页面无法得知有新内容。`ledger.json` 与二者一起发布，通知分发才知道哪一条是新线索、哪一条多了样本。

## 登录与消息通知

线索列表不登录也可以完整浏览。登录只用于本人的「消息通知」，不挡住列表。

只使用 Google 账号。没有邮箱密码，也没有其他登录方式。第一次用 Google 登录会自动建立账号。登录后，页眉显示一个简短的名字、「消息通知」（有未读时带数量）和「退出」。

通知有两种：

- 「新线索」：新增加了一条线索。标题以「发现新线索」起头，并写上编号和标题。
- 「新样本」：原有线索多了样本。标题写成「RAD-014 有新样本」这样的编号。点开会回到列表并标出那一行。

未读条目字重更深，并有圆点；已读则变浅。列表行上不另加「有新样本」标记。页内「发现新线索」横幅仍每 60 秒查看 `update.json`，与登录无关。

站点上没有生产环境的密钥。若 `src/firebase-config.json` 还是空的，或仍是示例里的占位文字，页面照常构建、列表照常可用。此时可以打开登录框，但点「通过 Google 登录」只会提示「登录暂未开通，线索仍可浏览。」，不会发起登录。构建若发现服务账号字段（例如 `private_key`），会直接拒绝，避免把私钥写进页面。

### 放入 Firebase 配置

1. 在 [Firebase 控制台](https://console.firebase.google.com/) 建立或打开项目。
2. 身份验证 → 登录方法：只启用 Google。不要启用邮箱密码或其他提供方。
3. 身份验证 → 设置 → 授权网域，加入：
   - `ego0707-sys.github.io`
   - `localhost`（控制台通常已经有）
4. 打开 Google Cloud 控制台 → API 和服务 → 凭据 → 这个 Web 客户端，填写：
   - 已获授权的 JavaScript 来源：`https://ego0707-sys.github.io`、`http://localhost`、`http://127.0.0.1`
   - 已获授权的重定向 URI：`https://<project-id>.firebaseapp.com/__/auth/handler` 和 `https://<project-id>.web.app/__/auth/handler`
5. Firebase 项目设置 → 常规 → 你的应用 → Web 应用，复制 `firebaseConfig`。
6. 把公开字段写入 `src/firebase-config.json`。字段形状见 `src/firebase-config.example.json`。不要写入 `private_key`、`client_email` 或服务账号 JSON。
7. 在仓库根目录执行 `python3 src/build.py`，把 `index.html`、`update.json`、`ledger.json` 一起发布到 GitHub Pages。

本地预览请用静态服务器打开仓库根目录（不要直接双击 `index.html`）。授权网域写主机名 `localhost` 即可，不带端口。

### 数据与规则

- `users/{uid}`：本人首次登录时创建，只有 `displayName`、`email`、`createdAt`。
- `users/{uid}/notifications/{id}`：`type` 为 `new_clue` 或 `new_sample`，以及 `clueId`、`title`、`createdAt`、`readAt`、`timeLabel`、`seq`。
- 规则在 `firebase/firestore.rules`。本人只能读自己的通知，并且只能把未读改成已读。浏览器不能替任何人创建通知，也不能列举别人的账号。
- `ledgerState/current` 只给 Cloud Functions 的 Admin SDK 使用，浏览器不能读写。

规则只接受 Google 登录（`google.com`）。请不要在控制台打开别的登录提供方。

### 分发

`firebase/functions` 比对公开的 `update.json` 与 `ledger.json`：

- `pollLedger`：每 5 分钟轮询 `https://ego0707-sys.github.io/janus/update.json` 和 `https://ego0707-sys.github.io/janus/ledger.json`（区域 `asia-east1`，时区 `Asia/Shanghai`）。
- `fanoutLedger`：发布后可调用的 HTTP 钩子，只接受 POST。请求头 `x-fanout-secret` 必须与函数环境变量 `FANOUT_SECRET` 一致。这个变量没有设置时，钩子一律拒绝。不要把密钥写进仓库。

第一次成功读到台账时只记下基线，不会把已经发布的线索补发给所有人。之后，新编号写成「新线索」；已有编号的 `sampleCount` 或 `imageCount` 变大，写成一条「新样本」。不靠发现时间，也不改编号。同一事件重复执行不会再插一条，也不会把已读改回未读。

`sampleCount` 是可计入的境外链接数（标题标明不计的链接会跳过）。没有这种链接时，用已发布配图张数。`imageCount` 是配图张数。只有比上一份 `src/clues.json` 变多时，构建才会写上 `supplementedAt`。眼下已发布的线索不会因此被标成新样本。

请先让 Pages 带上 `ledger.json`，再部署函数。定时函数需要已开通结算的项目，以及 Cloud Scheduler API。

```bash
firebase use <project-id>   # 也可参考 .firebaserc.example
firebase deploy --only firestore:rules,functions
```

钩子密钥配在 Cloud Functions / Cloud Run 的环境变量里，例如 `FANOUT_SECRET`。发布完成后可以立刻同步：

```bash
curl -X POST \
  -H "x-fanout-secret: $FANOUT_SECRET" \
  https://asia-east1-<project-id>.cloudfunctions.net/fanoutLedger
```

本地或预发环境可以给函数另外设置 `LEDGER_UPDATE_URL` 和 `LEDGER_MANIFEST_URL`，默认就是上面的 Pages 地址。

## 版本

见根目录 `VERSION`。当前为 `1.0.0`。
