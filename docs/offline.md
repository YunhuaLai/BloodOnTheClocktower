# 离线、预加载和安装到主屏幕

改 `frontend/sw.js`、`backend/offline-manifest.js`、`backend/module-graph.js`、`frontend/assets/` 或按需加载之前先读。

## 版本化地址和缓存

- `backend/offline-manifest.js`、`frontend/sw.js`、`frontend/scripts/sw-register.js`：离线支持（预缓存清单与版本号、Service Worker、注册）
- 所有 `.js` / `.css` / `.html` 都以 `/v/<版本>/<路径>` 下发，版本是这些文件内容的哈希（`backend/offline-manifest.js` 从 `frontend/` 扫出来，没有手写清单）。
- 页面壳 `index.html` 由服务端把 `/styles.css`、`/scripts/main.js` 改写成当前版本地址，`no-store`
- SW 缓存的那份（`/v/<版本>/index.html`）要给所有地址用，不带任何页面的头部和内容，联网时打开的页面从不进缓存
- `/v/` 下的文件 `immutable`，版本不对或内容对不上清单一律 404
- `/sw.js` = 清单 + `frontend/sw.js`，`no-cache`。每个版本整体预缓存到自己的缓存里，`/v/<版本>/` 只从该版本的缓存取，所以新 SW 可以立刻接管，旧页面后加载的模块（推理 Worker）仍是旧版本。导航和整表数据接口是网络优先、3 秒超时回退缓存；`POST /api/deduction/analyze`、单条详情接口、跨域图片不经缓存
- 安装 SW 只存页面文件、图标、提示音、界面用的那一片标题字体和 `/api/home`，**不下载资料库**。
- `/api/catalog`、`/api/details` 有两条路进缓存（`frontend/scripts/offline-data.js`）：页面自己加载到的立刻存一份（打开过一次对局页就能离线开局、查角色、推理）
- 其余的等页面空闲后低优先级补下，省流量模式（`navigator.connection.saveData`）不补，失败只等下次。
- 已有缓存时 SW 带 `If-None-Match` 去问，没变就是 304（Vercel 的 304 不带 `X-Botc-App`，SW 只对自己发起的条件请求放行）
- 新增前端模块不需要改任何清单。**前端代码里引用自己的文件要用相对路径**（`./x.js`、`new URL("./x.js", import.meta.url)`），写成 `/scripts/...` 这样的绝对路径会跳出版本前缀，造成新旧混用

## 预加载和按需加载

- 预加载：服务端下发页面壳时自动注入 `<link rel="modulepreload">`（入口 `scripts/main.js` 静态可达的全部模块）和 `<link rel="preload" as="style">`（`styles.css` 各层 `@import` 的样式），都指向当前版本，冷加载一轮请求就能全部发出。
- 依赖图每次随文件变化从源码重新算（`backend/module-graph.js`），没有手写列表；只看静态 import，Worker（`new URL(..., import.meta.url)`）和 `import()` 加载的模块不算。
- 样式仍靠 `styles.css` 的 `@import` 决定层叠顺序，预加载只是提前下载
- 首页另外预加载顶上的大图（`offline-manifest.js` 的 `ROUTE_PICTURES`），不然要等模块和资料都到了才开始下载；线上和字体一样由 Vercel 直接下发。换图时 `build-vercel.js` 和 `vercel.json` 一起改
- 每日推理另外预加载标题字体的 `heading-ui` 那一片（`ROUTES_WITH_FONT`）：这一页不等资料就画出标题，字体来得晚会当着人换一次。要排在模块前面，地址和 `fonts.css` 里的一字不差，不然会下载两遍
- 按路由懒加载：路由 `/<name>` 按需加载的模块放在 `frontend/scripts/routes/<name>.js`，`router.js` 用 `import("./routes/<name>.js")`（**相对路径、字符串字面量**）加载
- 服务端只在 `/<name>` 的页面壳里额外预加载它的静态依赖。
- 加载失败要给出简体中文提示（见 `router.js` 的 `renderModuleLoadError`），不能白屏。
- 首页和百科页不加载笔记页模块（空闲时才预取），也不加载每日推理的题库和求解器。目录资料也不加载，点进搜索框才取

## 安装到主屏幕和音频

