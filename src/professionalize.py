# -*- coding: utf-8 -*-
import re

ISO_DT = re.compile(r"20(\d{2})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?")
BOT = r"(?:Pulse|Thread|Frame|Note|Radar)"
ROUND = r"(?:第[一二三四五六七八九十百零〇两0-9]+轮)"

def _fmt_iso(m):
    year = int("20" + m.group(1))
    mo, d = int(m.group(2)), int(m.group(3))
    if m.group(4) is not None:
        clock = f"{int(m.group(4)):02d}:{m.group(5)}"
        if year != 2026:
            return f"{year}年{mo}月{d}日 {clock}"
        return f"{mo}月{d}日 {clock}"
    if year != 2026:
        return f"{year}年{mo}月{d}日"
    return f"{mo}月{d}日"


def professionalize(text: str, add_period: bool = True) -> str:
    if not text:
        return text
    s = text
    s = s.replace("Threads", "\x00THREADS\x00")
    s = ISO_DT.sub(_fmt_iso, s)

    # --- image-cap internal notes ---
    s = re.sub(r"可入库的\s*\d+\s*张原图因台账图片上限暂记待补图。?", "", s)
    s = re.sub(r"（?因台账图片上限，原图暂记待补图。?）?", "", s)
    s = re.sub(r"[，；]?(?:原图|新图)因台账图片上限暂记待补图。?", "", s)
    s = re.sub(r"因台账图片上限暂记待补图。?", "", s)
    s = re.sub(r"台账图片上限", "", s)

    # --- "第N轮 BOT 在…交来/补入/见到" ---
    s = re.sub(
        ROUND + r"\s*" + BOT + r"\s*在\s*72\s*小时模板检索中(?:交来|补入)",
        "补充境外样本",
        s,
    )
    s = re.sub(
        ROUND + r"\s*" + BOT + r"\s*在(?:新窗口|回补窗口)(?:交来|补入)",
        "境外监测发现",
        s,
    )
    s = re.sub(ROUND + r"\s*" + BOT + r"\s*在新窗口交来", "境外监测发现", s)
    s = re.sub(ROUND + r"\s*" + BOT + r"\s*交来", "境外监测发现", s)
    s = re.sub(ROUND + r"\s*" + BOT + r"\s*补入", "补充境外样本", s)
    s = re.sub(ROUND + r"\s*" + BOT + r"\s*见到", "境外监测发现", s)

    # without 第N轮
    s = re.sub(BOT + r"\s*续查交来", "补充境外样本", s)
    s = re.sub(BOT + r"\s*在(?:新窗口|回补窗口|(?:72\s*小时)?模板检索中)(?:交来|补入)", "补充境外样本", s)
    s = re.sub(BOT + r"\s*交来", "境外监测发现", s)
    s = re.sub(BOT + r"\s*补入", "补充境外样本", s)
    s = re.sub(BOT + r"\s*在\s*X\s*上见到", "境外监测于 X 见到", s)
    s = re.sub(BOT + r"\s*还提到", "境外样本中还可见", s)
    s = re.sub(r"Thread 成功读到", "已核验", s)
    s = re.sub(r"Thread 首轮交来该", "已核验该", s)
    s = re.sub(r"Thread 首轮交来此条，并更正", "入库时更正", s)
    s = re.sub(r"Thread 首轮交来此条，并", "入库时", s)
    s = re.sub(r"Thread 首轮交来此条", "已入库", s)
    s = re.sub(r"首轮未派 Frame。?", "", s)
    s = re.sub(r"未派 Frame。?", "", s)

    # Frame / Note blocked on login — collapse to a single neutral sentence
    s = re.sub(
        r"Frame 回查：\s*",
        "",
        s,
    )
    s = re.sub(
        r"(?:Frame|Note)\s*(?:本轮)?(?:精选/推荐/热榜仍被英文登录框挡住，\s*)?"
        r"(?:站内搜索)?(?:仍)?(?:本轮)?(?:再次|仍)?(?:停在|未能打开|未能进入)[^\n。；]{0,60}[。；]?",
        "原帖尚未在站内打开核对。",
        s,
    )
    s = re.sub(
        r"(?:Frame|Note)\s*本轮(?:仍)?(?:未能)?(?:打开站内原帖|打开站内原页|进入境内站|进入境内笔记流|打开原帖)[^\n。；]*[。；]?",
        "原帖尚未在站内打开核对。",
        s,
    )
    s = re.sub(r"Note 未能进入境内站[；。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(
        r"Note 本轮仍停在(?: rednote)?\s*国际站登录墙[，。]?(?:原帖与评论均未打开[。；]?)?",
        "原帖尚未在站内打开核对。",
        s,
    )

    # login/captcha without bot names
    s = re.sub(r"小红书本轮仍停在国际站登录墙，未能回查。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮小红书仍跳到国际站登录墙，指定回搜词未执行。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮小红书已按用户选择跳过。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮小红书已跳过。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(
        r"站内搜索(?:本轮)?(?:再次|仍)?停在验证码中间页[，；。]?",
        "原帖尚未在站内打开核对。",
        s,
    )
    s = re.sub(
        r"站内搜索(?:本轮)?(?:再次|仍)?停在(?:中文)?登录墙[，；。]?",
        "原帖尚未在站内打开核对。",
        s,
    )
    s = re.sub(r"(?:再次|仍)?停在验证码中间页[，；。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"(?:再次|仍)?停在(?:中文)?登录墙[，；。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"rednote 国际站登录墙", "", s)
    s = re.sub(r"国际站登录墙", "", s)
    s = re.sub(r"验证码中间页", "", s)
    s = re.sub(r"英文登录框", "", s)
    s = re.sub(r"中文登录墙", "", s)
    s = re.sub(r"登录墙", "", s)

    # 本轮 + open-post variants
    s = re.sub(r"本轮未打开闲鱼原商品页。?", "原帖尚未在闲鱼打开核对。", s)
    s = re.sub(r"本轮未打开微博原帖。?", "原帖尚未在微博打开核对。", s)
    s = re.sub(r"本轮未打开 B 站原帖。?", "原帖尚未在哔哩哔哩打开核对。", s)
    s = re.sub(r"本轮未在 B 站打开原帖。?", "原帖尚未在哔哩哔哩打开核对。", s)
    s = re.sub(r"B 站原帖本轮未打开。?", "原帖尚未在哔哩哔哩打开核对。", s)
    s = re.sub(r"境内原帖约 2016 年，本轮未在贴吧打开。?", "境内原帖约 2016 年，原帖尚未在贴吧打开核对。", s)
    s = re.sub(r"本轮未在贴吧打开。?", "原帖尚未在贴吧打开核对。", s)
    s = re.sub(r"本轮未在站内打开原帖。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮未在站内打开。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮未打开原帖。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"优先级较低，本轮未派站内回查。?", "优先级较低，原帖尚未在站内打开核对。", s)
    s = re.sub(r"本轮仅入账已目检的", "目前仅收录已核验的", s)
    s = re.sub(r"本轮代表图为已目检的", "代表图为已核验的", s)
    s = re.sub(r"本轮补充帖", "补充样本", s)
    s = re.sub(r"作为优先级较低留档。?", "作为较低优先级留档。", s)

    s = re.sub(r"目检索页", "核验搜索页", s)
    s = re.sub(r"建账时目检后", "建账时核验后", s)
    s = re.sub(r"已目检的", "已核验的", s)
    s = re.sub(r"目检后", "核验后", s)
    s = re.sub(r"目检", "核验", s)

    # 第N轮 又见到 / 补充
    s = re.sub(ROUND + r"又见到", "其后又见到", s)
    s = re.sub(ROUND + r"补充", "补充", s)
    s = re.sub(ROUND + r"补入", "补充境外样本", s)
    s = re.sub(ROUND + r"见到", "境外监测发现", s)

    # leftover rounds and 本轮 (after specific replacements)
    s = re.sub(ROUND, "", s)
    s = re.sub(r"本轮仍未能", "尚未", s)
    s = re.sub(r"本轮未能", "尚未", s)
    s = re.sub(r"本轮仍未", "尚未", s)
    s = re.sub(r"本轮仍", "仍", s)
    s = re.sub(r"本轮", "", s)


    # leftover 交来 / 验证码 / 跳过 / 回补缺口
    s = re.sub(r"首批交来此条截图。?", "初次入库此条截图。", s)
    s = re.sub(r"首批交来并留档。?", "初次入库并留档。", s)
    s = re.sub(r"首批交来；小红书跳过，保留回搜词。?", "初次入库。原帖尚未在站内打开核对。", s)
    s = re.sub(r"首批交来，已区分", "初次入库，已区分", s)
    s = re.sub(r"首批交来", "初次入库", s)
    s = re.sub(r"作为窗口内漏补交来此条", "补充收录此条", s)
    s = re.sub(r"在 24 小时前段回补中又交来", "其后补充境外样本：", s)
    s = re.sub(r"在 24 小时前段回补中交来", "补充境外样本：", s)
    s = re.sub(r"在 24 小时窗口前段缺口交来", "补充境外样本：", s)
    s = re.sub(r"又交来一张", "又补充一张", s)
    s = re.sub(r"此前交来的", "此前入库的", s)
    s = re.sub(r"交来此条", "收录此条", s)
    s = re.sub(r"交来两条", "收录两条", s)
    s = re.sub(r"交来", "收录", s)  # last resort; 不派单 etc. won't have 交来

    s = re.sub(r"补充回查时同样被验证码拦住，未再硬闯搜索页。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"补充回查仍停在验证码[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"搜索停在验证码[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"停在验证码[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"被验证码拦住[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"验证码", "", s)

    s = re.sub(r"尚未访问小红书，已按用户选择跳过。?", "原帖尚未在小红书打开核对。", s)
    s = re.sub(r"小红书因按用户选择跳过，未打开原帖。?", "原帖尚未在小红书打开核对。", s)
    s = re.sub(r"已按用户选择跳过。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"小红书跳过，保留回搜词。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"保留回搜词。?", "", s)
    s = re.sub(r"回查未完成。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"精选/推荐/热榜被挡住[，。]?", "", s)
    s = re.sub(r"「登录后即可搜索更多精彩视频」。?", "", s)
    s = re.sub(r"因单页图片上限暂未入账", "暂未收入", s)
    s = re.sub(r"单页图片上限", "", s)

    # leftover bare bot names
    s = re.sub(r"\b(?:Pulse|Thread|Frame|Note|Radar)\b", "", s)
    s = re.sub(r"Grok\s*Bot", "", s)
    s = re.sub(r"\bGrok\b", "", s)
    s = s.replace("巡查雷达", "清澜书")

    s = s.replace("\x00THREADS\x00", "Threads")

    # tidy "境外监测发现" when it would stand alone before punctuation
    s = re.sub(r"境外监测发现\s*([，。；])", r"境外监测发现该样本\1", s)

    # drop leftover "未派站内回查"
    s = re.sub(r"未派站内回查。?", "原帖尚未在站内打开核对。", s)

    # punctuation / whitespace
    s = re.sub(r"[ \t]{2,}", " ", s)
    s = re.sub(r" +([，。；、）】》])", r"\1", s)
    s = re.sub(r"([（【《]) +", r"\1", s)
    s = re.sub(r"[，、；]\s*(?=[，。；])", "", s)
    s = re.sub(r"。[。]+", "。", s)
    s = re.sub(r"原帖仍未打开[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"原帖未打开[，。]?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"原帖与评论均未(?:打开|核对)。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"状态保持待站内回查。?", "状态为待站内回查。", s)
    # collapse duplicate 尚未打开
    s = re.sub(
        r"(原帖尚未在站内打开核对。)\s*(?:原帖尚未在站内打开核对。)+",
        r"\1",
        s,
    )
    s = re.sub(
        r"(原帖尚未在站内打开核对。)\s*状态为待站内回查。",
        r"\1",
        s,
    )
    s = re.sub(r"搜索原帖尚未在站内打开核对", "原帖尚未在站内打开核对", s)
    s = re.sub(r"补充境外样本\s+(?=[A-Za-z@])", "补充境外样本：", s)
    s = re.sub(r"首批留档，未交。?", "初次留档。", s)
    s = re.sub(r"[，,]?未交。?", "。", s)
    s = re.sub(r"尚未在站内打开。\s*境外监测发现该样本。\s*原帖尚未在站内打开核对。", "境外监测发现该样本。原帖尚未在站内打开核对。", s)
    s = re.sub(r"\s+搜索。\s*$", "。", s)
    s = re.sub(r"优先级较低，首轮暂未派单。?", "优先级较低，原帖尚未在站内打开核对。", s)
    s = re.sub(r"非作品页，首轮暂未派单。?", "非作品页，原帖尚未在站内打开核对。", s)
    s = re.sub(r"首轮暂未派单。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"首批留档，未派单。?", "初次留档。", s)
    s = re.sub(r"(?<!不)未派单。?", "原帖尚未在站内打开核对。", s)
    s = re.sub(r"补充境外样本：。", "补充境外样本。", s)
    s = re.sub(r"补充境外样本：\s+", "补充境外样本：", s)
    s = re.sub(r"补充境外样本(?=[A-Za-z@Ff])", "补充境外样本：", s)
    s = re.sub(r"尚未在小红书打开原帖。\s*原帖尚未在小红书打开核对。", "原帖尚未在小红书打开核对。", s)
    s = re.sub(
        r"(原帖尚未在站内打开核对。)\s*境外监测发现该样本。\s*\1",
        r"境外监测发现该样本。\1",
        s,
    )
    s = re.sub(
        r"(原帖尚未在站内打开核对。)(.+?)(原帖尚未在站内打开核对。)\s*$",
        r"\1\2",
        s,
        flags=re.S,
    )
    # drop leftover 首轮 as patrol number
    s = re.sub(r"首轮", "", s)

    s = re.sub(r"搜索原帖尚未在站内打开核对", "原帖尚未在站内打开核对", s)
    s = re.sub(r"尚未在站内打开。\s*(原帖尚未在站内打开核对。)", r"\1", s)
    s = re.sub(r"(尚未在站内打开核对。)\s*尚未在站内打开。", r"\1", s)
    s = re.sub(r"。，", "。", s)
    s = re.sub(r"，。", "。", s)
    s = re.sub(r"待站内回查(?=[^\s。；，\n])", "待站内回查。", s)
    # empty leftovers like "。 。" or leading punct
    s = re.sub(r"^[，。；、\s]+", "", s)
    s = re.sub(r"（\s*）", "", s)
    s = re.sub(r"\s+。", "。", s)
    s = re.sub(r"。+", "。", s)
    s = re.sub(r"\s{2,}", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    s = re.sub(r"尚未在站内打开。\s*境外监测发现该样本。\s*原帖尚未在站内打开核对。", "境外监测发现该样本。原帖尚未在站内打开核对。", s)
    s = s.strip()
    if add_period and s and s[-1] not in "。！？…」』）]":
        s += "。"
    return s



FORBIDDEN = re.compile(
    r"Pulse|Thread(?!s)|\bFrame\b|\bNote\b|\bRadar\b|\bGrok\b|巡查雷达|交来|本轮|"
    r"第[一二三四五六七八九十百零〇两0-9]+轮|台账图片上限|登录墙|验证码|未派 Frame|国际站"
)
