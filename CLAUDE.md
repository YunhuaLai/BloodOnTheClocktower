# CLAUDE.md

本文件为 Claude Code 在本仓库工作时提供上下文。

## 项目概述

血染钟楼（Blood on the Clocktower）中文百科 + 对局笔记 Web 应用。

- 百科：角色、剧本（板子）、术语、相克规则（jinxes）
- 对局房间 / 笔记页（`/notes`）：玩家模式与**说书人模式**，记录玩家状态、阵营、中毒/醉酒、日夜时间线、声明（claims）、获得能力等
- 对局分享链接：登录云同步后「分享」把对局快照存进 Supabase 表 `notes_shares`（只能经 `create_notes_share` / `get_notes_share` 两个 security definer 函数访问，迁移在 `supabase/migrations/`），得到 `/notes?share=<令牌>`，30 天后失效；接收方不用登录，`routes/notes.js` 识别 `?share=` 后先预览、确认才经 `notes-state.js` 的 `importSharedGame` 存到本机。代码在 `frontend/scripts/notes/notes-share*.js`
- 世界线推理：根据对局记录分析可能的世界线（`frontend/scripts/deduction/`）。笔记页在浏览器的模块 Web Worker 里运行，`POST /api/deduction/analyze` 复用同一份代码作为回退（在 `worker_threads` 里单并发排队，见 `backend/deduction-queue.js`）
- 目标：手机浏览器上可流畅使用（注意 `frontend/styles/responsive.css`）

仓库：https://github.com/YunhuaLai/BloodOnTheClocktower ，部署在 Render（见 `render.yaml`，推送 `main` 自动部署）。

## 技术栈与约束

- Node.js >= 18，后端只用原生 `http` 模块，**不引入 Web 框架**
- 前端是原生 HTML/CSS/ES Module JavaScript，**没有打包工具、没有框架**，浏览器直接加载 `frontend/scripts/*.js`
- 唯一运行时依赖：`js-yaml`。新增依赖前先和我确认
- 服务端设置了严格 CSP（`script-src 'self'`、`style-src 'self'`）：**不要写内联 `<script>` / 内联 `style` 属性，不要引用外部 CDN 脚本或样式**；外部图片（https）允许。内联样式由 `tests/inline-style.test.js` 检查；要按数据算出来的样式用 CSSOM（`element.style.…`）设置
- 后端用 CommonJS（`require`），前端用 ESM（`import`）
- 推理核心 `frontend/scripts/deduction/` 是前后端共用的唯一一份 ESM（目录内的 `package.json` 声明 `"type": "module"`）：Node 端（`backend/server.js`、`scripts/`、测试）只能用 `import()` 加载，不能 `require`；里面不能出现 Node 专有 API 或 I/O
- UI 文案使用简体中文

## 常用命令

```bash
npm install
npm run build        # YAML -> dist/data/*.json（修改 YAML 后必须重新构建）
npm start            # http://localhost:3000，端口被占用会自动顺延
npm run check        # 完整检查：JS 语法 + 测试 + 数据校验（提交前必跑）
npm test             # node --test tests
npm run check:js     # 只检查语法
npm run validate:data
```

数据维护脚本见 `scripts/README.md`。约定：`check-*` 只读；`sync-*` 默认 dry-run，加 `--write` 才写回 YAML；`audit-*` 只出报告。先跑不带 `--write` 的版本看差异。

## 目录结构

- `backend/server.js`：HTTP 服务、静态文件、API 路由、gzip、安全头
- `backend/deduction-queue.js` / `deduction-worker.js`：推理接口的排队、超时和工作线程（节点预算比浏览器小；队列满 503，超时 504）；`backend/rate-limit.js`：按 IP 限流（429）；`backend/shutdown.js`：收到 SIGTERM 后做完进行中的请求再退出，和保持连接的超时一样只在直接运行 `server.js` 时生效（Vercel 函数和测试只是加载它）
- `backend/data/`：数据加载与缓存（`library.js`、`catalog.js`、`encyclopedia-cache.js`）；`catalog-payloads.js` 生成浏览器用的 `/api/catalog`、`/api/details` 和单条接口的 `related`，见下文「数据接口」
- `backend/data/library/`：**唯一主数据源**（YAML）
  - `scripts/*.yaml`：剧本，id 形如 `s001`
  - `roles/*.yaml`：角色，id 形如 `r001`，技能结构化数据在 `abilityData`
  - `jinxes/`、`meta/`（含 `role-ability-schema.yaml`）、`rules.yaml`、`terms.yaml`
  - `TEMPLATES.md`：YAML 模板说明，新增/修改数据前先读
