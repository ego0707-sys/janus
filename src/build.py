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
    # foundAt is shown without a year. Keep the full discoveredAt only when the
    # year is not the legacy 2026, so existing public records stay unchanged and
    # the page can still sort and filter 2027+ clues across the year boundary.
    discovered = str(raw.get("discoveredAt") or "").strip()
    parsed = parse_dt(discovered)
    if parsed and parsed[0] != LEGACY_YEAR:
        pub["discoveredAt"] = discovered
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
        {"keys": ["央视频", "yangshipin"], "svg": "<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" aria-hidden=\"true\" focusable=\"false\"><image href=\"data:image/png;base64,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\" width=\"24\" height=\"24\" preserveAspectRatio=\"xMidYMid meet\"/></svg>"},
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


# 新浪系列改用新浪官网发布的官方眼睛标志（sina.com.cn favicon.svg），不再使用已否决的单字假图标。
TEXT_ONLY_MEDIA = set()


def official_media_marks():
    """Official marks previously used only on the winter-games page, plus clear official media/platform marks."""
    return [
        {"keys": ["凤凰网", "ifeng"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 320 320\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0.000000,320.000000) scale(0.100000,-0.100000)\" fill=\"#F54A49\"><path d=\"M1390 3189 c-19 -4 -66 -13 -105 -19 -38 -6 -79 -15 -90 -20 -11 -4\n-40 -14 -65 -21 -76 -22 -208 -86 -298 -146 -207 -138 -395 -387 -473 -628\n-12 -38 -26 -79 -30 -90 -4 -11 -10 -33 -12 -50 -3 -16 -13 -70 -22 -120 -23\n-124 -16 -420 13 -550 33 -144 55 -206 128 -360 56 -116 55 -115 38 -108 -8 3\n-50 48 -94 100 -90 109 -178 272 -208 388 -6 22 -16 60 -24 85 -9 31 -13 104\n-12 235 1 194 6 239 53 420 11 43 19 81 17 82 -4 5 -69 -130 -98 -201 -30 -77\n-58 -165 -69 -221 -41 -208 -47 -270 -26 -278 9 -4 8 -8 -3 -16 -13 -10 -13\n-12 0 -22 11 -8 12 -12 3 -16 -15 -6 -17 -82 -4 -127 5 -17 15 -60 21 -96 39\n-223 192 -492 374 -655 92 -82 124 -105 224 -154 164 -82 265 -106 457 -106\n278 0 441 62 623 239 76 73 124 139 170 231 57 114 80 187 98 320 32 224 55\n289 130 354 20 18 32 36 28 42 -12 20 -136 3 -191 -24 -57 -29 -138 -112 -178\n-182 -122 -213 -312 -312 -502 -261 -173 46 -284 174 -334 386 -16 68 -16 318\n0 380 54 214 103 322 207 465 123 169 302 308 499 386 204 81 453 92 685 31\n102 -28 230 -89 340 -163 92 -63 106 -74 193 -158 31 -30 57 -50 57 -44 0 19\n-86 127 -163 205 -166 168 -306 258 -502 324 -187 62 -445 71 -630 22 -162\n-43 -213 -64 -370 -156 -155 -89 -317 -251 -417 -418 -44 -72 -108 -208 -108\n-228 0 -8 -4 -18 -10 -21 -5 -3 -10 -17 -10 -30 0 -13 -4 -26 -9 -29 -5 -3\n-11 -20 -14 -38 -3 -18 -11 -55 -17 -83 -37 -174 -38 -447 -2 -582 10 -40 15\n-73 11 -73 -13 0 -46 52 -79 126 -43 93 -47 104 -55 139 -3 17 -11 50 -16 75\n-30 131 -16 463 25 581 9 24 16 51 16 59 0 29 107 235 155 300 178 241 439\n419 735 500 95 26 98 28 35 28 -33 0 -76 -4 -95 -9z m-10 -29 c-8 -5 -27 -10\n-42 -10 -15 0 -30 -4 -33 -10 -3 -5 -17 -10 -30 -10 -13 0 -25 -3 -27 -7 -1\n-5 -32 -23 -67 -41 -44 -22 -68 -29 -75 -22 -7 7 -3 10 12 10 12 0 22 5 22 10\n0 6 -11 10 -25 10 -14 0 -25 -4 -25 -10 0 -5 -11 -10 -25 -10 -14 0 -25 5 -25\n10 0 6 9 10 20 10 20 0 29 4 77 28 13 7 34 12 47 12 14 0 28 5 31 10 3 6 26\n10 51 10 24 0 44 5 44 10 0 6 19 10 43 10 31 0 38 -3 27 -10z m-345 -100 c4\n-6 -5 -10 -19 -10 -14 0 -26 -4 -26 -10 0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20\n-10 0 -5 -7 -10 -15 -10 -27 0 -16 14 28 36 49 25 63 28 72 14z m945 0 c10 -7\n-21 -10 -98 -10 -73 0 -111 4 -107 10 8 13 185 13 205 0z m-880 -19 c0 -5 -13\n-15 -30 -23 -16 -7 -30 -16 -30 -20 0 -5 -6 -8 -12 -8 -12 0 -32 -15 -102 -77\n-20 -18 -31 -22 -39 -14 -8 8 -8 11 2 11 18 0 43 28 36 40 -4 6 1 7 11 3 13\n-5 16 -2 11 9 -4 12 -1 14 14 11 10 -3 19 0 19 6 0 6 7 11 15 11 8 0 15 5 15\n10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15\n10 8 0 15 -4 15 -9z m670 -1 c10 -7 -7 -10 -57 -10 -42 0 -73 -4 -73 -10 0 -5\n-16 -10 -35 -10 -19 0 -35 -4 -35 -10 0 -5 -16 -10 -36 -10 -21 0 -33 4 -29\n10 3 6 19 10 35 10 16 0 32 5 35 10 3 6 19 10 35 10 16 0 32 5 35 10 8 13 105\n13 125 0z m365 0 c3 -5 19 -10 35 -10 16 0 32 -4 35 -10 3 -5 17 -10 31 -10\n13 0 32 -4 42 -9 9 -5 31 -14 47 -21 17 -7 38 -16 47 -21 10 -5 25 -9 33 -9 8\n0 15 -4 15 -10 0 -5 -9 -10 -20 -10 -11 0 -20 5 -20 10 0 6 -11 10 -25 10 -14\n0 -25 5 -25 10 0 6 -14 10 -31 10 -17 0 -28 4 -24 10 4 6 -8 10 -29 10 -20 0\n-36 5 -36 10 0 6 -16 10 -35 10 -19 0 -35 5 -35 10 0 6 -34 10 -82 10 -57 0\n-78 3 -68 10 20 13 137 13 145 0z m-1220 -40 c3 -5 -3 -10 -14 -10 -12 0 -21\n-4 -21 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0\n-15 -4 -15 -10 0 -5 -5 -10 -11 -10 -16 0 -41 -29 -34 -40 4 -6 -1 -7 -11 -3\n-13 5 -16 2 -11 -9 4 -12 1 -14 -14 -11 -18 5 -27 23 -11 23 4 0 21 14 39 30\n18 17 37 30 42 30 6 0 11 5 11 10 0 6 6 10 13 10 8 0 22 9 33 19 21 22 40 26\n49 11z m580 -20 c4 -6 -7 -10 -25 -10 -18 0 -29 -4 -25 -10 4 -6 -5 -10 -19\n-10 -14 0 -26 5 -26 10 0 6 9 10 19 10 11 0 23 5 26 10 3 6 15 10 25 10 10 0\n22 -4 25 -10z m-100 -40 c3 -5 -3 -10 -14 -10 -12 0 -21 5 -21 10 0 6 6 10 14\n10 8 0 18 -4 21 -10z m-40 -20 c3 -5 -3 -10 -14 -10 -12 0 -21 -4 -21 -10 0\n-5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20\n-10 0 -5 -7 -10 -15 -10 -21 0 -19 16 3 23 23 8 76 40 80 50 5 10 30 9 37 -3z\nm870 0 c-4 -6 12 -10 39 -10 25 0 46 -4 46 -10 0 -5 16 -10 35 -10 19 0 35 -4\n35 -10 0 -5 12 -10 26 -10 14 0 23 -4 19 -9 -3 -5 9 -11 27 -13 28 -3 30 -5\n14 -13 -11 -5 -26 -4 -37 3 -10 7 -26 12 -34 12 -8 0 -15 5 -15 10 0 6 -13 10\n-29 10 -17 0 -33 5 -36 10 -3 6 -24 10 -45 10 -21 0 -42 5 -45 10 -4 6 -82 10\n-200 10 -118 0 -196 -4 -200 -10 -3 -5 -24 -10 -45 -10 -21 0 -42 -4 -45 -10\n-3 -5 -17 -10 -31 -10 -13 0 -33 -6 -44 -12 -15 -10 -22 -10 -32 0 -9 9 -6 12\n15 12 15 0 27 5 27 10 0 6 16 10 36 10 21 0 33 4 29 10 -4 6 13 10 45 10 32 0\n49 4 45 10 -4 7 65 10 200 10 135 0 204 -3 200 -10z m235 2 c0 -5 12 -15 28\n-23 15 -8 36 -22 46 -31 11 -10 24 -18 28 -18 15 0 61 -51 53 -58 -4 -4 -10\n-1 -12 6 -3 6 -10 12 -17 12 -6 0 -18 9 -26 20 -8 11 -20 20 -27 20 -7 0 -13\n5 -13 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -7 10 -15 10 -8 0 -15 5 -15\n10 0 6 -9 10 -21 10 -11 0 -17 5 -14 10 7 12 35 13 35 2z m-1580 -39 c0 -10\n-72 -83 -82 -83 -4 0 -8 5 -8 11 0 15 26 39 34 32 3 -4 6 1 6 11 0 9 5 14 10\n11 6 -3 10 1 10 9 0 9 7 16 15 16 8 0 15 -3 15 -7z m-155 -23 c3 -5 0 -10 -8\n-10 -20 0 -70 -59 -63 -75 3 -10 0 -12 -11 -8 -13 5 -15 2 -10 -11 4 -10 3\n-15 -3 -11 -11 7 -60 -38 -60 -55 0 -5 -4 -10 -10 -10 -5 0 -10 -7 -10 -15 0\n-8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10\n-15 0 -8 -4 -15 -10 -15 -5 0 -10 -9 -10 -21 0 -11 -4 -17 -10 -14 -6 4 -10\n-5 -10 -20 0 -15 -4 -24 -10 -20 -6 4 -10 -5 -10 -20 0 -14 -4 -24 -9 -20 -5\n3 -11 -9 -13 -27 -3 -26 -6 -29 -12 -15 -10 22 50 149 97 201 9 11 17 26 17\n33 0 7 5 13 10 13 6 0 10 5 10 11 0 6 6 16 13 24 6 7 41 45 76 84 66 72 75 79\n86 61z m490 -20 c3 -5 -1 -10 -9 -10 -9 0 -16 -4 -16 -10 0 -5 -7 -10 -15 -10\n-8 0 -15 -4 -15 -10 0 -5 -5 -10 -11 -10 -16 0 -41 -29 -34 -40 4 -6 -1 -7\n-11 -3 -13 5 -16 3 -11 -10 4 -12 2 -14 -10 -10 -13 5 -15 2 -10 -11 4 -11 3\n-15 -4 -10 -14 8 -61 -36 -55 -53 3 -8 -1 -10 -11 -6 -13 5 -15 2 -10 -11 4\n-10 3 -15 -3 -11 -11 7 -60 -38 -60 -55 0 -5 -4 -10 -10 -10 -5 0 -10 -7 -10\n-15 0 -8 -4 -15 -10 -15 -5 0 -10 -8 -10 -17 0 -12 -3 -14 -11 -6 -11 11 7 53\n23 53 5 0 8 5 8 10 0 21 215 240 235 240 3 0 15 9 27 20 24 22 34 25 43 10z\nm400 0 c-3 -5 -13 -10 -20 -10 -8 0 -34 -11 -57 -25 -24 -14 -51 -28 -60 -32\n-10 -3 -18 -9 -18 -14 0 -5 -6 -9 -13 -9 -7 0 -22 -8 -33 -17 -34 -30 -63 -43\n-69 -33 -3 6 1 10 9 10 9 0 16 5 16 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7\n10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15\n5 15 10 0 6 9 10 20 10 11 0 20 5 20 10 0 6 9 10 20 10 11 0 20 5 20 10 0 6\n12 10 26 10 14 0 23 -4 19 -10z m900 -20 c-3 -5 -13 -10 -21 -10 -8 0 -14 5\n-14 10 0 6 9 10 21 10 11 0 17 -4 14 -10z m40 -20 c-3 -5 -13 -10 -21 -10 -8\n0 -14 5 -14 10 0 6 9 10 21 10 11 0 17 -4 14 -10z m-1784 -38 c-11 -15 -34\n-43 -50 -62 -17 -19 -31 -39 -31 -43 0 -4 -9 -17 -20 -29 -11 -12 -20 -28 -20\n-35 0 -7 -4 -13 -10 -13 -5 0 -10 7 -10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8\n5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0\n10 5 10 11 0 6 14 24 30 39 17 15 30 33 30 40 0 6 5 8 10 5 6 -4 3 -17 -9 -33z\nm1819 18 c0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 7 -10 15 -10 18 0 20 17 3\n23 -7 2 -10 8 -6 12 4 4 51 -36 103 -90 53 -53 94 -100 91 -102 -3 -3 -19 8\n-35 26 -16 17 -34 31 -40 31 -6 0 -11 5 -11 10 0 6 -7 10 -16 10 -10 0 -14 6\n-11 14 3 7 -8 27 -24 42 -24 23 -32 26 -38 15 -7 -11 -14 -10 -39 8 -17 11\n-35 21 -41 21 -6 0 -11 5 -11 10 0 6 7 10 15 10 8 0 15 -4 15 -10z m102 -70\nc12 -11 18 -20 12 -20 -11 1 -44 25 -44 34 0 11 10 7 32 -14z m-1352 -24 c0\n-3 -204 -206 -207 -206 -2 0 -3 7 -3 16 0 9 5 12 12 8 8 -5 9 0 6 14 -4 12 -2\n20 3 16 5 -3 40 27 78 65 39 39 75 71 82 71 9 0 9 3 0 14 -10 12 -8 13 8 9 12\n-3 21 -6 21 -7z m-710 -132 c0 -8 -3 -14 -7 -14 -9 0 -33 -49 -33 -67 0 -7 -4\n-13 -10 -13 -5 0 -10 -9 -10 -19 0 -11 -4 -23 -10 -26 -5 -3 -10 -17 -10 -30\n0 -13 -4 -27 -10 -30 -6 -4 -10 7 -10 24 0 17 5 31 10 31 6 0 10 11 10 25 0\n14 5 25 10 25 6 0 10 12 10 26 0 14 4 23 10 19 6 -3 10 3 10 14 0 12 5 21 10\n21 6 0 10 9 10 21 0 11 5 17 10 14 6 -3 10 -13 10 -21z m2224 10 c5 -14 4 -15\n-9 -4 -17 14 -19 20 -6 20 5 0 12 -7 15 -16z m-1984 -79 c0 -8 -4 -15 -10 -15\n-5 0 -10 -9 -10 -21 0 -11 -4 -17 -10 -14 -6 4 -10 -5 -10 -20 0 -15 -4 -24\n-10 -20 -6 4 -10 -5 -10 -20 0 -15 -4 -24 -10 -20 -6 4 -10 -5 -10 -20 0 -14\n-4 -24 -9 -20 -5 3 -11 -9 -13 -27 -3 -27 -6 -30 -12 -15 -6 13 4 41 34 100\n23 45 48 92 54 104 13 26 26 30 26 8z m260 -23 c0 -4 -14 -23 -30 -42 -16 -19\n-30 -41 -30 -47 0 -7 -4 -13 -10 -13 -5 0 -10 7 -10 15 0 8 5 15 10 15 6 0 10\n7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 16 0 8 5\n12 10 9 6 -3 10 -9 10 -13z m-720 -68 c0 -14 -4 -23 -10 -19 -6 4 -10 -8 -10\n-29 0 -20 -4 -36 -10 -36 -5 0 -10 -13 -10 -30 0 -16 -4 -30 -10 -30 -5 0 -10\n-23 -10 -51 0 -31 -4 -48 -10 -44 -5 3 -10 24 -10 45 0 21 5 42 10 45 6 3 10\n17 10 30 0 13 5 27 10 30 6 3 10 19 10 35 0 16 5 32 10 35 6 3 10 15 10 26 0\n10 5 19 10 19 6 0 10 -12 10 -26z m610 -108 c-16 -32 -30 -64 -30 -72 0 -8 -4\n-14 -10 -14 -5 0 -10 12 -10 26 0 14 4 23 10 19 6 -4 10 5 10 20 0 15 4 24 10\n20 6 -4 10 5 10 20 0 15 4 24 10 20 6 -3 10 4 10 16 0 16 3 20 10 13 7 -7 1\n-29 -20 -68z m-490 29 c0 -13 -4 -27 -10 -30 -5 -3 -10 -25 -10 -48 0 -23 -5\n-49 -10 -57 -7 -11 -10 4 -10 48 0 40 4 61 10 57 6 -4 10 8 10 30 0 22 4 34\n10 30 6 -3 10 -17 10 -30z m-369 -68 c-13 -13 -15 1 -4 30 7 17 8 17 11 -1 2\n-10 -1 -23 -7 -29z m589 -12 c0 -14 -4 -25 -10 -25 -5 0 -10 -13 -10 -30 0\n-16 -4 -30 -10 -30 -5 0 -10 -18 -10 -40 0 -22 -4 -40 -10 -40 -5 0 -10 -26\n-10 -57 0 -41 -3 -54 -10 -43 -13 20 -13 87 0 95 6 3 10 21 10 40 0 19 5 37\n10 40 6 3 10 17 10 30 0 13 5 27 10 30 6 3 10 17 10 31 0 13 5 24 10 24 6 0\n10 -11 10 -25z m-609 -58 c-6 -6 -11 -36 -11 -66 0 -31 -5 -63 -10 -71 -8 -12\n-10 -9 -10 13 0 16 -4 26 -10 22 -6 -4 -10 5 -10 19 0 14 5 26 10 26 6 0 10 9\n10 20 0 11 4 28 9 38 5 9 13 26 17 37 7 19 8 19 12 -4 2 -13 -1 -28 -7 -34z\nm829 -7 c0 -10 -4 -22 -10 -25 -5 -3 -10 -17 -10 -30 0 -13 -4 -27 -10 -30 -5\n-3 -10 -19 -10 -35 0 -16 -4 -32 -10 -35 -6 -4 -10 10 -10 35 0 25 4 39 10 35\n6 -4 10 8 10 30 0 22 4 34 10 30 6 -4 10 7 10 25 0 18 4 29 10 25 6 -3 10 -15\n10 -25z m-480 -212 c0 -121 -4 -199 -10 -203 -7 -4 -10 69 -10 212 0 144 4\n213 10 203 5 -8 10 -102 10 -212z m-160 125 c0 -48 -3 -64 -10 -53 -17 26 -12\n120 7 120 2 0 3 -30 3 -67z m-229 -68 c12 8 12 -246 -1 -265 -7 -10 -10 28\n-10 118 0 86 -4 131 -10 127 -5 -3 -10 -29 -10 -56 0 -31 -4 -48 -10 -44 -5 3\n-10 24 -10 45 0 21 5 42 10 45 6 3 10 19 10 34 0 37 14 50 18 17 2 -15 8 -24\n13 -21z m209 -157 c0 -116 -4 -168 -10 -158 -18 27 -12 330 6 330 2 0 4 -78 4\n-172z m599 89 c-2 -94 -17 -110 -18 -19 -1 53 3 81 9 77 6 -3 10 -30 9 -58z\nm-239 -198 c0 -144 -3 -218 -10 -214 -6 4 -10 83 -10 205 0 178 4 230 16 230\n2 0 4 -99 4 -221z m-620 51 c0 -60 -4 -100 -10 -100 -6 0 -10 40 -10 100 0 60\n4 100 10 100 6 0 10 -40 10 -100z m838 -10 c0 -25 -4 -56 -8 -70 -5 -16 -8 8\n-8 70 0 62 3 86 8 70 4 -14 8 -45 8 -70z m-758 -105 c0 -22 -5 -47 -10 -55 -7\n-10 -10 6 -10 55 0 49 3 65 10 55 5 -8 10 -33 10 -55z m380 15 c0 -21 5 -42\n10 -45 6 -3 10 -17 10 -31 0 -13 6 -33 12 -44 10 -15 10 -22 0 -32 -9 -9 -12\n-6 -12 15 0 15 -4 27 -10 27 -5 0 -10 16 -10 36 0 21 -4 33 -10 29 -6 -4 -10\n13 -10 45 0 32 4 49 10 45 6 -3 10 -24 10 -45z m399 -67 c1 -28 6 -55 11 -58\n6 -3 10 -17 10 -31 0 -13 4 -32 9 -42 5 -9 15 -30 22 -47 8 -16 18 -33 23 -36\n5 -4 5 -15 1 -25 -8 -17 -9 -17 -12 4 -3 12 -9 22 -14 22 -5 0 -9 9 -9 21 0\n11 -4 17 -10 14 -6 -4 -10 7 -10 24 0 17 -4 31 -10 31 -5 0 -10 16 -10 36 0\n21 -4 33 -10 29 -6 -4 -10 24 -9 77 1 91 16 75 18 -19z m-569 -68 c6 4 10 -13\n10 -39 0 -25 5 -46 10 -46 6 0 10 -18 10 -41 0 -24 4 -38 10 -34 6 4 10 -7 10\n-24 0 -17 5 -31 10 -31 6 0 10 -11 10 -25 0 -14 -4 -25 -10 -25 -5 0 -10 9\n-10 20 0 11 -5 30 -12 43 -25 49 -28 58 -28 87 0 16 -4 30 -10 30 -5 0 -10 18\n-10 39 0 22 -4 43 -10 46 -12 7 -13 95 -2 122 4 11 8 -10 10 -55 2 -43 7 -70\n12 -67z m1759 92 c-19 -14 -112 -10 -103 4 3 5 31 9 62 9 47 -1 54 -3 41 -13z\nm-114 -17 c4 -6 -5 -10 -19 -10 -14 0 -26 -4 -26 -10 0 -5 -5 -10 -11 -10 -16\n0 -41 -29 -34 -40 4 -6 -1 -7 -11 -3 -14 5 -16 3 -11 -11 4 -10 3 -15 -3 -11\n-12 7 -40 -18 -40 -35 0 -6 -4 -8 -10 -5 -5 3 -10 10 -10 15 0 15 100 110 115\n110 8 0 15 5 15 10 0 6 9 10 19 10 11 0 23 -4 26 -10z m-1835 -50 c0 -16 -4\n-32 -10 -35 -6 -4 -10 10 -10 35 0 25 4 39 10 35 6 -3 10 -19 10 -35z m1920\n35 c0 -3 -8 -15 -18 -26 -11 -10 -25 -32 -32 -47 -7 -15 -16 -35 -21 -44 -5\n-10 -9 -30 -9 -45 0 -16 -5 -35 -10 -43 -7 -11 -10 -2 -10 33 0 26 5 47 10 47\n6 0 10 11 10 25 0 14 5 25 10 25 6 0 10 7 10 15 0 9 10 27 23 40 21 23 37 31\n37 20z m-2020 -101 c0 -61 -4 -93 -10 -89 -13 8 -13 185 0 185 6 0 10 -39 10\n-96z m120 -5 c0 -10 6 -28 12 -39 10 -15 10 -22 0 -32 -9 -9 -12 -6 -12 15 0\n15 -4 27 -10 27 -5 0 -10 14 -10 31 0 17 4 28 10 24 6 -3 10 -15 10 -26z m400\n6 c0 -17 20 -57 34 -66 5 -4 5 -15 1 -25 -8 -17 -9 -17 -12 4 -3 12 -9 22 -14\n22 -5 0 -9 9 -9 21 0 11 -4 17 -10 14 -6 -4 -10 5 -10 19 0 14 5 26 10 26 6 0\n10 -7 10 -15z m131 -95 c5 0 9 -13 9 -30 0 -16 -4 -30 -10 -30 -5 0 -10 13\n-10 29 0 17 -4 33 -10 36 -12 7 -14 78 -2 89 4 4 8 -15 10 -43 2 -28 7 -51 13\n-51z m1109 55 c0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15\n-5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -5 -15 -11\n-15 -6 0 -9 -9 -6 -20 3 -11 1 -17 -4 -14 -5 3 -27 -13 -48 -35 -22 -23 -45\n-41 -51 -41 -10 0 -10 -3 -1 -14 10 -12 8 -13 -8 -9 -20 5 -30 23 -13 23 18 0\n142 138 142 158 0 6 3 12 8 12 4 0 13 14 20 30 14 32 32 40 32 15z m-1586 -97\nc17 -35 23 -55 16 -62 -7 -7 -10 -2 -10 13 0 12 -4 19 -10 16 -6 -4 -10 5 -10\n20 0 15 -4 24 -10 20 -6 -4 -10 5 -10 19 0 14 2 26 4 26 2 0 16 -23 30 -52z\nm-143 -43 c5 4 9 -10 9 -29 0 -20 -4 -36 -10 -36 -5 0 -10 13 -10 29 0 17 -4\n33 -10 36 -12 7 -14 68 -2 79 4 4 8 -13 10 -38 2 -26 7 -44 13 -41z m555 61\nc14 -15 19 -36 8 -36 -10 0 -34 28 -34 39 0 15 9 14 26 -3z m1334 -68 c0 -31\n-4 -60 -10 -63 -6 -4 -10 22 -10 72 0 54 3 73 10 63 5 -8 10 -41 10 -72z\nm-960 33 c0 -6 -4 -13 -10 -16 -5 -3 -10 1 -10 9 0 9 5 16 10 16 6 0 10 -4 10\n-9z m-323 -17 c-3 -3 -12 -4 -19 -1 -8 3 -5 6 6 6 11 1 17 -2 13 -5z m396 -59\nc37 -36 76 -65 87 -65 10 0 22 -4 25 -10 3 -5 17 -10 30 -10 13 0 27 -4 30\n-10 8 -12 199 -13 223 -1 90 46 106 51 116 41 7 -7 3 -10 -13 -10 -12 0 -19\n-4 -16 -10 4 -6 -5 -10 -20 -10 -15 0 -24 -4 -20 -10 4 -6 -7 -10 -24 -10 -17\n0 -31 -4 -31 -10 0 -6 -44 -10 -111 -10 -71 0 -108 4 -104 10 4 6 -8 10 -30\n10 -22 0 -34 4 -30 10 4 6 -5 10 -19 10 -14 0 -26 5 -26 10 0 6 -7 10 -15 10\n-8 0 -15 5 -15 10 0 6 -5 10 -10 10 -14 0 -100 86 -100 100 0 5 1 10 3 10 1 0\n33 -29 70 -65z m-813 13 c0 -34 194 -257 223 -258 22 0 22 25 -1 58 -16 24\n-28 48 -75 150 -8 16 -7 26 1 34 9 9 12 6 12 -15 0 -15 5 -27 10 -27 6 0 10\n-12 10 -26 0 -14 4 -23 10 -19 6 4 10 -5 10 -20 0 -15 4 -24 10 -20 6 3 10 -3\n10 -14 0 -12 5 -21 10 -21 6 0 10 -9 10 -20 0 -11 5 -20 10 -20 6 0 10 -7 10\n-16 0 -18 -23 -44 -39 -44 -15 0 -141 126 -141 141 0 9 -3 9 -14 0 -11 -9 -12\n-6 -8 15 3 19 1 25 -7 20 -6 -4 -11 -1 -11 6 0 8 -9 20 -20 28 -11 8 -20 22\n-20 32 0 10 -4 18 -10 18 -5 0 -10 7 -10 15 0 8 5 15 10 15 6 0 10 -6 10 -12z\nm-149 -83 c5 4 9 -8 9 -24 0 -17 5 -31 10 -31 6 0 10 -9 10 -20 0 -11 5 -20\n10 -20 6 0 10 -9 10 -20 0 -11 5 -20 10 -20 6 0 10 -9 10 -20 0 -11 5 -20 10\n-20 6 0 10 -7 10 -15 0 -8 -3 -15 -7 -15 -7 1 -25 37 -105 207 -6 12 -7 29 -2\n40 6 15 9 12 12 -15 2 -18 8 -30 13 -27z m1829 -5 c0 -21 -4 -42 -10 -45 -5\n-3 -10 -19 -10 -35 0 -16 -4 -32 -10 -35 -5 -3 -10 -17 -10 -30 0 -13 -4 -27\n-10 -30 -5 -3 -10 -15 -10 -26 0 -10 -4 -19 -10 -19 -5 0 -10 12 -10 26 0 14\n4 23 10 19 6 -4 10 7 10 24 0 17 5 31 10 31 6 0 10 16 10 35 0 19 5 35 10 35\n6 0 10 23 10 51 0 31 4 48 10 44 6 -3 10 -24 10 -45z m-1709 -230 c5 0 9 -7 9\n-15 0 -8 5 -15 10 -15 6 0 10 -5 10 -11 0 -16 29 -41 40 -34 6 3 7 -1 4 -10\n-4 -9 3 -23 16 -35 13 -11 20 -23 16 -27 -7 -7 -76 61 -76 75 0 4 -14 23 -30\n42 -32 37 -34 42 -22 54 4 4 8 1 10 -8 2 -9 8 -16 13 -16z m1629 -21 c0 -10\n-4 -19 -10 -19 -5 0 -10 -6 -10 -14 0 -8 -3 -16 -7 -18 -5 -1 -15 -16 -24 -31\n-24 -43 -139 -171 -176 -195 -19 -13 -35 -18 -38 -12 -3 6 -1 10 5 10 17 0 62\n49 55 60 -4 6 1 7 11 3 13 -5 16 -3 11 10 -4 12 -2 14 10 10 13 -5 15 -2 10\n11 -4 10 -3 15 3 11 11 -7 60 38 60 55 0 6 5 8 10 5 6 -3 10 3 10 14 0 12 5\n21 10 21 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10\n12 10 26 0 14 4 23 10 19 6 -3 10 -15 10 -26z m-1484 -166 c7 -7 18 -13 24\n-13 6 0 8 -5 4 -11 -4 -7 -17 -1 -35 17 -15 15 -25 32 -22 38 4 6 8 5 11 -4 3\n-8 11 -20 18 -27z m59 -43 c-3 -5 -10 -10 -16 -10 -5 0 -9 5 -9 10 0 6 7 10\n16 10 8 0 12 -4 9 -10z m30 -10 c-7 -12 18 -40 35 -40 6 0 8 -4 5 -10 -9 -15\n-17 -12 -47 14 -33 27 -34 33 -10 39 9 3 18 5 20 6 2 0 0 -4 -3 -9z m75 -70\nc0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5\n12 -10 26 -10 14 0 23 -4 19 -10 -3 -5 -15 -10 -26 -10 -10 0 -19 5 -19 10 0\n6 -7 10 -15 10 -8 0 -15 3 -15 8 0 4 -13 13 -30 20 -32 14 -40 32 -15 32 8 0\n15 -4 15 -10z m1050 -18 c0 -16 -42 -34 -53 -23 -8 8 -6 11 6 11 9 0 17 5 17\n10 0 6 7 10 15 10 8 0 15 -3 15 -8z m-60 -39 c0 -5 -23 -19 -51 -32 -37 -18\n-53 -21 -62 -12 -8 8 -4 11 16 11 15 0 27 5 27 10 0 6 9 10 20 10 11 0 20 5\n20 10 0 6 7 10 15 10 8 0 15 -3 15 -7z m-835 -22 c-3 -5 9 -11 27 -13 28 -3\n30 -5 14 -13 -11 -5 -26 -4 -37 3 -10 7 -26 12 -34 12 -8 0 -15 5 -15 10 0 6\n12 10 26 10 14 0 23 -4 19 -9z m115 -41 c0 -5 23 -10 51 -10 31 0 48 -4 44\n-10 -4 -7 57 -10 175 -10 118 0 179 -3 175 -10 -8 -13 -342 -13 -350 0 -3 6\n-24 10 -45 10 -21 0 -42 5 -45 10 -3 6 -19 10 -36 10 -16 0 -29 5 -29 10 0 6\n14 10 30 10 17 0 30 -4 30 -10z m595 0 c-3 -5 -15 -10 -25 -10 -10 0 -22 5\n-25 10 -4 6 7 10 25 10 18 0 29 -4 25 -10z m-60 -20 c-8 -13 -65 -13 -85 0\n-11 7 0 10 38 10 33 0 51 -4 47 -10z\"/><path d=\"M1205 3120 c-3 -5 -2 -10 4 -10 5 0 13 5 16 10 3 6 2 10 -4 10 -5 0\n-13 -4 -16 -10z\"/><path d=\"M1140 3100 c0 -5 9 -10 19 -10 11 0 23 5 26 10 4 6 -5 10 -19 10 -14\n0 -26 -4 -26 -10z\"/><path d=\"M1980 2704 c-230 -40 -363 -106 -501 -250 -106 -112 -153 -187 -203\n-324 -29 -79 -37 -114 -61 -275 -25 -167 -53 -235 -120 -294 -20 -17 -33 -36\n-29 -42 12 -20 136 -3 192 25 54 27 138 114 180 187 122 207 300 300 494 257\n169 -38 288 -174 339 -388 16 -68 16 -318 0 -380 -54 -214 -103 -322 -207\n-465 -168 -231 -420 -390 -694 -441 -164 -30 -397 -12 -545 41 -159 57 -326\n161 -452 279 -42 39 -80 73 -86 75 -25 9 98 -144 188 -234 239 -238 515 -354\n844 -355 155 0 346 41 480 103 73 34 211 116 271 163 61 46 189 177 236 239\n66 88 174 293 174 329 0 8 5 18 10 21 6 3 10 17 10 30 0 13 4 26 9 29 5 3 11\n20 14 38 3 18 11 56 17 83 37 173 38 445 2 583 -10 39 -15 72 -11 72 13 0 46\n-52 79 -126 45 -98 47 -103 59 -159 6 -27 15 -71 21 -97 30 -138 0 -457 -59\n-623 -13 -37 -95 -200 -116 -230 -73 -108 -196 -241 -285 -309 -131 -100 -316\n-191 -480 -236 -95 -26 -98 -28 -43 -29 29 -1 72 3 95 9 24 5 75 14 113 20 39\n6 79 15 90 20 11 4 40 14 65 21 25 7 83 30 128 51 298 136 541 410 643 723 12\n39 26 79 30 90 4 11 10 34 12 50 3 17 12 68 21 115 23 125 21 365 -4 511 -11\n63 -24 123 -29 134 -4 11 -14 38 -20 60 -19 62 -37 105 -87 210 -55 115 -55\n115 -40 109 17 -7 111 -113 158 -179 51 -70 125 -229 148 -315 6 -25 17 -63\n23 -85 8 -25 12 -112 11 -230 -1 -190 -8 -255 -48 -398 -9 -32 -16 -62 -16\n-67 0 -21 16 -8 29 23 8 17 27 59 42 92 29 64 56 139 71 195 21 82 38 167 38\n197 0 17 5 35 10 38 15 9 13 112 -2 118 -10 4 -9 8 2 16 13 10 13 12 0 22 -11\n8 -12 12 -2 16 14 6 16 80 3 132 -5 20 -15 63 -21 96 -47 244 -204 511 -394\n670 -133 111 -263 177 -436 221 -54 14 -310 27 -360 18z m305 -24 c3 -5 24\n-10 45 -10 21 0 42 -4 45 -10 3 -5 19 -10 36 -10 16 0 29 -4 29 -10 0 -5 -13\n-10 -30 -10 -16 0 -30 5 -30 10 0 6 -23 10 -51 10 -31 0 -48 4 -44 10 4 7 -57\n10 -175 10 -118 0 -179 3 -175 10 4 6 73 10 175 10 102 0 171 -4 175 -10z\nm-355 -20 c11 -7 0 -10 -38 -10 -33 0 -51 4 -47 10 8 13 65 13 85 0z m-95 -20\nc4 -6 -7 -10 -25 -10 -18 0 -29 4 -25 10 3 6 15 10 25 10 10 0 22 -4 25 -10z\nm-60 -20 c4 -6 -5 -10 -19 -10 -14 0 -26 -4 -26 -10 0 -5 -9 -10 -20 -10 -11\n0 -20 -4 -20 -10 0 -5 -7 -10 -15 -10 -27 0 -16 14 28 36 49 25 63 28 72 14z\nm720 0 c3 -5 15 -10 26 -10 10 0 19 -4 19 -10 0 -5 -12 -10 -26 -10 -14 0 -23\n4 -19 10 4 6 -7 10 -25 10 -18 0 -29 4 -25 10 3 6 15 10 25 10 10 0 22 -4 25\n-10z m95 -40 c0 -5 7 -10 15 -10 8 0 15 -3 15 -8 0 -4 14 -13 30 -20 32 -14\n40 -32 15 -32 -8 0 -15 5 -15 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -7\n10 -15 10 -8 0 -15 5 -15 10 0 6 -12 10 -26 10 -14 0 -23 4 -19 10 3 6 15 10\n26 10 10 0 19 -4 19 -10z m-935 -20 c3 -5 -1 -10 -9 -10 -9 0 -16 -4 -16 -10\n0 -5 -7 -10 -15 -10 -20 0 -19 10 3 26 21 16 29 17 37 4z m-60 -40 c3 -5 -1\n-10 -10 -10 -11 0 -15 -5 -12 -14 4 -11 1 -13 -10 -9 -12 5 -15 2 -10 -10 4\n-12 2 -14 -10 -10 -12 5 -15 2 -10 -10 4 -12 2 -14 -10 -10 -12 5 -15 2 -10\n-10 4 -12 2 -14 -10 -10 -13 5 -15 2 -10 -11 4 -10 3 -15 -3 -11 -11 7 -60\n-38 -60 -55 0 -6 -4 -8 -10 -5 -5 3 -10 -3 -10 -14 0 -12 -4 -21 -10 -21 -5 0\n-10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15\n-5 0 -10 -12 -10 -26 0 -14 -4 -23 -10 -19 -5 3 -10 15 -10 26 0 10 5 19 10\n19 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 6 10 13 0 17 58 89 137 170 67 68 77\n75 88 57z m1138 -34 c32 -28 33 -32 7 -39 -11 -3 -17 -1 -14 4 6 11 -19 39\n-36 39 -6 0 -8 5 -5 10 9 15 17 12 48 -14z m47 -46 c0 -5 -7 -10 -16 -10 -8 0\n-12 5 -9 10 3 6 10 10 16 10 5 0 9 -4 9 -10z m67 -59 c14 -13 22 -26 19 -28\n-3 -3 -19 8 -35 26 -16 17 -34 31 -41 31 -6 0 -8 5 -5 10 7 12 19 4 62 -39z\nm69 -78 c36 -39 40 -48 24 -58 -5 -3 -10 -1 -10 5 0 17 -28 42 -39 36 -5 -3\n-7 3 -4 14 3 11 0 20 -6 20 -6 0 -11 5 -11 10 0 18 11 11 46 -27z m62 -84 c10\n-15 11 -24 3 -32 -8 -8 -11 -6 -11 6 0 9 -4 17 -10 17 -5 0 -10 7 -10 15 0 21\n13 19 28 -6z m-1648 -45 c0 -14 -4 -23 -10 -19 -6 4 -10 -8 -10 -30 0 -22 -4\n-34 -10 -30 -6 4 -10 -8 -10 -29 0 -20 -4 -36 -10 -36 -5 0 -10 -26 -10 -57 0\n-41 -3 -54 -10 -43 -13 20 -13 87 0 95 6 3 10 19 10 35 0 16 5 32 10 35 6 3\n10 17 10 30 0 13 5 27 10 30 6 3 10 15 10 26 0 10 5 19 10 19 6 0 10 -12 10\n-26z m1719 -87 c24 -51 48 -102 53 -114 6 -12 7 -29 2 -40 -6 -15 -9 -12 -12\n15 -2 18 -8 30 -13 27 -5 -4 -9 8 -9 24 0 17 -4 31 -10 31 -5 0 -10 9 -10 20\n0 11 -4 20 -10 20 -5 0 -10 9 -10 20 0 11 -4 20 -10 20 -5 0 -10 9 -10 20 0\n11 -4 20 -10 20 -5 0 -10 7 -10 15 0 33 17 10 59 -78z m-258 12 c38 -38 73\n-68 78 -65 5 4 7 -3 4 -14 -3 -11 0 -20 6 -20 6 0 11 -6 11 -13 0 -7 9 -19 20\n-27 11 -8 20 -22 20 -32 0 -10 5 -18 10 -18 6 0 10 -7 10 -15 0 -8 5 -15 10\n-15 6 0 10 -9 10 -21 0 -11 5 -17 10 -14 6 4 10 -5 10 -20 0 -15 4 -24 10 -20\n6 4 10 -5 10 -19 0 -14 -4 -26 -10 -26 -5 0 -10 6 -10 14 0 17 -42 100 -52\n104 -5 2 -8 8 -8 14 0 36 -192 258 -224 258 -16 0 -23 -35 -8 -42 6 -2 38 -66\n85 -166 8 -16 7 -26 -1 -34 -9 -9 -12 -6 -12 15 0 15 -4 27 -10 27 -5 0 -10\n12 -10 26 0 14 -4 23 -10 19 -6 -4 -10 5 -10 20 0 15 -4 24 -10 20 -6 -4 -10\n5 -10 20 0 15 -4 24 -10 20 -5 -3 -10 3 -10 14 0 12 -4 21 -10 21 -27 0 1 59\n28 60 7 0 44 -32 83 -71z m-841 -79 c0 -5 14 -10 31 -10 17 0 28 -4 24 -10 -4\n-6 5 -10 19 -10 14 0 26 -4 26 -10 0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 5\n-10 10 -10 6 0 31 -20 55 -45 37 -37 55 -65 42 -65 -1 0 -33 29 -70 65 -37 36\n-74 65 -82 65 -9 0 -24 5 -35 10 -11 6 -29 15 -40 20 -24 12 -214 13 -238 1\n-90 -46 -106 -51 -116 -41 -7 7 -3 10 13 10 12 0 19 4 16 10 -4 6 5 10 20 10\n15 0 24 4 20 10 -4 6 7 10 24 10 17 0 31 5 31 10 0 6 43 10 110 10 67 0 110\n-4 110 -10z m-350 -79 c0 -3 -15 -17 -33 -30 -36 -27 -117 -124 -117 -140 0\n-6 -4 -11 -10 -11 -5 0 -10 -6 -10 -13 0 -7 -13 -28 -30 -47 -16 -19 -29 -39\n-30 -44 0 -14 -82 -86 -97 -86 -7 0 -13 -4 -13 -10 0 -5 -9 -10 -19 -10 -11 0\n-23 5 -26 10 -4 6 5 10 19 10 14 0 26 5 26 10 0 6 5 10 11 10 16 0 41 29 34\n40 -4 6 1 7 11 3 14 -5 16 -3 11 11 -4 10 -3 15 3 11 12 -7 40 18 40 35 0 6 5\n8 10 5 6 -3 10 3 10 14 0 12 5 21 10 21 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10\n7 10 15 0 8 5 15 10 15 6 0 10 7 10 16 0 9 5 12 11 8 8 -5 10 1 7 19 -3 15 -1\n24 4 21 4 -3 26 13 47 35 22 23 45 41 51 41 10 0 10 3 1 14 -10 12 -8 13 8 9\n12 -3 21 -8 21 -12z m-350 -88 c0 -54 -3 -73 -10 -63 -16 25 -11 140 6 140 2\n0 4 -35 4 -77z m1880 38 c0 -17 5 -33 10 -36 6 -3 10 -21 10 -40 0 -19 -4 -37\n-10 -40 -6 -4 -10 12 -10 40 0 28 -4 44 -10 40 -6 -4 -10 8 -10 29 0 20 5 36\n10 36 6 0 10 -13 10 -29z m-320 -11 c0 -20 4 -29 28 -77 7 -13 12 -34 12 -47\n0 -14 5 -28 10 -31 6 -3 10 -24 10 -45 0 -21 5 -42 10 -45 13 -8 13 -105 0\n-125 -7 -10 -10 7 -10 58 0 46 -4 71 -10 67 -6 -4 -10 13 -10 44 0 28 -4 51\n-10 51 -5 0 -10 16 -10 36 0 21 -4 33 -10 29 -6 -4 -10 7 -10 24 0 17 -4 31\n-10 31 -5 0 -10 11 -10 25 0 14 5 25 10 25 6 0 10 -9 10 -20z m-604 -57 c-10\n-10 -19 5 -10 18 6 11 8 11 12 0 2 -7 1 -15 -2 -18z m341 21 c-3 -3 -12 -4\n-19 -1 -8 3 -5 6 6 6 11 1 17 -2 13 -5z m-37 -44 c0 -16 5 -30 10 -30 6 0 10\n-20 10 -44 0 -25 -4 -48 -10 -51 -6 -4 -10 13 -10 44 0 28 -4 51 -10 51 -5 0\n-10 14 -10 30 0 17 5 30 10 30 6 0 10 -13 10 -30z m66 16 c14 -15 19 -36 8\n-36 -4 0 -13 8 -20 18 -24 31 -15 44 12 18z m-335 -31 c5 4 9 -6 9 -20 0 -15\n4 -24 10 -20 6 4 10 -7 10 -24 0 -17 5 -31 10 -31 6 0 10 -16 10 -36 0 -21 4\n-33 10 -29 6 4 10 -23 10 -75 0 -52 -4 -79 -10 -75 -5 3 -10 37 -10 75 0 38\n-4 72 -10 75 -5 3 -10 17 -10 31 0 13 -4 32 -9 42 -41 81 -50 105 -44 115 5 8\n9 4 11 -11 2 -12 8 -20 13 -17z m-1020 -83 c-6 -2 -11 -15 -11 -28 0 -13 -4\n-24 -10 -24 -5 0 -10 -7 -10 -15 0 -15 -42 -65 -55 -65 -3 0 8 20 25 44 16 25\n30 51 30 60 0 8 5 18 10 21 6 3 10 19 10 35 0 53 15 69 18 20 2 -25 -1 -46 -7\n-48z m1400 38 c5 0 9 -9 9 -21 0 -11 5 -17 10 -14 6 4 10 -5 10 -19 0 -14 -4\n-26 -10 -26 -5 0 -10 7 -10 15 0 17 -20 57 -34 66 -5 4 -5 15 -1 25 8 17 9 17\n12 -3 3 -13 9 -23 14 -23z m549 -71 c0 -53 -4 -89 -10 -89 -6 0 -10 39 -10 96\n0 61 4 93 10 89 6 -3 10 -46 10 -96z m-129 41 c5 0 9 -14 9 -31 0 -17 -4 -28\n-10 -24 -5 3 -10 16 -10 29 0 12 -5 27 -11 33 -7 7 -8 19 -3 30 7 15 8 14 12\n-9 2 -16 8 -28 13 -28z m-491 -253 c0 -113 -5 -209 -10 -217 -6 -10 -10 60\n-10 208 0 146 3 221 10 217 6 -4 10 -84 10 -208z m131 153 c5 0 9 -14 9 -31 0\n-17 -4 -28 -10 -24 -5 3 -10 16 -10 29 0 12 -5 27 -11 33 -7 7 -8 19 -3 30 7\n15 8 14 12 -9 2 -16 8 -28 13 -28z m389 -1 c0 -24 -4 -38 -10 -34 -17 10 -11\n75 7 75 2 0 3 -18 3 -41z m20 -96 c0 -48 -3 -64 -10 -53 -16 24 -11 120 6 120\n2 0 4 -30 4 -67z m-380 -9 c0 -34 -4 -53 -10 -49 -16 10 -10 105 6 105 2 0 4\n-25 4 -56z m-1505 36 c-3 -5 -33 -10 -66 -10 -38 0 -58 4 -54 10 3 6 33 10 66\n10 38 0 58 -4 54 -10z m1705 -200 c0 -80 -5 -152 -10 -160 -6 -10 -10 43 -10\n160 0 117 4 170 10 160 5 -8 10 -80 10 -160z m260 71 c0 -50 -4 -93 -10 -96\n-6 -4 -10 28 -10 89 0 57 4 96 10 96 6 0 10 -36 10 -89z m-841 -13 c-1 -57 -4\n-75 -9 -58 -14 45 -10 140 6 140 2 0 4 -37 3 -82z m791 -198 c13 0 13 -47 0\n-55 -6 -4 -10 5 -10 20 0 15 -4 24 -10 20 -12 -7 -14 233 -2 262 4 10 8 -42\n10 -114 1 -78 7 -133 12 -133z m-390 33 c0 -145 -4 -213 -10 -203 -5 8 -10\n102 -10 211 0 172 3 209 17 209 2 0 3 -98 3 -217z m-420 36 c0 -51 -4 -78 -10\n-74 -15 9 -9 155 6 155 2 0 4 -36 4 -81z m840 -9 c0 -21 -4 -42 -10 -45 -6 -4\n-10 13 -10 45 0 32 4 49 10 45 6 -3 10 -24 10 -45z m-620 -82 c0 -20 -4 -40\n-10 -43 -5 -3 -10 -21 -10 -40 0 -19 -4 -37 -10 -40 -5 -3 -10 -17 -10 -30 0\n-13 -4 -27 -10 -30 -5 -3 -10 -17 -10 -31 0 -13 -4 -24 -10 -24 -5 0 -10 11\n-10 25 0 14 5 25 10 25 6 0 10 14 10 30 0 17 5 30 10 30 6 0 10 18 10 40 0 22\n5 40 10 40 6 0 10 26 10 58 0 40 3 53 10 42 5 -8 10 -32 10 -52z m-240 -29 c0\n-24 -4 -38 -10 -34 -6 4 -10 -8 -10 -30 0 -20 -4 -34 -9 -30 -5 3 -11 -9 -13\n-27 -3 -28 -5 -30 -13 -14 -5 11 -4 26 3 37 7 10 12 28 12 38 0 11 5 23 10 26\n6 3 10 19 10 34 0 24 7 41 17 41 2 0 3 -18 3 -41z m600 -41 c0 -26 -4 -50 -10\n-53 -6 -4 -10 19 -10 62 0 48 3 63 10 53 5 -8 10 -36 10 -62z m211 17 c5 4 9\n-5 9 -19 0 -14 -4 -26 -10 -26 -5 0 -10 -9 -10 -20 0 -11 -4 -28 -9 -38 -5 -9\n-13 -26 -17 -37 -7 -19 -8 -19 -12 4 -2 13 1 28 7 34 6 6 11 34 11 63 0 62 13\n106 18 61 2 -15 8 -25 13 -22z m-231 -125 c0 -21 -4 -42 -10 -45 -5 -3 -10\n-17 -10 -30 0 -13 -4 -27 -10 -30 -5 -3 -10 -19 -10 -35 0 -16 -4 -32 -10 -35\n-5 -3 -10 -15 -10 -26 0 -10 -4 -19 -10 -19 -5 0 -10 12 -10 26 0 14 4 23 10\n19 6 -4 10 8 10 29 0 20 5 36 10 36 6 0 10 14 10 30 0 17 5 30 10 30 6 0 10\n23 10 51 0 31 4 48 10 44 6 -3 10 -24 10 -45z m-160 -31 c0 -37 -4 -58 -10\n-54 -6 4 -10 -8 -10 -30 0 -22 -4 -34 -10 -30 -5 3 -10 17 -10 30 0 13 5 27\n10 30 6 3 10 24 10 45 0 37 8 70 16 70 2 0 4 -27 4 -61z m-480 5 c0 -14 -4\n-23 -10 -19 -6 4 -10 -5 -10 -20 0 -15 -4 -24 -10 -20 -6 4 -10 -5 -10 -20 0\n-15 -4 -24 -10 -20 -6 3 -10 -4 -10 -16 0 -16 -3 -20 -10 -13 -7 7 -1 29 20\n68 16 32 30 64 30 72 0 8 5 14 10 14 6 0 10 -12 10 -26z m811 -51 c-10 -17\n-10 -16 -11 3 0 23 13 41 18 25 2 -6 -1 -18 -7 -28z m-591 -7 c0 -7 -19 -49\n-41 -92 -23 -44 -47 -89 -53 -101 -13 -26 -26 -30 -26 -8 0 8 5 15 10 15 6 0\n10 9 10 21 0 11 5 17 10 14 6 -4 10 5 10 20 0 15 4 24 10 20 6 -4 10 5 10 20\n0 15 4 24 10 20 6 -4 10 5 10 20 0 15 4 24 10 20 6 -4 10 7 10 25 0 18 4 29\n10 25 6 -3 10 -12 10 -19z m211 -124 c-6 -2 -11 -15 -11 -28 0 -13 -4 -24 -10\n-24 -5 0 -10 -12 -10 -26 0 -14 -4 -23 -10 -19 -5 3 -10 -3 -10 -14 0 -12 -4\n-21 -9 -21 -5 0 -11 -10 -14 -22 -3 -21 -4 -21 -12 -4 -4 10 -4 21 1 25 14 9\n34 49 34 66 0 8 5 15 10 15 6 0 10 9 10 19 0 11 5 23 10 26 6 3 10 16 10 29 0\n34 15 42 18 10 2 -16 -1 -30 -7 -32z m-511 33 c0 -8 -4 -15 -10 -15 -5 0 -10\n-7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0\n-10 -7 -10 -16 0 -8 -4 -12 -10 -9 -15 9 -12 17 20 55 16 19 30 41 30 48 0 6\n5 12 10 12 6 0 10 -7 10 -15z m640 -70 c0 -15 -74 -159 -90 -175 -3 -3 -11\n-17 -19 -32 -8 -16 -18 -28 -23 -28 -4 0 -8 -4 -8 -10 0 -12 -15 -30 -97 -118\n-49 -53 -65 -64 -75 -54 -9 9 -9 12 3 12 21 0 72 58 65 75 -3 10 0 12 11 8 13\n-5 15 -2 10 11 -4 10 -3 15 3 11 11 -7 60 38 60 55 0 5 5 10 10 10 6 0 10 7\n10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15\n10 15 6 0 10 9 10 21 0 11 5 17 10 14 6 -4 10 5 10 20 0 15 4 24 10 20 6 -4\n10 5 10 20 0 15 4 24 10 20 6 -4 10 7 10 25 0 18 4 29 10 25 6 -3 10 -12 10\n-20z m-720 -51 c0 -9 -5 -12 -12 -8 -8 5 -9 0 -6 -14 4 -12 2 -20 -3 -16 -5 3\n-40 -27 -78 -65 -39 -39 -75 -71 -82 -71 -9 0 -9 -3 0 -14 10 -12 8 -13 -8 -9\n-12 3 -21 6 -21 7 0 6 196 203 203 204 4 1 7 -5 7 -14z m248 -43 c-7 -11 -16\n-21 -20 -21 -5 0 -8 -5 -8 -11 0 -20 -216 -239 -235 -239 -3 0 -15 -9 -27 -20\n-12 -11 -28 -20 -35 -20 -7 0 -13 -4 -13 -10 0 -5 -6 -10 -13 -10 -7 0 -23 -9\n-36 -21 -15 -14 -28 -18 -39 -13 -15 6 -14 8 6 11 12 3 22 9 22 14 0 5 7 9 15\n9 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15\n10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 5 10 11 10 16 0 41 29 34 40 -4 6 1 7\n11 3 13 -5 16 -3 11 10 -4 12 -2 14 10 10 12 -5 15 -2 10 10 -4 11 -2 14 7 11\n16 -6 40 21 31 35 -4 7 1 8 11 4 14 -5 16 -3 11 11 -4 10 -3 15 3 11 11 -7 80\n58 80 75 0 5 5 10 10 10 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 8 10 17 0 12 3\n14 11 6 8 -8 7 -17 -3 -32z m-1958 -26 c7 -9 8 -15 2 -15 -5 0 -12 7 -16 15\n-3 8 -4 15 -2 15 2 0 9 -7 16 -15z m2210 -30 c0 -8 -4 -15 -10 -15 -5 0 -10\n-7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0\n-10 -7 -10 -16 0 -8 -4 -12 -10 -9 -5 3 -10 -1 -10 -10 0 -10 -13 -29 -28 -43\n-16 -15 -31 -34 -34 -42 -2 -8 -7 -10 -11 -4 -3 6 16 38 43 72 28 33 50 64 50\n67 0 3 9 15 20 27 11 12 20 28 20 35 0 7 5 13 10 13 6 0 10 -7 10 -15z m-2160\n-25 c15 -16 33 -30 39 -30 6 0 11 -4 11 -10 0 -5 7 -10 16 -10 10 0 14 -6 11\n-14 -3 -7 8 -27 24 -42 24 -23 32 -26 38 -15 7 11 14 10 39 -8 17 -11 35 -21\n41 -21 6 0 11 -4 11 -10 0 -5 -7 -10 -15 -10 -8 0 -15 5 -15 10 0 6 -7 10 -15\n10 -8 0 -15 5 -15 10 0 6 -7 10 -15 10 -18 0 -20 -17 -2 -23 6 -2 9 -8 5 -12\n-6 -7 -143 124 -187 178 -23 29 -1 19 29 -13z m114 -85 c11 -8 17 -18 13 -21\n-3 -3 -16 3 -28 15 -26 24 -14 28 15 6z m1324 -3 c-10 -2 -18 -8 -18 -13 0 -5\n-7 -9 -15 -9 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0\n-5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15\n-10 0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20 -10 0 -5 -9 -10 -20 -10 -11 0 -20\n-4 -20 -10 0 -5 -12 -10 -26 -10 -14 0 -23 -4 -19 -10 4 -6 -7 -10 -24 -10\n-17 0 -31 -4 -31 -10 0 -5 -16 -10 -36 -10 -21 0 -33 -4 -29 -10 4 -6 -12 -10\n-40 -10 -28 0 -44 -4 -40 -10 4 -7 -67 -10 -205 -10 -138 0 -209 3 -205 10 4\n6 -12 10 -39 10 -25 0 -46 5 -46 10 0 6 -16 10 -35 10 -19 0 -35 5 -35 10 0 6\n-12 10 -26 10 -14 0 -23 4 -19 9 3 5 -9 11 -27 13 -28 3 -30 5 -14 13 11 5 26\n4 37 -3 10 -7 26 -12 34 -12 8 0 15 -4 15 -10 0 -5 13 -10 29 -10 17 0 33 -4\n36 -10 3 -5 23 -10 44 -10 20 0 42 -5 48 -11 14 -14 392 -14 407 1 5 5 25 10\n42 10 18 0 36 4 39 10 3 6 17 10 31 10 13 0 32 4 42 9 9 5 28 13 42 19 74 30\n171 82 208 112 33 27 57 38 67 32 6 -4 2 -8 -7 -10z m-1248 -92 c0 -5 6 -10\n13 -10 7 0 19 -9 27 -20 8 -11 20 -20 27 -20 7 0 13 -4 13 -10 0 -5 7 -10 15\n-10 8 0 15 -4 15 -10 0 -5 9 -10 21 -10 11 0 17 -4 14 -10 -3 -5 3 -10 14 -10\n12 0 21 -4 21 -10 0 -5 9 -10 20 -10 11 0 20 -4 20 -10 0 -5 11 -10 25 -10 14\n0 25 -4 25 -10 0 -5 14 -10 31 -10 17 0 28 -4 24 -10 -4 -6 8 -10 29 -10 20 0\n36 -4 36 -10 0 -5 16 -10 35 -10 19 0 35 -4 35 -10 0 -6 34 -10 83 -10 56 0\n77 -3 67 -10 -20 -13 -137 -13 -145 0 -3 5 -19 10 -35 10 -16 0 -32 4 -35 10\n-3 6 -17 10 -31 10 -13 0 -32 4 -42 9 -9 5 -30 14 -47 21 -16 7 -38 16 -47 21\n-10 5 -25 9 -33 9 -8 0 -15 4 -15 9 0 5 -8 11 -17 14 -23 7 -72 37 -97 60 -11\n9 -24 17 -28 17 -10 0 -58 46 -58 55 0 3 5 5 10 5 6 0 10 -4 10 -10z m80 0 c0\n-5 -9 -10 -21 -10 -11 0 -17 5 -14 10 3 6 13 10 21 10 8 0 14 -4 14 -10z\nm1730 -11 c0 -15 -26 -39 -34 -32 -3 4 -6 -1 -6 -11 0 -9 -4 -14 -10 -11 -5 3\n-10 -1 -10 -9 0 -9 -7 -16 -15 -16 -23 0 -18 11 22 52 38 39 53 47 53 27z\nm-1690 -9 c0 -5 -9 -10 -21 -10 -11 0 -17 5 -14 10 3 6 13 10 21 10 8 0 14 -4\n14 -10z m1760 -61 c0 -5 -3 -9 -7 -9 -5 0 -22 -14 -40 -30 -18 -17 -37 -30\n-42 -30 -6 0 -11 -4 -11 -10 0 -5 -6 -10 -13 -10 -7 0 -23 -9 -36 -21 -15 -14\n-28 -18 -39 -13 -15 6 -14 8 6 11 12 3 22 9 22 14 0 5 7 9 15 9 8 0 15 5 15\n10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 5 10 11 10 16 0 41 29 34 40 -4 6 1 7\n11 3 13 -5 16 -2 11 9 -4 12 -1 14 14 11 10 -3 19 -9 19 -14z m-170 -27 c-8\n-3 -27 -18 -42 -34 -14 -15 -31 -28 -37 -28 -6 0 -11 -4 -11 -10 0 -5 -7 -10\n-15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7\n-10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -25 0 -17 18 15 32 17 7\n30 16 30 20 0 5 6 8 13 8 11 0 35 18 106 77 14 11 30 19 35 15 6 -3 3 -8 -4\n-10z m-430 -12 c0 -5 -6 -10 -14 -10 -8 0 -18 5 -21 10 -3 6 3 10 14 10 12 0\n21 -4 21 -10z m-40 -20 c0 -5 -6 -10 -14 -10 -8 0 -18 5 -21 10 -3 6 3 10 14\n10 12 0 21 -4 21 -10z m-40 -20 c0 -5 -7 -10 -15 -10 -8 0 -24 -5 -34 -12 -11\n-7 -26 -8 -37 -3 -16 8 -14 10 14 13 18 2 30 8 27 13 -4 5 5 9 19 9 14 0 26\n-4 26 -10z m-105 -40 c-8 -13 -45 -13 -65 0 -11 7 -3 10 28 10 26 0 41 -4 37\n-10z m-70 -20 c-3 -5 -19 -10 -35 -10 -16 0 -32 -4 -35 -10 -8 -13 -105 -13\n-125 0 -10 7 7 10 58 10 41 0 72 4 72 10 0 6 16 10 36 10 21 0 33 -4 29 -10z\nm655 3 c0 -5 -23 -19 -51 -32 -37 -18 -53 -21 -62 -12 -8 8 -4 11 16 11 15 0\n27 5 27 10 0 6 9 10 20 10 11 0 20 5 20 10 0 6 7 10 15 10 8 0 15 -3 15 -7z\nm-855 -43 c-8 -13 -185 -13 -205 0 -10 7 21 10 98 10 73 0 111 -4 107 -10z\nm670 0 c3 -5 -3 -10 -14 -10 -12 0 -21 -4 -21 -10 0 -5 11 -10 25 -10 14 0 25\n5 25 10 0 6 11 10 25 10 14 0 25 -4 25 -10 0 -5 -9 -10 -20 -10 -11 0 -29 -4\n-40 -10 -11 -5 -29 -14 -40 -20 -11 -5 -31 -10 -44 -10 -14 0 -28 -4 -31 -10\n-3 -5 -26 -10 -51 -10 -24 0 -44 -4 -44 -10 0 -5 -19 -10 -42 -10 -32 0 -39 3\n-28 10 8 5 27 10 42 10 15 0 30 5 33 10 3 6 17 10 30 10 13 0 25 3 27 8 3 7\n116 69 130 71 4 1 10 -3 13 -9z\"/><path d=\"M2015 100 c-4 -6 5 -10 19 -10 14 0 26 5 26 10 0 6 -9 10 -19 10 -11\n0 -23 -4 -26 -10z\"/><path d=\"M1975 80 c-3 -5 -2 -10 4 -10 5 0 13 5 16 10 3 6 2 10 -4 10 -5 0\n-13 -4 -16 -10z\"/><path d=\"M1634 1741 c-47 -25 -66 -42 -114 -101 -54 -66 -96 -106 -132 -126\n-37 -20 -35 -27 12 -42 57 -17 112 -15 162 7 49 22 77 46 132 115 54 67 82 93\n116 111 40 20 38 30 -9 43 -53 16 -130 13 -167 -7z m131 -1 c3 -5 18 -10 33\n-10 24 -1 25 -2 9 -11 -14 -8 -22 -8 -30 0 -6 6 -33 11 -60 11 -29 0 -46 4\n-42 10 3 6 24 10 45 10 21 0 42 -4 45 -10z m-95 -20 c11 -7 7 -10 -17 -10 -18\n0 -33 -4 -33 -10 0 -5 -5 -10 -11 -10 -13 0 -34 -21 -41 -40 -3 -9 -7 -10 -11\n-3 -4 6 5 22 19 34 14 13 31 29 37 36 15 15 37 16 57 3z m110 -14 c0 -2 -25\n-28 -55 -57 -30 -30 -55 -58 -55 -63 0 -9 -34 -43 -79 -78 -11 -10 -32 -18\n-46 -18 -13 0 -27 -4 -30 -10 -3 -5 -21 -10 -40 -10 -19 0 -37 5 -40 10 -3 6\n-21 10 -38 11 -32 0 -32 0 -7 12 14 6 49 35 79 64 29 29 55 53 57 53 15 0 -4\n-29 -46 -70 -27 -27 -50 -51 -50 -54 0 -3 20 -6 45 -6 25 0 45 5 45 10 0 6 14\n10 30 10 17 0 30 5 30 10 0 6 5 10 10 10 14 0 60 46 60 60 0 5 5 10 11 10 6 0\n9 9 6 19 -3 12 0 18 7 16 6 -2 27 13 46 35 29 33 60 51 60 36z m-230 -82 c0\n-8 -4 -12 -10 -9 -5 3 -10 10 -10 16 0 5 5 9 10 9 6 0 10 -7 10 -16z\"/></g><g transform=\"translate(0.000000,320.000000) scale(0.100000,-0.100000)\" fill=\"#F53D3C\"><path d=\"M1310 3160 c0 -5 -20 -10 -44 -10 -25 0 -48 -4 -51 -10 -3 -5 -17\n-10 -31 -10 -13 0 -34 -5 -47 -12 -48 -24 -57 -28 -77 -28 -11 0 -20 -4 -20\n-10 0 -5 11 -10 25 -10 14 0 25 5 25 10 0 6 11 10 25 10 14 0 25 -4 25 -10 0\n-5 -10 -10 -22 -10 -15 0 -19 -3 -12 -10 7 -7 31 0 75 22 35 18 66 36 67 41 2\n4 14 7 27 7 13 0 27 5 30 10 3 6 18 10 33 10 15 0 34 5 42 10 11 7 4 10 -27\n10 -24 0 -43 -4 -43 -10z m-85 -40 c-3 -5 -11 -10 -16 -10 -6 0 -7 5 -4 10 3\n6 11 10 16 10 6 0 7 -4 4 -10z m-40 -20 c-3 -5 -15 -10 -26 -10 -10 0 -19 5\n-19 10 0 6 12 10 26 10 14 0 23 -4 19 -10z\"/><path d=\"M963 3046 c-44 -22 -55 -36 -28 -36 8 0 15 5 15 10 0 6 9 10 20 10\n11 0 20 5 20 10 0 6 12 10 26 10 14 0 23 4 19 10 -9 14 -23 11 -72 -14z\"/><path d=\"M1775 3060 c-4 -6 34 -10 107 -10 77 0 108 3 98 10 -20 13 -197 13\n-205 0z\"/><path d=\"M1070 3040 c0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10\n-15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -5 -15 -11 0 -6 -9\n-9 -19 -6 -15 3 -18 1 -14 -11 5 -11 2 -14 -11 -9 -10 4 -15 3 -11 -3 7 -12\n-18 -40 -36 -40 -10 0 -10 -3 -2 -11 8 -8 19 -4 39 14 70 62 90 77 102 77 6 0\n12 3 12 8 0 4 14 13 30 20 32 14 40 32 15 32 -8 0 -15 -4 -15 -10z\"/><path d=\"M1645 3040 c-3 -5 -19 -10 -35 -10 -16 0 -32 -4 -35 -10 -3 -5 -19\n-10 -35 -10 -16 0 -32 -4 -35 -10 -4 -6 8 -10 29 -10 20 0 36 5 36 10 0 6 16\n10 35 10 19 0 35 5 35 10 0 6 31 10 73 10 50 0 67 3 57 10 -20 13 -117 13\n-125 0z\"/><path d=\"M1990 3040 c-10 -7 11 -10 68 -10 48 0 82 -4 82 -10 0 -5 16 -10 35\n-10 19 0 35 -4 35 -10 0 -5 16 -10 36 -10 21 0 33 -4 29 -10 -4 -6 7 -10 24\n-10 17 0 31 -4 31 -10 0 -5 11 -10 25 -10 14 0 25 -4 25 -10 0 -5 9 -10 20\n-10 11 0 20 5 20 10 0 6 -7 10 -15 10 -8 0 -23 4 -33 9 -9 5 -30 14 -47 21\n-16 7 -38 16 -47 21 -10 5 -29 9 -42 9 -14 0 -28 5 -31 10 -3 6 -19 10 -35 10\n-16 0 -32 5 -35 10 -8 13 -125 13 -145 0z\"/><path d=\"M866 2989 c-11 -10 -25 -19 -33 -19 -7 0 -13 -4 -13 -10 0 -5 -5 -10\n-11 -10 -5 0 -24 -13 -42 -30 -18 -16 -35 -30 -39 -30 -16 0 -7 -18 11 -23 15\n-3 18 -1 14 11 -5 11 -2 14 11 9 10 -4 15 -3 11 3 -7 11 18 40 34 40 6 0 11 5\n11 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 9 10\n21 10 11 0 17 5 14 10 -9 15 -28 11 -49 -11z\"/><path d=\"M1445 2980 c-3 -5 -15 -10 -26 -10 -10 0 -19 -4 -19 -10 0 -5 12 -10\n26 -10 14 0 23 4 19 10 -4 6 7 10 25 10 18 0 29 4 25 10 -3 6 -15 10 -25 10\n-10 0 -22 -4 -25 -10z\"/><path d=\"M1360 2940 c0 -5 9 -10 21 -10 11 0 17 5 14 10 -3 6 -13 10 -21 10\n-8 0 -14 -4 -14 -10z\"/><path d=\"M1318 2923 c-4 -10 -57 -42 -80 -50 -22 -7 -24 -23 -3 -23 8 0 15 5\n15 10 0 6 9 10 20 10 11 0 20 5 20 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 9 10\n21 10 11 0 17 5 14 10 -7 12 -32 13 -37 3z\"/><path d=\"M1825 2920 c4 -6 -13 -10 -45 -10 -32 0 -49 -4 -45 -10 4 -6 -8 -10\n-29 -10 -20 0 -36 -4 -36 -10 0 -5 -12 -10 -27 -10 -21 0 -24 -3 -15 -12 10\n-10 17 -10 32 0 11 6 31 12 44 12 14 0 28 5 31 10 3 6 24 10 45 10 21 0 42 5\n45 10 4 6 82 10 200 10 118 0 196 -4 200 -10 3 -5 24 -10 45 -10 21 0 42 -4\n45 -10 3 -5 19 -10 36 -10 16 0 29 -4 29 -10 0 -5 7 -10 15 -10 8 0 24 -5 34\n-12 11 -7 26 -8 37 -3 16 8 14 10 -14 13 -18 2 -30 8 -27 13 4 5 -5 9 -19 9\n-14 0 -26 5 -26 10 0 6 -16 10 -35 10 -19 0 -35 5 -35 10 0 6 -21 10 -46 10\n-27 0 -43 4 -39 10 4 7 -65 10 -200 10 -135 0 -204 -3 -200 -10z\"/><path d=\"M2425 2920 c-3 -5 3 -10 14 -10 12 0 21 -4 21 -10 0 -5 7 -10 15 -10\n8 0 15 -4 15 -10 0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 6 -10 13 -10 7 0\n19 -9 27 -20 8 -11 20 -20 26 -20 7 0 14 -6 17 -12 2 -7 8 -10 12 -6 8 7 -38\n58 -53 58 -4 0 -17 8 -28 18 -10 9 -31 23 -46 31 -16 8 -28 18 -28 23 0 11\n-28 10 -35 -2z\"/><path d=\"M850 2874 c0 -8 -4 -12 -10 -9 -5 3 -10 -2 -10 -11 0 -10 -3 -15 -6\n-11 -8 7 -34 -17 -34 -32 0 -20 15 -12 53 27 40 41 45 52 22 52 -8 0 -15 -7\n-15 -16z\"/><path d=\"M639 2799 c-35 -39 -70 -77 -76 -84 -7 -8 -13 -18 -13 -24 0 -6 -4\n-11 -10 -11 -5 0 -10 -6 -10 -13 0 -7 -8 -22 -17 -33 -47 -52 -107 -179 -97\n-201 6 -14 9 -11 12 15 2 18 8 30 13 27 5 -4 9 6 9 20 0 15 4 24 10 20 6 -4\n10 5 10 20 0 15 4 24 10 20 6 -3 10 3 10 14 0 12 5 21 10 21 6 0 10 7 10 15 0\n8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6\n0 10 5 10 10 0 17 49 62 60 55 6 -4 7 1 3 11 -5 13 -3 16 10 11 11 -4 14 -2\n11 8 -7 16 43 75 63 75 8 0 11 5 8 10 -11 18 -20 11 -86 -61z\"/><path d=\"M1172 2830 c-12 -11 -24 -20 -27 -20 -20 0 -235 -219 -235 -240 0 -5\n-3 -10 -8 -10 -16 0 -34 -42 -23 -53 8 -8 11 -6 11 6 0 9 5 17 10 17 6 0 10 7\n10 15 0 8 5 15 10 15 6 0 10 5 10 10 0 17 49 62 60 55 6 -4 7 1 3 11 -5 13 -3\n16 10 11 10 -4 14 -2 11 6 -6 17 41 61 55 53 7 -5 8 -1 4 10 -5 13 -3 16 10\n11 12 -4 14 -2 10 10 -5 13 -2 15 11 10 10 -4 15 -3 11 3 -7 11 18 40 34 40 6\n0 11 5 11 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 16 10 8 0 12 5 9 10 -9\n15 -19 12 -43 -10z\"/><path d=\"M1570 2840 c0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20 -10 0 -5 -9 -10\n-20 -10 -11 0 -20 -4 -20 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5\n-7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10\n0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -16 -10 -8 0 -12 -4 -9\n-10 6 -10 35 3 69 33 11 9 26 17 33 17 7 0 13 4 13 9 0 5 8 11 18 14 9 4 36\n18 60 32 23 14 49 25 57 25 7 0 17 5 20 10 4 6 -5 10 -19 10 -14 0 -26 -4 -26\n-10z\"/><path d=\"M2480 2820 c0 -5 6 -10 14 -10 8 0 18 5 21 10 3 6 -3 10 -14 10 -12\n0 -21 -4 -21 -10z\"/><path d=\"M2520 2800 c0 -5 6 -10 14 -10 8 0 18 5 21 10 3 6 -3 10 -14 10 -12\n0 -21 -4 -21 -10z\"/><path d=\"M770 2790 c0 -7 -13 -25 -30 -40 -16 -15 -30 -33 -30 -39 0 -6 -4\n-11 -10 -11 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0\n-8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10\n-15 0 -8 5 -15 10 -15 6 0 10 6 10 13 0 7 9 23 20 35 11 12 20 25 20 29 0 4\n14 24 31 43 53 61 70 88 59 95 -5 3 -10 1 -10 -5z\"/><path d=\"M2560 2780 c0 -5 5 -10 11 -10 6 0 24 -10 41 -21 25 -18 32 -19 39\n-8 6 11 14 8 38 -15 16 -15 27 -35 24 -42 -3 -8 1 -14 11 -14 9 0 16 -4 16\n-10 0 -5 5 -10 11 -10 6 0 24 -14 40 -31 16 -18 32 -29 35 -26 3 2 -38 49 -91\n102 -52 54 -99 94 -103 90 -4 -4 -1 -10 6 -12 17 -6 15 -23 -3 -23 -8 0 -15 5\n-15 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -7 10 -15 10 -8 0 -15 -4 -15\n-10z\"/><path d=\"M2660 2724 c0 -9 33 -33 44 -34 6 0 0 9 -12 20 -22 21 -32 25 -32 14z\"/><path d=\"M1311 2684 c9 -11 9 -14 0 -14 -7 0 -43 -32 -82 -71 -38 -38 -73 -68\n-78 -65 -5 4 -7 -4 -3 -16 3 -14 2 -19 -6 -14 -7 4 -12 1 -12 -8 0 -9 1 -16 3\n-16 3 0 207 203 207 206 0 1 -9 4 -21 7 -16 4 -18 3 -8 -9z\"/><path d=\"M1935 2680 c-4 -7 57 -10 175 -10 118 0 179 -3 175 -10 -4 -6 13 -10\n44 -10 28 0 51 -4 51 -10 0 -5 14 -10 30 -10 17 0 30 5 30 10 0 6 -13 10 -29\n10 -17 0 -33 5 -36 10 -3 6 -24 10 -45 10 -21 0 -42 5 -45 10 -4 6 -73 10\n-175 10 -102 0 -171 -4 -175 -10z\"/><path d=\"M1845 2660 c-4 -6 14 -10 47 -10 38 0 49 3 38 10 -20 13 -77 13 -85\n0z\"/><path d=\"M1785 2640 c-4 -6 7 -10 25 -10 18 0 29 4 25 10 -3 6 -15 10 -25 10\n-10 0 -22 -4 -25 -10z\"/><path d=\"M1703 2606 c-44 -22 -55 -36 -28 -36 8 0 15 5 15 10 0 6 9 10 20 10\n11 0 20 5 20 10 0 6 12 10 26 10 14 0 23 4 19 10 -9 14 -23 11 -72 -14z\"/><path d=\"M2445 2620 c-4 -6 7 -10 25 -10 18 0 29 -4 25 -10 -4 -6 5 -10 19\n-10 14 0 26 5 26 10 0 6 -9 10 -19 10 -11 0 -23 5 -26 10 -3 6 -15 10 -25 10\n-10 0 -22 -4 -25 -10z\"/><path d=\"M2545 2580 c-4 -6 5 -10 19 -10 14 0 26 -4 26 -10 0 -5 7 -10 15 -10\n8 0 15 -4 15 -10 0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 7 -10 15 -10 25 0\n17 18 -15 32 -16 7 -30 16 -30 20 0 5 -7 8 -15 8 -8 0 -15 5 -15 10 0 6 -9 10\n-19 10 -11 0 -23 -4 -26 -10z\"/><path d=\"M610 2561 c0 -12 -4 -21 -10 -21 -5 0 -10 -9 -10 -21 0 -11 -4 -17\n-10 -14 -6 4 -10 -5 -10 -19 0 -14 -4 -26 -10 -26 -5 0 -10 -11 -10 -25 0 -14\n-4 -25 -10 -25 -5 0 -10 -14 -10 -31 0 -17 4 -28 10 -24 6 3 10 17 10 30 0 13\n5 27 10 30 6 3 10 15 10 26 0 10 5 19 10 19 6 0 10 6 10 13 0 18 24 67 33 67\n11 0 9 28 -3 35 -5 3 -10 -3 -10 -14z\"/><path d=\"M2830 2576 c0 -2 7 -9 15 -16 13 -11 14 -10 9 4 -5 14 -24 23 -24 12z\"/><path d=\"M1618 2556 c-22 -16 -23 -26 -3 -26 8 0 15 5 15 10 0 6 7 10 16 10 8\n0 12 5 9 10 -8 13 -16 12 -37 -4z\"/><path d=\"M1507 2463 c-79 -81 -137 -153 -137 -170 0 -7 -4 -13 -10 -13 -5 0\n-10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -9 -10 -19 0 -11 5 -23 10 -26 6\n-4 10 5 10 19 0 14 5 26 10 26 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15\n0 8 5 15 10 15 6 0 10 9 10 21 0 11 5 17 10 14 6 -3 10 -1 10 5 0 17 49 62 60\n55 6 -4 7 1 3 11 -5 13 -3 16 10 11 12 -4 14 -2 10 10 -5 12 -2 15 10 10 12\n-4 14 -2 10 10 -5 12 -2 15 10 10 12 -4 14 -2 10 10 -5 12 -2 15 10 10 11 -4\n14 -2 10 9 -3 9 1 14 12 14 9 0 13 5 10 10 -11 18 -21 11 -88 -57z\"/><path d=\"M2685 2500 c-3 -5 -1 -10 5 -10 17 0 42 -28 36 -39 -3 -5 3 -7 14 -4\n26 7 25 11 -7 39 -31 26 -39 29 -48 14z\"/><path d=\"M844 2477 c-6 -12 -31 -59 -54 -104 -30 -59 -40 -87 -34 -100 6 -15\n9 -12 12 15 2 18 8 30 13 27 5 -4 9 6 9 20 0 15 4 24 10 20 6 -4 10 5 10 20 0\n15 4 24 10 20 6 -4 10 5 10 20 0 15 4 24 10 20 6 -3 10 3 10 14 0 12 5 21 10\n21 6 0 10 7 10 15 0 22 -13 18 -26 -8z\"/><path d=\"M1110 2466 c0 -9 -4 -16 -10 -16 -5 0 -10 -7 -10 -15 0 -8 -4 -15\n-10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 5\n-15 10 -15 6 0 10 6 10 13 0 6 14 28 30 47 32 38 35 46 20 55 -5 3 -10 -1 -10\n-9z\"/><path d=\"M2755 2440 c-3 -5 1 -10 9 -10 9 0 16 5 16 10 0 6 -4 10 -9 10 -6 0\n-13 -4 -16 -10z\"/><path d=\"M2785 2420 c-3 -5 -1 -10 5 -10 7 0 25 -14 41 -31 16 -18 32 -29 35\n-26 3 2 -5 15 -19 28 -43 43 -55 51 -62 39z\"/><path d=\"M390 2401 c0 -11 -4 -23 -10 -26 -5 -3 -10 -19 -10 -35 0 -16 -4 -32\n-10 -35 -5 -3 -10 -17 -10 -30 0 -13 -4 -27 -10 -30 -5 -3 -10 -24 -10 -45 0\n-21 5 -42 10 -45 6 -4 10 13 10 44 0 28 5 51 10 51 6 0 10 14 10 30 0 17 5 30\n10 30 6 0 10 16 10 36 0 21 4 33 10 29 6 -4 10 5 10 19 0 14 -4 26 -10 26 -5\n0 -10 -9 -10 -19z\"/><path d=\"M1030 2341 c0 -12 -4 -19 -10 -16 -6 4 -10 -5 -10 -20 0 -15 -4 -24\n-10 -20 -6 4 -10 -5 -10 -20 0 -15 -4 -24 -10 -20 -6 4 -10 -5 -10 -19 0 -14\n5 -26 10 -26 6 0 10 6 10 14 0 8 14 40 30 72 21 39 27 61 20 68 -7 7 -10 3\n-10 -13z\"/><path d=\"M510 2315 c0 -22 -4 -34 -10 -30 -6 4 -10 -17 -10 -57 0 -44 3 -59\n10 -48 5 8 10 34 10 57 0 23 5 45 10 48 6 3 10 17 10 30 0 13 -4 27 -10 30 -6\n4 -10 -8 -10 -30z\"/><path d=\"M2870 2330 c0 -5 5 -10 11 -10 6 0 9 -9 6 -20 -3 -11 -1 -17 4 -14\n11 6 39 -19 39 -36 0 -6 5 -8 10 -5 16 10 12 19 -24 58 -35 38 -46 45 -46 27z\"/><path d=\"M157 2277 c-11 -29 -9 -43 4 -30 6 6 9 19 7 29 -3 18 -4 18 -11 1z\"/><path d=\"M730 2236 c0 -14 -4 -28 -10 -31 -5 -3 -10 -17 -10 -30 0 -13 -4 -27\n-10 -30 -5 -3 -10 -21 -10 -40 0 -19 -4 -37 -10 -40 -13 -8 -13 -75 0 -95 7\n-11 10 2 10 43 0 31 5 57 10 57 6 0 10 18 10 40 0 22 5 40 10 40 6 0 10 14 10\n30 0 17 5 30 10 30 6 0 10 11 10 25 0 14 -4 25 -10 25 -5 0 -10 -11 -10 -24z\"/><path d=\"M2950 2225 c0 -8 5 -15 10 -15 6 0 10 -8 10 -17 0 -12 3 -14 11 -6 8\n8 7 17 -3 32 -15 25 -28 27 -28 6z\"/><path d=\"M136 2215 c-4 -11 -12 -28 -17 -37 -5 -10 -9 -27 -9 -38 0 -11 -4\n-20 -10 -20 -5 0 -10 -12 -10 -26 0 -14 4 -23 10 -19 6 4 10 -6 10 -22 0 -22\n2 -25 10 -13 5 8 10 40 10 71 0 30 5 60 11 66 6 6 9 21 7 34 -4 23 -5 23 -12\n4z\"/><path d=\"M950 2170 c0 -18 -4 -29 -10 -25 -6 4 -10 -8 -10 -30 0 -22 -4 -34\n-10 -30 -6 4 -10 -10 -10 -35 0 -25 4 -39 10 -35 6 3 10 19 10 35 0 16 5 32\n10 35 6 3 10 17 10 30 0 13 5 27 10 30 6 3 10 15 10 25 0 10 -4 22 -10 25 -6\n4 -10 -7 -10 -25z\"/><path d=\"M1310 2181 c0 -11 -4 -23 -10 -26 -5 -3 -10 -17 -10 -30 0 -13 -4\n-27 -10 -30 -5 -3 -10 -19 -10 -35 0 -16 -4 -32 -10 -35 -13 -8 -13 -75 0 -95\n7 -11 10 2 10 43 0 31 5 57 10 57 6 0 10 16 10 36 0 21 4 33 10 29 6 -4 10 8\n10 30 0 22 4 34 10 30 6 -4 10 5 10 19 0 14 -4 26 -10 26 -5 0 -10 -9 -10 -19z\"/><path d=\"M470 1967 c0 -143 3 -216 10 -212 13 8 13 395 0 415 -6 10 -10 -59\n-10 -203z\"/><path d=\"M2990 2165 c0 -8 5 -15 10 -15 6 0 10 -9 10 -20 0 -11 5 -20 10 -20\n6 0 10 -9 10 -20 0 -11 5 -20 10 -20 6 0 10 -9 10 -20 0 -11 5 -20 10 -20 6 0\n10 -14 10 -31 0 -16 4 -28 9 -24 5 3 11 -9 13 -27 3 -27 6 -30 12 -15 5 11 4\n28 -2 40 -80 170 -98 206 -104 207 -5 0 -8 -7 -8 -15z\"/><path d=\"M2683 2155 c-15 -17 -17 -45 -3 -45 6 0 10 -9 10 -21 0 -11 5 -17 10\n-14 6 4 10 -5 10 -20 0 -15 4 -24 10 -20 6 4 10 -5 10 -20 0 -15 4 -24 10 -20\n6 4 10 -5 10 -19 0 -14 5 -26 10 -26 6 0 10 -12 10 -27 0 -21 3 -24 12 -15 8\n8 9 18 1 34 -47 100 -79 164 -85 166 -15 7 -8 42 8 42 32 0 224 -222 224 -258\n0 -6 3 -12 8 -14 10 -4 52 -87 52 -104 0 -8 5 -14 10 -14 6 0 10 12 10 26 0\n14 -4 23 -10 19 -6 -4 -10 5 -10 20 0 15 -4 24 -10 20 -5 -3 -10 3 -10 14 0\n12 -4 21 -10 21 -5 0 -10 7 -10 15 0 8 -4 15 -10 15 -5 0 -10 8 -10 18 0 10\n-9 24 -20 32 -11 8 -20 20 -20 27 0 7 -5 13 -11 13 -6 0 -9 9 -6 20 3 11 1 18\n-4 14 -5 -3 -40 27 -78 65 -72 73 -87 81 -108 56z\"/><path d=\"M317 2143 c-11 -10 -8 -96 3 -113 7 -11 10 5 10 53 0 67 -1 73 -13\n60z\"/><path d=\"M78 2054 c-5 -4 -8 -20 -8 -35 0 -15 -4 -31 -10 -34 -5 -3 -10 -24\n-10 -45 0 -21 5 -42 10 -45 6 -4 10 13 10 44 0 27 5 53 10 56 6 4 10 -41 10\n-127 0 -90 3 -128 10 -118 13 19 13 273 1 265 -5 -3 -11 6 -13 21 -2 14 -6 22\n-10 18z\"/><path d=\"M296 2014 c-10 -26 -6 -298 4 -314 6 -10 10 42 10 158 0 94 -2 172\n-4 172 -2 0 -7 -7 -10 -16z\"/><path d=\"M1730 2020 c0 -5 -14 -10 -31 -10 -17 0 -28 -4 -24 -10 4 -6 -5 -10\n-20 -10 -15 0 -24 -4 -20 -10 3 -6 -4 -10 -16 -10 -16 0 -20 -3 -13 -10 10\n-10 26 -5 116 41 24 12 214 11 238 -1 11 -5 29 -14 40 -20 11 -5 26 -10 35\n-10 8 0 45 -29 82 -65 37 -36 69 -65 70 -65 13 0 -5 28 -42 65 -24 25 -49 45\n-55 45 -5 0 -10 5 -10 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -12 10 -26\n10 -14 0 -23 4 -19 10 4 6 -7 10 -24 10 -17 0 -31 5 -31 10 0 6 -43 10 -110\n10 -67 0 -110 -4 -110 -10z\"/><path d=\"M891 1928 c1 -57 4 -75 9 -58 12 36 12 128 0 135 -6 4 -10 -24 -9\n-77z\"/><path d=\"M656 1954 c-10 -27 -7 -412 4 -419 7 -4 10 70 10 214 0 122 -2 221\n-4 221 -2 0 -7 -7 -10 -16z\"/><path d=\"M1571 1944 c9 -11 9 -14 -1 -14 -6 0 -29 -18 -51 -41 -21 -22 -43\n-38 -47 -35 -5 3 -7 -6 -4 -21 3 -18 1 -24 -7 -19 -6 4 -11 1 -11 -8 0 -9 -4\n-16 -10 -16 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0\n-8 -4 -15 -10 -15 -5 0 -10 -9 -10 -21 0 -11 -4 -17 -10 -14 -5 3 -10 1 -10\n-5 0 -17 -28 -42 -40 -35 -6 4 -7 -1 -3 -11 5 -14 3 -16 -11 -11 -10 4 -15 3\n-11 -3 7 -11 -18 -40 -34 -40 -6 0 -11 -4 -11 -10 0 -5 -12 -10 -26 -10 -14 0\n-23 -4 -19 -10 3 -5 15 -10 26 -10 10 0 19 5 19 10 0 6 6 10 13 10 15 0 97 72\n97 86 1 5 14 25 30 44 17 19 30 40 30 47 0 7 5 13 10 13 6 0 10 5 10 11 0 16\n81 113 117 140 38 28 40 35 12 42 -16 4 -18 3 -8 -9z\"/><path d=\"M1236 1914 c-9 -24 -7 -107 4 -124 7 -10 10 9 10 63 0 78 -3 90 -14\n61z\"/><path d=\"M3110 1884 c0 -21 4 -33 10 -29 6 4 10 -12 10 -40 0 -28 4 -44 10\n-40 6 3 10 21 10 40 0 19 -4 37 -10 40 -5 3 -10 19 -10 36 0 16 -4 29 -10 29\n-5 0 -10 -16 -10 -36z\"/><path d=\"M30 1800 c0 -60 4 -100 10 -100 6 0 10 40 10 100 0 60 -4 100 -10\n100 -6 0 -10 -40 -10 -100z\"/><path d=\"M2790 1875 c0 -14 5 -25 10 -25 6 0 10 -14 10 -31 0 -17 4 -28 10\n-24 6 4 10 -8 10 -29 0 -20 5 -36 10 -36 6 0 10 -23 10 -51 0 -31 4 -48 10\n-44 6 4 10 -21 10 -67 0 -51 3 -68 10 -58 13 20 13 117 0 125 -5 3 -10 24 -10\n45 0 21 -4 42 -10 45 -5 3 -10 17 -10 31 0 13 -5 34 -12 47 -24 48 -28 57 -28\n77 0 11 -4 20 -10 20 -5 0 -10 -11 -10 -25z\"/><path d=\"M872 1790 c0 -62 3 -86 8 -70 4 14 8 45 8 70 0 25 -4 56 -8 70 -5 16\n-8 -8 -8 -70z\"/><path d=\"M2196 1841 c-4 -7 -5 -15 -2 -18 9 -9 19 4 14 18 -4 11 -6 11 -12 0z\"/><path d=\"M2528 1843 c7 -3 16 -2 19 1 4 3 -2 6 -13 5 -11 0 -14 -3 -6 -6z\"/><path d=\"M2490 1800 c0 -16 5 -30 10 -30 6 0 10 -23 10 -51 0 -31 4 -48 10\n-44 6 3 10 26 10 51 0 24 -4 44 -10 44 -5 0 -10 14 -10 30 0 17 -4 30 -10 30\n-5 0 -10 -13 -10 -30z\"/><path d=\"M2550 1823 c1 -11 26 -43 34 -43 11 0 6 21 -8 36 -16 15 -26 18 -26\n7z\"/><path d=\"M2217 1813 c-6 -10 3 -34 44 -115 5 -10 9 -29 9 -42 0 -14 5 -28 10\n-31 6 -3 10 -37 10 -75 0 -38 5 -72 10 -75 6 -4 10 23 10 75 0 52 -4 79 -10\n75 -6 -4 -10 8 -10 29 0 20 -4 36 -10 36 -5 0 -10 14 -10 31 0 17 -4 28 -10\n24 -6 -4 -10 5 -10 20 0 14 -4 24 -9 20 -5 -3 -11 5 -13 17 -2 15 -6 19 -11\n11z\"/><path d=\"M1218 1777 c-5 -10 -8 -32 -8 -47 0 -16 -4 -32 -10 -35 -5 -3 -10\n-13 -10 -21 0 -9 -14 -35 -30 -60 -17 -24 -28 -44 -25 -44 13 0 55 50 55 65 0\n8 5 15 10 15 6 0 10 11 10 24 0 13 5 26 11 28 6 2 9 23 7 48 -2 32 -5 40 -10\n27z\"/><path d=\"M2595 1766 c-4 -10 -4 -21 1 -25 14 -9 34 -49 34 -66 0 -8 5 -15 10\n-15 6 0 10 12 10 26 0 14 -4 23 -10 19 -5 -3 -10 3 -10 14 0 12 -4 21 -9 21\n-5 0 -11 10 -14 23 -3 20 -4 20 -12 3z\"/><path d=\"M3150 1676 c0 -57 4 -96 10 -96 6 0 10 36 10 89 0 50 -4 93 -10 96\n-6 4 -10 -28 -10 -89z\"/><path d=\"M3016 1747 c-5 -11 -4 -23 3 -30 6 -6 11 -21 11 -33 0 -13 5 -26 10\n-29 6 -4 10 7 10 24 0 17 -4 31 -9 31 -5 0 -11 12 -13 28 -4 23 -5 24 -12 9z\"/><path d=\"M110 1685 c0 -49 3 -65 10 -55 5 8 10 33 10 55 0 22 -5 47 -10 55 -7\n10 -10 -6 -10 -55z\"/><path d=\"M490 1700 c0 -32 4 -49 10 -45 6 4 10 -8 10 -29 0 -20 5 -36 10 -36\n6 0 10 -12 10 -27 0 -21 3 -24 12 -15 10 10 10 17 0 32 -6 11 -12 31 -12 44 0\n14 -4 28 -10 31 -5 3 -10 24 -10 45 0 21 -4 42 -10 45 -6 4 -10 -13 -10 -45z\"/><path d=\"M1675 1740 c-4 -6 13 -10 42 -10 27 0 54 -5 60 -11 8 -8 16 -8 30 0\n16 9 15 10 -9 11 -15 0 -30 5 -33 10 -3 6 -24 10 -45 10 -21 0 -42 -4 -45 -10z\"/><path d=\"M891 1652 c-1 -53 3 -81 9 -77 6 4 10 -8 10 -29 0 -20 5 -36 10 -36\n6 0 10 -14 10 -31 0 -17 4 -28 10 -24 6 3 10 -3 10 -14 0 -12 4 -21 9 -21 5 0\n11 -10 14 -22 3 -21 4 -21 12 -4 4 10 4 21 -1 25 -5 3 -15 20 -23 36 -7 17\n-17 38 -22 47 -5 10 -9 29 -9 42 0 14 -4 28 -10 31 -5 3 -10 30 -11 58 -2 94\n-17 110 -18 19z\"/><path d=\"M1613 1717 c-6 -7 -23 -23 -37 -36 -14 -12 -23 -28 -19 -34 4 -7 8\n-6 11 3 7 19 28 40 41 40 6 0 11 5 11 10 0 6 15 10 33 10 24 0 28 3 17 10 -20\n13 -42 12 -57 -3z\"/><path d=\"M1720 1670 c-19 -22 -40 -37 -46 -35 -7 2 -10 -4 -7 -16 3 -10 0 -19\n-6 -19 -6 0 -11 -5 -11 -10 0 -14 -46 -60 -60 -60 -5 0 -10 -4 -10 -10 0 -5\n-13 -10 -30 -10 -16 0 -30 -4 -30 -10 0 -5 -20 -10 -45 -10 -25 0 -45 3 -45 6\n0 3 23 27 50 54 42 41 61 70 46 70 -2 0 -28 -24 -57 -53 -30 -29 -65 -58 -79\n-64 -25 -12 -25 -12 7 -12 17 -1 35 -5 38 -11 3 -5 21 -10 40 -10 19 0 37 5\n40 10 3 6 17 10 30 10 14 0 35 8 46 18 45 35 79 69 79 78 0 5 25 33 55 63 30\n29 55 55 55 57 0 15 -31 -3 -60 -36z\"/><path d=\"M318 1687 c-11 -27 -10 -115 2 -122 6 -3 10 -24 10 -46 0 -21 5 -39\n10 -39 6 0 10 -14 10 -30 0 -29 3 -38 28 -87 7 -13 12 -32 12 -43 0 -11 5 -20\n10 -20 6 0 10 11 10 25 0 14 -4 25 -10 25 -5 0 -10 14 -10 31 0 17 -4 28 -10\n24 -6 -4 -10 10 -10 34 0 23 -4 41 -10 41 -5 0 -10 21 -10 46 0 26 -4 43 -10\n39 -5 -3 -10 24 -12 67 -2 45 -6 66 -10 55z\"/><path d=\"M0 1680 c0 -5 5 -10 10 -10 6 0 10 5 10 10 0 6 -4 10 -10 10 -5 0\n-10 -4 -10 -10z\"/><path d=\"M1996 1661 c-9 -14 84 -18 103 -4 13 10 6 12 -41 13 -31 0 -59 -4\n-62 -9z\"/><path d=\"M2530 1448 c0 -148 4 -218 10 -208 13 20 13 417 0 425 -7 4 -10 -71\n-10 -217z\"/><path d=\"M2656 1647 c-5 -11 -4 -23 3 -30 6 -6 11 -21 11 -33 0 -13 5 -26 10\n-29 6 -4 10 7 10 24 0 17 -4 31 -9 31 -5 0 -11 12 -13 28 -4 23 -5 24 -12 9z\"/><path d=\"M0 1640 c0 -5 5 -10 10 -10 6 0 10 5 10 10 0 6 -4 10 -10 10 -5 0\n-10 -4 -10 -10z\"/><path d=\"M1940 1640 c0 -5 -7 -10 -15 -10 -15 0 -115 -95 -115 -110 0 -5 5\n-12 10 -15 6 -3 10 -1 10 5 0 17 28 42 40 35 6 -4 7 1 3 11 -5 14 -3 16 11 11\n10 -4 15 -3 11 3 -7 11 18 40 34 40 6 0 11 5 11 10 0 6 12 10 26 10 14 0 23 4\n19 10 -3 6 -15 10 -26 10 -10 0 -19 -4 -19 -10z\"/><path d=\"M3057 1643 c-11 -10 -8 -61 3 -68 6 -4 10 10 10 34 0 42 -2 46 -13\n34z\"/><path d=\"M1530 1631 c0 -6 5 -13 10 -16 6 -3 10 1 10 9 0 9 -4 16 -10 16 -5 0\n-10 -4 -10 -9z\"/><path d=\"M130 1590 c0 -25 4 -39 10 -35 6 3 10 19 10 35 0 16 -4 32 -10 35 -6\n4 -10 -10 -10 -35z\"/><path d=\"M2033 1605 c-13 -13 -23 -31 -23 -40 0 -8 -4 -15 -10 -15 -5 0 -10\n-11 -10 -25 0 -14 -4 -25 -10 -25 -5 0 -10 -21 -10 -47 0 -35 3 -44 10 -33 5\n8 10 27 10 43 0 15 4 35 9 45 5 9 14 29 21 44 7 15 21 37 32 47 10 11 18 23\n18 26 0 11 -16 3 -37 -20z\"/><path d=\"M30 1531 c0 -50 5 -93 10 -96 6 -4 10 28 10 89 0 57 -4 96 -10 96 -6\n0 -10 -36 -10 -89z\"/><path d=\"M3076 1564 c-9 -24 -7 -87 4 -104 7 -11 10 5 10 53 0 68 -3 80 -14\n51z\"/><path d=\"M3180 1560 c0 -5 5 -10 10 -10 6 0 10 5 10 10 0 6 -4 10 -10 10 -5 0\n-10 -4 -10 -10z\"/><path d=\"M2696 1544 c-10 -25 -7 -82 4 -89 6 -4 10 15 10 49 0 58 -3 68 -14\n40z\"/><path d=\"M150 1521 c0 -17 5 -31 10 -31 6 0 10 -12 10 -27 0 -21 3 -24 12 -15\n10 10 10 17 0 32 -6 11 -12 29 -12 39 0 11 -4 23 -10 26 -6 4 -10 -7 -10 -24z\"/><path d=\"M1085 1540 c-4 -6 16 -10 54 -10 33 0 63 5 66 10 4 6 -16 10 -54 10\n-33 0 -63 -4 -66 -10z\"/><path d=\"M550 1514 c0 -14 4 -23 10 -19 6 3 10 -3 10 -14 0 -12 4 -21 9 -21 5\n0 11 -10 14 -22 3 -21 4 -21 12 -4 4 10 4 21 -1 25 -14 9 -34 49 -34 66 0 8\n-4 15 -10 15 -5 0 -10 -12 -10 -26z\"/><path d=\"M678 1524 c-12 -11 -10 -82 2 -89 6 -3 10 -19 10 -36 0 -16 5 -29 10\n-29 6 0 10 14 10 30 0 17 -4 30 -9 30 -6 0 -11 23 -13 51 -2 28 -6 47 -10 43z\"/><path d=\"M3180 1520 c0 -5 5 -10 10 -10 6 0 10 5 10 10 0 6 -4 10 -10 10 -5 0\n-10 -4 -10 -10z\"/><path d=\"M2890 1340 c0 -117 4 -170 10 -160 5 8 10 80 10 160 0 80 -5 152 -10\n160 -6 10 -10 -43 -10 -160z\"/><path d=\"M1778 1470 c-7 -16 -16 -30 -20 -30 -5 0 -8 -6 -8 -12 0 -20 -124\n-158 -142 -158 -17 0 -7 -18 13 -23 16 -4 18 -3 8 9 -9 11 -9 14 1 14 6 0 29\n18 51 41 21 22 43 38 48 35 5 -3 7 3 4 14 -3 11 0 20 6 20 6 0 11 7 11 15 0 8\n5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0\n10 7 10 15 0 25 -18 17 -32 -15z\"/><path d=\"M3150 1404 c0 -61 4 -93 10 -89 6 3 10 46 10 96 0 53 -4 89 -10 89\n-6 0 -10 -39 -10 -96z\"/><path d=\"M2316 1464 c-8 -21 -6 -93 4 -124 5 -17 8 1 9 58 1 82 -2 96 -13 66z\"/><path d=\"M3098 1447 c-12 -29 -10 -269 2 -262 6 4 10 -5 10 -20 0 -15 4 -24\n10 -20 13 8 13 55 0 55 -5 0 -11 55 -12 133 -2 72 -6 124 -10 114z\"/><path d=\"M2717 1443 c-11 -10 -8 -396 3 -413 6 -10 10 58 10 203 0 119 -1 217\n-3 217 -2 0 -7 -3 -10 -7z\"/><path d=\"M190 1414 c0 -14 4 -23 10 -19 6 4 10 -5 10 -20 0 -15 4 -24 10 -20\n6 3 10 -4 10 -16 0 -15 3 -20 10 -13 7 7 1 27 -16 62 -14 29 -28 52 -30 52 -2\n0 -4 -12 -4 -26z\"/><path d=\"M58 1424 c-12 -11 -10 -72 2 -79 6 -3 10 -19 10 -36 0 -16 5 -29 10\n-29 6 0 10 16 10 36 0 19 -4 33 -9 29 -6 -3 -11 15 -13 41 -2 25 -6 42 -10 38z\"/><path d=\"M610 1409 c0 -11 24 -39 34 -39 11 0 6 21 -8 36 -17 17 -26 18 -26 3z\"/><path d=\"M1950 1347 c0 -50 4 -76 10 -72 13 8 13 115 0 135 -7 10 -10 -9 -10\n-63z\"/><path d=\"M990 1364 c0 -8 5 -12 10 -9 6 3 10 10 10 16 0 5 -4 9 -10 9 -5 0\n-10 -7 -10 -16z\"/><path d=\"M668 1353 c7 -3 16 -2 19 1 4 3 -2 6 -13 5 -11 0 -14 -3 -6 -6z\"/><path d=\"M1010 1350 c0 -14 86 -100 100 -100 5 0 10 -4 10 -10 0 -5 7 -10 15\n-10 8 0 15 -4 15 -10 0 -5 12 -10 26 -10 14 0 23 -4 19 -10 -4 -6 8 -10 30\n-10 22 0 34 -4 30 -10 -4 -6 33 -10 104 -10 67 0 111 4 111 10 0 6 14 10 31\n10 17 0 28 4 24 10 -4 6 5 10 20 10 15 0 24 4 20 10 -3 6 4 10 16 10 16 0 20\n3 13 10 -10 10 -26 5 -116 -41 -24 -12 -215 -11 -223 1 -3 6 -17 10 -30 10\n-13 0 -27 5 -30 10 -3 6 -15 10 -25 10 -11 0 -50 29 -87 65 -37 36 -69 65 -70\n65 -2 0 -3 -5 -3 -10z\"/><path d=\"M2296 1319 c-9 -48 -7 -117 4 -124 6 -4 10 23 10 74 0 45 -2 81 -4\n81 -2 0 -6 -14 -10 -31z\"/><path d=\"M250 1305 c0 -8 5 -15 10 -15 6 0 10 -8 10 -18 0 -10 9 -24 20 -32\n11 -8 20 -20 20 -28 0 -7 5 -10 11 -6 8 5 10 -1 7 -20 -4 -21 -3 -24 8 -15 11\n9 14 9 14 0 0 -15 126 -141 141 -141 16 0 39 26 39 44 0 9 -4 16 -10 16 -5 0\n-10 9 -10 20 0 11 -4 20 -10 20 -5 0 -10 9 -10 21 0 11 -4 17 -10 14 -6 -4\n-10 5 -10 20 0 15 -4 24 -10 20 -6 -4 -10 5 -10 19 0 14 -4 26 -10 26 -5 0\n-10 12 -10 27 0 21 -3 24 -12 15 -8 -8 -9 -18 -1 -34 47 -102 59 -126 75 -150\n23 -33 23 -58 1 -58 -29 1 -223 224 -223 258 0 6 -4 12 -10 12 -5 0 -10 -7\n-10 -15z\"/><path d=\"M3130 1260 c0 -32 4 -49 10 -45 6 3 10 24 10 45 0 21 -4 42 -10 45\n-6 4 -10 -13 -10 -45z\"/><path d=\"M96 1267 c-5 -11 -4 -28 2 -40 80 -170 98 -206 105 -207 4 0 7 7 7\n15 0 8 -4 15 -10 15 -5 0 -10 9 -10 20 0 11 -4 20 -10 20 -5 0 -10 9 -10 20 0\n11 -4 20 -10 20 -5 0 -10 9 -10 20 0 11 -4 20 -10 20 -5 0 -10 14 -10 31 0 16\n-4 28 -9 24 -5 -3 -11 9 -13 27 -3 27 -6 30 -12 15z\"/><path d=\"M1930 1221 c0 -28 -4 -51 -10 -51 -5 0 -10 -16 -10 -35 0 -19 -4 -35\n-10 -35 -5 0 -10 -14 -10 -31 0 -17 -4 -28 -10 -24 -6 4 -10 -5 -10 -19 0 -14\n5 -26 10 -26 6 0 10 9 10 19 0 11 5 23 10 26 6 3 10 17 10 30 0 13 5 27 10 30\n6 3 10 19 10 35 0 16 5 32 10 35 6 3 10 24 10 45 0 21 -4 42 -10 45 -6 4 -10\n-13 -10 -44z\"/><path d=\"M2510 1188 c0 -32 -4 -58 -10 -58 -5 0 -10 -18 -10 -40 0 -22 -4 -40\n-10 -40 -5 0 -10 -13 -10 -30 0 -16 -4 -30 -10 -30 -5 0 -10 -11 -10 -25 0\n-14 5 -25 10 -25 6 0 10 11 10 24 0 14 5 28 10 31 6 3 10 17 10 30 0 13 5 27\n10 30 6 3 10 21 10 40 0 19 5 37 10 40 13 8 13 75 0 95 -7 11 -10 -2 -10 -42z\"/><path d=\"M2277 1183 c-4 -3 -7 -19 -7 -34 0 -15 -4 -31 -10 -34 -5 -3 -10 -15\n-10 -26 0 -10 -5 -28 -12 -38 -7 -11 -8 -26 -3 -37 8 -16 10 -14 13 14 2 18 8\n30 13 27 5 -4 9 10 9 30 0 22 4 34 10 30 6 -4 10 10 10 34 0 42 -2 46 -13 34z\"/><path d=\"M2870 1117 c0 -43 4 -66 10 -62 13 8 13 95 0 115 -7 10 -10 -5 -10\n-53z\"/><path d=\"M3078 1157 c-5 -10 -8 -42 -8 -71 0 -29 -5 -57 -11 -63 -6 -6 -9 -21\n-7 -34 4 -23 5 -23 12 -4 4 11 12 28 17 37 5 10 9 27 9 38 0 11 5 20 10 20 6\n0 10 12 10 26 0 14 -4 23 -9 19 -5 -3 -11 7 -13 22 -2 23 -4 25 -10 10z\"/><path d=\"M2850 1001 c0 -28 -4 -51 -10 -51 -5 0 -10 -13 -10 -30 0 -16 -4 -30\n-10 -30 -5 0 -10 -16 -10 -36 0 -21 -4 -33 -10 -29 -6 4 -10 -5 -10 -19 0 -14\n5 -26 10 -26 6 0 10 9 10 19 0 11 5 23 10 26 6 3 10 19 10 35 0 16 5 32 10 35\n6 3 10 17 10 30 0 13 5 27 10 30 6 3 10 24 10 45 0 21 -4 42 -10 45 -6 4 -10\n-13 -10 -44z\"/><path d=\"M2696 1014 c-3 -9 -6 -33 -6 -54 0 -21 -4 -42 -10 -45 -5 -3 -10 -17\n-10 -30 0 -13 5 -27 10 -30 6 -4 10 8 10 30 0 22 4 34 10 30 6 -4 10 17 10 54\n0 62 -3 73 -14 45z\"/><path d=\"M218 1014 c-12 -12 -10 -17 22 -54 16 -19 30 -38 30 -42 0 -14 69\n-82 76 -75 4 4 -3 16 -16 27 -13 12 -20 26 -16 35 3 9 2 13 -4 10 -11 -7 -40\n18 -40 34 0 6 -4 11 -10 11 -5 0 -10 7 -10 15 0 8 -4 15 -9 15 -5 0 -11 7 -13\n16 -2 9 -6 12 -10 8z\"/><path d=\"M1850 976 c0 -14 -4 -26 -10 -26 -5 0 -10 -7 -10 -15 0 -8 -4 -15\n-10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -9 -10 -21 0 -11\n-4 -17 -10 -14 -5 3 -10 1 -10 -5 0 -17 -49 -62 -60 -55 -6 4 -7 -1 -3 -11 5\n-13 3 -16 -10 -11 -12 4 -14 2 -10 -10 5 -13 2 -15 -11 -10 -10 4 -15 3 -11\n-3 7 -11 -38 -60 -55 -60 -6 0 -8 -4 -5 -10 3 -6 19 -1 38 12 37 24 152 152\n176 195 9 15 19 30 24 31 4 2 7 10 7 18 0 8 5 14 10 14 6 0 10 9 10 19 0 11\n-4 23 -10 26 -6 4 -10 -5 -10 -19z\"/><path d=\"M2210 986 c0 -8 -14 -40 -30 -72 -21 -39 -27 -61 -20 -68 7 -7 10 -3\n10 13 0 12 4 19 10 16 6 -4 10 5 10 20 0 15 4 24 10 20 6 -4 10 5 10 20 0 15\n4 24 10 20 6 -4 10 5 10 19 0 14 -4 26 -10 26 -5 0 -10 -6 -10 -14z\"/><path d=\"M3037 954 c-4 -4 -7 -17 -7 -28 1 -19 1 -20 11 -3 11 19 8 43 -4 31z\"/><path d=\"M2430 910 c0 -18 -4 -29 -10 -25 -6 4 -10 -5 -10 -20 0 -15 -4 -24\n-10 -20 -6 4 -10 -5 -10 -20 0 -15 -4 -24 -10 -20 -6 4 -10 -5 -10 -20 0 -15\n-4 -24 -10 -20 -5 3 -10 -3 -10 -14 0 -12 -4 -21 -10 -21 -5 0 -10 -7 -10 -15\n0 -22 13 -18 26 8 6 12 30 57 53 101 43 82 48 101 31 111 -6 4 -10 -7 -10 -25z\"/><path d=\"M2658 844 c-5 -4 -8 -18 -8 -30 0 -13 -4 -26 -10 -29 -5 -3 -10 -15\n-10 -26 0 -10 -4 -19 -10 -19 -5 0 -10 -7 -10 -15 0 -17 -20 -57 -34 -66 -5\n-4 -5 -15 -1 -25 8 -17 9 -17 12 4 3 12 9 22 14 22 5 0 9 9 9 21 0 11 5 17 10\n14 6 -4 10 5 10 19 0 14 5 26 10 26 6 0 10 11 10 24 0 13 5 26 11 28 6 2 9 16\n7 32 -1 15 -6 24 -10 20z\"/><path d=\"M357 834 c-3 -6 7 -23 22 -38 18 -18 31 -24 35 -17 4 6 2 11 -4 11\n-14 0 -35 20 -42 40 -3 9 -7 10 -11 4z\"/><path d=\"M2130 828 c0 -7 -14 -29 -30 -48 -32 -38 -35 -46 -20 -55 6 -3 10 1\n10 9 0 9 5 16 10 16 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 5 15\n10 15 6 0 10 7 10 15 0 8 -4 15 -10 15 -5 0 -10 -6 -10 -12z\"/><path d=\"M2770 750 c0 -18 -4 -29 -10 -25 -6 4 -10 -5 -10 -20 0 -15 -4 -24\n-10 -20 -6 4 -10 -5 -10 -20 0 -15 -4 -24 -10 -20 -5 3 -10 -3 -10 -14 0 -12\n-4 -21 -10 -21 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15\n0 -8 -4 -15 -10 -15 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10 -15 -5 0 -10 -5 -10\n-10 0 -17 -49 -62 -60 -55 -6 4 -7 -1 -3 -11 5 -13 3 -16 -10 -11 -11 4 -14 2\n-11 -8 7 -17 -44 -75 -65 -75 -12 0 -12 -3 -3 -12 10 -10 26 1 75 54 82 88 97\n106 97 118 0 6 4 10 8 10 5 0 15 12 23 28 8 15 16 29 19 32 16 16 90 160 90\n175 0 8 -4 17 -10 20 -6 4 -10 -7 -10 -25z\"/><path d=\"M420 760 c0 -5 4 -10 9 -10 6 0 13 5 16 10 3 6 -1 10 -9 10 -9 0 -16\n-4 -16 -10z\"/><path d=\"M458 753 c-24 -6 -23 -12 10 -39 30 -26 38 -29 47 -14 3 6 1 10 -5\n10 -17 0 -42 28 -35 40 3 5 5 9 3 9 -2 -1 -11 -3 -20 -6z\"/><path d=\"M1958 617 c-54 -56 -98 -102 -98 -103 0 -1 9 -4 21 -7 16 -4 18 -3 8\n9 -9 11 -9 14 0 14 7 0 43 32 82 71 38 38 73 68 78 65 5 -4 7 4 3 16 -3 14 -2\n19 6 14 7 -4 12 -1 12 8 0 9 -3 15 -7 14 -5 0 -52 -46 -105 -101z\"/><path d=\"M2310 687 c0 -9 -4 -17 -10 -17 -5 0 -10 -7 -10 -15 0 -8 -4 -15 -10\n-15 -5 0 -10 -5 -10 -10 0 -17 -69 -82 -80 -75 -6 4 -7 -1 -3 -11 5 -14 3 -16\n-11 -11 -10 4 -15 3 -11 -4 9 -14 -15 -41 -31 -35 -9 3 -11 0 -7 -11 5 -12 2\n-15 -10 -10 -12 4 -14 2 -10 -10 5 -13 2 -15 -11 -10 -10 4 -15 3 -11 -3 7\n-11 -18 -40 -34 -40 -6 0 -11 -4 -11 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15\n-10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4\n-15 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -9 0 -5 -10 -11 -22 -14 -20 -3\n-21 -5 -6 -11 11 -5 24 -1 39 13 13 12 29 21 36 21 7 0 13 5 13 10 0 6 6 10\n13 10 7 0 23 9 35 20 12 11 24 20 27 20 19 0 235 219 235 239 0 6 3 11 8 11\n16 0 34 42 23 53 -8 8 -11 6 -11 -6z\"/><path d=\"M520 681 c0 -5 14 -15 30 -23 17 -7 30 -16 30 -20 0 -5 7 -8 15 -8 8\n0 15 -4 15 -10 0 -5 9 -10 19 -10 11 0 23 5 26 10 4 6 -5 10 -19 10 -14 0 -26\n5 -26 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -7 10 -15 10 -8 0 -15 5 -15\n10 0 6 -7 10 -15 10 -8 0 -15 -4 -15 -9z\"/><path d=\"M1570 660 c0 -5 -8 -10 -17 -10 -12 0 -14 -3 -6 -11 8 -8 17 -7 32 3\n25 15 27 28 6 28 -8 0 -15 -4 -15 -10z\"/><path d=\"M346 635 c4 -8 11 -15 16 -15 6 0 5 6 -2 15 -7 8 -14 15 -16 15 -2 0\n-1 -7 2 -15z\"/><path d=\"M1510 620 c0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20 -10 0 -5 -12 -10\n-27 -10 -20 0 -24 -3 -16 -11 9 -9 25 -6 62 12 51 24 64 39 36 39 -8 0 -15 -4\n-15 -10z\"/><path d=\"M2550 607 c0 -7 -9 -23 -20 -35 -11 -12 -20 -24 -20 -27 0 -3 -22\n-34 -50 -67 -27 -34 -46 -66 -43 -72 4 -6 9 -4 11 4 3 8 18 27 34 42 15 14 28\n33 28 43 0 9 5 13 10 10 6 -3 10 1 10 9 0 9 5 16 10 16 6 0 10 7 10 15 0 8 5\n15 10 15 6 0 10 7 10 15 0 8 5 15 10 15 6 0 10 7 10 15 0 8 -4 15 -10 15 -5 0\n-10 -6 -10 -13z\"/><path d=\"M381 593 c44 -54 181 -185 187 -178 4 4 1 10 -5 12 -18 6 -16 23 2\n23 8 0 15 -4 15 -10 0 -5 7 -10 15 -10 8 0 15 -4 15 -10 0 -5 7 -10 15 -10 8\n0 15 5 15 10 0 6 -5 10 -11 10 -6 0 -24 10 -41 21 -25 18 -32 19 -39 8 -6 -11\n-14 -8 -38 15 -16 15 -27 35 -24 42 3 8 -1 14 -11 14 -9 0 -16 5 -16 10 0 6\n-5 10 -11 10 -6 0 -24 14 -39 30 -30 32 -52 42 -29 13z\"/><path d=\"M660 600 c0 -5 7 -10 15 -10 8 0 24 -5 34 -12 11 -7 26 -8 37 -3 16\n8 14 10 -14 13 -18 2 -30 8 -27 13 4 5 -5 9 -19 9 -14 0 -26 -4 -26 -10z\"/><path d=\"M760 560 c0 -5 13 -10 29 -10 17 0 33 -4 36 -10 3 -5 24 -10 45 -10\n21 0 42 -4 45 -10 8 -13 342 -13 350 0 4 7 -57 10 -175 10 -118 0 -179 3 -175\n10 4 6 -13 10 -44 10 -28 0 -51 5 -51 10 0 6 -13 10 -30 10 -16 0 -30 -4 -30\n-10z\"/><path d=\"M1365 560 c3 -5 15 -10 25 -10 10 0 22 5 25 10 4 6 -7 10 -25 10 -18\n0 -29 -4 -25 -10z\"/><path d=\"M1270 540 c20 -13 77 -13 85 0 4 6 -14 10 -47 10 -38 0 -49 -3 -38\n-10z\"/><path d=\"M509 489 c12 -12 25 -18 28 -15 4 3 -2 13 -13 21 -29 22 -41 18 -15\n-6z\"/><path d=\"M1826 496 c-11 -6 -28 -18 -38 -26 -37 -30 -134 -82 -208 -112 -14\n-6 -33 -14 -42 -19 -10 -5 -29 -9 -42 -9 -14 0 -28 -4 -31 -10 -3 -6 -21 -10\n-39 -10 -17 0 -37 -5 -42 -10 -15 -15 -393 -15 -407 -1 -6 6 -28 11 -48 11\n-21 0 -41 5 -44 10 -3 6 -19 10 -36 10 -16 0 -29 5 -29 10 0 6 -7 10 -15 10\n-8 0 -24 5 -34 12 -11 7 -26 8 -37 3 -16 -8 -14 -10 14 -13 18 -2 30 -8 27\n-13 -4 -5 5 -9 19 -9 14 0 26 -4 26 -10 0 -5 16 -10 35 -10 19 0 35 -4 35 -10\n0 -5 21 -10 46 -10 27 0 43 -4 39 -10 -4 -7 67 -10 205 -10 138 0 209 3 205\n10 -4 6 12 10 40 10 28 0 44 4 40 10 -4 6 8 10 29 10 20 0 36 5 36 10 0 6 14\n10 31 10 17 0 28 4 24 10 -4 6 5 10 19 10 14 0 26 5 26 10 0 6 9 10 20 10 11\n0 20 5 20 10 0 6 9 10 20 10 11 0 20 5 20 10 0 6 7 10 15 10 8 0 15 5 15 10 0\n6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8\n0 15 4 15 9 0 5 8 11 18 13 9 2 13 6 7 10 -5 3 -19 1 -29 -6z\"/><path d=\"M580 405 c0 -9 48 -55 58 -55 4 0 17 -8 28 -17 25 -23 74 -53 97 -60\n9 -3 17 -9 17 -14 0 -5 7 -9 15 -9 8 0 23 -4 33 -9 9 -5 31 -14 47 -21 17 -7\n38 -16 47 -21 10 -5 29 -9 42 -9 14 0 28 -4 31 -10 3 -6 19 -10 35 -10 16 0\n32 -5 35 -10 8 -13 125 -13 145 0 10 7 -11 10 -67 10 -49 0 -83 4 -83 10 0 6\n-16 10 -35 10 -19 0 -35 5 -35 10 0 6 -16 10 -36 10 -21 0 -33 4 -29 10 4 6\n-7 10 -24 10 -17 0 -31 5 -31 10 0 6 -11 10 -25 10 -14 0 -25 5 -25 10 0 6 -9\n10 -20 10 -11 0 -20 5 -20 10 0 6 -9 10 -21 10 -11 0 -17 5 -14 10 3 6 -3 10\n-14 10 -12 0 -21 5 -21 10 0 6 -7 10 -15 10 -8 0 -15 5 -15 10 0 6 -6 10 -13\n10 -7 0 -19 9 -27 20 -8 11 -20 20 -27 20 -7 0 -13 5 -13 10 0 6 -4 10 -10 10\n-5 0 -10 -2 -10 -5z\"/><path d=\"M645 400 c-3 -5 3 -10 14 -10 12 0 21 5 21 10 0 6 -6 10 -14 10 -8 0\n-18 -4 -21 -10z\"/><path d=\"M2357 362 c-40 -41 -45 -52 -22 -52 8 0 15 7 15 16 0 8 5 12 10 9 6\n-3 10 2 10 11 0 10 3 15 6 11 8 -7 34 17 34 32 0 20 -15 12 -53 -27z\"/><path d=\"M685 380 c-3 -5 3 -10 14 -10 12 0 21 5 21 10 0 6 -6 10 -14 10 -8 0\n-18 -4 -21 -10z\"/><path d=\"M2447 322 c5 -11 2 -14 -11 -9 -10 4 -15 3 -11 -3 7 -11 -18 -40 -34\n-40 -6 0 -11 -4 -11 -10 0 -5 -7 -10 -15 -10 -8 0 -15 -4 -15 -10 0 -5 -7 -10\n-15 -10 -8 0 -15 -4 -15 -9 0 -5 -10 -11 -22 -14 -20 -3 -21 -5 -6 -11 11 -5\n24 -1 39 13 13 12 29 21 36 21 7 0 13 5 13 10 0 6 5 10 11 10 5 0 24 13 42 30\n18 16 35 30 40 30 15 0 6 18 -12 23 -15 3 -18 1 -14 -11z\"/><path d=\"M2279 287 c-71 -59 -95 -77 -106 -77 -7 0 -13 -3 -13 -8 0 -4 -13\n-13 -30 -20 -32 -14 -40 -32 -15 -32 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5\n15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 7 10 15 10 8 0 15 5 15 10 0 6 5 10\n11 10 6 0 23 13 37 28 15 16 34 31 42 34 7 2 10 7 4 10 -5 4 -21 -4 -35 -15z\"/><path d=\"M1845 280 c3 -5 13 -10 21 -10 8 0 14 5 14 10 0 6 -9 10 -21 10 -11\n0 -17 -4 -14 -10z\"/><path d=\"M1805 260 c3 -5 13 -10 21 -10 8 0 14 5 14 10 0 6 -9 10 -21 10 -11\n0 -17 -4 -14 -10z\"/><path d=\"M1755 241 c3 -5 -9 -11 -27 -13 -28 -3 -30 -5 -14 -13 11 -5 26 -4\n37 3 10 7 26 12 34 12 8 0 15 5 15 10 0 6 -12 10 -26 10 -14 0 -23 -4 -19 -9z\"/><path d=\"M1630 200 c20 -13 57 -13 65 0 4 6 -11 10 -37 10 -31 0 -39 -3 -28\n-10z\"/><path d=\"M1560 180 c0 -6 -31 -10 -72 -10 -51 0 -68 -3 -58 -10 20 -13 117\n-13 125 0 3 6 19 10 35 10 16 0 32 5 35 10 4 6 -8 10 -29 10 -20 0 -36 -4 -36\n-10z\"/><path d=\"M2250 180 c0 -5 -9 -10 -20 -10 -11 0 -20 -4 -20 -10 0 -5 -12 -10\n-27 -10 -20 0 -24 -3 -16 -11 9 -9 25 -6 62 12 51 24 64 39 36 39 -8 0 -15 -4\n-15 -10z\"/><path d=\"M1220 140 c20 -13 197 -13 205 0 4 6 -34 10 -107 10 -77 0 -108 -3\n-98 -10z\"/><path d=\"M2015 117 c-33 -18 -61 -35 -63 -39 -2 -5 -14 -8 -27 -8 -13 0 -27\n-4 -30 -10 -3 -5 -18 -10 -33 -10 -15 0 -34 -5 -42 -10 -11 -7 -4 -10 28 -10\n23 0 42 5 42 10 0 6 20 10 44 10 25 0 48 5 51 10 3 6 17 10 31 10 13 0 33 5\n44 10 11 6 29 15 40 20 11 6 29 10 40 10 11 0 20 5 20 10 0 6 -11 10 -25 10\n-14 0 -25 -4 -25 -10 0 -5 -11 -10 -25 -10 -14 0 -25 5 -25 10 0 6 9 10 21 10\n11 0 17 5 14 10 -8 14 -11 13 -80 -23z m45 -17 c0 -5 -12 -10 -26 -10 -14 0\n-23 4 -19 10 3 6 15 10 26 10 10 0 19 -4 19 -10z m-65 -20 c-3 -5 -11 -10 -16\n-10 -6 0 -7 5 -4 10 3 6 11 10 16 10 6 0 7 -4 4 -10z\"/></g><g transform=\"translate(0.000000,320.000000) scale(0.100000,-0.100000)\" fill=\"#FEEEEE\"><path d=\"M1320 3193 c-19 -3 -60 -11 -90 -20 -30 -8 -67 -18 -83 -20 -15 -3\n-30 -9 -33 -14 -3 -5 -16 -9 -30 -9 -13 0 -24 -4 -24 -10 0 -5 -7 -10 -15 -10\n-8 0 -23 -4 -33 -9 -9 -5 -30 -15 -47 -22 -42 -19 -170 -104 -230 -153 -67\n-55 -124 -115 -198 -211 -78 -101 -111 -158 -170 -295 -29 -67 -58 -171 -86\n-305 -32 -154 -18 -479 27 -635 6 -19 14 -46 17 -60 4 -14 11 -35 16 -47 5\n-13 14 -34 19 -48 24 -61 33 -81 41 -97 5 -10 9 -25 9 -33 0 -8 4 -15 8 -15 4\n0 13 -14 20 -32 6 -17 14 -29 18 -26 3 3 -9 37 -26 75 -18 37 -35 77 -40 88\n-4 11 -12 31 -18 45 -20 47 -43 125 -64 215 -29 130 -36 426 -13 550 9 50 19\n104 22 120 2 17 8 39 12 50 4 11 18 52 30 90 78 241 266 490 473 628 90 60\n222 124 298 146 25 7 54 17 65 21 31 12 123 30 158 31 18 0 41 4 52 9 16 7 13\n8 -15 8 -19 -1 -51 -3 -70 -5z\"/><path d=\"M1495 3183 c-27 -8 -63 -18 -80 -23 -264 -74 -529 -259 -700 -490\n-48 -65 -155 -271 -155 -300 0 -8 -7 -35 -16 -59 -41 -118 -55 -450 -25 -581\n5 -25 13 -58 16 -75 8 -36 12 -48 59 -149 20 -43 39 -76 43 -73 4 5 -40 107\n-78 179 -5 10 -9 31 -9 47 0 17 -4 32 -9 35 -40 25 -26 513 19 621 4 11 14 40\n21 65 22 72 104 227 163 305 92 122 227 247 331 306 87 49 229 119 242 119 7\n0 21 4 31 9 54 27 91 38 176 49 27 4 51 13 54 20 5 15 -18 14 -83 -5z\"/><path d=\"M1700 3080 c-8 -5 -32 -10 -52 -10 -20 0 -40 -4 -43 -10 -3 -5 -15\n-10 -27 -10 -26 0 -152 -42 -156 -52 -2 -5 -10 -8 -17 -8 -12 0 -94 -39 -105\n-50 -3 -3 -26 -16 -51 -29 -26 -12 -84 -53 -131 -91 -86 -69 -248 -236 -248\n-256 0 -6 -9 -19 -20 -29 -11 -10 -20 -22 -20 -27 0 -5 -13 -28 -28 -51 -15\n-23 -33 -53 -39 -67 -44 -98 -53 -121 -53 -134 0 -8 -4 -17 -9 -20 -5 -3 -11\n-16 -14 -28 -3 -13 -11 -41 -17 -63 -52 -183 -70 -443 -41 -610 6 -38 13 -81\n14 -95 3 -28 14 -50 26 -50 4 0 -1 33 -11 73 -36 135 -35 408 2 582 6 28 14\n65 17 83 3 18 9 35 14 38 5 3 9 16 9 29 0 13 5 27 10 30 6 3 10 13 10 21 0 20\n64 156 108 228 56 93 113 164 199 247 92 89 137 124 218 171 160 93 204 112\n380 159 172 46 438 35 620 -25 196 -66 336 -156 502 -324 92 -93 166 -191 158\n-210 -5 -14 29 -52 48 -52 33 0 -96 171 -227 298 -100 98 -249 212 -276 212\n-5 0 -10 5 -10 10 0 6 -9 10 -20 10 -11 0 -20 5 -20 10 0 6 -7 10 -15 10 -8 0\n-24 5 -35 10 -11 6 -29 15 -40 20 -11 6 -29 10 -39 10 -11 0 -22 4 -25 9 -3 5\n-20 12 -38 15 -18 4 -55 12 -83 18 -67 14 -405 21 -425 8z\"/><path d=\"M1835 2888 c-274 -51 -532 -214 -699 -443 -104 -143 -153 -251 -207\n-465 -16 -62 -16 -312 0 -380 39 -164 127 -295 236 -349 227 -113 456 -28 600\n224 40 70 121 153 178 182 55 27 179 44 191 24 4 -6 -8 -24 -28 -42 -75 -65\n-98 -130 -130 -354 -32 -229 -118 -406 -268 -551 -182 -177 -345 -239 -623\n-239 -192 0 -293 24 -457 106 -100 49 -132 72 -224 154 -182 163 -334 430\n-374 655 -19 101 -23 117 -27 99 -3 -14 2 -51 24 -164 3 -16 9 -34 12 -40 4\n-5 14 -30 21 -55 40 -128 151 -313 261 -434 52 -57 170 -156 222 -185 20 -12\n53 -30 72 -41 20 -11 42 -20 50 -20 8 0 15 -4 15 -10 0 -5 9 -10 19 -10 11 0\n22 -4 25 -9 3 -5 18 -11 33 -14 16 -3 46 -11 68 -17 147 -43 359 -47 500 -8\n70 19 129 39 165 56 100 46 246 168 324 273 67 89 136 239 157 344 15 73 18\n89 29 165 18 118 31 172 50 210 22 42 77 100 96 100 8 0 14 8 14 19 0 25 -50\n45 -95 37 -19 -3 -51 -9 -70 -12 -19 -3 -35 -10 -35 -15 0 -5 -9 -9 -20 -9\n-11 0 -20 -4 -20 -10 0 -5 -6 -10 -14 -10 -24 0 -131 -125 -177 -207 -43 -76\n-172 -193 -213 -193 -8 0 -17 -4 -20 -9 -12 -19 -159 -30 -221 -16 -31 7 -44\n12 -107 39 -77 34 -154 133 -208 271 -18 45 -24 108 -24 250 1 155 10 251 25\n261 5 3 9 18 9 33 0 15 4 31 8 37 5 5 15 29 22 54 8 25 27 70 44 100 16 30 35\n67 43 81 7 15 20 32 28 39 8 7 15 17 15 22 0 18 119 155 172 199 29 24 55 46\n58 50 14 16 134 89 195 118 39 18 78 37 87 42 10 5 26 9 36 9 10 0 22 4 28 8\n9 8 48 18 181 43 68 13 239 7 333 -11 30 -6 70 -13 88 -17 18 -3 35 -9 38 -14\n3 -5 14 -9 25 -9 10 0 27 -4 37 -10 9 -5 49 -24 87 -41 119 -55 290 -178 367\n-264 15 -16 29 -27 33 -24 10 11 -139 143 -231 205 -214 145 -405 205 -644\n203 -74 -1 -157 -6 -185 -11z\"/><path d=\"M1985 2720 c-11 -5 -34 -9 -52 -9 -18 -1 -42 -5 -55 -10 -13 -5 -43\n-15 -68 -22 -197 -56 -405 -238 -503 -441 -64 -132 -82 -200 -116 -443 -14\n-102 -39 -159 -91 -212 -18 -18 -39 -33 -46 -33 -8 0 -14 -8 -14 -19 0 -25 50\n-45 95 -37 19 3 51 9 70 12 19 3 35 10 35 15 0 5 9 9 20 9 11 0 20 5 20 10 0\n6 6 10 14 10 22 0 136 129 168 190 42 80 177 209 221 210 9 0 17 4 17 9 0 5\n17 11 38 14 20 3 51 8 69 12 44 8 160 -17 228 -50 68 -34 121 -92 164 -182 62\n-127 65 -144 65 -338 -1 -155 -10 -251 -25 -261 -5 -3 -9 -18 -9 -33 0 -15 -4\n-31 -8 -37 -5 -5 -15 -29 -22 -54 -8 -25 -27 -70 -44 -100 -16 -30 -35 -67\n-43 -81 -7 -15 -20 -32 -28 -39 -8 -7 -15 -17 -15 -22 0 -16 -136 -172 -174\n-202 -19 -14 -40 -32 -48 -39 -27 -27 -135 -94 -203 -126 -38 -18 -78 -37 -87\n-42 -10 -5 -26 -9 -36 -9 -10 0 -22 -4 -27 -8 -10 -8 -49 -18 -182 -43 -68\n-13 -239 -7 -333 11 -30 6 -70 13 -88 17 -18 3 -35 9 -38 14 -3 5 -14 9 -25 9\n-10 0 -27 4 -37 10 -9 5 -48 24 -87 41 -124 58 -269 163 -385 280 -49 50 -80\n67 -80 44 0 -7 6 -20 13 -27 7 -7 35 -45 64 -83 69 -95 250 -269 345 -333 42\n-29 82 -52 88 -52 5 0 10 -4 10 -10 0 -5 9 -10 20 -10 11 0 20 -4 20 -10 0 -5\n7 -10 15 -10 15 0 25 -4 72 -28 13 -7 32 -12 42 -12 11 0 22 -4 25 -9 3 -5 20\n-12 38 -15 18 -4 56 -12 83 -18 55 -12 394 -15 465 -3 25 4 49 11 55 16 5 5\n18 9 28 9 25 0 151 43 155 52 2 5 10 8 17 8 13 0 95 40 105 51 3 3 21 13 41\n22 20 9 42 23 49 32 7 8 17 15 22 15 32 0 318 275 318 306 0 6 9 19 20 29 11\n10 20 22 20 27 0 5 13 28 28 51 15 23 33 53 39 67 44 98 53 121 53 134 0 8 5\n18 10 21 6 3 10 17 10 30 0 13 4 26 9 29 5 3 11 18 14 33 4 16 11 51 17 78 36\n164 45 385 21 530 -6 39 -13 81 -14 95 -3 28 -14 50 -26 50 -4 0 1 -33 11 -72\n36 -138 35 -410 -2 -583 -6 -27 -14 -65 -17 -83 -3 -18 -9 -35 -14 -38 -5 -3\n-9 -16 -9 -29 0 -13 -4 -27 -10 -30 -5 -3 -10 -13 -10 -21 0 -36 -108 -241\n-174 -329 -47 -62 -175 -193 -236 -239 -173 -133 -373 -220 -591 -255 -205\n-34 -466 6 -667 100 -173 81 -390 271 -512 448 -33 48 -13 36 73 -45 126 -118\n293 -222 452 -279 148 -53 381 -71 545 -41 418 77 763 399 879 821 30 109 34\n140 34 270 1 174 -11 232 -71 355 -59 120 -158 201 -280 228 -194 43 -372 -50\n-494 -257 -42 -73 -126 -160 -180 -187 -56 -28 -180 -45 -192 -25 -4 6 9 25\n29 42 67 59 95 127 120 294 31 203 56 290 118 405 98 182 289 346 469 404 103\n33 168 41 313 41 192 0 293 -24 457 -106 89 -44 121 -65 204 -134 145 -121\n273 -307 344 -500 12 -33 25 -69 29 -80 5 -11 14 -51 21 -90 19 -104 30 -131\n23 -55 -3 36 -10 73 -14 82 -5 9 -9 27 -9 40 0 13 -4 28 -8 34 -4 5 -14 27\n-21 49 -44 139 -153 322 -265 443 -50 54 -169 153 -219 181 -20 12 -53 30 -72\n41 -20 11 -42 20 -50 20 -8 0 -15 5 -15 10 0 6 -9 10 -19 10 -11 0 -22 4 -25\n9 -3 5 -18 11 -33 14 -16 3 -46 11 -68 17 -105 31 -347 50 -390 30z\"/><path d=\"M192 2393 c-17 -26 -48 -89 -85 -173 -48 -109 -94 -281 -101 -380 -5\n-61 -5 -62 4 -20 6 25 17 79 25 120 15 79 39 161 73 246 29 71 94 206 98 201\n2 -1 -6 -39 -17 -82 -47 -181 -52 -226 -53 -420 -1 -125 3 -205 12 -232 6 -24\n17 -62 23 -85 32 -120 118 -281 209 -391 81 -97 117 -126 101 -84 -5 12 -12\n21 -17 20 -28 -5 -148 158 -209 284 -26 54 -51 106 -56 115 -5 10 -9 29 -9 42\n0 14 -4 27 -9 30 -12 8 -21 70 -29 216 -9 166 3 311 37 445 5 22 13 54 17 70\n4 17 10 35 14 40 4 6 10 22 14 38 5 20 3 27 -8 27 -8 0 -23 -12 -34 -27z\"/><path d=\"M2719 2109 c4 -11 11 -20 16 -20 32 0 148 -159 209 -285 26 -55 52\n-107 57 -116 5 -10 9 -29 9 -42 0 -14 4 -27 9 -30 12 -8 21 -70 29 -216 9\n-166 -3 -311 -37 -445 -5 -22 -13 -53 -17 -70 -4 -16 -10 -34 -14 -40 -4 -5\n-10 -22 -14 -37 -5 -21 -3 -28 8 -28 18 0 44 37 78 110 45 97 56 124 79 195\n12 39 25 79 29 90 24 65 48 231 31 221 -6 -4 -11 -22 -11 -39 0 -30 -17 -115\n-38 -197 -15 -56 -42 -131 -71 -195 -15 -33 -34 -75 -42 -93 -13 -30 -29 -43\n-29 -22 0 5 7 35 16 67 40 143 47 208 48 398 1 118 -3 205 -11 230 -6 22 -17\n60 -23 85 -16 58 -20 68 -70 175 -46 99 -86 159 -168 252 -59 67 -86 86 -73\n52z\"/><path d=\"M2740 2076 c0 -3 14 -36 31 -73 17 -37 35 -78 40 -90 5 -13 13 -33\n18 -45 5 -13 15 -41 22 -63 6 -22 16 -49 20 -60 5 -11 18 -71 29 -134 25 -146\n27 -386 4 -511 -9 -47 -18 -98 -21 -115 -2 -16 -8 -39 -12 -50 -4 -11 -18 -51\n-30 -90 -102 -313 -345 -587 -643 -723 -45 -21 -103 -44 -128 -51 -25 -7 -54\n-17 -65 -21 -31 -12 -123 -30 -158 -31 -18 0 -41 -5 -52 -10 -31 -14 110 0\n175 18 30 8 67 18 83 20 15 3 30 9 33 14 3 5 16 9 30 9 13 0 24 5 24 10 0 6 7\n10 15 10 8 0 23 4 33 9 9 5 31 15 47 22 42 19 170 104 230 153 67 55 124 115\n198 211 69 89 84 114 126 200 61 128 71 155 102 280 58 231 58 558 1 755 -6\n19 -14 46 -17 60 -4 14 -11 36 -17 50 -6 14 -14 34 -18 45 -33 91 -81 194 -92\n201 -5 3 -8 3 -8 0z\"/><path d=\"M1620 1750 c-34 -17 -68 -52 -152 -153 -20 -24 -58 -54 -83 -66 -58\n-27 -60 -52 -5 -69 63 -19 153 -15 197 9 51 28 66 42 133 124 36 44 76 80 106\n96 53 29 65 46 37 55 -10 3 -26 10 -35 15 -30 16 -159 9 -198 -11z m181 -2\nc47 -13 49 -23 9 -43 -34 -18 -62 -44 -116 -111 -55 -69 -83 -93 -132 -115\n-50 -22 -105 -24 -162 -7 -47 15 -49 22 -12 42 36 20 78 60 132 126 48 59 67\n76 114 101 37 20 114 23 167 7z\"/><path d=\"M2560 1763 c0 -3 16 -41 36 -82 56 -118 54 -110 77 -241 14 -82 14\n-269 -1 -380 -21 -152 -24 -170 -33 -176 -5 -3 -9 -16 -9 -30 0 -13 -4 -32 -9\n-42 -5 -9 -30 -61 -56 -114 -25 -53 -53 -102 -61 -108 -8 -7 -14 -16 -14 -21\n0 -16 -94 -132 -159 -196 -72 -71 -147 -130 -206 -164 -87 -49 -229 -119 -242\n-119 -7 0 -21 -4 -31 -9 -54 -27 -91 -38 -176 -49 -27 -4 -51 -13 -54 -19 -6\n-20 -7 -20 163 27 137 38 317 129 445 226 88 67 212 201 285 309 21 30 103\n193 116 230 59 166 89 485 59 623 -6 26 -15 70 -21 97 -12 57 -14 62 -63 168\n-32 69 -46 91 -46 70z\"/></g></svg>"},
        {"keys": ["腾讯新闻"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 192 192\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#0052D4\"><path d=\"M865 1447 c-118 -46 -174 -139 -191 -317 -4 -44 -18 -102 -34 -141\n-50 -120 -81 -261 -61 -273 6 -4 22 11 37 34 15 22 30 40 35 40 4 0 14 -19 20\n-42 7 -24 28 -65 46 -91 19 -27 32 -51 29 -54 -2 -3 -19 -12 -37 -21 -18 -10\n-33 -21 -33 -27 -1 -11 511 -20 552 -10 29 7 20 23 -24 41 -40 17 -41 23 -13\n55 26 29 54 84 63 122 8 35 18 32 48 -12 31 -46 44 -40 40 17 -4 58 -20 113\n-62 217 -24 58 -35 104 -40 170 -13 144 -66 235 -165 281 -56 27 -157 32 -210\n11z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#FFE373\"><path d=\"M785 1910 c-11 -4 -45 -13 -75 -20 -251 -58 -501 -264 -617 -510 -72\n-152 -87 -223 -87 -415 1 -219 13 -270 78 -320 85 -65 210 15 192 124 -44 272\n-16 487 87 671 11 19 30 53 41 75 36 69 221 245 312 298 44 26 84 47 87 47 16\n0 97 43 97 51 0 11 -88 11 -115 -1z\"/><path d=\"M1454 458 l-19 -23 23 19 c21 18 27 26 19 26 -2 0 -12 -10 -23 -22z\"/><path d=\"M1635 460 c10 -11 20 -20 23 -20 3 0 -3 9 -13 20 -10 11 -20 20 -23\n20 -3 0 3 -9 13 -20z\"/><path d=\"M160 431 c0 -6 5 -13 12 -17 7 -5 8 -3 3 6 -6 10 -4 12 9 7 10 -4 15\n-3 11 3 -8 13 -35 13 -35 1z\"/><path d=\"M1399 413 c-13 -16 -12 -17 4 -4 9 7 17 15 17 17 0 8 -8 3 -21 -13z\"/><path d=\"M1661 425 c1 -19 18 -51 18 -35 0 8 -4 22 -9 30 -5 8 -9 11 -9 5z\"/><path d=\"M1671 363 c-1 -6 -4 -20 -7 -30 -5 -17 -5 -17 6 0 6 10 9 23 6 30 -3\n9 -5 9 -5 0z\"/><path d=\"M280 285 c35 -36 67 -65 69 -65 3 0 -24 29 -59 65 -35 36 -67 65 -69\n65 -3 0 24 -29 59 -65z\"/><path d=\"M1610 265 c-24 -25 -42 -45 -39 -45 3 0 25 20 49 45 24 25 42 45 39\n45 -3 0 -25 -20 -49 -45z\"/><path d=\"M1190 290 c-9 -6 -10 -10 -3 -10 6 0 15 5 18 10 8 12 4 12 -15 0z\"/><path d=\"M457 269 c7 -7 15 -10 18 -7 3 3 -2 9 -12 12 -14 6 -15 5 -6 -5z\"/><path d=\"M1145 270 c-3 -6 1 -7 9 -4 18 7 21 14 7 14 -6 0 -13 -4 -16 -10z\"/><path d=\"M510 250 c8 -5 20 -10 25 -10 6 0 3 5 -5 10 -8 5 -19 10 -25 10 -5 0\n-3 -5 5 -10z\"/><path d=\"M1028 233 c7 -3 16 -2 19 1 4 3 -2 6 -13 5 -11 0 -14 -3 -6 -6z\"/><path d=\"M678 213 c6 -2 18 -2 25 0 6 3 1 5 -13 5 -14 0 -19 -2 -12 -5z\"/><path d=\"M918 213 c7 -3 16 -2 19 1 4 3 -2 6 -13 5 -11 0 -14 -3 -6 -6z\"/><path d=\"M763 203 c20 -2 54 -2 75 0 20 2 3 4 -38 4 -41 0 -58 -2 -37 -4z\"/><path d=\"M1395 110 c-3 -6 1 -7 9 -4 18 7 21 14 7 14 -6 0 -13 -4 -16 -10z\"/><path d=\"M1350 90 c-8 -5 -10 -10 -5 -10 6 0 17 5 25 10 8 5 11 10 5 10 -5 0\n-17 -5 -25 -10z\"/><path d=\"M590 76 c0 -2 7 -7 16 -10 8 -3 12 -2 9 4 -6 10 -25 14 -25 6z\"/><path d=\"M1158 23 c7 -3 16 -2 19 1 4 3 -2 6 -13 5 -11 0 -14 -3 -6 -6z\"/><path d=\"M830 10 c34 -11 60 -11 35 0 -11 5 -29 8 -40 8 -16 0 -15 -2 5 -8z\"/><path d=\"M1055 10 c-25 -11 1 -11 35 0 20 6 21 8 5 8 -11 0 -29 -3 -40 -8z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#6EE2C5\"><path d=\"M1119 1880 c-46 -24 -73 -78 -64 -127 12 -68 38 -89 155 -131 163\n-59 336 -195 439 -347 61 -90 82 -130 118 -235 44 -125 57 -219 51 -365 -3\n-70 -2 -125 3 -125 15 0 58 118 88 243 14 60 14 287 0 341 -6 22 -15 59 -21\n81 -5 22 -14 48 -19 57 -5 10 -9 23 -9 30 0 18 -74 161 -111 214 -43 63 -130\n155 -191 202 -62 47 -183 122 -198 122 -6 0 -29 8 -53 19 -47 21 -117 41 -138\n41 -8 -1 -30 -9 -50 -20z\"/><path d=\"M948 1473 c6 -2 18 -2 25 0 6 3 1 5 -13 5 -14 0 -19 -2 -12 -5z\"/><path d=\"M662 1170 c0 -14 2 -19 5 -12 2 6 2 18 0 25 -3 6 -5 1 -5 -13z\"/><path d=\"M1251 1164 c0 -11 3 -14 6 -6 3 7 2 16 -1 19 -3 4 -6 -2 -5 -13z\"/><path d=\"M561 784 c0 -11 3 -14 6 -6 3 7 2 16 -1 19 -3 4 -6 -2 -5 -13z\"/><path d=\"M1300 726 c0 -2 8 -10 18 -17 15 -13 16 -12 3 4 -13 16 -21 21 -21\n13z\"/><path d=\"M948 533 c12 -2 30 -2 40 0 9 3 -1 5 -23 4 -22 0 -30 -2 -17 -4z\"/><path d=\"M768 523 c17 -2 47 -2 65 0 17 2 3 4 -33 4 -36 0 -50 -2 -32 -4z\"/><path d=\"M1083 523 c20 -2 54 -2 75 0 20 2 3 4 -38 4 -41 0 -58 -2 -37 -4z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#D6116C\"><path d=\"M1505 488 c-11 -6 -49 -35 -85 -63 -167 -131 -306 -189 -523 -216\n-214 -27 -474 44 -654 178 -32 24 -61 43 -66 43 -35 0 151 -194 248 -259 77\n-51 149 -88 230 -116 112 -40 317 -64 399 -47 28 6 78 16 111 22 75 15 125 31\n201 66 133 62 280 183 301 249 18 54 -15 116 -74 141 -39 17 -61 17 -88 2z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#677DCD\"><path d=\"M933 1463 c15 -2 39 -2 55 0 15 2 2 4 -28 4 -30 0 -43 -2 -27 -4z\"/><path d=\"M850 1450 c-18 -12 -2 -12 25 0 13 6 15 9 5 9 -8 0 -22 -4 -30 -9z\"/><path d=\"M1076 1436 c27 -13 67 -43 88 -67 21 -24 34 -35 28 -24 -24 47 -116\n115 -154 115 -7 0 10 -11 38 -24z\"/><path d=\"M799 1419 l-24 -20 28 17 c15 9 27 18 27 20 0 8 -8 4 -31 -17z\"/><path d=\"M735 1360 c-10 -11 -16 -22 -13 -25 3 -3 13 6 22 20 20 30 16 32 -9\n5z\"/><path d=\"M705 1309 c-4 -6 -5 -12 -2 -15 2 -3 7 2 10 11 7 17 1 20 -8 4z\"/><path d=\"M1205 1303 c4 -10 14 -34 21 -53 7 -19 13 -28 14 -19 0 20 -28 89\n-36 89 -3 0 -3 -8 1 -17z\"/><path d=\"M687 1266 c-4 -10 -7 -25 -6 -34 0 -11 4 -9 10 7 5 13 8 29 6 35 -2\n5 -6 2 -10 -8z\"/><path d=\"M665 1147 c-4 -35 -5 -73 -3 -83 2 -10 7 16 12 60 4 43 5 80 2 83 -2\n2 -7 -24 -11 -60z\"/><path d=\"M1241 1144 c0 -32 4 -68 9 -79 5 -13 7 8 4 54 -5 90 -14 107 -13 25z\"/><path d=\"M643 1025 c-3 -9 -3 -18 -1 -21 3 -3 8 4 11 16 6 23 -1 27 -10 5z\"/><path d=\"M1260 1035 c0 -5 5 -17 10 -25 5 -8 10 -10 10 -5 0 6 -5 17 -10 25\n-5 8 -10 11 -10 5z\"/><path d=\"M623 975 c-3 -9 -3 -18 -1 -21 3 -3 8 4 11 16 6 23 -1 27 -10 5z\"/><path d=\"M1280 983 c0 -4 5 -15 10 -23 8 -13 10 -13 10 2 0 9 -4 20 -10 23 -5\n3 -10 3 -10 -2z\"/><path d=\"M603 925 c-3 -9 -3 -18 -1 -21 3 -3 8 4 11 16 6 23 -1 27 -10 5z\"/><path d=\"M1300 935 c0 -5 5 -17 10 -25 5 -8 10 -10 10 -5 0 6 -5 17 -10 25 -5\n8 -10 11 -10 5z\"/><path d=\"M587 876 c-4 -10 -7 -25 -6 -34 0 -11 4 -9 10 7 5 13 8 29 6 35 -2 5\n-6 2 -10 -8z\"/><path d=\"M1321 880 c0 -8 4 -24 9 -35 5 -13 9 -14 9 -5 0 8 -4 24 -9 35 -5 13\n-9 14 -9 5z\"/><path d=\"M564 764 c-10 -66 8 -79 47 -34 47 55 50 60 41 60 -5 0 -21 -18 -36\n-40 -33 -50 -49 -44 -40 16 3 24 4 44 1 44 -3 0 -9 -21 -13 -46z\"/><path d=\"M1343 770 c3 -57 -12 -63 -41 -19 -13 19 -28 36 -34 38 -12 4 -11 2\n40 -58 17 -20 34 -31 40 -27 14 8 14 49 1 86 -6 20 -8 16 -6 -20z\"/><path d=\"M661 755 c0 -11 4 -27 9 -35 9 -13 10 -13 9 0 0 8 -4 24 -9 35 l-9\n20 0 -20z\"/><path d=\"M1248 747 c-3 -19 -2 -25 4 -19 6 6 8 18 6 28 -3 14 -5 12 -10 -9z\"/><path d=\"M1226 693 c-6 -14 -5 -15 5 -6 7 7 10 15 7 18 -3 3 -9 -2 -12 -12z\"/><path d=\"M685 690 c4 -8 19 -29 31 -47 28 -37 29 -43 10 -43 -8 0 -17 -4 -20\n-9 -4 -5 3 -7 14 -4 32 9 33 20 4 60 -34 46 -50 64 -39 43z\"/><path d=\"M1194 645 c-25 -33 -24 -46 4 -56 15 -6 21 -5 17 1 -3 6 -13 10 -21\n10 -20 0 -18 10 8 37 12 13 19 25 16 28 -3 3 -14 -6 -24 -20z\"/><path d=\"M671 566 c-9 -11 -9 -16 1 -22 7 -4 10 -4 6 1 -4 4 -3 14 3 22 6 7 9\n13 6 13 -2 0 -10 -6 -16 -14z\"/><path d=\"M1238 568 c10 -13 10 -17 0 -21 -8 -4 -7 -6 5 -6 9 -1 17 3 17 8 0 5\n-8 15 -17 22 -16 13 -17 12 -5 -3z\"/><path d=\"M748 533 c34 -2 90 -2 125 0 34 2 6 3 -63 3 -69 0 -97 -1 -62 -3z\"/><path d=\"M1053 533 c31 -2 83 -2 115 0 31 2 5 3 -58 3 -63 0 -89 -1 -57 -3z\"/></g></svg>"},
        {"keys": ["新浪财经", "新浪新闻", "新浪网", "新浪", "sina"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 400 386\" aria-hidden=\"true\" focusable=\"false\"><path fill=\"#E60012\" d=\"M395.2,170.6c-8-48-3.2-87.2-17.6-97.6c-39.2-29.6-40,68.8-71.2,56c-12-4.8-10.4-12-10.4-65.6c0-12.8,0.801-52-7.199-58.4\n\t\tc-20-16-34.4,18.4-52,53.6c-10.4,20-24.801,44-32,48.8c-21.601,13.6-5.601-60-30.4-79.2c-24.8-18.4-62.4,92-73.6,93.6\n\t\tc-10.4,1.6,1.6-63.2-17.601-63.2c-21.6,0-40.8,44-52,81.6c-5.6,18.4-12.8,37.6-19.2,55.2c0,0-1.867,7.004-2.514,9.41\n\t\tc-5.321,18.17-8.686,39.184-8.686,54.59c0,10.399-0.801,56,56,88.8c3.996,2.284,8.243,4.476,12.685,6.573\n\t\tc33.445,18.015,75.771,29.229,122.215,30.127l-0.038-0.017c1.206,0.052,2.386,0.091,3.538,0.116c2.925,0,14.011-0.189,29.609-1.975\n\t\th0.001c0.023,0.248,0.108,0.232,0.405-0.047C265.152,378.361,334.177,363.313,372,314.6c13.601-20,21.601-42.399,24.801-64.8\n\t\tC400.801,222.6,399.2,195.4,395.2,170.6z M183.2,367.4c-91.458,0-165.6-49.07-165.6-109.601s74.142-109.6,165.6-109.6\n\t\ts165.601,49.069,165.601,109.6S274.658,367.4,183.2,367.4z\"/><path fill=\"#E60012\" d=\"M140.82,186.783c-31.2,8.001-46.827,19.368-58.827,30.568s-22.226,23.257-23.826,46.457C53.5,342.833,156,344.2,156,344.2\n\t\t\ts102.3,1.3,109.5-74.7C271.1,205.5,199.959,173.833,140.82,186.783z M109.6,324.2c-14.581,0-26.4-11.819-26.4-26.4\n\t\t\tc0-14.58,11.819-26.399,26.4-26.399C124.18,271.4,136,283.22,136,297.8C136,312.381,124.18,324.2,109.6,324.2z M134.4,269.8\n\t\t\tc-5.744,0-10.4-4.656-10.4-10.399c0-5.744,4.656-10.4,10.4-10.4s10.4,4.656,10.4,10.4C144.801,265.144,140.144,269.8,134.4,269.8z\n\t\t\t\"/></svg>"},
        {"keys": ["联合早报", "zaobao"], "svg": "<svg aria-hidden=\"true\" focusable=\"false\" shape-rendering=\"geometricPrecision\" xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 120 120\" fill=\"none\"><g id=\"Logomark\" clip-path=\"url(#zbclip)\">\n<g id=\"Group\">\n<path id=\"Vector\" d=\"M60.0033 120.007C93.1422 120.007 120.007 93.1422 120.007 60.0033C120.007 26.8644 93.1422 0 60.0033 0C26.8644 0 0 26.8644 0 60.0033C0 93.1422 26.8644 120.007 60.0033 120.007Z\" fill=\"#E90044\"></path>\n<path id=\"Vector_2\" d=\"M64.4668 0.183594L64.4799 0.216461C82.6821 2.28713 92.1151 15.1516 90.6295 30.0866C89.9787 36.6207 85.272 42.2411 80.9466 46.5336C75.0173 52.1014 63.9343 54.3627 56.5259 56.6503C56.4405 56.6766 56.355 56.7095 56.263 56.7358C54.6065 57.2945 52.9631 57.8993 51.3263 58.5172C48.263 59.6807 44.8053 60.9165 41.8078 62.251C38.2449 63.8352 34.8004 66.3069 31.4084 68.2329C30.5933 68.693 29.8045 69.2518 28.9697 69.6594C28.4306 69.9223 22.5407 74.32 22.0872 74.9116C18.1102 79.0792 15.6648 81.5575 15.4282 89.4654C15.2244 96.1902 20.9039 107.142 29.6007 111.717C38.5144 116.969 48.9006 119.993 59.9968 119.993C93.134 119.993 120 93.1269 120 59.9897C120 26.8525 95.5202 2.47119 64.4668 0.183594Z\" fill=\"#A80034\"></path>\n</g>\n<path id=\"Vector_3\" d=\"M68.733 83.2802C69.0288 81.8538 69.3772 80.4273 69.7979 79.0074C70.0477 78.1726 70.2975 77.3246 70.751 76.5818C71.7502 74.9384 73.6565 75.2013 75.3394 74.9581C76.8118 74.7477 78.2712 74.4651 79.7436 74.2613C82.2547 73.9195 84.6541 73.8012 87.0994 74.6754L87.5004 74.8201C87.7568 74.9121 88.0132 74.9975 88.2761 75.0501C89.7354 75.3328 91.3328 75.1619 92.7001 74.5834C97.2753 72.6574 96.7954 65.5908 92.4766 63.7831C89.1175 62.3763 85.8768 62.5998 82.3468 62.6327C79.8554 62.6524 77.3509 62.7708 74.8858 63.1783C73.7486 63.369 72.6245 63.8028 71.461 63.7634C69.6335 63.6976 69.5547 62.613 68.9762 61.1668C68.5883 60.2137 68.1939 59.2605 67.7732 58.3205C67.2934 57.2424 66.544 56.263 65.8998 55.2704C67.6418 54.4158 69.4561 53.7913 71.2112 52.9762C73.3016 52.0099 75.2934 50.8266 77.18 49.5119C80.7034 47.0534 83.9967 44.1019 86.5933 40.6705C92.1085 33.387 91.9902 21.8965 87.6122 14.0805C86.8168 12.6672 85.6796 10.991 84.7132 10.4585C83.0764 9.55795 80.3221 9.03206 78.4618 9.06493C77.18 9.08465 75.9047 9.30815 74.6952 9.72229C73.4462 10.1496 72.4141 10.9515 71.1389 11.2145C67.6746 11.931 64.1512 12.3714 60.5949 12.4174C58.8201 12.4372 54.8496 11.2145 53.6204 13.1405C53.1274 13.9228 53.0091 15.4807 52.9762 16.3813C52.9302 17.6631 53.2194 18.9252 53.6796 20.1216C54.5275 22.3172 55.8225 24.2827 57.9326 25.3936C58.8858 25.8932 59.7667 26.5243 60.8447 26.6097C62.4947 26.7412 63.8685 27.083 65.5185 26.544C67.129 26.0181 68.4569 24.9466 70.0411 24.4076C71.5925 23.8817 74.636 23.1652 76.1282 24.2367C77.5415 25.249 77.1668 26.8266 76.8316 28.2597C76.5292 29.581 76.1611 30.8891 75.839 32.2104C75.5103 33.5579 75.0304 34.7609 74.3073 35.9441C72.8874 38.2515 71.0929 40.8809 68.6015 42.2876C69.0748 42.0181 67.4643 37.8768 67.2605 37.4035C66.6163 35.9047 66.1233 34.945 64.6837 34.235C61.719 32.7625 58.5637 32.1118 55.2441 32.1775C53.8636 32.2038 52.4897 32.4207 51.1685 32.8217C50.0312 33.1635 47.7831 34.2087 47.7831 34.2087C47.7831 34.2087 47.9409 33.8932 48.1709 33.5974C48.3616 33.3542 48.6639 33.0781 48.9006 32.7297C48.9006 32.7297 49.1175 32.4207 49.1241 32.4207C51.6155 28.9104 49.4856 22.9351 46.8102 20.1085C45.8833 19.129 45.1077 17.9063 44.0493 17.0978C42.0115 15.5464 40.1972 13.9096 37.5415 14.9022C35.7206 15.5859 34.636 17.1701 33.742 18.8135C32.3879 21.2917 31.198 23.8948 30.5933 26.6689C29.6401 31.0271 29.4692 35.6286 30.7313 39.9474C32.1315 44.7527 34.4848 49.3344 37.7256 53.5547C38.0148 53.9359 38.2843 54.3435 38.5604 54.751C39.9737 56.8677 44.47 59.2079 41.5579 61.6796C39.8357 62.8562 37.41 64.1183 35.4643 65.3147C33.9984 66.2087 28.6672 69.5152 27.4183 70.3369C25.2358 71.7765 18.8989 76.3977 17.1109 81.3082C15.9014 85.2457 17.9721 89.5711 21.8176 91.0699C24.4339 92.0888 26.9055 91.5234 29.2194 90.1101C30.9351 89.0584 32.7888 88.1512 34.6097 87.2901C35.7338 86.7576 36.8381 86.1594 37.9819 85.6664C43.4643 83.2802 49.2227 81.6105 54.968 79.8554C55.2309 79.7765 55.507 79.6648 55.7897 79.5464C56.9598 79.0666 57.9918 78.9022 58.2613 80.4667C58.3599 81.0255 58.1364 81.3542 57.9918 81.8735C57.788 82.6163 57.742 83.4248 57.6368 84.1808C57.1372 87.5662 56.6245 90.9647 56.5325 94.3961C56.3747 100.082 57.3344 105.696 58.6097 111.205C58.9252 112.578 59.4511 114.097 60.8842 114.643C61.7847 114.984 62.7182 115.26 63.6976 115.26C66.7149 115.26 69.5152 112.999 68.8973 109.89C68.4503 107.635 68.0427 105.367 67.5497 103.126C67.1882 101.509 67.2408 99.839 67.2605 98.1956C67.2802 96.6508 67.1553 95.2178 67.2999 93.6533C67.622 90.143 68.0296 86.6984 68.7395 83.2934L68.733 83.2802ZM58.6229 62.258C58.6557 62.6656 58.6886 63.0731 58.6952 63.4741C58.6952 63.7897 58.8595 64.6508 58.8792 64.9795C58.9384 65.834 58.9844 66.2021 58.3862 66.7806C57.7946 67.3525 53.226 69.1668 51.6418 69.6927C48.7757 70.6524 45.9162 71.6122 43.0501 72.5522L32.3024 76.1216C31.5136 76.3846 30.6064 76.6804 29.7782 76.5883C27.0567 76.2794 29.8768 72.848 30.6853 72.2169C32.9466 70.4487 35.3525 68.8644 37.5612 67.0304C39.5399 65.3805 41.9655 64.1644 44.1874 62.8628C47.2375 61.0748 50.9713 60.0953 54.166 58.7478C55.0403 58.3796 55.4478 58.2087 56.3484 57.9392C56.9992 57.7486 57.8209 57.5185 58.4651 57.6565C58.189 59.1027 58.4914 60.6475 58.6229 62.258ZM63.5267 45.9819C63.3361 46.5933 61.009 47.5925 60.4437 48C59.5169 48.6705 55.461 51.037 54.2843 51.0436C52.2005 51.0501 50.4914 48.5982 49.2161 47.2112C48.8283 46.7905 48.5325 46.0937 48.2301 45.6533C48.092 45.4495 47.8094 44.5423 47.816 44.2925C47.8357 43.3459 49.5054 43.5563 49.8538 43.6155C51.7864 43.9441 53.2391 44.0033 54.659 44.1216C55.0469 44.1545 55.4413 44.1413 55.8291 44.1611C57.0781 44.2202 61.0419 44.5752 62.2777 45.0879C62.8759 45.3377 63.645 45.6007 63.5267 45.9819Z\" fill=\"white\"></path>\n</g><defs>\n<clipPath id=\"zbclip\">\n<rect width=\"120\" height=\"120\" fill=\"white\"></rect>\n</clipPath>\n</defs></svg>"},
        {"keys": ["Instagram", "instagram"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 24 24\" aria-hidden=\"true\" focusable=\"false\"><defs><linearGradient id=\"igv\" x1=\"0\" y1=\"24\" x2=\"24\" y2=\"0\" gradientUnits=\"userSpaceOnUse\"><stop offset=\"0\" stop-color=\"#F58529\"/><stop offset=\"0.35\" stop-color=\"#DD2A7B\"/><stop offset=\"0.7\" stop-color=\"#8134AF\"/><stop offset=\"1\" stop-color=\"#515BD4\"/></linearGradient></defs><path fill=\"url(#igv)\" d=\"M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077\"/></svg>"},
        {"keys": ["高德地图", "amap"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 192 192\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#0A82FA\"><path d=\"M1370 1510 c-96 -49 -377 -191 -625 -314 -465 -233 -515 -259 -515\n-275 0 -5 21 -20 48 -34 26 -13 72 -39 102 -55 30 -17 96 -52 145 -77 50 -25\n98 -52 108 -59 10 -8 38 -77 65 -157 26 -78 52 -144 59 -147 10 -3 55 48 116\n132 16 22 41 17 77 -17 32 -30 346 -217 364 -217 22 0 33 21 45 85 6 33 15 82\n21 109 5 27 15 90 21 140 5 50 15 105 20 122 5 18 14 54 19 80 5 27 16 84 24\n127 9 42 22 110 30 150 8 39 33 164 55 276 23 112 41 207 41 212 0 23 -59 1\n-220 -81z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#E6F5ED\"><path d=\"M363 1840 c-90 -21 -200 -120 -252 -225 l-32 -66 -2 -393 c-1 -217 2\n-398 6 -403 5 -4 93 -9 195 -11 103 -1 197 -5 210 -8 43 -9 21 -22 -55 -31\n-69 -9 -74 -11 -45 -18 29 -7 45 -25 22 -25 -5 0 -10 -6 -10 -13 0 -14 -103\n-35 -190 -38 -30 -1 -61 -4 -67 -7 -9 -3 -13 -33 -13 -104 0 -63 -4 -97 -10\n-93 -6 3 -10 49 -10 103 0 71 -3 93 -11 85 -19 -19 -12 -151 10 -217 27 -77\n55 -123 105 -169 99 -93 166 -115 375 -127 92 -5 164 -5 178 1 32 12 71 11 75\n-1 2 -6 12 -11 23 -11 11 1 29 0 40 0 11 -1 144 0 295 0 295 2 334 8 434 58\n27 14 70 46 95 72 49 50 111 156 111 187 -1 11 -7 3 -14 -18 -48 -134 -151\n-229 -295 -272 -78 -23 -572 -24 -591 -1 -10 13 -52 15 -261 15 -141 0 -250 4\n-254 9 -8 14 486 11 504 -3 11 -9 13 -7 8 9 -3 11 -9 81 -12 155 -11 203 -12\n220 -19 227 -3 4 -7 4 -9 2 -44 -64 -107 -140 -122 -147 -15 -7 -23 -27 -33\n-78 -7 -38 -18 -71 -24 -75 -6 -4 -25 -1 -42 6 -23 10 -32 21 -34 42 -5 49 -9\n54 -37 43 -22 -8 -27 -7 -34 14 -5 12 -15 29 -23 37 -22 24 -38 58 -38 79 0\n11 -7 23 -15 26 -11 5 -15 22 -15 63 l0 56 65 15 c58 14 66 14 80 1 13 -14 15\n-12 15 11 0 53 -16 72 -99 116 l-81 43 -183 4 -182 3 -3 368 c-2 399 -1 414\n55 510 34 60 113 130 178 159 52 22 69 24 218 26 89 0 170 0 180 0 16 -1 17\n-22 17 -301 0 -296 0 -300 21 -300 11 0 18 4 14 9 -3 5 -7 141 -10 301 -3 161\n-8 296 -11 301 -6 11 -345 10 -391 -1z m517 -1446 c0 -8 -4 -14 -10 -14 -5 0\n-10 9 -10 21 0 11 5 17 10 14 6 -3 10 -13 10 -21z m-720 -44 c0 -11 -4 -20\n-10 -20 -5 0 -10 9 -10 20 0 11 5 20 10 20 6 0 10 -9 10 -20z m22 -82 c-9 -9\n-12 -7 -12 12 0 19 3 21 12 12 9 -9 9 -15 0 -24z m125 -94 c-3 -3 -12 -4 -19\n-1 -8 3 -5 6 6 6 11 1 17 -2 13 -5z m63 -24 c0 -5 -6 -10 -14 -10 -8 0 -18 5\n-21 10 -3 6 3 10 14 10 12 0 21 -4 21 -10z\"/><path d=\"M979 1828 c-5 -19 -7 -86 -9 -263 -1 -115 -6 -218 -11 -227 -5 -9\n130 54 307 143 174 88 324 159 333 157 20 -4 20 -37 -3 -143 -26 -120 -45\n-213 -56 -283 -6 -35 -15 -72 -20 -82 -6 -10 -10 -34 -10 -54 0 -19 -5 -47\n-11 -63 -6 -15 -15 -55 -20 -88 -4 -33 -14 -87 -22 -120 -26 -107 -28 -124\n-12 -80 l15 40 163 3 c89 2 163 5 164 6 6 6 4 839 -2 844 -4 4 -5 -3 -1 -14 4\n-15 2 -24 -9 -28 -11 -4 -15 2 -15 23 0 16 5 31 12 33 13 5 2 28 -13 28 -6 0\n-7 -4 -4 -10 3 -5 -1 -10 -9 -10 -9 0 -16 4 -16 10 0 12 -68 80 -80 80 -6 0\n-10 7 -10 15 0 9 6 12 15 9 8 -4 15 -4 15 -1 0 7 -50 39 -64 41 -6 1 -17 5\n-23 9 -8 5 -13 4 -13 -2 0 -8 -93 -11 -291 -11 -191 0 -288 3 -284 10 4 6 112\n10 288 11 155 1 271 4 257 8 -23 7 -559 16 -561 9z m651 -58 c0 -5 -11 -10\n-25 -10 -14 0 -25 5 -25 10 0 6 11 10 25 10 14 0 25 -4 25 -10z m-75 -120 c-3\n-5 -13 -10 -21 -10 -8 0 -12 5 -9 10 3 6 13 10 21 10 8 0 12 -4 9 -10z m105\n-40 c0 -10 -4 -22 -10 -25 -6 -4 -10 7 -10 25 0 18 4 29 10 25 6 -3 10 -15 10\n-25z m-155 10 c-3 -5 -13 -10 -21 -10 -8 0 -14 5 -14 10 0 6 9 10 21 10 11 0\n17 -4 14 -10z m-55 -30 c0 -5 -7 -10 -15 -10 -8 0 -15 5 -15 10 0 6 7 10 15\n10 8 0 15 -4 15 -10z m-60 -30 c0 -5 -7 -10 -15 -10 -8 0 -15 5 -15 10 0 6 7\n10 15 10 8 0 15 -4 15 -10z m231 -113 c-8 -8 -11 4 -11 39 0 66 14 80 18 19 2\n-26 -2 -53 -7 -58z m-286 83 c-3 -5 -13 -10 -21 -10 -8 0 -14 5 -14 10 0 6 9\n10 21 10 11 0 17 -4 14 -10z m-60 -30 c-3 -5 -10 -10 -16 -10 -5 0 -9 5 -9 10\n0 6 7 10 16 10 8 0 12 -4 9 -10z m316 -183 c-8 -8 -11 2 -11 34 0 59 14 73 18\n19 2 -24 -2 -48 -7 -53z m-21 -102 c0 -25 -4 -45 -10 -45 -11 0 -14 73 -3 83\n11 12 13 8 13 -38z m-30 -129 c0 -14 -4 -28 -10 -31 -6 -4 -10 7 -10 24 0 17\n5 31 10 31 6 0 10 -11 10 -24z m-43 -158 c-3 -7 -5 -2 -5 12 0 14 2 19 5 13 2\n-7 2 -19 0 -25z\"/><path d=\"M1720 1700 c0 -5 5 -10 11 -10 5 0 7 5 4 10 -3 6 -8 10 -11 10 -2 0\n-4 -4 -4 -10z\"/><path d=\"M1811 1155 c-1 -267 3 -385 9 -375 12 17 11 716 -1 746 -4 10 -8\n-156 -8 -371z\"/><path d=\"M1423 648 l2 -33 189 -3 c105 -1 188 0 185 2 -2 3 -86 6 -186 7\nl-182 3 -6 28 c-4 24 -5 23 -2 -4z\"/><path d=\"M1829 604 c23 -16 23 -21 18 -108 -3 -63 -3 -77 3 -46 15 80 12 135\n-8 153 -10 10 -23 17 -28 17 -4 0 2 -7 15 -16z\"/><path d=\"M686 413 c10 -40 14 -41 14 -5 0 18 -5 32 -10 32 -6 0 -8 -11 -4 -27z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#C1F8A1\"><path d=\"M435 1829 c-87 -7 -151 -35 -215 -95 -56 -52 -90 -106 -114 -179 -14\n-44 -16 -99 -14 -419 l3 -368 178 -3 c99 -2 177 1 177 6 0 5 -10 15 -22 23\n-45 28 -154 88 -180 99 -62 26 -44 40 237 182 127 65 236 123 243 130 10 9 13\n78 12 315 0 167 -3 306 -5 308 -7 7 -219 8 -300 1z\"/></g><g transform=\"translate(0.000000,192.000000) scale(0.100000,-0.100000)\" fill=\"#B5E7F6\"><path d=\"M1160 1428 c-228 -115 -422 -216 -430 -223 -8 -7 -61 -36 -117 -64\n-57 -28 -103 -53 -103 -55 0 -6 369 173 560 271 451 233 520 264 520 234 0 -5\n-18 -100 -41 -212 -22 -112 -47 -238 -56 -279 -8 -41 -21 -109 -29 -150 -9\n-41 -19 -97 -24 -124 -5 -26 -14 -62 -19 -80 -5 -17 -15 -72 -20 -122 -6 -50\n-16 -113 -21 -140 -6 -27 -15 -76 -21 -109 -12 -64 -23 -85 -45 -85 -18 0\n-332 187 -364 217 -36 34 -61 39 -77 17 -61 -84 -106 -135 -116 -132 -7 3 -33\n69 -59 147 -27 81 -55 149 -65 157 -10 7 -56 32 -103 56 -47 23 -102 53 -123\n66 -22 13 -41 21 -44 18 -3 -2 13 -14 35 -25 23 -12 45 -27 49 -34 4 -8 46\n-33 92 -58 85 -45 101 -63 101 -117 0 -23 -2 -25 -15 -11 -14 13 -22 13 -80\n-1 l-65 -15 0 -56 c0 -41 4 -58 15 -63 8 -3 15 -15 15 -26 0 -21 16 -55 38\n-79 8 -8 18 -25 23 -37 7 -21 12 -22 34 -14 28 11 32 6 37 -43 2 -21 11 -32\n34 -42 17 -7 36 -10 42 -6 6 4 17 37 24 75 10 51 18 71 33 78 15 7 78 83 122\n147 8 11 16 -13 18 -51 2 -24 6 -104 10 -178 10 -173 10 -173 19 -188 12 -20\n516 -17 587 4 124 37 211 107 269 215 26 48 34 80 43 160 8 71 8 105 0 117 -9\n15 -35 17 -212 20 -176 2 -203 5 -208 19 -6 16 15 121 43 215 8 26 14 62 14\n82 0 19 5 47 11 63 6 15 15 53 19 83 5 30 14 78 20 105 6 28 18 83 26 123 26\n135 45 227 56 269 12 49 6 73 -19 72 -10 0 -205 -95 -433 -211z m-460 -1020\nc0 -36 -4 -35 -14 5 -4 16 -2 27 4 27 5 0 10 -14 10 -32z\"/><path d=\"M464 1065 c-10 -8 -14 -14 -9 -14 6 0 19 6 29 14 11 8 15 15 10 15\n-6 0 -19 -7 -30 -15z\"/><path d=\"M406 1035 c-11 -8 -16 -15 -10 -15 5 0 18 7 28 15 11 8 16 15 10 15\n-5 0 -18 -7 -28 -15z\"/><path d=\"M346 1005 c-11 -8 -16 -15 -10 -15 5 0 18 7 28 15 11 8 16 15 10 15\n-5 0 -18 -7 -28 -15z\"/><path d=\"M265 962 c-38 -26 -59 -62 -36 -62 6 0 8 7 5 15 -4 10 5 21 26 32 44\n25 67 42 55 42 -5 0 -28 -12 -50 -27z\"/><path d=\"M294 869 c26 -17 50 -28 53 -26 4 5 -84 57 -96 57 -3 0 16 -14 43\n-31z\"/><path d=\"M860 401 c0 -12 5 -21 10 -21 6 0 10 6 10 14 0 8 -4 18 -10 21 -5 3\n-10 -3 -10 -14z\"/></g></svg>"},
        {"keys": ["今日头条", "toutiao"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 512 512\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0.000000,512.000000) scale(0.100000,-0.100000)\" fill=\"#FF2F34\"><path d=\"M4757 4184 c-3 -3 -102 -10 -219 -16 -117 -5 -294 -13 -393 -18 -99\n-6 -265 -14 -370 -20 -104 -5 -280 -14 -390 -20 -110 -6 -284 -15 -387 -20\n-104 -6 -272 -14 -375 -20 -104 -5 -278 -14 -388 -20 -110 -6 -284 -15 -387\n-20 -104 -6 -273 -14 -378 -20 -104 -5 -275 -14 -380 -20 -348 -18 -563 -29\n-765 -39 -110 -6 -228 -13 -262 -17 l-63 -7 0 -1501 0 -1502 87 3 c155 5 333\n13 526 23 103 6 271 14 375 20 103 5 277 14 387 20 110 6 283 15 385 20 556\n29 885 46 1150 60 105 5 276 14 380 20 105 5 274 14 378 20 103 5 277 14 387\n20 278 15 524 27 765 39 113 5 226 13 253 17 l47 7 0 1498 0 1499 -178 0 c-98\n0 -181 -3 -185 -6z m-1739 -463 c9 -5 33 -16 52 -24 19 -8 53 -22 75 -32 22\n-9 51 -22 65 -27 14 -6 35 -15 47 -21 13 -6 66 -7 135 -3 62 3 196 11 298 16\n102 5 266 15 365 21 99 6 241 12 315 12 l135 2 2 -170 2 -170 -72 -63 c-95\n-82 -269 -212 -284 -212 -7 0 -13 -3 -13 -8 0 -4 -13 -13 -30 -20 -41 -19 -38\n-29 13 -36 23 -3 69 -10 102 -15 108 -18 199 -32 275 -40 80 -9 110 -18 122\n-35 4 -6 8 -70 8 -142 0 -169 -2 -172 -96 -156 -38 7 -87 14 -109 16 -94 10\n-363 54 -457 75 -117 26 -145 32 -173 37 -16 3 -39 9 -50 14 -52 22 -154 35\n-168 21 -6 -6 -19 -11 -29 -11 -10 0 -27 -4 -38 -10 -11 -5 -29 -14 -40 -20\n-11 -5 -29 -10 -39 -10 -11 0 -23 -4 -26 -10 -3 -5 -17 -10 -30 -10 -13 0 -27\n-4 -30 -10 -3 -5 -15 -10 -26 -10 -10 0 -27 -4 -37 -9 -9 -5 -37 -14 -62 -21\n-25 -7 -53 -16 -62 -21 -10 -5 -29 -9 -42 -9 -14 0 -27 -4 -30 -9 -3 -5 -20\n-11 -38 -14 -54 -9 -92 -18 -113 -27 -20 -9 -56 -17 -110 -26 -16 -3 -39 -9\n-50 -14 -25 -11 -79 -21 -125 -23 l-35 -2 -3 152 -3 153 37 15 c20 8 46 15 57\n15 11 0 34 4 51 9 31 10 84 23 161 43 60 14 137 35 215 58 24 7 24 7 -15 27\n-84 42 -130 68 -133 76 -2 4 -8 7 -13 7 -5 0 -51 28 -101 63 -50 34 -98 67\n-106 72 -9 6 -25 18 -36 28 -11 9 -26 17 -33 17 -33 0 -19 36 56 149 45 66 81\n123 81 126 0 3 9 15 20 27 11 12 20 28 20 35 0 7 4 13 8 13 5 0 15 15 24 33\n22 45 76 117 88 117 6 0 18 -4 28 -9z m-1073 -421 c0 -339 -16 -558 -53 -765\n-5 -27 -12 -57 -15 -65 -3 -8 -8 -30 -11 -49 l-6 -34 157 8 c87 5 232 9 323 9\nl165 1 3 -125 c1 -69 0 -135 -2 -146 -6 -24 16 -21 -431 -44 -104 -5 -230 -12\n-278 -16 l-88 -7 -31 -46 c-84 -122 -312 -362 -518 -543 l-75 -66 -110 -6\nc-380 -20 -385 -20 -385 3 0 11 4 21 8 21 5 0 53 39 108 87 54 47 130 114 169\n147 114 100 184 164 300 279 l110 109 -85 -6 c-47 -4 -168 -11 -270 -16 -102\n-5 -236 -12 -297 -16 -84 -5 -117 -3 -128 6 -12 10 -15 38 -15 139 0 69 4 131\n8 137 11 16 85 25 297 35 105 4 287 14 405 20 118 6 232 12 252 13 32 1 39 5\n49 31 6 17 15 38 20 47 5 10 9 28 9 41 0 13 4 27 9 32 5 6 12 30 15 55 4 25\n11 77 16 115 19 137 31 324 38 610 l7 290 95 7 c52 4 102 9 110 12 8 2 40 3\n70 3 l55 -2 0 -305z m-990 150 c55 -5 154 -14 220 -20 66 -6 145 -14 175 -18\nl55 -7 0 -165 0 -165 -45 1 c-25 1 -101 7 -170 13 -181 17 -314 29 -405 37\n-44 3 -86 11 -92 16 -14 12 -19 308 -5 322 7 8 61 5 267 -14z m-50 -520 c55\n-5 154 -14 220 -20 66 -6 156 -14 200 -18 l80 -7 0 -165 0 -165 -70 1 c-38 1\n-126 7 -195 13 -69 7 -174 16 -235 22 -60 5 -135 13 -165 17 l-55 7 -3 155\nc-1 85 0 161 3 168 4 12 17 13 63 7 31 -4 102 -11 157 -15z m2869 -286 c13 -5\n16 -22 16 -83 l0 -76 132 7 c73 4 221 12 328 18 107 5 231 13 274 16 105 9\n106 8 106 -152 0 -98 -3 -126 -16 -138 -8 -9 -18 -16 -22 -17 -8 0 -336 -16\n-612 -28 -102 -5 -186 -9 -187 -10 -2 -1 -4 -142 -5 -313 l-3 -313 -125 -6\nc-69 -3 -140 -9 -158 -13 -62 -14 -62 -17 -62 319 l0 303 -132 -4 c-73 -2\n-196 -9 -273 -14 -77 -5 -201 -12 -277 -14 -116 -4 -137 -3 -142 10 -12 32 -7\n271 7 282 6 5 73 12 147 16 254 11 525 25 597 32 l72 7 3 76 3 76 148 7 c82 3\n151 9 155 12 7 7 7 7 26 0z m563 -589 c9 -19 20 -35 25 -35 4 0 8 -4 8 -10 0\n-7 164 -265 208 -325 23 -33 42 -76 37 -85 -4 -6 -56 -10 -123 -10 -64 0 -146\n-5 -180 -10 -35 -5 -70 -6 -77 -3 -8 2 -43 50 -79 106 -36 56 -69 107 -73 112\n-5 6 -14 22 -22 38 -8 15 -18 27 -23 27 -4 0 -8 5 -8 10 0 6 -27 51 -60 100\n-38 56 -56 91 -49 96 22 13 116 22 257 23 l142 1 17 -35z m-1012 -15 c4 -6 2\n-16 -3 -23 -5 -7 -19 -28 -30 -48 -40 -72 -47 -84 -52 -89 -3 -3 -11 -15 -17\n-27 -7 -13 -19 -33 -25 -45 -7 -13 -15 -25 -18 -28 -3 -3 -11 -16 -19 -30 -8\n-14 -37 -61 -64 -105 -28 -44 -57 -92 -64 -107 -14 -27 -18 -28 -90 -28 -42 0\n-127 -5 -190 -12 -132 -14 -146 -9 -117 44 11 18 21 35 24 38 3 3 10 14 16 25\n27 49 39 70 44 75 6 5 103 166 149 244 12 23 34 56 48 74 l24 32 112 1 c62 0\n135 4 162 9 75 11 103 11 110 0z m-1133 -65 c26 -29 38 -44 38 -49 0 -6 193\n-302 210 -323 6 -7 10 -15 10 -19 0 -4 12 -23 26 -41 15 -20 23 -38 18 -43\n-14 -14 -169 -30 -285 -30 l-107 0 -76 118 c-42 64 -79 122 -83 127 -5 6 -14\n22 -22 38 -8 15 -18 27 -23 27 -4 0 -8 5 -8 10 0 6 -23 45 -50 86 -28 41 -48\n79 -45 84 3 6 54 10 113 11 59 1 132 4 162 9 87 12 108 11 122 -5z\"/><path d=\"M3805 3328 c-93 -4 -258 -12 -365 -17 -107 -6 -207 -11 -222 -11 -16\n0 -28 -1 -28 -3 0 -2 39 -23 88 -47 82 -40 107 -51 160 -71 43 -17 77 -31 94\n-40 10 -5 26 -9 36 -9 10 0 23 -5 30 -12 13 -13 0 -18 187 73 72 34 132 66\n133 71 2 4 8 8 13 8 5 0 33 15 60 34 l51 34 -34 -1 c-18 -1 -109 -5 -203 -9z\"/></g><g transform=\"translate(0.000000,512.000000) scale(0.100000,-0.100000)\" fill=\"#FF5054\"><path d=\"M4800 4199 c-96 -4 -265 -12 -375 -18 -110 -6 -288 -16 -395 -21\n-107 -6 -276 -15 -375 -20 -189 -10 -435 -23 -770 -40 -110 -6 -281 -15 -380\n-20 -99 -5 -268 -14 -375 -20 -107 -5 -283 -14 -390 -20 -107 -6 -283 -15\n-390 -20 -107 -6 -276 -15 -375 -20 -399 -21 -686 -36 -967 -50 -5 0 -8 -5 -8\n-11 0 -8 18 -10 63 -5 34 4 152 11 262 17 202 10 417 21 765 39 104 6 275 15\n380 20 104 6 274 14 377 20 104 5 278 14 388 20 110 6 284 15 388 20 103 6\n271 14 375 20 103 5 277 14 387 20 110 6 284 15 388 20 288 15 553 29 757 40\n102 6 276 13 388 16 111 3 202 10 202 15 0 10 -55 10 -320 -2z\"/><path d=\"M2949 3688 c-17 -24 -38 -58 -47 -75 -9 -18 -19 -33 -24 -33 -4 0 -8\n-6 -8 -13 0 -7 -9 -23 -20 -35 -11 -12 -20 -24 -20 -27 0 -3 -36 -60 -81 -126\n-75 -113 -89 -149 -56 -149 7 0 22 -8 33 -17 11 -10 27 -22 36 -28 8 -5 56\n-38 106 -72 50 -35 96 -63 101 -63 5 0 11 -3 13 -7 3 -8 49 -34 133 -76 39\n-20 39 -20 15 -27 -78 -23 -155 -44 -215 -58 -77 -20 -130 -33 -161 -43 -17\n-5 -40 -9 -51 -9 -11 0 -37 -7 -57 -15 l-37 -15 3 -153 3 -152 35 2 c46 2 100\n12 125 23 11 5 34 11 50 14 54 9 90 17 110 26 21 9 59 18 113 27 18 3 35 9 38\n14 3 5 16 9 30 9 13 0 32 4 42 9 9 5 37 14 62 21 25 7 53 16 62 21 10 5 27 9\n37 9 11 0 23 5 26 10 3 6 17 10 30 10 13 0 27 5 30 10 3 6 15 10 26 10 10 0\n28 5 39 10 11 6 29 15 40 20 11 6 28 10 38 10 10 0 23 5 29 11 14 14 116 1\n168 -21 11 -5 34 -11 50 -14 28 -5 56 -11 173 -37 94 -21 363 -65 457 -75 22\n-2 71 -9 109 -16 94 -16 96 -13 96 156 0 72 -4 136 -8 142 -12 17 -42 26 -122\n35 -76 8 -167 22 -275 40 -33 5 -79 12 -102 15 -51 7 -54 17 -13 36 17 7 30\n16 30 20 0 5 6 8 13 8 15 0 189 130 284 212 l72 63 -2 170 -2 170 -135 -2\nc-74 0 -216 -6 -315 -12 -99 -6 -263 -16 -365 -21 -102 -5 -236 -13 -298 -16\n-69 -4 -122 -3 -135 3 -12 6 -33 15 -47 21 -14 5 -43 18 -65 27 -22 10 -56 24\n-75 32 -19 8 -43 19 -52 24 -29 15 -36 11 -69 -33z m89 6 c21 -9 46 -20 57\n-24 11 -4 38 -16 60 -26 107 -47 123 -49 280 -42 251 11 562 28 710 38 77 5\n188 13 248 16 l107 7 0 -161 0 -161 -48 -45 c-94 -89 -210 -176 -359 -270 -24\n-14 -43 -30 -43 -35 0 -5 19 -11 43 -14 23 -3 69 -11 102 -17 74 -14 154 -26\n266 -40 107 -13 144 -23 143 -38 -1 -7 -2 -71 -2 -143 l-2 -130 -57 6 c-83 9\n-199 24 -263 35 -30 5 -86 14 -125 21 -70 11 -189 34 -255 49 -104 23 -142 33\n-243 58 -37 10 -64 8 -102 -8 -101 -41 -359 -125 -510 -165 -164 -44 -313 -80\n-378 -91 l-38 -6 3 143 3 143 45 13 c25 7 104 26 175 43 72 17 141 35 155 40\n14 4 45 13 70 20 65 18 100 31 99 39 0 3 -42 26 -92 51 -81 39 -307 183 -376\n238 l-25 20 91 138 c49 77 115 178 146 227 31 48 62 87 68 87 6 0 27 -7 47\n-16z\"/><path d=\"M3959 3356 c-2 -3 -108 -10 -234 -16 -461 -22 -556 -27 -560 -31 -18\n-19 158 -105 375 -185 36 -13 72 -24 81 -24 42 0 458 229 459 253 0 7 -113 10\n-121 3z m32 -52 c-27 -19 -55 -34 -60 -34 -5 0 -11 -4 -13 -8 -1 -5 -61 -37\n-133 -71 -187 -91 -174 -86 -187 -73 -7 7 -20 12 -30 12 -10 0 -26 4 -36 9\n-17 9 -51 23 -94 40 -53 20 -78 31 -160 71 -49 24 -88 45 -88 47 0 2 12 3 28\n3 15 0 115 5 222 11 163 8 429 20 568 26 l34 1 -51 -34z\"/><path d=\"M1820 3604 c-8 -3 -58 -8 -110 -12 l-95 -7 -7 -290 c-7 -286 -19\n-473 -38 -610 -5 -38 -12 -90 -16 -115 -3 -25 -10 -49 -15 -55 -5 -5 -9 -19\n-9 -32 0 -13 -4 -31 -9 -41 -5 -9 -14 -30 -20 -47 -10 -26 -17 -30 -49 -31\n-20 -1 -134 -7 -252 -13 -118 -6 -300 -16 -405 -20 -212 -10 -286 -19 -297\n-35 -4 -6 -8 -68 -8 -137 0 -100 3 -129 15 -139 16 -13 8 -13 440 11 116 7\n243 13 283 13 39 1 72 4 72 9 0 13 -156 8 -645 -22 -71 -5 -131 -7 -133 -6 -2\n1 -3 63 -4 136 l0 134 88 7 c84 6 266 16 698 38 208 10 197 6 223 80 60 169\n88 424 98 889 2 140 8 258 12 262 5 3 74 9 156 13 l147 7 0 -163 c0 -294 -25\n-665 -56 -843 -13 -73 -18 -98 -40 -188 l-7 -29 119 6 c66 4 205 12 310 18\n105 6 198 9 207 5 15 -5 17 -24 17 -136 0 -154 21 -138 -185 -145 -251 -9\n-570 -26 -587 -32 -10 -3 -39 -36 -65 -74 -79 -112 -214 -259 -379 -412 -86\n-78 -168 -150 -183 -159 -20 -13 -65 -18 -201 -23 -96 -3 -201 -9 -232 -12\n-32 -4 -58 -3 -58 2 0 5 20 23 43 41 23 18 56 45 72 60 17 15 64 57 105 93 41\n36 77 67 80 70 3 3 48 43 100 90 130 116 285 268 279 275 -3 2 -52 -41 -110\n-98 -112 -110 -183 -176 -294 -273 -39 -33 -115 -100 -169 -147 -55 -48 -103\n-87 -108 -87 -4 0 -8 -10 -8 -21 0 -23 5 -23 385 -3 l110 6 75 66 c206 181\n434 421 518 543 l31 46 88 7 c48 4 174 11 278 16 447 23 425 20 431 44 2 11 3\n77 2 146 l-3 125 -165 -1 c-91 0 -236 -4 -323 -9 l-157 -8 6 34 c3 19 8 41 11\n49 3 8 10 38 15 65 37 207 53 426 53 765 l0 305 -55 2 c-30 0 -62 -1 -70 -3z\"/><path d=\"M688 3464 c-14 -14 -9 -310 5 -322 6 -5 48 -13 92 -16 91 -8 224 -20\n405 -37 69 -6 145 -12 170 -13 l45 -1 0 165 0 165 -55 7 c-30 4 -109 12 -175\n18 -66 6 -165 15 -220 20 -206 19 -260 22 -267 14z m202 -25 c69 -6 170 -15\n225 -20 55 -5 139 -12 188 -15 78 -6 88 -9 93 -28 2 -12 3 -79 2 -151 l-3\n-130 -80 3 c-44 1 -123 6 -175 12 -52 5 -153 14 -225 20 -71 6 -149 14 -172\n16 l-43 5 0 156 0 155 33 -6 c17 -3 88 -11 157 -17z\"/><path d=\"M685 2938 c-3 -7 -4 -83 -3 -168 l3 -155 55 -7 c30 -4 105 -12 165\n-17 61 -6 166 -15 235 -22 69 -6 157 -12 195 -13 l70 -1 0 165 0 165 -80 7\nc-44 4 -134 12 -200 18 -66 6 -165 15 -220 20 -55 4 -126 11 -157 15 -46 6\n-59 5 -63 -7z m265 -28 c52 -5 154 -14 225 -20 72 -6 150 -14 175 -18 l45 -7\n0 -150 0 -150 -30 2 c-31 1 -174 14 -390 33 -66 7 -154 15 -195 18 l-75 7 -3\n153 -3 154 78 -6 c43 -4 121 -11 173 -16z\"/><path d=\"M3748 2644 c-4 -3 -73 -9 -155 -12 l-148 -7 -3 -76 -3 -76 -72 -7\nc-72 -7 -343 -21 -597 -32 -74 -4 -141 -11 -147 -16 -14 -11 -19 -250 -7 -282\n5 -13 26 -14 142 -10 76 2 200 9 277 14 77 5 200 12 273 14 l132 4 0 -303 c0\n-336 0 -333 62 -319 18 4 89 10 158 13 l125 6 3 313 c1 171 3 312 5 313 1 1\n85 5 187 10 276 12 604 28 612 28 4 1 14 8 22 17 13 12 16 40 16 138 0 160 -1\n161 -106 152 -43 -3 -167 -11 -274 -16 -107 -6 -255 -14 -328 -18 l-132 -7 0\n76 c0 61 -3 78 -16 83 -19 7 -19 7 -26 0z m30 -97 l3 -77 112 5 c62 3 186 10\n277 15 91 5 225 12 298 15 l132 6 2 -120 c0 -67 1 -127 2 -133 1 -17 -61 -24\n-339 -38 -126 -7 -286 -15 -355 -19 l-125 -6 -3 -308 -2 -308 -24 -9 c-13 -5\n-84 -10 -157 -11 l-134 -2 -5 309 -5 309 -45 -1 c-25 0 -146 -6 -270 -13 -124\n-6 -289 -15 -367 -18 l-143 -6 0 131 c0 80 4 133 10 137 10 6 83 11 589 35\n117 6 218 13 222 16 5 3 9 39 9 80 0 41 3 75 8 75 15 3 287 15 297 14 6 -1 11\n-36 13 -78z\"/><path d=\"M3984 2080 c-29 -4 -57 -11 -63 -14 -7 -5 11 -40 49 -96 33 -49 60\n-94 60 -100 0 -5 4 -10 8 -10 5 0 15 -12 23 -27 8 -16 17 -32 22 -38 4 -5 37\n-56 73 -112 36 -56 71 -104 79 -106 7 -3 42 -2 77 3 34 5 116 10 180 10 67 0\n119 4 123 10 5 9 -14 52 -37 85 -44 60 -208 318 -208 325 0 6 -4 10 -8 10 -5\n0 -16 16 -25 35 l-17 35 -142 -1 c-79 -1 -166 -5 -194 -9z m351 -47 c16 -25\n81 -127 146 -226 66 -99 119 -183 119 -187 0 -18 -367 -30 -378 -13 -4 6 -39\n59 -78 119 -150 229 -204 315 -204 323 0 5 44 12 98 16 53 3 106 7 117 9 11 2\n50 4 87 5 l66 1 27 -47z\"/><path d=\"M3215 2040 c-27 -5 -100 -9 -162 -9 l-112 -1 -24 -32 c-14 -18 -36\n-51 -48 -74 -46 -78 -143 -239 -149 -244 -5 -5 -17 -26 -44 -75 -6 -11 -13\n-22 -16 -25 -3 -3 -13 -20 -24 -38 -29 -53 -15 -58 117 -44 63 7 148 12 190\n12 72 0 76 1 90 28 7 15 36 63 64 107 27 44 56 91 64 105 8 14 16 27 19 30 3\n3 11 15 18 28 6 12 18 32 25 45 6 12 14 24 17 27 5 5 12 17 52 89 11 20 25 41\n30 48 5 7 7 17 3 23 -7 11 -35 11 -110 0z m85 -26 c0 -8 -13 -34 -28 -57 -16\n-23 -42 -64 -58 -91 -30 -52 -40 -68 -138 -230 -33 -55 -68 -101 -80 -105 -23\n-9 -356 -23 -356 -15 0 2 19 35 41 72 23 37 49 81 59 97 9 17 41 68 70 115 29\n47 62 101 73 121 50 93 43 90 227 99 91 4 171 8 178 8 6 1 12 -5 12 -14z\"/><path d=\"M2070 1980 c-30 -5 -103 -8 -162 -9 -59 -1 -110 -5 -113 -11 -3 -5\n17 -43 45 -84 27 -41 50 -80 50 -86 0 -5 4 -10 8 -10 5 0 15 -12 23 -27 8 -16\n17 -32 22 -38 4 -5 41 -63 83 -127 l76 -118 107 0 c116 0 271 16 285 30 5 5\n-3 23 -18 43 -14 18 -26 37 -26 41 0 4 -4 12 -10 19 -17 21 -210 317 -210 323\n0 2 -6 12 -12 20 -42 49 -40 49 -148 34z m217 -170 c89 -134 193 -298 193\n-305 0 -1 -50 -5 -112 -9 -62 -4 -144 -9 -183 -13 l-70 -6 -91 139 c-202 308\n-216 332 -196 335 17 3 299 16 327 15 27 -1 39 -16 132 -156z\"/><path d=\"M5058 1184 c-4 -3 -104 -10 -225 -15 -235 -11 -462 -22 -778 -39\n-110 -6 -284 -15 -387 -20 -177 -9 -302 -16 -755 -40 -104 -5 -278 -14 -388\n-20 -110 -6 -284 -15 -388 -20 -103 -6 -271 -14 -375 -20 -103 -5 -277 -14\n-387 -20 -110 -6 -284 -15 -388 -20 -103 -6 -274 -15 -380 -20 -105 -6 -283\n-14 -394 -18 -177 -6 -228 -12 -212 -26 2 -1 74 1 159 5 85 5 252 13 370 19\n118 6 294 15 390 20 96 5 263 14 370 20 107 5 283 14 390 20 107 6 281 15 385\n20 291 15 551 29 763 40 254 13 532 28 772 40 107 6 274 15 370 20 96 5 274\n14 395 20 121 6 284 15 361 20 78 6 178 10 222 10 95 0 172 10 172 21 0 10\n-53 12 -62 3z\"/></g></svg>"},
        {"keys": ["游民星空", "gamersky"], "svg": "<svg shape-rendering=\"geometricPrecision\" viewBox=\"0 0 48 48\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#F70B0A\"><path d=\"M199 443 l-156 -3 -6 -198 c-3 -108 -2 -201 2 -205 5 -4 96 -5 203\n-1 l195 7 7 193 c4 107 4 198 1 204 -3 5 -25 9 -48 8 -23 -1 -112 -4 -198 -5z\nm189 -76 c27 -26 28 -30 30 -139 2 -109 1 -113 -25 -140 -26 -27 -29 -28 -138\n-28 -109 0 -112 1 -138 28 -16 17 -27 38 -26 53 1 13 -2 64 -6 112 -8 88 -8\n88 21 118 l29 31 113 -4 c105 -4 114 -6 140 -31z\"/><path d=\"M245 290 c-3 -5 3 -10 15 -10 12 0 18 5 15 10 -3 6 -10 10 -15 10 -5\n0 -12 -4 -15 -10z\"/><path d=\"M240 165 c-10 -13 -9 -15 9 -15 12 0 21 6 21 15 0 8 -4 15 -9 15 -5\n0 -14 -7 -21 -15z\"/></g><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#2F0803\"><path d=\"M348 367 c17 -18 19 -26 10 -35 -17 -17 -73 -15 -88 4 -9 10 -26 14\n-49 12 l-36 -3 0 -95 c0 -88 2 -95 20 -97 29 -4 67 32 63 59 -2 17 -10 23 -28\n23 -34 0 -37 28 -5 49 20 13 30 15 40 6 7 -6 26 -13 42 -14 15 -2 31 -4 36 -5\n4 0 7 -25 7 -54 0 -43 -5 -58 -23 -75 -20 -19 -35 -22 -115 -22 -73 0 -94 3\n-98 15 -4 8 -12 15 -20 15 -23 0 -16 -35 14 -63 27 -26 32 -27 138 -27 108 0\n111 1 137 28 26 27 27 31 25 138 -2 101 -4 111 -27 137 -13 15 -34 27 -45 27\n-19 0 -19 -1 2 -23z\"/></g><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#F2763D\"><path d=\"M34 437 c-2 -7 -3 -78 -1 -157 l3 -145 2 152 2 152 158 4 157 3 -158\n2 c-121 1 -159 -1 -163 -11z\"/><path d=\"M105 370 c-28 -29 -28 -30 -21 -117 6 -75 11 -90 32 -110 22 -20 35\n-23 112 -23 79 0 89 3 110 24 15 17 21 34 20 58 -3 32 -4 33 -41 29 -35 -3\n-38 -6 -43 -42 -6 -38 -7 -39 -50 -39 -42 0 -43 0 -46 38 -3 35 -5 37 -39 40\n-32 3 -38 7 -43 34 -20 102 4 126 134 131 l95 3 -96 2 c-94 2 -96 2 -124 -28z\"/><path d=\"M250 270 c20 -13 43 -13 35 0 -3 6 -16 10 -28 10 -18 0 -19 -2 -7\n-10z\"/><path d=\"M442 158 l-2 -117 -122 -4 -123 -3 123 -2 c94 -1 124 1 128 11 2 7 3\n62 1 123 l-3 109 -2 -117z\"/></g><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#D2B593\"><path d=\"M240 469 c-25 -4 -79 -8 -121 -8 -49 -1 -80 -6 -87 -13 -5 -7 -12\n-56 -16 -108 -3 -52 -8 -124 -11 -160 -4 -54 -3 -61 6 -40 6 14 14 88 18 165\nl6 140 150 6 c83 4 161 11 175 17 22 9 19 11 -25 10 -27 0 -70 -4 -95 -9z\"/><path d=\"M112 367 c-23 -24 -27 -51 -16 -106 6 -27 10 -31 40 -31 27 0 34 4\n34 19 0 14 -7 18 -32 17 -32 -1 -33 1 -36 40 -4 52 17 71 83 77 l50 3 -51 2\nc-41 2 -54 -2 -72 -21z\"/><path d=\"M245 385 c23 -8 83 -10 79 -3 -3 4 -24 8 -47 7 -23 0 -37 -2 -32 -4z\"/><path d=\"M208 363 c12 -2 30 -2 40 0 9 3 -1 5 -23 4 -22 0 -30 -2 -17 -4z\"/><path d=\"M173 320 c0 -25 2 -35 4 -22 2 12 2 32 0 45 -2 12 -4 2 -4 -23z\"/><path d=\"M345 350 c6 -9 -2 -11 -33 -8 -22 2 -38 0 -36 -4 7 -11 72 -10 79 1\n3 5 0 13 -6 17 -8 5 -9 3 -4 -6z\"/><path d=\"M465 280 c-5 -8 -12 -67 -15 -130 l-5 -115 -120 -5 c-74 -3 -128 -10\n-140 -18 -17 -11 -11 -12 45 -7 36 3 97 8 135 12 39 3 76 10 83 15 6 6 12 29\n12 51 0 22 5 68 11 103 12 72 10 118 -6 94z\"/><path d=\"M220 253 c0 -10 7 -14 20 -10 11 3 23 1 26 -4 3 -5 23 -9 45 -9 32 0\n40 3 37 16 -4 23 -128 29 -128 7z\"/></g><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#ECF1E1\"><path d=\"M1 348 c1 -98 3 -123 10 -93 4 22 8 72 8 111 1 40 6 75 13 82 7 7 43\n12 88 13 41 0 95 4 120 8 33 6 8 9 -97 10 l-143 1 1 -132z\"/><path d=\"M185 382 c-65 -4 -87 -24 -83 -76 3 -37 5 -40 33 -40 28 0 30 2 33\n44 2 25 9 48 15 52 21 13 74 9 87 -7 7 -8 28 -15 48 -15 34 0 35 1 18 19 -19\n21 -68 28 -151 23z\"/><path d=\"M466 164 c-3 -26 -6 -63 -6 -83 0 -49 -14 -61 -74 -62 -28 0 -69 -4\n-91 -8 -31 -7 -15 -9 73 -10 l112 -1 0 105 c0 58 -2 105 -4 105 -2 0 -6 -21\n-10 -46z\"/></g><g transform=\"translate(0.000000,48.000000) scale(0.100000,-0.100000)\" fill=\"#917764\"><path d=\"M365 470 c-11 -5 -33 -10 -50 -11 -16 -2 6 -5 50 -8 l80 -6 6 -105\nc3 -58 6 -95 7 -83 1 12 7 25 12 28 6 3 10 48 10 101 l0 94 -47 -1 c-27 0 -57\n-4 -68 -9z\"/><path d=\"M325 378 c4 -9 13 -19 21 -22 25 -10 5 -26 -32 -26 -22 0 -37 6 -40\n15 -6 16 -94 22 -94 7 0 -4 17 -6 38 -4 26 3 42 -1 51 -12 16 -19 74 -21 90\n-3 8 11 5 19 -15 38 -17 16 -23 18 -19 7z\"/><path d=\"M181 304 c0 -11 3 -14 6 -6 3 7 2 16 -1 19 -3 4 -6 -2 -5 -13z\"/><path d=\"M172 250 c0 -19 2 -27 5 -17 2 9 2 25 0 35 -3 9 -5 1 -5 -18z\"/><path d=\"M214 265 c-9 -21 6 -37 28 -32 13 4 22 -1 28 -16 7 -17 9 -18 9 -5 1\n20 -18 34 -41 30 -21 -4 -25 24 -5 31 9 4 9 6 -1 6 -7 1 -15 -6 -18 -14z\"/><path d=\"M286 269 c3 -6 17 -8 30 -5 16 4 26 1 33 -11 10 -17 10 -17 11 0 0 9\n-3 18 -7 18 -54 8 -73 8 -67 -2z\"/><path d=\"M17 175 c-4 -22 -10 -70 -13 -107 l-6 -68 80 0 c47 0 93 6 113 14 33\n14 32 15 -61 18 l-95 3 -5 90 c-4 78 -6 85 -13 50z\"/></g></svg>"},
    ]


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
    for extra in missing_platform_marks() + official_media_marks():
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
DT = re.compile(r"(?:约\s*)?(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?")
DT_CN = re.compile(r"(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?")
LEGACY_YEAR = 2026


def parse_dt(text: str, default_year: int | None = None):
    """Parse a discovery timestamp.

    A 4-digit year in the text (2027-01-01 13:21, 2027/01/01, 2027年1月1日) is kept.
    Yearless legacy text such as "1月1日 13:21" uses default_year when the caller
    can infer it from the same clue, otherwise the historical fallback 2026.
    """
    if not text:
        return None
    fallback = LEGACY_YEAR if default_year is None else int(default_year)
    m = DT.search(text)
    if m:
        year = int(m.group(1)) if m.group(1) else fallback
        month, day = int(m.group(2)), int(m.group(3))
        hour = int(m.group(4)) if m.group(4) is not None else None
        minute = int(m.group(5)) if m.group(5) is not None else None
        second = int(m.group(6)) if m.group(6) is not None else None
        return year, month, day, hour, minute, second
    m = DT_CN.search(text)
    if m:
        year = int(m.group(1)) if m.group(1) else fallback
        month, day = int(m.group(2)), int(m.group(3))
        hour = int(m.group(4)) if m.group(4) is not None else None
        minute = int(m.group(5)) if m.group(5) is not None else None
        second = int(m.group(6)) if m.group(6) is not None else None
        return year, month, day, hour, minute, second
    return None


def year_from_clue(clue: dict) -> int | None:
    """Year carried by the same clue's discoveredAt / date, if any."""
    if not isinstance(clue, dict):
        return None
    for key in ("discoveredAt", "date"):
        t = parse_dt(str(clue.get(key) or ""))
        if t:
            return t[0]
    return None


def clue_discovery_sort_key(clue: dict, raw: dict | None = None) -> tuple:
    """Sort by the full discovery time, including the year.

    Public foundAt is displayed without a year ("1月1日 13:21"), so sorting on
    foundAt would treat 2027-01-01 as 2026-01-01 and sink it to the bottom.
    """
    raw = raw or {}
    discovered = str(raw.get("discoveredAt") or clue.get("discoveredAt") or "")
    t = parse_dt(discovered)
    if not t:
        t = parse_dt(str(clue.get("foundAt") or ""), default_year=year_from_clue(raw) or year_from_clue(clue))
    return to_sort_key(t)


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



EXPLICIT_MEDIA_RE = re.compile(
    r"media/([A-Za-z0-9][A-Za-z0-9_.-]*\.(?:jpg|jpeg|png|webp))",
    re.I,
)


def _explicit_media_texts(raw: dict) -> list[str]:
    texts: list[str] = []
    for field in ("images", "evidenceImages", "screenshots", "media"):
        val = raw.get(field)
        if isinstance(val, str) and val.strip():
            texts.append(val)
        elif isinstance(val, list):
            for item in val:
                if isinstance(item, str) and item.strip():
                    texts.append(item)
                elif isinstance(item, dict):
                    for key in ("src", "path", "file", "url", "href", "media"):
                        if isinstance(item.get(key), str) and item.get(key).strip():
                            texts.append(item[key])
    for item in raw.get("pending") or []:
        if isinstance(item, str):
            texts.append(item)
        elif isinstance(item, dict):
            for key in ("reason", "source", "path", "media", "file"):
                if isinstance(item.get(key), str):
                    texts.append(item[key])
    return texts


def explicit_media_names(raw: dict) -> list[str]:
    names: list[str] = []
    seen = set()
    for text in _explicit_media_texts(raw):
        for m in EXPLICIT_MEDIA_RE.finditer(text):
            name = m.group(1)
            if name in seen:
                continue
            seen.add(name)
            names.append(name)
    return names


def _absolute_media_source(raw: dict, name: str) -> Path | None:
    needle = "/media/" + name
    for text in _explicit_media_texts(raw):
        for m in re.finditer(r"(/workspace/\S+)", text):
            candidate = Path(m.group(1).rstrip("。；，、）)"))
            if candidate.name == name and candidate.is_file() and needle in str(candidate):
                return candidate
    direct = MEDIA / name
    if direct.is_file():
        return direct
    return None


def adopt_explicit_media(raw: dict) -> list[str]:
    """Use explicitly delivered media/<filename> files without resizing or rescanning.

    Returns image keys (filename stem) when at least one explicit file can be
    resolved. Copies the original bytes into media/ when the delivered file is
    still outside the site media directory. Returns [] when nothing explicit
    can be resolved, so the legacy collector remains the fallback.
    """
    names = explicit_media_names(raw)
    if not names:
        return []
    keys: list[str] = []
    for name in names:
        dest = MEDIA / name
        source = dest if dest.is_file() else _absolute_media_source(raw, name)
        if source is None or not source.is_file():
            continue
        if source.resolve() != dest.resolve():
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(source.read_bytes())
        suffix = dest.suffix.lower()
        if suffix not in {".jpg", ".jpeg"}:
            continue
        keys.append(dest.stem)
    return keys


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
    "涉文革",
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
        raise SystemExit(f"risk-tags.json values must match the locked {len(DOMAIN_TAGS)} names in order")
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
            explicit_keys = adopt_explicit_media(raw) if not prev_keys else []
            if explicit_keys:
                for key in explicit_keys:
                    images[key] = media_url(key)
                    keys.append(key)
                paths = []
            else:
                paths, notes = collect_images(raw)
            if explicit_keys:
                pass
            elif paths:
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

    raw_for_sort = {c["id"]: c for c in raw_clues}
    clues.sort(
        key=lambda c: (clue_discovery_sort_key(c, raw_for_sort.get(c["id"])), rad_num(c["id"])),
        reverse=True,
    )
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
