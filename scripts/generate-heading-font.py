# -*- coding: utf-8 -*-
"""标题用的宋体：从 Noto Serif SC 裁出网站用到的字，切成小片。

生成的文件都要提交，不要手改：
  frontend/assets/fonts/heading-ui.woff2   界面里固定的标题、数字、字母和标点，每一页都用
  frontend/assets/fonts/heading-01.woff2…  角色、板子和术语的名字里其余的字，页面上出现了浏览器才取
  frontend/styles/fonts.css                每一片装着哪些字（unicode-range）

用法（在仓库根目录；名字从 dist/data 里读，所以先 npm run build）：
  python scripts/generate-heading-font.py            只看：缺哪些字，各片多大
  python scripts/generate-heading-font.py --write    补上缺的字
  python scripts/generate-heading-font.py --write --all   全部重新切

加了角色或标题以后，新字进最后一片，已有的片不动：用户不用重新下载，仓库里也只多一个文件的改动。
没有切进来的字照样能看，退回系统的宋体（base.css 的 --font-heading）。

要有 Python 的 fontTools。生成 woff2 还要 Brotli 压缩，用 Node 自带的，不用另装。
"""

import argparse
import concurrent.futures
import hashlib
import io
import json
import re
import subprocess
import sys
import types
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
FONT_DIR = FRONTEND / "assets" / "fonts"
CSS_FILE = FRONTEND / "styles" / "fonts.css"
CATALOG = ROOT / "dist" / "data" / "catalog.json"
SOURCE = Path("C:/Windows/Fonts/NotoSerifSC-VF.ttf")

FAMILY = "Heading Serif"
WEIGHT = 900
UI_SLICE = "heading-ui"
UI_LIMIT = 100 * 1024  # 首页平时只下载这一片
NAMES_PER_SLICE = 150

# 不写在 <h1>–<h3> 里、却用标题字体的固定文字：页头和导航、由变量填进标题的页面名和小标题、对局的时段、提名和默认名字、首页的板子、手机上按住查看的两块。
FIXED_TEXT = """
血染钟楼 首页 百科 对局 组队 我的 角色 板子 术语 目录 每日推理 隐私政策 使用条款
白天 夜晚 首夜 第 局 题 天 夜 星 人 号 今晚的局，从房间开始。 继续这一局 创建对局 加入房间 导入备份
谁是恶魔，谁是爪牙？ 已解开 看讲解 接着做 最近的对局 规则速览 查资料 开局 胜负 提名与投票 处决
镇民 外来者 爪牙 恶魔 旅行者 传奇角色 玩家 说书人 善良 邪恶 获胜 存活 已结束 流放 提名人待补 发起人待补
按住查看身份 按住查看夜间信息
玩家玩法提示 说书人注意 常见误区 关键词 关联角色 关联术语 怎么理解 实战提示
核心体验 适合玩家 说书人提示 常见坑 额外规则 剧本介绍 其他夜晚
按阵营 按剧本 按初始角色 常用搭档与同桌胜率 常见同桌组合（前十） 剧本与善良胜率 常见玩家
解开了！ 答案 为什么只有这一个答案 自称 先说重点
暗流涌动 黯月初升 梦殒春宵
一二三四五六七八九十百 周末早中上下午晚年月日场次新老小大
"""
# 空格到 ~，加上中文排版常见的符号。
# 写在列表里、显示时当标题的名字，{ frontend/scripts 下的文件: 怎么取 }。
LISTED_TEXT = {
    "profile/screens.js": r'^  \["\w+", "([^"]+)"\]',  # 「我的」下面几屏的标题
    "achievements/catalog.js": r'\b(?:glyph|title): "([^"]+)"',  # 徽章上的字和成就的名称
    "puzzle/puzzle-roles.js": r' role\("\w", "\w+", "([^"]+)"',  # 每日推理的角色
}
FIXED_SYMBOLS = "".join(map(chr, range(0x20, 0x7F))) + "·×→–—‘’“”…、。《》「」『』【】！（），：；？"


def is_ascii(char):
    return ord(char) < 0x80


def heading_text():
    """前端代码里 <h1>–<h3> 的内容，包括写在 ${…} 里的中文，和列表里的名字。"""
    files = [FRONTEND / "index.html", *sorted((FRONTEND / "scripts").rglob("*.js"))]
    found = []
    for file in files:
        source = file.read_text(encoding="utf-8")
        found += re.findall(r"<h[1-3]\b[^>]*>(.*?)</h[1-3]>", source, re.S)
    for name, pattern in LISTED_TEXT.items():
        listed = re.findall(pattern, (FRONTEND / "scripts" / name).read_text(encoding="utf-8"), re.M)
        if not listed:
            sys.exit(f"{name} 里没有找到名字，写法变了的话要一起改这里。")
        found += listed
    return "".join(found)


