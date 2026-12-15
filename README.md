# Janus / 红孩子

版本 **v1.0.0**

红孩子（Janus）是一份开源情报线索目录。网站公开发布后，团队成员打开页面并刷新，即可查看当前已收录的境外线索、配图与跟进记录。无需安装客户端。

本版本在 v1.0.0 之后持续更新。当前站点对应截至 2026 年 11 月 30 日 02:25（北京时间）已立案的线索。

## 如何查看

- 在浏览器中打开仓库根目录的 `index.html`，或等待公开站点地址就绪后直接访问。
- 图片存放在 `media/`，与页面分离，刷新即可看到已发布的最新内容。
- 页面保持打开时（后台标签页亦可），若站点发布了新内容，会在页内提示「发现新线索」，点「刷新查看」即可看到新内容，无需反复手动刷新。关闭页面后无法继续提醒。

## 线索扩线

页面入口为 `#expand`。新版调查服务使用独立云函数 `expandAgent`，保留原服务与个人历史。支持按需启用 GPT、Grok、DeepSeek，也可通过云端配置添加兼容 Responses 或 Chat Completions 协议的模型。配置、测试、验收样例与回滚说明见[线索扩线部署与验收](cloudbase/EXPAND.md)。

## 目录说明

```
.
├── index.html          # 公开站点首页（GitHub Pages 从仓库根目录发布）
├── update.json         # 每次构建生成的版本清单，供已打开的页面检查更新
├── ledger.json         # 每次构建生成的编号与样本计数，供消息通知比对
├── media/              # 线索配图（JPEG）与标志 SVG
├── cloudbase/          # 消息通知、经验分享与线索扩线云函数。浏览器不直接读写数据库。
├── cloudbaserc.json    # 云函数部署清单（环境编号是公开的）
├── src/                # 构建与产品源码
│   ├── build.py        # 生成首页、update.json、ledger.json 与 media/
│   ├── template.html
│   ├── experience.css / experience.js   # 经验分享界面（已写入 template.html）
│   ├── cloudbase-config.json         # 公开环境编号；缺省则登录关闭
│   ├── logo.py / professionalize.py
│   ├── clues-raw.json  # 立案原始数据
│   ├── clues.json      # 构建后的线索数据
│   ├── icon_paths.json
│   ├── assets/         # 方案 C 徽章、预生成字标等
│   └── fonts/          # 构建字标所需的西文字体
├── README.md
├── VERSION
└── .gitignore
```

## 重新构建

在仓库根目录执行：

```bash
python3 src/build.py
```

构建结果写入根目录 `index.html`、`update.json`、`ledger.json` 和 `media/`。依赖：Python 3、Pillow、fontTools，以及本机已安装的 CJK 等系统字体（用于生成平台标志）。配图来源目录可通过环境变量 `JANUS_PATROL` 指定。

增量更新时，只需提交新增或变更的 `media/` 图片，以及重新生成的 `index.html`、`update.json`、`ledger.json` 与 `src/clues.json`，不必再打包成单一大文件。`update.json` 须与本次 `index.html` 一并发布，否则已打开的页面无法得知有新内容。`ledger.json` 与二者一起发布，通知分发才知道哪一条是新线索、哪一条多了样本。

## 登录与消息通知

线索列表不登录也可以完整浏览。登录只用于本人的「消息通知」，不挡住列表。

只使用 Google 账号。没有邮箱密码，也没有其他登录方式。第一次用 Google 登录会自动建立账号。登录后，页眉显示一个简短的名字、「消息通知」（有未读时带数量）和「退出」。

通知有两种：

- 「新线索」：新增加了一条线索。标题以「发现新线索」起头，并写上编号和标题。
- 「新样本」：原有线索多了样本。标题写成「RAD-014 有新样本」这样的编号。点开会回到列表并标出那一行。

未读条目字重更深，并有圆点；已读则变浅。列表行上不另加「有新样本」标记。页内「发现新线索」横幅仍每 60 秒查看 `update.json`，与登录无关。

站点上没有 Client Secret，也没有自定义登录私钥。公开配置在 `src/cloudbase-config.json`，只有环境编号 `janus-d7gifeeqt48ea7361` 和地域 `ap-shanghai`。缺省或被改成占位文字时，页面照常构建，点「通过 Google 登录」只会提示「登录暂未开通，线索仍可浏览。」构建若发现 `private_key`、`client_secret` 等字段，会直接拒绝。

登录走云开发 Web SDK 3.11.2 的 Google 身份源。这个环境是 PostgreSQL 模式，旧版 SDK 会被拒绝。点「通过 Google 登录」会离开本页，完成授权后回到原页面。OAuth 客户端密钥只留在云开发控制台。回调地址已经是 `https://janus-d7gifeeqt48ea7361-1545126340.tcloudbaseapp.com/__auth/`。安全域名已经包含 `ego0707-sys.github.io` 和 `localhost`，变更后大约 10 分钟生效。请用 `localhost`，不要用 `127.0.0.1`。

公开站点已经发布 205 组线索。本套登录与消息通知随页面一同发布；请确认同一环境的云函数已经部署。

本地预览请用静态服务器打开仓库根目录。安全域名认主机名 `localhost`，不带端口。

### 部署清单

这些步骤要在云开发控制台或已登录的 CLI 里做。本机仓库不包含控制台登录态。

