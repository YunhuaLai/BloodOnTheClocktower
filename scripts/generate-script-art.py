# -*- coding: utf-8 -*-
"""板子的大图：把每个板子的剧名、封面、角色表、横幅四张原图缩成页面用的大小。

原图不提交，放在 tmp/script-art/，或用 --source 指定别的目录。每个板子一个文件夹，名字以编号开头（s001-暗流涌动），
里面是 1-剧名、2-封面、3-内容、4-横幅，.png、.jpg 或 .webp，缺哪张就不做哪张。
写入 frontend/assets/scripts/art/<编号>-<种类>.webp。都要提交，不要手改。

用法（在仓库根目录）：
  python scripts/generate-script-art.py                 只看：还有几张原图没做
  python scripts/generate-script-art.py --write         补上
  python scripts/generate-script-art.py --write --force 已经有的也重做（换了原图以后）
  三种都可以加 --source=<目录>；加 --id=s001 只处理一个板子

要有 Python 的 Pillow。
"""

import argparse
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ORIGINALS = ROOT / "tmp" / "script-art"
LIBRARY = ROOT / "backend" / "data" / "library" / "scripts"
ART = ROOT / "frontend" / "assets" / "scripts" / "art"

# 原图 -> 做成哪几张：种类、最大的宽和高、画质。种类的名字也写在 backend/data/image-assets.js 里。
# 角色表的画质以最小的一行字（相克规则）放大后读得清为准。
KINDS = {
    "1-剧名": [("title", (500, 200), 72), ("title-outline", (500, 200), 72)],
    "2-封面": [("cover", (800, 1200), 52)],
    "3-内容": [("sheet", (1200, 1700), 48)],
    "4-横幅": [("banner", (1080, 640), 62), ("banner-small", (560, 320), 64)],
}
# 页面上写着封面是 800×1080。原图的比例差一点点，缩完会差一两个像素，直接缩成这么大。
COVER = (800, 1080)
# 比这更淡的是剧名四周的影子，裁边时不算。
FAINT = 16

# title-outline 四周那一圈：手机上的板子页把剧名图直接放在页面底色上，不描边的话，深色的字在深色模式里看不清。
# 颜色接近浅色模式的底色，在那里几乎看不出来。比 SOLID 更淡的当作影子，不跟着描。
OUTLINE = (243, 239, 230)
OUTLINE_WIDTH = 3
SOLID = 110
# 描过边还不到这么多像素、又不和别的连着的，是原图里的杂点，去掉。
SPECK = 200


def read(source):
    with Image.open(source) as picture:
        if not source.stem.startswith("1-"):
            # 有的原图最外一圈像素是半透明的，底下的颜色是对的。
            return picture.convert("RGB")
        picture = picture.convert("RGBA")
    box = picture.getchannel("A").point(lambda alpha: 255 if alpha > FAINT else 0).getbbox()
    if not box:
        raise ValueError("整张都是透明的")
    return picture.crop(box)


def find_specks(mask):
    """只有 0 和 255 的图里，不到 SPECK 像素的孤立小块。"""
    width, height = mask.size
    # 四周留一圈空的，找相邻的像素时不会越界。
    stride = width + 2
    padded = Image.new("L", (stride, height + 2))
    padded.paste(mask, (1, 1))
    waiting = bytearray(padded.tobytes())
    specks = bytearray(len(waiting))
    for start in range(len(waiting)):
        if not waiting[start]:
            continue
        waiting[start] = 0
        blob = [start]
        for pixel in blob:
            for near in (pixel - 1, pixel + 1, pixel - stride, pixel + stride):
                if waiting[near]:
                    waiting[near] = 0
                    blob.append(near)
        if len(blob) < SPECK:
            for pixel in blob:
                specks[pixel] = 255
    return Image.frombytes("L", padded.size, bytes(specks)).crop((1, 1, width + 1, height + 1))


def add_outline(picture):
    edge = OUTLINE_WIDTH * 2
    lettering = Image.new("RGBA", (picture.width + edge * 2, picture.height + edge * 2))
    lettering.paste(picture, (edge, edge))
    solid = lettering.getchannel("A").point(lambda alpha: 255 if alpha > SOLID else 0)
    outline = solid.filter(ImageFilter.MaxFilter(OUTLINE_WIDTH * 2 + 1))
    specks = find_specks(outline)
    outline.paste(0, mask=specks)
    lettering.paste((0, 0, 0, 0), mask=specks)
    result = Image.new("RGBA", lettering.size, (*OUTLINE, 0))
    result.putalpha(outline.filter(ImageFilter.GaussianBlur(0.8)))
    result.alpha_composite(lettering)
    return result


