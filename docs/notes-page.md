# 对局页开发说明

改 `frontend/scripts/notes/`、`notes-state.js` 或对局的保存、同步、分享之前先读。本机存储的格式和版本升级另见 [notes-version-rollout.md](notes-version-rollout.md)。

## 模块和说书人页

- 文件按 `*-render.js`（渲染）/ `*-actions.js`（交互）拆分：
  - 对局大厅 `notes-home-render.js`，创建对局 `notes-setup-render.js`，对局里面由 `notes-shell.js` 拼起来
  - 对局里面：顶栏 `notes-game-bar.js`，「更多」和它打开的弹层 `notes-game-menu.js`，列表和圆桌 `notes-seats-render.js`，座位弹层 `notes-player-render.js`，「记一条信息」 `notes-record-render.js` / `notes-record-actions.js`
  - 共用的小零件（图标按钮、分段、顶上一行、菜单里的一格和一行）在 `notes-chrome.js`，圆盘在 `notes-dial.js`
- 说书人相关在 `notes-storyteller-*.js`：`-render.js` 按现在是哪一种画面拼起来（分配身份、夜里、白天、结束、隐藏私密信息），`-setup-render.js` 是分配身份和开局配置，`-seats.js` 是魔典的列表、圆桌和座位的编辑区，`-dock.js` 是底部两个按钮，`-night-list.js` 是今晚的顺序和已告知记录
- 赛后结算、复盘报告、历史回放和分享链接管理用同一个 `<dialog>` 外壳（`replay/dialog.js`，样式在 `styles/notes/replay.css`）
- 夜间向导是 `notes-storyteller-guide.js`（一步一屏，字段写进同一份技能记录，`storyteller.nights` 只存步骤状态、手改的告知和手写目标），夜序在 `notes-storyteller-night-order.js`，入夜、天亮的按钮和白天那一条在 `notes-storyteller-phase-bar.js`
- 「说书人」页先放什么（分配身份、夜间向导或白天条）、座位的编辑区在旁边还是用弹层，由 `notes-storyteller-view.js` 决定，只记在 `state.notes.ui` 里，不随对局保存
- 「可能分出胜负」的提示由 `notes-storyteller-ending.js` 判断（只提示，不自动结束），恶魔死后由谁接任（小恶魔那一步和这条提示里的按钮）在 `notes-storyteller-succession.js`，按 `demon_succession` 判断，赛后结算的预填在 `replay/settlement-prefill.js`，开局身份从首夜记录查（`notes-storyteller-identity.js`；记录里写的是当时的角色编号，先按名字和旧名字认成本局现在的角色再比，换过编号的不算换过角色），查不到就留空

## 对局里面怎么放

