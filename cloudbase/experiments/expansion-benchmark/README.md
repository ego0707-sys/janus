# 扩线盲测

三组均从仓库冻结 RAD-519 第一张目录图与问题「找找还有没有其他话术」。先保存目录版本、图片和问题，再开始付费调用。原始记录仅保存到仓库外的私有目录。不要将密钥、登录态、对照答案、未发布的调查材料或个人历史放入测试目录或提示词。

在仓库根目录安装 expandAgent 依赖，使用 Node.js 20.19 或更高版本。通过运行环境配置对应的服务端密钥。每条命令都会发起真实联网调用，需在有权限的环境执行。

```sh
private_dir="$(mktemp -d)"
node cloudbase/experiments/expansion-benchmark/compare.js --live api deepseek "$private_dir"
node cloudbase/experiments/expansion-benchmark/compare.js --live upload deepseek "$private_dir"
node cloudbase/experiments/expansion-benchmark/compare.js --live catalog deepseek "$private_dir"
```

选择 Grok 时将模型参数换为 `grok`。重复执行使用新目录，保留先前的输入、结果和 SHA-256。离线测试运行 `node --test cloudbase/tests/expand-benchmark.test.js`。

| 组别 | 输入与执行 |
|---|---|
| api | 官方 Responses API，只传图片与原问题，开放厂商联网工具，由模型决定是否使用。无应用规划提示词。单独记录模型、工具使用和返回引用。 |
| upload | 从空会话上传同一张图，使用扩线服务，DeepSeek 本次显式同意搜图。 |
| catalog | 从空会话选中目录条目。除同图同问题外保留该条目的平台、文字与已知链接，代表目录入口的实际使用条件。 |

应用组运行提交、执行、恢复历史和证据回读，数据库隔离在内存中。仅保留其他条目的链接用于去重，隔离成员反馈与团队经验。默认由当前进程访问公开原页，可由测试调用方注入同版本的云端原页检查器。记录实际使用的访问环境，切勿在报告中把它写成正式用户会话。

官网对照需要另开空白会话，使用同图同问题并记录可见型号、联网选项、原回答和引用。遇到登录或安全验证时记为未测，不能用 API 组替代。所有组封存后才打开留作验收的样本，按实际画面、文字、链接与来源独立性核对。分别报告已核实、转述、受限、失败，保留首次与后续复测结果。
