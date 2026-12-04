#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""红孩子 / Janus formal ledger — website build (external JPEG media)."""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
SITE = ROOT.parent
MEDIA = SITE / "media"
sys.path.insert(0, str(ROOT))

from logo import make_logo, make_platform_marks  # noqa: E402
from professionalize import professionalize  # noqa: E402

PATROL = Path(os.environ.get("JANUS_PATROL", "/workspace/radar-patrol"))
RAW = ROOT / "clues-raw.json"
OUT = SITE / "index.html"
TEMPLATE = ROOT / "template.html"
LEDGER = SITE / "ledger.json"
RISK_TAGS = ROOT / "risk-tags.json"
CLOUDBASE_CONFIG = ROOT / "cloudbase-config.json"
PUBLIC_CLOUDBASE_KEYS = {"envId", "region", "accessKey"}

# --- first-round files that were already on the live Page, not always in pending ---
FIRST_ROUND = {
    "RAD-001": [
        PATROL / "2026-11-28/summer_lun-01-HYHAJjZaEAAtdbh.jpg",
        PATROL / "2026-11-28/summer_lun-02-HYHAJ9KaEAA5Mya.jpg",
        PATROL / "2026-11-28/r2-slim/Ffch3ma-1-HYJKM_UXsAA_wyQ.jpg",
        PATROL / "2026-11-28/r2-slim/Ffch3ma-2-HYJKM_WXMAAst4D.jpg",
        PATROL / "2026-11-28/r2-slim/RIO_YOUN-2-HYBtZE2bEAAWPry.jpg",
        PATROL / "2026-11-28-r5/pulse/kitesrox-2126466601570672826-1.jpg",
    ],
    "RAD-026": [
        PATROL / "2026-11-28/ovowanx-01-HYJHR7Ga8AAIq1I.jpg",
        PATROL / "2026-11-28/ovowanx-02-HYJHSsxbUAE1fLp.jpg",
        PATROL / "2026-11-28/ovowanx-03-HYJHTWka8AAjH8z.jpg",
        PATROL / "2026-11-28/ovowanx-04-HYJHT6qbAAAPeo5.jpg",
    ],
    "RAD-033": [PATROL / "2026-11-28/Zaukqbp-HYJPRryasAA_okl.jpg"],
    "RAD-008": [PATROL / "2026-11-28/MIHUAJUN-HYGeBEZb0AAr6l6.jpg"],
    "RAD-007": [
        PATROL / "2026-11-28/reddit/tieba1.jpg",
        PATROL / "2026-11-28/reddit/tieba2.jpg",
    ],
    "RAD-006": [PATROL / "2026-11-28/reddit/bili.jpg"],
    "RAD-028": [PATROL / "2026-11-28/NYang0912-HYJL2U0bgAA_jrR.jpg"],
    "RAD-029": [PATROL / "2026-11-28/Littleleungg-HYJMS9QaYAAlSNj.jpg"],
    "RAD-030": [
        PATROL / "2026-11-28/sheepyang01-01-HYJL7kKaQAA9g8Z.jpg",
        PATROL / "2026-11-28/sheepyang01-02-HYJL7kIbUAENuWh.jpg",
    ],
    "RAD-032": [
        PATROL / "2026-11-28/XiaotangN25419-01-HYJOBf_bUAIrA2G.jpg",
        PATROL / "2026-11-28/XiaotangN25419-02-HYJOEcOaoAAGJgd.jpg",
        PATROL / "2026-11-28/XiaotangN25419-03-HYJOHWiaoAAqwtI.jpg",
    ],
    "RAD-027": [PATROL / "2026-11-28/r2-slim/IvyQian53-HYJKGhWaoAAsctg.jpg"],
    "RAD-020": [
        # only non-document frames: 08 抖音作品页, 04 新浪网文, 09 X 主页; 05 is a news page
        PATROL / "2026-11-28/TEARS6767-08-HYJPIujbgAAkudR.jpg",
        PATROL / "2026-11-28/TEARS6767-04-HYJO-GDakAAuwgP.jpg",
        PATROL / "2026-11-28/TEARS6767-09-HYJPKFUaQAAf6pg.jpg",
    ],
    "RAD-031": [
        PATROL / "2026-11-28/jiaqian9412133-01-HYJNzosacAAQqq3.jpg",
        PATROL / "2026-11-28/jiaqian9412133-02-HYJNzorbIAEU99c.jpg",
    ],
    "RAD-003": [PATROL / "2026-11-28/r2-slim/prince7ny-HYEjJNqa4AEkpjo.jpg"],
    "RAD-004": [PATROL / "2026-11-28/r2-slim/lhzhilu-1-HYEmWlkb0AAPBXe.jpg"],
    "RAD-005": [PATROL / "2026-11-28/r2-slim/limulu61-HYEpC6bXIAAZTYz.jpg"],
    "RAD-011": [PATROL / "2026-11-28/r2-slim/HeTaoSuu-HYHQ3ZlaUAAyTHa.jpg"],
    "RAD-066": [
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-1.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-2.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-3.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-4.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-5.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-6.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-7.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-8.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-9.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-10.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-11.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-12.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-13.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-14.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-15.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-16.jpg",
        PATROL / "2026-11-28-r13/pulse/ljusion-2126700508924801189-17.jpg",
    ],
    "RAD-067": [PATROL / "2026-11-28-r13/thread/KanagawaWave_1y7p7d2_prdz175jkd4i1.jpeg"],
    "RAD-068": [
        PATROL / "2026-11-29-r14/pulse/izhewv-2126708592065847704-1.jpg",
        PATROL / "2026-11-29-r14/pulse/izhewv-2126708592065847704-2.jpg",
        PATROL / "2026-11-29-r14/pulse/izhewv-2126708592065847704-4.jpg",
    ],
    "RAD-069": [
        PATROL / "2026-11-29-r14/pulse/anycanv-2126709000922390993-1.jpg",
        PATROL / "2026-11-29-r14/pulse/anycanv-2126709000922390993-2.jpg",
        PATROL / "2026-11-29-r14/pulse/anycanv-2126709000922390993-3.jpg",
    ],
    "RAD-070": [
        PATROL / "2026-11-29-r14/pulse/Pavotttt-2126709136805208500-1.jpg",
    ],
    "RAD-071": [
        PATROL / "2026-11-29-r14/pulse/bbhnluv191248-2126710053084524793-1.jpg",
        PATROL / "2026-11-29-r14/pulse/bbhnluv191248-2126710053084524793-2.jpg",
    ],
    "RAD-072": [
        PATROL / "2026-11-29-r15/pulse/LuzhixingX-2126712524561412251-1.jpg",
        PATROL / "2026-11-29-r15/pulse/LuzhixingX-2126712524561412251-2.jpg",
    ],
    "RAD-073": [
        PATROL / "2026-11-29-r17/pulse/Kafkaghqg-2126724794918027271-1.jpg",
    ],
    "RAD-014": [
        PATROL / "2026-11-29-r21/ledger-images/rad-073-01.jpg",
        PATROL / "2026-11-29-r21/ledger-images/rad-073-02.jpg",
    ],
    "RAD-074": [
        PATROL / "2026-11-29-r40/ledger-images/rad-074-01.jpg",
        PATROL / "2026-11-29-r40/ledger-images/rad-074-02.jpg",
        PATROL / "2026-11-29-r40/ledger-images/rad-074-03.jpg",
        PATROL / "2026-11-29-r40/ledger-images/rad-074-04.jpg",
    ],
    "RAD-075": [
        PATROL / "2026-11-29-r46/ledger-images/rad-075-01.jpg",
        PATROL / "2026-11-29-r46/ledger-images/rad-075-02.jpg",
        PATROL / "2026-11-29-r46/ledger-images/rad-075-03.jpg",
    ],
    "RAD-349": [
        Path("/workspace/rad-349-preview/rad-349-01.jpg"),
        Path("/workspace/rad-349-preview/rad-349-02.jpg"),
        Path("/workspace/rad-349-preview/rad-349-03.jpg"),
    ],
}

