# -*- coding: utf-8 -*-
"""Janus option-C wordmarks and the Tieba platform mark."""
import math
import urllib.parse
from pathlib import Path

from fontTools.misc.transform import Transform
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTCollection, TTFont

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"
FONTS = HERE / "fonts"

def _first_existing(*paths):
    for p in paths:
        if p and Path(p).exists():
            return Path(p)
    return Path(paths[0]) if paths else Path()

CINZEL = _first_existing(
    FONTS / "Cinzel-Regular.ttf",
    Path("/workspace/radar-ledger-product/logo-options/fonts/Cinzel-Regular.ttf"),
)
CJK = _first_existing(
    FONTS / "NotoSerifCJKsc-Regular.ttf",
    Path("/workspace/radar-ledger-product/logo-options/fonts/NotoSerifCJKsc-Regular.ttf"),
)
SANS_BOLD = str(_first_existing(
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"),
    Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
))
INTER_VAR = _first_existing(
    Path("/usr/share/fonts/truetype/sand-box/google/Inter/Inter-VariableFont_opsz,wght.ttf"),
)
DEJAVU_BOLD = _first_existing(
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
)

EMBLEM = _first_existing(
    ASSETS / "janus-emblem-outlook.svg",
    ASSETS / "logo-emblem.svg",
    Path("/workspace/radar-ledger-product/logo-options/out/janus-emblem-outlook.svg"),
)
INK = "#12141A"
GOLD_DIM = "#8E7340"


def svg_data_uri(svg: str) -> str:
    return "data:image/svg+xml;charset=utf-8," + urllib.parse.quote(svg, safe="")


def load_cjk_sans(path, name="Noto Sans CJK SC"):
    ttc = TTCollection(path)
    for font in ttc.fonts:
        if font["name"].getDebugName(1) == name:
            return font
    raise SystemExit(f"face {name} not found in {path}")


def path_for(font, ch, matrix):
    cmap = font.getBestCmap()
    gs = font.getGlyphSet()
    name = cmap[ord(ch)]
    pen = SVGPathPen(gs)
    tp = TransformPen(pen, matrix)
    gs[name].draw(tp)
    return pen.getCommands(), gs[name].width


def horiz(font, text, font_size, tracking=0):
    upem = font["head"].unitsPerEm
    s = font_size / upem
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    x = 0.0
    paths = []
    for i, ch in enumerate(text):
        w = gs[cmap[ord(ch)]].width * s
        t = Transform(s, 0, 0, -s, x, 0)
        d, _ = path_for(font, ch, t)
        if d:
            paths.append(d)
        x += w + (tracking if i < len(text) - 1 else 0)
    caph = (getattr(font["OS/2"], "sCapHeight", None) or font["hhea"].ascender * 0.72) * s
    return paths, x, caph


def paths_el(ds, fill):
    return "\n".join(f'  <path fill="{fill}" d="{d}"/>' for d in ds)


def make_logo():
    sans_bold = load_cjk_sans(SANS_BOLD)

    emblem = EMBLEM.read_text(encoding="utf-8").strip()
    if 'role=' not in emblem:
        emblem = emblem.replace(
            'viewBox="0 0 200 200" fill="none">',
            'viewBox="0 0 200 200" fill="none" role="img" aria-label="Janus">',
            1,
        )

    pre_wm = ASSETS / "logo-wordmark.svg"
    pre_sub = ASSETS / "logo-subtitle.svg"
    if CINZEL.exists() and CJK.exists():
        cinzel = TTFont(str(CINZEL))
        song = TTFont(str(CJK))
        # Option C official word: Cinzel JANUS with open tracking, 清澜书 in song/brass.
        wm_paths, wm_w, wm_cap = horiz(cinzel, "JANUS", 100, tracking=22)
        wordmark = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 {-wm_cap - 6:.2f} {wm_w + 12:.2f} {wm_cap + 16:.2f}" '
            f'role="img" aria-label="JANUS">'
            f"{paths_el(wm_paths, INK)}"
            "</svg>"
        )
        sub_paths, sub_w, sub_cap = horiz(song, "清澜书", 100, tracking=36)
        subtitle = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 {-sub_cap - 8:.2f} {sub_w + 8:.2f} {sub_cap + 20:.2f}" '
            f'role="img" aria-label="清澜书">'
            f"{paths_el(sub_paths, GOLD_DIM)}"
            "</svg>"
        )
    elif pre_wm.exists() and pre_sub.exists():
        wordmark = pre_wm.read_text(encoding="utf-8").strip()
        subtitle = pre_sub.read_text(encoding="utf-8").strip()
    else:
        raise SystemExit("缺少字标字体，且 src/assets 中没有预生成的 logo-wordmark.svg / logo-subtitle.svg")

    upem = sans_bold["head"].unitsPerEm
    fs = 13.2
    s = fs / upem
    gs = sans_bold.getGlyphSet()
    cmap = sans_bold.getBestCmap()
    tw = gs[cmap[ord("贴")]].width * s
    tx = (24 - tw) / 2
    ty = 1.8 + fs * 0.88
    t = Transform(s, 0, 0, -s, tx, ty)
    d, _ = path_for(sans_bold, "贴", t)
    tieba = (
        '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">'
        '<rect x="3.6" y="15.7" width="9.8" height="4.7" rx="2.35" fill="#2FD393"/>'
        '<path fill="#2FD393" d="M6.3 20.2 4.15 22.85 8.55 20.45Z"/>'
        '<rect x="9.6" y="15.05" width="10.6" height="5.0" rx="2.5" fill="#FF5D8F"/>'
        '<path fill="#FF5D8F" d="M17.1 19.85 19.85 22.8 14.2 19.95Z"/>'
        f'<path fill="#1A1A1A" d="{d}"/>'
        "</svg>"
    )
    return emblem, wordmark, subtitle, tieba


