# 前端报错

用户浏览器里没被接住的 JS 报错，记到 Supabase 的 `client_errors` 表给站长看。前端在 `frontend/scripts/error-report.js`，数据库在 `supabase/migrations/20261229000000_client_errors.sql`。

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
- 「版本」是页面用的 `/v/<版本>/`。和网站现在的不一样，说明是旧版本报的，行号要对着当时的代码。
- 「浏览器」是第一次报这条的那个。

## 存什么

错误名、错误消息、堆栈里本站脚本的路径和行列号、应用版本、页面地址、浏览器 UA，加上次数、第一次和最近一次的时间（服务器的时间）。同一条报错（版本、页面、错误名、消息、堆栈第一行都一样）只占一行，累加次数。

## 不存什么

- 网址里 `?` 和 `#` 后面的部分，分享、房间、组队的令牌都在那里。页面地址只写页面表里有的，别的写 `not-found`；链接里的 `?`、`#` 被转义过、令牌落在路径里时也不会带出去。
- 对局内容、玩家名、本机存储里的任何东西、邮箱、账号、IP。请求不带登录身份。
- 认不出的错误消息：只留浏览器固定的那些说法（清单是 `error-report.js` 的 `MESSAGES`），里面不固定的地方只留英文的代码名字，其余写「…」；清单之外的（包括本站自己写的）整句略去，写「不认识的文字，已略去」，靠「位置」去找。JSON 解析报错会带原文，只写「JSON 解析失败」。
- 残留的可能：代码拿一个纯英文的名字去取不存在的对象的属性时，那一个词会留在消息里（`reading 'xxx'`）。中文、带空格或「-」的、超过 32 个字的都不会。

## 不会报的

- 出错的那一行不在本站脚本里的：浏览器扩展、应用内浏览器塞进来的脚本、跨域的 `Script error.`，以及没有堆栈、说不清在哪里的。
- 代码已经接住的错误，例如「加载失败」页面背后的原因。
- 推理 Worker 里的错误（自己接住并退回服务器分析）和 Service Worker 里的错误。
- 浏览器太旧、入口脚本根本读不懂或没下载到的：上报自己也没有运行。

一次打开的页面里，同一个错误只报一次，最多报五个。断网时不报，也不留着以后报。

## 限制

函数没登录也能调，所以谁都可以往里写假的。每个字段限长，全表一小时最多新增 30 行，满了直接丢弃（已有的照样累加），30 天没再出现的在下一次写入时清掉，写满也只有几十 MB。有人恶意写满时，那一小时里真的新报错会漏掉。

本机 `npm start` 时的报错也会记进来，版本和线上的对不上。

## 关掉

执行这一句，已有的记录留着。前端不用改，得到 404 就不再试。要重新打开，再执行一遍迁移：

<!-- off:client_errors -->
```sql
drop function if exists public.report_client_error(jsonb);
notify pgrst, 'reload schema';
```

连记录一起删掉：

<!-- rollback:client_errors -->
```sql
drop function if exists public.report_client_error(jsonb);
drop table if exists public.client_errors;
notify pgrst, 'reload schema';
```

## 检查

`npm run db:check` 包含 `scripts/check-client-errors.mjs`（谁能写、谁都读不到、限长、累加、每小时上限、清理、重复执行，和这一页里的语句）。前端规则在 `tests/error-report.test.js`。