- 安装到主屏幕（PWA）：`frontend/manifest.webmanifest` 和其他页面文件一样走 `/v/<版本>/` 并预缓存（靠 `"id": "/"` 保证换地址后仍是同一个已安装应用）
- 图标在 `frontend/assets/icons/`，地址不带版本、SW 安装时存进资源缓存。
- 图标由 `scripts/generate-app-icons.js` 从手写图形生成（`npm run icons:generate`），改图形后重新生成并提交，`tests/pwa-manifest.test.js` 会比对像素
- 音频（提示音）：放在 `frontend/assets/` 下任意位置（`.wav` / `.mp3` / `.ogg` / `.m4a`），和图标一样地址不带版本、SW 安装时就存进资源缓存，所以第一次离线也能响；页面里用 `/assets/...` 这样的绝对地址引用它（音频不走 `/v/<版本>/`）。新增音频不用改任何清单

## 标题字体

- 在 `frontend/assets/fonts/`，和图标一样用 `/assets/...` 的绝对地址，不带版本号。`fonts.css` 里的地址带着文件内容的哈希（`?v=`），所以可以一直缓存（`immutable`），换了内容就是新地址
- 界面用的那一片（`heading-ui.woff2`）SW 安装时就存下，第一次离线也有；其余的用到时才存，离线时没存过的退回系统的宋体。换了内容，旧的那份要自己删：新版本安装时，凡是它的样式里没写到的字体地址都删掉（`sw.js` 的 `removeOldFonts`，地址由 `offline-manifest.js` 从 CSS 里读出来）。**不要在用到时删**：还开着的旧页面用的是旧地址，会把新页面刚存的删掉。别的资源地址不变，新的直接盖住旧的
- 线上由 Vercel 直接下发（`scripts/build-vercel.js` 复制，`vercel.json` 设响应头）。字体是本站的，CSP 的 `default-src 'self'` 已经允许，不要另加 `font-src`

## 板子配图

- `frontend/scripts/script-image.js`：板子配图。最早上架的 64 个都存在本站：几个用 `frontend/assets/` 下的公用照片，其余每个一张，在 `frontend/assets/scripts/`（照片 `.jpg` 铺满，标志 `.webp` 完整显示，页面优先用它，见 `scripts/README.md` 的「图片缓存参数」），2026-12-29 起上架的和草稿还是外部图床的链接，常失效；要显示配图时用 `renderScriptImage`，没有图或打不开时换成写着板名首字的色块
- 有的图床对删掉的图回 404，内容却是一张能显示的占位图（`i.postimg.cc` 是蓝底的「image not found」），浏览器照样画出来，不会换成首字。上架前逐个看 HTTP 状态，不是 200 的把 YAML 的 `image` 写成 `''`，原网址留在 `logo`；图上写着别的板子名字的也这样处理
- 目录和板子页的配图都带 `lazy`：手机上板子页的配图在「介绍」标签里，点开才下载
- 板子目录和首页的三个板子都用 `renderScriptCardImage`：有横幅的放 `banner-small`，只有剧名图的放剧名图，两种都没有的（草稿、少数上架的、旧缓存里的资料）才放配图或首字，打不开时都换成首字。框一律是 13:5（`catalog.css` 的 `.script-card-image`），所以高矮一样，图来了也不跳；剧名图、标志和外站的图整个显示，垫 `--art-plate`
- 13:5 是照着横幅选的（2026-12-30 时 152 张，每张都看过）：长条左右各裁掉一成多，16:9 的上下各裁掉一成半，剧名都完整（只有 `s294` 唱筹量沙的「沙」右边切掉一点，认得出）；窄到 2.2:1，长条上的剧名就切掉了。改比例或加了横幅，要把每一张都看一遍，`tests/wiki-styles.test.js` 只查留下多少
- 横幅和剧名图都没有的板子取 `frontend/assets/scripts/small/` 里的同名小图（平均 13 KB，大图 60 多 KB）。加了或换了配图要跑 `npm run thumbs:generate`，`tests/script-image-files.test.js` 会查缺不缺
- 有横幅或剧名图的板子也留着小图（2026-12-28 时 61 张里有 51 张是这样，共 684 KB），因为还有这几处会去取：横幅上线前就开着的旧页面；拿到的资料里没有 `art` 的新页面（断网时用的旧缓存，和 `/api/catalog` 失败时退回的 `/api/bootstrap`）；应作者要求撤下大图的板子。取不到也只是换成首字，不会裂图。它们不进 SW 的安装，不拖慢任何页面。要删的话：等横幅上线满四周（2027-01-25 以后），`/api/bootstrap` 也不再当退路或者带上了 `art`，再把 `generate-script-thumbs.py` 和 `tests/script-image-files.test.js` 一起改成只管没有大图的板子；只删文件的话，下次生成又会补上，测试也会失败

