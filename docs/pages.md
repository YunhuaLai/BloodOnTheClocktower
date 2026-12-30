# 路由、导航、页面头部与直出

改路由、页头和导航、搜索框、页面标题、详情页直出、404、站点地图、百科页面、「我的」、隐私政策和使用条款（`backend/pages.js`、`page-routes.js`、`site-nav.js`、`site-search.js`、`page-meta.js`、`catalog-*.js`、`studio.js`、`routes/profile.js`、`profile/`、`legal-pages.js`）之前先读。

## 路由和直出

- `backend/pages.js`：按网址生成页面头部、详情页直出、404、`sitemap.xml` / `robots.txt`；`backend/site-origin.js`：站点自己的域名；`backend/data/page-catalog.js`：直出用的资料
- 服务端和浏览器用同一份前端模块（Node 端用 `import()` 加载），改一处两边都变：`frontend/scripts/page-routes.js` 是**唯一的路由表**（`router.js` 按它画页面，服务端对表里没有的地址返回 404）
- `page-meta.js` 是标题、简介、`canonical`、`noindex`
- `catalog-details.js` 的 `buildDetailPage` 返回详情页的 `{ html, meta }`。
- `site-nav.js` 说明这一页显示多少页头和导航、亮哪一项，服务端直接写进 `<body>` 的类和 `aria-current`，第一眼就对，不等脚本。网址要打开一局对局、创建对局或收到的对局时（`page-routes.js` 的 `isNotesScreen`），`#app` 里先写好返回和「正在加载资料…」（`renderPageLoading`，浏览器用同一份）；那个返回是普通链接，脚本没取到也走得出去
- 这四个文件和它们引用的模块**在导入时和生成页面时不能碰 DOM 或 `state`**
- 上面这些都不写进 Service Worker 存的那份空壳：断网时每个地址打开的都是它
- 新增页面：在 `PAGE_ROUTES` 加一条、在 `page-meta.js` 的 `PAGES` 写标题和简介、在 `router.js` 的 `drawRoute` 画出来。不要在页面里直接写 `document.title`（对局页除外，它的标题随屏幕变），否则切换页面后头部对不上
- 隐私政策（`/privacy`）和使用条款（`/terms-of-service`）的正文在 `frontend/scripts/legal-pages.js`，同样是不碰 DOM 的纯模块，服务端不管有没有资料都带着全文下发，可以收录。`/terms` 是术语目录，不是条款。改了存什么、存多久、谁看得到，要同时改正文和里面的更新日期，期限和按钮名由 `tests/legal-pages.test.js` 对照。这两个网址填在 Google 后台（见 `docs/login.md`），不要改
- 条款的每一节是一个 `<details>`，隐私政策的先收起、使用条款的先展开。编号（`#delete-account` 这样的，别处会链过来，不要改）写在正文那一块上，不写在标题上：打开这样的地址时要看到正文，浏览器和 `router.js` 的 `scrollToHash` 才知道要展开哪一节。页面上已经是这一页时（看 `data-legal`），页内链接不加载、不重画，只展开和滚动
- 角色、板子、术语的详情页和「未找到」页由服务端带着完整内容下发，`#app` 上的 `data-server-page` 写明是哪一页；浏览器核对地址后原样保留，首屏不等任何请求、不重画（`router.js` 的 `keepServerPage`）；页面空闲后在后台补取这一条资料（`catalog-data.js` 的 `prefetchCatalogDetail`），从别的页面返回时直接用，失败不提示，404 页不取。目录页、首页和对局等页面仍由浏览器画。相克规则没有自己的页面
- 直出只读 `dist/data/catalog.json` 和 `details.json`（不读 YAML，也不解析 6 倍大的 `encyclopedia.json`）。没构建过时详情页下发空壳，由浏览器照常加载
- 草稿板子、只有草稿用到的角色、对局 / 组队 / 我的 / 公共屏幕和 404 页带 `noindex`；站点地图就是其余的百科页面、每日推理、隐私政策和使用条款。`robots.txt` 不屏蔽带 `noindex` 的页面，爬虫要能打开才看得到
- **网址里的查询参数不能写进页面或日志**：分享、组队链接带令牌，这些页面没有 `canonical` 和 `og:url`
- 域名依次取环境变量 `SITE_ORIGIN`、Vercel 的 `VERCEL_PROJECT_PRODUCTION_URL`、Render 的 `RENDER_EXTERNAL_URL`；都没有时才用请求的 Host，这时响应一律 `no-store`（Host 可以伪造）。两处部署都对外时，给次要的那处设 `SITE_ORIGIN` 指向正式域名
- 页面一律 `no-store`，所以发布新版本后没有要清的缓存