- `frontend/index.html`：单页入口（服务端改写成版本化地址后下发，见下文「离线 / Service Worker」）
- `backend/pages.js`：按网址生成页面头部、详情页直出、404、`sitemap.xml` / `robots.txt`；`backend/site-origin.js`：站点自己的域名；`backend/data/page-catalog.js`：直出用的资料。见下文「页面头部与直出」
- `backend/offline-manifest.js`、`frontend/sw.js`、`frontend/scripts/sw-register.js`：离线支持（预缓存清单与版本号、Service Worker、注册）
- `backend/module-graph.js`：从前端源码解析静态 `import` / `export … from` 和 CSS `@import`，算出页面壳的预加载列表
- `frontend/scripts/deduction/`：世界线推理核心（observations、seating、timeline、worlds、effects、malfunction-sources、constraints、checkers、explain、costs、summary、scorer）；入口是 `scorer.js` 的 `analyzeWorlds(game, catalog)`，所有代价数值集中在 `costs.js`
- `frontend/scripts/notes/notes-analysis-client.js` / `notes-analysis-worker.js`：分析的 Worker 客户端（缓存、取消过期分析、回退到 API）
- `frontend/scripts/deduction/role-names.js`：按名字认角色的唯一一份代码，推理和页面共用。拿对局里的名字找角色时**先找本局能用的角色，再找全库**：笔记页用 `notes-claims.js` 的 `findGameRole` / `isSameGameRole`，推理里用 `getClaimedRole` / `createRoleFinder`，只有一份角色名单时用 `findRoleByName` / `indexRolesByName`；不要自己写 `role.name === …`
- `docs/deduction-redesign.md`：推理模块的设计与实施记录
- `frontend/scripts/`：`router.js`（前端路由）、`state.js`（全局状态与常量）、`catalog-*.js`（百科页面）；`routes/notes.js` 是 `/notes` 按需加载的入口
- `frontend/scripts/script-image.js`：板子配图。已上架板子的都存在本站：25 个用 `frontend/assets/` 下的公用照片，其余每个一张，在 `frontend/assets/scripts/`（照片 `.jpg` 铺满，标志 `.webp` 完整显示，页面优先用它，见 `scripts/README.md` 的「图片缓存参数」），草稿板子的多是外部图床的链接，常失效；要显示配图时用 `renderScriptImage`，没有图或打不开时换成写着板名首字的色块
- `frontend/scripts/notes/`：对局笔记页，按 `*-render.js`（渲染）/ `*-actions.js`（交互）拆分；说书人相关在 `notes-storyteller-*.js`；夜间向导是 `notes-storyteller-guide.js`（一步一屏，字段写进同一份技能记录，`storyteller.nights` 只存步骤状态、手改的告知和手写目标），夜序在 `notes-storyteller-night-order.js`，一键入夜 / 天亮条在 `notes-storyteller-phase-bar.js`；「说书人」页先放什么（分配身份、夜间向导或白天条）、座位的编辑区在旁边还是用弹层，由 `notes-storyteller-view.js` 决定，只记在 `state.notes.ui` 里，不随对局保存；「可能分出胜负」的提示由 `notes-storyteller-ending.js` 判断（只提示，不自动结束），恶魔死后由谁接任（小恶魔那一步和这条提示里的按钮）在 `notes-storyteller-succession.js`，按 `demon_succession` 判断，赛后结算的预填在 `replay/settlement-prefill.js`，开局身份从首夜记录查（`notes-storyteller-identity.js`），查不到就留空
- 对局页的弹层和返回键：弹层一律用 `notes-sheet.js` 的 `renderNotesSheet`（标题栏自己画的传 `head`，关闭按钮必须带 `data-sheet-close`；打开它的按钮带 `data-sheet-trigger`，点按时调 `noteSheetTrigger`），焦点、Esc、背景锁定、重画后保住正在填的那一栏都由它管。手机返回键在 `notes-back.js`：依次关对话框、弹层、回对局列表，最后才离开。它在每次重画后和 `<dialog>` 开关时数一数开着几层，自己补上或退掉历史记录，所以新的弹层、对话框不用登记，也不要自己 `pushState`；`history.state` 只放两个数字，**不能放对局内容、编号或令牌**
- `frontend/scripts/rooms/`：多人房间。`host.js` 是说书人端（面板、同步、名单），`status.js` 是按钮上的状态和「打开有房间的一局就自动续上」（每个笔记页都会加载，保持小），`guest.js` / `guest-store.js` 是玩家手机上的 `/board#room-…`。两端先调新函数 `notes_room_host` / `notes_room_visit`（没有就依次退到 `notes_room_play`、`notes_room_phone`、`notes_room_guest`），返回 404（迁移没执行）就在这个页面里改用旧接口 `notes_room`，**旧接口的签名和行为不能改**；规则和上线步骤见 `docs/rooms.md`。手机发身份：说书人端的核对和状态在 `host-letters.js`，手机上按住显示在 `guest-letters.js`；**只能发玩家以为的身份（`trueRole`），「是X」标记不能出现在请求、状态和提示里**，内容绑在认领 `claim` 上，手机端不能存到本机、遮住时不能留在页面里。夜间信息同样只发说书人看到的那段文字：核对框和「发到他手机」那一行在 `host-tells.js`（向导只经 `status.js` 引用它），被瞒着的人和真有这个能力的人走一样的路，谁收到过不能出现在有二维码的面板上，每台手机上那一块要一模一样。手机提名和举手：说书人端在 `host-votes.js`，画在「时间线」的哪里由 `votes-state.js` 决定（每个笔记页都会加载，保持小），手机上是 `guest-votes.js`；手机只代替说书人记票，他按「确认」「记入」才写进对局，不自动裁决；记入会改掉对局里已经记着的票时必须写在画面上，提名和票只记进它自己的那一天；**会影响投票的角色和状态不能在手机或这一块上看出来**，别人的提名和手也不能让其他手机收到的回答有任何变化。实时更新：连接在 `frontend/scripts/live-channel.js`（和组队大厅共用），`push.js` 决定收到通知以后多久去看一次，说书人那边的通知、等候室和公开举手的开关在 `host-live.js`，等候室在手机上是 `guest-lobby.js`；通知只是「早点去看一眼」，没有它也要照旧轮询、什么都不少，新增要跟着下一次请求带回去的东西时，记得有通知时下一次可能在半分钟以后；**私密的动作（发身份、夜间信息、提名、举手、收到、看过）一次也不能让房间频道响**，响了就一定要查得到变化，看得到的变了就一定要响，加新的表或动作要在 `scripts/check-room-push.mjs` 里数清楚（它在每次调用前后核对这一条）；公开举手默认关，没打开时回答里不能有别人的手，提醒每桌同一句，不看魔典。玩家用座位表建自己的对局：手机上的按钮在 `guest-own.js`，建局和更新在 `own-game.js`（对局页里动态加载），对局编号 `seat-<摘要>`、小队的是 `seat-team-<场次>`，不和说书人的 `team-<场次>` 混淆，成就只算一场；同一桌每个人的这个编号都一样，所以别人分享来的要换新编号（`readSharedGame`），导入来的要先问是不是自己的。座位认领按玩家的 `id` 走，小队开局的玩家 `id` 必须是 `player-<round>-<第几位>`
- `frontend/scripts/achievements/`：成就系统。`catalog.js` 是成就定义和纯计算（胜负口径与 `statistics/summary.js` 一致），`store.js` 读写成长档案（localStorage 键 `player-profile:v1:<空间>:club`，含每日推理、角色图鉴、解锁日期 `unlocked`、已看过 `seen`），`render.js` 是「我的」页的成就墙，`notify.js` 在新建 / 结束对局、保存结算、解开每日推理后重算并弹出解锁提示。解锁永久保留，新增成就只需在 `ACHIEVEMENTS` 里加一条
- `frontend/scripts/error-report.js`：没被接住的 JS 报错，和代码接住了但用户的页面没能打开或没有结果的失败（在接住的地方调 `reportCaught(error)`，写成单独一句），发到 Supabase 的 `client_errors` 表给站长看（`docs/client-errors.md`）。`index.html` 在 `main.js` 前面单独引入它，入口没跑起来时也在；每个页面都加载，保持小。**只发认得出的东西**：消息只留 `MESSAGES` 里的句式，堆栈只留本站脚本的位置，地址只留页面表里的；要多记一种消息就往 `MESSAGES` 里加，不要放宽清洗规则
- `frontend/scripts/puzzle/`：每日推理（`/puzzle`，页面在 `routes/puzzle.js`），用暗流涌动的角色出的逻辑题，一天一道。`puzzle-bank.js` 是提前出好的题库，一行一道，写法见 `puzzle-format.js`；第 1 题对着 `puzzle-days.js` 的 `FIRST_DAY`，周一到周日越来越难，用完从头再来。**题库只能在用完之前往后加，`FIRST_DAY` 和已有的行不能改**，不然做过的题对不上日期；加题用 `npm run puzzles:generate`，见 `scripts/README.md`。答案、提示和讲解都由 `puzzle-solver.js` 现算，不存在题库里。规则有争议的地方求解器一律算说得通，出题时一律避开，所以怎么判答案都只有一个；玩法说明里的规则（`puzzle-view.js` 的 `renderBrief`）和求解器的要一致；改了求解器，题库里每道题仍须只有一个答案（`tests/puzzle-solver.test.mjs` 会查，并用另一份暴力枚举核对）。做题进度存在成长档案的 `puzzles` 里，当天解开的日子记进 `days`（连续天数只看它，补做的不算）。首页每次都加载 `puzzle-card.js`，它和 `achievements/store.js` 不能引用题库、求解器或 `achievements/catalog.js`
- `frontend/scripts/notes/notes-name-typing.js`：改名字的输入框（自称、真实身份、「纠正角色」）什么时候写进对局。座位上已经有名字或记录时，打字途中对局里什么都不动，名字定下来才由 `notes-actions.js` 的 `commitTypedName` 写一次（拼音打「小恶魔」会途经 `x`，那是「X先生」的英文名，一路写进去会清空他的夜间记录）；新增这类输入框时把它加进 `isNameInput`，不要自己在 `input` 事件里写
- `frontend/scripts/notes-state.js`：笔记数据的读写入口（决定保存什么）。空间键 `botc-game-notes-v3:<空间>` 只是索引；旧键 `botc-game-notes-v1` / `v2` 只作只读迁移来源，见 `docs/notes-version-rollout.md`
- `frontend/scripts/notes/notes-storage.js`：对局在本机放在哪里（外层格式 4）。每局正文单独一个键、写下后不再改，先写正文再写索引，不在玩的对局搬进 IndexedDB（`notes-cold-store.js`）；`notes-pack.js` 无损去重阶段快照；`notes-storage-usage.js` 是「我的」页的用量卡片和持久存储申请。不要绕过它直接读写空间键；测试里读存着的对局用 `tests/fixtures/stored-notes.js`
- `frontend/scripts/notes/notes-cloud-digest.js`：云同步比较对局用的摘要，按内容缓存。对局在内存里是就地改的，所以缓存每次取用都和现在的内容核对，不靠「改了要通知」；拿摘要去决定覆盖或上传时用 `{ full: true }`（连快照内容一起核对）。摘要的算法在 `notes-cloud-merge.js` 的 `gameContentChunks`，**算出来的值不能变**：云端和各设备的基线都是用它算的，变了每一局都会显得改过。耗时的部分用 `notes-pace.js` 分段、段间让出主线程；分段之后到写入之前的判断必须一口气做完（中间不能 `await`），并重新核对账号和内容。改这里后用 `scripts/measure-notes-sync.js` 量前后耗时
- `frontend/styles/`：按页面拆分的 CSS；`theme.css` 是全部颜色变量（浅色和深色两套配色）
- `frontend/scripts/theme-boot.js`、`frontend/scripts/theme.js`：浅色 / 深色外观（首帧前应用已保存的选择、切换按钮）
- `scripts/`：数据维护脚本；共享逻辑放 `scripts/lib/`
- `tests/`：`node:test` 测试
- `dist/`、`tmp/`：构建产物/临时文件，已被 gitignore，不要手改