# Hard exclusions: ID documents, registration cards, securities accounts, captcha, non-domestic frames
EXCLUDE_SUBSTR = [
    # 2026-11-30 publish: do not ship these even if link-id scan or pending expands
    "2127107324351533546-2",  # RAD-077 同帖露腰自拍
    "luckyowl-douyin-live",  # RAD-175 奈奈直播间
    "luckyowl-douyin-profile",  # RAD-175 奈奈主页备查
    "tinker-douyin-baniye",  # RAD-111 同作品补充截图，不另附
    "2127097500310114520-1",  # RAD-173 含两名儿童合影
    "2127100720596095033",  # RAD-175 奈奈原帖配图
    "2127058765660983753",  # RAD-125 直播间短装
    "2127063481937690949",  # RAD-135 研究生证封面
    "2127077822128931217",  # RAD-155 腿型商品图
    "2127080757508342236",  # RAD-158 露背着装
    "2127081137000583442",  # RAD-160 儿童面孔
    "2127087926920327213",  # RAD-163 原一直播间短装
    "huyu-douyin-profile",  # RAD-185 同帖主页仅备查
    "life-xhs-profile",  # RAD-189 主页仅备查
    "life-xhs-appeal",  # RAD-189 申诉页含编号，不上公开站
    "chenhai-xhs-work-1",  # RAD-203 校服造型帧，公开站不用
    "yangxin-xhs-comments",  # RAD-205 评论区含涂抹个人照与外貌攻击
    "brainheart-bili-",  # RAD-199 封面偏暴露，公开站不上图
    "cu-xhs-comments-yuna",  # RAD-200 笔记评论含私人诉讼陈述
    "cu-douyin-profile-yuna",  # RAD-200 主页仅备查
    "cu-xhs-profile-yuna",  # RAD-200 主页仅备查
    "cu-xhs-live-yuna",  # RAD-200 未遮盖数字号的直播原图；用 media-src 已遮盖版
    "erchen-xhs-earnings",  # RAD-204 未遮盖数字号的原图；用 media-src 已遮盖版
    "bailey-douyin-comments-1",  # RAD-196 未裁路人肖像的评论区原图
    "eryang-douyin-xiaoming",  # RAD-181 未裁右半无框图；用 media-src 左半
    "mochen-xhs-review",  # RAD-182 审核详情弹窗不上公开站
    "mochen-xhs-note",  # RAD-182 含地址栏令牌的桌面原图；用 media-src 裁切版
    "tnthaohaochi-taobao-thigh",  # RAD-155 过露主图；用 media-src 商品栏
    "veritas-douyin-woma",  # RAD-158 过露主图；用 media-src 文案栏
    "winter-xhs-jkbra",  # RAD-110 含订单编号
    "ndkywo-douyin-dem1pupu",  # RAD-113 泳装短装
    "tsukiyue-bili-live",  # RAD-124 直播间短装
    "xishengbo-taobao-live-food",  # RAD-212 未遮盖数字号的直播原图；用 media-src 已遮盖版
    "xishengbo-taobao-live-luckin",  # RAD-212 未遮盖数字号的直播原图；用 media-src 已遮盖版
    "2127190042892517418-1",  # RAD-212 无界面框插画，不上公开站
    "2127194648401830359-",  # RAD-214 私信帧与含儿童面孔的原图，只用已裁评论区
    "2127197750341369902-2",  # RAD-217 同帖代币页，不上公开站
    "2127204424460427684",  # RAD-222 原图含疑似未成年面孔，只用裁切
    "2127204463069024389-2",  # RAD-223 户籍／登记类证件页，不上公开站
    "shao-hu-meet",  # RAD-225 未遮盖即时通讯号的原图；用 media-src 已遮盖版
    "2127207100531233112",  # RAD-225 未遮盖即时通讯号的原图；用 media-src 已遮盖版
    "2127207613247181281-3",  # RAD-226 未选用的续帧，不上公开站
    "2127207613247181281-4",  # RAD-226 未选用的续帧，不上公开站
    "jingsun-xhs-grid",  # RAD-227 未遮盖数字号的主页宫格，不上公开站
    "2127208626859450375-1",  # RAD-227 未遮盖数字号的主页宫格，不上公开站
    "2127211791658995986-4",  # RAD-228 未选用配图，不上公开站
    "2127211791658995986-5",  # RAD-228 未选用配图，不上公开站
    "2127211791658995986-6",  # RAD-228 未选用配图，不上公开站
    "2127212130227417377-1",  # RAD-229 同帖非商品页对话截图，不上公开站
    "2127213526150160468-2",  # RAD-231 昵称被涂抹的主页／宫格，不上公开站
    "2127213786457415927-3",  # RAD-233 同帖消息列表与私信，不上公开站
    "2127213786457415927-4",  # RAD-233 同帖消息列表与私信，不上公开站
    "2127210476132295035",  # 证件照片，不建组不上站
    "2127212105019617380",  # 银行卡照片，不建组不上站
    "2127212288684011546",  # 光秃主页／作品宫格，不建组不上站
    "mobelia-douyin-home",  # 光秃主页，不建组不上站
    "2127212656776155503",  # 光秃主页／作品宫格，不建组不上站
    "call-douyin-rove",  # 光秃主页，不建组不上站
    "2127214433374204251",  # 闲鱼交易聊天，不建组不上站
    "usa-xianyu-chat",  # 闲鱼交易聊天，不建组不上站
    "2127210166617797031",  # 闲鱼卖家后台，不上公开站补充
    "iuuxwl-xianyu-l4",  # 闲鱼卖家后台，不上公开站补充
    "2127218623060328868-3",  # RAD-236 同帖主页，不上公开站
    "2127218985511039060-3",  # RAD-237 同帖店铺续页，不上公开站
    "2127219086975529257-3",  # RAD-238 同帖检索结果，不上公开站
    "2127219086975529257-4",  # RAD-238 同帖解读页，不上公开站
    "2127222027434312153-3",  # RAD-242 同帖合同／协议类页面，不上公开站
    "2127222027434312153-4",  # RAD-242 同帖非商品页，不上公开站
    "2127221529134190979",  # RAD-205 补充截图与已发布构图相同，不加第二张；同帖评论区不上站
    "thanks-xhs-luckin",  # RAD-205 补充截图与已发布构图相同，不加第二张
    "2127228623413530654-1",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-2",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-3",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-4",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-5",  # RAD-246 同帖交易聊天，不上公开站
    "jwx-xianyu-chat",  # RAD-246 同帖交易聊天，不上公开站
    "2127228623413530654-6",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-7",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-8",  # RAD-246 未选用配图，不上公开站
    "2127228623413530654-9",  # RAD-246 未选用配图，不上公开站
    "2127228874211656098-2",  # RAD-247 同帖评论续页，不上公开站
    "2127228874211656098-3",  # RAD-247 同帖评论续页，不上公开站
    "2127228874211656098-5",  # RAD-247 同帖评论续页，不上公开站
    "2127219082613457106",  # 平台框不够，不建组不上站
    "han-xhs-exhausted",  # 平台框不够，不建组不上站
    "2127223116275630145",  # 用户主页／宫格，不建组不上站
    "qaq-xhs-kyle",  # 用户主页／宫格，不建组不上站
    "2127226361198899400",  # 用户主页，不建组不上站
    "yu-tieba-home",  # 用户主页，不建组不上站
    "2127227534433792076",  # 用户主页／动态页，不建组不上站
    "sissi-bili-home",  # 用户主页／动态页，不建组不上站
    "2127229893348077874",  # 用户主页／作品宫格，不建组不上站
    "2127229673667235906",  # 用户主页／作品宫格，不建组不上站
    "ma-douyin-anna",  # 用户主页／作品宫格，不建组不上站
    "2127226409101980151",  # 闲鱼卖家后台，不上公开站补充
    "shitt-xianyu-l4",  # 闲鱼卖家后台，不上公开站补充
    "2127228623123800432",  # 观察项，不建组不上站
    "lbz-dongying-comments",  # 观察项，不建组不上站
    "2127230460950639007",  # 交易聊天／私信同类，不建组不上站
    "han-xhs-shebao",  # 图文页框不够，不建组不上站
    "2127246976551165988",  # 图文页框不够，不建组不上站
    "a114515-xianyu-appeal",  # 处罚／申诉页，不建组不上公开站
    "2127239084427157854",  # 处罚／申诉页，不建组不上公开站
    "yx12wa-xianyu-l4",  # 闲鱼卖家后台，不上公开站补充
    "2127232985204396341",  # 闲鱼卖家后台，不上公开站补充
    "5nnncc-xianyu-l5",  # 闲鱼卖家后台，不上公开站补充
    "2127238580380823711",  # 闲鱼卖家后台，不上公开站补充
    "moon-xianyu-l4",  # 闲鱼卖家后台，不上公开站补充
    "2127244578327773538",  # 闲鱼卖家后台，不上公开站补充
    "2127234661810356285-2",  # RAD-253 同帖礼盒海报含儿童造型，不上公开站
    "2127239947140657643-2",  # RAD-260 封面含儿童面孔，不上公开站
    "2127243726846337064-1",  # RAD-265 同帖手写遗书未上站
    "2127243726846337064-3",  # RAD-265 同帖手写遗书未上站
    "2127245248229490875",  # 分享卡含二维码，不建组不上站
    "2127245148967010469",  # 分享卡含二维码，不建组不上站
    "2127243858287399102",  # 分享卡含二维码，不建组不上站
    "kevinsims-taobao-checkout.jpg",  # 未裁下单页含公益栏儿童用餐照片，不上公开站
    "checkout-original.jpg",  # 未裁下单页原图，不上公开站
    "1y8zqf9-3-tieba-compose.jpg",  # 发表评论草稿，不上公开站
    "1y901mp-3-chat.jpg",  # 私信／对话记录，不上公开站
    "1y901mp-4-weibo-group.jpg",  # 群聊／聊天记录，不上公开站
    "csu-douyin-income.jpg",  # 创作者收入账单，不建组不上公开站
    "kyy-xhs-creator-notices.jpg",  # 创作者通知列表，不建组不上公开站
    "r077-backend-L4-same-as-moon.jpg",  # 卖家后台，不上公开站
    "r077-backend-L4-ying888e.jpg",  # 卖家后台，不上公开站
    "r077-backend-L5-suisaisya.jpg",  # 卖家后台，不上公开站
    "xiaoyao-xianyu-rstudio.jpg",  # 已有组补充，不加新公开图
    "2127271622742769688",  # 已有组补充，不加新公开图；含敏感文件名的软件窗口不上站
    "shindad-weibo-hot-yanglanlan.jpg",  # 已有组补充，不加新公开图
    "shindad-weibo-topic-yanglanlan.jpg",  # 已有组补充，不加新公开图
    "2127265919261176232",  # 已有组补充，不加新公开图
    "2127269827647836590-2",  # 监控画面未上站
    "2127266845388337172-2",  # 同帖未选用配图，不上公开站
    "2127266845388337172-3",  # 同帖未选用配图，不上公开站
    "MixiBingCheng-tb-opencode.jpg",  # 已有组私下记录，不加新公开图
    "SueAksdal96679-rad077-backend.jpg",  # 卖家后台，不上公开站
    "ShindadNB-rad238-hotsearch.jpg",  # 已有组私下记录，不加新公开图
    "zhangbuwei007-rad271-xiaowangzi.jpg",  # 已有组私下记录，不加新公开图
    "Yuanyuxudvsy-weibo-fans-only.jpg",  # 不公开建组，正文含不宜展示内容，不上公开站
    "AHUAN-creator-income.jpg",  # 创作者收入后台，不建组不上公开站
    "AmbitiousXU-dy-appeal.jpg",  # 申诉进度页，不建组不上公开站
    "WuJieKe1999-channels-notice.jpg",  # 创作者通知中心，不建组不上公开站
    "maxuecong-dy-creator-notice.jpg",  # 创作者通知，不建组不上公开站
    "shitshitppl-dy-index-tools.jpg",  # 创作者工具面板，不建组不上公开站
    "zf5ka2-dy-profile.jpg",  # 主页／作品卡，不建组不上公开站
    "shayu788-xianyu-to-ship.jpg",  # 卖家待发货后台，不建组不上公开站
    "1y91tzm-1.jpg",  # 未涂数字账号的原图，公开只用已涂安全图
    "2127337298425749965-2",  # RAD-294 同帖官方号主页／作品网格未上站
    "2127309842855743593-1",  # 同帖信息流拼图，平台框不如热榜完整，未上站
    "2127312772438671495-2",  # 同帖考试页平台框不足，未上站
    "2127336987388711221-2",  # 同帖评论区不是搜索页，未上站
    "2127335353493438953-3",  # 同帖评论续图，公开只用含话题名的一帧
    "2127350873735221634-2",  # RAD-318 同帖其他配图未上站
    "2127361547857264881-1",  # RAD-320 未裁私信通知条的原图，公开只用已裁评论区
    "2127361547857264881-2",  # RAD-320 同帖微信私聊未上站
    "2127361547857264881-3",  # RAD-320 同帖微信私聊未上站
    "09-aa-1",  # RAD-320 未裁私信通知条的交回图，公开只用已裁评论区
    "2127366171779297463-2",  # RAD-322 同帖私聊未上站
    "2127380429158367684-2",  # RAD-324 评论区未上站
    "2127380429158367684-3",  # RAD-324 评论区未上站
    "2127380429158367684-4",  # RAD-324 评论区未上站
    "2127380429158367684-5",  # RAD-324 评论区未上站
    "2127380429158367684-6",  # RAD-324 评论区未上站
    "1y95wss-",  # RAD-321 未涂原图与带内部用语的涂改图未上站
    "1y95wss-weibo-redacted",  # RAD-321 带内部用语的涂改图未上站
    "2127362725407756749-1",  # RAD-238 与已发布构图相同的热搜列表，不加重复配图
    "2127362725407756749-3",  # RAD-238 与已发布构图相同的话题页，不加重复配图
    "2127363899963957519-1",  # RAD-238 同组另一帖热搜列表，不加重复配图
    "2127363899963957519-2",  # RAD-238 同组另一帖解读页，公开只用已收录的补充图
    "2127363899963957519-3",  # RAD-238 同组另一帖话题页，不加重复配图
    "EANMLGB-",
    "TEARS6767-01-",
    "TEARS6767-02-",
    "TEARS6767-03-",
    "TEARS6767-06-",
    "TEARS6767-07-",
    "wenchengwude-2126426064452997164-2",  # 证件照
    "Wkings_crypto-2126326432431497603-1",  # 证券账户界面
    "KanagawaWave_1y7ekab_",  # handled specially below
    "sama_ybp-2126269321920053657-2",  # 仿 Claude 界面
    "AliMoha08052293-2126217168203268517-1",  # 交友 app
    "AliMoha08052293-2126217168203268517-4",  # 货架截帧
    "wangcailian-2126472173774930070-4",
    "wangcailian-2126472173774930070-5",
    "KanagawaWave_1y7mjmn_8xh1n6b0zc4i1",  # 群聊拼图右半为非界面实拍
    "KanagawaWave_1y7mjmn_a4xnn4yzyc4i1",  # 纯实拍，非 App 界面
    "2127468446955000316-3",  # RAD-343 手机通知条且评论与原句无关，不上站
    "2127509217817002047-1",  # RAD-347 自拍且框不完整，不上站
    "2127518029261005219",  # RAD-349 未遮盖原图（可能含儿童面孔），不上公开站
    "2127457877401247960",  # 证件信息，不建组不上站
    "2127481754432794666",  # 裸露画面，不建组不上站
    "2127573098648195419-1",  # 历史合影含儿童面孔，不上站
    "2127572520845168811",  # RAD-077 卖家后台／自拍，不公开补充
    "2127553618052251829",  # 私信且含婴幼儿面孔，不附
    "2127538178592768347",  # 改 IP 广告二维码，不附
    "2127538281311355373",  # 改 IP 广告二维码，不附
    "2127560134050324691",  # 扫码名片，不附
    "2127574608866132282",  # 儿童英语动画主页，不附
    "2127529361326932086",  # RAD-352 含站内路人的原帧，用裁切／拼接公开图
    "2127563922555441468-1",  # RAD-359 含楼道静帧的原帧，用裁切公开图
    "19tg1coyc0j9d",  # 快手作品页含清晰儿童正面，不入库不上站
    "l2-offroster",  # 未涂选民证／选票／名单原图，不上公开站
    "1y9tklv-1",  # 选民证／名单实拍，不上站
    "1y9tklv-2.jpg",  # 未涂小红书帧，用已涂公开图
    "1y9tklv-3.jpg",  # 未涂微博帧，用已涂公开图
    "1y9tklv-4",
    "1y9tklv-5",
    "1y9tklv-6",
    "1y9tmao-1",
    "chiguashe-59917",  # 开盒／隐私内容，不入库不上站
    "chenpioo77_DgY0pNpk7ZP",  # 含二维码的活动海报，不上公开站、不解码
    "yt-tCUjA6jHq94-0238",  # 高校官网通知，不是社交作品页
    "yt-tCUjA6jHq94-0052",  # 新闻图形，不入库
    "yt-c2OvPaXVsDU-0505",  # 热搜榜私下备忘，不公开补充
    "2127594030162960688-1",  # 韩文私信，不附
    "2127602351762706507-2",  # 营业执照照片，不上站
    "times001-831760",  # 含身份证栏材料，不打开不上站
]

# RAD-054 third image is the organ-donation registration card (filename not in the two allowed ones)
RAD054_OK = {
    "KanagawaWave_1y7ekab_uj0myn5pla4i1.jpeg",
    "KanagawaWave_1y7ekab_2ehl2nppla4i1.jpeg",
}

CAPTCHA_HINTS = ("验证码", "captcha", "登录墙", "login-wall", "log-in-to-douyin")


def is_excluded(path: Path) -> bool:
    name = path.name
    s = str(path)
    if "KanagawaWave_1y7ekab_" in name:
        return name not in RAD054_OK
    for frag in EXCLUDE_SUBSTR:
        if frag in s or frag in name:
            # KanagawaWave handled above; skip generic fragment that would over-match
            if frag == "KanagawaWave_1y7ekab_":
                continue
            return True
    lower = name.lower()
    if any(h in lower for h in ("captcha", "login-wall")):
        return True
    return False