## 页头和导航

- 五项：首页、百科、对局、组队、我的，写在 `index.html`。宽屏在页头里，右边是搜索框和外观；手机上（≤720px）固定在屏幕底部，页头只剩站名和外观。样式在 `base.css`
- 图标、搜索框和外观按钮在 `index.html` 里写死，和 `icons.js`、`renderSiteSearch`、`renderThemeToggle` 画的一字不差，由 `tests/site-nav.test.js`、`tests/site-search.test.mjs` 对照
- 亮哪一项看 `site-nav.js` 的 `getNavSection`。「百科」没有自己的网址，指向 `/roles`，角色、板子、术语的目录和详情页、规则（`/rules`）都算它；这四页顶上用 `renderWikiTabs` 互相切换
- 一页显示多少由 `getSiteNavOf` 定，有四种。没有页头或导航的页面要有自己的返回。新增页面时想好属于哪一种，写进 `getSiteNavOf` 和 `tests/site-nav.test.js` 的表；对局页先按网址定，画出来再由 `renderNotesPage` 设一次：要打开的那一局可能不在，落回大厅时导航要回来

  | 名字 | 手机上 | 宽屏上 | 哪些页面 |
  | --- | --- | --- | --- |
  | `all` | 页头和底部导航 | 页头 | 首页 |
  | `tabs` | 只有底部导航 | 页头 | 百科：目录页和规则最上面就是「角色 / 板子 / 术语 / 规则」，详情页最上面是返回和收藏；对局大厅：最上面是自己的标题和搜索；组队的四个标签；「我的」主页：最上面就是昵称；未找到 |
  | `wide` | 都没有 | 页头 | 上面是自己的返回：自制剧本、小队详情、创建和编辑小队、`/puzzle`、「我的」下面的几屏、隐私政策和使用条款 |
  | `none` | 都没有 | 都没有 | 对局里面、创建对局、收到的对局、`/board` |

  组队的几页是同一个地址带不同参数，是哪一页由 `page-routes.js` 的 `getTeamView` 看，服务端和页面用同一份。参数只用来决定是哪一页，不写进页面和日志

- 样式里要避开它们时用变量，不要写死数字：`--page-gutter` 是左右留白；`--sticky-top` 是页头占住的高度（手机上是 0），吸顶的东西和锚点从这里算；`--site-tabs-height` 是底部导航的高度（没有时是 0，含 `safe-area-inset-bottom`），`<body>` 已经留出这么多，贴着屏幕底部的东西要自己加上
- 底部导航在 `.topbar` 里面，`.topbar` 在手机上不能有 `filter`、`transform` 或 `z-index`，不然它会困在页头里
- 站内链接加 `data-replace`，就换掉现在这一条历史记录，不多加一条，用在同一屏换内容的地方。自己用 `pushState` 去别的页面时，状态写 `{ inside: true }`，那一页的返回才会退回来，不然它以为没有上一页

## 搜索资料

- 宽屏页头和手机首页是同一个组件（`site-search.js` 的 `renderSiteSearch`），事件都听在 `document` 上，页面重画不用重新绑定
- 点进搜索框才取目录资料（`loadBootstrapCatalog`，压缩后约 370 KB），不要改成打开页面就取
- 停下来 120 毫秒才找，所以列着的可能还是上一个词的结果。回车和上下键先用 `updateNow` 按现在的字找一遍，再用列出来的；资料没取到时回车等着（`enteredBox`），改了字、走开、换了页就作废
- 匹配规则和目录页共用 `roleMatchesSearch` / `scriptMatchesSearch` / `termMatchesSearch`，「全部 N 个角色」带着要搜的字去目录页，两边的数目才对得上
- 角色按旧名字（`formerNames`）也找得到。搜的字在旧名字里、不在现在的名字里时，两处都写一句「原名 …」（`getFormerNameNote`），不然看不懂为什么搜到他；别的页面和别的时候都不写旧名字。一样准的，现在叫这个名字的排在前面
- 要搜的字写在那个链接自己的 `#search=…` 里，在新标签页里打开也有；路由打开它时放进 `state`，不留在地址里（`takeDirectorySearch`）。不要改成点下去再改 `state`：按着 Ctrl 点时换的是另一个标签页

## 百科的页面

