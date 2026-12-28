# -*- coding: utf-8 -*-
"""角色页顶上的图标：把下载好的角色原图裁掉四周的透明边，缩成页面用的大小。

先下载原图（放在 tmp/role-images/，不提交），再运行这个脚本，写入 frontend/assets/roles/<编号>.webp。小图要提交，不要手改。

用法（在仓库根目录）：
  npm run images:cache -- --kind=roles --published      下载已上架板子的角色原图
  python scripts/generate-role-icons.py                 只看：还有几张原图没做成图标
  python scripts/generate-role-icons.py --write         补上
  python scripts/generate-role-icons.py --write --force 已经有的也重做（换了原图以后）

要有 Python 的 Pillow。
"""

import argparse
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ORIGINALS = ROOT / "tmp" / "role-images"
ICONS = ROOT / "frontend" / "assets" / "roles"

# 圆圈里手机上是 60 像素，宽屏 75（catalog-detail.css 的 .role-token）：按三倍和两倍的屏幕都够清楚。
SIZE = 192
# 比这更淡的是图案四周的影子，裁边时不算。
FAINT = 16


def make(source):
    with Image.open(source) as picture:
        picture = picture.convert("RGBA")
    box = picture.getchannel("A").point(lambda alpha: 255 if alpha > FAINT else 0).getbbox()
    if not box:
        raise ValueError("整张都是透明的")
    icon = picture.crop(box)
    icon.thumbnail((SIZE, SIZE), Image.LANCZOS)
    return icon


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="角色页的图标")
    parser.add_argument("--write", action="store_true", help="写入 frontend/assets/roles/")
    parser.add_argument("--force", action="store_true", help="已经有的也重做")
    options = parser.parse_args()

    originals = sorted(ORIGINALS.glob("*.*"))
    if not originals:
        sys.exit("tmp/role-images/ 里没有原图：先运行 npm run images:cache -- --kind=roles --published")

    waiting = 0
    for source in originals:
        icon = ICONS / f"{source.stem}.webp"
        if icon.exists() and not options.force:
            continue
        try:
            fresh = make(source)
        except (OSError, ValueError) as error:
            print(f"读不了：{source.name}（{error}）")
            continue
        waiting += 1
        if options.write:
            ICONS.mkdir(parents=True, exist_ok=True)
            # method=6 只小 1 KB，每张却要多花三百多毫秒。
            fresh.save(icon, quality=78, method=4)

    icons = list(ICONS.glob("*.webp"))
    size = sum(icon.stat().st_size for icon in icons)
    print(f"原图 {len(originals)} 张，{'写了' if options.write else '还没做的'} {waiting} 张；图标共 {len(icons)} 张，{size // 1024} KB")
    if waiting and not options.write:
        print("加 --write 写入。")
        sys.exit(1)


if __name__ == "__main__":
    main()