1. 身份认证只保留 Google Web。关闭匿名登录、用户名密码、邮箱和短信。身份源登录模式选「登录并自动注册」，这样第一次用 Google 登录就会建立账号。
2. 确认安全域名有 `ego0707-sys.github.io` 和 `localhost`。不要为这套静态页再申请 ICP 自定义域名。自定义按钮会把 Google 授权送回本站，所以 Google OAuth 客户端的「已获授权的重定向 URI」除了已经登记的 `https://janus-d7gifeeqt48ea7361-1545126340.tcloudbaseapp.com/__auth/`，还要加上这两条，并且必须完全一致：
   - `https://ego0707-sys.github.io/janus/`
   - 本地预览时的 `http://localhost:端口/`（例如 `http://localhost:8765/`）
   Client Secret 仍然只放在云开发控制台，不要写进仓库。
3. 在文档型数据库建立集合。这个环境不使用经典安全规则，请把每个集合的基础权限设为「所有用户不可读写」。浏览器只通过云函数访问：
   - `users`：`ensureUser` 在登录后写入 `uid`、`displayName`、`email`、`createdAt`。
   - `notices`：字段有 `uid`、`type`（`new_clue` 或 `new_sample`）、`clueId`、`title`、`timeLabel`、`createdAt`、`createdAtMs`、`readAt`、`seq`、`eventId`。`listNotices` 只返回本人的，`markNoticeRead` 只改本人的 `readAt`。
   - `ledger_state`：云函数用文档 `current` 记住上次比对结果。
   - `ledger_events`：已分发的新线索 / 新样本事件，供后来登录的账号补齐注册之后的通知。
   - `experience_posts`、`experience_messages`、`experience_skills`：经验分享。
4. 安装 CLI 后登录（不要把密钥写进仓库）：

```bash
npm install -g @cloudbase/cli
tcb login
tcb fn deploy syncLedger -e janus-d7gifeeqt48ea7361
tcb fn deploy ensureUser -e janus-d7gifeeqt48ea7361
tcb fn deploy listNotices -e janus-d7gifeeqt48ea7361
tcb fn deploy markNoticeRead -e janus-d7gifeeqt48ea7361
tcb fn deploy experienceApi -e janus-d7gifeeqt48ea7361
```

5. 在控制台确认 `syncLedger` 有每 5 分钟一次的定时触发器，时区按控制台显示的上海时间核对。`cloudbaserc.json` 里的表达式是 `0 */5 * * * * *`。
6. 若要在发布后立刻同步，给 `syncLedger` 打开 HTTP 访问，并只在函数环境变量里设置 `FANOUT_SECRET`。用控制台给出的 HTTP 地址发送 POST，请求头为 `x-fanout-secret`。没有这个环境变量时，HTTP 调用一律拒绝。
7. 合并并发布 GitHub Pages 之后，页面才会带上这套登录。第一次成功读取公开的 update.json / ledger.json 只记下基线，不会把已经发布的 205 条线索补发给所有人。
8. 若 Web SDK 提示需要 Publishable Key，在云开发平台的 API Key 里生成可公开的 Key，写入 `src/cloudbase-config.json` 的 `accessKey`，再执行 `python3 src/build.py`。不要把 Client Secret 写进这个文件。

### 数据与分发

`syncLedger` 比对公开的 `https://ego0707-sys.github.io/janus/update.json` 和 `ledger.json`。新编号写成「新线索」；已有编号的 `sampleCount` 或 `imageCount` 变大，写成一条「新样本」。不靠发现时间，也不改编号。同一事件重复执行不会再插一条，也不会把已读改回未读。

`sampleCount` 是可计入的境外链接数（标题标明不计的链接会跳过）。没有这种链接时，用已发布配图张数。`imageCount` 是配图张数。只有比上一份 `src/clues.json` 变多时，构建才会写上 `supplementedAt`。眼下已发布的线索不会因此被标成新样本。

已读由云函数 `markNoticeRead` 写入。浏览器不能直接改通知正文。



已登录用户的「消息通知」由云函数 `listNotices` 读取。页面每 60 秒拉取一次；同时 `syncLedger` 仍每 5 分钟比对公开的 `update.json` 与 `ledger.json`。增量事件会写入 `ledger_events`，再按用户生成通知。新登录的同事只会看到自己注册之后发布的更新，不会把更早的已有线索补发成未读。

若 Web SDK 把云函数结果包在 `data` 里，或把对象写成 JSON 字符串，页面会按几种常见返回形状解析，只要函数返回 `{ ok: true, ... }` 就能显示。

## 经验分享

经验分享需要登录。未登录时可以在栏目里看到入口，完整提交、往来和方法页需登录后查看。这一栏不上公开线索目录。

同事在「提交经验」写下标题、过程和可选附图。每一条提交下单独与阿兰往来，只讨论这一条；确认阿兰整理出的方法无误后即生效，不需要再由其他人批准。确认后的方法保存为完整的 `SKILL.md`（含路径、YAML 头和步骤），出现在「已分享的方法」里，点开即可查阅，也可供团队中的不同 AI 加载。

浏览器只通过云函数 `experienceApi` 访问，不直接读写数据库。相关集合：

- `experience_posts`：提交
- `experience_messages`：该条下的往来
- `experience_skills`：确认后的 SKILL.md
- `ledger_events`：已分发的新线索 / 新样本事件（供通知补齐）

部署时除原有四个函数外，增加：

```bash
tcb fn deploy experienceApi -e janus-d7gifeeqt48ea7361
```

并在文档型数据库建立上述集合，基础权限仍为「所有用户不可读写」。如需把阿兰接到真实对话，只在函数环境变量里设置 `ALAN_WEBHOOK_URL` 和 `ALAN_WEBHOOK_SECRET`，不要写进仓库。未配置时，云函数会先按提交内容提出一两个澄清问题，并在补充后生成一份可供确认的 SKILL.md 草稿，便于走完提交流程。

## 版本

见根目录 `VERSION`。当前为 `1.0.0`。
