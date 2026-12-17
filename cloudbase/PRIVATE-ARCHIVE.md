# 线索扩线的历史材料

## 成员能看到什么

授权成员可以提问“只查知识库，展览海报有没有类似案例”。本地查阅不请求模型，使用独立的每日次数。也可以提问“对照以前的报告，再联网核查其他版本”。公开调查完成后，后台在当前成员权限内查找历史材料。历史卡片中的来源、当时的依据、证据局限和本轮对照分开呈现。原件通过云盘权限进一步限制访问。

纯历史请求、报告摘录和历史裁定不进入下一轮模型消息。混合调查会把用户的本轮问题送到已有模型，提问中请勿附上私密原文。只查档时请明确写“只查知识库”。标明“不要查历史资料”时跳过查档。报告不作为新增、原始来源或本次裁定依据。复制调查答复时不会复制卡片。个人历史仅保留不透明引用和版本，撤权或换版后重新加载即失效。不能撤回已经被成员自行保存的页面。

## 离线整理和授权

在站点目录外建权限为 0700 的工作目录，以下示例用环境变量 ARCHIVE 表示。用受信任的云盘连接器只读取得文件，保留原始文件在 raw 子目录。不要把文件、授权名单、提取文本、分组、题目及评估报告提交到仓库。工具需要 Python 3.10+、pypdf 和 python-docx，输入只用团队已核准的来源。

1. library.json 为数组，每条包含 file、id、url、title 和 size。file 为简单的本地文件名，size 为字节数，链接与文件 ID 均使用云盘返回的元数据。
2. 运行 `python3 cloudbase/scripts/index-reports.py extract "$ARCHIVE"`。inventory.json 保存内容指纹、可提取正文指纹、日期候选和图证页位置。normalized 文件保存分页面文本和图像数量。Word 材料按段落和表格归档，不假设物理页码。图片位置不证明图内内容，含关键图证的材料还需看原图。相同文本如配图不同应另行复核。
3. reviewed.json 为人工审核的卡片数组。每条含 approved（真值）、原件 digest、group（同源组）、kind（report、reject 或 pending）、脱敏后的 title、summary、sourceTitle、可选 date、terms 和 topics 字符串数组、evidence 和 limits 字符串数组及 reason。报告另需 pages（升序页码数组）和 anchors（在选中页实际存在的原文校核片段，只用于构建）。不收与补证记录的依据存于 rulings 目录，文件名为正文 SHA-256 加 .txt。不得把历史访问受限写成最终不收。只核对了主题的报告应在摘要标明，限制其用途为查找原文。
4. access.json 只包含 allowedUids 数组，使用经确认的 CloudBase UID。空名单拒绝打包。运行 `python3 cloudbase/scripts/index-reports.py package "$ARCHIVE"`。输出 private-knowledge.json 只含最小授权名单、版本和人工摘编，无原件、校核片段或模型凭据。打包校验不能替代人工脱敏审核。
5. 部署时使用最新线上目录和已确认的配置。在 EXPAND.md 的 stage-expand.js 命令末尾追加 `--knowledge "$ARCHIVE/private-knowledge.json"`，输出目录也必须在公开仓库外。代码构建默认不带私库。升级已有私库的函数时应显式携带上一个核准版本或本次新版本。发布前检查名单、版本、代码差异和回滚包，发布后重新下载并比对，撤权须重新发布。更新资料和权限是显式操作，不自动同步云盘。

## 怎样验证效果

`experiments/expansion-benchmark/archive.js` 的 run 使用隔离数据库走 submit、execute、get 和他人越权读取检查。只有显式 live 模式才使用真实外部服务。固定目录版本、模型版本、问题和工具范围。用同一个独立调查记录调用 compare，传入脱敏语料以及预先设定的 excludeGroups 或 excludeTopics。功能关闭、开启及留出三次都重走服务和历史回传。严格校验调查输入摘要及独立证据一致，回放不发起外部请求。

考核分三部分。历史查阅看正确出处、原文是否支持摘要、无关问题能否留空。收录判断对照经团队确认的不收、补证与交回原因，单独复核无依据的推断。主动扩线只算可复核的独立原页及其证据，区分已查未命中、受限和失败。历史案例、搜索摘要、转发及未核实候选不计新增。留出前检查同一来源、相同内容、其他栏目、题目和目录是否泄露答案。已知答案的回归不能改称盲测。

`node --test cloudbase/tests/archive-comparison.test.js cloudbase/tests/history-reference.test.js cloudbase/tests/knowledge.test.js cloudbase/tests/expand-historical-ui.test.js` 使用合成案例，不需要真实密钥。
