# 红孩子 · 线索扩线 V1

这是一项独立的事件云函数 `expandAgent` 和配套的 `#expand` 前端。原有 `experienceApi` 继续提供旧版历史，新调查不会改写旧版对话、线索目录、经验或专题监测。

一项调查最多执行两轮、五个检索式、八次候选原页核查。自动模式先判断是否需要核查公开来源，再决定是否读取链接。首次读取计入核查总数。输入的原帖和已在目录中的记录不计新增。由境外转载首次追溯到的境内原帖单列为“已核实溯源”。同款、变体经核验和去重后计入新增独立样本。首次页面打不开时，下一轮可以根据失败记录改换检索方向。

## 本地复验

使用 Node.js 20.19 和 npm，在仓库根目录执行以下命令。

```sh
npm ci --prefix cloudbase/functions/expandAgent --ignore-scripts
node --test src/tests/*.test.js cloudbase/functions/*/*.test.js cloudbase/tests/*.test.js
```

测试不需要账号或密钥。`expand-e2e.test.js` 在模拟界面里运行实际的页面逻辑、任务调度、模型适配、调查判断和 HTML 解析。目录与 RAD-075 图片来自仓库。数据库、模型响应和原页 HTTP 应答由测试提供。测试中的样例网址、文字和计数仅供验收，不能入库或作为已核实调查结果。

## 升级已有环境

已部署多模型版的环境需要同时更新云函数与前端。先部署 `cloudbase/functions/expandAgent/` 整个目录（包括新增的 `stream.js`），保留现有环境变量和触发器。确认登录后 `capabilities` 含 `searchMode: "auto"` 与已启用选项的 `model` 后，再发布 `index.html` 和对应的 `src/template.html`。无需新增集合。若主分支已有更新的线索目录，合并前端改动时保留新目录与匹配的 `update.json`。让已打开的页面重新载入后再试用。

新服务沿用 `version: "expand-v1"`。`models` 只含已启用的 ID，`web` 表示至少一个已启用模型能搜索。每项 `modelOptions` 含 `id`、`label`、`enabled`、`vision`、`web`，启用项另有 `revision` 与展示用型号 `model`。如服务只返回别名，不推断具体版本。历史回复优先显示供应商实际返回的型号，缺失时采用当时配置的型号。已连接新服务但没有可用模型时，保留历史读取，停止新提交。

打开模型菜单时后台更新选项。提交时传回 `modelRevision`。模型服务地址、协议、型号或识图能力变更时，保留草稿并要求重新选择。已排队的任务也核对配置，停用或变更时终止，不能换用其他模型。旧客户端仍可省略版本字段，升级前的草稿和已排队任务没有版本保护。轮换密钥不改变版本。

## 自动检索和问答展示

