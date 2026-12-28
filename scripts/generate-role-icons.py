# -*- coding: utf-8 -*-
"""角色的图标，一大一小，都要提交，不要手改：

- 角色页顶上的，frontend/assets/roles/<编号>.webp：把下载好的原图裁掉四周的透明边再缩小。
- 列表里名字前面的，frontend/assets/roles/small/<编号>.webp：从上面那张缩小，不用原图。

原图不提交，放在 tmp/role-images/，或用 --source 指定别的目录。文件名以编号开头，后面可以跟名字：r001.png、r001-洗衣妇.png。

用法（在仓库根目录）：
  npm run images:cache -- --kind=roles --published      从 YAML 里的网址下载已上架板子的角色原图到 tmp/role-images/
  python scripts/generate-role-icons.py                 只看：还有几张原图没做成图标，小图标缺哪些、哪些和大的对不上、哪些多余
  python scripts/generate-role-icons.py --write         补上、重做、删掉多余的小图标
  python scripts/generate-role-icons.py --write --force 已经有的也重做（换了原图以后）
  三种都可以加 --source=<目录>；加 --id=r001 只看这个角色的原图

要有 Python 的 Pillow。
"""

import argparse
import re
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parent.parent
ORIGINALS = ROOT / "tmp" / "role-images"
LIBRARY = ROOT / "backend" / "data" / "library" / "roles"
ICONS = ROOT / "frontend" / "assets" / "roles"
SMALL_ICONS = ICONS / "small"
# 别的文件（Windows 的 desktop.ini）不是原图。
PICTURES = {".gif", ".jpeg", ".jpg", ".png", ".webp"}

# 圆圈里手机上是 60 像素，宽屏 75（catalog-detail.css 的 .role-token）：按三倍和两倍的屏幕都够清楚。
SIZE = 192
# 比这更淡的是图案四周的影子，裁边时不算。
FAINT = 16

# 列表里是 40 和 28 像素（catalog.css 的 .role-icon）：两倍多和三倍多的屏幕都够清楚。
SMALL_SIZE = 96
# 透明度只留这么多级。多出来的看不出，却要占三分之一的大小。
ALPHA_STEPS = 7
# 和重新缩小的一张平均每个像素差这么多，就是大的换过了。
CHANGED = 14


def make(source):
    with Image.open(source) as picture:
        picture = picture.convert("RGBA")
    box = picture.getchannel("A").point(lambda alpha: 255 if alpha > FAINT else 0).getbbox()
    if not box:
        raise ValueError("整张都是透明的")
    icon = picture.crop(box)
    icon.thumbnail((SIZE, SIZE), Image.LANCZOS)
    return icon


def make_small(icon):
    with Image.open(icon) as picture:
        small = picture.convert("RGBA")
    small.thumbnail((SMALL_SIZE, SMALL_SIZE), Image.LANCZOS)
    small.putalpha(small.getchannel("A").point(lambda alpha: round(alpha / 255 * ALPHA_STEPS) * 255 // ALPHA_STEPS))
    return small


def is_current(small, fresh):
    with Image.open(small) as stored:
        if stored.size != fresh.size:
            return False
        # 透明的地方不看颜色。
        flat = [Image.alpha_composite(Image.new("RGBA", fresh.size, "gray"), picture.convert("RGBA")).convert("RGB") for picture in (stored, fresh)]
    return max(ImageStat.Stat(ImageChops.difference(*flat)).mean) < CHANGED


def update_small(options):
    """返回还有几张要做。"""
    icons = {icon.name: icon for icon in sorted(ICONS.glob("*.webp"))}
    stale = 0
    for name, icon in icons.items():
        small = SMALL_ICONS / name
        fresh = make_small(icon)
        force = options.force and options.id in (None, icon.stem)
        if small.exists() and not force and is_current(small, fresh):
            continue
        stale += 1
        if not options.write:
            print(("和大的对不上：small/" if small.exists() else "缺：small/") + name)
            continue
        SMALL_ICONS.mkdir(parents=True, exist_ok=True)
        fresh.save(small, quality=60, method=4)
    for small in sorted(SMALL_ICONS.glob("*")):
        if small.name not in icons:
            stale += 1
            print(f"多余：small/{small.name}")
            if options.write:
                small.unlink()
    sizes = [small.stat().st_size for small in SMALL_ICONS.glob("*.webp")]
    print(f"小图标{'写了' if options.write else '要做的'} {stale} 张；共 {len(sizes)} 张，{sum(sizes) // 1024} KB，最大 {max(sizes, default=0) / 1024:.1f} KB")
    return stale


def list_originals(folder, only):
    """角色编号 -> 原图。"""
    known = {path.name.split("-", 1)[0] for path in LIBRARY.glob("r*.yaml")}
    originals = {}
    for source in sorted(path for path in folder.glob("*.*") if path.suffix.lower() in PICTURES):
        matched = re.fullmatch(r"(r\d+)(-.*)?", source.stem)
        role = matched and matched.group(1)
        if only and role != only:
            continue
        if role not in known:
            print(f"没有这个角色，跳过：{source.name}")
        elif role in originals:
            print(f"{role} 有两张，用 {originals[role].name}，跳过：{source.name}")
        else:
            originals[role] = source
    return originals


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="角色的图标")
    parser.add_argument("--source", type=Path, default=ORIGINALS, help="原图所在的目录，默认 tmp/role-images/")
    parser.add_argument("--id", help="只看这个角色的原图")
    parser.add_argument("--write", action="store_true", help="写入 frontend/assets/roles/")
    parser.add_argument("--force", action="store_true", help="已经有的也重做")
    options = parser.parse_args()

    if options.source != ORIGINALS and not options.source.is_dir():
        sys.exit(f"没有这个目录：{options.source}。用 --source=<目录> 指定原图在哪")
    originals = list_originals(options.source, options.id)
    if options.id and not originals:
        sys.exit(f"{options.source} 里没有 {options.id} 的原图")
    if not originals:
        print(f"{options.source} 里没有原图，只看小图标。用 --source=<目录> 指定原图在哪")

    waiting = 0
    unreadable = 0
    for role, source in originals.items():
        icon = ICONS / f"{role}.webp"
        if icon.exists() and not options.force:
            continue
        try:
            fresh = make(source)
        except (OSError, ValueError) as error:
            print(f"读不了：{source.name}（{error}）")
            unreadable += 1
            continue
        waiting += 1
        if options.write:
            ICONS.mkdir(parents=True, exist_ok=True)
            # method=6 只小 1 KB，每张却要多花三百多毫秒。
            fresh.save(icon, quality=78, method=4)

    icons = list(ICONS.glob("*.webp"))
    size = sum(icon.stat().st_size for icon in icons)
    print(f"原图 {len(originals)} 张，{'写了' if options.write else '还没做的'} {waiting} 张，读不了的 {unreadable} 张；图标共 {len(icons)} 张，{size // 1024} KB")
    waiting += update_small(options)
    if waiting and not options.write:
        print("加 --write 写入。")
    if unreadable or (waiting and not options.write):
        sys.exit(1)


if __name__ == "__main__":
    main()