## 数据约定

- 文件名 `id-中文名.yaml` 只为方便人工阅读，程序只依赖文件内的 `id`
- 原英文标识保存在 `englishName`
- 对局里存的是角色的**名字**。给角色改名时把旧名字写进 `formerNames`（在 `/api/catalog` 里，页面上不显示），不然旧对局认不出他，看不到他的记录，推理也不算他。不同板子的角色可以同名，同一个板子里不行
- 修改 YAML 后：`npm run validate:data` → `npm run build`
- 传奇角色在夜间向导里有自己的步骤（没有玩家、只有提醒，夜序里相邻的合成一屏）：排进板子的 `nightOrder`、写好夜间提醒，还要在 `fabledIds` 里，否则分配角色后不显示
- 改了角色能力结构后，考虑跑 `ability-terms:check`、`ability-semantics:check`、`deduction:check`
- 角色对推理的影响（投毒、酒鬼、开局修饰、错误登记、传位、全局信息规则、红鲱鱼）写在角色 YAML 的 `abilityData.deduction.worldEffects`，不要在推理代码里按角色名或 id 写特例

## 测试约定

- 前端模块的测试做法：把 `frontend/scripts` 复制到临时目录、写入 `{"type":"module"}` 的 `package.json`，再动态 `import`；用 `global.window` / `global.document` 的最小桩（含 `localStorage` 的 Map 实现）。新测试沿用 `tests/notes-*.test.js` 的写法
- 修 bug 或改笔记页逻辑时，补充对应测试
- 推理核心的测试是 `tests/deduction-*.test.mjs`。`tests/deduction-baseline.test.mjs` 是基准对局（夹具在 `tests/fixtures/deduction/baseline-games.js`），断言真相世界的排名：改推理逻辑或 `costs.js` 的数值后必须全部通过，不要为了通过而放宽夹具的 `expect`