- 顶栏只有一行：返回、撤销、阶段、遮挡、更多。不是随时要用的工具放进「更多」，不要在座位上面再加一行。两种模式共用这一行和「更多」
- 「更多」和它打开的弹层都看 `ui.menu`，按钮用 `open-menu` 加 `data-menu`。选了就该离开菜单的一项带 `data-menu-item`（`renderTile`、`renderMenuRow` 自带），先关上弹层再执行
- **说书人隐藏私密信息时**（`isStoryShielded`），「更多」、它打开的弹层和时间线都不能出现真实身份或笔记，新加的入口要自己判断，并加进 `tests/notes-story-shield.test.js`。`tests/notes-story-secrets.test.js` 用公开的部分相同、身份和标记完全不同的两局，把每一屏画出来对照，必须一字不差：按钮的有无、`title`、`aria-*` 和颜色用的 `data-type` 都算。新加一种弹层或画面时加进它的列表
- **常用操作的点按次数不能变多**：下一阶段、撤销、醉/毒 1 下，好坏和死亡从 1 下起，自称点一下就能打字，记占卜师的一晚 6 下，新增提名 1 下、再选两个座位、每票 1 下。所以列表的每一行直接带着自称、醉/毒、状态和判断，不要为了省地方收进弹层
- 「记一条信息」和座位弹层是同一份填写项（`notes-role-info-panel.js`）和同一套保存函数，存下来必须一样，`tests/notes-record-sheet.test.js` 拿整局内容对照。只改一边就会对不上
- 圆桌、创建页的座位和推理的占比是同一个圆盘：座位写 `data-seat-angle`、圆盘写 `data-seat-count`，画完由 `applySeatAngles` 设 `--seat-angle`、`--seat-x`、`--seat-y`。标记往圆心一侧挂，才不会盖住旁边的人；超过 15 个座位时一个座位只放得下两个标记，按要紧的先后取（`renderRingSeat`），其余写在选中后的下面，新标记也要在 `renderSeatPanel` 里写一份
- 说书人的圆桌（`.story-ring`）整圈是角色类型的颜色：现在是邪恶阵营的填满（`is-evil`，看阵营，不看类型），善良的淡淡填上；死了的是同色的虚线，选中的外面多一圈金色，都不盖掉类型的颜色。玩家的圆桌不这样画：那里的类型只是自称
- 矮屏上选中座位以后，页面往上走到露出下面那块为止（`showSeatPanel`）。页面自己动过就调 `markMovedPage`：600 毫秒里点哪里都不算，不然紧接着点另一个座位会落在这个座位的按钮上。没有真的动不要调，点别的座位要马上有效
- 列表一行里自称和备注上下挨着，合起来占满整行：要加高就两样一起算，不能重叠
- 顶栏的高度会变（计时条、存不下的警告）。要停在它下面的，`scroll-margin-top` 用 `--game-bar-height` 算，不要写死；它由 `notes-shell.js` 量出来，画完和高度变了都会更新
- 自己能滚动的框要带 `data-scroll-key`，不然每次重画都回到最上面
- 底部按钮条（`renderDock`）按时间出现：玩家和时间线页上有「记一条信息」，白天多一个「新增提名」，推理页没有
- 说书人页的底部按钮（`notes-storyteller-dock.js`）按画面换：分配身份时是随机分配和开始首夜，夜里是这一步的确认和跳过，白天是多人房间和入夜，结束以后是继续对局和赛后结算。「随机分配」不管分没分好都在同一个位置，连着点才不会点到「开始首夜」
- **说书人常用的几下也不能变多**：夜间下一步、大字展示、入夜和天亮、隐藏私密信息、撤销 1 下，标死亡和醉毒 2 下，提名 1 下、再选两个座位、每票 1 下。「隐藏私密信息」在「说书人」页的每一种画面里都要一下点得到，不能只放在「更多」里
- 类型和醉毒的颜色旁边都要有字（角色名、中毒、已死亡），不能只靠颜色分
- 1200px 以上（`isSplitLayout`）左右分栏。玩家的右边显示「时间线」还是「推理」由 `notes-shell.js` 记着；没有放第三栏列世界，是因为那样每改一处都要重算一次。说书人是魔典列表、圆桌加座位的编辑区、现在要做的事（夜间向导或白天）三栏，第三栏可以换成时间线，隐藏私密信息时三栏都换掉。座位的编辑区一直都在，所以「这个座位按真实身份还是按声称的身份写」一律问 `notes-layout.js` 的 `isStorytellerEditing`，不要自己看 `activeTab`：它在三栏里只说明第三栏显示什么

## 正在打字时的按钮和重画

- 正在填一个输入框时，对局页的按钮不抢走它的焦点，手机键盘不会收起来：按钮所在的框写在 `router.js` 的 `mousedown` 那一条里，新加一块按钮时加进去。没在填的时候不要拦：浏览器会把那次点按当成键盘操作，弹层一打开就给关闭按钮画上一圈焦点框
- 所以按下按钮时，那个输入框还没报过「改完了」。重画把它换掉的一瞬间 Chrome 会补报一次，**清空草稿的动作要把输入框本身也清空**（`addTimelineEntry`、`finishBrief`），不然刚清掉的字又被写回去
- 重画把正在填的那一栏带走以后，焦点交给刚点的按钮（`focusTapped`），所以座位上的按钮要带 `data-focus-key`。不要放回输入框，手机会又弹出键盘
- 反过来，离开输入框时不要重画：桌面和手机都是先报告「改完了」再报告点击，按钮在中间换掉，那一下就点空了

## 改名字的输入框

- 自称、真实身份、「纠正角色」这三种输入框什么时候写进对局，由 `notes-name-typing.js` 决定。座位上已经有名字或记录时，打字途中对局里什么都不动，名字定下来才由 `notes-actions.js` 的 `commitTypedName` 写一次
- **不要自己在 `input` 事件里写名字**：拼音打「小恶魔」会途经 `x`，那是「X先生」的英文名，一路写进去会清空他的夜间记录。新增这类输入框时把它加进 `isNameInput`
- 重画、换笔记空间和执行按钮之前，正在打的名字会先定下来（`onBeforeDraw`、`onBeforeSpaceChange`、`routes/notes.js` 的 `commitTypedText`），所以重画对局页一律走 `renderNotesPage`
- 技能记录只在用户把名字改成另一个角色的那一刻清空（`notes-role-info-owner.js` 的 `settleRoleInfo`），改名字的地方都要调用它。切走窗口、关掉页面、拼音没上屏时各怎么算，见 [deduction-redesign.md](deduction-redesign.md) 的 19.4
- 玩家对局里，清空的那些收在声明历史里，自称回到那个角色时再拿回来。改自称一律走 `notes-claim-history.js`（`addClaim`、`commitClaim`、`editClaim`），不要自己写 `player.claim` 或清空 `player.roleInfo`，不然记录就丢了

