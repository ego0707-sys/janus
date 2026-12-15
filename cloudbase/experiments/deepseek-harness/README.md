# 线索扩线的 DeepSeek Harness 隔离对照

本目录比较两种工具执行方式。两组都使用仓库中的调查引擎、DeepSeek 模型适配器、搜索、原页检查和证据判定。基线直接调用工具。对照组用 [DeepSeek Harness 官方工具插件接口](https://deepseek-harness.github.io/deepseek-harness/reference/cookbook/extension-cookbook) 注册计划、公开检索、读取原页、评估四个工具，通过原生注册表、调用前检查和 `ctx.tools.execute()` 执行。模型规划与事件去重仍由原有代码负责。这个实验不能衡量替换整个 Agent 循环的效果。

每次对照创建独立的 Cordis 根和内存服务，结束即销毁。未挂载文件、命令、浏览器登录、外部插件、持久会话或用户数据库。实验只读仓库中的目录与图片，不写线上历史和目录，也不在生产部署包中引用。

## 安装和复测

2026-12-16 在 macOS arm64、Node.js 24.22.3、pnpm 11.25.0 上验证。依赖由本目录的 `pnpm-lock.yaml` 固定。[官方仓库](https://github.com/deepseek-ai/deepseek-harness) 的 `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-tool-registry-native` 等 Harness 组件使用 0.3.0-rc.2，`@deepseek-ai/cordis` 使用 4.2.0。

在仓库根执行。现有云函数依赖已安装时可略过第一行。

```sh
npm ci --ignore-scripts --prefix cloudbase/functions/expandAgent
cd cloudbase/experiments/deepseek-harness
pnpm install --frozen-lockfile --ignore-scripts
node --test compare.test.mjs
node compare.mjs --replay
node compare.mjs --probe
```

- `--replay` 是默认模式。读取仓库里的 RAD-519 和配图，模型、搜索及网络页面由本地测试数据提供，实际经过官方工具执行、应用适配器、HTML 解析和业务判定。结果中的示例网址、引文及可读率仅供测试。
- `--probe` 仅用两组工具读取一次各自的 RAD-519 公开种子页，无模型调用。保留现有地址校验。在本机两组均返回受限，不能据此判断站点需要登录。
- `--live` 每次启动两组独立调查，可能产生两组模型和搜索费用。只在已授权且注入了受保护服务配置的环境运行。环境需提供 `DEEPSEEK_API_KEY`，可沿用 `DEEPSEEK_MODEL`、`DEEPSEEK_ENABLED`、`DEEPSEEK_WEB`、`DEEPSEEK_VISION`、`EXPAND_WEB`、`EXPAND_MODEL_TIMEOUT_MS`。不传入项目外的供应商配置。脚本不读取本地密钥文件。

```sh
node compare.mjs --live RAD-519
```

用例还支持 `RAD-075` 和 `DOM-7+DOM-4`。最后一种只调用模型做目录比较，不读取公开原页或执行搜索。默认先执行基线，在用例后加 `--harness-first` 可调换顺序。每组限 205 秒、一次计划、五次检索、八次原页检查、三次评估。开放式查找不同表达时两组均放宽至八次检索、十二次原页检查。云端对照须给整个实验留足两组时间。

## 从已授权的服务进程调用

```js
import { compare } from './cloudbase/experiments/deepseek-harness/compare.mjs';
const report = await compare({
  mode: 'live', id: 'RAD-519', env: protectedModelConfig,
  fetch: authorizedFetch, inspect: authorizedInspect
});
```

`env` 只在内存传递。`fetch(url, options)` 与 `inspect(args, signal)` 都可省略，默认使用现有 DeepSeek 请求与公开原页检查器。提供代理时只使用可受信的受控函数。代理负责限定目标和权限，禁止记录请求头、用户材料及完整返回体。若代理在服务端自行签名，客户端可用无权限占位符替代密钥，代理须丢弃传入的 Authorization。原页检查须保持公开地址校验、超时与取消，返回和生产检查器相同的 status、url、title、text、comments 等字段。额外提供的函数对两组同时生效。

## 对照读法

- `revision` 与 `inputFingerprint` 指向同一份本地目录及输入。固定快照用于保证可比性，不确认线上当前版本。
- `calls` 是实际进入应用工具的次数。对照组的 `nativeDispatch` 在官方调用前检查中计数。离线回放两组均为一次计划、四次检索、两次核页、两次评估，判为一条重复、零新增。
- `readableRate` 是正文可读页占原页检查次数的比例。`visibleCommentRate` 表示能读取评论的比例。`verifiedCommentRate` 只计带核实评论引文的已核实原帖，分母仍是全部核页次数。分母为零时显示 null。
- `inspections` 及 `review` 保留有限的标题、去参数链接、状态及引文。输出已过滤凭据、常见个人信息和配图字节，应仅在授权范围内人工复核。`sameOutput` 比较答复与证据摘要，不代表人工质量相同。
- `elapsedMs` 含各自的初始化与调查时间。`reportedTokens` 仅统计供应商确实返回的用量。费用、人工认可数和误报数未核实时为 null，不能当作零。真实两次请求的响应、缓存和网络状态都可能不同。

## RAD-519 实测

2026-12-16 以同一份目录、原图和问题「找找还有没有其他话术」做两轮交叉顺序测试。使用 deepseek-flash，原页由腾讯云执行相同的 inspect.js。运行时对发往官方 API 的请求在外层添加授权，实验用云端只读核查函数限时验签，已在测完后移除。第一轮完成后补充了公开文章转述的单列展示及检索词选择，两轮之间的结果不能用来推断框架带来的增益。

| 轮次 | 路径 | 搜索次数 | 已读正文 / 原页尝试 | 受限 | 执行失败 | 新核实抖音独立样本 | 耗时 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 原方案 | 5 | 4 / 8 | 3 | 1 | 0 | 44.7 秒 |
| 1 | 官方工具管线 | 5 | 3 / 8 | 4 | 1 | 0 | 35.1 秒 |
| 2 | 官方工具管线 | 5 | 4 / 8 | 3 | 1 | 0 | 36.9 秒 |
| 2 | 原方案 | 5 | 5 / 8 | 2 | 1 | 0 | 39.6 秒 |

两次官方工具管线实际分发各 16 次，含规划 1 次、搜索 5 次、原页 8 次、评估 2 次。第二轮原方案提取 5 句文章引文，工具管线提取 3 句，均需返回平台核实。部分可读页面属于其他网站或同文转载。零条已核实的目标评论，不能把其他页面的评论或文章转述计为抖音原话。真实模型每次拟词、排序和页面响应会变化，暂不切换线上运行方式。