## 数据接口

- `/api/catalog`：全部角色、剧本、术语、相克规则在列表、搜索、「组队」和「我的」里要用的字段；`/api/details`：其余字段（推理要用的 `abilityData`、夜间提醒、详情页正文）。两份在浏览器里由 `catalog-format.js` 按 id 合并，等于全量数据减去没有页面读取的字段。数组按列存放并对重复值去重，格式说明在 `backend/data/catalog-payloads.js` 开头
- 哪个页面加载什么（`catalog-data.js`）：首页只要 `/api/home`；目录页、「组队」、「我的」用 `loadBootstrapCatalog`（只有 catalog）；对局页用 `ensureFullCatalog`（catalog + details）；每日推理页不等任何资料，展开「角色能力」时才取 catalog；从链接打开的详情页只请求 `/api/<类别>/<id>`，相关名称在返回的 `related` 里。这种部分资料**不能放进 `state`**：读取存档时会按 `state.roles` 删掉不认识的自定义角色。详情页用 `getDetailCatalog` 取得查找范围
- 角色详情页只显示资料里真有的内容：`detail` 的 `playTips` / `storytellerTips` / `commonMistakes` 只有 YAML 写了才有，不再用模板句补齐（旧页面拿到缺的字段显示「暂无资料。」），空的小节整节不出现。英文名和夜间提醒哪些能显示（作者代号、`1`、`5` 这类占位不显示）由 `frontend/scripts/role-texts.js` 判断，规则写在该文件里；和只在草稿板子里的角色相克的条目折叠显示
- 角色不再带板子名称，要用 `getRoleScriptNames` / `getScriptsForRole` 从 `state.scripts` 查
- 两份是分开请求、分开缓存的，可能来自不同的数据版本：catalog 带 `revision`（自身内容的哈希），details 带它所配的 `catalogRevision`。对不上时 `ensureFullCatalog` 重取两份；断网取不到就先用不一致的这一对（新增条目可能没有 `detail`，页面要能容忍），下次再补
- 新增 YAML 字段会自动进入 `/api/details`。前端要用 `UNSENT_ABILITY_FIELDS` 里的字段时，先把它从该列表移除（`tests/catalog-payloads.test.js` 会检查）
- 打开着的旧页面和 Service Worker 里的旧缓存会遇到新版本的服务端：**旧代码读不懂的格式改动必须换新地址**，不能改现有地址的格式。`/api/bootstrap`、`/api/encyclopedia` 就是为此保留的旧格式，也是新页面的回退
- 有编译文件的整表接口直接发文件，不解析整库（`encyclopedia-cache.js` 的 `getLibrary` 才解析，会卡住服务几百毫秒）；`/api/health` 是 Render 的健康检查，编译好的数据缺了就是 503
- 新增整表接口要同时改 `encyclopedia-cache.js` 的 `PAYLOAD_BUILDERS`、`scripts/build-library-data.js`、`build-vercel.js`、`stage-vercel.js` 和 `vercel.json`（线上由 Vercel 直接下发静态 JSON）

