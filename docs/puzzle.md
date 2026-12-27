# 每日推理和成就

改 `frontend/scripts/puzzle/` 或 `frontend/scripts/achievements/` 之前先读。加题的命令和出题办法见 [scripts/README.md](../scripts/README.md) 的「每日推理的题库」。

## 每日推理

- 页面是 `/puzzle`（在 `routes/puzzle.js`），用暗流涌动的角色出的逻辑题，一天一道。
- `puzzle-bank.js` 是提前出好的题库，一行一道，写法见 `puzzle-format.js`；第 1 题对着 `puzzle-days.js` 的 `FIRST_DAY`，周一到周日越来越难，用完从头再来。
- **题库只能在用完之前往后加，`FIRST_DAY` 和已有的行不能改**，不然做过的题对不上日期；加题用 `npm run puzzles:generate`，见 `scripts/README.md`。
- 答案、提示和讲解都由 `puzzle-solver.js` 现算，不存在题库里。
- 规则有争议的地方求解器一律算说得通，出题时一律避开，所以怎么判答案都只有一个
- 玩法说明里的规则（`puzzle-view.js` 的 `renderBrief`，点「怎么玩」展开）和求解器的要一致
- 圆桌和列表是同一道题的两种看法，标记共用进度里的 `marks`。手机上一次显示一种，宽屏两边同时显示；选了哪一种只在页面开着时记得，不存
- 座位的位置由 `routes/puzzle.js` 用 CSSOM 设。善良、爪牙、恶魔、死亡和选中都要有字或形状，不能只靠颜色；座位是按钮，`aria-label` 写着几号、自称什么、死了没有、标成了什么
- 圆桌模式下，手机竖着时选中的那个人和「提交」钉在屏幕底部，高度写在 `--dock`，点座位后靠它让座位露在外面。屏幕矮于 500px（手机横过来）时不钉在底部：够宽就放在圆桌右边。改这里要在 844×390、740×360、667×375、320×568 各点一遍座位，开着提示也点一遍
- 换一天的题都是带 `data-replace` 的链接，换掉现在这一条历史记录，返回一次就离开。没有题的那一天也要有返回
- 改了求解器，题库里每道题仍须只有一个答案（`tests/puzzle-solver.test.mjs` 会查，并用另一份暴力枚举核对）。
- 做题进度存在成长档案的 `puzzles` 里，当天解开的日子记进 `days`（连续天数只看它，补做的不算）。
- 入口有两种样子：首页的 `renderHomePuzzle` 和「我的」页的 `renderPuzzleCard`，过了零点都由 `refreshPuzzleCard` 换成新的一天
- 首页每次都加载 `puzzle-card.js`，它和 `achievements/store.js` 不能引用题库、求解器或 `achievements/catalog.js`

## 成就

- `catalog.js` 是成就定义和纯计算（胜负口径与 `statistics/summary.js` 一致），`store.js` 读写成长档案（localStorage 键 `player-profile:v1:<空间>:club`，含每日推理、角色图鉴、解锁日期 `unlocked`、已看过 `seen`），`progress.js` 重算并记下新解锁的，`render.js` 是「成就」那一屏（`profile/achievements.js`）的内容，`notify.js` 在新建 / 结束对局、保存结算、解开每日推理后重算并弹出解锁提示。
- 真的打开「成就」才算看过，「新」在这一趟里一直留着；「我的」主页和图鉴重算时不能记成看过
- 解锁永久保留，新增成就只需在 `ACHIEVEMENTS` 里加一条