## 页头和导航

- 只有对局列表显示站点的导航（手机上页头那一行让给它自己的标题和搜索）；对局里面、遮挡笔记、创建对局和收到的对局都不显示，由 `renderNotesPage` 每次画的时候设（`setSiteNav`，见 `docs/pages.md`）。这些画面要有自己的返回
- 直接用网址打开时，画出来之前按 `page-routes.js` 的 `isNotesScreen` 定，不然导航会先闪一下。新加一种用网址打开的画面，写进 `isNotesScreen` 和 `tests/notes-back.test.js` 的表

## 板子的名字

- 对局里存着板子的编号和当时的名字。板子会改名，所以显示、搜索和统计都用 `game-script.js`：`getGameScriptName(game, state.scripts)` 是现在的名字，`getGameScriptNames` 是搜索时算数的全部名字。不要直接写 `game.scriptName`，也不要回去改存着的，那会让每一局都显得改过

## 连点两下

- 一下点按换掉了整屏（打开一局、回列表、换页、列表和圆桌、创建、遮挡），或者开关了弹层，同一处的第二下会落在新画出来的按钮上，不小心改了对局。`double-tap.js` 把换屏后 350 毫秒里、同一处的那一下拦掉；点别处、键盘和读屏软件触发的点击照常算；用键盘换的屏（Esc 收起弹层）也不拦下一次点按
- 什么算换屏由 `notes-shell.js` 的 `noteView` 看。新加一种整屏的画面，把它写进去；特意连着点的（换阶段、撤销、同一个弹层里的按钮）不能算
- 按钮还在原处、连点会做两遍的事（新增提名），或者按钮已经换成反过来的那个（停止认领），做完自己调 `markNewScreen`
- 占满整屏的 `<dialog>`（房间面板、点开的座位、发送前的核对框、结算和复盘）打开和关掉时也调 `markNewScreen`：它们的返回键下面就是对局页的返回，核对框的确认也常和打开它的按钮在同一处
- 夜间向导和白天条是另一套（`notes-storyteller-tap-guard.js`）：那里换了一步以后，点哪里都先不算。只管那几块：按钮所在的那一块整个没了的（提前天亮、进入夜晚、结束对局），手指下可能是魔典的座位，用 `notes-storyteller-ui-actions.js` 的 `markPageChange`。一步接一步的不能用它，会挡住快点的人

## 弹层和返回键

- 弹层一律用 `notes-sheet.js` 的 `renderNotesSheet`（标题栏自己画的传 `head`，关闭按钮必须带 `data-sheet-close`；打开它的按钮带 `data-sheet-trigger`，点按时调 `noteSheetTrigger`），焦点、Esc、背景锁定、重画后保住正在填的那一栏都由它管。
- 关掉弹层用 `notes-state.js` 的 `closeNotesSheets`，新弹层的开关也写进去：开新弹层、换对局、回列表都靠它。从一个弹层里打开另一个时，关上后焦点回到最初那个按钮
- 存不下的警告在页面上的那一条会被弹层挡住，所以弹层上面另有一条（`setSheetNotice`，每次画对局页时设）；防窥时没有
- 弹层上面还开着 `<dialog>` 时，Esc 和 Tab 归它，`notes-sheet.js` 不处理，不然会先关掉底下的弹层
- 手机返回键在 `notes-back.js`：依次关对话框、弹层、回对局列表，最后才离开。
- 它在每次重画后和 `<dialog>` 开关时数一数开着几层，自己补上或退掉历史记录，所以新的弹层、对话框不用登记，也不要自己 `pushState`；`history.state` 只放两个数字，**不能放对局内容、编号或令牌**

## 本机存储