### 剧名、横幅、封面、角色表

- 板子的大图在 `frontend/assets/scripts/art/<id>-<种类>.webp`：`title`（剧名，透明底）、`banner`（横幅）、`cover`（竖版封面）、`sheet`（竖版角色表），横幅另有一张给目录用的 `<id>-banner-small.webp`，剧名另有一张描过边的 `<id>-title-outline.webp`，给手机上的板子页用。由 `scripts/generate-script-art.py` 从原图缩小，尺寸、出处和换图的做法见 `scripts/README.md` 的「板子大图」
- 有哪几张写在板子的 `art` 里（`backend/data/image-assets.js` 的 `findScriptArt` 按文件在不在算），没有大图的板子不带这个字段；格式见 `docs/data-api.md`。页面只引用 `art` 里写着的
- 都由 `script-image.js` 画：`renderScriptBanner`（`small` 是宽 560 的那张）、`renderScriptTitleArt`、`renderScriptCover`，板子页的页头用 `renderScriptHeadArt`；有没有哪一张用 `hasScriptArt` 问，地址用 `getScriptArtUrl`
- 横幅有两种比例：16:9 和约 3.4:1 的长条（`isStripBanner`），铺满一个固定的框会裁掉长条的两头。宽高从 `bannerSize` 写进属性，图没来就占好地方。**横幅上已经画着剧名**，再叠剧名图会重复
- 横幅和剧名图带 `data-script-art`，打不开时整张拿掉，外面那层的 `has-art` 也拿掉，名字变回大标题；封面打不开时换成首字的色块
- 剧名图有深有浅，不少在深色底上看不清，垫 `--art-plate`；不垫底、直接放在页面上的，用描过边的 `title-outline`
- 板子页的页头是 `<picture>`：手机上换成 `title-outline`，宽屏还是横幅，只下载用得上的那一张。`<img>` 只有一个，class 是宽屏那张图的，手机的样式写在 `.has-title` 下面。宽窄切换时新的那张打不开，浏览器不触发 `error`，所以 `watchScriptImages` 在切换时重新设一次地址，才能退回文字的名字
- 和别的配图一样，打开过才进 SW 的资源缓存，安装时不下载。角色表一张 200 KB，不要预加载，在板子页点「看原版角色表」才下载（`sheet-viewer.js`）。线上由 Vercel 直接下发，用的是 `/assets/scripts/` 那一条规则

## 角色图标

- 角色页顶上的圆由 `script-image.js` 的 `renderRoleToken` 画：有 `hasIcon` 的显示 `/assets/roles/<id>.webp`，没有的、打不开的写名字的首字。`hasIcon` 在 `backend/data/catalog.js` 里按文件在不在算出来，见 `docs/data-api.md`；没有图标的不引用外部图床
- 列表里名字前面的由 `renderRoleIcon` 画，用 `/assets/roles/small/<id>.webp`（最长边 96，平均不到 3 KB；大的平均 12 KB，一屏几十个太重）。没有图标的、打不开的、旧缓存里没有 `hasIcon` 的，都是同样大小的圆，写名字的首字。圆的颜色从外面的 `data-type` 来，用它的地方要有
- 图标的 `alt` 是空的，名字要写在旁边。大小只有两种：角色目录 40，其余 28（`catalog.css` 的 `.role-icon`），写死在样式里，图没来也占好地方
- 都带 `loading="lazy"`；角色表、首夜、其他夜晚里是同一个地址，只下载一次，所以别处也要用小的这一张，不要混用大的
- 图标打开过才进 SW 的资源缓存，安装时不下载；线上由 Vercel 直接下发（`build-vercel.js` 和 `vercel.json`）。怎么加、怎么换见 `scripts/README.md` 的「角色图标」

## 本地开发和验证

- 本地开发：`npm start` 下 SW 照常注册。改了前端文件直接普通刷新即可——导航总是先问服务器，服务器给出新版本号的页面壳，新文件走网络，不需要注销 SW 或清缓存
- 本地验证离线：先联网打开一次页面（等 SW 装好：DevTools → Application → Service workers 显示 activated），然后停掉 `npm start`（或 DevTools Network 勾 Offline）再刷新。要模拟 Render 休眠（请求挂起不返回），可以在同一端口起一个只接收不应答的 `http.createServer(() => {})`，页面应在约 3 秒后从缓存打开
- 需要彻底重置时：DevTools → Application → Storage → Clear site data