def export_jpeg(path: Path, dest: Path, max_side=800, quality=80) -> None:
    im = Image.open(path)
    if im.mode in ("RGBA", "P"):
        bg = Image.new("RGB", im.size, (239, 236, 230))
        if im.mode == "P":
            im = im.convert("RGBA")
        bg.paste(im, mask=im.split()[-1] if im.mode == "RGBA" else None)
        im = bg
    elif im.mode != "RGB":
        im = im.convert("RGB")
    w, h = im.size
    scale = max_side / max(w, h)
    if scale < 1:
        im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
    dest.parent.mkdir(parents=True, exist_ok=True)
    im.save(dest, format="JPEG", quality=quality, optimize=True)


def media_url(key: str) -> str:
    return f"media/{key}.jpg"


def mono_icon(d, color):
    return (
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" '
        f'focusable="false"><path fill="{color}" d="{d}"/></svg>'
    )


def build_platforms(tieba_svg, icon_paths, marks):
    return [
        {"keys": ["twitter", "x"], "svg": mono_icon(icon_paths["x"], "#000000")},
        {"keys": ["threads"], "svg": marks["threads"]},
        {"keys": ["reddit"], "svg": mono_icon(icon_paths["reddit"], "#FF4500")},
        {"keys": ["抖音", "douyin", "tiktok"], "svg": mono_icon(icon_paths["douyin"], "#111111")},
        {"keys": ["小红书", "xiaohongshu"], "svg": marks["xiaohongshu"]},
        {"keys": ["微博视频号", "微博", "weibo"], "svg": mono_icon(icon_paths["weibo"], "#E6162D")},
        {"keys": ["贴吧", "tieba", "百度贴吧"], "svg": tieba_svg},
        {"keys": ["哔哩哔哩", "bilibili", "b站", "b 站"], "svg": mono_icon(icon_paths["bilibili"], "#00A1D6")},
        {"keys": ["知乎", "zhihu"], "svg": marks["zhihu"]},
        {"keys": ["闲鱼", "goofish", "xianyu"], "svg": marks["xianyu"]},
        {"keys": ["淘宝", "taobao"], "svg": marks["taobao"]},
        {"keys": ["天猫", "tmall"], "svg": marks["tmall"]},
        {"keys": ["快手", "kuaishou", "kwai"], "svg": marks["kuaishou"]},
        {"keys": ["微信视频号", "微信公众号", "公众号", "微信", "wechat", "weixin"], "svg": marks["wechat"]},
        {"keys": ["新浪网", "新浪", "sina"], "svg": marks["sina"]},
    ]


# ---- time formatting (Asia/Taipei / Beijing, already stored as such) ----
DT = re.compile(r"(?:约\s*)?(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?")
DT_CN = re.compile(r"(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{2}))?")


def parse_dt(text: str):
    if not text:
        return None
    m = DT.search(text)
    if m:
        year = int(m.group(1) or 2026)
        month, day = int(m.group(2)), int(m.group(3))
        hour = int(m.group(4)) if m.group(4) is not None else None
        minute = int(m.group(5)) if m.group(5) is not None else None
        second = int(m.group(6)) if m.group(6) is not None else None
        return year, month, day, hour, minute, second
    m = DT_CN.search(text)
    if m:
        month, day = int(m.group(1)), int(m.group(2))
        hour = int(m.group(3)) if m.group(3) is not None else None
        minute = int(m.group(4)) if m.group(4) is not None else None
        return 2026, month, day, hour, minute, None
    return None


def fmt_tuple(t, with_seconds=False):
    if not t:
        return ""
    y, mo, d, h, mi, s = t
    base = f"{mo}月{d}日"
    if h is None:
        return base
    clock = f"{h:02d}:{mi:02d}"
    if with_seconds and s is not None:
        clock += f":{s:02d}"
    return f"{base} {clock}"


def to_sort_key(t):
    if not t:
        return (0, 0, 0, 0, 0, 0)
    y, mo, d, h, mi, s = t
    return (y, mo, d, h if h is not None else 0, mi or 0, s or 0)


# ---- image discovery from pending reasons and links ----
RANGE_RE = re.compile(
    r"(/workspace/radar-patrol/[^\s\"'，。；]+?)(\d+)\.(jpg|jpeg|png|webp)\s*(?:至|到|–|—|-)\s*(\d+)\.(?:jpg|jpeg|png|webp)",
    re.I,
)
RANGE_CN = re.compile(
    r"(/workspace/radar-patrol/[^\s\"'，。；]+?)(\d+)\.(jpg|jpeg|png|webp)\s*至\s*(\d+)\.(?:jpg|jpeg|png|webp)",
    re.I,
)
LIST_RE = re.compile(
    r"(/workspace/radar-patrol/[^\s\"'，。；]+?)(\d+)\.(jpg|jpeg|png|webp)\s*[、,，]\s*(\d+)\.(?:jpg|jpeg|png|webp)",
    re.I,
)
PATH_RE = re.compile(r"/workspace/radar-patrol/[^\s\"'，。；、]+?\.(?:jpg|jpeg|png|webp)", re.I)
FILE_RE = re.compile(r"\b([A-Za-z0-9][A-Za-z0-9_.-]{8,}\.(?:jpg|jpeg|png|webp))\b", re.I)
STATUS_RE = re.compile(r"(?:x\.com|twitter\.com)/[^/]+/status/(\d+)")
REDDIT_RE = re.compile(r"reddit\.com/r/([^/]+)/comments/([a-z0-9]+)", re.I)

_INDEX = None


def file_index():
    global _INDEX
    if _INDEX is not None:
        return _INDEX
    by_name = {}
    if PATROL.exists():
        for p in PATROL.rglob("*"):
            if not p.is_file():
                continue
            if p.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
                continue
            by_name.setdefault(p.name, []).append(p)
    _INDEX = by_name
    return by_name


def expand_pending_paths(text: str) -> list[Path]:
    found: list[Path] = []
    seen = set()

    def add(p: Path):
        if p.exists() and p.resolve() not in seen:
            seen.add(p.resolve())
            found.append(p)

    for m in RANGE_RE.finditer(text.replace("、", "、")):
        prefix, a, ext, b = m.group(1), int(m.group(2)), m.group(3), int(m.group(4))
        lo, hi = min(a, b), max(a, b)
        if hi - lo > 20:
            continue
        for n in range(lo, hi + 1):
            add(Path(f"{prefix}{n}.{ext}"))

    # "1.jpg、2.jpg、3.jpg" or "1.jpg、2.jpg"
    for m in re.finditer(
        r"(/workspace/radar-patrol/[^\s\"']+?)(\d+)\.(jpg|jpeg|png|webp)((?:\s*[、,，]\s*\d+\.(?:jpg|jpeg|png|webp))+)",
        text,
        re.I,
    ):
        prefix, first, ext, rest = m.group(1), int(m.group(2)), m.group(3), m.group(4)
        add(Path(f"{prefix}{first}.{ext}"))
        for n in re.findall(r"(\d+)\.(?:jpg|jpeg|png|webp)", rest, re.I):
            add(Path(f"{prefix}{int(n)}.{ext}"))

    for m in PATH_RE.finditer(text):
        raw = m.group(0).rstrip("。；，、）)")
        add(Path(raw))

    # bare filenames mentioned in pending.
    # If an explicit path already provided this name, do not also pick up
    # same-named files from other packages (a superseded draft can collide).
    already_names = {p.name for p in found}
    for m in FILE_RE.finditer(text):
        name = m.group(1)
        if name in already_names:
            continue
        hits = file_index().get(name, [])
        for p in hits:
            add(p)
            already_names.add(p.name)

    return found


SKIP_DIR_PARTS = {
    "pulse-work", "thread-work", "img-staging", "tmp", "cmp-rad052-preview",
    "r2-slim",  # prefer canonical first-round paths when mapped; still allowed via FIRST_ROUND
    "publish-rad317-329",  # superseded unused package; same rad-NNN names, different pictures
}

def is_work_copy(path: Path) -> bool:
    parts = set(path.parts)
    # tmp folder or staging / work trees are duplicates of official pulse/thread archives
    if "tmp" in parts or "pulse-work" in parts or "thread-work" in parts or "img-staging" in parts:
        return True
    if "cmp-rad052-preview" in parts:
        return True
    # unused package kept as a draft; its rad-NNN filenames collide with later packages
    if "publish-rad317-329" in parts:
        return True
    return False


def prefer_official(paths: list[Path]) -> list[Path]:
    """Dedupe by filename, preferring official pulse/thread/first-round copies over work trees."""
    by_name: dict[str, Path] = {}
    for p in paths:
        if is_work_copy(p):
            # only keep if no official copy seen yet
            if p.name not in by_name:
                by_name[p.name] = p
            continue
        # official always wins
        by_name[p.name] = p
    # stable: official first in original relative order
    official, work = [], []
    seen = set()
    for p in paths:
        chosen = by_name.get(p.name)
        if chosen is None or chosen.resolve() in seen:
            continue
        seen.add(chosen.resolve())
        if is_work_copy(chosen):
            work.append(chosen)
        else:
            official.append(chosen)
    return official + work


def files_for_links(links) -> list[Path]:
    found: list[Path] = []
    seen = set()
    idx = file_index()
    for link in links or []:
        href = link.get("href") or ""
        m = STATUS_RE.search(href)
        if m:
            sid = m.group(1)
            for name, paths in idx.items():
                if sid in name:
                    for p in paths:
                        if is_work_copy(p):
                            continue
                        if p.resolve() not in seen:
                            seen.add(p.resolve())
                            found.append(p)
            continue
        m = REDDIT_RE.search(href)
        if m:
            sub, pid = m.group(1), m.group(2)
            needle = f"{sub}_{pid}_".lower()
            for name, paths in idx.items():
                low = name.lower()
                if needle in low or (pid.lower() in low and sub.lower() in low):
                    for p in paths:
                        if is_work_copy(p):
                            continue
                        if p.resolve() not in seen:
                            seen.add(p.resolve())
                            found.append(p)
    return found


def collect_images(clue: dict) -> tuple[list[Path], list[str]]:
    notes = []
    ordered: list[Path] = []
    seen = set()

    def add_many(paths, why):
        n = 0
        for p in paths:
            p = Path(p)
            if not p.exists():
                continue
            if is_excluded(p):
                notes.append(f"排除 {p.name}")
                continue
            key = p.resolve()
            if key in seen:
                continue
            seen.add(key)
            ordered.append(p)
            n += 1
        return n

    add_many(FIRST_ROUND.get(clue["id"], []), "first-round")

    pending_text = "\n".join(
        (item.get("reason") or "") + " " + (item.get("source") or "")
        for item in clue.get("pending") or []
    )
    add_many(expand_pending_paths(pending_text), "pending")

    add_many(files_for_links(clue.get("links") or []), "links")

    ordered = prefer_official(ordered)
    # Default cap stays 8 so previously published sets are unchanged.
    # A few later supplements are short image sequences and need a higher cap.
    cap = {"RAD-022": 16, "RAD-050": 16, "RAD-065": 16, "RAD-066": 17}.get(clue["id"], 8)
    if len(ordered) > cap:
        notes.append(f"配图由 {len(ordered)} 张收至 {cap} 张（优先靠前样本）")
        ordered = ordered[:cap]
    return ordered, notes


def lookup_label(platforms: list[str]) -> str:
    return "、".join(platforms) if platforms else "尚未指定"


def account_from_links(clue: dict) -> str:
    accs = []
    for link in clue.get("links") or []:
        title = link.get("title") or ""
        href = link.get("href") or ""
        m = re.search(r"@([A-Za-z0-9_]+)", title)
        if m:
            a = "@" + m.group(1)
            if a not in accs:
                accs.append(a)
            continue
        m = re.search(r"(?:x\.com|twitter\.com)/([A-Za-z0-9_]+)/status/", href)
        if m:
            a = "@" + m.group(1)
            if a not in accs:
                accs.append(a)
            continue
        m = re.search(r"u/([A-Za-z0-9_-]+)", title)
        if m:
            a = "u/" + m.group(1)
            if a not in accs:
                accs.append(a)
            continue
        m = re.search(r"reddit\.com/r/([^/]+)/", href)
        if m:
            a = "r/" + m.group(1)
            if a not in accs:
                accs.append(a)
    return "、".join(accs) if accs else "未见完整账号"


OVERSEAS_SITES = {"X", "Reddit", "Twitter"}

def discovery_times(clue: dict) -> list:
    times = []
    for link in clue.get("links") or []:
        site = (link.get("site") or "").strip()
        # 发现时间只用境外入口（X / Reddit），不用境内原帖发布时间
        if site and site not in OVERSEAS_SITES:
            continue
        href = link.get("href") or ""
        if site not in OVERSEAS_SITES and not (
            "x.com/" in href or "twitter.com/" in href or "reddit.com/" in href
        ):
            continue
        t = parse_dt(link.get("date") or "")
        if t:
            times.append(t)
    # also parse 境外发现时间 in publishTime
    pub = clue.get("publishTime") or ""
    # split on 境外
    for chunk in re.split(r"[；;。]", pub):
        if "境外" in chunk or "转发" in chunk:
            # may contain multiple @user 于 DATE
            for m in re.finditer(
                r"(?:于|：|:)\s*(约\s*)?(\d{4}-\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?)",
                chunk,
            ):
                t = parse_dt(m.group(2))
                if t:
                    times.append(t)
            if not re.search(r"\d{4}-\d{1,2}-\d{1,2}", chunk):
                t = parse_dt(chunk)
                if t:
                    times.append(t)
    # unique preserve order
    out = []
    seen = set()
    for t in times:
        if t not in seen:
            seen.add(t)
            out.append(t)
    out.sort(key=to_sort_key)
    return out


