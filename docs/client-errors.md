# 前端报错

用户浏览器里的失败，记到 Supabase 的 `client_errors` 表给站长看。前端在 `frontend/scripts/error-report.js`，数据库在 `supabase/migrations/20261229000000_client_errors.sql`。

## 记哪些

- 没被接住的 JS 报错。
- 代码接住了、但用户的页面没能打开或没有结果的，在接住的地方调 `reportCaught(error)`：
  - 页面没能打开：「没能打开」「加载失败」的画面，详情页的「详细资料暂时没取到」，玩家手机上的「无法加载房间」。模块取不到、资料取不到、页面自己的代码出错都算。
  - 推理出错：Worker 出错、超时、没取到（之后退回服务器），服务器也没给出结果，或者结果画不出来。
  - Service Worker 装不上，而且说明是 `/sw.js` 坏了（取到 4xx / 5xx、类型不对、脚本运行出错）。只认 Chrome 的说法。
- 入口没跑起来：`main.js` 或它引入的某个文件取不到，或浏览器读不懂。`index.html` 里 `error-report.js` 有自己的 `<script type="module">`，排在 `main.js` 前面，所以这时它仍在运行。它本来就在预加载里，没有多一次请求，也不会报两次。

## 开发约束

- `frontend/scripts/error-report.js`：没被接住的 JS 报错，和代码接住了但用户的页面没能打开或没有结果的失败（在接住的地方调 `reportCaught(error)`，写成单独一句），发到 Supabase 的 `client_errors` 表给站长看。
- `index.html` 在 `main.js` 前面单独引入它，入口没跑起来时也在；每个页面都加载，保持小。
- **只发认得出的东西**：消息只留 `MESSAGES` 里的句式，堆栈只留本站脚本的位置，地址只留页面表里的；要多记一种消息就往 `MESSAGES` 里加，不要放宽清洗规则

## 上线

1. 前端可以先合并上线：数据库里还没有这个函数时，请求得到 404，这次打开的页面里不再尝试，用户什么也看不到。
2. 到 Supabase SQL Editor 里执行整份 `20261229000000_client_errors.sql`。它不依赖别的迁移，是一个事务，可以重复执行，随时可以执行。从这时起才开始记录，用户刷新页面后生效。
3. 确认生效，应为 true：

   <!-- ready:client_errors -->
   ```sql
   select to_regprocedure('public.report_client_error(jsonb)') is not null as ready;
   ```

## 怎么看

在 SQL Editor 里执行（也可以在 Table Editor 里直接打开 `client_errors`）：

<!-- recent:client_errors -->
```sql
select to_char(last_seen at time zone 'Asia/Shanghai', 'MM-DD HH24:MI') as "最近一次",
       times as "次数", path as "页面", name || ': ' || message as "错误", stack as "位置", agent as "浏览器", version as "版本"
from public.client_errors order by last_seen desc limit 50;
```

- 「位置」第一行是出错的地方，格式是 `文件:行:列`，对着仓库里 `frontend/` 下的同一个文件看。
- 位置里没有真正出错的地方时，写的是接住它的地方：模块取不到时浏览器不说是哪个文件，看「页面」和位置第一、二行就知道在打开什么。`scripts/main.js:0:0` 是入口没取到，可能是它自己，也可能是它引入的任何一个文件。
- 常见的几句：`Failed to fetch dynamically imported module…` 是某个页面的代码没取到；`Failed to fetch`、`Load failed`、`/api/… returned 503` 是资料没取到；`Unexpected token` 多半是浏览器太旧（看「浏览器」）；`Analysis worker …` 是推理的 Worker；`Analysis API returned …` 是退回服务器以后也失败。
- 「版本」是页面用的 `/v/<版本>/`。网站现在的版本：打开线上的 `/sw.js`，第一行开头 `"version":"…"` 里那 16 位。不一样的是旧版本（还开着的旧页面、离线缓存）或 Vercel 预览地址报的，行号要对着那时的代码。
- 「页面」和「浏览器」是第一次报这条的那个。同一个错出现在很多角色页上只占一行，页面写的是其中一个例子；板子页、术语页一样。
- 「次数」最多从 30 天前算起：每行从第一次出现起留 30 天，到期删掉，还在发生的会重新算一行。

## 存什么

错误名、错误消息、堆栈里本站脚本的路径和行列号、应用版本、页面地址、浏览器 UA，加上次数、第一次和最近一次的时间（服务器的时间）。同一条报错（版本、页面、错误名、消息、堆栈第一行都一样；所有角色页算一个页面，板子页、术语页也是）只占一行，累加次数。

## 不存什么