- 几种页面共用的排法在 `catalog-layout.js`：左边一条竖色带的分组、三列的名字（板子页和自制剧本，前面都有图标）、搜索框、返回。样式分三份：`catalog.css` 是目录和共用的，`catalog-detail.css` 是详情页，`studio.css` 是自制剧本
- 角色的名字前面都有小图标（`renderRoleIcon`，见 `docs/offline.md`）：角色目录、板子页的角色表、夜序和相克、角色页的相克、角色页和术语页的关联角色、站内搜索、自制剧本里的角色表（左边「找角色」的结果仍是文字）。三列的名字里图标在左边，不要放到上面，那样角色表长出四成；它两边的空隙是照 360 宽、四个字的名字正好一行算的
- 「角色 / 板子 / 术语 / 规则」四个标签一直吸顶，手机横着拿时除外（屏幕太矮）。目录里别的吸顶的东西从 `--below-tabs` 算起，不要直接用 `--sticky-top`；改了标签的高度，`catalog.css` 里的这个变量要一起改，由 `tests/wiki-styles.test.js` 对照。手机上搜索框也吸顶，类型和状态的筛选会滚走
- 角色目录每种类型先画 40 个（`FIRST_ROLES`），点「继续显示」一次加 60 个。带图标的行重画得慢，搜索时每打一个字都重画，加多了手机上会卡。不要用 `content-visibility` 省时间：没画过的行高是估的，返回时回不到原来的位置
- 板子目录在手机上一行一个，横幅在左边；宽屏上是卡片，横幅在上面。首页的三个板子和它同一种图、同一个比例。图上画着剧名，文字的名字也不能省：有的图上少了版本号。图怎么选、为什么是这个比例见 `docs/offline.md`
- 板子页的「角色 / 首夜 / 其他夜晚 / 介绍」是四个单选按钮，手机上靠 CSS 只显示选中的一块，宽屏全部显示。四块内容都要在服务端下发的页面里，不要改成点了再画；切换不进历史记录，返回键直接离开这一页
- 板子页的页头：有横幅的放横幅，只有剧名图的放剧名图（`has-art`，长条另加 `has-strip`），两种都没有的只有名字。图上已经画着剧名，旁边的 `<h1>` 就写小，但不能删掉：有的图上少了版本号或副标题。手机上有剧名图的（`has-title`）只放剧名图，在返回和收藏中间：名字里图上有的那一截（`.title-drawn`）只留给读屏软件和搜索引擎，版本号和冒号后面的副标题写在图下面；打印时整个名字都印。「介绍」里有封面的放封面，没有的放原来的配图。大图怎么画见 `docs/offline.md`
- 板子页的介绍取 `detail.overview`，没有就用 `text`、`description`；板子目录和首页那一行用 `text`，没有就写角色数。占位句（「这里填写…」）、只有板子名、「无」和纯标点都当作没写（`getMeaningfulText`），没写的那一节不显示；宽屏上介绍已经在页头里，没有封面、自己的配图和别的内容时，「介绍」那一块不显示（`is-empty`）
- 作者写在角色数后面，角色页的「在 N 个板子里」右边也是作者。没有作者的不显示，不写「未知」；板子目录放不下，不写作者
- 没有任何板子的角色，名字又是某个已上架角色的旧名字时，他的页面写「已换成」并链接过去（`catalog-details.js` 的 `getSuccessor`，例如 `r050` 热气球 → `r140` 气球驾驶员）。没有专门的字段，是推出来的，所以条件要严：草稿板子还在用的不算，只是同名的也不算
- 板子不显示分级（`level`），也不能按它筛选、排序和搜索，2026-12 站长定的：几乎全是「民间自定义剧本」，看不出什么。`level` 和「民间剧本」这几种标签留在资料里分清出处，接口还照发，打开着的旧页面要用
- 「看原版角色表」是图片的普通链接，没有脚本时直接打开。有脚本时是同一页的另一个地址（`#sheet`），`sheet-viewer.js` 按地址打开或收起，`router.js` 的 `renderRoute` 先看这一步，不重画页面。关闭按钮和 Esc 只把地址退回去，不要直接关对话框，不然历史记录里会多一条
- 原版角色表有的是别的版本（更早或更新），和资料里的角色对不上，所以链接上写「版本可能不同」（在新标签页或没有脚本时直接打开图片，看不到别的说明），`sheet-viewer.js` 的标题下写以板子页为准。换图或改排法时两处都要留着
- 规则（`/rules`）和目录用同一种分组，由 `catalog-indexes.js` 的 `renderRules` 画，内容、分组和先后都照 `rules.yaml`：写了 `termId` 的整行链接到那个术语；配置表的数字来自推理也在用的 `getStandardSetup`，不要另写一份。它只要首页那一份资料（`/api/home`），不等整份目录
- 角色能力里的术语只在第一次出现的地方是链接（`catalog-helpers.js` 的 `renderRichText`），认的是术语的名字和 `aliases`。哪些词不能当别名，见 `backend/data/library/TEMPLATES.md`
- 首页首屏的「登录」压在手机的页头下面，页头空着的地方不接点按（`home.css`）；往首屏顶上加东西时不要去掉
- 名字点一下在原地展开能力，它本身仍是角色页的链接。按着 Ctrl、Shift 点链接是要在新标签页或新窗口打开，不要拦（`router.js` 的 `opensElsewhere`）
- 屏幕上下被固定的几条占掉多少，写在 `html:has(.script-page)`、`html:has(.studio)` 的 `scroll-padding` 里：键盘走到的条目、刚展开的能力（`redraw-in-place.js` 的 `toggleRoleBox`）停在它们之间。改了标签、按钮或底部导航的高度要一起改，由 `tests/wiki-styles.test.js` 对照
- 打印板子页时四块内容、每个角色的能力和折叠的相克都摊开，不印导航和按钮（`catalog-detail.css` 最后的 `@media print`）。A4 纸按手机的宽度排，信纸按宽屏的，改了排法两种都打印出来看看
- 页面上的角色类型用 `getShownRoleType` / `getRoleTypeLabel`，不直接看 `role.type`：资料里有几个旅行者写的是 `traveller2`，直接比会数进去却列不出来
- 返回键、详情页的「返回」和换到另一个百科标签，都回到那一页原来的位置，选着的标签和展开的内容也还在。再点一次当前的标签，或点导航里的「百科」，就从头开始。位置在离开时记在 `router.js` 的 `places` 里，只在内存里，不写进 `history.state`。搜索的字和筛选在 `state` 里
- 手机上详情页的「返回」回到站内的上一页（`history.state.inside` 说明有上一页），没有上一页时去目录；宽屏上写着目录的名字，总是去目录
- 收藏在 localStorage 的 `botc.catalog.favorites.v1`（`role:r001`、`script:s001`），都经过 `catalog-favorites.js`。服务端不知道收没收藏，星星先是空的，由 `syncFavorites` 补上
- 自制剧本是 `/scripts#studio`，`studio.js` 用到时才加载。井号后面的服务端看不到，下发的是板子目录的空壳。已经发出去的链接（`/scripts#studio=name=…&ids=…`）和存着的版本（`clock-studio-v1`）要一直能打开，两种格式都不能改，由 `tests/studio.test.js` 检查
- 自制剧本存版本前重新读一次 `clock-studio-v1`：另一个标签页可能刚存过。读不懂的版本略过，读得懂的不能丢
- 自制剧本导出 JSON 时，靠英文标识认不回自己的角色（和别的角色撞名）写成带中文名、类型和能力的一条，其余仍是官方格式的字符串；导入按 `notes/notes-script-import.js` 的规则认

