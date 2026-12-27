# 页面头部与直出

改路由、页面标题、详情页直出、404、站点地图（`backend/pages.js`、`page-routes.js`、`page-meta.js`、`catalog-details.js`）之前先读。

- `backend/pages.js`：按网址生成页面头部、详情页直出、404、`sitemap.xml` / `robots.txt`；`backend/site-origin.js`：站点自己的域名；`backend/data/page-catalog.js`：直出用的资料
- 服务端和浏览器用同一份前端模块（Node 端用 `import()` 加载），改一处两边都变：`frontend/scripts/page-routes.js` 是**唯一的路由表**（`router.js` 按它画页面，服务端对表里没有的地址返回 404）
- `page-meta.js` 是标题、简介、`canonical`、`noindex`
- `catalog-details.js` 的 `buildDetailPage` 返回详情页的 `{ html, meta }`。
- 这三个文件和它们引用的模块**在导入时和生成页面时不能碰 DOM 或 `state`**
- 新增页面：在 `PAGE_ROUTES` 加一条、在 `page-meta.js` 的 `PAGES` 写标题和简介、在 `router.js` 的 `drawRoute` 画出来。不要在页面里直接写 `document.title`（对局页除外，它的标题随屏幕变），否则切换页面后头部对不上
- 隐私政策（`/privacy`）和使用条款（`/terms-of-service`）的正文在 `frontend/scripts/legal-pages.js`，同样是不碰 DOM 的纯模块，服务端不管有没有资料都带着全文下发，可以收录。`/terms` 是术语目录，不是条款。改了存什么、存多久、谁看得到，要同时改正文和里面的更新日期，期限和按钮名由 `tests/legal-pages.test.js` 对照。这两个网址填在 Google 后台（见 `docs/login.md`），不要改
- 角色、板子、术语的详情页和「未找到」页由服务端带着完整内容下发，`#app` 上的 `data-server-page` 写明是哪一页；浏览器核对地址后原样保留，首屏不等任何请求、不重画（`router.js` 的 `keepServerPage`）；页面空闲后在后台补取这一条资料（`catalog-data.js` 的 `prefetchCatalogDetail`），从别的页面返回时直接用，失败不提示，404 页不取。目录页、首页和对局等页面仍由浏览器画。相克规则没有自己的页面
- 直出只读 `dist/data/catalog.json` 和 `details.json`（不读 YAML，也不解析 6 倍大的 `encyclopedia.json`）。没构建过时详情页下发空壳，由浏览器照常加载
- 草稿板子、只有草稿用到的角色、对局 / 组队 / 我的 / 公共屏幕和 404 页带 `noindex`；站点地图就是其余的百科页面、每日推理、隐私政策和使用条款。`robots.txt` 不屏蔽带 `noindex` 的页面，爬虫要能打开才看得到
- **网址里的查询参数不能写进页面或日志**：分享、组队链接带令牌，这些页面没有 `canonical` 和 `og:url`
- 域名依次取环境变量 `SITE_ORIGIN`、Vercel 的 `VERCEL_PROJECT_PRODUCTION_URL`、Render 的 `RENDER_EXTERNAL_URL`；都没有时才用请求的 Host，这时响应一律 `no-store`（Host 可以伪造）。两处部署都对外时，给次要的那处设 `SITE_ORIGIN` 指向正式域名
- 页面一律 `no-store`，所以发布新版本后没有要清的缓存
