# -*- coding: utf-8 -*-
"""板子配图的小图：板子目录里一行一张，只有一百来像素宽，用不着六十多 KB 的大图。

frontend/assets/scripts/ 里的每一张，和 frontend/assets/ 下的公用照片，在 frontend/assets/scripts/small/ 各有一张同名的。
照片裁成目录里的比例，标志（.webp，透明底）整个缩小。都要提交，不要手改。

用法（在仓库根目录）：
  python scripts/generate-script-thumbs.py            只看：缺哪些，哪些和大图对不上，哪些多余
  python scripts/generate-script-thumbs.py --write    补上、重做、删掉

要有 Python 的 Pillow。
"""

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageOps, ImageStat

ASSETS = Path(__file__).resolve().parent.parent / "frontend" / "assets"
PICTURES = ASSETS / "scripts"
THUMBS = PICTURES / "small"

# 目录里的框是 13:5（catalog.css 的 .script-card-image），手机上宽约 150，宽屏 260–500，照片再裁掉上下。有横幅或剧名图的板子
# 用不到这里的小图。宽屏上照片放大了一点，嫌糊就把尺寸改大再全部重做。
SIZE = (288, 240)
# 和重新缩小的一张平均每个像素差这么多，就是大图换过了。
CHANGED = 14


def make(source):
    with Image.open(source) as picture:
        if source.suffix == ".webp":
            return ImageOps.contain(picture.convert("RGBA"), SIZE, Image.LANCZOS)
        return ImageOps.fit(picture.convert("RGB"), SIZE, Image.LANCZOS)


def get_difference(left, right):
    """平均每个像素差多少（0–255）。透明的地方不看颜色。"""
    flat = [Image.alpha_composite(Image.new("RGBA", SIZE, "gray"), ImageOps.pad(picture.convert("RGBA"), SIZE)) for picture in (left, right)]
    return max(ImageStat.Stat(ImageChops.difference(*(picture.convert("RGB") for picture in flat))).mean)


def is_current(thumb, fresh):
    with Image.open(thumb) as stored:
        return stored.size == fresh.size and get_difference(stored, fresh) < CHANGED


def save(thumb, fresh):
    if thumb.suffix == ".webp":
        fresh.save(thumb, quality=80, method=6)
    else:
        fresh.save(thumb, quality=72, optimize=True, progressive=True)


def main():
    parser = argparse.ArgumentParser(description="板子配图的小图")
    parser.add_argument("--write", action="store_true", help="写入 frontend/assets/scripts/small/")
    write = parser.parse_args().write

    sources = {path.name: path for path in [*ASSETS.glob("*.jpg"), *PICTURES.glob("*.*")]}
    stale = 0
    for name, source in sorted(sources.items()):
        thumb = THUMBS / name
        fresh = make(source)
        if thumb.exists() and is_current(thumb, fresh):
            continue
        stale += 1
        print(("和大图对不上：" if thumb.exists() else "缺：") + name)
        if write:
            THUMBS.mkdir(exist_ok=True)
            save(thumb, fresh)
    for thumb in sorted(THUMBS.glob("*")):
        if thumb.name not in sources:
            stale += 1
            print("多余：" + thumb.name)
            if write:
                thumb.unlink()

    size = sum(thumb.stat().st_size for thumb in THUMBS.glob("*"))
    print(f"共 {len(sources)} 张，小图 {size // 1024} KB")
    if stale and not write:
        print("加 --write 写入。")
        sys.exit(1)


if __name__ == "__main__":
    main()