- 新页面向支持自动判断的服务提交 `searchWeb: "auto"`。服务端先根据模型能力、云端配置和明确的不联网指令确定权限，再根据本轮问题决定是否搜索。解释、改写、翻译与分析现有材料可直接回答。查找原帖、补充同款、核对公开证据时可按需访问外部来源。手动开关已移除。未开通搜索时仍可进行材料分析，若任务依赖搜索则说明限制。禁网指令约束公开网页抓取和搜索，云端模型推理与站内目录仍照常使用。
- 旧服务没有 `searchMode` 时，前端仍传布尔值，按能力兼容旧检索流程。仅更新前端无法获得新版自动判断、配置型号和回答预览。旧历史仍由原接口读取。
- 内置模型的自动规划请求使用 Responses 流式接口。参考 [OpenAI](https://developers.openai.com/api/docs/guides/streaming-responses/)、[Grok](https://docs.grok.com/developers/model-capabilities/text/streaming) 与 [DeepSeek](https://api-docs.deepseek.com/zh-cn/guides/responses_api/)。仅当返回以 `needsSearch=false` 和 `summary` 开头时展示直答片段。不展示推理内容、工具参数或未核实的调查摘要。任务所有者通过 `get` 周期性读取临时预览，任务完成或失败时清除预览。完整答复通过结构校验后记入历史。短答、兼容模型及字段顺序不同的返回可能直接显示完整内容。
- 需联网核实的任务显示实际执行阶段。核实后先呈现结论、引文和可点击的来源，具体的来源记录、独立选题、目录比对及检索记录可按需展开。正文中的 Markdown 只允许已核实的来源变成可点击链接，不自动载入远程图片。

## 首次接入

1. 在项目对应的 CloudBase 环境检查实际函数列表、当前登录方式及文档数据库。若已存在同名函数，先核对版本并保存可回滚的配置和代码。保留现有 `experienceApi` 和全部账号数据。
2. 新建下列文档集合，客户端均禁止直接读写。只允许云函数按登录用户访问。先确认该环境支持文档事务。创建复合索引时按表中字段顺序配置。
3. 发布配套页面，单独部署 `expandAgent`。部署清单定义了 240 秒执行上限与每分钟运行的恢复触发器 `resumeExpand`。只向这一个函数提供下表中所需的环境变量。密钥只保存在云端，前端和仓库不存放任何密钥。
4. 建议先用 `EXPAND_ALLOWED_UIDS` 限制试用账号。在登录状态核对 `capabilities` 的版本和已配置模型，再走下方完整验收。该接口只表明服务配置情况，实际调用成功才能证明模型及检索工具可用。
5. 核对正式页面的模型、历史、附件和分页。后续构建保留 `src/template.html` 内的同一段扩线逻辑。

| 集合 | 用途 | 索引 |
|---|---|---|
| `expand_threads` | 个人会话、最新进度与任务租约 | `uid ↑, updatedAtMs ↓`，`status ↑, updatedAtMs ↑`，`status ↑, leaseUntil ↑` |
| `expand_runs` | 每轮输入、证据、检索记录和答复 | `uid ↑, threadId ↑, seq ↓` |
| `expand_assets` | 成员上传、原页正文配图的私有分片 | 文档 ID |
| `expand_quota` | 每位成员的当日提交计数和排序时间 | 文档 ID |
| 已有 `experience_skills` | 只读最近五条已发布的经验 | `status ↑, confirmedAtMs ↓` |

| 环境变量 | 行为 |
|---|---|
| `OPENAI_API_KEY` / `XAI_API_KEY` / `DEEPSEEK_API_KEY` | 各自单独启用 GPT、Grok、DeepSeek，按需配置，可只启用一家 |
| `OPENAI_MODEL` / `XAI_MODEL` / `DEEPSEEK_MODEL` | 默认依次为 `gpt-6.3-astra`、`grok-4.7`、`deepseek-flash`。实际可用性以该账号联调为准 |
| `<前缀>_ENABLED` / `<前缀>_VISION` / `<前缀>_WEB` | 单项设为 `0` 依次可停用该模型、关闭识图、关闭检索。前缀为 `OPENAI`、`XAI`、`DEEPSEEK` 或自定义模型的 `EXPAND_大写ID`。开关不可强制启用未实现的能力 |
| `EXPAND_EXTRA_MODELS` | 可选的 JSON 数组。接入兼容协议的模型见下文 |
| `EXPAND_ALLOWED_UIDS` | 逗号分隔的账号 UID。留空时开放给所有非匿名登录成员 |
| `EXPAND_DAILY_LIMIT` | 每名成员每天最多 20 个新请求，按北京时间跨日归零，可设置正整数覆盖。相同请求重试不重复扣次数 |
| `EXPAND_WEB` | 设为 `0` 关闭公开网络检索。关闭检索时仍调用所选模型，并读取本站目录。仅识图模型读取配图 |
| `EXPAND_STREAM` | 内置模型默认请求流式输出。设为 `0` 关闭预览，使用完整 JSON 应答。若网关不支持流式接口可用此项回退 |
| `EXPAND_MODEL_TIMEOUT_MS` | 每次模型请求默认 35000 毫秒，允许范围 1000 至 45000 |

已有函数升级时，先确认 CLI 当前登录账号和目标环境，在仓库根目录执行以下命令。备份包含函数代码与依赖，放在仓库外。更新后核对运行状态、环境变量、触发器和下载的代码，恢复时可将更新命令的 `--dir` 指向备份目录。详见 [CloudBase 代码更新](https://docs.cloudbase.net/cli-v1/functions/code-update)。

```sh
backup="$(mktemp -d)"
tcb fn code download expandAgent "$backup/before" -e janus-d7gifeeqt48ea7361
node cloudbase/scripts/stage-expand.js "$backup/release" --media
tcb fn code update expandAgent --dir "$backup/release" -e janus-d7gifeeqt48ea7361
```

生成部署目录前，按本地测试步骤安装函数依赖，核对工作区的 `src/clues.json`、`media/`、`update.json` 与正式站一致。上述步骤适用于已开启云端安装依赖的环境。如需沿用现有依赖，先比对锁文件及运行时，确保一致，再把备份中的 `node_modules` 复制到部署目录。备份和部署产物不提交到 Git。

部署目录只提取核验所需字段。`--media` 同时打包每条记录最多前三张配图，省去核验时逐一访问静态站。可省略此参数，改为按需读取线上配图。每轮首先核对正式站 `update.json` 中的版本、数量和首条编号。静态文件读取失败时，通过固定仓库 `main` 分支的 GitHub 内容接口再读一次。该接口只接收公开的文件路径。

确认线上目录更新后，函数会读取新版目录及配图。已知版本不一致且无法取得匹配目录时，停止相关调查。只有两处版本清单均无法读取时，才可保守使用部署包内自带清单的历史快照。界面会标明状态，保留原页证据和检索记录，所有可能的新增、溯源及选题均留待复核。两个静态文件通道切换不会重新请求模型。

仅在首次创建函数时执行完整部署。

```sh
tcb fn deploy expandAgent -e janus-d7gifeeqt48ea7361
```

参考 [CloudBase 事务操作](https://docs.cloudbase.net/database/transaction)、[定时触发](https://docs.cloudbase.net/recipes/schedule-cloud-function-cron-job)、[运行时变量](https://docs.cloudbase.net/cloud-function/function-configuration/env)、[OpenAI 搜索](https://developers.openai.com/api/docs/guides/tools-web-search) 与 [Grok 搜索](https://docs.grok.com/developers/tools/web-search)。

## 启用 DeepSeek

模型选择和新回复使用 `displayModel` 展示产品版本，真实请求仍使用 `model`。2026 年 12 月 15 日根据 [DeepSeek 型号表](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) 核对了 Flash 和 Pro 的版本映射。服务商更新别名时同步维护 `providers.js` 的 `releases` 与对应测试。旧记录按保存时的型号展示，服务商返回其他具体型号时优先保留实际返回值。

图片请求使用 `reasoning.effort=none`，避免思考过程占用结构化回复的输出额度。纯文本保留 `low`。两种模式都需要通过相同的格式、引文、来源和去重检查。详见 [DeepSeek Responses 参数](https://api-docs.deepseek.com/zh-cn/api/create-response/)。

在函数环境中配置 `DEEPSEEK_API_KEY` 即可单独试用，不依赖 GPT 或 Grok 密钥。默认使用 `deepseek-flash`。使用其他型号时本适配器关闭识图。仅需分析本轮材料与本地目录时，设置 `DEEPSEEK_WEB=0`。未确认搜索权限和费用前建议先关闭，待试用账号验证后再打开。

规划与核实走 [DeepSeek Responses API](https://api-docs.deepseek.com/zh-cn/api/create-response/)，[图片理解](https://api-docs.deepseek.com/zh-cn/guides/vision/)用于读图和比对。联网另调 [DeepSeek 网页搜索](https://api-docs.deepseek.com/zh-cn/api/search/)，只发送公开检索词、数量和正文选项。截图调查先提炼文字检索词，再核对原页和配图。没有以图搜图功能。搜索无权限、超时或缺少检索记录时标记失败，不能计为已查未命中。

## 添加兼容模型

以下示例使用占位域名。替换为可信供应商的 HTTPS 接口根地址与已开通的型号，将数组整体写入云函数 `EXPAND_EXTRA_MODELS`，另行设置 `EXPAND_LAB_TEXT_API_KEY`。让新配置生效后，打开模型菜单查看新选项。无需修改前端或调查流程。

```json
[
  {
    "id": "lab_text",
    "label": "文字助手",
    "protocol": "chat-completions",
    "baseUrl": "https://vendor.example/v1",
    "model": "vendor/text-1",
    "vision": false,
    "web": false
  }
]
```

- 两种协议均使用 Bearer 认证。基地址应含所需的版本路径，省略最终操作名。只允许无端口、无账号、无查询参数的 HTTPS 域名地址。禁止重定向。只配置团队授权的服务商。
- `chat-completions` 追加 `/chat/completions`，要求支持 `messages`、`max_tokens` 和 `response_format: {"type":"json_object"}`，只接受正常结束的 JSON。按需开启 `vision`，服务须支持内嵌图片。此协议的 `web` 仅允许为 `false`。
- `responses` 追加 `/responses`，要求支持严格 JSON Schema、`store:false` 和 `max_output_tokens`。确认支持 `input_image` 后可设 `vision:true`。只有支持托管的 `web_search`、工具调用限制与可核查来源时才设 `web:true`。
- `vision` 和 `web` 默认关闭。模型 ID 限小写字母开头，后接小写字母、数字、下划线，总长不超过 40 个字符。最多 32 条。密钥只从独立的 `EXPAND_<大写ID>_API_KEY` 读取。数组解析失败或超量时忽略整个额外列表。非法条目、重复 ID、覆盖内置 ID 和数组内的密钥字段均会导致该条目被跳过。通过 `capabilities` 检查实际结果。
- 使用不同协议时，参照 `deepseek.js` 实现 `structured` 和可选的 `search`，在 `providers.js` 注册。共用 `models.js` 的传输、超时、输出校验、搜索词过滤及来源清洗。供应商提供的候选页仍须由 `inspect.js` 和调查流程核实，不能直接计为发现。

## 验收

- 在手机与桌面检查选择器。应显示当前启用的实际型号和选中状态，菜单中没有手动刷新和生效提示，输入区没有联网按钮。切换型号后重新进入旧会话，检查各轮历史归属。
- 提交“不要联网，只解释这段文字”，附一个例示网址。确认不调用搜索或抓取该网址，不显示调查统计。检查较长直答预览、段落、表格、引用和代码块。再提交“帮我查这个截图的境内原帖和同款”，查验真实检索记录与原页引文。

- 只启用 DeepSeek，确认新对话默认选中它，提交发往 `expandAgent`。关闭它的检索时其他模型仍可联网。切换至纯文字模型时保留已有截图并阻止提交，移除截图后可做文字分析。目录仅用文字时，应提示省略的配图。
- 在测试环境暂时更换同一 ID 的型号，核对已有草稿不会误投、排队任务不会改投。停用全部模型后仍能恢复历史。回滚时先停用新增模型，待排队任务结束后再回退函数，保留配套新前端。
- 用试用账号只提交一张 RAD-075 截图。追踪 `submit → execute → get`，关闭页面后重开，从历史恢复，核对问答、配图、原页、检索记录和实际模型。连续点击、断线重试均只执行一次。即便未发送 execute，定时器也会领取排队任务。已开始的任务意外中断后标记失败，避免自动重复付费。
- 只有境外转帖、搜索摘要、截图或目录记录时，核实的境内新增数应为零。核实评论区互动必须能对上实际评论。遇到登录墙、验证页、未加载的动态内容，应提示受限或待复核。
- 同时选 DOM-7 与 DOM-4，保留两个事件。两者各取首图，再分配剩余位置。核对转载、历史已查和目录比对均不重复计数。
- 用“全民资产负债表”描述查原话、同款与改写。检查第二轮是否依据新证据或未命中调整检索，区分同款、变体及独立选题。按命中、已查未命中、访问受限和执行失败逐项核对。
- 同一会话中补充排除条件并更换模型。前一轮保留原模型归属，第二轮结合历史工作。用另一个账号读取前一账号的会话和图片，应当拒绝。
- 目录版本与 `update.json` 不一致时，涉及目录的提问和外部调查应停止。仅依赖用户材料的自动模式直答可继续，并记录目录读取失败。搜索全部失败时保留已读原文并明确提示执行失败。
- 确认首次提交、重复提交与重新打开对话均正常。兼容 PG 文档接口首次读取时抛出的 `DOCUMENT_NOT_FOUND`，其他读取错误不能当作空记录。
- 用户明确指定回查平台时，以用户要求为准。境外转帖默认按目录中的回查平台追溯，平台检索页与账号页不能作为目标原帖。正文和评论引文分开核对。就已给链接提问时，应能看到页面原文，该链接不计入新增。
- 单一目标平台的多条公开查询中，保留宽泛检索，优先使用一个现有名额限定目标域。原页核查优先处理输入材料与目标站作品。其他网站的参考页保留在检索记录中，有原文证据的转载单列。搜索引擎可能忽略域名条件，核对结果时仍需复查最终网址和页面内容。公开搜索查不到原帖不能说明站内没有原帖。
- 停用时先停止提交和新触发，保留现有集合。移除新函数的模型配置后，可继续读取新历史，旧服务仍走原接口。重新开放前检查队列和定时器状态。

## 边界与数据

向所选模型提供本轮输入、必要图片、相关目录片段、部分本会话历史及已发布经验。联网时，检索词会交给服务商搜索，原页核验使用公开网页。请按团队授权选择可交给相应服务商处理的材料。当前没有跨用户学习或自动写入经验库。云端历史、用户附件与证据默认持久保留，正式开放前应根据团队要求落实留存周期。

原页读取支持公开的静态正文、可见评论和明确属于正文的配图。不使用个人 Cookie、不绕过登录或验证、不执行网页脚本。保留的原图、文字摘录与摘要不能替代浏览器整页截图。用户上传图片最多三张，合计不超过 2 MB。目录图片补足剩余位置。目录无法完整读取时，暂停需要核对目录的调查。团队经验暂不可用时，记录失败并继续调查。
