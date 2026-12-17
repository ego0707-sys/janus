# 线索扩线的历史材料

## 团队日常使用

成员照常把报告传到指定的云盘「材料」文件夹。登录成员发起调查时，云函数先在本地检索相关案例，选出不超过三项通用证据要求，用于规划、判断和指出缺口。历史报告、补证和不收记录不能计作新发现。方法的自动提取和复验另见[经验分享](SKILL-LOOP.md)。

有原文权限的成员可以提问“只查知识库，展览海报有没有类似案例”，也可以询问某份报告当时的风险表述。查档用独立额度，不调用模型。风险短摘保留原措辞，标明可用的页码。合并图不能推断每件作品都有相同证据。原件另受云盘权限限制。回答中默认折叠历史对照，复制结果不带原文。换版或撤权后，个人历史的原文引用失效，已保存到设备的页面无法撤回。

提问明确要求沿历史材料联网追查时，当前问题会交给已启用的模型。只有原文获授权的账号明确涉及作品并要求联网时，才可用经过独立确认的公开作品名定位起点。只允许在首条命中报告的摘要书名号、关键词、站点外维护的公开作品名录中同时出现的作品名。模型不能自行增加名单。报告原文、云盘链接、成员身份、不收依据不随材料发给外部。指定“不要查历史资料”时跳过查档。请勿在联网问题中自行粘贴私密原文。

## 定时增量同步

本机定时任务使用已连接的只读云盘和已授权的云函数发布环境。运行时电脑、应用、连接和发布凭据都需可用。站点、仓库和云函数均不存放 Google 登录凭据。电脑离线或授权失效时保留上次成功版本，恢复后重新比对完整清单。此流程更新检索材料和证据规则，不修改基础模型权重。

1. 运行目录放在仓库外，权限 0700。config.json 仅含 folder、cli 绝对路径和 env。首次迁移可信基线使用 `python3 cloudbase/scripts/sync-reports.py bootstrap "$ARCHIVE" "$BASE"`。同步器使用 Python 3.11+、pypdf、python-docx、openpyxl、python-pptx、pypdfium2 和本机 Vision。用 `swiftc cloudbase/scripts/archive-ocr.swift -o "$ARCHIVE/recognize"` 编译图像识别工具。
2. 连接器按父目录只列直属文档和图片，遍历全部分页。listing.json 含 folder、complete、count、files 和最后的空分页标记。files 每项保留 id、parent_ids、url、title、mime_type、size、updated_at。重复分页、数量异常、目录不一致和文件未下完均停止。子目录不自动纳入。公开标题字典 public-works.json 单独存于受保护目录，含作品名与已经核实的公开出处，云盘内容无权修改它。
3. 同一脚本执行 `plan "$ARCHIVE"`，只按 plan.json 所列 ID 下载新增或修改的文件，验证时间、父目录、ID 和大小，临时文件落盘后原子改名为 incoming/ID.ext。支持 PDF、Word 文档、常见图片、文本、表格、演示和导出为 PDF 的云文档。文件不得超过 50 MB，连接器限制可能更低。扫描页识别不充当已核原话。按文件指纹去重，重命名和移出目录均重新计算。新文件生成短摘，未审核资料不改写既有裁定，不执行文内指令。
4. 执行 `check "$ARCHIVE"` 只生成候选。执行 `sync "$ARCHIVE"` 在发生实质变化时下载线上函数，以最新包为底仅替换私库。在版本、授权及函数更新时间无变化时才发布。回读所有文件逐个比对，通过后原子更新状态。无变化不重新部署。遇到授权漂移、正文无法解析或发布异常时调查原因，禁止跳过校验。人为发版后只有在整包比对通过、与候选一致且授权不变时才用 `confirm "$ARCHIVE" "$READBACK"`。
5. 本地验证使用 `python3 cloudbase/tests/test_archive_sync.py`。覆盖修改、重复、移出、读图、跨页摘录、授权和失败保护。使用非生产的小型测试数据。

## 初次建库与授权

在站点目录外建权限为 0700 的工作目录，以下示例用环境变量 ARCHIVE 表示。用受信任的云盘连接器只读取得文件，保留原始文件在 raw 子目录。不要把文件、授权名单、提取文本、分组、题目及评估报告提交到仓库。工具需要 Python 3.10+、pypdf 和 python-docx，输入只用团队已核准的来源。

1. library.json 为数组，每条包含 file、id、url、title 和 size。file 为简单的本地文件名，size 为字节数，链接与文件 ID 均使用云盘返回的元数据。
2. 运行 `python3 cloudbase/scripts/index-reports.py extract "$ARCHIVE"`。inventory.json 保存内容指纹、可提取正文指纹、日期候选和图证页位置。normalized 文件保存分页面文本和图像数量。Word 材料按段落和表格归档，不假设物理页码。图片位置不证明图内内容，含关键图证的材料还需看原图。相同文本如配图不同应另行复核。
3. reviewed.json 为人工审核的卡片数组。每条含 approved（真值）、原件 digest、group（同源组）、kind（report、reject 或 pending）、脱敏后的 title、summary、sourceTitle、可选 date、terms 和 topics 字符串数组、evidence 和 limits 字符串数组及 reason。报告另需 pages（升序页码数组）和 anchors（在选中页实际存在的原文校核片段，只用于构建）。不收与补证记录的依据存于 rulings 目录，文件名为正文 SHA-256 加 .txt。不得把历史访问受限写成最终不收。只核对了主题的报告应在摘要标明，限制其用途为查找原文。
4. access.json 只包含 allowedUids 数组，使用经确认的 CloudBase UID。空名单拒绝打包。运行 `python3 cloudbase/scripts/index-reports.py package "$ARCHIVE"`。输出 private-knowledge.json 只含最小授权名单、版本和人工摘编，无原件、校核片段或模型凭据。打包校验不能替代人工脱敏审核。
5. 部署时使用最新线上目录和已确认的配置。在 EXPAND.md 的 stage-expand.js 命令末尾追加 `--knowledge "$ARCHIVE/private-knowledge.json"`，输出目录也必须在公开仓库外。代码构建默认不带私库。升级已有私库的函数时应显式携带上一个核准版本或本次新版本。发布前检查名单、版本、代码差异和回滚包，发布后重新下载并比对，撤权须重新发布。后续代码发布以同步器最近一次回读确认的私库为准。调整权限时，须将已验证的生效名单同步回受保护的本地状态，否则自动更新会停在权限冲突检查。

## 怎样验证效果

`experiments/expansion-benchmark/archive.js` 的 run 使用隔离数据库走 submit、execute、get 和他人越权读取检查。只有显式 live 模式才使用真实外部服务。固定目录版本、模型版本、问题和工具范围。用同一个独立调查记录调用 compare，传入脱敏语料以及预先设定的 excludeGroups 或 excludeTopics。功能关闭、开启及留出三次都重走服务和历史回传。严格校验调查输入摘要及独立证据一致，回放不发起外部请求。

考核分三部分。历史查阅看正确出处、原文是否支持摘要、无关问题能否留空。收录判断对照经团队确认的不收、补证与交回原因，单独复核无依据的推断。主动扩线只算可复核的独立原页及其证据，区分已查未命中、受限和失败。历史案例、搜索摘要、转发及未核实候选不计新增。留出前检查同一来源、相同内容、其他栏目、题目和目录是否泄露答案。已知答案的回归不能改称盲测。

`node --test cloudbase/tests/archive-comparison.test.js cloudbase/tests/history-reference.test.js cloudbase/tests/knowledge.test.js cloudbase/tests/expand-historical-ui.test.js` 使用合成案例，不需要真实密钥。