def icon_svg(inner: str) -> str:
    return (
        '<svg viewBox="0 0 24 24" width="16" height="16" '
        'aria-hidden="true" focusable="false">'
        f"{inner}</svg>"
    )


# 品牌原始矢量图形，来源：Simple Icons 13.21.0（CC0-1.0）。
OFFICIAL_REPLACEMENT_MARKS = {'知乎': '<svg shape-rendering="geometricPrecision" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#0084FF" d="M5.721 0C2.251 0 0 2.25 0 5.719V18.28C0 21.751 2.252 24 5.721 24h12.56C21.751 24 24 21.75 24 18.281V5.72C24 2.249 21.75 0 18.281 0zm1.964 4.078c-.271.73-.5 1.434-.68 2.11h4.587c.545-.006.445 1.168.445 1.171H9.384a58.104 58.104 0 01-.112 3.797h2.712c.388.023.393 1.251.393 1.266H9.183a9.223 9.223 0 01-.408 2.102l.757-.604c.452.456 1.512 1.712 1.906 2.177.473.681.063 2.081.063 2.081l-2.794-3.382c-.653 2.518-1.845 3.607-1.845 3.607-.523.468-1.58.82-2.64.516 2.218-1.73 3.44-3.917 3.667-6.497H4.491c0-.015.197-1.243.806-1.266h2.71c.024-.32.086-3.254.086-3.797H6.598c-.136.406-.158.447-.268.753-.594 1.095-1.603 1.122-1.907 1.155.906-1.821 1.416-3.6 1.591-4.064.425-1.124 1.671-1.125 1.671-1.125zM13.078 6h6.377v11.33h-2.573l-2.184 1.373-.401-1.373h-1.219zm1.313 1.219v8.86h.623l.263.937 1.455-.938h1.456v-8.86z"/></svg>', '快手': '<svg shape-rendering="geometricPrecision" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#FF4906" d="M18.315 12.264c2.33 0 4.218 1.88 4.218 4.2V19.8c0 2.32-1.888 4.2-4.218 4.2h-6.202a4.218 4.218 0 0 1-4.023-2.938l-3.676 1.833a2.04 2.04 0 0 1-2.731-.903 2.015 2.015 0 0 1-.216-.907v-5.94a2.03 2.03 0 0 1 2.035-2.024 2.044 2.044 0 0 1 .919.218l3.673 1.85a4.218 4.218 0 0 1 4.02-2.925zm-.062 2.162h-6.078c-1.153 0-2.09.921-2.108 2.065v3.247c0 1.148.925 2.081 2.073 2.1h6.113c1.153 0 2.09-.922 2.109-2.065v-3.247a2.104 2.104 0 0 0-2.074-2.1zM4.18 15.72a.554.554 0 0 0-.555.542v3.734a.556.556 0 0 0 .798.496l.01-.004 3.463-1.756V17.51l-3.467-1.73a.557.557 0 0 0-.249-.06zM9.28 0a5.667 5.667 0 0 1 4.98 2.965 4.921 4.921 0 0 1 3.36-1.317c2.714 0 4.913 2.177 4.913 4.863 0 2.686-2.2 4.863-4.912 4.863a4.921 4.921 0 0 1-3.996-2.034 5.651 5.651 0 0 1-4.345 2.034c-3.131 0-5.67-2.546-5.67-5.687C3.61 2.546 6.149 0 9.28 0Zm8.34 3.926c-1.441 0-2.61 1.157-2.61 2.585s1.169 2.585 2.61 2.585c1.443 0 2.612-1.157 2.612-2.585s-1.169-2.585-2.611-2.585zM9.28 2.287a3.395 3.395 0 0 0-3.39 3.4c0 1.877 1.518 3.4 3.39 3.4a3.395 3.395 0 0 0 3.39-3.4c0-1.878-1.518-3.4-3.39-3.4z"/></svg>', 'threads': '<svg shape-rendering="geometricPrecision" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="#111111" d="M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z"/></svg>'}


