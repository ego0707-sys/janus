# Janus / 清澜书

版本 **v1.0.0**

清澜书（Janus）是一份开源情报线索台账。网站公开发布后，团队成员打开页面并刷新，即可查看当前已收录的境外线索、配图与跟进记录。无需安装客户端。

本版本在 v1.0.0 之后持续更新。当前站点对应截至 2026 年 11 月 29 日 08:03（北京时间）已立案的线索。

## 如何查看

- 在浏览器中打开仓库根目录的 `index.html`，或等待公开站点地址就绪后直接访问。
- 图片存放在 `media/`，与页面分离，刷新即可看到已发布的最新内容。
- 页面保持打开时（后台标签页亦可），若站点发布了新内容，会在页内提示「台账有更新」，点「刷新查看」即可看到新内容，无需反复手动刷新。关闭页面后无法继续提醒。

## 目录说明

```
.
├── index.html          # 公开站点首页（GitHub Pages 从仓库根目录发布）
├── update.json         # 每次构建生成的版本清单，供已打开的页面检查更新
├── media/              # 线索配图（JPEG）与标志 SVG
├── src/                # 构建与产品源码
│   ├── build.py        # 生成首页、update.json 与 media/
│   ├── template.html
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

构建结果写入根目录 `index.html`、`update.json` 和 `media/`。依赖：Python 3、Pillow、fontTools，以及本机已安装的 CJK 等系统字体（用于生成平台标志）。配图来源目录可通过环境变量 `JANUS_PATROL` 指定。

增量更新时，只需提交新增或变更的 `media/` 图片，以及重新生成的 `index.html`、`update.json` 与 `src/clues.json`，不必再打包成单一大文件。`update.json` 须与本次 `index.html` 一并发布，否则已打开的页面无法得知有新内容。

## 版本

见根目录 `VERSION`。当前为 `1.0.0`。