def ui_chars():
    han = re.findall(r"[㐀-鿿]", heading_text() + FIXED_TEXT)
    return set(han) | set(FIXED_SYMBOLS)


def decode(column):
    """dist/data/catalog.json 的一列：原样的列表，或 { values, rows }（见 catalog-format.js）。"""
    if isinstance(column, list):
        return column
    return [None if row < 0 else column["values"][row] for row in column["rows"]]


def name_chars():
    """名字里的字，常用的在前：先数已上架的板子和它们的角色，再数其余的。"""
    if not CATALOG.exists():
        sys.exit("没有 dist/data/catalog.json，请先运行 npm run build。")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    scripts, roles, terms = (catalog[kind]["columns"] for kind in ("scripts", "roles", "terms"))
    published, others, listed = Counter(), Counter(), set()
    for name, status, role_ids in zip(scripts["name"], decode(scripts["status"]), decode(scripts["roleIds"])):
        if (status or "published") == "published":
            published.update(set(name))
            listed.update(role_ids or [])
        else:
            others.update(set(name))
    for role_id, name in zip(roles["id"], roles["name"]):
        (published if role_id in listed else others).update(set(name))
    for name in terms["name"]:
        published.update(set(name))
    chars = {char for char in (*published, *others) if not is_ascii(char) and not char.isspace()}
    return sorted(chars, key=lambda char: (-published[char], -others[char], char))


def read_slices():
    """fonts.css 里现有的片：{ 名字: 字 }，按文件里的顺序。"""
    if not CSS_FILE.exists():
        return {}
    slices = {}
    for block in re.findall(r"@font-face\s*{(.*?)}", CSS_FILE.read_text(encoding="utf-8"), re.S):
        name = re.search(r"/assets/fonts/([\w-]+)\.woff2", block).group(1)
        chars = set()
        for part in re.search(r"unicode-range:([^;]*);", block, re.S).group(1).split(","):
            first, _, last = part.strip()[2:].partition("-")
            chars.update(map(chr, range(int(first, 16), int(last or first, 16) + 1)))
        slices[name] = chars
    return slices


def plan_slices(existing, available):
    """(每一片该有的字, 字体里没有的字)。existing 为空时从头切。"""
    ui, names = ui_chars(), name_chars()
    missing = sorted(char for char in ui | set(names) if char not in available)
    ui &= available
    slices = {name: chars for name, chars in existing.items() if name != UI_SLICE}
    taken = ui.union(*slices.values())
    rest = [char for char in names if char in available and char not in taken]
    last = max(slices, default=None)
    if last and rest and len(slices[last]) < NAMES_PER_SLICE:
        room = NAMES_PER_SLICE - len(slices[last])
        slices[last] = slices[last] | set(rest[:room])
        rest = rest[room:]
    for start in range(0, len(rest), NAMES_PER_SLICE):
        slices[f"heading-{len(slices) + 1:02d}"] = set(rest[start : start + NAMES_PER_SLICE])
    # 界面那一片写在最后：同一个字两片都有时，后写的那片算数，首页就不会去取名字的片。
    return {**dict(sorted(slices.items())), UI_SLICE: ui}, missing


def install_brotli():
    """fontTools 要一个叫 brotli 的模块；用 Node 自带的压缩顶替。"""
    if "brotli" in sys.modules:
        return

    def run(expression, data):
        code = (
            "const z=require('node:zlib'),k=z.constants,c=[];"
            "process.stdin.on('data',d=>c.push(d)).on('end',()=>{const b=Buffer.concat(c);process.stdout.write(%s)})"
        ) % expression
        return subprocess.run(["node", "-e", code], input=data, stdout=subprocess.PIPE, check=True).stdout

    compress = (
        "z.brotliCompressSync(b,{params:{[k.BROTLI_PARAM_MODE]:k.BROTLI_MODE_FONT,"
        "[k.BROTLI_PARAM_QUALITY]:11,[k.BROTLI_PARAM_LGWIN]:22,[k.BROTLI_PARAM_SIZE_HINT]:b.length}})"
    )
    module = types.ModuleType("brotli")
    module.MODE_GENERIC, module.MODE_TEXT, module.MODE_FONT = 0, 1, 2
    module.compress = lambda data, *args, **options: run(compress, data)
    module.decompress = lambda data: run("z.brotliDecompressSync(b)", data)
    sys.modules["brotli"] = module


