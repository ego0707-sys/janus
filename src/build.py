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
from urllib.parse import urlparse

from PIL import Image

ROOT = Path(__file__).resolve().parent
SITE = ROOT.parent
MEDIA = SITE / "media"
sys.path.insert(0, str(ROOT))

from logo import make_logo, make_platform_marks, OFFICIAL_REPLACEMENT_MARKS  # noqa: E402
from professionalize import professionalize  # noqa: E402

PATROL = Path(os.environ.get("JANUS_PATROL", "/workspace/radar-patrol"))
RAW = ROOT / "clues-raw.json"
OUT = SITE / "index.html"
ARCHIVE_OUT = SITE / "archive.html"
TEMPLATE = ROOT / "template.html"
VERSION_FILE = SITE / "VERSION"
ARCHIVE_TEMPLATE = ROOT / "archive-template.html"
LEDGER = SITE / "ledger.json"

# 双模块顶层分层：
# - 红孩子新增线索只需在 src/clues-raw.json 条目中显式写入
#   "module": "risk_main"（风险主库）或 "module": "overseas"（境外态势）即可自动上站，无需改前端代码。
# - 未显式标明 module 的存量历史线索默认归入只读历史存档（archive.html），原有 #<ID> 直链全部保留。
MODULE_RISK_MAIN = "risk_main"
MODULE_OVERSEAS = "overseas"
MODULE_ARCHIVE = "archive"
VALID_MODULES = {MODULE_RISK_MAIN, MODULE_OVERSEAS, MODULE_ARCHIVE}

INITIAL_RISK_MAIN_IDS = ("IR-003", "IR-002", "IR-001")
INITIAL_OVERSEAS_IDS = ("OS-004", "OS-003", "OS-002", "OS-001")

INITIAL_SCALE_BRIEFS = {
    "IR-003": (
        "3 个 UP 主 · 5 作品 · 评论区刷屏反讽",
        "3 个 UP 主 · 5 条作品 · 评论区刷屏反讽",
    ),
    "IR-002": (
        "5 账号 · 5 作品 · 搜索综合页满屏同款动画 · 搜索联想外溢",
        "5 个账号 · 5 条作品 · 搜索联想外溢",
    ),
    "IR-001": (
        "5 账号 · 5 作品 · 搜索综合页满屏同图复用 · 搜索联想外溢",
        "5 个账号 · 5 条作品 · 搜索联想外溢",
    ),
}

INITIAL_DEK_BRIEFS = {
    "IR-001": "抖音多个普通账号同图搬运拼多多底层悲情商品评价截图，套用固定文案「中国人的苦难文学不在庙堂之上，在拼多多的购物评价区」，渲染底层绝望与厌世情绪。",
    "OS-004": "Telegram频道转发的小红书笔记拼图：多篇笔记复用同款粉紫色引用卡版式，集中炒作西安赛格事件「水军洗白」说法。",
}


def resolve_clue_module(raw: dict) -> str:
    explicit = str(raw.get("module") or "").strip()
    if explicit in VALID_MODULES:
        return explicit
    cid = str(raw.get("id") or "").strip()
    if cid in INITIAL_RISK_MAIN_IDS:
        return MODULE_RISK_MAIN
    if cid in INITIAL_OVERSEAS_IDS:
        return MODULE_OVERSEAS
    return MODULE_ARCHIVE


def derive_scale_brief(raw: dict, clue: dict) -> tuple[str, str]:
    explicit = str(raw.get("scaleBrief") or "").strip()
    if explicit:
        detail = str(raw.get("scaleDetail") or explicit).strip()
        return explicit, detail
    cid = str(clue.get("id") or "").strip()
    if cid in INITIAL_SCALE_BRIEFS:
        return INITIAL_SCALE_BRIEFS[cid]
    if resolve_clue_module(raw) != MODULE_RISK_MAIN:
        return "", ""
    n_links = len(clue.get("links") or [])
    n_imgs = len(clue.get("images") or [])
    parts = []
    if n_links:
        parts.append(f"{n_links} 条样本")
    if n_imgs:
        parts.append(f"{n_imgs} 张配图")
    brief = " · ".join(parts)
    return brief, brief


def strip_pending_status_text(text: str) -> str:
    t = str(text or "")
    if not t:
        return ""
    t = re.sub(r"[，,；;。]?\s*(?:状态保持|状态为|列为)?待站内回查[。；，]?", "。", t)
    t = re.sub(r"\s*discoveredAt\s+[^。；]+。?", "", t)
    t = re.sub(r"^[。，；;\s]+", "", t)
    t = re.sub(r"[，；;]+。", "。", t)
    t = re.sub(r"。{2,}", "。", t)
    return t.strip()


def normalize_summary_blocks(raw: dict) -> list[dict[str, str]]:
    blocks = raw.get("summaryBlocks")
    if not isinstance(blocks, list):
        return []
    out: list[dict[str, str]] = []
    for item in blocks:
        if not isinstance(item, dict):
            continue
        label = str(item.get("label") or "").strip()
        text = strip_pending_status_text(str(item.get("text") or "").strip())
        if label and text:
            out.append({"label": label, "text": text})
    return out


def build_public_clue(raw: dict, clue: dict) -> dict:
    pub = {
        k: v
        for k, v in clue.items()
        if k not in ("status", "domestic", "nature", "domesticDetail")
    }
    pub["module"] = resolve_clue_module(raw)
    sb, sd = derive_scale_brief(raw, clue)
    if sb:
        pub["scaleBrief"] = sb
    if sd:
        pub["scaleDetail"] = sd
    explicit_dek = str(raw.get("dekBrief") or "").strip()
    if explicit_dek:
        pub["dekBrief"] = explicit_dek
    elif clue.get("id") in INITIAL_DEK_BRIEFS:
        pub["dekBrief"] = INITIAL_DEK_BRIEFS[clue["id"]]
    if pub["module"] in (MODULE_RISK_MAIN, MODULE_OVERSEAS):
        blocks = normalize_summary_blocks(raw)
        if blocks:
            pub["summaryBlocks"] = blocks
    if pub.get("summary"):
        pub["summary"] = strip_pending_status_text(pub["summary"])
    if pub.get("history"):
        cleaned_hist = []
        for h in pub["history"]:
            ht = strip_pending_status_text(h.get("text") or "")
            if ht:
                cleaned_hist.append({"time": h.get("time") or "", "text": ht})
        pub["history"] = cleaned_hist
    return pub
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




