# CLAUDE.md

本文件每次会话都会整篇读进来，只写到处用得上的规则。某一块的细节在 `docs/`，**改哪一块，先读「专题文档」里对应的那份**。新规则也这样放：只和一块有关的写进它的文档，违反了会丢数据、泄密或弄坏旧页面的，再在「不能违反」里加一行。

## 项目概述

血染钟楼（Blood on the Clocktower）中文百科 + 对局笔记 Web 应用，主要在手机浏览器上用。功能清单见 `README.md`，每次更新了什么见 `CHANGELOG.md`。

仓库：https://github.com/YunhuaLai/BloodOnTheClocktower 。对外的站点在 Vercel（`vercel.json`），另有一份在 Render（`render.yaml`，CI 通过后才部署）。合并到 `main` 就会上线。

## 技术栈与约束

- Node.js >= 18，后端只用原生 `http` 模块，**不引入 Web 框架**
- 前端是原生 HTML/CSS/ES Module JavaScript，**没有打包工具、没有框架**，浏览器直接加载 `frontend/scripts/*.js`
- 唯一运行时依赖：`js-yaml`。新增依赖前先和我确认
- 严格 CSP（`script-src 'self'`、`style-src 'self'`）：**不要写内联 `<script>` / 内联 `style` 属性，不要引用外部 CDN 脚本或样式**；外部图片（https）允许。要按数据算出来的样式用 CSSOM（`element.style.…`）设置，`tests/inline-style.test.js` 会检查
- 后端用 CommonJS（`require`），前端用 ESM（`import`）
- 推理核心 `frontend/scripts/deduction/` 是前后端共用的唯一一份 ESM：Node 端只能用 `import()` 加载，里面不能出现 Node 专有 API 或 I/O
- UI 文案使用简体中文
- 新 UI 要在窄屏下检查（`frontend/styles/responsive.css`），触控目标不要太小
- 开发环境在 Windows（OneDrive 目录），路径和脚本要兼顾 Windows

## 常用命令

```bash
npm install
npm run build        # YAML -> dist/data/*.json（修改 YAML 后必须重新构建）
npm start            # http://localhost:3000，端口被占用会自动顺延
npm run check        # 完整检查：JS 语法、测试、数据校验、推理配置、数据库
npm test             # node --test tests
npm run check:js     # 只检查语法
npm run validate:data
npm run db:check     # 数据库检查，本机没装 pglite 时跳过，CI 里会跑
```

数据维护脚本见 `scripts/README.md`。约定：`check-*` 只读；`sync-*` 默认 dry-run，加 `--write` 才写回 YAML；`audit-*` 只出报告。先跑不带 `--write` 的版本看差异。

## 提交和 PR

- 提交前运行 `npm run check`
- 修 bug 或改笔记页逻辑时，补充对应测试
- **每个 PR 都在 `CHANGELOG.md` 补一条**：
  - 写在当天（悉尼时间）的日期下面，没有这一天就在最上面新开一节
  - 归到「新功能 / 改进 / 修复 / 资料 / 内部」之一，只改测试、文档或重构的写进「内部」
  - 一句话写清用户看到什么变了，不写实现；末尾带 PR 链接。编号开了 PR 才有，拿到后再补一次提交
  - 和别的 PR 冲突时，两边的条目都留下
- 功能有增减时，同时改 `README.md` 的「功能」一节

## 目录结构

- `backend/`：`server.js` 是 HTTP 服务、静态文件和 API 路由；`pages.js` 生成页面头部和直出；`data/` 是资料的加载与缓存
- `backend/data/library/`：**唯一主数据源**（YAML）。`scripts/` 是剧本（`s001`），`roles/` 是角色（`r001`，技能结构在 `abilityData`），另有 `jinxes/`、`meta/`、`rules.yaml`、`terms.yaml`
- `frontend/index.html`、`frontend/sw.js`：单页入口和 Service Worker
- `frontend/scripts/`：`router.js`（前端路由）、`state.js`（全局状态与常量）、`catalog-*.js`（百科页面）、`routes/`（按路由懒加载的入口）
  - `notes/` 和 `notes-state.js`：对局笔记页；`replay/`、`statistics/`：回放结算和统计
  - `deduction/`：世界线推理，入口是 `scorer.js` 的 `analyzeWorlds(game, catalog)`，代价数值集中在 `costs.js`
  - `rooms/`：多人房间；`puzzle/`：每日推理；`achievements/`：成就
- `frontend/styles/`：按页面拆分的 CSS，颜色都在 `theme.css`
- `supabase/migrations/`：数据库迁移，由我手动在 Supabase 执行
- `scripts/`：数据维护脚本，共享逻辑放 `scripts/lib/`；`tests/`：`node:test` 测试
- `dist/`、`tmp/`：构建产物和临时文件，已被 gitignore，不要手改

## 专题文档