## 页面头部与直出

- 服务端和浏览器用同一份前端模块（Node 端用 `import()` 加载），改一处两边都变：`frontend/scripts/page-routes.js` 是**唯一的路由表**（`router.js` 按它画页面，服务端对表里没有的地址返回 404）；`page-meta.js` 是标题、简介、`canonical`、`noindex`；`catalog-details.js` 的 `buildDetailPage` 返回详情页的 `{ html, meta }`。这三个文件和它们引用的模块**在导入时和生成页面时不能碰 DOM 或 `state`**
- 新增页面：在 `PAGE_ROUTES` 加一条、在 `page-meta.js` 的 `PAGES` 写标题和简介、在 `router.js` 的 `drawRoute` 画出来。不要在页面里直接写 `document.title`（对局页除外，它的标题随屏幕变），否则切换页面后头部对不上
- 角色、板子、术语的详情页和「未找到」页由服务端带着完整内容下发，`#app` 上的 `data-server-page` 写明是哪一页；浏览器核对地址后原样保留，首屏不等任何请求、不重画（`router.js` 的 `keepServerPage`）；页面空闲后在后台补取这一条资料（`catalog-data.js` 的 `prefetchCatalogDetail`），从别的页面返回时直接用，失败不提示，404 页不取。目录页、首页和对局等页面仍由浏览器画。相克规则没有自己的页面
- 直出只读 `dist/data/catalog.json` 和 `details.json`（不读 YAML，也不解析 6 倍大的 `encyclopedia.json`）。没构建过时详情页下发空壳，由浏览器照常加载
- 草稿板子、只有草稿用到的角色、对局 / 组队 / 我的 / 公共屏幕和 404 页带 `noindex`；站点地图就是其余的百科页面和每日推理。`robots.txt` 不屏蔽带 `noindex` 的页面，爬虫要能打开才看得到
- **网址里的查询参数不能写进页面或日志**：分享、组队链接带令牌，这些页面没有 `canonical` 和 `og:url`
- 域名依次取环境变量 `SITE_ORIGIN`、Vercel 的 `VERCEL_PROJECT_PRODUCTION_URL`、Render 的 `RENDER_EXTERNAL_URL`；都没有时才用请求的 Host，这时响应一律 `no-store`（Host 可以伪造）。两处部署都对外时，给次要的那处设 `SITE_ORIGIN` 指向正式域名
- 页面一律 `no-store`，所以发布新版本后没有要清的缓存