- `frontend/scripts/notes-state.js`：笔记数据的读写入口（决定保存什么）。空间键 `botc-game-notes-v3:<空间>` 只是索引；旧键 `botc-game-notes-v1` / `v2` 只作只读迁移来源，见 [notes-version-rollout.md](notes-version-rollout.md)
- `frontend/scripts/notes/notes-storage.js`：对局在本机放在哪里（外层格式 4）。每局正文单独一个键、写下后不再改，先写正文再写索引，不在玩的对局搬进 IndexedDB（`notes-cold-store.js`）；`notes-pack.js` 无损去重阶段快照；`notes-storage-usage.js` 是「我的」里「本机存储」那一屏（`/profile#storage`）的用量和持久存储申请。不要绕过它直接读写空间键；测试里读存着的对局用 `tests/fixtures/stored-notes.js`
- `frontend/scripts/notes/notes-deleted-accounts.js`：账号删除后留在本机的对局，搬到当前空间或删掉，规则见 [login.md](login.md) 的「删除账号」
- 笔记存储格式变更要兼容旧数据（已有用户的 localStorage / IndexedDB 数据、旧备份文件和导入/导出功能）；本机放法的版本（`NOTES_STORAGE_FORMAT`）和对局格式的版本（`NOTES_SCHEMA_VERSION`）是两回事

## 云同步的摘要

- `frontend/scripts/notes/notes-cloud-digest.js`：云同步比较对局用的摘要，按内容缓存。
- 对局在内存里是就地改的，所以缓存每次取用都和现在的内容核对，不靠「改了要通知」；拿摘要去决定覆盖或上传时用 `{ full: true }`（连快照内容一起核对）。
- 摘要的算法在 `notes-cloud-merge.js` 的 `gameContentChunks`，**算出来的值不能变**：云端和各设备的基线都是用它算的，变了每一局都会显得改过。
- 耗时的部分用 `notes-pace.js` 分段、段间让出主线程；分段之后到写入之前的判断必须一口气做完（中间不能 `await`），并重新核对账号和内容。
- 改这里后用 `scripts/measure-notes-sync.js` 量前后耗时

## 分享链接

- 登录云同步后「分享」把对局快照存进 Supabase 表 `notes_shares`（只能经 `create_notes_share` / `get_notes_share` 两个 security definer 函数访问，迁移在 `supabase/migrations/`），得到 `/notes?share=<令牌>`，30 天后失效
- 接收方不用登录，`routes/notes.js` 识别 `?share=` 后先预览、确认才经 `notes-state.js` 的 `importSharedGame` 存到本机。
- 代码在 `frontend/scripts/notes/notes-share*.js`

## 导出、复制和微信

- 微信自带的浏览器下载不了文件，点了没有反应，用户会以为已经备份好。所以**导出文件一律先问 `wechat.js` 的 `isWeChat`**：JSON 走 `notes-game-actions.js` 的 `downloadJson`（微信里自动换成 `copy-dialog.js` 的「复制文字」弹窗），图片用 `openPictureDialog` 让人长按保存。不要另外写 `link.download`
- `downloadJson` 默认按「能导入的对局备份」写说明；不能导入的内容（公开复盘、结算基准）传 `RECORD_ONLY`。复制成功只说「已复制，请去粘贴保存」，不说已备份
- 复制出来的是不缩进的 JSON，内容和文件一样。太长的不给复制（`getCopyLimit`：安卓 30 万字，iPhone 和电脑 300 万字，按剪贴板的上限估的，没有在微信真机上量过），改为提示登录同步；「备份全部」另外说可以一局一局导出，那只有玩家对局能用（说书人对局的「更多」里没有「导出」）
- 提到「下载文件」「导入备份」的提示，微信里要换成「复制对局文字」和粘贴
- 「我的 → 对局备份」能粘贴导入（`importPastedNotesBackup`），和选文件走同一套规则；所有浏览器都有，因为文字常常是拿到系统浏览器里粘贴
- 复制文字一律用 `copy-text.js` 的 `copyText`：不让用 `navigator.clipboard` 时退回到选中再复制，还不行就返回 `false`，由调用的地方把文字选中让人自己复制

## 世界线分析的调用

- 世界线推理（`frontend/scripts/deduction/`）在笔记页里由浏览器的模块 Web Worker 运行，`POST /api/deduction/analyze` 复用同一份代码作为回退（在 `worker_threads` 里单并发排队，见 `backend/deduction-queue.js`）
- `frontend/scripts/notes/notes-analysis-client.js` / `notes-analysis-worker.js`：分析的 Worker 客户端（缓存、取消过期分析、回退到 API）

## 测试

- 点得到按钮、画面和存储都要看的测试用 `tests/fixtures/notes-dom.js` 的 `openNotesDom`：在假 DOM 里打开真的对局页，按文字或名字找按钮，经 `routes/notes.js` 点按和输入，按钮不在页面上就会失败；`stored()` 取整局内容（去掉时间，新编号按先后重排），`restart()` 从同一个开头再来一遍
- 说书人的页面用 `tests/fixtures/guide-page.js` 的 `openGuide`，「更多」里的按钮用 `tapMore`