def make_xiaohongshu_icon(wordmark_path: str) -> str:
    """Official app icon: brand red #FF2442 + official white 小红书 wordmark.
    Letter placement follows the official 180px apple-touch icon from xiaohongshu.com.
    """
    minx, miny, maxx = -0.011, 7.714, 24.0
    scale = 135 / (maxx - minx)
    tx = 23 - scale * minx
    ty = 66 + (48 - (16.294 - miny) * scale) / 2 - scale * miny
    return (
        '<svg class="mark-xhs" viewBox="0 0 180 180" width="20" height="20" '
        'aria-hidden="true" focusable="false">'
        '<rect width="180" height="180" rx="40" fill="#FF2442"/>'
        f'<g transform="translate({tx:.4f} {ty:.4f}) scale({scale:.6f})">'
        f'<path fill="#fff" d="{wordmark_path}"/></g></svg>'
    )


def make_platform_marks(icon_paths=None):
    """Brand-coloured 16px marks for platforms that appear in the ledger."""
    sans_bold = load_cjk_sans(SANS_BOLD)
    if icon_paths is None:
        import json as _json
        icon_paths = _json.loads((Path(__file__).resolve().parent / 'icon_paths.json').read_text(encoding='utf-8'))
    wechat = icon_svg(
        '<path fill="#07C160" d="M9.55 2.85C4.85 2.85 1.1 6.05 1.1 10.05c0 2.28 1.28 4.3 3.28 5.62l-.62 2.72c-.1.46.4.8.76.54l2.72-1.82c.74.2 1.52.3 2.32.3.38 0 .75-.02 1.1-.07-1.62-1.16-2.68-2.92-2.68-4.9 0-3.72 3.45-6.72 7.7-6.72.22 0 .44.01.66.03C15.18 4.05 12.55 2.85 9.55 2.85Z"/>'
        '<circle cx="6.2" cy="9.85" r="1.12" fill="#F4FFF7"/>'
        '<circle cx="11.15" cy="9.85" r="1.12" fill="#F4FFF7"/>'
        '<path fill="#07C160" d="M17.85 8.15c-3.72 0-6.72 2.58-6.72 5.78 0 1.8 1.08 3.4 2.75 4.45l-.4 2c-.08.4.34.7.66.48l2.08-1.4c.5.12 1.04.18 1.6.18 3.72 0 6.72-2.58 6.72-5.78s-3-5.71-6.69-5.71Z"/>'
        '<circle cx="15.85" cy="13.85" r="0.98" fill="#F4FFF7"/>'
        '<circle cx="20.15" cy="13.85" r="0.98" fill="#F4FFF7"/>'
    )
    xianyu = icon_svg(
        '<path fill="#E07A00" d="M3.1 12c0-3.55 3.85-6.15 9.3-5.6 3.1.32 5.35 1.85 6.45 3.9L22.9 7.15 21.75 12 22.9 16.85 18.85 13.7c-1.1 2.05-3.35 3.58-6.45 3.9C6.95 18.15 3.1 15.55 3.1 12Z"/>'
        '<circle cx="8.15" cy="10.5" r="1.22" fill="#2A1600"/>'
        '<circle cx="8.5" cy="10.22" r="0.38" fill="#FFE8C2"/>'
    )
    taobao = icon_svg(
        '<path d="M8.15 9.15c0-3.45 7.7-3.45 7.7 0" fill="none" stroke="#FF5000" stroke-width="1.9" stroke-linecap="round"/>'
        '<rect x="4.7" y="8.05" width="14.6" height="12.25" rx="2.45" fill="#FF5000"/>'
        '<circle cx="9.45" cy="13.1" r="1.35" fill="#fff"/>'
        '<circle cx="14.55" cy="13.1" r="1.35" fill="#fff"/>'
        '<path d="M9.2 16.25c1.25 1.55 4.35 1.55 5.6 0" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>'
    )
    tmall = icon_svg(
        '<path fill="#161616" d="M5.85 10.15 7.45 2.95 11.25 8.75Z"/>'
        '<path fill="#161616" d="M18.15 10.15 16.55 2.95 12.75 8.75Z"/>'
        '<circle cx="12" cy="13.45" r="7.15" fill="#161616"/>'
        '<ellipse cx="9.3" cy="12.95" rx="1.75" ry="2.2" fill="#F7F4EE"/>'
        '<ellipse cx="14.7" cy="12.95" rx="1.75" ry="2.2" fill="#F7F4EE"/>'
    )
    return {
        "zhihu": OFFICIAL_REPLACEMENT_MARKS["知乎"],
        "kuaishou": OFFICIAL_REPLACEMENT_MARKS["快手"],
        "xiaohongshu": make_xiaohongshu_icon(icon_paths['xiaohongshu']),
        "wechat": wechat,
        "xianyu": xianyu,
        "taobao": taobao,
        "tmall": tmall,
        "threads": OFFICIAL_REPLACEMENT_MARKS["threads"],
    }