## 离线 / Service Worker

- 所有 `.js` / `.css` / `.html` 都以 `/v/<版本>/<路径>` 下发，版本是这些文件内容的哈希（`backend/offline-manifest.js` 从 `frontend/` 扫出来，没有手写清单）。页面壳 `index.html` 由服务端把 `/styles.css`、`/scripts/main.js` 改写成当前版本地址，`no-store`；SW 缓存的那份（`/v/<版本>/index.html`）要给所有地址用，不带任何页面的头部和内容，联网时打开的页面从不进缓存；`/v/` 下的文件 `immutable`，版本不对或内容对不上清单一律 404
- `/sw.js` = 清单 + `frontend/sw.js`，`no-cache`。每个版本整体预缓存到自己的缓存里，`/v/<版本>/` 只从该版本的缓存取，所以新 SW 可以立刻接管，旧页面后加载的模块（推理 Worker）仍是旧版本。导航和整表数据接口是网络优先、3 秒超时回退缓存；`POST /api/deduction/analyze`、单条详情接口、跨域图片不经缓存
- 安装 SW 只存页面文件和 `/api/home`，**不下载资料库**。`/api/catalog`、`/api/details` 有两条路进缓存（`frontend/scripts/offline-data.js`）：页面自己加载到的立刻存一份（打开过一次对局页就能离线开局、查角色、推理）；其余的等页面空闲后低优先级补下，省流量模式（`navigator.connection.saveData`）不补，失败只等下次。已有缓存时 SW 带 `If-None-Match` 去问，没变就是 304（Vercel 的 304 不带 `X-Botc-App`，SW 只对自己发起的条件请求放行）
- 新增前端模块不需要改任何清单。**前端代码里引用自己的文件要用相对路径**（`./x.js`、`new URL("./x.js", import.meta.url)`），写成 `/scripts/...` 这样的绝对路径会跳出版本前缀，造成新旧混用
- 预加载：服务端下发页面壳时自动注入 `<link rel="modulepreload">`（入口 `scripts/main.js` 静态可达的全部模块）和 `<link rel="preload" as="style">`（`styles.css` 各层 `@import` 的样式），都指向当前版本，冷加载一轮请求就能全部发出。依赖图每次随文件变化从源码重新算（`backend/module-graph.js`），没有手写列表；只看静态 import，Worker（`new URL(..., import.meta.url)`）和 `import()` 加载的模块不算。样式仍靠 `styles.css` 的 `@import` 决定层叠顺序，预加载只是提前下载
- 按路由懒加载：路由 `/<name>` 按需加载的模块放在 `frontend/scripts/routes/<name>.js`，`router.js` 用 `import("./routes/<name>.js")`（**相对路径、字符串字面量**）加载；服务端只在 `/<name>` 的页面壳里额外预加载它的静态依赖。加载失败要给出简体中文提示（见 `router.js` 的 `renderModuleLoadError`），不能白屏。首页和百科页不加载笔记页模块（空闲时才预取），也不加载每日推理的题库和求解器
- 本地开发：`npm start` 下 SW 照常注册。改了前端文件直接普通刷新即可——导航总是先问服务器，服务器给出新版本号的页面壳，新文件走网络，不需要注销 SW 或清缓存
- 本地验证离线：先联网打开一次页面（等 SW 装好：DevTools → Application → Service workers 显示 activated），然后停掉 `npm start`（或 DevTools Network 勾 Offline）再刷新。要模拟 Render 休眠（请求挂起不返回），可以在同一端口起一个只接收不应答的 `http.createServer(() => {})`，页面应在约 3 秒后从缓存打开
- 需要彻底重置时：DevTools → Application → Storage → Clear site data
- 安装到主屏幕（PWA）：`frontend/manifest.webmanifest` 和其他页面文件一样走 `/v/<版本>/` 并预缓存（靠 `"id": "/"` 保证换地址后仍是同一个已安装应用）；图标在 `frontend/assets/icons/`，地址不带版本、SW 安装时存进资源缓存。图标由 `scripts/generate-app-icons.js` 从手写图形生成（`npm run icons:generate`），改图形后重新生成并提交，`tests/pwa-manifest.test.js` 会比对像素
- 音频（提示音）：放在 `frontend/assets/` 下任意位置（`.wav` / `.mp3` / `.ogg` / `.m4a`），和图标一样地址不带版本、SW 安装时就存进资源缓存，所以第一次离线也能响；页面里用 `/assets/...` 这样的绝对地址引用它（音频不走 `/v/<版本>/`）。新增音频不用改任何清单