def make(job):
    """读一张原图，写出它的几张。返回出错的原因，没有就是空的。"""
    source, targets = job
    try:
        picture = read(source)
        for target, size, quality in targets:
            fresh = picture.copy()
            fresh.thumbnail(size, Image.LANCZOS)
            if target.stem.endswith("-cover") and fresh.size != COVER and max(abs(a - b) for a, b in zip(fresh.size, COVER)) <= 3:
                fresh = picture.resize(COVER, Image.LANCZOS)
            if target.stem.endswith("-title-outline"):
                fresh = add_outline(fresh)
            fresh.save(target, quality=quality, alpha_quality=70, method=6)
    except (OSError, ValueError) as error:
        return f"读不了：{source.parent.name}/{source.name}（{error}）"
    return ""


def list_jobs(originals, only, force):
    jobs = []
    for folder in sorted(path for path in originals.iterdir() if path.is_dir()):
        matched = re.match(r"s\d+(?=-)", folder.name)
        script = matched and matched.group()
        if only and script != only:
            continue
        if not script or not any(LIBRARY.glob(f"{script}-*.yaml")):
            print(f"没有这个板子，跳过：{folder.name}")
            continue
        for stem, kinds in KINDS.items():
            source = next(folder.glob(f"{stem}.*"), None)
            if not source:
                print(f"缺原图：{folder.name}/{stem}")
                continue
            targets = [(ART / f"{script}-{kind}.webp", size, quality) for kind, size, quality in kinds]
            targets = [target for target in targets if force or not target[0].exists()]
            if targets:
                jobs.append((source, targets))
    return jobs


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="板子的大图")
    parser.add_argument("--source", type=Path, default=ORIGINALS, help="原图所在的目录，默认 tmp/script-art/")
    parser.add_argument("--id", help="只处理这个板子")
    parser.add_argument("--write", action="store_true", help="写入 frontend/assets/scripts/art/")
    parser.add_argument("--force", action="store_true", help="已经有的也重做")
    options = parser.parse_args()
    if not options.source.is_dir():
        sys.exit(f"没有这个目录：{options.source}。用 --source=<目录> 指定原图在哪")

    # 写错编号时，下面会数出「还没做的 0 张」，看着像做完了。
    if options.id and not any(LIBRARY.glob(f"{options.id}-*.yaml")):
        sys.exit(f"没有 {options.id} 这个板子")
    if options.id and not any(path.is_dir() for path in options.source.glob(f"{options.id}-*")):
        sys.exit(f"{options.source} 里没有 {options.id} 的文件夹")

    jobs = list_jobs(options.source, options.id, options.force)
    waiting = sum(len(targets) for _, targets in jobs)
    errors = []
    if options.write and jobs:
        ART.mkdir(parents=True, exist_ok=True)
        # 原图很大，一张要一两秒；同时做几张，只用一半的核。
        with ProcessPoolExecutor(min(8, max(1, (os.cpu_count() or 2) // 2))) as pool:
            errors = [error for error in pool.map(make, jobs) if error]
        print("\n".join(errors), end="\n" if errors else "")

    print(f"{'要写' if options.write else '还没做的'} {waiting} 张，读不了的原图 {len(errors)} 张")
    total = 0
    for kind in [kind for kinds in KINDS.values() for kind, _, _ in kinds]:
        sizes = [path.stat().st_size for path in ART.glob(f"s*-{kind}.webp") if re.fullmatch(rf"s\d+-{kind}", path.stem)]
        total += sum(sizes)
        if sizes:
            print(f"  {kind}：{len(sizes)} 张，平均 {sum(sizes) // len(sizes) // 1024} KB，最大 {max(sizes) // 1024} KB")
    print(f"共 {total / 1024 / 1024:.1f} MB")
    if errors or (waiting and not options.write):
        if not options.write:
            print("加 --write 写入。")
        sys.exit(1)


if __name__ == "__main__":
    main()
