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


def cjk_char_svg(font, ch, color, fs=19.6):
    upem = font["head"].unitsPerEm
    s = fs / upem
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    w = gs[cmap[ord(ch)]].width * s
    tx = (24 - w) / 2
    typo_asc = font["OS/2"].sTypoAscender * s
    typo_desc = font["OS/2"].sTypoDescender * s
    center = (typo_asc + typo_desc) / 2
    ty = 12 + center
    t = Transform(s, 0, 0, -s, tx, ty)
    d, _ = path_for(font, ch, t)
    return icon_svg(f'<path fill="{color}" d="{d}"/>')


def latin_char_svg(font, ch, color, fs=22):
    upem = font["head"].unitsPerEm
    s = fs / upem
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    w = gs[cmap[ord(ch)]].width * s
    tx = (24 - w) / 2
    cap = (getattr(font["OS/2"], "sCapHeight", None) or font["hhea"].ascender * 0.72) * s
    ty = 12 + cap / 2
    t = Transform(s, 0, 0, -s, tx, ty)
    d, _ = path_for(font, ch, t)
    return icon_svg(f'<path fill="{color}" d="{d}"/>')


def _load_threads_font():
    if INTER_VAR.exists():
        from fontTools.varLib.instancer import instantiateVariableFont
        return instantiateVariableFont(TTFont(str(INTER_VAR)), {"wght": 800, "opsz": 18})
    return TTFont(str(DEJAVU_BOLD))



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
    threads_font = _load_threads_font()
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
        "zhihu": cjk_char_svg(sans_bold, "知", "#0084FF"),
        "kuaishou": cjk_char_svg(sans_bold, "快", "#FF4906"),
        "sina": cjk_char_svg(sans_bold, "新", "#E6002B"),
        "xiaohongshu": make_xiaohongshu_icon(icon_paths['xiaohongshu']),
        "wechat": wechat,
        "xianyu": xianyu,
        "taobao": taobao,
        "tmall": tmall,
        "threads": latin_char_svg(threads_font, "@", "#111111", fs=22),
    }
