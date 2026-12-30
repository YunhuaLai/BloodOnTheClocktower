# 数据接口

改 `backend/data/`、`/api/*` 或前端加载资料的方式（`catalog-data.js`、`catalog-format.js`）之前先读。

## 两份资料

- `/api/catalog`：全部角色、剧本、术语、相克规则在列表、搜索、「组队」和「我的」里要用的字段；`/api/details`：其余字段（推理要用的 `abilityData`、夜间提醒、详情页正文）。两份在浏览器里由 `catalog-format.js` 按 id 合并，等于全量数据减去没有页面读取的字段。数组按列存放并对重复值去重，格式说明在 `backend/data/catalog-payloads.js` 开头
- 角色不再带板子名称，要用 `getRoleScriptNames` / `getScriptsForRole` 从 `state.scripts` 查
- 两份是分开请求、分开缓存的，可能来自不同的数据版本：catalog 带 `revision`（自身内容的哈希），details 带它所配的 `catalogRevision`。对不上时 `ensureFullCatalog` 重取两份；断网取不到就先用不一致的这一对（新增条目可能没有 `detail`，页面要能容忍），下次再补
- 新增 YAML 字段会自动进入 `/api/details`。前端要用 `UNSENT_ABILITY_FIELDS` 里的字段时，先把它从该列表移除（`tests/catalog-payloads.test.js` 会检查）

- 板子的 `art` 写着本站存了哪几张大图：`["title", "banner", "cover", "sheet"]` 里有的那几个，按这个顺序，一张都没有就没有这个字段。地址由 id 和种类拼出来：`/assets/scripts/art/<id>-<种类>.webp`；有 `banner` 就一定有 `<id>-banner-small.webp`，有 `title` 就一定有 `<id>-title-outline.webp`。在 `/api/catalog`、`/api/home` 的 `homeScripts` 和单条接口里；旧的 `/api/encyclopedia` 是整份资料，也有；旧的 `/api/bootstrap` 里没有。旧缓存里没有这个字段，页面要当作没有图
- 角色的 `hasIcon`：本站存了他的图标（`/assets/roles/<id>.webp` 和 `small/` 里的小图标），没有的没有这个字段。只看文件在不在，和 YAML 的 `image` 写了什么无关。在 `/api/catalog` 和单条接口里（`related.roles` 里也有），旧的 `/api/encyclopedia` 里也有，`/api/details` 和旧的 `/api/bootstrap` 里没有。旧缓存里没有，页面当作没有图标
- 有横幅的板子另有 `bannerSize`：`[宽, 高]`，建资料时从图里读出来，页面靠它在图没来时占好地方、分出长条。和 `art` 在同样的接口里，旧缓存里没有
- 术语的 `englishName` 在 `/api/catalog` 里（目录和搜索框按它找），单条接口和旧的 `/api/encyclopedia` 里也有；`/api/details` 里不重复，旧的 `/api/bootstrap` 里没有。旧缓存里没有，页面就不写
- 规则（`rules`，在 `/api/home`、`/api/catalog` 和旧的两个接口里，都是整份）除了 `title`、`text`，还有 `section`、`termId`、`table`。旧缓存里没有这三个，规则页把没有 `section` 的归到「要点」；旧页面只读 `title` 和 `text`，所以每条的正文自己要说得完整

## 哪个页面加载什么

- 都在 `catalog-data.js` 里。首页和规则页只要 `/api/home`：规则、各类的数量、三个板子的几个字段（`homeScripts`），和改过名的板子（`renamedScripts`，`en` 是中文又和 `name` 不同的，首页最近的对局靠它写现在的名字）。后两样存在 `state.catalog` 里，不是 `state.scripts`
- 页头和首页的搜索框点进去才用 `loadBootstrapCatalog`
- 目录页、「组队」、「我的」用 `loadBootstrapCatalog`（只有 catalog）
- 对局页用 `ensureFullCatalog`（catalog + details）
- 每日推理页不等任何资料，展开「角色能力」时才取 catalog
- 从链接打开的详情页只请求 `/api/<类别>/<id>`，相关名称在返回的 `related` 里。没有板子的角色，`related.roles` 里还有旧名字（`formerNames`）是他的那个角色，页面靠它写「已换成」。
- 这种部分资料**不能放进 `state`**：读取存档时会按 `state.roles` 删掉不认识的自定义角色。
- 详情页用 `getDetailCatalog` 取得查找范围
- 板子页的夜序要写每个角色的说书人提醒（`firstNightReminder` / `otherNightReminder`），catalog 里没有。从链接打开时在 `related.roles` 里；从站内点进来时，`loadDetail` 把 `related.roles` 里的这两个字段补到 `state.roles` 已有的行上，只补字段、不加行；断网或网络慢时用本机存的 details（`getDeviceCatalog`）。旧缓存里没有就只显示名字

## 角色详情页显示什么

- 只显示资料里真有的内容：`detail` 的 `playTips` / `storytellerTips` / `commonMistakes` 只有 YAML 写了才有，不再用模板句补齐（旧页面拿到缺的字段显示「暂无资料。」），空的小节整节不出现。英文名和夜间提醒哪些能显示（作者代号、`1`、`5` 这类占位不显示）由 `frontend/scripts/role-texts.js` 判断，板子页的夜序也用它，规则写在该文件里；和只在草稿板子里的角色相克的条目折叠显示

## 改格式和加接口

- 打开着的旧页面和 Service Worker 里的旧缓存会遇到新版本的服务端：**旧代码读不懂的格式改动必须换新地址**，不能改现有地址的格式。`/api/bootstrap`、`/api/encyclopedia` 就是为此保留的旧格式，也是新页面的回退
- 有编译文件的整表接口直接发文件，不解析整库（`encyclopedia-cache.js` 的 `getLibrary` 才解析，会卡住服务几百毫秒）；`/api/health` 是 Render 的健康检查，编译好的数据缺了就是 503
- 新增整表接口要同时改 `encyclopedia-cache.js` 的 `PAYLOAD_BUILDERS`、`scripts/build-library-data.js`、`build-vercel.js`、`stage-vercel.js` 和 `vercel.json`（线上由 Vercel 直接下发静态 JSON）

## 推理接口的排队和限流

- `backend/deduction-queue.js` / `deduction-worker.js`：推理接口的排队、超时和工作线程（节点预算比浏览器小；队列满 503，超时 504）；`backend/rate-limit.js`：按 IP 限流（429）；`backend/shutdown.js`：收到 SIGTERM 后做完进行中的请求再退出，和保持连接的超时一样只在直接运行 `server.js` 时生效（Vercel 函数和测试只是加载它）
