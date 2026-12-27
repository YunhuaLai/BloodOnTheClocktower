# 对局页开发说明

改 `frontend/scripts/notes/`、`notes-state.js` 或对局的保存、同步、分享之前先读。本机存储的格式和版本升级另见 [notes-version-rollout.md](notes-version-rollout.md)。

## 模块和说书人页

- 文件按 `*-render.js`（渲染）/ `*-actions.js`（交互）拆分
- 说书人相关在 `notes-storyteller-*.js`
- 夜间向导是 `notes-storyteller-guide.js`（一步一屏，字段写进同一份技能记录，`storyteller.nights` 只存步骤状态、手改的告知和手写目标），夜序在 `notes-storyteller-night-order.js`，一键入夜 / 天亮条在 `notes-storyteller-phase-bar.js`
- 「说书人」页先放什么（分配身份、夜间向导或白天条）、座位的编辑区在旁边还是用弹层，由 `notes-storyteller-view.js` 决定，只记在 `state.notes.ui` 里，不随对局保存
- 「可能分出胜负」的提示由 `notes-storyteller-ending.js` 判断（只提示，不自动结束），恶魔死后由谁接任（小恶魔那一步和这条提示里的按钮）在 `notes-storyteller-succession.js`，按 `demon_succession` 判断，赛后结算的预填在 `replay/settlement-prefill.js`，开局身份从首夜记录查（`notes-storyteller-identity.js`），查不到就留空

## 改名字的输入框

- 自称、真实身份、「纠正角色」这三种输入框什么时候写进对局，由 `notes-name-typing.js` 决定。座位上已经有名字或记录时，打字途中对局里什么都不动，名字定下来才由 `notes-actions.js` 的 `commitTypedName` 写一次
- **不要自己在 `input` 事件里写名字**：拼音打「小恶魔」会途经 `x`，那是「X先生」的英文名，一路写进去会清空他的夜间记录。新增这类输入框时把它加进 `isNameInput`
- 重画、换笔记空间和执行按钮之前，正在打的名字会先定下来（`onBeforeDraw`、`onBeforeSpaceChange`、`routes/notes.js` 的 `commitTypedText`），所以重画对局页一律走 `renderNotesPage`
- 技能记录只在用户把名字改成另一个角色的那一刻清空（`notes-role-info-owner.js` 的 `settleRoleInfo`），改名字的地方都要调用它。切走窗口、关掉页面、拼音没上屏时各怎么算，见 [deduction-redesign.md](deduction-redesign.md) 的 19.4
- 玩家对局里，清空的那些收在声明历史里，自称回到那个角色时再拿回来。改自称一律走 `notes-claim-history.js`（`addClaim`、`commitClaim`、`editClaim`），不要自己写 `player.claim` 或清空 `player.roleInfo`，不然记录就丢了

## 页头和导航

- 只有对局列表显示站点的页头和底部导航；对局里面、遮挡笔记、创建对局和收到的对局都不显示，由 `renderNotesPage` 每次画的时候设（`setSiteNav`，见 `docs/pages.md`）。这些画面要有自己的返回

## 弹层和返回键

- 弹层一律用 `notes-sheet.js` 的 `renderNotesSheet`（标题栏自己画的传 `head`，关闭按钮必须带 `data-sheet-close`；打开它的按钮带 `data-sheet-trigger`，点按时调 `noteSheetTrigger`），焦点、Esc、背景锁定、重画后保住正在填的那一栏都由它管。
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

## 世界线分析的调用

- 世界线推理（`frontend/scripts/deduction/`）在笔记页里由浏览器的模块 Web Worker 运行，`POST /api/deduction/analyze` 复用同一份代码作为回退（在 `worker_threads` 里单并发排队，见 `backend/deduction-queue.js`）
- `frontend/scripts/notes/notes-analysis-client.js` / `notes-analysis-worker.js`：分析的 Worker 客户端（缓存、取消过期分析、回退到 API）