def missing_platform_marks():
    """Official marks for platforms that already appear on the site without a logo."""
    return [
        {"keys": ["Telegram", "telegram"], "svg": mono_icon("M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z", "#26A5E4")},
        {"keys": ["YouTube", "youtube"], "svg": mono_icon("M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z", "#FF0000")},
        {"keys": ["京东", "jd"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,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\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["拼多多", "pinduoduo"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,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\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["支付宝", "alipay"], "svg": mono_icon("M19.695 15.07c3.426 1.158 4.203 1.22 4.203 1.22V3.846c0-2.124-1.705-3.845-3.81-3.845H3.914C1.808.001.102 1.722.102 3.846v16.31c0 2.123 1.706 3.845 3.813 3.845h16.173c2.105 0 3.81-1.722 3.81-3.845v-.157s-6.19-2.602-9.315-4.119c-2.096 2.602-4.8 4.181-7.607 4.181-4.75 0-6.361-4.19-4.112-6.949.49-.602 1.324-1.175 2.617-1.497 2.025-.502 5.247.313 8.266 1.317a16.796 16.796 0 0 0 1.341-3.302H5.781v-.952h4.799V6.975H4.77v-.953h5.81V3.591s0-.409.411-.409h2.347v2.84h5.744v.951h-5.744v1.704h4.69a19.453 19.453 0 0 1-1.986 5.06c1.424.52 2.702 1.011 3.654 1.333m-13.81-2.032c-.596.06-1.71.325-2.321.869-1.83 1.608-.735 4.55 2.968 4.55 2.151 0 4.301-1.388 5.99-3.61-2.403-1.182-4.438-2.028-6.637-1.809", "#1677FF")},
        {"keys": ["脉脉", "maimai"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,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\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["V2EX", "v2ex"], "svg": mono_icon("M.671 1.933h13.821a1.342 1.342 0 0 1 .98.425l8.166 8.725a1.342 1.342 0 0 1 0 1.834l-8.166 8.724a1.342 1.342 0 0 1-.98.426H.673A.671.671 0 0 1 0 21.395v-6.878h13.19l2.276-2.28a.336.336 0 0 0 0-.474l-2.276-2.28H0V2.604a.671.671 0 0 1 .671-.671Z", "#1F1F1F")},
        {"keys": ["虎扑", "hupu"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAFgklEQVR42sWXWUxUZxTHf3fuDLNABxSHxSIdVFRcEU0xKoE2MTGlSUti9UWJS0WrFa1tH9qHYtLqQ5dot2hN+tJS9alubalJTUxZ4oKoMAUxOEAhWEB0YJj9ztw+3OEO4yBoa+1JJvPde8895//9z/ZdoU5gRLTAFmA9sBAw82RlCGgEKoFvAQlACAOwAGeAZTwdqQeKgT5NeOdnn6JzgKXhDWs1wGYgn6cv+cBmLVA6kaY2KYlnli9Hl56O49w5/N3dTwrEBi2wZCItU24uc376GYCOPbvx37mDzmLBWVuL68aNCb1ok5OR7t+HUOjBR0u0gGEiA2J8vLq2HvpcXbeX7xoTwPRvjuJpacY0bz6Jq1ahS07m6rQMJIfjQVWj9lF4EnQ6dR3o68PX2Umgvz8qFIIoIgeDAMh+P3FTnyUuIwNfezvayZMfalvzuEG7e+IE907+iL+ri9Rt28ltuUm+x4tpwQIAzAUFmObNI+gaRkxIIOTxMHzpEkGnc+zwPBirScXF6K1W9NMylX+rFX1mpqqTXl4+piFpcFDJl4ULcd24wdCFC4Tcblz19SS9VAyiCGGGoqROQB75NczKlv+pXElNkesEZOfly7LkcMhtr29R7UoOhyw5HHJTwUp5tL86ATmKAZ/dTsjrRWN4eF46qqpwnP8NV309otnMnDNnAQi53QAYZsxATEwk5PUqMTaZEBMTlTzRasfPATkYxNPSol4HBwfp2LObrn0VkSQcGCCxsIiUjZvwdXREdIeHEeLi1IQLDg0pDgzjF1kMJPuON5hfU6tkdSCAubCIhGWRLm1Zvx4A19Wr+Lu7aSvdgLOuDgCdxRLZTCCAYeZMZEl6PACemzcRRFF5OGUKk0tKYl4KuVx4WluRHA76KysB0FutJK9Zo+rk/FLF8OXLtG3a+HgA4tLTY5TkYFAF1bH3Le6dOkVCvjI+sn84hrmoaMz3jDk5E4Ygpg/orVZ1fe/0aRrzFmPfVqbey/iggjx7O7OOn0BjMj3Uee/Ro9wu2xrVhCa/WgKCMD4Do2ve8WsVruvXMeXmRg0mla20NHx2O57mZpy1tRjnzCF57VqFqbf3EnK5SFq9OqqHaAwG2nfuULtmLIDnIgx47XaFJr1evefv6mKoupqhmmoCfX3YClaqz7K++DKSJ243urS0mBCklpUhJiTQtnkTst8fGwJDdnakL9y+DYDbZqOtdAPXsmfS+toaXNevMan4ZfRZWVHvjlSBHAiQ29yC9dPPEEcx5mtvV0JRUkJCXt7YDBhnzVJ24PPh6+wkPjcXc0EB5sIiph8+gmbUZPzr669wNzWpFWPMyVGHl3H2bOUgWP17ZHruepOp77xL90cf4rx4cQwAGg2GMADvrVvIwSDWg4cwFxaOmcG61FSMc+eSXr4bS2lpFN2Sw0HvkcNojMZIs3K7+ePFFx6ehPrMTNWIp7lZ2c2o+A9fuYLPbid53ToAMvcfIG7q1BhgntZWbCtXIA0MkFFR8ehlGL9okbp22Zqisv7eyZM05T9Pz6GDkSoYwzmAr7MTaWBAcRCnfwwAS5ZGADQ0KADCdRzo7VWqoKcnxojbZuN22dYI1aNmv8ZkenQAglZLyONR6RbNZnQpKYrjO4pjqa8vMpj6+7Hv3EFj3mLcjY2REhwFQDSbJ2zF3pFz4Z/vv0fXvgriFy1CunsXfVYWroYGjDk5eNva1OoI9PbS/913dB/YTzB8EJElicHz59FZLHg72lUHPZ98zN3K7xETE3HbbDHpItQJ1AArxj0TiiIIgjrZdCkpBEYx8S+kRgMcm0hLDgajxuoTcg5wXKgT0AHV/8PX0SWgQAMEgFfCN56WXA37DIxUQS+wEtgO1ADO/8CpM2x7e/hDuBfgb7GsU5v9RKl+AAAAAElFTkSuQmCC\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["西瓜视频", "ixigua"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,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\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["央视频", "yangshipin"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAF20lEQVR42tWabWxTVRjHf+f0tlvpxl5gAzbHXkCDoIBKCAQBQ3wLkoCgRI0maowfhoJIUAmiwWCQEYwk+sFIIMZFEjWaqIlGg+GLhgQEBORFHJvoHOu2MtayrrftPX5YX+5dbzsGLdKT3Nzmtufc5/885/k//+ekQimFacwGngUWAtXcWKMb+AVoBr5PPFVKxa+3VP6MXXG748ZvUvk3mpVSCKXUVOB38nM8JIG15O/YJJRSJ4Fb8xRAQAIT8jgCmgSMPAYQ1rIKQCn6W/6kZfMmAieOAwqEAKBo2u3Ur99A0fQZWUUglFJdwNhsLBYNBDi7YT09+36wAQfFM2Yyfe8XCVBZGH6ZTW8Y4TD9LWcT0bC6CnRvJxF/X1YjILO+K5XJePN9KKBsZXHWVxSkbhEhcgYgqxEQUlg0ltloFXsmhLxxI2AMDBDx+2NOF0OCICismYijuPj/BxDpvYgRCmGW4kYwiPfrrwhf6sVVUWndRgLcdQ3Uv7YRFY0SvuhDRSKWNR2FbrTS0hwDUIpgWytnN76C/+iRIV8phBCMX/kYtetexVHotuSA0DRQCt/+fbRsfgPd22lZt2j6TCZv3oJnytTc5YCh67Tv/shqfCwKQgi0klLGrViJVjwa4XQmL23QT3p3F63vbLEaHwMYOP4bbU1bc5vEKhol+FeblVHMW8UwMhYpFQ4TPH8+LSOFvN7rwEIxI9VQjlfqiiqskBI1tF7YsFgOk3jQ2ATLjFQWGAYivk4WJMWIIyCdBRncK0A6MkdA0wZ/lyU9NCIADrebkjlzEkmZIuaC/akJap5fXEzp3HmpMiN2jwaDRAOBa1ejemcn4V6fZY8KzUlBVTVCCtp2NNF36CAqGkl60zAI+3y46+qoaVyNdLmScx0aWnk57om1BFvP0bp9K6GOf5MMJiWGrhPu6WHsg4upXLp8cO1YVKXLhbOikoLxKb2XPwVApO8Spxqfp+/woaSHYuGufuY5ateuTxuB7u++5cy6NfbJNrqEhtffpGLJ0rQM1brtbTo+/cTyznh9KZp2G7dsexd3w6TMcjrY0kLfrwdTaVJB+55dXD59Km04yxYuorD6Jvvq3XeJth1NqGjUfis4nVQufzSFGOKfAieOc/6DncPnQDTYj4iH38L3g+U+0x43QiHT3CTFJiWHIpqhH1C6bk8MsbtuUyek3QRl5vUhihIph5UbFlktRMKLQsjh52MHPPZyG+aSdpOFnYaPc78apoU2vyQBJr6fjSvrC8zAzQ6xmZsCQDgcSaVoUZSCaGgA6UpfB6TLBVEj2Q8MAaMiUYTmTG+3y5UqU0yOlAUFwwNwVY6zylqTEaMaJuGZkv4MTO/uQu/psu0HEIKSWbNxeDxp5wfPtaRuk5gjHEVFlC+6d3gp4a6rp3b1y/j2/4TSwwka0MrKqHryaZxjxtL/xxkG2v+xRErpOj37fgTDoGTWbITT6ulRk2+mpvFFDF0ncOwoYZ8vYayQkpC3kwt7mymYUIW7rt5K4VJSNn8BE5546tqPVfoOH+LMSy+gd3kt3orz9cRVa6hZtTrt/PY9u2jbvtWUmCYvezxM/XAPo++8KzfHKsbAAB3NH6N3d6WEOt4PlN97f9r5oQsd/P3+TmtimgijoKp6JMZfRT9gGIM9bzomMQxUOJyxn4j0X7Y/pbjKk4uRqVGRVJPK7mVCxKtFGnYUiEx1IOcAYl60ZZk4VaaRCikHXDYeV4aRWwBCCGSsOU85bVMKIzSAlunYRAiEw5EiEk0tWY4BOF2Mue8BpNttbUpixpTMnUdhbX369m90CZUPP2KKQBK8LCykctny3LaUwuGg9O4FlM2/h94DP0MkuV0Ka+sYv/LxpIftGhqPh8plK7h86uRg0Up8ISmdO4+KxUuu6ni9BygnP4df5uSE+voNTQLePAZgSOBAHgM4LZRSdwCH8xTACgkcAZry0PhvgC/Nf/Z4L4/+J/FZ3G4xRNMsAhqBWTcgtfqBY8Bu4PP4w/8Aen+eQDWwYMQAAAAASUVORK5CYII=\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
        {"keys": ["百度", "baidu"], "svg": mono_icon("M9.154 0C7.71 0 6.54 1.658 6.54 3.707c0 2.051 1.171 3.71 2.615 3.71 1.446 0 2.614-1.659 2.614-3.71C11.768 1.658 10.6 0 9.154 0zm7.025.594C14.86.58 13.347 2.589 13.2 3.927c-.187 1.745.25 3.487 2.179 3.735 1.933.25 3.175-1.806 3.422-3.364.252-1.555-.995-3.364-2.362-3.674a1.218 1.218 0 0 0-.261-.03zM3.582 5.535a2.811 2.811 0 0 0-.156.008c-2.118.19-2.428 3.24-2.428 3.24-.287 1.41.686 4.425 3.297 3.864 2.617-.561 2.262-3.68 2.183-4.362-.125-1.018-1.292-2.773-2.896-2.75zm16.534 1.753c-2.308 0-2.617 2.119-2.617 3.616 0 1.43.121 3.425 2.988 3.362 2.867-.063 2.553-3.238 2.553-3.988 0-.745-.62-2.99-2.924-2.99zm-8.264 2.478c-1.424.014-2.708.925-3.323 1.947-1.118 1.868-2.863 3.05-3.112 3.363-.25.309-3.61 2.116-2.864 5.42.746 3.301 3.365 3.237 3.365 3.237s1.93.19 4.171-.31c2.24-.495 4.17.123 4.17.123s5.233 1.748 6.665-1.616c1.43-3.364-.808-5.109-.808-5.109s-2.99-2.306-4.736-4.798c-1.072-1.665-2.348-2.268-3.528-2.257zm-2.234 3.84l1.542.024v8.197H7.758c-1.47-.291-2.055-1.292-2.13-1.462-.072-.173-.488-.976-.268-2.343.635-2.049 2.447-2.196 2.447-2.196h1.81zm3.964 2.39v3.881c.096.413.612.488.612.488h1.614v-4.343h1.689v5.782h-3.915c-1.517-.39-1.59-1.465-1.59-1.465v-4.317zm-5.458 1.147c-.66.197-.978.708-1.05.928-.076.22-.247.78-.1 1.269.294 1.095 1.248 1.144 1.248 1.144h1.37v-3.34z", "#2932E1")},
        {"keys": ["Facebook", "facebook"], "svg": '<svg class="mark-badge mark-facebook" viewBox="0 0 24 24" shape-rendering="geometricPrecision" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="12" fill="#FFFFFF"/><path fill="#1877F2" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/></svg>'},
        {"keys": ["豆包", "doubao"], "svg": '<svg class="mark-badge mark-doubao" viewBox="0 0 180 180" shape-rendering="geometricPrecision" aria-hidden="true" focusable="false" version="1.1" xmlns="http://www.w3.org/2000/svg"><path d="M148,20c.31,.24,.31,.24,1.91,1.45c15.32,12.15,27.22,33.95,29.86,53.21c2.71,27.36-2.22,51.76-19.77,73.34c-.48,.63-.96,1.26-1.45,1.91c-12.15,15.32-33.95,27.22-53.21,29.86C77.98,182.48,53.58,177.55,32,160c-.31-.24-.31-.24-1.91-1.45C14.77,146.4,2.87,124.6,.23,105.34C-2.48,77.98,2.45,53.58,20,32c.48-.63,.96-1.26,1.45-1.91C33.6,14.77,55.4,2.87,74.66,.23C102.02-2.48,126.42,2.45,148,20Z" fill="#C9E2FD"/><path d="M102.56,15.88c2.07,1.67,3.25,2.74,4.44,5.12c1.97-.02,1.97-.02,4.5-.25c6.32-.11,9.77,2.27,14.5,6.25c.68,.56,1.36,1.11,2.06,1.69C136.74,36.54,142.43,47.67,145,59c.17,.61,.34,1.22,.52,1.85c.88,3.92,.66,7.9,.67,11.9c.01,.87,.02,1.74,.03,2.63c.02,5.53-.43,10.37-2.22,15.62c-2.56,.13-2.56,.13-5,0c-.69,2.94-.69,2.94-1,6c-.33,.17-.33,.17-2,1c-.02-2.23,.07-4.46,.19-6.69c.31-12.85-5.44-22.03-13.98-31.24c-1.7-1.74-3.44-3.4-5.21-5.07c-.46-.51-.92-1.02-1.39-1.54c-3.29-3.37-5.98-3.81-10.48-3.9c-2.93,.07-2.93,.07-5.13,.44c0,.66,0,1.32,0,2c-1.86,.85-3.77,1.6-5.69,2.31C89.48,56.24,86.4,57.98,83,62c-4.65,4-4.65,4-7,4c-1.19,2.44-1.19,2.44-1,5c2.22,.6,4.31,.69,6.61,.76c2.61,.26,4.22,.75,6.39,2.24c0,.99,0,1.98,0,3c-3.35,.29-6.27,.13-9.59-.45c-2.56-.41-4.82-.75-7.41-.55c-2.75,2.88-2.75,2.88-3,6c1.79,.41,1.79,.41,4.31,.5c5.26,.21,8.14,1.44,12.18,4.78C86,89,86,89,87.25,92.69c-.08,.76-.16,1.52-.25,2.31c-.6-.85-1.2-1.69-1.81-2.56c-.72-.81-1.45-1.61-2.19-2.44c-1.06,3-1.06,3-1.52,5.07c-.62,2.5-1.26,3.58-3.48,4.93c-3.57,.53-5.3,.47-8.31-1.56c-1.74-2.51-1.99-3.63-2.31-6.56c-.07-.48-.07-.48-.38-2.88c-.7,1.99-1.35,3.99-2,6c-.99,.33-1.98,.66-3,1c-2.51,4.27-2.15,8.54-1.81,13.31c.03,.74,.06,1.48,.09,2.25c.14,2.12,.14,2.12,.72,5.44c.99,0,1.98,0,3,0c.28,.9,.56,1.79,.85,2.71c2.41,6.89,10.12,10.66,16.29,13.98c7.27,3.28,12.98,4.78,20.7,2.46c9.52-3.6,17.98-8.75,23.91-17.15c2.71-3.78,2.71-3.78,5.23-4.81c1.96-.19,1.96-.19,5.02,.81c.43,5.3-.27,10.6-.87,15.88c-.08,.77-.16,1.54-.24,2.33c-.23,1.94-.55,3.87-.89,5.79c-3.56,1.78-7.81,1.3-11.74,1.43c-.74,.19-1.49,.37-2.26,.57c1.07,1.83,1.07,1.83,3,4c1.09,3.32,1.94,6.4,2.31,9.88c.23,.7,.46,1.4,.69,2.12c2.13,.56,2.13,.56,5,1c3.31,1.45,6.24,3.1,8.61,5.89c.13,.7,.26,1.39,.39,2.11c-2.14,1.67-3.96,2.76-6.37,3.94c-.68,.34-1.36,.69-2.06,1.04c-20.88,10.29-47.22,13.25-69.52,5.78C55.5,174.34,48.97,171.64,43,168c0-.99,0-1.98,0-3c1.68-.85,1.68-.85,3.88-1.62c3.87-1.77,3.87-1.77,4.96-4.46c.27-1.58,.52-3.16,.74-4.75c.6-3.1,2.39-4.82,4.42-7.17c1.6-3.04,1.6-3.04,2-6c-2.71-.99-4.73-1.39-7.56-1.69c-9.51-1.18-9.51-1.18-13.44-4.31c-8.6-12.5-10.19-26.81-10.25-41.5c-.02-1.29-.04-2.57-.06-3.9C27.61,71.37,32.6,54.06,43,39c.28-.41,.28-.41,1.7-2.48C52.21,26.37,63.85,16.7,76.23,13.41c8.56-1.26,18.85-2.5,26.33,2.47Z" fill="#3E302C"/><path d="M107.71,48.58c4.92,.63,7.29,3.4,10.73,6.8c.33,.31,.33,.31,2,1.93c8.28,8.15,16.22,17.57,16.73,29.64c0,2.65-.1,5.27-.22,7.93c.01,.7,.03,1.4,.05,2.12c.28-.86,.56-1.73,.84-2.62c.39-1.11,.77-2.23,1.16-3.38c3.14-.17,4.7,.81,7.31,2.5c2.54,3.75,2.44,7.11,1.69,11.5c-2.44,4.96-5.46,7.04-10,10c-1.37,2.5-1.37,2.5-2,4c0-1.32,0-2.64,0-4c-3.02-.24-4.31-.21-7,1c-1.67,1.82-2.97,3.77-4.36,5.81C118.63,129.82,108.31,134.9,99,138c-12.24,1.17-21.32-4.77-30.6-12.01C66,124,66,124,64,122c.02-.87,.04-1.73,.06-2.62c-.02-.79-.04-1.57-.06-2.38c-.99,0-1.98,0-3,0c-2.56-6.03-3-13.37-.69-19.44c.28-.42,.28-.42,1.69-2.56c.99,0,1.98,0,3,0c0-.78,0-1.57,0-2.37c0-.87,0-1.74,0-2.63c.99-.66,1.98-1.32,3-2c.27,1.98,.52,3.96,.71,5.95C69,96,69,96,70.19,98c2.73,1.51,4.75,1.38,7.81,1c1.81-1.06,1.81-1.06,3-3c.07-.63,.07-.63,.44-3.81c.18-1.05,.37-2.11,.56-3.19c2.38,.88,2.38,.88,4,2c-4.1-4.47-7.13-7.02-13.31-7.75c-2.7-.48-2.7-.48-4.69-1.25c.31-3.01,.81-4.81,3-7c1.55,.07,3.09,.2,4.63,.38c.89,.09,1.79,.19,2.71,.28c2.29,.29,4.52,.67,6.79,1.09c.94,.08,1.89,.16,2.87,.25c0-.99,0-1.98,0-3c-2.84-.62-2.84-.62-6.5-1c-3.66-.37-3.66-.37-6.5-1c0-3,0-3,1-6c1.99-1.35,3.99-2.68,6-4c.74-.8,1.49-1.61,2.25-2.44C88.48,55.62,94.09,52,100,52c0-.66,0-1.32,0-2c2.55-.75,5.1-1.01,7.71-1.42Z" fill="#F0CFC6"/><path d="M132.94,114c1.01,.33,2.02,.66,3.06,1c.43,5.3-.27,10.6-.87,15.88c-.08,.77-.16,1.54-.24,2.33c-.23,1.94-.55,3.87-.89,5.79c-3.56,1.78-7.81,1.3-11.74,1.43c-.74,.19-1.49,.37-2.26,.57c1.07,1.83,1.07,1.83,3,4c1.09,3.32,1.94,6.4,2.31,9.88c.23,.7,.46,1.4,.69,2.12c2.13,.56,2.13,.56,5,1c3.31,1.45,6.24,3.1,8.61,5.89c.13,.7,.26,1.39,.39,2.11c-2.14,1.67-3.96,2.76-6.37,3.94c-.68,.34-1.36,.69-2.06,1.04c-20.88,10.29-47.22,13.25-69.52,5.78C55.5,174.34,48.97,171.64,43,168c0-.99,0-1.98,0-3c1.68-.85,1.68-.85,3.88-1.62c3.87-1.77,3.87-1.77,4.96-4.46c.27-1.58,.52-3.16,.74-4.75c.6-3.09,2.42-4.8,4.42-7.17c.69-2.33,1.36-4.66,2-7c.66,0,1.32,0,2,0c.01,1.86,.01,1.86-.31,4.31c-.1,.8-.2,1.6-.3,2.43c-.52,3.03-.86,4.82-3.26,6.83c-.38,.47-.75,.95-1.13,1.43c2,1.02,2,1.02,5,1.81c.99,.28,1.98,.55,3,.83c.66,.12,1.32,.24,2,.36c-.99-.66-1.98-1.32-3-2c-1.75-2.62-1.75-2.62-2-5c5.42-.71,9.29-.04,14.38,1.88c1.19,.37,2.39,.74,3.62,1.12c-2.12-3.3-4.33-5.51-7.5-7.81c-.49-.39-.99-.79-1.5-1.19c.99-.33,1.98-.66,3-1c.14-.68,.28-1.36,.42-2.06c.19-.64,.38-1.28,.58-1.94c3.08-.5,6.02,.17,9,1c2.75,2.06,2.75,2.06,4,4c-.99,0-1.98,0-3,0c.66,.99,1.32,1.98,2,3c2.19-.12,2.19-.12,4-1c-1.47-4.42-4.65-5.15-8.65-7.21C79,138,79,138,77.32,134.67c-.11-.88-.21-1.76-.32-2.67c2.33,.51,2.33,.51,5.81,2.13c8.52,3.55,13.41,4.14,22.07,.87c8.35-3.79,15.54-8.45,20.87-16c2.16-3.01,3.4-4.64,7.19-5Z" fill="#9D312D"/><path d="M125,63c6.38,4.13,9.68,13.05,12,20c.02,3.24-.03,6.46-.13,9.7c-.03,1.93-.03,1.93,.13,4.3c.28-.85,.56-1.71,.86-2.59c.37-1.13,.75-2.25,1.14-3.41c3.14-.17,4.7,.81,7.31,2.5c2.54,3.75,2.44,7.11,1.69,11.5c-2.44,4.96-5.46,7.04-10,10c-1.37,2.5-1.37,2.5-2,4c0-1.32,0-2.64,0-4c-3.02-.24-4.31-.21-7,1c-1.67,1.82-2.97,3.77-4.36,5.81C118.63,129.82,108.31,134.9,99,138c-12.24,1.17-21.32-4.77-30.6-12.01C66,124,66,124,64,122c.02-.87,.04-1.73,.06-2.62c-.02-.79-.04-1.57-.06-2.38c-.99,0-1.98,0-3,0c-2.56-6.03-3-13.37-.69-19.44c.28-.42,.28-.42,1.69-2.56c.99,0,1.98,0,3,0c0-.78,0-1.57,0-2.37c0-.87,0-1.74,0-2.63c.99-.66,1.98-1.32,3-2c.27,1.95,.52,3.91,.65,5.88C69,96,69,96,71.06,98.56c.31,.48,.62,.95,.94,1.44c-2.08-.33-4.17-.66-6.25-1.02c-.57,.01-1.15,.01-1.75,.02c.5,2.63,.5,2.63,2,6c.25,2.88,.25,2.88,0,5c-.66,0-1.32,0-2,0c.31,2.13,.31,2.13,1,4c.33-.66,.66-1.32,1-2c.99,0,1.98,0,3,0c.37,2.33,.71,4.66,1,7c.66,0,1.32,0,2,0c0,.66,0,1.32,0,2c.66,0,1.32,0,2,0c1.02,1.65,2.02,3.32,3,5c3.32,4.61,6.37,7.78,12,9c4.03,.41,8.01,.8,12,0c.73-2.03,.73-2.03,1-4c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3c-1.98-.12-1.98-.12-4.62,.13c-3.82,.12-6-.01-9-2.44C88,123,88,123,88,120c-1.65-.71-3.32-1.38-5-2c3.24-1.62,6.72-.86,10.25-.62c.75,.04,1.5,.08,2.28,.13c2.16,.13,4.31,.3,6.47,.49c1.17,.1,2.34,.19,3.55,.29c.81,.23,1.62,.47,2.45,.71c0,1.32,0,2.64,0,4c2.48,.66,2.48,.66,5,0c.45-2.85,.45-2.85,.25-6.62c-.17-3.71-.32-6.99,.34-10.65c.41-2.73,.41-2.73-1.28-5.85c-.76-.62-1.52-1.24-2.31-1.88c-2.06,1.69-2.06,1.69-4,4c-.99,0-1.98,0-3,0c.21,2.84,.21,2.84,.81,6.5c.38,3.59,.38,3.59,.19,6.5c-3.62,.96-4.63,1.09-8,0c-2.06-1.44-2.06-1.44-3-3c.33-.33,.66-.66,1-1c.85,.14,1.69,.29,2.56,.44c.81-.15,1.61-.29,2.44-.44c.25-3.87,.25-3.87,.08-6.05C99,103,99,103,100,101c.15-1.75,.27-3.5,.38-5.25c.52-6.32,2.14-10.27,6.62-14.75c.06-.33,.06-.33,.38-2c.62-2,.62-2,2.69-3.63c4.69-2.19,9.18-1.32,14.24-.99c.89-.12,1.77-.25,2.69-.38c-.56-2.28-.56-2.28-2-5c-.44-3.63-.44-3.63,0-6Z" fill="#DAB6AD"/><path d="M99.89,14.27c5.6,3.71,5.6,3.71,7.11,6.73c1.97-.02,1.97-.02,4.5-.25c6.32-.11,9.77,2.27,14.5,6.25c.68,.56,1.36,1.11,2.06,1.69C136.74,36.54,142.43,47.67,145,59c.17,.61,.34,1.22,.52,1.85c.88,3.92,.66,7.9,.67,11.9c.01,.87,.02,1.74,.03,2.63c.02,5.53-.43,10.37-2.22,15.62c-2.56,.13-2.56,.13-5,0c-.69,2.94-.69,2.94-1,6c-.33,.17-.33,.17-2,1c-.02-2.23,.07-4.46,.19-6.69c.31-12.83-5.42-22-13.95-31.21c-1.15-1.18-2.32-2.33-3.53-3.46C117,55,117,55,115.57,53.23c-1.82-2.01-3.08-3.1-5.57-4.23c-3.5-.15-6.83-.14-10.31,.22c-2.05,.16-2.05,.16-5.69-.22c-2.55-2.81-2.55-2.81-4-6c.33-.99,.66-1.98,1-3c-.66-.66-1.32-1.32-2-2c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3c.62-.6,1.24-1.2,1.88-1.81c.37-.39,.74-.79,1.12-1.19c-2.02,.59-4.02,1.28-6,2c-2.44,.81-2.44,.81-4,1c.33-.99,.66-1.98,1-3c-2.02,.6-4.02,1.28-6,2c-3,0-3,0-5-1c1.64-1.69,3.31-3.35,5-5c.33-.99,.66-1.98,1-3c-1.34,.31-2.67,.65-4,1c1.83-2.36,3.13-3.04,6-4c-.97-.47-1.94-.95-2.94-1.44C78.05,20.05,77.04,19.53,76,19c2-2,2-2,4.25-2.5c.58-.16,1.16-.33,1.75-.5c-.66-.66-1.32-1.32-2-2c6.22-2.07,13.84-2.39,19.89,.27Z" fill="#2E2421"/><path d="M125,157c5.1-.12,8.89,2.23,13,5c1.6,1.89,1.6,1.89,2,4c-2.14,1.67-3.96,2.76-6.37,3.94c-.68,.34-1.36,.69-2.06,1.04c-20.88,10.29-47.22,13.25-69.52,5.78C55.5,174.34,48.97,171.64,43,168c0-.99,0-1.98,0-3c2.27-1.42,2.27-1.42,5.25-2.75c.97-.45,1.95-.9,2.95-1.36c3.99-1.27,5.62-.44,9.31,1.27c6.98,3.9,6.98,3.9,8.51,6.72c.48,1.87,.48,1.87,.98,5.12c2,2,2,2,5.63,2.19c4.16-.11,8.25-.55,12.37-1.19c.97-.15,1.95-.29,2.95-.44c.5-.08,.5-.08,3.05-.5c.95-.15,1.9-.3,2.88-.46c.35-.1,.35-.1,2.12-.6c0-.66,0-1.32,0-2c3.51-1.04,6.93-1.83,10.55-2.39c5.96-.97,9.29-2.14,13.45-6.61c.33-.95,.66-1.9,1-2.87c.33-.71,.66-1.41,1-2.13Z" fill="#4F211F"/><path d="M77,132c2.26,.51,2.26,.51,5.69,2.13c5.93,2.58,10.16,3.27,16.56,2.56c.57,.1,1.15,.2,1.75,.31c-.62,1.68-1.29,3.35-2,5c3.56-.69,3.56-.69,5.8-1.36c2.49-.72,4.64-1.3,7.2-.64c-2.06,2.5-2.06,2.5-5,5c-.66,0-1.32,0-2,0c0,.66,0,1.32,0,2c-3.37,2.43-4.73,3-9,3c0,.66,0,1.32,0,2c-1.11,.1-2.23,.21-3.37,.31c-1.2,.23-2.4,.46-3.63,.69c-.68,1.66-1.34,3.33-2,5c-2.21,2.24-2.21,2.24-4.81,4.31c-.85,.7-1.71,1.4-2.58,2.12c-2.84,1.71-4.35,2.2-7.61,1.57c0-.99,0-1.98,0-3c-1.97-.22-1.97-.22-4.5-.06c-2.53,.15-2.53,.15-4.5,.06c0-.66,0-1.32,0-2c-1.32,0-2.64,0-4,0c0-.66,0-1.32,0-2c-2.94-.25-2.94-.25-6,0c-.33,.66-.66,1.32-1,2c-.43-3.37-.71-5.8,1.05-8.79c.89-1.15,1.8-2.3,2.71-3.43c1.33-1.91,1.87-3.47,2.43-5.72c.27-1.01,.53-2.02,.81-3.06c.66,0,1.32,0,2,0c.01,1.86,.01,1.86-.31,4.31c-.1,.8-.2,1.6-.3,2.43c-.52,3.03-.86,4.82-3.26,6.83c-.19,.24-.19,.24-1.13,1.43c2,1.02,2,1.02,5,1.81c.99,.28,1.98,.55,3,.83c.66,.12,1.32,.24,2,.36c-.99-.66-1.98-1.32-3-2c-1.75-2.62-1.75-2.62-2-5c5.42-.71,9.29-.04,14.38,1.88c1.19,.37,2.39,.74,3.62,1.12c-2.12-3.3-4.33-5.51-7.5-7.81c-.49-.39-.99-.79-1.5-1.19c.99-.33,1.98-.66,3-1c.14-.68,.28-1.36,.42-2.06c.19-.64,.38-1.28,.58-1.94c3.08-.5,6.02,.17,9,1c2.75,2.06,2.75,2.06,4,4c-.99,0-1.98,0-3,0c.66,.99,1.32,1.98,2,3c2.19-.12,2.19-.12,4-1c-1.47-4.42-4.65-5.15-8.65-7.21C79,138,79,138,77.33,134.67c-.11-.88-.22-1.76-.33-2.67Z" fill="#9F3C37"/><path d="M125,63c6.38,4.13,9.68,13.05,12,20c.09,1.56,.13,3.12,.13,4.69c0,.4,0,.4,0,2.45c-.04,.61-.08,1.23-.13,1.86c-.33,0-.66,0-1,0c-.21-2.57-.32-5.14-.43-7.71c-.19-.76-.37-1.51-.57-2.29c-1.92-.75-1.92-.75-4-1c-.66-.33-1.32-.66-2-1c-1.98-.12-3.96-.18-5.94-.19c-1.06-.01-2.12-.03-3.21-.04C117,80,117,80,114,82c-.94,2.25-.94,2.25-1,4c.52-.29,1.04-.57,1.57-.87c3.16-1.47,5.71-1.47,9.18-1.5c.59-.02,.59-.02,3.55-.09c.89,.15,1.78,.3,2.7,.46c0,1.32,0,2.64,0,4c2,.63,2,.63,4,1c0,.66,0,1.32,0,2c-.4,.15-.4,.15-2.44,.94c-.84,.35-1.69,.7-2.56,1.06c-.16,.5-.16,.5-1,3c-1.02-1.99-2.02-3.99-3-6c-.66,0-1.32,0-2,0c.33,.66,.66,1.32,1,2c.36,3.86,.52,6.17-1.56,9.5c-2.44,1.5-2.44,1.5-6,1.5c-3.44-1-3.44-1-5.13-3.31c-.43-.56-.86-1.12-1.31-1.69c-2,1.75-2,1.75-4,4c-.99,0-1.98,0-3,0c.21,2.84,.21,2.84,.81,6.5c.38,3.59,.38,3.59,.19,6.5c-3.62,.96-4.63,1.09-8,0c-2.06-1.44-2.06-1.44-3-3c.17-.16,.17-.16,1-1c.85,.14,1.69,.29,2.56,.44c.81-.15,1.61-.29,2.44-.44c.25-3.87,.25-3.87,.08-6.05C99,103,99,103,100,101c.15-1.75,.27-3.5,.38-5.25c.52-6.32,2.14-10.27,6.62-14.75c.12-.66,.25-1.32,.38-2c.62-2,.62-2,2.69-3.63c4.69-2.19,9.18-1.32,14.24-.99c.89-.12,1.77-.25,2.69-.38c-.56-2.28-.56-2.28-2-5c-.44-3.62-.44-3.62,0-6Z" fill="#DBB3A7"/><path d="M92,13c5.89,.24,9.64,2.04,14,6c.33,.66,.66,1.32,1,2c1.97-.02,1.97-.02,4.5-.25c6.32-.11,9.77,2.27,14.5,6.25c.68,.56,1.36,1.11,2.06,1.69C136.74,36.54,142.43,47.67,145,59c.17,.61,.34,1.22,.52,1.85c.88,3.92,.66,7.9,.67,11.9c.01,.87,.02,1.74,.03,2.63c.02,5.53-.43,10.37-2.22,15.62c-2.56,.13-2.56,.13-5,0c-.69,2.94-.69,2.94-1,6c-.33,.17-.33,.17-2,1c-.08-1.87-.08-1.87,.19-4.44c.07-.84,.15-1.69,.23-2.56c.19-.66,.38-1.32,.58-2c.99,0,1.98,0,3,0c.04-2,.04-4,0-6c.66,0,1.32,0,2,0c-.64-2.7-.64-2.7-1.81-6.25c-2.18-6.68-2.18-6.68-2.64-9.11c-.18-.54-.36-1.08-.55-1.64c-.99-.33-1.98-.66-3-1c-1-3.25-1-3.25-1-6c2.25,.69,2.25,.69,5,3c.93,1.85,.93,1.85,1.69,3.81c.43,1.05,.86,2.11,1.31,3.19c.66-.66,1.32-1.32,2-2c-1.64-5.12-4.25-8.93-7.6-13.11C134,52,133.03,50.12,132,48c-.72-1.03-1.44-2.06-2.19-3.12c-.6-.95-1.19-1.9-1.81-2.88c.33-.66,.66-1.32,1-2c.66,.33,1.32,.66,2,1c-.23-.26-.23-.26-1.37-1.56C128,37,128,37,128.19,33.88c-.06-.95-.13-1.9-.19-2.88c-2.69-1.13-2.69-1.13-6-2c-2.87-2.06-2.87-2.06-5-4c0-.33,0-.66,0-1c-2.5-.19-2.5-.19-5,0c0,.66,0,1.32,0,2c.66,0,1.32,0,2,0c0,.66,0,1.32,0,2c.33,.07,.33,.07,2,.44c.66,.18,1.32,.37,2,.56c0,.99,0,1.98,0,3c.66,0,1.32,0,2,0c1.14,2.34,1.14,2.34,2.25,5.38c.38,.99,.75,1.99,1.14,3.02c.2,.86,.4,1.72,.61,2.6c-.66,.66-1.32,1.32-2,2c.33,.66,.66,1.32,1,2c-1.81,2.99-2.61,3.87-6,5c-.84-2.75-1-5.12-1-8c.66,0,1.32,0,2,0c-.94-2.38-1.92-4.68-3-7c-1.31-3.03-2-4.68-2-8c-.99-.33-1.98-.66-3-1c0-.66,0-1.32,0-2c-.58-.29-1.15-.58-1.75-.87c-2.63-1.32-4.18-3.06-6.25-5.13c-.74-.35-1.48-.7-2.25-1.06c-.58-.31-1.15-.62-1.75-.94c0-.99,0-1.98,0-3c-3-.62-3-.62-6-1c0-.33,0-.66,0-1Z" fill="#453B3B"/><path d="M132.88,114.06c1.03,.31,2.06,.62,3.12,.94c.2,2.46,.19,4.56,0,7c-.03,.36-.03,.36-.17,2.15c-.2,2.25-.45,4.48-.7,6.73c-.08,.77-.16,1.54-.24,2.33c-.23,1.94-.55,3.87-.89,5.79c-2.93,1.46-5.45,.79-8.69,.56c-3.57-.04-3.57-.04-6.31,.44c-.06,3.81-.06,3.81,.56,6.02c.07,.33,.07,.33,.44,1.98c-1.5,2-1.5,2-4,3c-3.94,.38-3.94,.38-7,0c.94-1.5,.94-1.5,3-3c.66,0,1.32,0,2,0c0-.66,0-1.32,0-2c-7.58,.77-13.55,5.1-19.53,9.45c-.82,.51-1.63,1.02-2.47,1.55c-.66-.33-1.32-.66-2-1c1.75-2.06,1.75-2.06,4-4c.66,0,1.32,0,2,0c0-.66,0-1.32,0-2c2.3-.91,4.65-1.54,7.03-2.22c.65-.26,1.3-.51,1.97-.78c0-.66,0-1.32,0-2c1.56-1.11,1.56-1.11,3.44-2.19c.84-.6,1.69-1.19,2.56-1.81c-3.69,.25-7.04,1.01-10.62,1.94c-.4,.01-.4,.01-2.38,.06c1.31-3.76,2.48-5.66,5.82-7.87c1.09-.52,2.18-1.03,3.31-1.57c7.67-3.89,14.14-7.76,19-15c2.28-3.28,2.57-3.49,6.75-4.5Z" fill="#6B1F1C"/><path d="M107.72,48.6c4.83,.59,7.17,3.18,10.59,6.46c.32,.28,.32,.28,1.92,1.7c4.13,3.88,5.5,6.4,5.77,12.24c.37,.97,.74,1.94,1.13,2.94c-.05,.68-.09,1.36-.13,2.06c-3.03,.53-5.96,.41-9,0c0-.33,0-.66,0-1c.87,.1,1.73,.21,2.63,.31c.78-.1,1.56-.2,2.37-.31c-.56-3-.56-3-2-6c-.66,0-1.32,0-2,0c-.14-.85-.29-1.69-.44-2.56c-.18-.81-.37-1.61-.56-2.44c-.99,.33-1.98,.66-3,1c-.15-.6-.3-1.2-.45-1.82C114,59,114,59,112.39,57.92C105.57,55.59,99.07,55.65,92,57c-.66,.66-1.32,1.32-2,2c-1.32,0-2.64,0-4,0c0,1.32,0,2.64,0,4c-1.71,1.41-1.71,1.41-3.94,2.63c-3.97,2.2-3.97,2.2-5.06,4.37c.66,.66,1.32,1.32,2,2c-2.5-.06-2.5-.06-5-1c.31-2.31,.31-2.31,2-5c1.96-1.39,3.96-2.72,6-4c.74-.8,1.49-1.61,2.25-2.44C88.48,55.62,94.09,52,100,52c0-.66,0-1.32,0-2c2.55-.75,5.1-1.01,7.72-1.4Z" fill="#DFBBAF"/><path d="M139,91c3.14-.17,4.7,.81,7.31,2.5c2.54,3.75,2.44,7.11,1.69,11.5c-2.44,4.96-5.46,7.04-10,10c-1.37,2.5-1.37,2.5-2,4c0-1.32,0-2.64,0-4c-1.05,.12-2.1,.25-3.19,.38c-.93-.13-1.85-.25-2.81-.38c.27-2.56,1.12-4.76,2-7.17c.95-2.68,1.54-5.23,2.06-8.02c.31-1.26,.62-2.51,.94-3.81c.66,.33,1.32,.66,2,1c.27-.99,.54-1.98,.81-3c.39-.99,.79-1.98,1.19-3Z" fill="#BC8F85"/><path d="M77,134c.66,.33,1.32,.66,2,1c0,.99,0,1.98,0,3c1.65,.7,3.32,1.36,5,2c1.32,.77,2.61,1.59,3.88,2.44c.3,.2,.3,.2,1.86,1.24c.42,.44,.83,.87,1.26,1.32c-.33,.99-.66,1.98-1,3c-1.94,.94-1.94,.94-4,1c-1.37-1.87-1.37-1.87-2-4c.66-.33,1.32-.66,2-1c-3.81-2.29-7.5-4-12-4c-.19,2.44-.19,2.44,0,5c-.99,0-1.98,0-3,0c1.33,1.01,2.66,2.01,4,3c0,.66,0,1.32,0,2c.66,.33,1.32,.66,2,1c.66,.33,1.32,.66,2,1c0,.66,0,1.32,0,2c-1.65-.21-1.65-.21-3.94-.81c-4.73-1.13-9.17-2.11-14.06-2.19c.06,2.31,.06,2.31,2,5c3.06,1.19,3.06,1.19,6,2c.33,.66,.66,1.32,1,2c-2.2-.39-2.2-.39-5.25-1.25c-.5-.14-.5-.14-3.02-.83C59,157,59,157,56,155c.17-.49,.17-.49,1-3c.66,0,1.32,0,2,0c.6-2.73,.6-2.73,1.06-6.19c.27-1.94,.56-3.89,.94-5.81c.33,.99,.66,1.98,1,3c3,0,3,0,5.13-1.81C69,139,69,139,70,136c2.33-.04,4.67-.04,7,0c0-.66,0-1.32,0-2Z" fill="#7E2420"/><path d="M119,141c.33,.17,.33,.17,2,1c.6,2.4,.6,2.4,1.06,5.38c.48,3.01,.97,5.71,1.94,8.62c-2.58,2.58-4.82,2.55-8.32,3.09c-10.7,1.68-19.03,5.16-28.35,10.57c-3.7,2.12-7.38,3.48-11.48,4.66C74,175,74,175,72,177c-2.12-1.5-2.12-1.5-4-4c.02-1.03,.04-2.06,.06-3.12c-.02-.95-.04-1.9-.06-2.88c-2.12-1.12-2.12-1.12-5-2c-1.01-.7-2.02-1.4-3.06-2.12C57,161,57,161,53,161c0-.66,0-1.32,0-2c3-.25,3-.25,6,0c0,.66,0,1.32,0,2c1.32,0,2.64,0,4,0c0,.66,0,1.32,0,2c.8,.1,1.61,.21,2.44,.31c.84,.23,1.69,.46,2.56,.69c.16,.87,.33,1.73,.5,2.63c.16,.78,.33,1.56,.5,2.37c2.69-.44,2.69-.44,5-1c-.33,.64-.66,1.28-1,1.94c-.33,.68-.66,1.36-1,2.06c2.38,.38,2.38,.38,5,0c0-.66,0-1.32,0-2c2.03-.62,4.06-.96,6.15-1.34c.61-.22,1.22-.44,1.85-.66c.17-.49,.17-.49,1-3c2.08-.47,4.06-.5,6.19-.59c.6-.14,1.19-.27,1.81-.41c.17-.49,.17-.49,1-3c3.32-1.71,5.18-2,9-2c0-.66,0-1.32,0-2c2.7-1.11,2.7-1.11,6.25-2.19c.58-.18,.58-.18,3.52-1.1c3.07-.67,4.34-.62,7.23,.29c-.12-1.88-.12-1.88-1-4c-.33-.16-.33-.16-2-1c.33-.33,.66-.66,1-1c-.02-1.2-.04-2.39-.06-3.62c.02-1.12,.04-2.23,.06-3.38Z" fill="#802521"/><path d="M126,120c.66,0,1.32,0,2,0c.34,2.74,.34,2.74,.5,6.31c.28,6.36,.28,6.36,2.5,9.69c0,.99,0,1.98,0,3c-2.55,.32-4.82,.42-7.37,.38c-.35,0-.35,0-2.12,.03c-2.03-.01-2.03-.01-5.51-.41c-.66-.99-1.32-1.98-2-3c-2.49,.71-4.65,1.82-6.95,2.99c-1.99,.95-1.99,.95-5.05,2.01c.43-2.79,1.37-4.5,3.58-6.26c2.03-1.28,4.08-2.49,6.17-3.68c4.3-2.47,8.17-4.79,11.64-8.38c.86-.88,1.72-1.77,2.61-2.68Z" fill="#231311"/><path d="M69,75c.66,.33,1.32,.66,2,1c-.33,.5-.33,.5-2,3c-.33,.99-.66,1.98-1,3c1.74,.41,1.74,.41,4.31,.5c5.26,.21,8.14,1.44,12.18,4.78C86,89,86,89,87.25,92.69c-.04,.38-.04,.38-.25,2.31c-.6-.85-1.2-1.69-1.81-2.56c-.72-.81-1.45-1.61-2.19-2.44c-1.06,3-1.06,3-1.52,5.07c-.62,2.5-1.26,3.58-3.48,4.93c-3.57,.53-5.3,.47-8.31-1.56c-1.74-2.51-1.99-3.63-2.31-6.56c-.07-.48-.07-.48-.38-2.88c-.7,1.99-1.35,3.99-2,6c-.99,.33-1.98,.66-3,1c-2.51,4.27-2.15,8.54-1.81,13.31c.03,.74,.06,1.48,.09,2.25c.14,2.12,.14,2.12,.72,5.44c.99,0,1.98,0,3,0c-.06,2.31-.06,2.31-1,4c-4.27-4.01-4.82-7.64-5.12-13.25C57.72,101.79,57.86,95.62,60,90c2.38-1.44,2.38-1.44,5-2c.35-.28,.35-.28,2.13-1.69c.61-.43,1.23-.86,1.87-1.31c.99,.33,1.98,.66,3,1c-.26,.34-.26,.34-1.56,2.06c-.48,.64-.95,1.28-1.44,1.94c1.32,0,2.64,0,4,0c-.21,.8-.41,1.61-.62,2.44c-.13,.84-.25,1.69-.38,2.56c2.94,1.25,2.94,1.25,6,1c.5-3.44,.5-3.44,0-7c-.66,0-1.32,0-2,0c0-.66,0-1.32,0-2c.66-.33,1.32-.66,2-1c-3.39-1.39-6.27-2.02-9.94-2.31c-1.01-.23-2.02-.46-3.06-.69c-.06-2.56-.06-2.56,1-5c.66,0,1.32,0,2,0c.33-.99,.66-1.98,1-3Z" fill="#73544E"/><path d="M125,157c5.1-.12,8.89,2.23,13,5c1.64,1.88,1.64,1.88,2,4c-2.33,1.7-4.37,2.88-6.94,4.13c-.66,.34-1.33,.69-2.02,1.05c-4.23,2.14-8.35,4.01-13.04,4.82c-2.41-4.49-2.41-4.49-2-8c1.57-1.93,3.23-3.18,5.26-4.61c1.74-1.39,1.74-1.39,2.8-4.33c.31-.68,.62-1.36,.94-2.06Z" fill="#1F1B1C"/><path d="M57,114c1.88,1.56,1.88,1.56,3.24,3.09c2.14,2.32,4.42,4.42,6.76,6.54c.41,.37,.41,.37,2.5,2.28C72,128,72,128,74.77,129.61C77,131,77,131,77.75,133.69c-.25,.76-.49,1.52-.75,2.31c-2.33,.04-4.67,.04-7,0c-.75,1.94-.75,1.94-1,4c-.99,.33-1.98,.66-3,1c-.33,.99-.66,1.98-1,3c-.99-.33-1.98-.66-3-1c0-.99,0-1.98,0-3c.99,0,1.98,0,3,0c0-.99,0-1.98,0-3c-.66,0-1.32,0-2,0c-1-2.2-1-2.2-2-5.12c-.35-1.01-.69-2.02-1.05-3.06c-.15-.46-.15-.46-.95-2.82c-.41-1.09-.82-2.19-1.25-3.31c-.85-3.04-1.34-5.57-.75-8.69Z" fill="#2A1411"/><path d="M126,86c2.9,1.04,4.54,2.04,7,4c-.33,.5-.33,.5-2,3c-.66,0-1.32,0-2,0c-.33,.99-.66,1.98-1,3c-1.02-1.99-2.02-3.99-3-6c-.66,0-1.32,0-2,0c.33,.66,.66,1.32,1,2c.36,3.86,.52,6.17-1.56,9.5c-2.44,1.5-2.44,1.5-6,1.5c-3.44-1-3.44-1-5.31-2.69c-1.49-3.06-2.27-4.86-2.13-8.31c4.16-6.21,9.97-7.33,17-6Z" fill="#403130"/><path d="M110,48c0,.33,0,.66,0,1c-2.6,.29-5.2,.45-7.81,.62c-.72,.13-1.45,.25-2.19,.38c0,.66,0,1.32,0,2c-1.86,.85-3.77,1.6-5.69,2.31C89.48,56.24,86.4,57.98,83,62c-4.65,4-4.65,4-7,4c-1.19,2.44-1.19,2.44-1,5c2.22,.6,4.31,.69,6.61,.76c2.61,.26,4.22,.75,6.39,2.24c0,.99,0,1.98,0,3c-5.58,.61-11.69-.18-17-2c.33-.66,.66-1.32,1-2c-.99-.33-1.98-.66-3-1c3.02-9.4,14.66-17.54,23-22c5.9-2.14,11.78-2.3,18-2Z" fill="#845D53"/><path d="M125,63c6.38,4.13,9.68,13.05,12,20c.09,1.56,.13,3.12,.13,4.69c0,.4,0,.4,0,2.45c-.04,.61-.08,1.23-.13,1.86c-.33,0-.66,0-1,0c-.21-2.57-.32-5.14-.43-7.71c-.19-.76-.37-1.51-.57-2.29c-1.79-.69-1.79-.69-4-1c-.31-.17-.31-.17-1.87-1.01c-2.4-1.11-3.87-1.18-6.49-1.08c-.81,.02-1.61,.04-2.44,.06c-1.69,.06-3.39,.13-5.08,.2c-2.42,.05-2.42,.05-6.12-.17c1-3,1-3,4-5c3.76-.02,7.48,.2,11.24,.42c.91-.14,1.82-.28,2.76-.42c-.55-2.29-.55-2.29-2-5c-.44-3.62-.44-3.62,0-6Z" fill="#98776F"/><path d="M132.69,114.31c1.09,.23,2.18,.46,3.31,.69c.22,2.47,.2,4.55,0,7c-.06,.71-.11,1.42-.17,2.15c-.2,2.25-.45,4.49-.7,6.73c-.04,.38-.04,.38-.24,2.33c-.23,1.94-.55,3.87-.89,5.79c-2.96,1.48-5.84,1.43-9.12,1.69c-1.29,.1-2.57,.21-3.89,.32c-.49,0-.49,0-2.99-.01c0-.66,0-1.32,0-2c2.23,.01,4.46,.11,6.69,.25c3.61,.03,3.61,.03,6.31-.25c-.69-2.19-.69-2.19-1.88-3.8c-1.99-3.92-1.22-8.18-1.03-12.47c-.03-.9-.06-1.8-.09-2.73c-.66-.33-1.32-.66-2-1c1.63-3.59,2.78-3.96,6.69-4.69Z" fill="#3F3433"/><path d="M88,74c.69,1.44,.69,1.44,1,4c-.98,2.01-1.98,4.01-3,6c.66,.33,1.32,.66,2,1c-.94,2.38-.94,2.38-3,4c-3.06-2.12-3.06-2.12-4.87-3.64c-2.59-1.66-4.66-1.91-7.69-2.3c-2.59-.4-2.59-.4-4.44-1.06c.31-3.01,.81-4.81,3-7c1.55,.07,3.09,.2,4.63,.38c.89,.09,1.79,.19,2.71,.28c2.29,.29,4.52,.67,6.79,1.09c.47,.04,.47,.04,2.87,.25c0-.99,0-1.98,0-3Z" fill="#DBB2A5"/><path d="M83,117c3.05,.07,6.08,.2,9.13,.38c.85,.04,1.71,.08,2.59,.13c9.3,.51,9.3,.51,13.28,1.49c-.7,3-2.62,5.13-5,7c-2.81,.4-2.81,.4-6,.38c-1.05,0-2.1,.01-3.19,.02C91,126,91,126,89.13,124.66C88,123,88,123,88,120c-2.5-1.12-2.5-1.12-5-2c0-.33,0-.66,0-1Z" fill="#D78F86"/><path d="M86,16c-2.52,.88-4.97,1.55-7.56,2.19C66.13,21.52,53.93,27.58,46.38,38.3c-.46,.56-.91,1.12-1.38,1.7c-.66-.33-1.32-.66-2-1c6.3-11.09,19.23-20.54,31-25c5.16-1.25,7.54-.97,12,2Z" fill="#68524C"/><path d="M145,96c.99,0,1.98,0,3,0c1.08,4.37,.32,8.31-1.56,12.31c-3.01,3.32-5.35,4.86-9.44,6.69c-2.44,0-2.44,0-4-1c0-1.32,0-2.64,0-4c.66-.33,1.32-.66,2-1c.33-.99,.66-1.98,1-3c.99,0,1.98,0,3,0c.08-.34,.08-.34,.5-2.06c.17-.64,.33-1.28,.5-1.94c.99,.33,1.98,.66,3,1c0-.66,0-1.32,0-2c.66,0,1.32,0,2,0c-.02-.82-.04-1.65-.06-2.5c.02-.82,.04-1.65,.06-2.5Z" fill="#D7A99D"/><path d="M127,78c0,.33,0,.66,0,1c-2.5,.3-5.01,.45-7.52,.62C117,80,117,80,114,82c-.94,2.25-.94,2.25-1,4c.52-.29,1.04-.57,1.57-.87c3.16-1.47,5.71-1.47,9.18-1.5c.59-.02,.59-.02,3.55-.09c.44,.08,.44,.08,2.7,.46c0,1.32,0,2.64,0,4c2.06,.63,2.06,.63,4,1c-.33,.66-.66,1.32-1,2c-.48-.31-.48-.31-2.94-1.87C125.5,86.37,121.21,86.01,116,87c-3.92,1.89-5.75,4.35-7.31,8.44c-.23,.84-.46,1.69-.69,2.56c-1.61-3.21-.48-6.41,.04-9.88c-.01-.35-.01-.35-.04-2.12c-.99,0-1.98,0-3,0c.95-1.37,1.96-2.7,3-4c.33-.99,.66-1.98,1-3c5.83-1.39,12.04-1.37,18-1Z" fill="#C8A196"/></svg>'}
    ]

# v2.1.0 平台 LOGO 清晰度根治：
# - 6 个以低清 PNG 位图嵌入的平台图标（京东、拼多多、脉脉、虎扑、西瓜视频、央视频）改为矢量描摹 SVG；
# - 小红书原为「红色圆角方块 + 白色小字标」，16–20px 下字标笔画不足 1px 而发糊，改为官方红色「小红书」字标矢量，
#   viewBox 紧贴字标轮廓，按字高缩放后清晰可读；
# - 所有平台图标统一补齐 viewBox 与 shape-rendering="geometricPrecision"。
VECTOR_PLATFORM_MARKS = {
 "京东": "<svg viewBox=\"0 0 96 96\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M17.92-.18c.72,0,1.43-.01,2.16-.02c2.37-.02,4.73-.03,7.09-.04c.81,0,1.62-.01,2.45-.01c4.27-.02,8.54-.04,12.82-.05c4.41-.01,8.82-.04,13.23-.08c3.39-.03,6.78-.03,10.18-.04c1.62,0,3.25-.01,4.87-.03C73-.48,75.28-.48,77.56-.47c1.29-.01,2.59-.01,3.92-.02c5.31,.74,8.35,3.16,11.83,7.12c2.85,4,2.83,6.37,2.87,11.29c0,.72,.01,1.43,.02,2.16c.02,2.37,.03,4.73,.04,7.09c0,.81,.01,1.62,.01,2.45c.02,4.27,.04,8.54,.05,12.82c.01,4.41,.04,8.82,.08,13.23c.03,3.39,.03,6.78,.04,10.18c0,1.62,.01,3.25,.03,4.87c.03,2.28,.03,4.56,.02,6.84c.01,1.29,.01,2.59,.02,3.92c-.74,5.31-3.16,8.35-7.11,11.83c-4.01,2.85-6.38,2.83-11.3,2.87c-.36,0-.36,0-2.16,.02c-2.37,.02-4.73,.03-7.09,.04c-.81,0-1.62,.01-2.45,.01c-4.27,.02-8.54,.04-12.82,.05c-4.41,.01-8.82,.04-13.23,.08c-3.39,.03-6.78,.03-10.18,.04c-1.62,0-3.25,.01-4.87,.03c-2.28,.03-4.56,.03-6.84,.02c-1.29,.01-2.59,.01-3.92,.02c-5.31-.74-8.35-3.16-11.83-7.11C-.16,85.37-.14,83-.18,78.08c0-.72-.01-1.43-.02-2.16c-.02-2.37-.03-4.73-.04-7.09c0-.81-.01-1.62-.01-2.45c-.02-4.27-.04-8.54-.05-12.82c-.01-4.41-.04-8.82-.08-13.23c-.03-3.39-.03-6.78-.04-10.18c0-1.62-.01-3.25-.03-4.87C-.48,23-.48,20.72-.47,18.44c-.01-1.29-.01-2.59-.02-3.92C.25,9.21,2.67,6.17,6.63,2.69C10.63-.16,13-.14,17.92-.18Z\" fill=\"#FCFBFB\"/><path d=\"M17.92-.18c.72,0,1.43-.01,2.16-.02c2.37-.02,4.73-.03,7.09-.04c.81,0,1.62-.01,2.45-.01c4.27-.02,8.54-.04,12.82-.05c4.41-.01,8.82-.04,13.23-.08c3.39-.03,6.78-.03,10.18-.04c1.62,0,3.25-.01,4.87-.03C73-.48,75.28-.48,77.56-.47c1.29-.01,2.59-.01,3.92-.02c5.31,.74,8.35,3.16,11.83,7.12c2.85,4,2.83,6.37,2.87,11.29c0,.72,.01,1.43,.02,2.16c.02,2.37,.03,4.73,.04,7.09c0,.81,.01,1.62,.01,2.45c.02,4.27,.04,8.54,.05,12.82c.01,4.41,.04,8.82,.08,13.23c.03,3.39,.03,6.78,.04,10.18c0,1.62,.01,3.25,.03,4.87c.03,2.28,.03,4.56,.02,6.84c.01,1.29,.01,2.59,.02,3.92c-.74,5.31-3.16,8.35-7.11,11.83c-4.01,2.85-6.38,2.83-11.3,2.87c-.36,0-.36,0-2.16,.02c-2.37,.02-4.73,.03-7.09,.04c-.81,0-1.62,.01-2.45,.01c-4.27,.02-8.54,.04-12.82,.05c-4.41,.01-8.82,.04-13.23,.08c-3.39,.03-6.78,.03-10.18,.04c-1.62,0-3.25,.01-4.87,.03c-2.28,.03-4.56,.03-6.84,.02c-1.29,.01-2.59,.01-3.92,.02c-5.31-.74-8.35-3.16-11.83-7.11C-1.17,83.95-.38,78.17-.5,71.69c-.05-1.24-.11-2.48-.16-3.75C-.8,58.99-.8,58.99,1.59,56.03C3.53,54.64,3.53,54.64,7,53c.22,.63,.44,1.26,.66,1.91c4,10.79,9.11,17.22,19.56,22.13c5.47,1.89,11.36,1.33,17.09,1.34c.65,.01,.65,.01,3.92,.07c10.87,.03,16.95-2.34,25.05-9.57c1.71-1.87,2.51-3.38,3.47-5.69C79,60,79,60,81.8,59.26c2.13-.29,4.28-.52,6.42-.68C91,58,91,58,92.93,56.32c1.51-3.27,1.05-4.85,.07-8.32c-1.14-2.9-2.45-5.7-3.81-8.5c-.17-.37-.17-.37-1.04-2.22c-1.62-3.39-3.28-6.59-5.41-9.69C81,25,81,25,81,23c-3.92-1.31-7.93-1.68-11.92-.37c-2.83,.51-4.35-.33-6.95-1.5C50.29,15.82,36.07,16.87,24,21c-.72,.37-1.43,.74-2.17,1.12c-2.59,1.25-4.14,.73-6.83-.12c-.66-.66-1.32-1.32-2-2c-3.34-.45-5.85-.72-8.79,1.12C2.75,22.35,1.37,23.67,0,25C-.62,12.34-.62,12.34,1.69,7.38C7.12,1.79,10.17-.12,17.92-.18Z\" fill=\"#FE0501\"/><path d=\"M6,53c2.09,2.09,2.72,3.48,3.81,6.19c3.92,8.95,8.54,13.69,17.41,17.85c3.24,1.12,5.97,1.28,9.39,1.37c1.25,.04,2.5,.08,3.78,.12c1.3,.03,2.59,.06,3.92,.1c1.32,.03,2.63,.07,3.98,.11c3.24,.1,6.47,.18,9.71,.26c.11,.61,.21,1.22,.32,1.85c.92,2.91,2.84,3.97,5.18,5.79c2.3,2.09,3.36,4.51,4.5,7.36c0,.66,0,1.32,0,2c-7.33,.09-14.66,.16-21.98,.21c-3.41,.02-6.81,.05-10.21,.09c-3.92,.05-7.84,.07-11.76,.09c-1.21,.02-2.43,.04-3.68,.06C13.95,96.45,9.82,96.43,5,92C-.82,85.4-.31,80.26-.44,71.69c-.04-1.24-.09-2.48-.14-3.75c-.11-8.95-.11-8.95,1.95-11.91C3.03,54.64,3.03,54.64,6,53Z\" fill=\"#FE0602\"/><path d=\"M31,80c.33,.99,.66,1.98,1,3c.39-.01,.39-.01,2.38-.08c3.58-.1,7.16-.17,10.75-.23c1.23-.04,2.47-.09,3.75-.13c10.27-.14,10.27-.14,13.87,2.76C65.41,88.49,68,91.7,68,96c-16,0-32,0-48,0c.96-4.82,1.28-5.79,4.38-9.12c.6-.67,1.21-1.33,1.83-2.01C27.79,83.22,29.38,81.6,31,80Z\" fill=\"#FEFBFB\"/><path d=\"M78,21c4.44,3.66,6.67,7.72,9.06,12.81c.33,.68,.65,1.35,.99,2.04c.65,1.36,1.31,2.72,1.95,4.08c.69,1.43,1.4,2.84,2.14,4.25c.37,.7,.73,1.4,1.11,2.12c.34,.63,.67,1.27,1.02,1.91C95.45,51.1,95,53.13,94,56c-1.92,2.53-2.92,2.97-6,4c-1.56,.07-3.13,.09-4.69,.06c-.4,0-.4,0-2.45-.02c-.61-.02-1.23-.03-1.86-.04c.14-.57,.29-1.14,.44-1.72c2.27-9.44,2.32-18.05-2.83-26.59C74.05,28.17,71.57,25.52,68,23c3.75-2.5,5.56-2.54,10-2Z\" fill=\"#FDF8F8\"/><path d=\"M30,47c.66,0,1.32,0,2,0c.58,.91,1.16,1.82,1.75,2.75C36.76,54.09,40.01,56.34,45,58c7.5,.76,14.54,.16,21-4c1.9-2.29,2.82-4.22,4-7c.66,0,1.32,0,2,0c-.19,3.93-.93,6.34-3.56,9.19c-5.98,5.39-12.5,6.44-20.4,6.22c-6.37-.86-11.84-3.71-16.16-8.47C30,51,30,51,30,47Z\" fill=\"#383838\"/><path d=\"M31,79c9,0,18,0,27,0c0,1.32,0,2.64,0,4c-4.71,1.2-9.3,1.15-14.12,1.13c-.82,0-1.63,0-2.46,.01c-.78,0-1.56-.01-2.37-.01c-.7,0-1.41,0-2.14,0C35,84,35,84,32,83c-.33-1.32-.66-2.64-1-4Z\" fill=\"#EE4642\"/><path d=\"M53.44,37.81c.97-.01,1.93-.03,2.93-.04C59,38,59,38,62,40c-.37,1.94-.37,1.94-1,4c-2.59,1.29-4.55,1.17-7.44,1.19c-.97,.01-1.93,.03-2.93,.04C48,45,48,45,45,43c.38-1.94,.38-1.94,1-4c2.59-1.29,4.55-1.17,7.44-1.19Z\" fill=\"#2A2A2A\"/><path d=\"M33.19,31.31c.6,.23,1.19,.46,1.81,.69c.25,5.63,.25,5.63-2,9c-1.32,0-2.64,0-4,0c-1.34-6.43-1.34-6.43,.19-9c1.81-1,1.81-1,4-.69Z\" fill=\"#0A0A0A\"/><path d=\"M8,28c.99,.66,1.98,1.32,3,2c-1,2-1,2-2.31,3.25C7,35,7,35,5,38.06C3,41,3,41,0,43c-.34-3.67-.37-5.47,1.75-8.55c.74-.77,1.49-1.54,2.25-2.32c.74-.79,1.49-1.57,2.25-2.37C6.83,29.18,7.41,28.6,8,28Z\" fill=\"#F3F3F3\"/><path d=\"M40,80c5.33,0,10.67,0,16,0c0,.99,0,1.98,0,3c-5.33,0-10.67,0-16,0c0-.99,0-1.98,0-3Z\" fill=\"#FA0905\"/><path d=\"M68,31c3.88,1.75,3.88,1.75,5,4c.04,2,.04,4,0,6c-2.44-.37-2.44-.37-5-1c-1.37-2.73-1.13-4.98-1-8c.33-.33,.66-.66,1-1Z\" fill=\"#323232\"/><path d=\"M31,79c9,0,18,0,27,0c0,1.32,0,2.64,0,4c-.66,0-1.32,0-2,0c0-.99,0-1.98,0-3c-7.67,0-15.33,0-23,0c-.33,.99-.66,1.98-1,3c-.33-1.32-.66-2.64-1-4Z\" fill=\"#F88A87\"/><path d=\"M82,45c.33,0,.66,0,1,0c.03,1.94,.05,3.87,.06,5.81c.01,1.08,.03,2.16,.04,3.27C83,57,83,57,82,60c-.99-.33-1.98-.66-3-1c1-4.67,2-9.33,3-14Z\" fill=\"#F6F0F0\"/><path d=\"M6,53c2.36,2.36,2.49,3.78,3,7c-5.75-1.87-5.75-1.87-8-3c1.65-1.32,3.3-2.64,5-4Z\" fill=\"#F21B17\"/><path d=\"M40,80c2.31,0,4.62,0,7,0c0,.99,0,1.98,0,3c-2.31,0-4.62,0-7,0c0-.99,0-1.98,0-3Z\" fill=\"#EF130E\"/><path d=\"M63,57c-.33,.99-.66,1.98-1,3c-2.06,.69-2.06,.69-4,1c0-.66,0-1.32,0-2c-.66-.33-1.32-.66-2-1c2.49-.69,4.38-1,7-1Z\" fill=\"#414141\"/></svg>",
 "拼多多": "<svg viewBox=\"0 0 48 48\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M0,0C16,0,32,0,48,0c0,16,0,32,0,48c-16,0-32,0-48,0C0,32,0,16,0,0Z\" fill=\"#E02F25\"/><path d=\"M35.03,7.25C38.04,8.4,40.44,10.06,43,12c1.65,4.95,1.84,9.86,1,15c-2.77,4.07-6.23,6.04-11,7c0,.66,0,1.32,0,2c-2.79,2.73-5.59,4.97-9.56,5.06C20.32,39.7,17.7,38.07,15,36c0-.66,0-1.32,0-2c-.7-.23-1.4-.45-2.12-.69C6.11,30.22,6.11,30.22,4,27c-.51-3.72-.35-7.27,0-11c.99,0,1.98,0,3,0c0,3,0,3-1,6c1.32,0,2.64,0,4,0c0-.99,0-1.98,0-3c3,1,3,1,5,2.56C17,23,17,23,20,23c0-1.65,0-3.3,0-5c.8-.25,1.61-.49,2.44-.75c.84-.41,1.69-.82,2.56-1.25c.15-.63,.3-1.26,.45-1.9c.7-2.66,1.65-3.34,3.86-4.91c.3-.22,.3-.22,1.8-1.33C33,7,33,7,35.03,7.25Z\" fill=\"#F5BFBC\"/><path d=\"M35.03,7.25C38.04,8.4,40.44,10.06,43,12c1.65,4.95,1.84,9.86,1,15c-2.77,4.07-6.23,6.04-11,7c-1.62-2.57-2.04-3.68-1.62-6.75c.2-.74,.41-1.48,.62-2.25c-.66,0-1.32,0-2,0c0,1.98,0,3.96,0,6c-1.65-.99-3.3-1.98-5-3c2.99-3.34,5.93-5.15,10-7c-.99-.66-1.98-1.32-3-2c-.99-.66-1.98-1.32-3-2c.06,.76,.12,1.53,.19,2.31C29,22,29,22,27.88,23.81C25.22,25.49,23.07,25.2,20,25c0-2.31,0-4.62,0-7c.8-.25,1.61-.49,2.44-.75c.84-.41,1.69-.82,2.56-1.25c.15-.63,.3-1.26,.45-1.9c.7-2.66,1.65-3.34,3.86-4.91c.3-.22,.3-.22,1.8-1.33C33,7,33,7,35.03,7.25Z\" fill=\"#F6C6C4\"/><path d=\"M5,15c.99,.99,1.98,1.98,3,3c-.66,1.32-1.32,2.64-2,4c1.32,0,2.64,0,4,0c0-.99,0-1.98,0-3c4.21,1.4,6.97,3.82,10,7c-1.65,0-3.3,0-5,0c0,1.32,0,2.64,0,4c1.32,.33,2.64,.66,4,1c-.33,1.32-.66,2.64-1,4c.66,.33,1.32,.66,2,1c.33-.33,.66-.66,1-1c.66,0,1.32,0,2,0c0,1.65,0,3.3,0,5c-2.97-1.12-5.33-2.22-8-4c0-.66,0-1.32,0-2c-.7-.23-1.4-.45-2.12-.69C6.13,30.23,6.13,30.23,4,27c-.56-3.72-.49-7.27,0-11c.33-.33,.66-.66,1-1Z\" fill=\"#F9DAD8\"/><path d=\"M43,15c.33,0,.66,0,1,0c1.06,10.43,1.06,10.43-1.42,14.1C39.54,31.74,36.96,33.2,33,34c-1.62-2.57-2.04-3.68-1.62-6.75c.2-.74,.41-1.48,.62-2.25c-.66,0-1.32,0-2,0c0,1.98,0,3.96,0,6c-1.65-.99-3.3-1.98-5-3c5.66-5.86,5.66-5.86,9.94-6.31c3.34,.34,4.63,1.06,7.06,3.31c.33-.99,.66-1.98,1-3c-.82-.16-.82-.16-5-1c.33-.66,.66-1.32,1-2c1.32,0,2.64,0,4,0c0-1.32,0-2.64,0-4Z\" fill=\"#FDF3F2\"/><path d=\"M14.38,7c3.59,1.37,5.78,3.42,8.62,6c-2.5,2.86-4.36,4.76-7.94,6.13C10.62,18.94,9.14,17.06,6,14c1.68-4.06,3.68-7,8.38-7Z\" fill=\"#F7CBC9\"/><path d=\"M27,11c.66,0,1.32,0,2,0c.33,.66,.66,1.32,1,2c.99,0,1.98,0,3,0c0,1.65,0,3.3,0,5c-1.32-.33-2.64-.66-4-1c.06,.76,.12,1.53,.19,2.31C29,22,29,22,27.88,23.81C25.22,25.49,23.07,25.2,20,25c0-2.31,0-4.62,0-7c.8-.25,1.61-.49,2.44-.75C25,16,25,16,25.75,13.94c.08-.64,.17-1.28,.25-1.94c.33-.33,.66-.66,1-1Z\" fill=\"#F9DEDD\"/><path d=\"M13,22c3.27,.56,4.83,1.5,7,4c-1.65,0-3.3,0-5,0c0,1.32,0,2.64,0,4c1.32,.33,2.64,.66,4,1c-.33,1.32-.66,2.64-1,4c.66,.33,1.32,.66,2,1c.33-.33,.66-.66,1-1c.66,0,1.32,0,2,0c0,1.65,0,3.3,0,5c-2.97-1.12-5.33-2.22-8-4c0-.66,0-1.32,0-2c-.66,0-1.32,0-2,0c0-1.65,0-3.3,0-5c-1.32,.33-2.64,.66-4,1c0-.66,0-1.32,0-2c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3Z\" fill=\"#F2AAA5\"/><path d=\"M28,16c2.64,.99,5.28,1.98,8,3c0,.99,0,1.98,0,3c-.55,.21-.55,.21-3.31,1.25C29.49,24.6,27.79,25.94,26,29c-1.88-.31-1.88-.31-4-1c-.66-.99-1.32-1.98-2-3c.66,0,1.32,0,2,0c.33-.99,.66-1.98,1-3c0,.99,0,1.98,0,3c.66,0,1.32,0,2,0c.33-.99,.66-1.98,1-3c.66,0,1.32,0,2,0c0-1.98,0-3.96,0-6Z\" fill=\"#E34940\"/><path d=\"M35,22c0,4,0,8,0,12c-1.32-.66-2.64-1.32-4-2c.33-2.31,.66-4.62,1-7c-.66,0-1.32,0-2,0c0,1.98,0,3.96,0,6c-1.65-.99-3.3-1.98-5-3c5.8-6,5.8-6,10-6Z\" fill=\"#FAE3E2\"/><path d=\"M23,13c1.32,.66,2.64,1.32,4,2c-.33,.5-.33,.5-2,3c0-.66,0-1.32,0-2c-.66,0-1.32,0-2,0c-.33,.66-.66,1.32-1,2c-.33,0-.66,0-1,0c0,1.98,0,3.96,0,6c-.33,.17-.33,.17-2,1c-2.36-.94-4.7-1.93-7-3c0-.99,0-1.98,0-3c1.07-.43,2.15-.87,3.25-1.31C18.16,16.45,20.56,15.05,23,13Z\" fill=\"#E34A41\"/><path d=\"M12,22c.33,.99,.66,1.98,1,3c-.66,0-1.32,0-2,0c0,.99,0,1.98,0,3c-.66,0-1.32,0-2,0c0,.66,0,1.32,0,2c1.32-.33,2.64-.66,4-1c0,1.32,0,2.64,0,4c-3.91-1.27-5.79-2.51-8-6c2.31-1.65,4.62-3.3,7-5Z\" fill=\"#FDF8F7\"/><path d=\"M25,30c.99,.33,1.98,.66,3,1c-.66,1.98-1.32,3.96-2,6c.99,0,1.98,0,3,0c0-1.65,0-3.3,0-5c1.32,.66,2.64,1.32,4,2c0,.66,0,1.32,0,2c-5.41,4-5.41,4-8,4c0-3.3,0-6.6,0-10Z\" fill=\"#FDF3F2\"/><path d=\"M15,8c3.91,1.27,5.79,2.51,8,6c-4.62,4-4.62,4-8,4c0-.99,0-1.98,0-3c1.32,0,2.64,0,4,0c0-1.32,0-2.64,0-4c-1.32,0-2.64,0-4,0c0-.99,0-1.98,0-3Z\" fill=\"#F9DAD9\"/><path d=\"M13,8c0,1.98,0,3.96,0,6c-.33-.99-.66-1.98-1-3c-.99,0-1.98,0-3,0c0,1.32,0,2.64,0,4c1.32,0,2.64,0,4,0c-.33,1.32-.66,2.64-1,4c-1.98-1.65-3.96-3.3-6-5c1.47-3.4,2.86-6,7-6Z\" fill=\"#FCF0EF\"/><path d=\"M30,25c.66,0,1.32,0,2,0c-.02,1.11-.04,2.23-.06,3.38C32,32,32,32,33,34c-.99-.33-1.98-.66-3-1c-.33,1.32-.66,2.64-1,4c-.99,0-1.98,0-3,0c.33-2.31,.66-4.62,1-7c.66,0,1.32,0,2,0c.33-1.65,.66-3.3,1-5Z\" fill=\"#EC817B\"/><path d=\"M42,15c.33,1.32,.66,2.64,1,4c-.66,.33-.66,.33-4,2c1.32,.33,2.64,.66,4,1c-.33,1.32-.66,2.64-1,4c-2.31-1.65-4.62-3.3-7-5c2.26-2.34,4.28-4.19,7-6Z\" fill=\"#FADFDE\"/><path d=\"M14,22c5,2,5,2,6,4c-1.65,0-3.3,0-5,0c0,1.32,0,2.64,0,4c.66,.17,.66,.17,4,1c-1.65,.66-3.3,1.32-5,2c0-3.67,0-7.33,0-11Z\" fill=\"#FBE7E6\"/><path d=\"M5,12c2.31,1.98,4.62,3.96,7,6c-.33,.17-.33,.17-2,1c0,.99,0,1.98,0,3c-1.32,0-2.64,0-4,0c.33-1.65,.66-3.3,1-5c-.99-.33-1.98-.66-3-1c.33-1.32,.66-2.64,1-4Z\" fill=\"#EF9691\"/><path d=\"M27,11c.66,0,1.32,0,2,0c.33,.66,.66,1.32,1,2c.99,0,1.98,0,3,0c0,1.65,0,3.3,0,5c-3.8-.54-5.47-2.2-8-5c.66-.66,1.32-1.32,2-2Z\" fill=\"#FDF7F6\"/><path d=\"M22,22c.33,.99,.66,1.98,1,3c.66,0,1.32,0,2,0c.33-.99,.66-1.98,1-3c.66,.33,1.32,.66,2,1c-.51,2.17-1,4-2,6c-1.88-.31-1.88-.31-4-1c-.66-.99-1.32-1.98-2-3c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3Z\" fill=\"#E65A52\"/><path d=\"M34,22c.33,0,.66,0,1,0c0,4,0,8,0,12c-1.32-.66-2.64-1.32-4-2c.33-1.65,.66-3.3,1-5c.66,0,1.32,0,2,0c0-1.65,0-3.3,0-5Z\" fill=\"#F5C3C0\"/><path d=\"M17,33c.33,.66,.66,1.32,1,2c.66,.33,1.32,.66,2,1c.33-.33,.66-.66,1-1c.66,0,1.32,0,2,0c0,1.65,0,3.3,0,5c-2.97-1.12-5.33-2.22-8-4c0-.66,0-1.32,0-2c.66-.33,1.32-.66,2-1Z\" fill=\"#FDF2F2\"/><path d=\"M43,15c.33,0,.66,0,1,0c0,4,0,8,0,12c-.66-.33-1.32-.66-2-1c.33-1.32,.66-2.64,1-4c-1.65-.33-3.3-.66-5-1c.33-.66,.66-1.32,1-2c1.32,0,2.64,0,4,0c0-1.32,0-2.64,0-4Z\" fill=\"#F7C9C7\"/><path d=\"M36,12c1.32,0,2.64,0,4,0c0,.99,0,1.98,0,3c.66,.33,1.32,.66,2,1c-1.32,.99-2.64,1.98-4,3c-.66-.33-1.32-.66-2-1c0-2,0-4,0-6Z\" fill=\"#F09D98\"/><path d=\"M10,19c.99,.33,1.98,.66,3,1c-1.1,2.99-1.68,3.85-4.62,5.25C7.59,25.5,6.81,25.75,6,26c0-.99,0-1.98,0-3c1.32-.33,2.64-.66,4-1c0-.99,0-1.98,0-3Z\" fill=\"#F3B0AD\"/><path d=\"M23,16c.66,.33,1.32,.66,2,1c-.33,1.32-.66,2.64-1,4c-1.32,0-2.64,0-4,0c.38-1.94,.38-1.94,1-4c.66-.33,1.32-.66,2-1Z\" fill=\"#F4BDB9\"/><path d=\"M8,28c.33,.66,.66,1.32,1,2c1.32-.33,2.64-.66,4-1c0,1.32,0,2.64,0,4c-.82-.33-.82-.33-5-2c0-.99,0-1.98,0-3Z\" fill=\"#FAE3E1\"/><path d=\"M15,26c1.65,0,3.3,0,5,0c0,.99,0,1.98,0,3c-1.65,0-3.3,0-5,0c0-.99,0-1.98,0-3Z\" fill=\"#E75B53\"/><path d=\"M36,26c1.32,.33,2.64,.66,4,1c-.33,.99-.66,1.98-1,3c-.99,0-1.98,0-3,0c0-1.32,0-2.64,0-4Z\" fill=\"#E44C43\"/><path d=\"M36,22c4.88,1.75,4.88,1.75,6,4c-.99,.33-1.98,.66-3,1c-.99-.66-1.98-1.32-3-2c0-.99,0-1.98,0-3Z\" fill=\"#F2A9A5\"/><path d=\"M22,22c.33,.99,.66,1.98,1,3c.66,.33,1.32,.66,2,1c-1.32,.33-2.64,.66-4,1c-.33-.66-.66-1.32-1-2c.66,0,1.32,0,2,0c0-.99,0-1.98,0-3Z\" fill=\"#E34941\"/><path d=\"M27,15c.33,0,.66,0,1,0c0,1.98,0,3.96,0,6c-.99,0-1.98,0-3,0c.88-4.87,.88-4.87,2-6Z\" fill=\"#F5C0BD\"/><path d=\"M18,19c-.33,.5-.33,.5-2,3c-1.32-.33-2.64-.66-4-1c0-.66,0-1.32,0-2c3.75-1.12,3.75-1.12,6,0Z\" fill=\"#E5534B\"/><path d=\"M33,13c0,1.65,0,3.3,0,5c-.99,0-1.98,0-3,0c0-1.32,0-2.64,0-4c2-1,2-1,3-1Z\" fill=\"#FBE9E8\"/><path d=\"M18,33c.83,.17,.83,.17,5,1c-.33,.17-.33,.17-2,1c0,.66,0,1.32,0,2c-2-1-2-1-3-4Z\" fill=\"#E8645D\"/><path d=\"M32,28c.66,0,1.32,0,2,0c0,1.65,0,3.3,0,5c-.99-.33-1.98-.66-3-1c.33-1.32,.66-2.64,1-4Z\" fill=\"#FBECEB\"/><path d=\"M27,26c.66,0,1.32,0,2,0c.33,1.65,.66,3.3,1,5c-1.65-.99-3.3-1.98-5-3c.66-.66,1.32-1.32,2-2Z\" fill=\"#FDF7F6\"/><path d=\"M9,11c.99,0,1.98,0,3,0c0,1.32,0,2.64,0,4c-.99,0-1.98,0-3,0c0-1.32,0-2.64,0-4Z\" fill=\"#E75F58\"/><path d=\"M16,11c.99,0,1.98,0,3,0c0,1.32,0,2.64,0,4c-.99,0-1.98,0-3,0c0-1.32,0-2.64,0-4Z\" fill=\"#E1372D\"/><path d=\"M6,19c1.32,.33,2.64,.66,4,1c0,.66,0,1.32,0,2c-1.32,0-2.64,0-4,0c0-.99,0-1.98,0-3Z\" fill=\"#E3433A\"/><path d=\"M40,26c.99,.33,1.98,.66,3,1c-1.32,1.32-2.64,2.64-4,4c.33-1.65,.66-3.3,1-5Z\" fill=\"#F9D7D5\"/><path d=\"M26,34c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c-.99,0-1.98,0-3,0c0-.99,0-1.98,0-3Z\" fill=\"#E23E34\"/><path d=\"M39,19c1.32,.66,2.64,1.32,4,2c-1.32,.33-2.64,.66-4,1c0-.99,0-1.98,0-3Z\" fill=\"#E23930\"/><path d=\"M8,17c2.06,.44,2.06,.44,4,1c-.99,.66-1.98,1.32-3,2c-.66-.66-1.32-1.32-2-2c.33-.33,.66-.66,1-1Z\" fill=\"#F2A8A4\"/><path d=\"M35,14c.99,.99,1.98,1.98,3,3c-.99,.66-1.98,1.32-3,2c0-1.65,0-3.3,0-5Z\" fill=\"#FEF8F8\"/><path d=\"M5,15c.99,.99,1.98,1.98,3,3c-.99,.66-1.98,1.32-3,2c0-1.65,0-3.3,0-5Z\" fill=\"#FEFAFA\"/><path d=\"M36,12c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c-.99,0-1.98,0-3,0c0-.99,0-1.98,0-3Z\" fill=\"#E03127\"/><path d=\"M15,8c.66,.33,.66,.33,4,2c-1.32,.33-2.64,.66-4,1c0-.99,0-1.98,0-3Z\" fill=\"#FCF1F1\"/><path d=\"M41,22c.66,0,1.32,0,2,0c-.33,1.32-.66,2.64-1,4c-.66-.99-1.32-1.98-2-3c.33-.33,.66-.66,1-1Z\" fill=\"#FEFEFE\"/><path d=\"M42,15c.33,1.32,.66,2.64,1,4c-.99-.33-1.98-.66-3-1c.66-.99,1.32-1.98,2-3Z\" fill=\"#FEFCFC\"/><path d=\"M24,14c.99,.33,1.98,.66,3,1c-.33,.5-.33,.5-2,3c0-.66,0-1.32,0-2c-.66-.33-1.32-.66-2-1c.33-.33,.66-.66,1-1Z\" fill=\"#E1382E\"/><path d=\"M20,11c.99,.99,1.98,1.98,3,3c-.99,.33-1.98,.66-3,1c0-1.32,0-2.64,0-4Z\" fill=\"#FDF3F2\"/><path d=\"M10,19c.99,.33,1.98,.66,3,1c-.33,.66-.66,1.32-1,2c-.66,0-1.32,0-2,0c0-.99,0-1.98,0-3Z\" fill=\"#FCECEB\"/></svg>",
 "脉脉": "<svg viewBox=\"0 0 64 64\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M19.34-.43c.5-.01,.5-.01,3.03-.02c2.11-.01,4.22,0,6.33,0c3.22,.01,6.44-.02,9.67-.05c2.05,0,4.1,0,6.16,0c.48,0,.48,0,2.91-.03C53.1-.47,56.61,.05,61,4c3.97,4.52,3.45,9.63,3.43,15.34c.01,1,.01,2,.02,3.03c.01,2.11,0,4.22,0,6.33c-.01,3.22,.02,6.44,.05,9.67c0,2.05,0,4.1,0,6.16c.01,.96,.02,1.92,.03,2.91C64.47,53.1,63.95,56.61,60,61c-4.52,3.97-9.63,3.45-15.34,3.43c-.5,.01-.5,.01-3.03,.02c-2.11,.01-4.22,0-6.33,0c-3.22-.01-6.44,.02-9.67,.05c-2.05,0-4.1,0-6.16,0c-.96,.01-1.92,.02-2.91,.03C10.9,64.47,7.39,63.95,3,60C-.97,55.48-.45,50.37-.43,44.66c-.01-1-.01-2-.02-3.03c-.01-2.11,0-4.22,0-6.33c.01-3.22-.02-6.44-.05-9.67c0-2.05,0-4.1,0-6.16c-.01-.96-.02-1.92-.03-2.91C-.47,10.9,.05,7.39,4,3C8.52-.97,13.63-.45,19.34-.43Z\" fill=\"#0253FE\"/><path d=\"M12,11c4.33,0,8.67,0,13,0c1,1,1,1,1.1,3.94c-.01,1.2-.03,2.39-.04,3.62c-.01,1.2-.02,2.4-.02,3.63c-.02,.93-.03,1.86-.04,2.81c3.3,0,6.6,0,10,0c.98,3.91,.99,5.01,.04,8.7c-.23,.88-.45,1.76-.68,2.66c-.24,.91-.49,1.83-.73,2.77c-.24,.91-.47,1.83-.72,2.78C32.17,48.66,32.17,48.66,31,51c-1.32,0-2.64,0-4,0c-.33,.66-.66,1.32-1,2c-1.65,0-3.3,0-5,0c0-4,0-8,0-12c-1.65,0-3.3,0-5,0c0,4,0,8,0,12c-1.32,0-2.64,0-4,0c0-14,0-28,0-42Z\" fill=\"#FCFDFF\"/><path d=\"M30,18c4,0,8,0,12,0c0,2.97,0,5.94,0,9c.45-.42,.45-.42,2.75-2.56c2.92-2.47,2.92-2.47,5.63-2.25c.53,.27,1.07,.53,1.62,.81c-1.39,3.37-2.98,4.99-6,7c1.68,5.48,4.15,10.26,6.86,15.29C54,48,54,48,53,51c-.99,0-1.98,0-3,0c-2.33-4.67-4.67-9.33-7-14c-.33,5.33-.67,10.67-1,16c-1.32,0-2.64,0-4,0c0-10,0-20,0-30c-2.64,0-5.28,0-8,0c0-1.65,0-3.3,0-5Z\" fill=\"#EAF1FF\"/><path d=\"M25,12c.33,0,.66,0,1,0c0,4.33,0,8.67,0,13c3.3,0,6.6,0,10,0c.98,3.91,.99,5.01,.04,8.7c-.23,.88-.45,1.76-.68,2.66c-.24,.91-.49,1.83-.73,2.77c-.24,.91-.47,1.83-.72,2.78C32.17,48.66,32.17,48.66,31,51c-1.32,0-2.64,0-4,0c-.66,.66-1.32,1.32-2,2c0-13.67,0-27.33,0-41Z\" fill=\"#115DFF\"/><path d=\"M28,26c2.97,0,5.94,0,9,0c-1.33,8.55-3.51,16.72-6,25c-1.32,0-2.64,0-4,0c1.52-7.04,3.23-14.02,5-21c-1.32,0-2.64,0-4,0c0-1.32,0-2.64,0-4Z\" fill=\"#F5F8FF\"/><path d=\"M33,11c4.67,0,9.33,0,14,0c.33,1.32,.66,2.64,1,4c-5,0-10,0-15,0c0-1.32,0-2.64,0-4Z\" fill=\"#F2A014\"/><path d=\"M16,28c1.65,0,3.3,0,5,0c0,2.97,0,5.94,0,9c-1.65,0-3.3,0-5,0c0-2.97,0-5.94,0-9Z\" fill=\"#0D5AFF\"/><path d=\"M16,15c1.65,0,3.3,0,5,0c0,2.97,0,5.94,0,9c-1.65,0-3.3,0-5,0c0-2.97,0-5.94,0-9Z\" fill=\"#0A58FF\"/></svg>",
 "虎扑": "<svg viewBox=\"0 0 32 32\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M0,0C10.67,0,21.33,0,32,0c0,10.67,0,21.33,0,32c-10.67,0-21.33,0-32,0C0,21.33,0,10.67,0,0Z\" fill=\"#C70605\"/><path d=\"M10,5c.99,.17,.99,.17,6,1c0,.66,0,1.32,0,2c.66,0,1.32,0,2,0c0,1.65,0,3.3,0,5c-.66,0-1.32,0-2,0c-.33-.33-.66-.66-1-1c0,1.98,0,3.96,0,6c-1.65,.33-3.3,.66-5,1c0-.99,0-1.98,0-3c-.99,0-1.98,0-3,0c.02,1.09,.04,2.19,.06,3.31C7,23,7,23,6,26c-.66,0-1.32,0-2,0C4,20.33,4,14.67,4,9c1.98,0,3.96,0,6,0c0-1.32,0-2.64,0-4Z\" fill=\"#FAEAEA\"/><path d=\"M20,10c.66,0,1.32,0,2,0c0,1.32,0,2.64,0,4c.66,0,1.32,0,2,0c0,.66,0,1.32,0,2c-.66,0-1.32,0-2,0c0,.99,0,1.98,0,3c.66,0,1.32,0,2,0c-.66,2.64-1.32,5.28-2,8c-.99,0-1.98,0-3,0c-.33-.66-.66-1.32-1-2c-1.65,.66-3.3,1.32-5,2c0-1.32,0-2.64,0-4c-.66,0-1.32,0-2,0c0,1.32,0,2.64,0,4c-.99,0-1.98,0-3,0c0-1.98,0-3.96,0-6c1.15-.16,1.15-.16,7-1c0,.66,0,1.32,0,2c1.32-.33,2.64-.66,4-1c0-.99,0-1.98,0-3c-.99,0-1.98,0-3,0c0-.99,0-1.98,0-3c1.32,0,2.64,0,4,0c0-1.65,0-3.3,0-5Z\" fill=\"#F9E5E5\"/><path d=\"M18,8c.33,0,.66,0,1,0c.33,2.31,.66,4.62,1,7c-1.32,0-2.64,0-4,0c0,.99,0,1.98,0,3c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c-1.32,.33-2.64,.66-4,1c0-.66,0-1.32,0-2c-2.31,.33-4.62,.66-7,1c0,1.98,0,3.96,0,6c-.66-.33-1.32-.66-2-1c.33-3.33,.67-6.67,1-10c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c1.65-.33,3.3-.66,5-1c0-.66,0-1.32,0-2c-.99-.33-1.98-.66-3-1c.99,0,1.98,0,3,0c0-.99,0-1.98,0-3c-.66-.33-1.32-.66-2-1c.99,0,1.98,0,3,0c0,.66,0,1.32,0,2c.66,0,1.32,0,2,0c0-1.65,0-3.3,0-5Z\" fill=\"#CF2B2A\"/><path d=\"M23,6c.99,0,1.98,0,3,0c1.18,3.67,1.07,7.17,1,11c.99,.33,1.98,.66,3,1c-.33,.99-.66,1.98-1,3c-.33,0-.66,0-1,0c-.33,1.65-.66,3.3-1,5c-.66,0-1.32,0-2,0c0-5.67,0-11.33,0-17c-.66,0-1.32,0-2,0c0-.99,0-1.98,0-3Z\" fill=\"#FDF7F7\"/><path d=\"M21,6c.66,0,1.32,0,2,0c0,.99,0,1.98,0,3c.66,0,1.32,0,2,0c0,5.67,0,11.33,0,17c-.66-1.32-1.32-2.64-2-4c.33-.99,.66-1.98,1-3c-.66,0-1.32,0-2,0c0-.99,0-1.98,0-3c.66,0,1.32,0,2,0c0-.66,0-1.32,0-2c-.66,0-1.32,0-2,0c0-1.32,0-2.64,0-4c-.66,0-1.32,0-2,0c.33-1.32,.66-2.64,1-4Z\" fill=\"#D33E3D\"/><path d=\"M7,16c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c1.65-.33,3.3-.66,5-1c0,.66,0,1.32,0,2c-2.31,.33-4.62,.66-7,1c0,1.98,0,3.96,0,6c-.66-.33-1.32-.66-2-1c.33-3.33,.67-6.67,1-10Z\" fill=\"#D4403F\"/><path d=\"M20,10c.66,0,1.32,0,2,0c0,1.32,0,2.64,0,4c.66,0,1.32,0,2,0c0,.66,0,1.32,0,2c-.66,0-1.32,0-2,0c.33,1.32,.66,2.64,1,4c-.99,0-1.98,0-3,0c0-.99,0-1.98,0-3c-.66-.33-1.32-.66-2-1c.66-1.98,1.32-3.96,2-6Z\" fill=\"#FDF7F7\"/><path d=\"M21,6c.66,0,1.32,0,2,0c0,.99,0,1.98,0,3c.66,.33,1.32,.66,2,1c-.66,0-1.32,0-2,0c-.33,1.32-.66,2.64-1,4c0-1.32,0-2.64,0-4c-.66,0-1.32,0-2,0c.33-1.32,.66-2.64,1-4Z\" fill=\"#DE6F6E\"/><path d=\"M8,21c.49,.33,.49,.33,3,2c0,1.32,0,2.64,0,4c-.99,0-1.98,0-3,0c0-1.98,0-3.96,0-6Z\" fill=\"#F2C7C7\"/><path d=\"M16,18c.99,0,1.98,0,3,0c0,.99,0,1.98,0,3c-.99,.33-1.98,.66-3,1c0-1.32,0-2.64,0-4Z\" fill=\"#C70706\"/><path d=\"M23,6c.99,0,1.98,0,3,0c-.33,1.32-.66,2.64-1,4c-.66-.33-1.32-.66-2-1c0-.99,0-1.98,0-3Z\" fill=\"#F1C3C3\"/></svg>",
 "西瓜视频": "<svg viewBox=\"0 0 32 32\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M21,1c4.37,2.19,7.44,4.83,10,9c1.3,5.27,1.31,9.16-.86,14.17c-2.86,4.59-6.75,6.51-11.89,7.71C15,32,15,32,12,31c-.96-1.74-.96-1.74-1.81-3.87C8.28,22.99,6.33,21.63,2,20c-1-1-1-1-1.31-4.69C.76,10.85,2.05,8.42,5,5C9.93,.54,14.61-.03,21,1Z\" fill=\"#FA5252\"/><path d=\"M12,11c6.63,.75,6.63,.75,10,3c-.25,2.38-.25,2.38-1,5c-3.17,2.37-4.8,2-9,2c0-3.3,0-6.6,0-10Z\" fill=\"#FEF5F5\"/></svg>",
 "央视频": "<svg viewBox=\"0 0 48 48\" shape-rendering=\"geometricPrecision\" version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M0,0C16,0,32,0,48,0c0,16,0,32,0,48c-16,0-32,0-48,0C0,32,0,16,0,0Z\" fill=\"#FEFBFB\"/><path d=\"M24,7.88C27,8,27,8,28,9c.04,2,.04,4,0,6c-2.31,.66-4.62,1.32-7,2c0,1.98,0,3.96,0,6c2.31,.66,4.62,1.32,7,2c.04,2,.04,4,0,6c-1,1-1,1-4.56,1.06c-1.14-.02-2.27-.04-3.44-.06c.02,1.13,.04,2.27,.06,3.44C20,39,20,39,19,40c-2,.04-4,.04-6,0c-.33-2.31-.66-4.62-1-7c2.31-.66,4.62-1.32,7-2c.33-2.31,.66-4.62,1-7c-.57,.01-.57,.01-3.44,.06C13,24,13,24,12,23c-.12-3-.12-3,0-6c1-1,1-1,4.56-1.06c1.14,.02,2.27,.04,3.44,.06c-.02-1.13-.04-2.27-.06-3.44c.08-4.52,.08-4.52,4.06-4.68Z\" fill=\"#C83933\"/><path d=\"M32.06,15.94c.49,.01,.49,.01,2.94,.06c.19,1.11,.37,2.23,.56,3.38c.48,1.19,.95,2.39,1.44,3.62c3.63,1.44,3.63,1.44,7,2c.04,2,.04,4,0,6c-1,1-1,1-4.56,1.06c-1.14-.02-2.27-.04-3.44-.06c.02,.95,.04,1.9,.06,2.88C36,38,36,38,35,40c-1.98,0-3.96,0-6,0c-.33-2.31-.66-4.62-1-7c2.31-.66,4.62-1.32,7-2c0-1.98,0-3.96,0-6c-2.31-.66-4.62-1.32-7-2c-.04-2-.04-4,0-6c1-1,1-1,4.06-1.06Z\" fill=\"#C83731\"/><path d=\"M32.56,31.94c1.14,.02,2.27,.04,3.44,.06c.13,5.75,.13,5.75-1,8c-1.98,0-3.96,0-6,0c-.38-2.33-.71-4.66-1-7c1-1,1-1,4.56-1.06Z\" fill=\"#C52E28\"/><path d=\"M5,24c2.31,0,4.62,0,7,0c.04,2.33,.04,4.67,0,7c-1,1-1,1-4.06,1.06C6.97,32.04,6,32.02,5,32c0-2.64,0-5.28,0-8Z\" fill=\"#C7352E\"/><path d=\"M20,24c2.33-.04,4.67-.04,7,0c1,1,1,1,1.06,4.06C28.04,29.03,28.02,30,28,31c-2.31,0-4.62,0-7,0c-.33-2.31-.66-4.62-1-7Z\" fill=\"#C52C26\"/><path d=\"M32.06,15.94c.49,.01,.49,.01,2.94,.06c0,2.31,0,4.62,0,7c-2.31,0-4.62,0-7,0c-.04-2-.04-4,0-6c1-1,1-1,4.06-1.06Z\" fill=\"#C42C25\"/><path d=\"M21,8c2-.04,4-.04,6,0c1,1,1,1,1.06,4.06C28.04,13.03,28.02,14,28,15c-2.31,0-4.62,0-7,0c0-2.31,0-4.62,0-7Z\" fill=\"#C52F28\"/><path d=\"M35,17c.33,0,.66,0,1,0c.33,2.31,.66,4.62,1,7c-2.86,1.43-4.93,.6-8,0c0-.33,0-.66,0-1c1.98,0,3.96,0,6,0c0-1.98,0-3.96,0-6Z\" fill=\"#D0554F\"/></svg>"
}


# 没有采用官方图标的新闻媒体，统一显示纯文字。
TEXT_ONLY_MEDIA = {"新浪网", "新浪", "sina", "新浪财经", "新浪新闻"}


def normalize_platform_marks(platforms):
    out = []
    for item in platforms or []:
        item = dict(item)
        keys = [str(k) for k in (item.get("keys") or [])]
        if any(k.lower() in TEXT_ONLY_MEDIA for k in keys):
            continue
        svg = str(item.get("svg") or "")
        if keys and keys[0] in OFFICIAL_REPLACEMENT_MARKS:
            svg = OFFICIAL_REPLACEMENT_MARKS[keys[0]]
        if keys and keys[0] in VECTOR_PLATFORM_MARKS and "<image" in svg:
            svg = VECTOR_PLATFORM_MARKS[keys[0]]
        if "threads" in [k.lower() for k in keys] and 'viewBox="0 0 24 24"' in svg:
            svg = svg.replace('viewBox="0 0 24 24"', 'viewBox="0 2.32 24 24"', 1)
        if any(k in keys for k in ("淘宝", "taobao")) and 'viewBox="0 0 24 24"' in svg:
            svg = svg.replace('viewBox="0 0 24 24"', 'viewBox="0 1 24 24"', 1)
        if any(k in keys for k in ("贴吧", "tieba", "百度贴吧")) and 'viewBox="0 0 24 24"' in svg:
            svg = svg.replace('viewBox="0 0 24 24"', 'viewBox="0 0.5 24 24"', 1)
        if "小红书" in keys and "mark-xhs" in svg:
            m = re.search(r'<path[^>]*\sd="([^"]+)"', svg)
            if m:
                svg = (
                    '<svg class="mark-xhs mark-wordmark" viewBox="0 7.714 24 8.574" shape-rendering="geometricPrecision" '
                    'aria-hidden="true" focusable="false"><path fill="#FF2442" d="' + m.group(1) + '"/></svg>'
                )
        if "<svg" in svg:
            if "viewBox=" not in svg:
                svg = svg.replace("<svg", '<svg viewBox="0 0 24 24"', 1)
            if "shape-rendering=" not in svg:
                svg = svg.replace("<svg", '<svg shape-rendering="geometricPrecision"', 1)
            svg = re.sub(
                r'\s(?:width|height)="\d+"',
                "",
                re.match(r"<svg[^>]*>", svg).group(0),
            ) + svg[len(re.match(r"<svg[^>]*>", svg).group(0)):]
        item["svg"] = svg
        out.append(item)
    return out


def ensure_missing_platform_marks(platforms):
    platforms = list(platforms or [])
    existing = set()
    for item in platforms:
        for key in item.get("keys") or []:
            existing.add(str(key).lower())
    for extra in missing_platform_marks():
        if any(str(key).lower() in existing for key in extra["keys"]):
            continue
        platforms.append(extra)
        for key in extra["keys"]:
            existing.add(str(key).lower())
    return platforms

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
        # 境外样本出现时间（仅用于出现跨度；公开发现时间改看 discoveredAt）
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
    """Return (display, uncertain).

    公开「发现时间」一律用巡查发现/首次入库时间（raw.discoveredAt），
    不再用境外入口帖的出现时间。overseas discovery_times 仍供出现跨度文案使用。
    """
    t = parse_dt(clue.get("discoveredAt") or "")
    if t:
        uncertain = t[3] is None
        return fmt_tuple(t), uncertain
    # fallback: earliest overseas sample appearance (legacy raw only)
    if times:
        t = times[0]
        uncertain = t[3] is None
        return fmt_tuple(t), uncertain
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


# 2026-12-18: 39 domestic clues published under RAD ids are renumbered DOM-48..DOM-86.
# Only these old ids may disappear, and only when the replacement DOM id is present.
DOMESTIC_ID_RENAMES = {
    "RAD-565": "DOM-48",
    "RAD-566": "DOM-49",
    "RAD-567": "DOM-50",
    "RAD-568": "DOM-51",
    "RAD-569": "DOM-52",
    "RAD-570": "DOM-53",
    "RAD-571": "DOM-54",
    "RAD-572": "DOM-55",
    "RAD-573": "DOM-56",
    "RAD-574": "DOM-57",
    "RAD-575": "DOM-58",
    "RAD-576": "DOM-59",
    "RAD-577": "DOM-60",
    "RAD-578": "DOM-61",
    "RAD-579": "DOM-62",
    "RAD-580": "DOM-63",
    "RAD-581": "DOM-64",
    "RAD-582": "DOM-65",
    "RAD-585": "DOM-66",
    "RAD-586": "DOM-67",
    "RAD-587": "DOM-68",
    "RAD-588": "DOM-69",
    "RAD-589": "DOM-70",
    "RAD-590": "DOM-71",
    "RAD-591": "DOM-72",
    "RAD-592": "DOM-73",
    "RAD-593": "DOM-74",
    "RAD-594": "DOM-75",
    "RAD-595": "DOM-76",
    "RAD-596": "DOM-77",
    "RAD-597": "DOM-78",
    "RAD-598": "DOM-79",
    "RAD-599": "DOM-80",
    "RAD-608": "DOM-81",
    "RAD-609": "DOM-82",
    "RAD-610": "DOM-83",
    "RAD-611": "DOM-84",
    "RAD-612": "DOM-85",
    "RAD-614": "DOM-86",
}


# 2026-12-26: 双模块 27 条由 DOM-/RAD- 重编为 IR-/OS-。旧号只在新号已存在时视为同一条线索。
MODULE_ID_RENAMES = {
    "DOM-176": "IR-001",
    "DOM-177": "IR-002",
    "DOM-185": "IR-003",
    "RAD-631": "IR-004",
    "DOM-186": "IR-005",
    "DOM-187": "IR-006",
    "DOM-188": "IR-007",
    "DOM-189": "IR-008",
    "RAD-637": "IR-009",
    "RAD-638": "IR-010",
    "DOM-190": "IR-011",
    "DOM-191": "IR-012",
    "DOM-192": "IR-013",
    "DOM-193": "IR-014",
    "DOM-194": "IR-015",
    "DOM-195": "IR-016",
    "DOM-196": "IR-017",
    "RAD-590": "OS-001",
    "RAD-619": "OS-002",
    "RAD-624": "OS-003",
    "RAD-625": "OS-004",
    "RAD-632": "OS-005",
    "RAD-633": "OS-006",
    "RAD-634": "OS-007",
    "RAD-635": "OS-008",
    "RAD-636": "OS-009",
    "RAD-639": "OS-010",
}


def renamed_current_id(cid: str, by_id: dict) -> str | None:
    """Return the current id for a previously published id, preferring the IR/OS remap."""
    mapped = MODULE_ID_RENAMES.get(cid)
    if mapped and mapped in by_id:
        return mapped
    mapped = DOMESTIC_ID_RENAMES.get(cid)
    if mapped and mapped in by_id:
        return mapped
    return None


def previous_record(previous: dict, cid: str) -> dict:
    """Published record for a clue, following a renumber back to its old id."""
    if cid in previous:
        return previous[cid]
    for old, new in MODULE_ID_RENAMES.items():
        if new == cid and old in previous:
            return previous[old]
    for old, new in DOMESTIC_ID_RENAMES.items():
        if new == cid and old in previous:
            return previous[old]
    return {}


def assert_ledger_extends(previous: dict, clues: list[dict]) -> None:
    """Never publish a site that drops an existing clue or a picture still on disk."""
    by_id = {c["id"]: c for c in clues}
    missing_ids = []
    for cid in sorted(set(previous) - set(by_id)):
        if renamed_current_id(cid, by_id):
            continue
        missing_ids.append(cid)
    if missing_ids:
        raise SystemExit("拒绝删除已发布线索: " + ", ".join(missing_ids))
    if previous:
        def num(cid: str) -> int:
            m = re.search(r"(\d+)", cid or "")
            return int(m.group(1)) if m else 0
        mapped_previous = [MODULE_ID_RENAMES.get(i, i) for i in previous]
        if max(num(c["id"]) for c in clues) < max(num(i) for i in mapped_previous):
            raise SystemExit("拒绝回退线索编号")
    for cid, prev in previous.items():
        current = by_id.get(cid)
        if current is None:
            current = by_id[renamed_current_id(cid, by_id)]
        have = set(current.get("images") or [])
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
    "list-placeholder.png",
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
    "隐私开盒·PII",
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
    "不婚不育",
    "反婚反育",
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


RISK_POINT_HEAT_RE = re.compile(
    r"\d[\d.,]*\s*[万千]?\s*(?:个|条|次|人)?\s*\+?\s*"
    r"(?:赞|点赞|评论|条评|评(?![论估价测分])|回答|答(?![案复])|关注|阅读|浏览|播放|转发|收藏|粉|人付款|付款)"
    r"|(?:万赞|千赞|点赞数|评论数|阅读量|浏览量|播放量|转发量|收藏量|付款人数|万粉|千粉)"
    r"|热搜(?:榜)?第?\s*\d+"
    r"|(?:热度|指数)\s*(?:超|达|破)?\s*\d"
    r"|\d[\d.,]*\s*[万千]?\s*(?:热度|指数)"
)
RISK_POINT_TITLE_OVERLAP = 0.80


def _rp_norm(text: str) -> str:
    return re.sub(r"[\W_]+", "", text or "")


def _rp_bigrams(text: str) -> set[str]:
    return {text[i : i + 2] for i in range(len(text) - 1)} if len(text) > 1 else {text}


def warn_risk_points(clues: list[dict]) -> int:
    """Soft checks for the single risk point: title overlap and heat numbers.

    Warnings go to stderr and never stop the build.
    """
    warned = 0
    for clue in clues:
        cid = clue.get("id", "")
        title = clue.get("title") or ""
        for point in clue.get("riskPoints") or []:
            heat = RISK_POINT_HEAT_RE.search(point)
            if heat:
                warned += 1
                print(
                    f"warning: riskPoints for {cid} contains heat figure {heat.group()!r}: {point}",
                    file=sys.stderr,
                )
            a, b = _rp_norm(point), _rp_norm(title)
            if not a or not b:
                continue
            ga = _rp_bigrams(a)
            ratio = len(ga & _rp_bigrams(b)) / len(ga)
            contained = (len(a) >= 6 and a in b) or (len(b) >= 6 and b in a)
            if contained or ratio >= RISK_POINT_TITLE_OVERLAP:
                warned += 1
                why = "substring" if contained else f"bigram overlap {ratio:.2f} >= {RISK_POINT_TITLE_OVERLAP:.2f}"
                print(
                    f"warning: riskPoints for {cid} closely overlaps title ({why}): "
                    f"title={title!r} point={point!r}",
                    file=sys.stderr,
                )
    print(f"riskPoints soft checks: {warned} warning(s) across {len(clues)} clues", file=sys.stderr)
    return warned


def load_risk_tags() -> tuple[dict[str, list[str]], dict[str, list[str]], dict]:
    """Public fields: domainTags (0–n locked names) and riskPoints."""
    data = json.loads(RISK_TAGS.read_text(encoding="utf-8"))
    if data.get("field") != "domainTags":
        raise SystemExit("risk-tags.json field must be domainTags")
    if list(data.get("values") or []) != DOMAIN_TAGS:
        raise SystemExit("risk-tags.json values must match the locked 21 names in order")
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
        if len(points) != 1:
            raise SystemExit(
                f"riskPoints must be exactly 1 for {cid} (got {len(points)}); "
                "每条线索的风险点须严格固定为 1 条"
            )
        if len(points[0]) > 30:
            raise SystemExit(
                f"riskPoints for {cid} exceeds 30 characters (got {len(points[0])}): {points[0]} "
                "风险点不得超过 30 字"
            )
        out_tags[cid] = cleaned
        out_points[cid] = points
    return out_tags, out_points, data


# 口径：境外回查线索的【平台】(sourcePlatform) = 境外发现平台；【回查平台】(reviewPlatforms) = 境内待回查平台。
OVERSEAS_PLATFORM_HOSTS: dict[str, tuple[str, ...]] = {
    "X": ("x.com", "twitter.com"),
    "Reddit": ("reddit.com", "redd.it", "safereddit.com"),
    "Threads": ("threads.net", "threads.com"),
    "Telegram": ("t.me", "telegram.me", "telegram.org"),
    "YouTube": ("youtube.com", "youtu.be"),
    "Facebook": ("facebook.com", "fb.com", "fb.watch"),
    "Instagram": ("instagram.com",),
    "Discord": ("discord.com", "discord.gg"),
}


def overseas_platform_for_url(url: str) -> str | None:
    """Map an overseas post URL host to its platform name, or None if unknown."""
    try:
        host = (urlparse(str(url or "").strip()).hostname or "").lower().rstrip(".")
    except ValueError:
        return None
    if not host:
        return None
    for name, hosts in OVERSEAS_PLATFORM_HOSTS.items():
        for h in hosts:
            if host == h or host.endswith("." + h):
                return name
    return None


def assert_overseas_source_platforms(raw_clues: list[dict]) -> None:
    """校验 A：境外回查线索（path != domestic）的 sourcePlatform 必须是合法境外平台，且与原帖链接域名一致。"""
    problems: list[str] = []
    for raw in raw_clues:
        cid_text = str(raw.get("id") or "")
        module = resolve_clue_module(raw)
        overseas_numbered = module == MODULE_OVERSEAS or cid_text.upper().startswith("OS-")
        legacy_outbound = (
            normalize_ledger_path(raw.get("path")) != "domestic"
            and module != MODULE_RISK_MAIN
            and not cid_text.upper().startswith("IR-")
        )
        if not overseas_numbered and not legacy_outbound:
            continue
        cid = raw.get("id")
        sp = str(raw.get("sourcePlatform") or "").strip()
        links = raw.get("links") or []
        url = str((links[0] or {}).get("href") or "").strip() if links else ""
        if sp not in OVERSEAS_PLATFORM_HOSTS:
            problems.append(
                f"{cid}: sourcePlatform={sp!r} 不是合法境外平台（不得为境内平台或「待核」）；原帖 {url or '(无链接)'}"
            )
            continue
        if not url:
            problems.append(f"{cid}: sourcePlatform={sp!r} 但缺少原帖链接，无法核对境外平台")
            continue
        expected = overseas_platform_for_url(url)
        if expected is None:
            problems.append(f"{cid}: sourcePlatform={sp!r}，原帖链接域名不是已知境外平台：{url}")
        elif expected != sp:
            problems.append(f"{cid}: sourcePlatform={sp!r} 与原帖链接域名不符（应为 {expected}）：{url}")
    if problems:
        raise SystemExit(
            "境外线索【平台】字段校验失败（【平台】须为境外发现平台，并与原帖链接域名一致）：\n  "
            + "\n  ".join(problems)
        )


def domestic_id_redirect_map(template_text: str) -> dict[str, str]:
    m = re.search(r"const\s+DOMESTIC_ID_REDIRECT\s*=\s*\{(.*?)\}\s*;", template_text, re.S)
    if not m:
        raise SystemExit("src/template.html 中未找到 DOMESTIC_ID_REDIRECT 映射表")
    body = re.sub(r"//[^\n]*", "", m.group(1))
    pairs = re.findall(r'''["']([^"']+)["']\s*:\s*["']([^"']+)["']''', body)
    return dict(pairs)


def assert_no_redirect_collision(raw_clues: list[dict], template_text: str) -> None:
    """校验 B：DOMESTIC_ID_REDIRECT 的旧号键不得与当前任何活跃线索 id 重合。"""
    redirect = domestic_id_redirect_map(template_text)
    active = {str(c.get("id")) for c in raw_clues}
    clash = sorted(k for k in redirect if k in active)
    if clash:
        detail = ", ".join(f"{k}->{redirect[k]}" for k in clash)
        raise SystemExit(
            f"DOMESTIC_ID_REDIRECT 与活跃线索编号撞号 {len(clash)} 个：{detail}"
        )


def read_site_version() -> str:
    """读取仓库根目录 VERSION（语义化版本号，如 2.0.0），供公开站页脚显示。"""
    try:
        text = VERSION_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        raise SystemExit("未找到仓库根目录 VERSION 文件")
    if not re.fullmatch(r"\d+\.\d+\.\d+", text):
        raise SystemExit(f"VERSION 格式应为 主版本.次版本.修订号，当前为 {text!r}")
    return text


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


def _short_hash(obj) -> str:
    raw = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def _extract_js_array_literal(text: str, var_name: str) -> str:
    marker = f"const {var_name} ="
    pos = text.find(marker)
    if pos < 0:
        return "[]"
    start = text.find("[", pos + len(marker))
    if start < 0:
        return "[]"
    depth = 0
    in_str = None
    esc = False
    for idx in range(start, len(text)):
        ch = text[idx]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == in_str:
                in_str = None
        else:
            if ch in ('"', "'", "`"):
                in_str = ch
            elif ch == "[":
                depth += 1
            elif ch == "]":
                depth -= 1
                if depth == 0:
                    return text[start:idx + 1]
    return "[]"


def _highest_prefixed_id(items: list, prefix: str) -> str:
    best_num = -1
    best_id = ""
    pat = re.compile(rf"^{re.escape(prefix)}-(\d+)$", re.I)
    for it in items:
        cid = str((it or {}).get("id") or "").strip()
        m = pat.match(cid)
        if m:
            n = int(m.group(1))
            if n > best_num:
                best_num = n
                best_id = cid
    if best_id:
        return best_id
    return str((items[0] or {}).get("id") or "").strip() if items else ""


def compute_module_fingerprints(
    public_clues: list,
    storm_eye: dict | None,
    impersonation: list | None,
    template_text: str,
) -> dict:
    risk_main_items = [c for c in public_clues if c.get("module") == MODULE_RISK_MAIN]
    overseas_items = [c for c in public_clues if c.get("module") == MODULE_OVERSEAS]
    se_items = list((storm_eye or {}).get("items") or [])
    imp_items = list(impersonation or [])

    topics_lit = _extract_js_array_literal(template_text, "TOPICS")
    try:
        topics_data = json.loads(topics_lit)
    except Exception:
        topics_data = []
    topics_feed_count = sum(len((t or {}).get("feeds") or []) for t in topics_data)

    industry_lit = _extract_js_array_literal(template_text, "INDUSTRY_ITEMS")
    industry_titles = re.findall(r'\btitle\s*:\s*"((?:\\.|[^"\\])*)"', industry_lit)
    industry_norm = re.sub(r"\s+", " ", industry_lit).strip()

    return {
        "risk_main": {
            "count": len(risk_main_items),
            "latestId": risk_main_items[0]["id"] if risk_main_items else "",
            "hash": _short_hash(risk_main_items),
        },
        "overseas": {
            "count": len(overseas_items),
            "latestId": overseas_items[0]["id"] if overseas_items else "",
            "hash": _short_hash(overseas_items),
        },
        "storm_eye": {
            "count": len(se_items),
            "latestId": _highest_prefixed_id(se_items, "WB"),
            "hash": _short_hash(se_items),
        },
        "impersonation": {
            "count": len(imp_items),
            "latestId": _highest_prefixed_id(imp_items, "IMP"),
            "hash": _short_hash(imp_items),
        },
        "topics": {
            "count": topics_feed_count,
            "latestId": "",
            "hash": _short_hash(topics_data if topics_data else topics_lit),
        },
        "industry": {
            "count": len(industry_titles),
            "latestId": "",
            "hash": _short_hash(industry_norm),
        },
    }


def main():
    raw_data = json.loads(RAW.read_text(encoding="utf-8"))
    raw_clues = raw_data["clues"]
    meta_in = raw_data["meta"]
    assert_overseas_source_platforms(raw_clues)
    assert_no_redirect_collision(raw_clues, TEMPLATE.read_text(encoding="utf-8"))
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
        prev_keys = (previous_record(previous, raw["id"]) or {}).get("images") or []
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
            if nums:
                n = max(nums) + 1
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
            previous_record(previous, raw["id"]) or {},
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
        m = re.search(r"(?:RAD|DOM|IR|OS)-(\d+)", cid or "", re.I)
        return int(m.group(1)) if m else 0

    clues.sort(key=lambda c: (to_sort_key(parse_dt(c.get("foundAt") or "")), rad_num(c["id"])), reverse=True)
    warn_risk_points(clues)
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

    raw_by_id = {c["id"]: c for c in raw_clues}
    public_clues = [build_public_clue(raw_by_id.get(c["id"], {}), c) for c in clues]
    public_meta = dict(meta)
    public_meta["archiveCount"] = len(clues)

    html = TEMPLATE.read_text(encoding="utf-8")
    html = html.replace("__SEAL_URI__", "media/logo-twin-gaze.svg")
    html = html.replace("__CLOUDBASE_CONFIG__", cloudbase_config_js(cloudbase_web))
    html = html.replace("__IMAGES__", json.dumps(images, ensure_ascii=False))
    html = html.replace("__CLUES__", json.dumps(public_clues, ensure_ascii=False))
    platforms = ensure_missing_platform_marks(platforms)
    platforms = normalize_platform_marks(platforms)
    html = html.replace("__PLATFORMS__", json.dumps(platforms, ensure_ascii=False))
    html = html.replace("__META__", json.dumps(public_meta, ensure_ascii=False))
    impersonation_path = ROOT / "impersonation.json"
    impersonation = None
    if impersonation_path.exists():
        impersonation = json.loads(impersonation_path.read_text(encoding="utf-8"))
    if "__IMPERSONATION__" in html:
        if impersonation is None:
            raise SystemExit("src/impersonation.json 缺失")
        html = html.replace("__IMPERSONATION__", json.dumps(impersonation, ensure_ascii=False))
    storm_eye_path = ROOT / "storm-eye.json"
    storm_eye = None
    if storm_eye_path.exists():
        storm_eye = json.loads(storm_eye_path.read_text(encoding="utf-8"))
    # 公开网暴言论链接可直接展示；开盒样本及带 sampleId 的样本不得嵌入原链。
    if isinstance(storm_eye, dict):
        for event in storm_eye.get("items") or []:
            if not isinstance(event, dict):
                continue
            if "abuse_samples" in event and not isinstance(event["abuse_samples"], list):
                raise SystemExit(f"{event.get('id')}: abuse_samples must be an array")
            for kind in ("doxxing_samples", "abuse_samples"):
                samples = event.get(kind)
                if not isinstance(samples, list):
                    continue
                for idx, sample in enumerate(samples):
                    where = f"{event.get('id')}: {kind}[{idx}]"
                    if kind == "abuse_samples" and not isinstance(sample, dict):
                        raise SystemExit(f"{where} must be an object")
                    if not isinstance(sample, dict):
                        continue
                    protected = kind == "doxxing_samples" or bool(str(sample.get("sampleId") or "").strip())
                    if protected:
                        serialized = json.dumps(sample, ensure_ascii=False)
                        if "url" in sample or re.search(r"https?://", serialized, re.I):
                            raise SystemExit(f"{where}: protected sample must not contain a public URL")
                        if kind == "doxxing_samples" and not str(sample.get("sampleId") or "").strip():
                            raise SystemExit(f"{where}: doxxing sample requires sampleId")
                    elif sample.get("url") not in (None, ""):
                        url = sample["url"]
                        if not isinstance(url, str) or not re.match(r"^https?://[^/?#\s]+", url.strip(), re.I):
                            raise SystemExit(f"{where}: url must be http(s)")

    if "__STORM_EYE__" in html:
        if storm_eye is None:
            raise SystemExit("src/storm-eye.json 缺失")
        html = html.replace("__STORM_EYE__", json.dumps(storm_eye, ensure_ascii=False))
    computed_modules = compute_module_fingerprints(
        public_clues, storm_eye, impersonation, TEMPLATE.read_text(encoding="utf-8")
    )
    manifest_modules = computed_modules
    if keep_update_requested():
        frozen_manifest_path = SITE / "update.json"
        if frozen_manifest_path.exists():
            frozen_manifest = json.loads(frozen_manifest_path.read_text(encoding="utf-8"))
            if isinstance(frozen_manifest.get("modules"), dict) and frozen_manifest["modules"]:
                manifest_modules = frozen_manifest["modules"]
    if "__UPDATE_BASE_JSON__" in html:
        html = html.replace(
            "__UPDATE_BASE_JSON__",
            json.dumps({"revision": revision, "modules": manifest_modules}, ensure_ascii=False),
        )
    if "__SITE_VERSION__" not in html:
        raise SystemExit("src/template.html 中未找到页脚版本号占位符 __SITE_VERSION__")
    html = html.replace("__SITE_VERSION__", read_site_version())

    archive_clues = [
        {
            "id": c["id"],
            "title": c.get("title") or "",
            "path": c.get("path") or "outbound",
            "foundPlatform": c.get("foundPlatform") or "",
            "lookupPlatform": c.get("lookupPlatform") or "",
            "foundAt": c.get("foundAt") or "",
            "account": c.get("account") or "",
            "quote": c.get("quote") or "",
            "domainTags": list(c.get("domainTags") or []),
            "riskPoints": list(c.get("riskPoints") or []),
            "thumb": images.get((c.get("images") or [""])[0], "") if c.get("images") else "",
            "imageCount": len(c.get("images") or []),
        }
        for c in public_clues
    ]
    archive_html = ARCHIVE_TEMPLATE.read_text(encoding="utf-8")
    archive_html = archive_html.replace("__SEAL_URI__", "media/logo-twin-gaze.svg")
    archive_html = archive_html.replace("__ARCHIVE_CLUES__", json.dumps(archive_clues, ensure_ascii=False))
    archive_html = archive_html.replace("__PLATFORMS__", json.dumps(platforms, ensure_ascii=False))
    archive_html = archive_html.replace("__META__", json.dumps(public_meta, ensure_ascii=False))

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
        "__IMAGES__", "__CLUES__", "__PLATFORMS__", "__META__", "__SITE_VERSION__", "__UPDATE_BASE_JSON__",
    ) if t in html]
    if leftover:
        raise SystemExit(f"unreplaced placeholders: {leftover}")
    if "站内内容有新更新" not in html or "刷新查看最新" not in html:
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

    for forbidden_ui in ("待站内回查", "观察位"):
        if forbidden_ui in html:
            raise SystemExit(f"index.html 不得再出现「{forbidden_ui}」")
        if forbidden_ui in archive_html:
            raise SystemExit(f"archive.html 不得再出现「{forbidden_ui}」")
    if "档案" in tpl or "档案" in ARCHIVE_TEMPLATE.read_text(encoding="utf-8"):
        raise SystemExit("模板文案不得出现「档案」")

    OUT.write_text(html, encoding="utf-8")
    archive_rebuilt = (not ARCHIVE_OUT.exists()) or ("--rebuild-archive" in sys.argv)
    if archive_rebuilt:
        ARCHIVE_OUT.write_text(archive_html, encoding="utf-8")

    manifest = {
        "revision": revision,
        "updatedAt": meta.get("updatedAt"),
        "updatedLabel": updated_label,
        "clueCount": len(clues),
        "topId": clues[0]["id"] if clues else "",
        "modules": manifest_modules,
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
        (
            f"wrote {ARCHIVE_OUT} ({ARCHIVE_OUT.stat().st_size / 1024:.1f} KB, {len(archive_clues)} clues)"
            if archive_rebuilt
            else f"preserved frozen {ARCHIVE_OUT} ({ARCHIVE_OUT.stat().st_size / 1024:.1f} KB)"
        ),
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