def cut(source, chars):
    """一片的 woff2 内容：只有这些字，粗细固定在 WEIGHT，留着版权声明和授权说明。"""
    install_brotli()  # 在单独的进程里运行
    from fontTools import subset
    from fontTools.ttLib import TTFont
    from fontTools.varLib import instancer

    font = TTFont(source, lazy=True, recalcTimestamp=False)  # 时间戳不变，同样的字切出来的文件就一样
    options = subset.Options()
    options.layout_features = []
    options.hinting = False
    options.glyph_names = False
    options.name_IDs = [0, 1, 2, 7, 13, 14]
    options.name_languages = [0x409]
    options.drop_tables += ["BASE", "DSIG", "GDEF", "GPOS", "GSUB", "MVAR", "STAT", "VORG", "VVAR", "vhea", "vmtx"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=[ord(char) for char in chars])
    subsetter.subset(font)
    font = instancer.instantiateVariableFont(font, {"wght": WEIGHT}, inplace=True)
    font.flavor = "woff2"
    output = io.BytesIO()
    font.save(output)
    return output.getvalue()


def format_range(chars):
    ranges = []
    for code in sorted(map(ord, chars)):
        if ranges and code == ranges[-1][1] + 1:
            ranges[-1][1] = code
        else:
            ranges.append([code, code])
    return ", ".join(f"U+{first:X}" if first == last else f"U+{first:X}-{last:X}" for first, last in ranges)


def render_css(slices, files):
    # 网址里带着内容的摘要：内容变了网址也变，所以可以一直缓存。offline-manifest.js 按同样的办法算界面那一片的网址。
    blocks = [
        f"""@font-face {{
  font-family: "{FAMILY}";
  font-weight: 400 900;
  font-display: swap;
  src: url("/assets/fonts/{name}.woff2?v={hashlib.sha256(files[name]).hexdigest()[:8]}") format("woff2");
  unicode-range: {format_range(chars)};
}}
"""
        for name, chars in slices.items()
    ]
    return (
        "/* 由 scripts/generate-heading-font.py 生成，不要手改。标题用的宋体 Noto Serif SC（SIL OFL 1.1，见\n"
        "   assets/fonts/OFL.txt），只有一种粗细；浏览器只下载页面上出现了的字所在的片。 */\n" + "\n".join(blocks)
    )


def main():
    parser = argparse.ArgumentParser(description="裁标题用的宋体，默认只看不写。")
    parser.add_argument("--write", action="store_true", help="写回 frontend/")
    parser.add_argument("--all", action="store_true", help="全部重新切，不保留已有的片")
    parser.add_argument("--font", type=Path, default=SOURCE, help=f"可变粗细的 Noto Serif SC，默认 {SOURCE}")
    args = parser.parse_args()
    if not args.font.exists():
        sys.exit(f"找不到字体 {args.font}，用 --font 指定。")
    from fontTools.ttLib import TTFont

    available = {chr(code) for code in TTFont(args.font, lazy=True).getBestCmap()}
    existing = {} if args.all else read_slices()
    slices, missing = plan_slices(existing, available)
    if missing:
        print(f"字体里没有这些字，显示时退回系统字体：{''.join(missing)}")

    changed = [name for name in slices if existing.get(name) != slices[name] or not (FONT_DIR / f"{name}.woff2").exists()]
    files = {name: (FONT_DIR / f"{name}.woff2").read_bytes() for name in slices if name not in changed}
    if changed:
        with concurrent.futures.ProcessPoolExecutor(max_workers=4) as pool:
            files.update(zip(changed, pool.map(cut, [args.font] * len(changed), [slices[name] for name in changed])))
    for name in changed:
        added = "".join(sorted(slices[name] - existing.get(name, set())))
        print(f"{name}：{len(slices[name])} 个字，{len(files[name]) / 1024:.0f} KB，新字 {len(added)} 个 {added[:40]}")
    total = sum(map(len, files.values()))
    print(f"共 {len(files)} 片 {total / 1024:.0f} KB，界面用的一片 {len(files[UI_SLICE]) / 1024:.0f} KB")
    if len(files[UI_SLICE]) > UI_LIMIT:
        sys.exit(f"{UI_SLICE} 超过 {UI_LIMIT // 1024} KB：每一页都要下载它，请减少里面的字。")
    if not changed:
        print("没有要改的。")
        return
    if not args.write:
        print("没有写入。加 --write 写回。")
        return
    FONT_DIR.mkdir(parents=True, exist_ok=True)
    for name in changed:
        (FONT_DIR / f"{name}.woff2").write_bytes(files[name])
    for file in FONT_DIR.glob("heading-*.woff2"):
        if file.stem not in slices:
            file.unlink()
    CSS_FILE.write_text(render_css(slices, files), encoding="utf-8", newline="\n")
    print(f"已写入 {len(changed)} 片和 {CSS_FILE.relative_to(ROOT).as_posix()}。")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