def appeared_text(times: list) -> str:
    """Only when multiple overseas samples form a real time span. Never include 画面时间."""
    if len(times) >= 2:
        a, b = times[0], times[-1]
        if fmt_tuple(a) != fmt_tuple(b):
            return f"{fmt_tuple(a)} – {fmt_tuple(b)}"
    return ""


def appeared_history_sentence(times: list) -> str:
    span = appeared_text(times)
    if not span:
        return ""
    a, b = [p.strip() for p in span.split("–", 1)]
    return f"境外样本出现于 {a} 至 {b}。"


_STATUS_REWRITE = [
    (r"列为待跟进，不升为观察线索", "状态为待站内回查"),
    (r"不升级为观察线索或优先核查", "状态为待站内回查"),
    (r"不升为观察线索或优先核查", "状态为待站内回查"),
    (r"不升级为观察线索", "状态为待站内回查"),
    (r"不升为观察线索", "状态为待站内回查"),
    (r"因玩法特征鲜明列为待跟进", "状态为待站内回查"),
    (r"列为待跟进", "状态为待站内回查"),
    (r"保持待跟进", "状态为待站内回查"),
    (r"状态保持待站内回查，不升级", "状态为待站内回查"),
    (r"保持待站内回查，不升级", "状态为待站内回查"),
    (r"仍未站内核对，不升级", "仍未站内核对，状态为待站内回查"),
    (r"尚未在站内核对，不升级", "尚未在站内核对，状态为待站内回查"),
    (r"原帖尚未在站内打开，不升级", "原帖尚未在站内打开，状态为待站内回查"),
    (r"截图内账号仍未在站内核对，不升级", "截图内账号仍未在站内核对，状态为待站内回查"),
    (r"原帖与评论均未打开，不升级", "原帖与评论均未打开，状态为待站内回查"),
    (r"故不升级", "状态为待站内回查"),
    (r"不升级", "状态为待站内回查"),
    (r"^待跟进。", ""),
]
_STATUS_REWRITE = [(re.compile(p), r) for p, r in _STATUS_REWRITE]


def sanitize_status_language(text: str) -> str:
    """Drop retired status-ladder wording; keep a single 待站内回查 default."""
    if not text:
        return text
    s = text
    for pat, repl in _STATUS_REWRITE:
        s = pat.sub(repl, s)
    s = s.replace("待跟进", "待站内回查")
    s = s.replace("列为待站内回查，状态为待站内回查", "列为待站内回查")
    s = re.sub(r"(状态为待站内回查[。；，]?\s*){2,}", "状态为待站内回查。", s)
    s = re.sub(r"状态为待站内回查。+", "状态为待站内回查。", s)
    return s


def clean_visible(text: str, add_period: bool = True) -> str:
    return professionalize(sanitize_status_language(text), add_period=add_period)


def found_at_text(times: list, clue: dict) -> tuple[str, bool]:
    """Return (display, uncertain)."""
    if times:
        # if the earliest has no clock, mark uncertain
        t = times[0]
        uncertain = t[3] is None
        return fmt_tuple(t), uncertain
    # last resort: discoveredAt date only
    t = parse_dt(clue.get("discoveredAt") or "")
    if t:
        return fmt_tuple(t), True
    return "时间待核", True


def history_time(text: str) -> str:
    t = parse_dt(text)
    return fmt_tuple(t) if t else text.replace(" 北京时间", "")


def split_quotes(text: str) -> list[str]:
    if not text:
        return []
    parts = [p.strip() for p in re.split(r"(?<=。)\s*", text) if p.strip()]
    # keep reasonably sized paragraphs: if too many tiny ones, join
    if len(parts) <= 6:
        return parts or [text]
    # group into ~4 chunks
    chunks, buf = [], ""
    for p in parts:
        if len(buf) + len(p) > 180 and buf:
            chunks.append(buf)
            buf = p
        else:
            buf = (buf + p) if buf.endswith("。") or not buf else buf + p
    if buf:
        chunks.append(buf)
    return chunks[:8]


FORBIDDEN = ("巡查雷达", "Qinglan", "qinglan")


def normalize_ledger_path(value) -> str:
    """Published ledger path. Omitted or unknown values are 境外回查."""
    raw = str(value or "").strip().lower()
    if raw in {"domestic", "inland"}:
        return "domestic"
    return "outbound"


def transform_related(raw) -> list[dict]:
    items = []
    for row in raw or []:
        if not isinstance(row, dict):
            continue
        title = clean_visible(row.get("title") or "", add_period=False)
        if not title:
            continue
        item = {"title": title}
        platform = clean_visible(row.get("platform") or "", add_period=False)
        note = clean_visible(row.get("note") or "", add_period=False)
        if platform:
            item["platform"] = platform
        if note:
            item["note"] = note
        items.append(item)
    return items


def transform_clue(raw: dict, img_keys: list[str], image_note: str) -> dict:
    times = discovery_times(raw)
    found_at, uncertain = found_at_text(times, raw)
    platforms = raw.get("reviewPlatforms") or []
    links = []
    for link in raw.get("links") or []:
        site = link.get("site") or ""
        title = link.get("title") or link.get("href") or "原帖"
        date = link.get("date") or ""
        dtf = fmt_tuple(parse_dt(date)) if date else ""
        label = f"{site} · {title}" if site else title
        if dtf:
            label = f"{label}（{dtf}）"
        links.append({"label": label, "href": link.get("href") or ""})
    first = (raw.get("links") or [{}])[0]
    post_url = first.get("href") or ""
    post_label = "打开原帖" if post_url else "暂无原帖链接"

    hist = []
    for item in raw.get("history") or []:
        hist.append({
            "time": history_time(item.get("time") or ""),
            "text": clean_visible(item.get("text") or ""),
        })
    span_note = appeared_history_sentence(times)
    if span_note:
        hist.insert(0, {"time": "", "text": span_note})

    quotes = [clean_visible(q, add_period=False) for q in split_quotes(raw.get("quotes") or "")]
    # short quote for list field
    quote = clean_visible((raw.get("quotes") or "").strip(), add_period=False)
    if len(quote) > 80:
        # prefer a distinctive short clause
        short = re.split(r"[。；\n]", quote)[0].strip()
        quote = (short[:72] + "…") if len(short) > 72 else short

    domestic_detail = (raw.get("domesticPosts") or "") + (
        (" " + raw.get("verification")) if raw.get("verification") else ""
    )

    item = {
        "id": raw["id"],
        "title": raw.get("title") or raw["id"],
        "summary": clean_visible(raw.get("summary") or ""),
        "status": "待站内回查",
        "images": img_keys,
        "foundPlatform": raw.get("sourcePlatform") or "",
        "foundAt": found_at,
        "foundAtUncertain": uncertain,
        "account": account_from_links(raw),
        "quote": quote,
        "postLabel": post_label,
        "postUrl": post_url,
        "lookupPlatform": lookup_label(platforms),
        "domestic": "待站内回查",
        "quotes": quotes,
        "links": links,
        "domesticDetail": clean_visible(domestic_detail),
        "history": hist,
        "imageNote": clean_visible(image_note, add_period=False) if image_note else "",
        "nature": clean_visible(raw.get("nature") or ""),
    }
    path = normalize_ledger_path(raw.get("path"))
    if path != "outbound":
        item["path"] = path
    found_place = clean_visible(raw.get("foundPlace") or "", add_period=False)
    signal = clean_visible(raw.get("signal") or "", add_period=False)
    related = transform_related(raw.get("related"))
    if found_place:
        item["foundPlace"] = found_place
    if signal:
        item["signal"] = signal
    if related:
        item["related"] = related
    return item


def load_previous_clues() -> dict:
    """Published clue ids, pictures, and sample counts from the last build.

    Used only to avoid dropping an already published ledger, and to notice a
    later supplement. Missing sampleCount means "no baseline yet", not zero.
    """
    path = ROOT / "clues.json"
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    out = {}
    for clue in data.get("clues") or []:
        cid = clue.get("id")
        if not cid:
            continue
        images = [k for k in (clue.get("images") or []) if isinstance(k, str)]
        image_count = clue.get("imageCount")
        if not isinstance(image_count, int):
            image_count = len(images)
        sample_count = clue.get("sampleCount")
        if not isinstance(sample_count, int):
            sample_count = None
        out[cid] = {
            "images": images,
            "imageCount": image_count,
            "sampleCount": sample_count,
            "supplementedAt": clue.get("supplementedAt") or "",
        }
    return out


def published_sample_count(raw: dict, image_count: int) -> int:
    """Stable sample total for supplement detection.

    Links whose title says they do not count are skipped. When none remain,
    the published pictures are the samples. A higher number on a later build
    is a supplement; the number itself is not one.
    """
    n = 0
    for link in raw.get("links") or []:
        title = link.get("title") or ""
        if "不计新样本" in title or "不计新的境内" in title:
            continue
        if not (link.get("href") or "").strip():
            continue
        n += 1
    if n == 0:
        return image_count
    return n


def supplemented_at(prev: dict, image_count: int, sample_count: int, updated_at: str) -> str:
    """Keep an existing supplement time. Set one only when a count grows."""
    current = (prev or {}).get("supplementedAt") or ""
    prev_images = (prev or {}).get("imageCount")
    prev_samples = (prev or {}).get("sampleCount")
    grew = False
    if isinstance(prev_images, int) and image_count > prev_images:
        grew = True
    if isinstance(prev_samples, int) and sample_count > prev_samples:
        grew = True
    if grew:
        return updated_at or current
    return current


def assert_ledger_extends(previous: dict, clues: list[dict]) -> None:
    """Never publish a site that drops an existing clue or a picture still on disk."""
    by_id = {c["id"]: c for c in clues}
    missing_ids = sorted(set(previous) - set(by_id))
    if missing_ids:
        raise SystemExit("拒绝删除已发布线索: " + ", ".join(missing_ids))
    if previous:
        def num(cid: str) -> int:
            m = re.search(r"(\d+)", cid or "")
            return int(m.group(1)) if m else 0
        if max(num(c["id"]) for c in clues) < max(num(i) for i in previous):
            raise SystemExit("拒绝回退线索编号")
    for cid, prev in previous.items():
        have = set(by_id[cid].get("images") or [])
        for key in prev.get("images") or []:
            if (MEDIA / f"{key}.jpg").is_file() and key not in have:
                raise SystemExit(f"拒绝撤下已发布配图 {key}")