## 注意事项

- 笔记存储格式变更要兼容旧数据（已有用户的 localStorage / IndexedDB 数据、旧备份文件和导入/导出功能）；本机放法的版本（`NOTES_STORAGE_FORMAT`）和对局格式的版本（`NOTES_SCHEMA_VERSION`）是两回事
- 保持手机端可用：新 UI 需要在窄屏下检查，触控目标不要太小
- 浅色 / 深色：所有颜色都是 `frontend/styles/theme.css` 里的变量（浅色一套，深色两份相同的副本：跟随系统 + 手动选择）。其他 CSS 里不要写颜色字面量（`tests/theme.test.js` 会检查，命名颜色和 `rgb()` / `hsl()` 等也算），新颜色先在 theme.css 加变量并给出深色值。例外只有在两套配色下都固定为深色的几处（首页的深色卡片、说书人隐私遮罩、已投的死人票、一个下拉箭头），按「文件 + 选择器 + 声明」登记在该测试的 `SANCTIONED_LITERALS` 里；这些深色底上的文字和按钮不要用 `--ink` / `--on-fill`（它们随配色反转）。实心色块上的文字用 `--on-fill`（金色块用 `--on-gold`），不要用 `#fff` 或 `--surface`。外观选择存在 localStorage 的 `botc-theme`，由 `<head>` 里的普通（非 module）脚本 `scripts/theme-boot.js` 在首帧前应用，切换按钮在 `scripts/theme.js`
- 开发环境在 Windows（OneDrive 目录），路径和脚本要兼顾 Windows
- 提交前运行 `npm run check`