## 「我的」

- 主页和下面的几屏都在 `/profile`，用井号分：`#account`、`#friends`、`#statistics` 等。名字和标题只写在 `profile/screens.js`，标题栏、浏览器标题和导航都看它；服务端收不到井号，发出去的都是同一页
- 加一屏：在 `PROFILE_SCREENS` 加一条，在 `routes/profile.js` 的 `SCREENS` 写上画它的函数，在 `profile/home.js` 的 `ROWS` 里给它一行。每一屏的函数返回 `{ update(), close() }`
- `#account`（所有的「登录」，见 `docs/login.md`）和 `#achievements`（解锁提示的「查看」）有别的页面链过来，不能改名
- 换一屏是普通的站内链接，不要自己 `pushState`。标题栏的返回：有上一页就后退，直接打开的换成主页。离开时滚到哪里、点的是哪一行只记在内存里（`routes/profile.js` 的 `places`），返回时放回去
- 编辑资料是主页上的弹层，地址是 `#edit`，用 `renderNotesSheet` 画，关掉就是返回
- 昵称和签名，服务器要一起写。没动过的那一格，保存前先读云端现在的值再原样写回去，读不到就不存；不要拿本机记着的去写，会盖掉别的设备上改过的
- 云同步随时会叫这里重画。`update()` 里用 `profile/layout.js` 的 `setContent` 换内容：没变的不动，焦点放回同一个控件。正在填的框不要放进会跟着变的那一块；一定要放（邮箱、验证码）时，填的字先存进 `notes-cloud.js`
- 换了账号或玩家空间，整屏重画。请求回来时先看这一屏还在不在，再写进去
- 样式在 `profile.css` 和 `achievements.css`，几屏共用的类以 `me-` 开头