- 网址里 `?` 和 `#` 后面的部分，分享、房间、组队的令牌都在那里。页面地址只写页面表里有的，别的写 `not-found`；链接里的 `?`、`#` 被转义过、令牌落在路径里时也不会带出去。
- 对局内容、玩家名、本机存储里的任何东西、邮箱、账号、IP。请求不带登录身份。
- 认不出的错误消息：只留浏览器固定的那些说法（清单是 `error-report.js` 的 `MESSAGES`），里面不固定的地方只留英文的代码名字，其余写「…」；清单之外的（包括本站自己写的）整句略去，写「不认识的文字，已略去」，靠「位置」去找。JSON 解析报错会带原文，只写「JSON 解析失败」。
- 残留的可能：代码拿一个纯英文的名字去取不存在的对象的属性时，那一个词会留在消息里（`reading 'xxx'`）。留得下的只有英文字母、数字、`_`、`$`（用点连起来的最多 5 段，每段最多 32 个字符），或者四位以内的数字。中文、带空格或「-」的都不会。

清洗在前端做，数据库再核对一遍格式：版本、页面、错误名、堆栈都有固定的样子，消息里不能有网址、`#`、`<`、`>`，`?` 只能是代码里的 `?.`，对不上的整条丢弃。所以前端以后改坏了，带令牌的地址也存不进来。

## 不会报的

- 没被接住、而且出错的那一行不在本站脚本里的：浏览器扩展、应用内浏览器塞进来的脚本、跨域的 `Script error.`，以及没有堆栈、说不清在哪里的。
- 用户看不出来的：空闲时的预取、离线补存、离开以后才失败的页面、被新的一次取代的推理。
- 服务器说得清楚的限制（推理接口的 413、429、503、504）：页面上已经有中文说明，不是故障。
- 页面里按需打开的一小块没取到，例如回放、赛后结算、统计、分享管理、说书人的房间面板、临时假设：页面本身还在，点一下会有提示或者没有反应。没被接住的那些，浏览器不给位置，也记不下来。
- 浏览器不让装 Service Worker（无痕窗口、一些应用内浏览器每次打开都这样）、取 `/sw.js` 时网络断了，和 Service Worker 自己运行时的错误。
- 浏览器太旧，连 `error-report.js` 也读不懂（它用了 `?.` 和 `??`，大约是 Chrome 80、Safari 13.1 以前），或者 `error-report.js` 和它引入的两个文件没取到。要记到这些，得在每个页面里再放一段用旧语法写的普通脚本，把地址、密钥和清洗规则另抄一份，两份以后要一起改，所有人每次打开都要多跑它；换来的只是「有人用很旧的浏览器」，不值得。
- 本机和局域网里打开的页面（不是 `https:`，或者主机名是 `localhost`、`*.localhost`、`127.*`、`[::1]`），见下一节。Vercel 预览地址照常报。

一次打开的页面里，同一个错误只报一次，最多报五个。断网时不报，也不留着以后报；浏览器以为有网、其实连不上时，这一条自己也发不出去。

## 在本机试

没上线的代码每改一次就是一个新版本，会占满每小时的名额，所以本机默认不报。要试的话在那个页面的控制台里打开开关，只对这个浏览器里的这个地址有效，试完记得关：

```js
localStorage.setItem("botc-error-report-local", "1"); // 打开，会写进线上那张表
localStorage.removeItem("botc-error-report-local");   // 关掉
```

在控制台里直接 `throw` 的不算本站脚本，不会报；要让本站脚本里的函数出错。

## 限制

函数没登录也能调，所以谁都可以往里写假的（格式对得上就收）。同时：

- 每个字段限长，长度或格式不对的整条丢弃。
- 全表一小时最多新增 30 行，满了直接丢弃，已有的照样累加。有人恶意写满时，那一小时里真的新报错会漏掉。
- 每行从第一次出现起只留 30 天，重报也不延长，在下一次写入时清掉。所以最多 30 × 24 × 30 = 21600 行，每行每个字段都写到最长时连索引一共约 44 MB（在内存数据库里写满量出来的），再把每行都重报一遍、旧版本的行还没回收时是 87 MB；免费版数据库是 500 MB。

## 关掉

执行这一句，已有的记录留着。前端不用改，得到 404 就不再试。要重新打开，再执行一遍迁移：

<!-- off:client_errors -->
```sql
drop function if exists public.report_client_error(jsonb);
notify pgrst, 'reload schema';
```

只清空记录，照常接着记：

<!-- clear:client_errors -->
```sql
truncate public.client_errors;
```

函数和记录一起删掉：

<!-- rollback:client_errors -->
```sql
drop function if exists public.report_client_error(jsonb);
drop table if exists public.client_errors;
notify pgrst, 'reload schema';
```

## 检查

`npm run db:check` 包含 `scripts/check-client-errors.mjs`（谁能写、谁都读不到、长度和格式、累加、归并、每小时上限、清理、重复执行，前端发出来的都收得下，和这一页里的语句）。前端规则在 `tests/error-report.test.js`。