| 改什么 | 先读 |
| --- | --- |
| 对局笔记页、说书人工具、弹层和返回键、本机存储、云同步、分享 | `docs/notes-page.md`；存储格式另见 `docs/notes-version-rollout.md` |
| 多人房间、手机端 `/board`、实时更新 | `docs/rooms.md` 的「开发约束」 |
| 登录（邮箱、Google）、删除账号 | `docs/login.md` |
| 组队大厅、好友 | `docs/teams.md` |
| 世界线推理 | `docs/deduction-redesign.md` |
| 每日推理、成就 | `docs/puzzle.md` |
| `/api/*`、资料的加载和缓存、角色详情页显示什么 | `docs/data-api.md` |
| 路由、页头和导航、搜索框、页面标题、详情页直出、404、站点地图、百科页面和自制剧本 | `docs/pages.md` |
| Service Worker、预加载、懒加载、图标、音频、板子配图 | `docs/offline.md` |
| 颜色、浅色 / 深色、标题字体 | `docs/theme.md` |
| 前端报错上报 | `docs/client-errors.md` |
| YAML 资料 | `backend/data/library/TEMPLATES.md`、`scripts/README.md` |

## 不能违反

- **旧数据**：存储格式变更要兼容已有用户的 localStorage / IndexedDB、旧备份和导入导出。对局只经 `notes-state.js` 和 `notes/notes-storage.js` 读写，不直接读写空间键
- **旧页面**：打开着的旧页面会遇到新服务端，旧代码读不懂的格式改动必须换新地址；房间的旧接口 `notes_room` 签名和行为不能改
- **云同步摘要**：`gameContentChunks` 算出来的值不能变，不然每一局都会显得改过
- **房间不泄密**：只发玩家以为的身份；谁被瞒着、谁收到过、哪些角色影响投票，都不能从手机、请求、状态或有二维码的面板上看出来；私密动作不能让房间频道响
- **令牌**：网址的查询参数不能写进页面或日志，`history.state` 里不能放对局内容、编号或令牌；报错上报只发认得出的东西，不要放宽清洗规则
- **题库**：每日推理只能在用完之前往后加题，`FIRST_DAY` 和已有的行不能改
- **弹层**：对局页一律用 `notes-sheet.js` 的 `renderNotesSheet`，不要自己 `pushState`
- **改名字的输入框**：不要在 `input` 事件里把名字写进对局，会清空夜间记录；见 `docs/notes-page.md`
- **`state` 里只放完整资料**：部分资料放进去，读取存档时会删掉不认识的自定义角色
- **前端引用自己的文件用相对路径**（`./x.js`），写成 `/scripts/...` 会跳出版本前缀，造成新旧混用；音频、图标和字体例外，用 `/assets/...`
- **直出共用的模块**（`page-routes.js`、`page-meta.js`、`site-nav.js`、`catalog-details.js` 和它们引用的）在导入和生成页面时不能碰 DOM 或 `state`
- **颜色**：只用 `theme.css` 里的变量，其他 CSS 不写颜色字面量；新颜色要给出深色值

## 角色和资料

- YAML 文件名 `id-中文名.yaml` 只为方便人工阅读，程序只依赖文件内的 `id`；原英文标识保存在 `englishName`
- 修改 YAML 后：`npm run validate:data` → `npm run build`；改了角色能力结构后，考虑跑 `ability-terms:check`、`ability-semantics:check`、`deduction:check`
- 对局里存的是角色的**名字**。给角色改名时把旧名字写进 `formerNames`（在 `/api/catalog` 里，只在按旧名字搜到他时写「原名 …」，别处不显示），不然旧对局认不出他，看不到他的记录，推理也可能不算他。不同板子的角色可以同名，同一个板子里不行
- 按名字找角色只用 `frontend/scripts/deduction/role-names.js`，**先找本局能用的角色，再找全库**：笔记页用 `notes-claims.js` 的 `findGameRole` / `isSameGameRole`，推理里用 `getClaimedRole` / `createRoleFinder`，只有一份角色名单时用 `findRoleByName` / `indexRolesByName`；不要自己写 `role.name === …`
- 角色对推理的影响（投毒、酒鬼、开局修饰、错误登记、传位、全局信息规则、红鲱鱼）写在角色 YAML 的 `abilityData.deduction.worldEffects`，不要在推理代码里按角色名或 id 写特例
- 传奇角色在夜间向导里有自己的步骤（没有玩家、只有提醒，夜序里相邻的合成一屏）：排进板子的 `nightOrder`、写好夜间提醒，还要在 `fabledIds` 里，否则分配角色后不显示

## 测试约定

- 前端模块的测试做法：把 `frontend/scripts` 复制到临时目录、写入 `{"type":"module"}` 的 `package.json`，再动态 `import`；用 `global.window` / `global.document` 的最小桩（含 `localStorage` 的 Map 实现）。新测试沿用 `tests/notes-*.test.js` 的写法，删临时目录用 `tests/fixtures/temp-directory.js`
- 推理核心的测试是 `tests/deduction-*.test.mjs`。`tests/deduction-baseline.test.mjs` 是基准对局（夹具在 `tests/fixtures/deduction/baseline-games.js`），断言真相世界的排名：改推理逻辑或 `costs.js` 的数值后必须全部通过，不要为了通过而放宽夹具的 `expect`
