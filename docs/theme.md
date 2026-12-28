# 配色和标题字体

改 `frontend/styles/` 的颜色、外观切换或标题字体之前先读。由 `tests/theme.test.js` 和 `tests/heading-font.test.js` 检查。

## 颜色

- 所有颜色都是 `frontend/styles/theme.css` 里的变量（浅色一套，深色两份相同的副本：跟随系统 + 手动选择）。
- 其他 CSS 里不要写颜色字面量（`tests/theme.test.js` 会检查，命名颜色和 `rgb()` / `hsl()` 等也算），新颜色先在 theme.css 加变量并给出深色值，文字和它的底色对比度至少 4.5:1。
- 深色只管屏幕（`@media screen`），打印一律用浅色：浏览器一般不印底色，深色里的浅色字印在纸上看不清。
- 例外只有两处在两套配色下都一样的（已投的死人票、一个下拉箭头），按「文件 + 选择器 + 声明」登记在该测试的 `SANCTIONED_LITERALS` 里。

| 变量 | 用在哪里 |
| --- | --- |
| `--paper`、`--surface`、`--surface-2`、`--surface-3`、`--line` | 页面底色、卡片、卡片里的一块、按钮和标签的底、分隔线 |
| `--ink`、`--muted` | 正文、次要文字 |
| `--gold`，上面的字用 `--on-gold` | 强调色：主要按钮、选中的一项、链接、小标题、焦点框。浅色是深金配白字，深色是亮金配深色字 |
| `--townsfolk`、`--outsider`、`--minion`、`--demon`、`--traveller`、`--fabled` | 角色类型：蓝、青、橙、红、紫、金，全站都一样 |
| `--red`、`--blue`、`--teal`、`--green`、`--warn`、`--neutral` | 状态：红是危险、删除和邪恶，蓝是善良，青和绿是正常，橙是提醒，灰是不确定 |
| `--on-fill` | `--ink`、角色类型和状态的实心色块上的字，不要用 `#fff` 或 `--surface` |
| `--art-plate` | 剧名图的底：图上的字有深有浅，两套配色下都是中等偏浅的灰蓝 |
| `--*-rgb` | 要半透明时写 `rgba(var(--gold-rgb), 0.4)` |
| `--cover-*` | 两套配色下都是深色的地方：首页的大图、说书人的隐私遮罩 |

- **角色类型的颜色**：带 `data-type="townsfolk"` 等的元素自己就有 `--role-color`（`base.css`），样式里用 `var(--role-color)`，不要再按类型各写一遍。
- **压在深色图片上的内容**：外面加 `class="on-cover"`，里面的 `--ink`、`--gold` 等会换成 `--cover-*` 的值，按钮和文字照常写。
- 外观选择存在 localStorage 的 `botc-theme`，由 `<head>` 里的普通（非 module）脚本 `scripts/theme-boot.js` 在首帧前应用，切换按钮在 `scripts/theme.js`。页头里只露出图标，「外观：自动 / 浅色 / 深色」留给读屏软件；`index.html` 里写死的那个按钮要和 `renderThemeToggle` 画的一字不差（`tests/site-nav.test.js`）。
- 浏览器自己的界面颜色（`theme-boot.js`、`theme.js`、`index.html`、`manifest.webmanifest`）等于各自的 `--paper`，改底色时一起改。

## 标题字体

- 只有标题用宋体 Noto Serif SC（`--font-heading`）：`h1`、`h2`、站名和首页的几处大字。正文、按钮和长列表里的名字用系统字体；目录页和夜序里的名字、角色类型的色带也是，不然一打开就要下载大半套字体。这些地方用了 `h2`、`h3` 时写 `font-family: inherit`。
- 只有一种粗细（900），`fonts.css` 登记成 400–900 都用它，不会再被加粗一次。
- 字体切成 16 片（`frontend/assets/fonts/`），浏览器只下载页面上出现了的字所在的片（`unicode-range`）：`heading-ui.woff2` 装界面里固定的标题、数字和字母，约 80 KB，每一页都用；其余的装角色、板子和术语的名字，每片约 30 KB。
- **改了或加了标题里的字**，跑 `npm run font:check`；有缺的字就 `npm run font:generate`，把改动的字体和 `fonts.css` 一起提交。`tests/heading-font.test.js` 会查代码里 `<h1>`–`<h3>` 的字；由变量填进去的标题（`renderTextBlock("适合玩家", …)`）它看不到，要自己加进 `scripts/generate-heading-font.py` 的 `FIXED_TEXT`；成就、每日推理的角色和「我的」各屏的标题由脚本从代码里取。
- 没有切进来的字（用户自己起的名字）退回系统的宋体，不会空着。
- 授权是 SIL OFL 1.1，全文和版权声明在 `frontend/assets/fonts/OFL.txt`，要和字体放在一起。
- 怎么下发和离线缓存见 `docs/offline.md`，怎么切见 `scripts/README.md`。
- 组队和房间也有几处大字用它：名单左边的日期、详情里的人数、圆桌中间的时段、公共屏幕的剩余时间、「按住查看」两块的标题。