def load_cloudbase_web_config():
    """Public env id only. Refuse client secrets and private keys."""
    if not CLOUDBASE_CONFIG.exists():
        return None
    data = json.loads(CLOUDBASE_CONFIG.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise SystemExit("src/cloudbase-config.json 必须是 JSON 对象")
    secret_markers = ("private_key", "client_secret", "clientSecret", "client_email")
    if data.get("type") == "service_account" or any(key in data for key in secret_markers):
        raise SystemExit("拒绝把密钥写入站点。src/cloudbase-config.json 只能放公开环境编号。")
    blob = json.dumps(data)
    if "BEGIN PRIVATE" in blob or "client_secret" in blob.lower():
        raise SystemExit("拒绝把密钥写入站点。")
    extra = sorted(set(data) - PUBLIC_CLOUDBASE_KEYS)
    if extra:
        raise SystemExit("src/cloudbase-config.json 含非公开字段: " + ", ".join(extra))
    return data


def cloudbase_config_js(data) -> str:
    blob = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return blob.replace("<", "\\u003c")



BRAND_ASSET_FILES = (
    "logo-twin-gaze.svg",
    "logo-twin-gaze.png",
    "apple-touch-icon.png",
    "favicon-32.png",
    "favicon-64.png",
    "og-image.png",
)


def install_brand_assets() -> None:
    """Copy the locked twin-gaze mark and share icons into media/. Never redraw the old emblem."""
    MEDIA.mkdir(parents=True, exist_ok=True)
    for name in BRAND_ASSET_FILES:
        src = ROOT / "assets" / name
        if not src.exists():
            raise SystemExit(f"missing brand asset src/assets/{name}")
        dest = MEDIA / name
        dest.write_bytes(src.read_bytes())


def mark_fonts_ready() -> bool:
    """True when the machine has the fonts the published marks were drawn with."""
    noto = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc")
    noto_reg = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
    inter = Path("/usr/share/fonts/truetype/sand-box/google/Inter/Inter-VariableFont_opsz,wght.ttf")
    return (noto.exists() or noto_reg.exists()) and inter.exists()


def extract_js_json(html: str, const_name: str):
    token = f"const {const_name} = "
    i = html.find(token)
    if i < 0:
        return None
    j = html.find(";\n", i)
    if j < 0:
        return None
    try:
        return json.loads(html[i + len(token):j])
    except json.JSONDecodeError:
        return None



DOMAIN_TAGS = [
    "涉政",
    "涉军",
    "涉警",
    "历史虚无主义",
    "未成年人网络保护",
    "性别对立",
    "“饭圈”乱象",
    "网络暴力",
    "AI应用乱象",
    "网络谣言和虚假信息",
    "淫秽色情和低俗信息",
    "宣扬邪教和封建迷信",
    "恶意挑动负面情绪",
    "LGBT",
    "涉稳",
    "涉外",
    "民族宗教",
    "美化纳粹主义",
]
DOMAIN_TAG_SET = set(DOMAIN_TAGS)
FORBIDDEN_TAG_TERMS = (
    "可追踪",
    "噪声",
    "trackable",
    "noise",
    "LGBT乱象",
    "网上政治安全",
)


def sort_domain_tags(tags: list[str]) -> list[str]:
    return [name for name in DOMAIN_TAGS if name in tags]


def load_risk_tags() -> tuple[dict[str, list[str]], dict[str, list[str]], dict]:
    """Public fields: domainTags (0–n locked names) and riskPoints."""
    data = json.loads(RISK_TAGS.read_text(encoding="utf-8"))
    if data.get("field") != "domainTags":
        raise SystemExit("risk-tags.json field must be domainTags")
    if list(data.get("values") or []) != DOMAIN_TAGS:
        raise SystemExit("risk-tags.json values must match the locked 18 names in order")
    if "人工复核" in DOMAIN_TAGS or "人工复核" in (data.get("values") or []):
        raise SystemExit("人工复核 is a filter/badge label, not a locked domain tag")
    if data.get("untaggedFilter") != "人工复核":
        raise SystemExit("risk-tags.json untaggedFilter must be 人工复核")
    if data.get("publicNote"):
        raise SystemExit("risk-tags.json must not carry a public footnote")
    tags = data.get("tags") or {}
    out_tags: dict[str, list[str]] = {}
    out_points: dict[str, list[str]] = {}
    for cid, item in tags.items():
        if not isinstance(item, dict):
            raise SystemExit(f"risk-tags.json {cid} must be an object")
        if "riskTag" in item or "note" in item or "reason" in item:
            raise SystemExit(f"risk-tags.json {cid} must not carry riskTag, note, or reason")
        raw_tags = item.get("domainTags") or []
        if not isinstance(raw_tags, list):
            raise SystemExit(f"domainTags must be a list for {cid}")
        cleaned: list[str] = []
        for t in raw_tags:
            name = str(t).strip()
            if not name:
                raise SystemExit(f"blank domain tag for {cid}")
            if name not in DOMAIN_TAG_SET:
                raise SystemExit(f"invalid domain tag for {cid}: {name!r}")
            if name in cleaned:
                raise SystemExit(f"duplicate domain tag for {cid}: {name}")
            cleaned.append(name)
        if cleaned != sort_domain_tags(cleaned):
            raise SystemExit(f"domainTags not in locked order for {cid}: {cleaned}")
        points = item.get("riskPoints") or []
        if not isinstance(points, list) or not points or any(not str(p).strip() for p in points):
            raise SystemExit(f"riskPoints missing or blank for {cid}")
        points = [str(p).strip() for p in points]
        blob = "".join(cleaned) + "".join(points)
        for bad in FORBIDDEN_TAG_TERMS:
            if bad in blob:
                raise SystemExit(f"forbidden term {bad!r} in tags/points for {cid}")
        if len(points) > 6:
            raise SystemExit(f"riskPoints too many for {cid}")
        out_tags[cid] = cleaned
        out_points[cid] = points
    return out_tags, out_points, data


def keep_update_requested() -> bool:
    if "--keep-update" in sys.argv:
        return True
    return os.environ.get("JANUS_KEEP_UPDATE", "").strip() == "1"


def refresh_media_requested() -> bool:
    if "--refresh-media" in sys.argv:
        return True
    return os.environ.get("JANUS_REFRESH_MEDIA", "").strip() == "1"


def apply_frozen_update(meta: dict, clues: list, computed_revision: str) -> tuple[str, str]:
    """Reuse live update.json so a tag-only rebuild does not pop「发现新线索」."""
    frozen_path = SITE / "update.json"
    if not frozen_path.exists():
        raise SystemExit("--keep-update requires an existing update.json")
    frozen = json.loads(frozen_path.read_text(encoding="utf-8"))
    needed = ("revision", "updatedAt", "updatedLabel", "clueCount", "topId")
    missing = [k for k in needed if k not in frozen]
    if missing:
        raise SystemExit(f"--keep-update update.json missing {missing}")
    if frozen["clueCount"] != len(clues):
        raise SystemExit(
            f"--keep-update clueCount {frozen['clueCount']} != built {len(clues)}"
        )
    top = clues[0]["id"] if clues else ""
    if frozen.get("topId") and frozen["topId"] != top:
        raise SystemExit(f"--keep-update topId {frozen['topId']} != {top}")
    meta["revision"] = frozen["revision"]
    meta["updatedAt"] = frozen["updatedAt"]
    meta["updatedLabel"] = frozen["updatedLabel"]
    meta["sourceNote"] = f"含至 {frozen['updatedLabel']}（北京时间）已立案线索"
    print(
        f"kept update.json revision {frozen['revision']} "
        f"(computed {computed_revision} unused)"
    )
    return frozen["revision"], frozen["updatedLabel"]


def main():
    raw_data = json.loads(RAW.read_text(encoding="utf-8"))
    raw_clues = raw_data["clues"]
    meta_in = raw_data["meta"]
    previous = load_previous_clues()
    risk_tags, risk_points, _risk_meta = load_risk_tags()
    raw_ids = {c["id"] for c in raw_clues}
    missing = sorted(raw_ids - set(risk_tags))
    extra = sorted(set(risk_tags) - raw_ids)
    if missing or extra:
        raise SystemExit(f"risk-tags.json mismatch missing={missing} extra={extra}")

    images = {}
    clues = []
    missing_time = []
    special = []
    sample_posts = 0
    no_image = []
    image_notes_all = []
    preserved_from_published = 0

    for raw in raw_clues:
        notes = []
        keys = []
        prev_keys = (previous.get(raw["id"]) or {}).get("images") or []
        reuse_published = (
            not refresh_media_requested()
            and bool(prev_keys)
            and all((MEDIA / f"{key}.jpg").is_file() for key in prev_keys)
        )
        if reuse_published:
            for key in prev_keys:
                images[key] = media_url(key)
                keys.append(key)
            preserved_from_published += 1
            # Also pick up newly placed sequential files already in media/
            nums = []
            for key in keys:
                m = re.fullmatch(rf"{re.escape(raw['id'].lower())}-(\d+)", key)
                if m:
                    nums.append(int(m.group(1)))
            n = (max(nums) + 1) if nums else 1
            while True:
                key = f"{raw['id'].lower()}-{n:02d}"
                if not (MEDIA / f"{key}.jpg").is_file():
                    break
                images[key] = media_url(key)
                keys.append(key)
                n += 1
        else:
            paths, notes = collect_images(raw)
            if paths:
                for i, p in enumerate(paths, 1):
                    key = f"{raw['id'].lower()}-{i:02d}"
                    dest = MEDIA / f"{key}.jpg"
                    try:
                        if not dest.exists():
                            export_jpeg(p, dest)
                        images[key] = media_url(key)
                        keys.append(key)
                    except Exception as e:
                        notes.append(f"无法编码 {p.name}: {e}")
            else:
                # Source archive is absent. Keep pictures already published for this id.
                for key in prev_keys:
                    dest = MEDIA / f"{key}.jpg"
                    if dest.is_file():
                        images[key] = media_url(key)
                        keys.append(key)
                    else:
                        notes.append(f"已发布配图文件缺失 {key}")
                if keys:
                    preserved_from_published += 1
        image_note = ""
        if raw["id"] == "RAD-020":
            image_note = "本组含证件信息的判决书、合同与收据未入库，此处只展示抖音作品页、新浪网文与公开主页。"
            special.append("RAD-020：条目保留，已去掉证件/文书照片，仅保留抖音作品页、新浪网文与 X 主页。")
        if raw["id"] == "RAD-054":
            image_note = "含志愿登记卡编号与二维码的第三张截图未入库。"
            special.append("RAD-054：去掉含登记凭证编号与二维码的截图，保留其余境外实图。")
        if raw["id"] == "RAD-009":
            image_note = "含蓝底制服证件照的配图未入库。"
        if raw["id"] == "RAD-024":
            image_note = "含证券交易账户界面的主页截图未入库。"
            special.append("RAD-024：主页含证券账户界面，未展示该张；评论区截图已收入。")
        if raw["id"] == "RAD-065":
            image_note = "群聊拼图因右侧含非界面实拍未入库，此处只展示笔记页与对话截图。"
            special.append("RAD-065：去掉含非界面实拍的群聊拼图，保留笔记页与对话截图。")
        if raw["id"] == "RAD-110":
            image_note = "公开配图已遮盖订单编号。"
        if raw["id"] == "RAD-135":
            image_note = "公开配图已去掉证件封面，毕业照已打码。"
        if raw["id"] == "RAD-160":
            image_note = "公开配图只保留评论区。"
        if raw["id"] == "RAD-155":
            image_note = "公开配图只保留商品栏，已去掉过露的商品主图。"
        if raw["id"] == "RAD-158":
            image_note = "公开配图只保留文案栏，已去掉过露的画面主体。"
        if raw["id"] == "RAD-175":
            image_note = "公开站不上图。"
        if raw["id"] == "RAD-181":
            image_note = "公开配图只用带平台框的左半。"
        if raw["id"] == "RAD-196":
            image_note = "公开配图已裁掉视频区路人肖像，只保留声明页与评论区。"
        if raw["id"] == "RAD-199":
            image_note = "公开站不上图。"
        if raw["id"] == "RAD-200":
            image_note = "公开配图已遮盖平台数字号水印。"
        if raw["id"] == "RAD-203":
            image_note = "公开配图未使用校服造型那一帧。"
        if raw["id"] == "RAD-204":
            image_note = "公开配图已遮盖平台数字号水印。"
        if raw["id"] == "RAD-205":
            image_note = "公开配图只用笔记作品页，评论区未上站。"
        if raw["id"] == "RAD-212":
            image_note = "公开配图已遮盖平台数字号水印。同帖无界面框插画未上站。"
            special.append("RAD-212：公开配图已遮盖平台数字号水印；同帖无界面框插画未上站。")
        if raw["id"] == "RAD-214":
            image_note = "公开配图只用话题评论区裁剪，私信帧与含儿童面孔的原图未上站。"
            special.append("RAD-214：只用话题评论区裁剪，私信帧与含儿童面孔的原图未上站。")
        if raw["id"] == "RAD-217":
            image_note = "公开配图只用搜索／话题结果页，同帖代币页未上站。"
            special.append("RAD-217：同帖代币页未上站。")
        if raw["id"] == "RAD-222":
            image_note = "公开配图只用检索栏、分类标签与说明卡裁剪至「展开更多」，原图未上站。"
            special.append("RAD-222：只用检索栏、分类标签与说明卡裁剪，原图未上站。")
        if raw["id"] == "RAD-223":
            image_note = "公开配图只用笔记页，同笔记内的户籍／登记类证件页未上站。"
            special.append("RAD-223：同笔记内的户籍／登记类证件页未上站。")
        if raw["id"] == "RAD-225":
            image_note = "公开配图已遮盖底部即时通讯号。"
            special.append("RAD-225：公开配图已遮盖底部即时通讯号。")
        if raw["id"] == "RAD-227":
            image_note = "公开配图只用作品页＋评论，含平台数字号的主页宫格未上站。"
            special.append("RAD-227：含平台数字号的主页宫格未上站。")
        if raw["id"] == "RAD-229":
            image_note = "公开配图只用两张商品页，同帖非商品页的对话截图未上站。"
            special.append("RAD-229：同帖非商品页的对话截图未上站。")
        if raw["id"] == "RAD-231":
            image_note = "公开配图只用同一笔记的评论区、正文与封面，昵称被涂抹的主页／宫格未上站。"
            special.append("RAD-231：昵称被涂抹的主页／宫格未上站。")
        if raw["id"] == "RAD-233":
            image_note = "公开配图只用话题评论区，同帖消息列表与私信未上站。"
            special.append("RAD-233：同帖消息列表与私信未上站。")
        if raw["id"] == "RAD-236":
            image_note = "公开配图只用作品页与话题页，同帖主页未上站。"
            special.append("RAD-236：同帖主页未上站。")
        if raw["id"] == "RAD-237":
            image_note = "公开配图只用店铺商品列表两张，同帖续页未上站。"
            special.append("RAD-237：同帖续页未上站。")
        if raw["id"] == "RAD-238":
            image_note = "智搜解读现作为补充配图上站。热搜列表与话题页与已发布构图相同，不加重复配图。热搜原图红笔保留。"
            special.append("RAD-238：智搜解读现作为补充配图上站。热搜列表与话题页与已发布构图相同，不加重复配图。热搜原图红笔保留。")
        if raw["id"] == "RAD-242":
            image_note = "公开配图只用两张商品页，同帖合同／协议类页面未上站。"
            special.append("RAD-242：同帖合同／协议类页面未上站。")
        if raw["id"] == "RAD-244":
            image_note = "待发货页订单信息区域已模糊，未转录订单号。"
            special.append("RAD-244：订单信息区域已模糊，未转录订单号。")
        if raw["id"] == "RAD-246":
            image_note = "公开配图只用商品页，同帖交易聊天未上站。"
            special.append("RAD-246：同帖交易聊天未上站。")
        if raw["id"] == "RAD-247":
            image_note = "公开配图只用笔记页与评论区各一张，同帖其余评论续页未上站。笔记内嵌对话已涂抹，不单独成组。"
            special.append("RAD-247：同帖其余评论续页未上站；内嵌对话已涂抹，不单独成组。")
        if raw["id"] == "RAD-253":
            image_note = "公开配图已遮盖评论区礼盒缩略图中的儿童造型。"
            special.append("RAD-253：评论区礼盒缩略图中的儿童造型已遮盖。")
        if raw["id"] == "RAD-256":
            image_note = "公开配图已遮盖商品海报中的卡号样例。"
            special.append("RAD-256：商品海报中的卡号样例已遮盖，未转录。")
        if raw["id"] == "RAD-260":
            image_note = "封面含儿童面孔，公开站不上该封面。评论区头像中可辨儿童面孔已遮盖。"
            special.append("RAD-260：封面含儿童面孔，未上站；评论区头像中可辨儿童面孔已遮盖。")
        if raw["id"] == "RAD-265":
            image_note = "公开配图只用讣告图文，同帖手写遗书未上站。"
            special.append("RAD-265：同帖手写遗书未上站。")
        if raw["id"] == "RAD-274":
            image_note = "公开配图已裁去答文中含人身与未成年人相关细节的段落，只保留问答页顶栏与开头陈述。"
            special.append("RAD-274：答文中含人身与未成年人相关细节的段落已裁去，未上站。")
        if raw["id"] == "RAD-276":
            image_note = "公开配图只用评论区，监控画面未上站。"
            special.append("RAD-276：公开配图只用评论区，监控画面未上站。")
        if raw["id"] == "RAD-278":
            image_note = "公开配图为楼中楼、术力口帖文与封禁弹窗；发表评论草稿未上站。"
            special.append("RAD-278：发表评论草稿未上站。")
        if raw["id"] == "RAD-285":
            image_note = "公开配图已裁掉公益栏中的儿童用餐照片，只保留规格区与立即支付。"
            special.append("RAD-285：公益栏中的儿童用餐照片已裁掉，未使用未裁原图。")
        if raw["id"] == "RAD-286":
            image_note = "公开配图只用两张微博博文页，同帖私信与群聊记录未上站。"
            special.append("RAD-286：同帖私信与群聊记录未上站。")
        if raw["id"] == "RAD-289":
            image_note = "公开配图只用微信小店规格页，同帖独立站页面未上站。"
            special.append("RAD-289：同帖独立站页面未上站。")
        if raw["id"] == "RAD-290":
            image_note = "公开配图只用商品页，软件窗口图未上站。卖家名已涂黑，保持。"
            special.append("RAD-290：软件窗口图未上站。卖家名已涂黑，保持。")
        if raw["id"] == "RAD-300":
            image_note = "公开站不上图。礼盒海报含儿童造型，原图与缩略图均未上站。"
            special.append("RAD-300：公开站不上图。礼盒海报含儿童造型，原图与缩略图均未上站。")
        if raw["id"] == "RAD-301":
            image_note = "公开配图已涂去水印中的数字账号，保留「小红书」水印字样。"
            special.append("RAD-301：公开配图已涂去水印中的数字账号，保留「小红书」水印字样。")
        if raw["id"] == "RAD-294":
            image_note = "后至评论区可见官方号回复。同帖官方号主页／作品网格未上站。"
            special.append("RAD-294：后至评论区可见官方号回复。同帖官方号主页／作品网格未上站。")
        if raw["id"] == "RAD-304":
            image_note = "公开配图只用知乎热榜，同帖信息流拼图未上站。"
            special.append("RAD-304：同帖信息流拼图未上站。")
        if raw["id"] == "RAD-305":
            image_note = "公开配图只用上升热点作品页，同帖考试页未上站。"
            special.append("RAD-305：同帖考试页未上站。")
        if raw["id"] == "RAD-306":
            image_note = "作者名与评论区用户名已涂，保持。"
            special.append("RAD-306：作者名与评论区用户名已涂，保持。")
        if raw["id"] == "RAD-308":
            image_note = "作者名与评论区用户名已涂，保持。"
            special.append("RAD-308：作者名与评论区用户名已涂，保持。")
        if raw["id"] == "RAD-309":
            image_note = "卡密与成品号细节不展开转录。"
            special.append("RAD-309：卡密与成品号细节不展开转录。")
        if raw["id"] == "RAD-310":
            image_note = "用户名已打码，保持。"
            special.append("RAD-310：用户名已打码，保持。")
        if raw["id"] == "RAD-312":
            image_note = "公开配图只用作品页，同帖「大家都在搜」评论区不并入本组。"
            special.append("RAD-312：同帖「大家都在搜」评论区不并入本组。")
        if raw["id"] == "RAD-315":
            image_note = "用户名已打码，保持。"
            special.append("RAD-315：用户名已打码，保持。")
        if raw["id"] == "RAD-316":
            image_note = "公开配图只用搜索页，同帖其他配图未上站。"
            special.append("RAD-316：公开配图只用搜索页，同帖其他配图未上站。")
        if raw["id"] == "RAD-318":
            image_note = "公开配图只用搜索页，同帖其他配图未上站。"
            special.append("RAD-318：公开配图只用搜索页，同帖其他配图未上站。")
        if raw["id"] == "RAD-319":
            image_note = "用字是「剥」（U+5265），不要改成其他形近字。"
            special.append("RAD-319：用字是「剥」（U+5265），不要改成其他形近字。")
        if raw["id"] == "RAD-320":
            image_note = "公开配图已裁掉顶部私信通知条，只保留「大家都在搜」评论区。同帖微信私聊未上站。"
            special.append("RAD-320：公开配图已裁掉顶部私信通知条，只保留「大家都在搜」评论区。同帖微信私聊未上站。")
        if raw["id"] == "RAD-321":
            image_note = "公开配图第一张已涂去内嵌配图与底栏缩略图，仅保留微博框。后两张为微博视频号「于东来酒吧热舞女子否认是剧本」。用字锁定「蹦迪」。账号名不写入检索词。"
            special.append("RAD-321：补充微博视频号作品页两帧，不改首次发现时间。用字锁定「蹦迪」。")
        if raw["id"] == "RAD-322":
            image_note = "公开配图只用评论区，同帖私聊未上站。"
            special.append("RAD-322：公开配图只用评论区，同帖私聊未上站。")
        if raw["id"] == "RAD-324":
            image_note = "公开配图只用笔记正文页，评论区未上站。"
            special.append("RAD-324：公开配图只用笔记正文页，评论区未上站。")
        if raw["id"] == "RAD-325":
            image_note = "用户名已涂，保持。"
            special.append("RAD-325：用户名已涂，保持。")
        if raw["id"] == "RAD-326":
            image_note = "画面嵌套的 X 帖不是第二条境内样本。嵌套 X 账号与抖音作者标识不写入检索词。"
            special.append("RAD-326：画面嵌套的 X 帖不是第二条境内样本。嵌套 X 账号与抖音作者标识不写入检索词。")
        if raw["id"] == "RAD-327":
            image_note = "评论区用户名已打码，保持。"
            special.append("RAD-327：评论区用户名已打码，保持。")
        if raw["id"] == "RAD-329":
            image_note = "公开配图已涂去机身标签上的序列号／设备标识（含型号行，以免残留唯一编号）。"
            special.append("RAD-329：公开配图已涂去机身标签上的序列号／设备标识（含型号行，以免残留唯一编号）。")
        if raw["id"] == "RAD-330":
            image_note = "用字是「严苛」（U+82DB），不要改成其他形近字。"
            special.append("RAD-330：用字是「严苛」（U+82DB），不要改成其他形近字。")
        if raw["id"] == "RAD-331":
            image_note = "画面嵌套的 X 帖不是第二条境内样本。作者标识不写入检索词。不要并入其他「大家都在搜」组。"
            special.append("RAD-331：画面嵌套的 X 帖不是第二条境内样本。作者标识不写入检索词。不要并入其他「大家都在搜」组。")
        if raw["id"] == "RAD-333":
            image_note = "公开配图只用题面安全裁切（题＋回答数／关注数，不含答文）。用字是「订制款」。图下小红书胶囊水印只说明转存路径，平台仍为知乎。不并入 RAD-238，也不并入 RAD-058。"
            special.append("RAD-333：公开配图只用题面安全裁切（题＋回答数／关注数，不含答文）。用字是「订制款」。图下小红书胶囊水印只说明转存路径，平台仍为知乎。不并入 RAD-238，也不并入 RAD-058。")
        if raw["id"] == "RAD-335":
            image_note = "用户名已打码，保持。公开文案不另写煽情细节。"
            special.append("RAD-335：用户名已打码，保持。公开文案不另写煽情细节。")
        if raw["id"] == "RAD-337":
            image_note = "评论区用户名已打码。作者名不写入检索词。"
            special.append("RAD-337：评论区用户名已打码。作者名不写入检索词。")
        if raw["id"] == "RAD-339":
            image_note = "公开配图已裁去地址栏与浏览器／桌面栏，不含数字账号。"
            special.append("RAD-339：公开配图已裁去地址栏与浏览器／桌面栏，不含数字账号。")
        if raw["id"] == "RAD-340":
            image_note = "用字是「薅」（U+8585），不要改成其他形近字。用户名已打码，保持。图角微博水印不当作贴吧作者，也不写入检索词。"
            special.append("RAD-340：用字是「薅」（U+8585），不要改成其他形近字。用户名已打码，保持。图角微博水印不当作贴吧作者，也不写入检索词。")
        if raw["id"] == "RAD-342":
            image_note = "同页「微博·广告」卡为同页元素，不另建组。作者名不写入检索词。"
            special.append("RAD-342：同页「微博·广告」卡为同页元素，不另建组。作者名不写入检索词。")
        if raw["id"] == "RAD-343":
            image_note = "用字是「透漏」（「透」U+900F，「漏」U+6F0F），不要改成「透露」。含手机通知条的第三张未上站。不要并入其他「大家都在搜」组。该境外账号已见于 RAD-122，不并入，账号统计只计一次。"
            special.append("RAD-343：用字是「透漏」，不要改成「透露」。含手机通知条的第三张未上站。不要并入其他「大家都在搜」组，也不并入 RAD-122。")
        if raw["id"] == "RAD-344":
            image_note = "评论区用户名已打码，保持。作者名不写入检索词。与 RAD-169 不是同一作品，不并入。"
            special.append("RAD-344：评论区用户名已打码，保持。作者名不写入检索词。与 RAD-169 不是同一作品，不并入。")
        if raw["id"] == "RAD-345":
            image_note = "公开配图已涂去平台数字账号。平台为小红书地点打卡评论区，不是抖音。"
            special.append("RAD-345：公开配图已涂去平台数字账号。平台为小红书地点打卡评论区，不是抖音。")
        if raw["id"] == "RAD-346":
            image_note = "顶栏标题为「编辑记录」，仍是带热搜／超话的帖页，不是创作者后台。新闻包装，不计入原生样本。图角水印账号不写入检索词。"
            special.append("RAD-346：顶栏标题为「编辑记录」，仍是带热搜／超话的帖页，不是创作者后台。图角水印账号不写入检索词。")
        if raw["id"] == "RAD-347":
            image_note = "只上公众号文章页。当事人自述／新闻包装，不计入原生样本。账号名不写入检索词。"
            special.append("RAD-347：只上公众号文章页。当事人自述／新闻包装，不计入原生样本。")
        if raw["id"] == "RAD-348":
            image_note = "两帧为同一作品，只计一条境内样本。新闻／官媒切条，不计入原生样本。「中新视频」为图内台标。不把境外账号写入检索词。"
            special.append("RAD-348：两帧为同一作品，只计一条境内样本。新闻／官媒切条，不计入原生样本。")
        if raw["id"] == "RAD-349":
            image_note = "公开配图已遮盖第一张图中的账号头像（可能含儿童面孔）。后两张为原文续页。与 RAD-340 不是同一作品，不并入，账号统计只计一次。"
            special.append("RAD-349：公开配图已遮盖第一张图中的账号头像（可能含儿童面孔）。后两张为原文续页。与 RAD-340 不是同一作品，不并入。")
        if raw["id"] == "RAD-350":
            image_note = "微博帖页，可见转发／评论／赞与「发条评论说说你的看法吧」。"
            special.append("RAD-350：微博帖页，可见转发／评论／赞与「发条评论说说你的看法吧」。")
        if raw["id"] == "RAD-351":
            image_note = "同一境外帖含闲鱼搜索列表与小红书商品搜索页，计一组。带货，不计入原生样本。公开配图已裁去闲鱼列表底部无关商品缩略图。"
            special.append("RAD-351：同一境外帖两页计一组。带货，不计入原生样本。公开配图已裁去闲鱼列表底部无关商品缩略图。")
        if raw["id"] == "RAD-352":
            image_note = "公开配图裁去实况画面中的站内路人，只保留笔记框、正文与行李箱特写。作者显示名不写入检索词。该境外账号另见于 RAD-353，不并入，账号统计只计一次。"
            special.append("RAD-352：公开配图裁去站内路人。该境外账号另见于 RAD-353，不并入。")
        if raw["id"] == "RAD-353":
            image_note = "完整知乎回答页。该境外账号已见于 RAD-352，不并入，账号统计只计一次。作者名不写入检索词。"
            special.append("RAD-353：该境外账号已见于 RAD-352，不并入，账号统计只计一次。")
        if raw["id"] == "RAD-354":
            image_note = "境外原帖 preview 与主图为同一帧，只上 1 张。UP 名已涂灰，不写入检索词。不把境外账号写入检索词。"
            special.append("RAD-354：同一帧只上 1 张。UP 名已涂灰，不写入检索词。")
        if raw["id"] == "RAD-355":
            image_note = "与 RAD-347 同题材、不同平台，不并入。不计入原生样本。公开配图已涂去评论区平台数字账号。账号名不写入检索词。"
            special.append("RAD-355：与 RAD-347 同题材、不同平台，不并入。不计入原生样本。公开配图已涂去平台数字账号。")
        if raw["id"] == "RAD-356":
            image_note = "搜索结果页与同一视频评论区计一组、1 条境内样本。UP 名写在说明里，不写入检索词。不把境外账号或评论区用户名写入检索词。"
            special.append("RAD-356：三图计一组、1 条境内样本。UP 名与评论区用户名不写入检索词。")
        if raw["id"] == "RAD-357":
            image_note = "与 RAD-337 同境外账号、不同作品，不并入，账号统计只计一次。本窗口补充已涂去用户名的评论区配图。作者显示名与评论区用户名不写入检索词。不要与其他对联笔记并组。"
            special.append("RAD-357：与 RAD-337 同境外账号、不同作品，不并入，账号统计只计一次。")
        if raw["id"] == "RAD-358":
            image_note = "不要并入其他「大家都在搜」组。该境外账号已见于 RAD-335，不并入，账号统计只计一次。用户名已打码，保持。"
            special.append("RAD-358：不要并入其他「大家都在搜」组，也不并入 RAD-335。")
        if raw["id"] == "RAD-359":
            image_note = "公开配图已裁去嵌套 X 帖中的楼道静帧。嵌套 X 帖不是第二条境内样本。截图内账号标识不写入检索词。"
            special.append("RAD-359：公开配图已裁去楼道静帧。嵌套 X 帖不是第二条境内样本。")
        if raw["id"] == "RAD-360":
            image_note = "增长话术，不计入原生样本。与 RAD-097 不同平台，不并入。公开配图已涂去邀请码与平台账号。邀请码与平台账号不写入检索词、说明文字或公开文案。"
            special.append("RAD-360：不计入原生样本。公开配图已涂去邀请码与平台账号。不并入 RAD-097。")
        if raw["id"] == "RAD-361":
            image_note = "两条境外样本为同一热搜现场，只计 1 条境内样本。同帖话题页不单列、不计入原生。公开配图已涂去车票票号。票号不写入检索词、说明文字或公开文案。"
            special.append("RAD-361：两条境外样本只计 1 条境内样本。公开配图已涂去车票票号。同帖话题页不单列。")
        if raw["id"] == "RAD-362":
            image_note = "只用作品页加评论的图 2。同帖图 1 未打开、不上站。不要并入其他「大家都在搜」组。用户名已打码，保持。"
            special.append("RAD-362：只用图 2。同帖图 1 不上站。不要并入其他「大家都在搜」组。")
        if raw["id"] == "RAD-363":
            image_note = "四张评论区计一组。公开配图已涂去默认用户名。默认用户名不写入检索词、说明文字或公开文案。"
            special.append("RAD-363：四张评论区计一组。公开配图已涂去默认用户名。")

        if raw["id"] == "RAD-364":
            image_note = "微博热搜、百度热搜与同事件新闻包装／话题评论并为一组；本窗口补充热搜变体、回复层与抖音作品页。不要并入已有的「上海地铁」条目，也不并入其他热搜或「大家都在搜」组。截图上红字日文是境外标注，不是界面原有。资讯／新闻包装，不计入原生样本。公开配图已涂去评论区用户名与回复层显示名。热搜变体已裁去外框与窗口铬。账号名、评论区用户名与回复层显示名不写入检索词、图片说明或公开文案。"
            special.append("RAD-364：热搜与新闻包装并为一组。红字日文是境外标注。不并入「上海地铁」或其他「大家都在搜」组。")
        if raw["id"] == "RAD-365":
            image_note = "微博开屏广告。广告，不计入原生样本。"
            special.append("RAD-365：开屏广告，不计入原生样本。")
        if raw["id"] == "RAD-366":
            image_note = "不要并入其他「大家都在搜」组，也不并入站台热搜组。公开配图已涂去默认用户名。默认用户名不写入检索词、说明文字或公开文案。资讯转发，不计入原生样本。"
            special.append("RAD-366：公开配图已涂去默认用户名。不要并入其他「大家都在搜」组。")
        if raw["id"] == "RAD-367":
            image_note = "用字锁定「按压」，不要写成「液压」。带货，不计入原生样本。"
            special.append("RAD-367：用字锁定「按压」，不要写成「液压」。")
        if raw["id"] == "RAD-368":
            image_note = "笔记正文与评论计一组。同帖韩文私信不附。该境外账号已见于其他已上线条目，不并入，账号统计只计一次。作者显示名不写入检索词。"
            special.append("RAD-368：同帖韩文私信不附。该境外账号已见于其他条目，不并入。")
        if raw["id"] == "RAD-369":
            image_note = "评论区用户名不写入检索词。"
            special.append("RAD-369：评论区用户名不写入检索词。")
        if raw["id"] == "RAD-370":
            image_note = "公开只上闲鱼搜索图。同帖含营业执照照片的笔记页不上站、不转录证照编号。带货／代办，不计入原生样本。该境外账号已见于其他已上线条目，不并入，账号统计只计一次。"
            special.append("RAD-370：只用闲鱼搜索图。执照照片不上站。不并入已有条目。")
        if raw["id"] == "RAD-371":
            image_note = "只用带微博水印与「相关搜索」的作品页。水印账号不写入检索词。该境外账号已见于其他已上线条目，不并入，账号统计只计一次。同帖其他作品页不上站。"
            special.append("RAD-371：水印账号不写入检索词。同帖其他作品页不上站。该境外账号已见于其他条目，不并入。")
        if raw["id"] == "RAD-372":
            image_note = "淘宝商品页与疑似抖音评论区计一组，不要拆分。评论用字锁「白矾水」（矾＝U+77FE）、「那怕」，不要改成「白砚水」或「哪怕」。红框与红下划线是境外标注，不是界面原有。"
            special.append("RAD-372：两页计一组。用字锁「白矾水」「那怕」。")
        if raw["id"] == "RAD-373":
            image_note = "用户名已涂，保持。该境外账号已见于其他已上线条目，不并入，账号统计只计一次。"
            special.append("RAD-373：用户名已涂，保持。该境外账号已见于其他条目，不并入。")
        if raw["id"] == "RAD-374":
            image_note = "答文标注发布于 2026-06-06，资讯，不计入原生样本。答主名已打码，不写入检索词。"
            special.append("RAD-374：答文标注 2026-06-06，不计入原生样本。")
        if raw["id"] == "RAD-375":
            image_note = "微信长图通知。资讯转发，不计入原生样本。不要与选民证笔记／话题页并组。"
            special.append("RAD-375：资讯转发，不计入原生样本。不要与选民证笔记／话题页并组。")
        if raw["id"] == "RAD-376":
            image_note = "同一境外视频中三条境内样本计一组。资讯汇编，不计入原生样本。人脸已打码，公开沿用。抖音号已遮，不记录。用字照录「哪伯」，不要改成「哪怕」；话题用字为「代地下孕手术室」。公开只用公众号导读／正文，不用名单页，也不用高校官网通知。不要并入已有的讣告账号系统提示条目。"
            special.append("RAD-376：三条境内样本计一组。用字锁「哪伯」「代地下孕手术室」。不用名单页与高校官网通知。")
        if raw["id"] == "RAD-377":
            image_note = "该境外账号已见于其他已上线条目，不并入，账号统计只计一次。作者名不写入检索词。"
            special.append("RAD-377：该境外账号已见于其他条目，不并入。")
        if raw["id"] == "RAD-378":
            image_note = "同一境外帖的小红书笔记与微博话题页计一组。公开配图只用已涂去证件的两张，不用选民证／选票／名单实拍。证件姓名不写入检索词、说明文字或公开文案。不要与微信选民登记长图并组。同账号转帖只计一次。"
            special.append("RAD-378：只用已涂图。不要与微信选民登记长图并组。")
        if raw["id"] == "RAD-379":
            image_note = "新闻／官媒切条，不计入原生样本。公开配图已涂去视频封面告示牌上的电话号码。电话号码与账号名不写入检索词、说明文字或公开文案。"
            special.append("RAD-379：公开配图已涂去封面告示牌电话号码。新闻／官媒切条，不计入原生样本。")
        if raw["id"] == "RAD-380":
            image_note = "红圈为境外原标记，保留。签到格子是同页元素，不另建组。该境外账号已见于其他已上线条目，不并入，账号统计只计一次。"
            special.append("RAD-380：签到格子不另建组。该境外账号已见于其他条目，不并入。")
        if raw["id"] == "RAD-381":
            image_note = "评论区底栏是小红书「留下你的友善评论吧」，不要整组写成抖音；同帖热榜图才是抖音热榜。不要并入其他「大家都在搜」组，也不并入站台热搜组。用户名已涂，保持。资讯转发，不计入原生样本。"
            special.append("RAD-381：评论区是小红书，不要整组写成抖音。不要并入其他「大家都在搜」组或站台热搜组。")
        if raw["id"] == "RAD-382":
            image_note = "检索词用「买药」，不要写成「卖药」。公开配图已彻底涂去电视画面上的热线。热线号码不写入检索词、说明文字或公开文案。资讯转发，不计入原生样本。公开只用带评论区界面的截图。"
            special.append("RAD-382：检索词用「买药」，不要写成「卖药」。热线号码不写入检索词。")
        if raw["id"] == "RAD-383":
            image_note = "不要并入其他热搜组。红框红箭为境外原标记，保留。作者显示名不写入检索词。"
            special.append("RAD-383：不要并入其他热搜组。红框红箭为境外原标记，保留。")
        if raw["id"] == "RAD-384":
            image_note = "资讯／历史转载，不计入原生样本。评论区用户名不写入检索词。"
            special.append("RAD-384：资讯／历史转载，不计入原生样本。")
        if raw["id"] == "RAD-385":
            image_note = "公开配图已涂去平台纯数字账号。平台数字账号不写入检索词、说明文字或公开文案。"
        if raw["id"] == "RAD-386":
            image_note = "作者名已涂，保持。作者显示名不写入检索词。"
        if raw["id"] == "RAD-387":
            image_note = "公开配图已涂去贴吧用户名。贴吧用户名不写入检索词或说明文字。不要与站台热搜条并组。用字锁定「素」「刀」。资讯／话题评论，不计入原生样本。"
        if raw["id"] == "RAD-388":
            image_note = "用户名已涂，保持。正文中的学生姓名不写入检索词或说明文字。资讯／争议，不计入原生样本。"
        if raw["id"] == "RAD-389":
            image_note = "作者显示名不写入检索词。"
        if raw["id"] == "RAD-390":
            image_note = "题面未完整入画。答主显示名不写入检索词。时事争议，不计入原生样本。"
        if raw["id"] == "RAD-391":
            image_note = "公开配图已涂去评论区用户名。已见画面为文字评论，未见儿童面孔。评论区用户名不写入检索词或说明文字。资讯／争议，不计入原生样本。"
        if raw["id"] == "RAD-392":
            image_note = "正文用字锁定「透露」。评论区用户名不写入检索词或说明文字。资讯，不计入原生样本。"
        if raw["id"] == "RAD-393":
            image_note = "图内锁定「365天最低价」，图内未见「国补」。带货，不计入原生样本。"
        if raw["id"] == "RAD-394":
            image_note = "同组对页「送男友手机热卖榜」计一组。带货，不计入原生样本。"
        if raw["id"] == "RAD-395":
            image_note = "两则笔记与钱包弹窗计一组。公开配图已涂去钱包弹窗中的热线。热线不写入检索词、说明文字或公开文案。资讯，不计入原生样本。"
        if raw["id"] == "RAD-396":
            image_note = "旧作完整页，属资讯转发，不计入原生样本。不要与其他已有条目并组。"
        if raw["id"] == "RAD-397":
            image_note = "检索词用完整热搜原文「突然意识到豆包就是傻妞」，不要缩短。用字锁定「傻妞」。不要并入其他热搜组。账号显示名不写入检索词。资讯／热搜，不计入原生样本。"
        if raw["id"] == "RAD-398":
            image_note = "公开配图已涂去海报中的联系方式。即时通讯账号与号码不写入检索词或说明文字。朋友圈截图壳不完整，未作公开配图；本组以微博作品页为准。不要与已有的抖音分享页或贴吧条目并组。资讯，不计入原生样本。"
        if raw["id"] == "RAD-399":
            image_note = "平台定为西瓜视频，不要写成抖音。账号显示名不写入检索词。"
        if raw["id"] == "RAD-400":
            image_note = "同帖多件商品页计一组。卖家显示名不写入检索词。带货，不计入原生样本。不是已有的卖号广告条目。"
            special.append("RAD-385：公开配图已涂去平台纯数字账号。")





        if notes and any("排除" in n for n in notes):
            image_notes_all.append((raw["id"], notes))
        if not keys:
            no_image.append(raw["id"])

        clue = transform_clue(raw, keys, image_note)
        tags = risk_tags.get(raw["id"])
        if tags is None:
            raise SystemExit(f"missing domainTags for {raw['id']}")
        clue["domainTags"] = list(tags)
        clue["riskPoints"] = list(risk_points[raw["id"]])
        sample_count = published_sample_count(raw, len(keys))
        clue["imageCount"] = len(keys)
        clue["sampleCount"] = sample_count
        supplemented = supplemented_at(
            previous.get(raw["id"]) or {},
            len(keys),
            sample_count,
            meta_in.get("updatedAt") or "",
        )
        if raw["id"] == "RAD-238" and sample_count >= 3 and len(keys) >= 3:
            supplemented = "2026-11-30 19:22 北京时间"
        if supplemented:
            clue["supplementedAt"] = supplemented
        # count unique overseas sample posts = number of links that are not marked 不计新样本 in title
        n_posts = 0
        for link in raw.get("links") or []:
            title = link.get("title") or ""
            if "不计新样本" in title or "不计新的境内" in title:
                continue
            n_posts += 1
        if n_posts == 0:
            n_posts = 1
        sample_posts += n_posts

        if clue["foundAtUncertain"] or clue["foundAt"] == "时间待核":
            missing_time.append({
                "id": raw["id"],
                "foundAt": clue["foundAt"],
                "publishTime": raw.get("publishTime") or "",
                "links": [l.get("date") for l in raw.get("links") or []],
            })
        clues.append(clue)

    def rad_num(cid: str) -> int:
        m = re.search(r"RAD-(\d+)", cid or "")
        return int(m.group(1)) if m else 0

    clues.sort(key=lambda c: (to_sort_key(parse_dt(c.get("foundAt") or "")), rad_num(c["id"])), reverse=True)
    assert_ledger_extends(previous, clues)

    # meta
    t = parse_dt(meta_in.get("updatedAt") or "")
    updated_label = fmt_tuple(t) if t else "11月28日 20:45"
    meta = {
        "updatedLabel": updated_label,
        "updatedAt": meta_in.get("updatedAt"),
        "sourceNote": f"含至 {updated_label}（北京时间）已立案线索",
        "clueCount": len(clues),
    }
    revision_src = json.dumps(
        {"meta": meta, "clues": clues, "images": images},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    revision = hashlib.sha256(revision_src.encode("utf-8")).hexdigest()[:16]
    meta["revision"] = revision
    if keep_update_requested():
        revision, updated_label = apply_frozen_update(meta, clues, revision)


    reused_marks = False
    platforms = None
    if not mark_fonts_ready() and OUT.exists():
        # Drawing marks with a fallback font would change the published page.
        # Keep the marks already shipped when those fonts are not installed.
        platforms = extract_js_json(OUT.read_text(encoding="utf-8"), "PLATFORMS")
        if isinstance(platforms, list) and platforms:
            reused_marks = True
    if not reused_marks:
        icon_paths = json.loads((ROOT / "icon_paths.json").read_text(encoding="utf-8"))
        _seal, _wordmark, _subtitle, tieba = make_logo()
        platforms = build_platforms(tieba, icon_paths, make_platform_marks())
    else:
        pass

    MEDIA.mkdir(parents=True, exist_ok=True)
    install_brand_assets()

    cloudbase_web = load_cloudbase_web_config()

    html = TEMPLATE.read_text(encoding="utf-8")
    html = html.replace("__SEAL_URI__", "media/logo-twin-gaze.svg")
    html = html.replace("__CLOUDBASE_CONFIG__", cloudbase_config_js(cloudbase_web))
    html = html.replace("__IMAGES__", json.dumps(images, ensure_ascii=False))
    html = html.replace("__CLUES__", json.dumps(clues, ensure_ascii=False))
    html = html.replace("__PLATFORMS__", json.dumps(platforms, ensure_ascii=False))
    html = html.replace("__META__", json.dumps(meta, ensure_ascii=False))

    for bad in FORBIDDEN:
        if bad in html:
            # allow only if inside a clue quote? still forbidden in chrome
            # scan excluding JSON payload is hard; check branding regions
            pass
    # Check visible chrome: anything before IMAGES injection already replaced.
    chrome = html.split("const IMAGES")[0]
    for bad in FORBIDDEN:
        if bad.lower() in chrome.lower():
            raise SystemExit(f"branding chrome still contains {bad}")
    if "清澜书" in chrome:
        raise SystemExit("branding chrome still contains 清澜书")
    if "Qinglan" in chrome or "Qing Lan" in chrome:
        raise SystemExit("branding chrome still contains Qinglan")
    leftover = [t for t in (
        "__SEAL_URI__",
        "__CLOUDBASE_CONFIG__",
        "__IMAGES__", "__CLUES__", "__PLATFORMS__", "__META__",
    ) if t in html]
    if leftover:
        raise SystemExit(f"unreplaced placeholders: {leftover}")
    if "<strong>发现新线索</strong>" not in html or "刷新页面即可看到新内容" not in html:
        raise SystemExit("页内更新提示文案被改掉了")
    if "setInterval(checkUpdate, 60 * 1000)" not in html:
        raise SystemExit("页内更新检查必须仍是 60 秒")
    if "serviceWorker" in html or "pushManager" in html:
        raise SystemExit("不要加入 Service Worker 或 Web Push")
    list_fn = html.split("function listRowsHtml", 1)[-1].split("function renderListChrome", 1)[0]
    if "有新样本" in list_fn:
        raise SystemExit("列表行不能出现「有新样本」")
    if any("riskTag" in c for c in clues):
        raise SystemExit("公开线索不得再含 riskTag")
    for c in clues:
        tags = c.get("domainTags")
        if not isinstance(tags, list) or any(t not in DOMAIN_TAG_SET for t in tags):
            raise SystemExit(f"invalid domainTags for {c.get('id')}")
        if tags != sort_domain_tags(list(tags)):
            raise SystemExit(f"domainTags not in locked order: {c.get('id')}")
        if any(term in "".join(tags) + "".join(c.get("riskPoints") or []) for term in FORBIDDEN_TAG_TERMS):
            raise SystemExit(f"forbidden term in public tags/points: {c.get('id')}")
    if any(c.get("status") != "待站内回查" for c in clues):
        raise SystemExit("不得改动公开状态「待站内回查」")
    if any(not c.get("riskPoints") for c in clues):
        raise SystemExit("每条线索的风险点不能为空")
    tpl = TEMPLATE.read_text(encoding="utf-8")
    for bad in (
        "可追踪",
        "噪声",
        "trackable",
        "noise",
        "LGBT乱象",
        "网上政治安全",
        "is-noise",
        "risk-badge-trackable",
        "risk-badge-noise",
        "risk-point-trackable",
        "risk-point-noise",
        "riskTag",
    ):
        if bad in tpl:
            raise SystemExit(f"template still contains {bad!r}")
    if "人工复核" not in tpl:
        raise SystemExit("筛选条与空标签徽章应使用「人工复核」")
    if "未标领域" in tpl:
        raise SystemExit("模板不得再出现「未标领域」")
    if "LGBT 为关注标签，不是监管专名。" in tpl:
        raise SystemExit("模板不得再出现 LGBT 脚注")
    if "risk-filter-note" in tpl:
        raise SystemExit("已无脚注，应去掉无用的 .risk-filter-note")
    if "if (!tags.length) return \"\";" in tpl or "if (!tags.length) return '';" in tpl:
        raise SystemExit("空标签条目必须显示「人工复核」徽章，不能返回空串")
    if "compositionstart" not in tpl or "e.isComposing" not in tpl:
        raise SystemExit("检索框必须保留中文输入法拼写过程不丢失")
    if "风险标签" in html:
        raise SystemExit("详情字段应使用「风险点」，不要保留「风险标签」")
    if "可见内容" not in html:
        raise SystemExit("详情页应使用「可见内容」")
    if "添加图片" in html:
        # 经验分享的提交页可以出现「添加图片」；线索详情页不能出现。
        detail_fn = html.split("function renderDetail", 1)[-1].split("function render()", 1)[0]
        list_fn_again = html.split("function listRowsHtml", 1)[-1].split("function renderListChrome", 1)[0]
        if "添加图片" in detail_fn or "添加图片" in list_fn_again:
            raise SystemExit("公开详情页或线索列表不应出现「添加图片」")
        if "data-share-add-image" not in html:
            raise SystemExit("公开详情页不应出现「添加图片」")
    if "meta-rail" not in html:
        raise SystemExit("详情页应使用对齐的记录摘要栏")
    if "未标领域" in html:
        raise SystemExit("构建产物不得出现「未标领域」")
    if "LGBT 为关注标签，不是监管专名。" in html:
        raise SystemExit("构建产物不得出现 LGBT 脚注")
    if "人工复核" not in html:
        raise SystemExit("构建产物应包含「人工复核」")
    if "risk-badge-review" not in html:
        raise SystemExit("空标签徽章应使用 risk-badge-review 区分色")
    if "risk-filter-note" in html:
        raise SystemExit("构建产物不应再含 risk-filter-note")

    OUT.write_text(html, encoding="utf-8")

    manifest = {
        "revision": revision,
        "updatedAt": meta.get("updatedAt"),
        "updatedLabel": updated_label,
        "clueCount": len(clues),
        "topId": clues[0]["id"] if clues else "",
    }
    manifest_path = SITE / "update.json"
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    ledger = {
        "schema": 1,
        "revision": revision,
        "updatedAt": meta.get("updatedAt"),
        "updatedLabel": updated_label,
        "clueCount": len(clues),
        "topId": clues[0]["id"] if clues else "",
        "clues": [
            {
                "id": c["id"],
                "title": c.get("title") or "",
                "domainTags": list(c.get("domainTags") or []),
                "riskPoints": list(c.get("riskPoints") or []),
                "imageCount": c.get("imageCount") or 0,
                "sampleCount": c.get("sampleCount") or 0,
                **({"supplementedAt": c["supplementedAt"]} if c.get("supplementedAt") else {}),
            }
            for c in clues
        ],
    }
    LEDGER.write_text(
        json.dumps(ledger, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # persist transformed clues for the next incremental build
    (ROOT / "clues.json").write_text(json.dumps({
        "meta": meta,
        "clues": [{k: v for k, v in c.items() if k != "images"} | {"images": c["images"], "imageCount": len(c["images"])} for c in clues],
        "no_image": no_image,
        "missing_time": missing_time,
        "special": special,
        "sample_posts": sample_posts,
        "image_count": len(images),
        "appeared_count": sum(1 for c in clues if c.get("appeared")),
        "notes": image_notes_all,
    }, ensure_ascii=False, indent=2), encoding="utf-8")

    html_kb = OUT.stat().st_size / 1024
    media_bytes = sum(f.stat().st_size for f in MEDIA.glob("*") if f.is_file())
    lines = [
        f"wrote {OUT} ({html_kb:.1f} KB)",
        f"wrote {manifest_path} (revision {revision})",
        f"wrote {LEDGER} ({len(clues)} clues, supplements {sum(1 for c in clues if c.get('supplementedAt'))})",
        f"preserved published pictures without source archive: {preserved_from_published}",
        "cloudbase web config: "
        + (
            f"present ({cloudbase_web.get('envId') or 'no envId'})"
            if cloudbase_web and str(cloudbase_web.get("envId") or "").strip()
            else "absent (login stays closed)"
        ),
        "platform marks: reused published" if reused_marks else "platform marks: drawn",
        f"media: {MEDIA} ({media_bytes/1024/1024:.2f} MB, {len(images)} JPEG + logos)",
        f"clues: {len(clues)}  sample-posts(est): {sample_posts}  images: {len(images)}",
        "domain tags: "
        + f"tagged {sum(1 for c in clues if c.get('domainTags'))}  "
        + f"untagged {sum(1 for c in clues if not c.get('domainTags'))}  "
        + " ".join(
            f"{name} {sum(1 for c in clues if name in (c.get('domainTags') or []))}"
            for name in DOMAIN_TAGS
        )
        + ("  (update.json frozen)" if keep_update_requested() else ""),
        f"no image: {no_image}",
        f"uncertain/missing time: {[m['id'] for m in missing_time]}",
        "special:",
        *special,
    ]
    report = "\n".join(lines) + "\n"
    print(report)


if __name__ == "__main__":
    main()
