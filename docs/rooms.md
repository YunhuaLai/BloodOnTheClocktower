# 多人房间上线与回滚

1. 保留数据库备份。先在测试项目应用 20261213 的 notes_rooms 迁移，再启用 Supabase Auth 的 Anonymous Sign-Ins。检查该项目其他授予 authenticated 的表和函数，确认不会向匿名用户授权。匿名玩家也受 IP 注册速率限制，按同一网络实际人数配置限流和监控。当前客户端未集成 CAPTCHA，开启强制验证会阻止认领。按项目策略清理不再使用的匿名账号。
2. 邮箱用户在说书人页点「多人房间」开房（手机上在底部或分配身份的下面，电脑上在顶栏；「更多」里也有）（未登录时先去登录，登录后回到这一局）。玩家扫码，或从首页、对局页的「加入房间」（/board）粘贴房间链接或邀请码。每个浏览器按房间单独保存匿名凭证，清除站点数据会失去私人笔记访问权。同设备共用浏览器的玩家应使用独立配置。公开链接按持有者授权，勿在公开场合转发。两名玩家分别认领，验证抢座失败、断网后恢复、说书人不能读私人笔记、关闭后链接不可用。房间 24 小时过期，过期数据由每小时一次的定时任务清除（见下文「座位」；没有 pg_cron 时在下一次建房时清除）。云同步面板可手动合并档案，同名冲突由用户选择。
3. 本地临时 PostgreSQL 验证用 NODE_PATH 指向含 @electric-sql/pglite 的 node_modules，运行 node scripts/check-notes-rooms.js。生产环境按相同顺序上线。回滚时关闭房间、禁用匿名注册、回退前端并撤销 notes_room 和 notes_profiles_sync 执行权限。保留数据、RLS 和匿名写入限制，已签发令牌仍可能有效。

通信使用现有 CSP 允许的项目 HTTPS 地址。官方 supabase-js 2.120.0 浏览器包实测 minify 232348 字节，gzip 61664 字节。房间只需最新快照，采用两秒轮询，未变化时说书人每约 16 秒发心跳。超时后重试，后台标签页可能被节流。二维码随版本缓存，离线可生成，加入和同步需要网络。首版估算 4–6 人日，含权限和断线测试。

## 开发约束

改 `frontend/scripts/rooms/`、`live-channel.js` 或房间的迁移之前先读。

- `host.js` 是说书人端（面板、同步、名单），`host-seat.js` 是在面板上点开的一个座位，`status.js` 是按钮上的状态和「打开有房间的一局就自动续上」（每个笔记页都会加载，保持小），`guest.js` / `guest-store.js` 是玩家手机上的 `/board#room-…`。
- 两端先调新函数 `notes_room_host` / `notes_room_visit`（没有就依次退到 `notes_room_play`、`notes_room_phone`、`notes_room_guest`），返回 404（迁移没执行）就在这个页面里改用旧接口 `notes_room`，**旧接口的签名和行为不能改**
- 规则和上线步骤见下面各节。
- 手机发身份：说书人端的核对和状态在 `host-letters.js`，手机上按住显示在 `guest-letters.js`；**只能发玩家以为的身份（`trueRole`），「是X」标记不能出现在请求、状态和提示里**，内容绑在认领 `claim` 上，手机端不能存到本机、遮住时不能留在页面里。
- 夜间信息同样只发说书人看到的那段文字：核对框和「发到他手机」那一行在 `host-tells.js`（向导只经 `status.js` 引用它），被瞒着的人和真有这个能力的人走一样的路，谁收到过不能出现在有二维码的面板上，每台手机上那一块要一模一样。
- **手机上「按住查看身份」「按住查看夜间信息」两块没打开时，样子、文字、大小、位置和能不能按都不看有没有内容**：结构由 `guest-letters.js` 的 `block()` 写死一次，「还没有发过」「有更新」「撤回了」这些只写在打开的卡片里，不提醒、不念出来、不移动焦点。`tests/room-letters.test.js` 和两份联调脚本逐字比对源码，联调还比对位置。
- 圆桌只有 `routes/board.js` 的 `renderBoard` 一份，公共屏幕、说书人投屏和玩家手机共用，只画 `notes/notes-board.js` 的 `projectBoard` 给的东西；手机上多传一个「我是几号」。`/board` 的样式在 `frontend/styles/board.css`，说书人的「多人房间」面板和核对框在 `frontend/styles/notes/rooms.css`。
- 手机最上面那句状态留了两行的位置（等候室三行），写什么都不挤动下面；`<h1>` 一个是「多人房间」，坐下以后换成几号。
- 手机提名和举手：说书人端在 `host-votes.js`，画在「时间线」的哪里由 `votes-state.js` 决定（每个笔记页都会加载，保持小），手机上是 `guest-votes.js`
- 手机只代替说书人记票，他按「确认」「记入」才写进对局，不自动裁决
- 记入会改掉对局里已经记着的票时必须写在画面上，提名和票只记进它自己的那一天
- **会影响投票的角色和状态不能在手机或这一块上看出来**，别人的提名和手也不能让其他手机收到的回答有任何变化。
- 实时更新：连接在 `frontend/scripts/live-channel.js`（和组队大厅共用），`push.js` 决定收到通知以后多久去看一次，说书人那边的通知、等候室和公开举手的开关在 `host-live.js`，等候室在手机上是 `guest-lobby.js`
- 通知只是「早点去看一眼」，没有它也要照旧轮询、什么都不少，新增要跟着下一次请求带回去的东西时，记得有通知时下一次可能在半分钟以后
- **私密的动作（发身份、夜间信息、提名、举手、收到、看过）一次也不能让房间频道响**，响了就一定要查得到变化，看得到的变了就一定要响，加新的表或动作要在 `scripts/check-room-push.mjs` 里数清楚（它在每次调用前后核对这一条）
- 公开举手默认关，没打开时回答里不能有别人的手，提醒每桌同一句，不看魔典。
- 玩家用座位表建自己的对局：手机上的按钮在 `guest-own.js`，建局和更新在 `own-game.js`（对局页里动态加载），对局编号 `seat-<摘要>`、小队的是 `seat-team-<场次>`，不和说书人的 `team-<场次>` 混淆，成就只算一场
- 同一桌每个人的这个编号都一样，所以别人分享来的要换新编号（`readSharedGame`），导入来的要先问是不是自己的。
- 坐着的人里谁申请了删除账号，手机和说书人的面板上各写一句（`account-leaving.js`，规则见 [login.md](login.md) 的「谁看得到」）
- 座位认领按玩家的 `id` 走，小队开局的玩家 `id` 必须是 `player-<round>-<第几位>`

## 座位

迁移 `supabase/migrations/20261224000000_room_seats.sql` 让认领跟着玩家走，并给说书人名单、释放和停止认领。

### 上线

1. 先确认前面的迁移都执行过（至少到 `20261222000000_social_limits.sql`，本迁移用到房间表和小队对局表）。
2. 在 Supabase SQL Editor 里执行整份 `20261224000000_room_seats.sql`。它是一个事务，失败不会留下一半，可以重复执行。开着的房间、认领和私人笔记都保留。请在没人开局时执行：它要短暂锁住房间表，等 5 秒锁不到（`lock timeout`）或遇到死锁（`deadlock detected`）就整份不生效，过一会儿重跑即可。
3. 确认生效：

   ```sql
   select to_regprocedure('public.notes_room_host(text,uuid,jsonb)') is not null as host_ready,
          to_regprocedure('public.notes_room_guest(text,uuid,jsonb)') is not null as guest_ready,
          exists (select 1 from pg_extension where extname = 'pg_cron') as has_cron;
   -- has_cron 为 true 时再看定时任务，应有一行、每小时第 23 分执行：
   select jobname, schedule, active from cron.job where jobname = 'notes-rooms-purge-expired';
   ```

   前两列应为 true。然后**说书人的页面和已经打开着房间的每台手机都要刷新**：执行之前就开着的页面已经记住「没有新函数」，会一直用原来的接口；手机不刷新就仍按座位号对人，说书人换座后它显示的号码和名字不会变。刷新后点「多人房间」，面板里出现座位名单就是生效了。`has_cron` 为 false 时，在 Database → Extensions 启用 pg_cron 后把迁移再执行一遍，或不时手动执行 `select public.purge_notes_rooms();`。

前端和 SQL 谁先上线都可以。SQL 没执行时，页面第一次调用新函数得到 404，就改用原来的 `notes_room`，和以前一样能开房、认领、存笔记，只是没有名单、释放、退出、换座、自动续上和小队自动入座；每个页面只试一次，执行后要逐个刷新（见上面第 3 步）才用得上。

### 行为

- 座位表带着每名玩家在对局里的标识（`players[].id`）发给服务器，只存在 `room_private` 里，任何公开读取的结果都没有它。换座、轮换、移除玩家时，认领按标识跟着走。玩家被移除时认领失效，笔记留给他自己，重新认领后带回。
- 玩家认领时带上他看到的号码、名字和座位表版本；那个座位在他打开页面之后换过人，就请他重新选。
- 释放、退出、移除后，那台手机读不到这个座位之后的任何内容。每次认领有自己的标识 `claim`，以后按座位发的内容应绑在它上面。
- 「停止认领」后不能新认领或换座，已认领的不受影响。
- 一局同一时间只有一个页面在同步：同一个浏览器里后打开的接手，先前的停下并在按钮上写明。后打开的关掉约 5 秒后，先前的自动接回来；它是崩溃的，约 35 秒后接回来（两个标签页都在后台时，浏览器一分钟才让它们跑一次，最慢两分多钟）。不想等就点「改由本页同步」。
- 换到另一台设备时，先前的页面还在发就不会自动接手，要点「改由本页同步」；另一台设备接手之后，先前的页面也不会自动抢回来，因为那边的笔记可能更新。页面上的笔记比另一个标签页旧时不能接手，要先刷新。
- 刷新后回到刚才那一局并接着同步；去百科再回来也一样。按钮上写着是否在同步、几个座位已认领。
- 小队正式成员登录着打开这一局的房间，自动坐到自己的座位，以开局时的名单为准，之前换过座也对得上。座位已被别人认领时不抢，说书人释放后自动入座。自己退出或被释放后不会自动坐回，要自己点。账号退出登录（或换成别的账号）后座位还在，手机上会写明并给出「去登录」，用原来的账号登录后自动回来。名单上只写「小队成员本人」，账号不给任何人看。
- 手机上没保存的私人笔记先存在本机，被移出、退出、断网、关房都还在框里，可以复制。同一账号的另一台设备存过别的内容时会提醒「现在保存会盖掉那边的内容」，刷新后也一样。加入页提供「回到上次的房间」，24 小时后或房间关闭后不再提供。

### 新旧页面混用

开着的旧页面和离线缓存里的旧版本继续用 `notes_room`，它的签名和行为没变，由触发器对上新的座位：

- 旧手机的认领也跟着玩家走，但它不会自己更新号码，要刷新才看到。为避免按旧画面认到别人头上，刚换过人、刚加上的座位在 45 秒内不接受旧手机认领，提示认领失败，稍后再试即可。
- 旧的说书人页面不带玩家标识，只能按名字对：名字对得上的跟着走；没填名字或重名的座位互换时看不出来，认领留在原来的号码；说不清是谁的，认领失效并请玩家重新认领。说书人刷新成新页面、第一次带上标识时更严：座位表和之前不一样的话，没填名字、重名的座位一律请玩家重新认领。新页面正在同步时，旧页面发来的旧座位表不会生效。
- 旧页面开的小队对局没有可对应的标识，成员不会自动入座，照旧手动认领。

### 检查

`npm run db:check` 包含 `scripts/check-room-seats.mjs`（内存数据库，覆盖上面的规则、旧接口、清理和下面的回滚）。`node scripts/check-room-live.mjs [截图目录]` 用 Edge 打开一个说书人页面和几台手机宽度的页面，从未执行这份迁移走到执行之后的整套流程（发身份的迁移一直不执行），含两个标签页、队员退出登录和 20 个座位的面板，约一分钟，依赖同 `docs/teams.md` 的四窗口测试。

### 回滚

在 SQL Editor 里执行下面整段即可，前端不用回退，刷新后自动改用原来的接口。房间、认领和已认领座位的笔记保留；已被释放、移除或退出的玩家留在服务器上的笔记会删除。

<!-- rollback:room_seats -->
```sql
begin;
set local lock_timeout = '5s';
lock table public.notes_rooms, public.notes_seats in access exclusive mode;
drop function if exists public.notes_room_visit(text,uuid,jsonb);
drop function if exists public.notes_room_live(text,uuid,jsonb);
drop trigger if exists board_published on public.notes_rooms;
drop trigger if exists seat_claimed on public.notes_seats;
drop trigger if exists remember_round on team_private.rounds;
drop function if exists public.notes_room_play(text,uuid,jsonb);
drop function if exists public.notes_room_floor(text,uuid,jsonb);
drop function if exists public.notes_room_tell(text,uuid,jsonb);
drop function if exists public.notes_room_setup(text,uuid,jsonb);
drop function if exists public.notes_room_send(text,uuid,jsonb);
drop function if exists public.notes_room_phone(text,uuid,jsonb);
drop function if exists public.notes_room_host(text,uuid,jsonb);
drop function if exists public.notes_room_guest(text,uuid,jsonb);
drop schema if exists room_private cascade; -- 里面的触发器函数带走各张表上的触发器
alter table public.notes_seats drop column if exists player, drop column if exists claim, drop column if exists team, drop column if exists sure;
alter table public.notes_rooms drop column if exists claims_open, drop column if exists layout, drop column if exists reseated, drop column if exists page,
  drop column if exists turn, drop column if exists beats, drop column if exists beat_at,
  drop column if exists waiting, drop column if exists hands_open;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'notes-rooms-purge-expired';
  end if;
end $$;
drop function if exists public.purge_notes_rooms();
notify pgrst, 'reload schema';
commit;
```

## 手机发身份

迁移 `supabase/migrations/20261225000000_room_letters.sql` 让说书人把身份发到已认领座位的手机上，玩家按住才显示。

### 上线

1. 先执行上面「座位」的 `20261224000000_room_seats.sql`。没执行过就直接执行这一份会报「请先执行 20261224000000_room_seats.sql（座位）……」，什么也不改。
2. 在 Supabase SQL Editor 里执行整份 `20261225000000_room_letters.sql`。同样是一个事务，可以重复执行，请在没人开局时执行，遇到 `lock timeout` 或 `deadlock detected` 过一会儿重跑。开着的房间、认领、笔记和发过的身份都保留。已经执行过下面「自己的对局和夜间信息」的 `20261226000000_room_notes_tells.sql` 时，重跑这一份以后要把那一份也再执行一遍：`notes_room_phone` 以那一份里的为准，少了它，几件事同时发生时可能互相等锁。那一节的确认语句里 `phone_ready` 看得出来。
3. 确认生效，两列都应为 true：

   ```sql
   select to_regprocedure('public.notes_room_send(text,uuid,jsonb)') is not null as send_ready,
          to_regprocedure('public.notes_room_phone(text,uuid,jsonb)') is not null as phone_ready;
   ```

   然后**说书人的页面和每台开着房间的手机都要刷新**，原因同「座位」。刷新后「多人房间」面板里、有人认领时出现「给大家发身份」就是生效了。

前端和 SQL 谁先上线都可以。两份都没执行、只执行了「座位」、两份都执行了，页面都照常：缺函数（404）时不显示发身份的入口，每个页面只试一次；断网、超时、服务器出错不当成缺函数，过一会儿再试。

### 云端存了什么

内容只在 `room_private.letters` 一张表里（另一张 `room_private.sendings` 只记每个房间发到第几次），没有任何接口能直接读它们。每次认领（`claim`）最多一条身份：角色名、类型、阵营、能力原文，加上发送、收到、看过的时间。服务器逐项重建内容，多余的字段丢掉。整本魔典、「是X」标记和真实阵营都不上传，说书人自己选了「告诉他真实阵营」时，那个阵营才作为这一条的阵营发出去。

- 只有坐在这个座位上的人（同一次认领）能读到。说书人读得到自己发过的角色名和阵营，用来看出后来有没有改过。
- 内容绑在认领上，不绑座位号：说书人换座时跟着人走；玩家退出、自己换座、被释放、被移除，房间关闭或过期，都一起删掉，别人坐下来看不到。
- 角色能力随内容一起发，手机不会再按角色去取资料，网址和访问记录里看不出是哪个角色。
- 表按「认领 + 种类 + 序号」存，以后可以放身份以外的内容；不认识的种类手机不显示，也不报告「收到了」。

### 说书人

- 「给大家发身份」列出全部已认领、还没发或改过的座位；在面板上点开一个座位，里面有「发身份 / 重发身份」「撤回」和「释放」。都要在核对框里看过几号、名字、认领方式和身份，确认后才发。看到的就是要发的；核对之后那个座位换了人，就不发给他并说明。
- 发的是「真实身份」里填的角色，也就是玩家以为的那个。给酒鬼、疯子、提线木偶、绮月这类角色加的「是X」标记不会发出去，发给他们的内容和真拿到那个角色的人一字不差。「真实身份」直接填成这类角色时拦下这一座，请改成他以为的角色，再加标记。
- 阵营按发出去的角色算。真实阵营不同只是「是X」标记带来的（绮月、提线木偶、疯子），就和别的座位一样默认发，核对框里也不提：单独问说书人的话，按默认操作发完，全桌只有被瞒着的人没收到，一问就露了。只有说书人另外改过阵营的，才默认「先不发」，由说书人选「按角色」还是「告诉他真实阵营」。旅行者的阵营也由说书人选，可以不说。选过就算处理完，不再催着重发；之后真实阵营又变了、或者以为的角色改了，才提醒「身份改过，还没重发」。当时怎么选的只记在页面里，刷新后以刷新时的魔典为准，刷新前还没处理的提醒也就没有了。
- 已认领、但默认不会发的座位（发不了的、要当面核对的、要选阵营的）排在核对框最前面，确认按钮上方写着还有几个。发完在面板上写明是几号、为什么，并滚到这句话。面板上还有给玩家扫的二维码，所以原因只写「魔典里要先处理」「还没选」「要先当面核对他的手机」，看不出他是哪类角色、阵营改没改过，具体原因只在核对框里；笔记遮着时只写还有几个。
- 认领时服务器对不上是哪位玩家的座位会标出来，默认不勾，请先当面看他的手机：没更新的旧手机（它只说几号，画面可能是换座之前的）、旧说书人页开的房间、「座位」迁移之前或这份迁移执行之前就有的认领。小队成员本人不用；玩家在更新过的页面上自己换过座位，也就清楚了。
- 没认领的不发，列出来请当面给看。
- 面板的名单上只有几号、名字和到没到（`tests/notes-story-secrets.test.js` 拿发过、收到、看过几种情况对照，名单必须一字不差）。这一座还没发、手机还没收到、已发还没看、已看、改过还没重发，写在点开的座位框和「给大家发身份」的核对框里：面板上有给玩家扫的二维码，扫的人会看到谁收到过。那个框关掉就整个从页面里拿走。
- 宽屏和横屏上面板不占满整屏，四周会露出魔典：面板和从里面点开的框的 `::backdrop` 用不透明的 `--paper`，不能用半透明的 `--backdrop`
- 没更新的旧手机一直停在「手机还没收到」，请他刷新页面，或者当面给他看。座位框里也不写角色名，也不写谁的阵营和魔典不同。
- 撤回后手机上马上看不到，但看过的收不回记忆。手机最多约 2 秒后才知道；它断着网时，要等重新连上。
- 撤回成了以后，座位框里的「撤回」留在原处变成按不动的「已撤回」：拿掉的话「释放」会移到手指下。
- 座位框开着时他退出、换座，框自己关掉，面板上只说「认领已经变了」，焦点回到名单。旁边有二维码，所以不写是几号，也不写他收没收到、看没看过。
- 每次发送、撤回带一个越来越大的序号。网络慢，先前那次晚到了，不会盖掉后来发的，也不会让撤回了的又出现；没有写进去时页面会说明。撤回和发送一样，只能在正在同步的页面上做。
- 正在发的时候「取消」不能用；浏览器自己把核对框关了（连按两次 Esc、安卓的返回），框里的内容马上清掉，结果写在面板上。登录过期、退出或换了账号时收起面板，弹出提示要重新登录。
- 笔记遮挡或「隐藏私密信息」时，这些状态、按钮和核对框都收起来；开着的座位框里，上次撤回的结果换成只说撤回了，不留「他已经看过了」。在别的标签页里遮的也一样。同步在另一个页面，或本页的笔记不是最新的，也不能发。

### 玩家

- 每台坐下的手机都有「按住查看身份」这一块（执行过迁移就有，不看有没有内容）。送到了、看过了、改发了、撤回了，它都不变，也不提醒：旁边的人看不出谁收到过，所以要说书人开口请大家看。
- 按住按钮才显示，松开、切到后台、锁屏、失去焦点就遮住。用键盘可以按住空格或回车；读屏软件或不方便按住时用「点一下显示」，再点一下、或过 30 秒遮住。内容盖在圆桌上面，固定一样高，不挤动页面；页面往下滑过、上面不够高时开在下面，横着拿的手机上下都不够高时，页面滑出缺的那一点，整张看得到。开在哪边、滑不滑只看按钮在哪里、屏幕多高，不看内容。
- 还没发过、说书人撤回了、断线还没重新取到，都写在打开的那一层里。第一次真正看到时说书人那边变成「已看」；手机收到过一份以后又改发的，打开时先写「身份有更新，请再看一次」。
- 按着的时候送到，或者按着时刚重新连上，就地换成内容。点开以后手机可能已经放在桌上，没显示过的内容不会自己出现：开着时送到的，画面不变、不提示、不算看过，等他再点一次（或按住）；点开着「正在重新连接」时连上了，就自己遮住，每台手机都这样，不看有没有内容。切到后台（忘掉内容）之前发出的请求，回答晚到时，不管是核对、举手还是保存笔记的，身份和夜间信息都不采用，座位和投票照用：那个请求写着「手上已有」，服务器没有再给内容，用了的话，有没有内容的手机表现就不一样。作废以后马上再问一次，不等下一轮（`guest.js` 的 `isBehind()`，只看切走过没有，每台手机一样快）。正看着时撤回或改发，马上遮住。
- 内容只在页面的内存里，不写进本机存储、网址、日志，离线缓存也不存；遮住时页面里没有这些字；切到后台连内存里的也丢掉，回来时重新取，所以断着网回来时看不了，要连上才行。

### 检查

`npm run db:check` 包含 `scripts/check-room-letters.mjs`（谁能发、谁能看、和释放、换座、重认交错、重发、撤回、晚到的旧请求、清理、重复执行、回滚）；后面带另一份迁移文件时用它代替，可以确认改坏权限之后会失败。`node scripts/check-room-letters-live.mjs [截图目录]` 用 Edge 打开一个说书人页面和五台手机宽度的页面走一遍，约一分钟。前端规则在 `tests/room-letters.test.js`。

### 回滚

在没人开局时，到 SQL Editor 里执行下面整段即可，前端不用回退，刷新后入口自己收起来。它是一个事务，报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。发过的身份会删除，房间、认领和笔记保留。要连「座位」一起回滚时，直接执行「座位」那一段，它把这里的也一起去掉。

<!-- rollback:room_letters -->
```sql
begin;
set local lock_timeout = '5s';
lock table public.notes_rooms, public.notes_seats in access exclusive mode;
-- 「实时更新和等候室」那一份。各张表上的触发器跟着函数一起没有。
drop function if exists public.notes_room_visit(text,uuid,jsonb);
drop function if exists public.notes_room_live(text,uuid,jsonb);
drop function if exists room_private.live_changed() cascade;
drop function if exists room_private.live_started() cascade;
drop function if exists room_private.is_first_night(jsonb);
drop function if exists room_private.ring(uuid,text[]);
drop function if exists room_private.line(uuid,text);
drop function if exists room_private.floor_shown(jsonb,jsonb);
drop table if exists room_private.line_key;
drop function if exists room_private.push_on();
alter table public.notes_rooms drop column if exists waiting, drop column if exists hands_open;
drop function if exists public.notes_room_play(text,uuid,jsonb);
drop function if exists public.notes_room_floor(text,uuid,jsonb);
drop function if exists room_private.is_today(jsonb,int);
drop function if exists room_private.player_ids(jsonb);
drop function if exists room_private.seats_of(uuid,jsonb);
drop table if exists room_private.hands, room_private.ballots, room_private.calls, room_private.floors;
drop function if exists public.notes_room_tell(text,uuid,jsonb);
drop function if exists public.notes_room_setup(text,uuid,jsonb);
drop function if exists room_private.setup_content(jsonb);
drop function if exists room_private.role_ids(jsonb,int);
drop function if exists room_private.tell_letter(jsonb);
drop table if exists room_private.setups;
drop function if exists public.notes_room_send(text,uuid,jsonb);
drop function if exists public.notes_room_phone(text,uuid,jsonb);
drop trigger if exists claim_checked on public.notes_seats;
drop trigger if exists page_changed on public.notes_rooms;
drop function if exists room_private.claim_checked();
drop function if exists room_private.page_changed();
drop function if exists room_private.role_letter(jsonb);
drop function if exists room_private.take_turn(uuid,text,bigint);
drop table if exists room_private.letters, room_private.sendings;
alter table public.notes_seats drop column if exists sure;
-- 圆桌上的字段改回「座位」那一份里的样子。
create or replace function room_private.public_board(snapshot jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('day',(snapshot->>'day')::boolean,'number',(snapshot->>'number')::int,
    'highest',(snapshot->>'highest')::int,'threshold',(snapshot->>'threshold')::int,
    'end',(snapshot->>'end')::bigint,'left',(snapshot->>'left')::bigint,
    'nomination',case when snapshot->'nomination'->>'to' is not null then
      jsonb_build_object('from',(snapshot#>>'{nomination,from}')::int,'to',(snapshot#>>'{nomination,to}')::int,
        'votes',(snapshot#>>'{nomination,votes}')::int) end,
    'players',(select jsonb_agg(jsonb_build_object('seat',(p->>'seat')::int,'name',left(p->>'name',80),
      'dead',(p->>'dead')::boolean,'vote',(p->>'vote')::boolean)) from jsonb_array_elements(snapshot->'players') p));
$$;
notify pgrst, 'reload schema';
commit;
```

## 自己的对局和夜间信息

迁移 `supabase/migrations/20261226000000_room_notes_tells.sql` 加两件事：玩家坐下以后，用房间里的座位表一键建一局自己的笔记；说书人在夜间向导里，把「实际告知」的那段话发到玩家手机上。两件都可以不用，不用时和以前一样。

### 上线

1. 先确认执行过 `20261224000000_room_seats.sql`（上面的「座位」）和 `20261225000000_room_letters.sql`（上面的「手机发身份」）。少了哪一份，这一份会报错说明，什么也不改。
2. 在没人开局时，到 Supabase SQL Editor 里执行整份 `20261226000000_room_notes_tells.sql`。它是一个事务，可以重复执行，开着的房间、认领、笔记和发过的身份都保留。报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。
3. 确认生效，三列都应为 true：

   ```sql
   select to_regprocedure('public.notes_room_setup(text,uuid,jsonb)') is not null as setup_ready,
          to_regprocedure('public.notes_room_tell(text,uuid,jsonb)') is not null as tell_ready,
          coalesce(pg_get_functiondef(to_regprocedure('public.notes_room_phone(text,uuid,jsonb)')) like '%notes_room_tell%', false) as phone_ready;
   ```

   只有 `phone_ready` 是 false，说明后来又跑过 `20261225000000_room_letters.sql`，手机用的函数退回了旧版：把这一份再执行一遍。

   然后**说书人的页面和每台开着房间的手机都要刷新**，原因同「座位」。刷新后，坐下的手机上出现「夜间信息」和「建我的对局」（说书人的页面也刷新过、发过一次座位表之后才有），说书人的「多人房间」面板里出现「夜间信息」，就是生效了。

前端和 SQL 谁先上线都可以。三份都没执行、只执行了第一份、执行了前两份、全部执行，页面都照常：缺函数（404）时不显示这些入口，每个页面只试一次；断网、超时、服务器出错不当成缺函数，过一会儿再试，也不影响圆桌同步。

### 云端存了什么

- 座位表 `room_private.setups`，每个房间一份：说书人那一局的标识、剧本、场上的传奇角色、旅行者的角色（本来就是公开的）和普通玩家人数。别人的身份不上传。座位和名字不另存，玩家读的时候用现在的圆桌。只有坐着的人读得到；读到的是对局标识算出来的摘要，不是原来的标识。小队对局除外：给的是场次编号，补位坐下的人不在小队里也拿得到，它只用来认出是同一局，不是口令，打不开小队和说书人的对局。
- 旅行者只发公开的那个角色：「真实身份」被改成别的（学徒得到了爪牙的能力）时，发的是他自称的旅行者角色，都不是就空着。
- 自选的角色几乎就是在场角色时（不多于普通玩家人数加 5 个），名单不上传，只说有这么个剧本。
- 夜间信息和身份放在同一张表 `room_private.letters` 里，种类是 `tell`：第几夜、那段文字，加上发送、收到、看过的时间。哪一步、哪个角色、有没有中毒醉酒都不上传；每一步的编号是随机的。一条最多 300 字，每次认领最多 30 条。只有本人读得到正文，说书人那边只有收到、看过没有。
- 和身份一样绑在认领上：换座时跟着人走，退出、自己换座、被释放、关房或过期都一起删掉，别人坐下来看不到。

### 建我的对局

- 手机上点「建我的对局」，核对剧本、人数、自己几号、存到哪里，确认后在 `/notes` 建好并打开。座位、名字、旅行者和剧本都填好。登录着账号就存进账号，没登录存在这个浏览器里；坐下用的匿名身份和账号、云同步都没有关系。正在这个浏览器里主持这间房时不建。
- 核对框不用按住就看得到，所以**收过身份和没收过的手机要一字不差**：每台手机上都有同一个勾选框，默认勾着，下面写着每台都有；刚从后台回来、身份还在重新连接时，勾着的都要等一下。手上没有身份（没发过、还没看、撤回了）的，建好以后才在对局页里说一声，之后看过了再点「打开我的对局」会问要不要填。
- 说书人发来的身份看过之后才能一起填上，可以不填。善良的镇民、外来者和旅行者填成自己的自称身份；邪恶的身份不能填成自称（那是对大家说的话，推理也按它算），写在自己座位的补充信息里，也不标成「坏」。两种都直接看得见，补充信息写在列表里自称下面那一行，所以核对框里提醒留意旁边的人，不想写就去掉勾。身份经页面内存传过去，不进网址。
- 再点一次就打开已经建的那一局，不会重复建；删掉了会先问要不要重建，重建的是新的一局，不会和账号里删过的那一局冲突。说书人换座、改名、加了旅行者以后，按钮变成「座位有调整，更新我的对局」：列出哪里不一样，点了「更新」才改，记过的内容跟着人走，可以撤销。旅行者离场只提醒，不替玩家移走。座位表没有变、玩家自己有意记得不一样的，问过一次选了「先不改」就不再问。
- 换了一次认领（先认错了座位），收到的是另一个身份，更新时会重新问；原来那个座位上写过的「我的身份」留着，提醒玩家自己删。
- 同一间房里每个人的这一局编号都一样。所以别人分享过来的一律存成另一局，不会问要不要「更新本机这一局」；从备份文件导入的，打开前会先问里面的「自己」是不是现在这个人，不是就另建。
- 对局页的「更多」里有「回到房间」。标题只写剧本和日期，不写几号，换座后不会过时。
- 名单没发过来，或者这台设备不认识说书人用的剧本、自定义的角色时，会说明缺了什么，按「不限剧本」、空的角色列表或去掉那些角色来建，不会换成名字相近的另一个板子。
- 小队的对局，编号是 `seat-team-<场次>`，从小队详情也打得开。说书人那一局是 `team-<场次>`，两局分开记录，同一个账号两样都有时，成就只算一场。不是小队的房间，同一个账号既主持又当玩家时会先问一次；都建了，就按两局算。
- 这一局建好以后就是普通的玩家对局，房间关了也还在。

### 发到他手机

- 夜间向导里「大字展示」下面的「发到他手机」，有人认领、正由这个页面同步、笔记没遮着时才有。先在核对框里看过发什么、发给谁，确认才发；发出去的就是那段文字和「第几夜」。
- 默认选这一步的玩家本人；爪牙信息、恶魔信息选该叫醒的那几位。可能是给别人看的（「真实行动」、能力写着恶魔会知道他、夜间提醒还要叫醒、告知别人（如巡山人、守夜人、告密者，按提醒的措辞认，`tests/room-tells-roles.test.js` 用真实资料核对）、爪牙恶魔信息要由说书人裁定或确认后魔典改过）不替说书人选，没选人就按不了确认，不会悄悄发错人。其他步骤要给别人看时，在核对框里展开「发给别人」来选。
- 读名单时说书人已经走到下一步，或者正举着「大字展示」给别人看，核对框就不再弹出来，那一步写着请再点一次。
- 被瞒着的人（酒鬼、疯子、提线木偶……）「装样子」的那一步，和真有这个能力的人走一样的路：一样先选好，一样的说法，核对框里不多一句。多一句，说书人就可能单单漏发他一个。
- 只有说书人手写或手改过的话里有「中毒」「醉酒」，或收的人自己不知道的真实角色时，核对框里要多勾一下才能发；自动带出来的不问。
- 认领时对不上是哪位玩家、又没发过身份的，默认不选，请先当面看他的手机。没认领的列出来请当面给看。没选的、没发成的、满 30 条的，那一步下面写明是几号。
- 那一步下面写着每一位的情况：手机还没收到、已收到还没看、已看、没等到回答所以不确定是哪一版、发出后改过还没重发、已认领还没发、已经不在他手机上了（退出、换座或被释放）。都是按现在的名单和魔典推出来的，刷新、走开再回来也还在。再发是换掉那一条，不会多出一条。
- 魔典改过、现在不该看到这一步的人（比如重新分配了身份），手机上还是之前那段：那一步写明是几号，可以只撤回他们的。上一副牌里已经没有的步骤，在「夜间信息」里按座位撤回。
- 「撤回」撤这一步的；「多人房间」面板里的「夜间信息」按座位列出几条、看过几条，可以整座撤回。面板旁边有给玩家扫的二维码，所以面板上只有这一个每桌都一样的按钮。看过的收不回记忆。
- 哪一步发过什么，记在说书人这个浏览器里（`notes-room-tells:<邀请码>`），不写进对局：撤销不会让它忘掉已经发出去的，导出和分享也不会带上。换一台设备接着主持时，那一步下面不写发过没有，「夜间信息」里的条数仍然准。
- 白天的告知（如博学者）这一版没有入口，服务器已经留了「第几天」的字段。

### 手机上的夜间信息

- 每台坐下的手机都有「夜间信息」这一块（执行过迁移就有，不看有没有内容），有没有内容、有没有新的都看不出来，也不提醒：谁在夜里收到了东西也是秘密。所以要说书人开口请大家看，最好天亮后请所有人一起看，夜里手机的亮光本身就会露馅。
- 按住才显示，规则和身份一样（松开、切到后台、锁屏就遮住，不存到本机）。最新的在上面，写着第几夜。真的显示出来的才算看过；刚切回来还在重新连接时先不显示，也不算。按着时多了、少了几条就地换；点开着的只去掉撤回的，新来的等他再点一次，写着的全换掉了就遮住。
- 这一块不管有没有内容、长短都一样高，打开的那一层也是。按住时手指占着按钮，没法滑动，一屏放不下的（360 宽时超过九行）要用「点一下显示」再上下滑，停下来 30 秒后自己遮住；这句说明每台手机上都写着。
- 房间关了就看不到了，要留着的请自己记进「我的对局」；不会自动抄过去。

### 检查

`npm run db:check` 包含 `scripts/check-room-tells.mjs`（谁能写、谁能看、和换座、释放、撤回、晚到的旧请求、条数和长度、清理、重复执行、缺前一份、回滚）；后面带另一份迁移文件时用它代替，可以确认改坏权限之后会失败。`node scripts/check-room-tells-live.mjs [截图目录]` 用 Edge 从一份迁移也没执行走到全部执行，约两分钟。前端规则在 `tests/room-tells.test.js`、`tests/room-tells-roles.test.js`（真实角色资料：哪些话是给别人看的，被瞒着的角色逐个和真的比对）和 `tests/room-own-game.test.js`。

### 回滚

在没人开局时，到 SQL Editor 里执行下面整段即可，前端不用回退，刷新后入口自己收起来。它是一个事务，报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。发过的夜间信息会删除，房间、认领、笔记和发过的身份保留；玩家已经建好的对局在他自己的笔记里，不受影响。`notes_room_phone` 留着这份迁移里的版本，用法不变，只多一步加锁，回答里多的那一项会变成「没有这个功能」；想连它也还原，再执行一遍 `20261225000000_room_letters.sql`。要连「手机发身份」或「座位」一起回滚时，直接执行它们的那一段，都会把这里的也一起去掉。

<!-- rollback:room_notes_tells -->
```sql
begin;
set local lock_timeout = '5s';
lock table public.notes_rooms, public.notes_seats in access exclusive mode;
-- 「实时更新和等候室」那一份。各张表上的触发器跟着函数一起没有。
drop function if exists public.notes_room_visit(text,uuid,jsonb);
drop function if exists public.notes_room_live(text,uuid,jsonb);
drop function if exists room_private.live_changed() cascade;
drop function if exists room_private.live_started() cascade;
drop function if exists room_private.is_first_night(jsonb);
drop function if exists room_private.ring(uuid,text[]);
drop function if exists room_private.line(uuid,text);
drop function if exists room_private.floor_shown(jsonb,jsonb);
drop table if exists room_private.line_key;
drop function if exists room_private.push_on();
alter table public.notes_rooms drop column if exists waiting, drop column if exists hands_open;
drop function if exists public.notes_room_tell(text,uuid,jsonb);
drop function if exists public.notes_room_setup(text,uuid,jsonb);
drop function if exists room_private.setup_content(jsonb);
drop function if exists room_private.role_ids(jsonb,int);
drop function if exists room_private.tell_letter(jsonb);
drop table if exists room_private.setups;
delete from room_private.letters where kind = 'tell';
delete from room_private.sendings where kind in ('tell','setup','live');
notify pgrst, 'reload schema';
commit;
```

## 手机提名和举手

迁移 `supabase/migrations/20261227000000_room_votes.sql` 让坐下的玩家白天用手机提名和举手，说书人确认、核对过才写进对局。手机只代替说书人记票：不判断谁能提名、票算不算数，不自动处决，说书人随时能改，也可以一直不开。

### 上线

1. 先确认执行过前三份：`20261224000000_room_seats.sql`（座位）、`20261225000000_room_letters.sql`（手机发身份）、`20261226000000_room_notes_tells.sql`（自己的对局和夜间信息）。少了哪一份，这一份会报错说明，什么也不改。
2. 在没人开局时，到 Supabase SQL Editor 里执行整份 `20261227000000_room_votes.sql`。它是一个事务，可以重复执行，开着的房间、认领、笔记、发过的身份和夜间信息都保留。报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。
3. 确认生效，三列都应为 true：

   ```sql
   select to_regprocedure('public.notes_room_floor(text,uuid,jsonb)') is not null as floor_ready,
          to_regprocedure('public.notes_room_play(text,uuid,jsonb)') is not null as play_ready,
          coalesce(pg_get_functiondef(to_regprocedure('room_private.public_board(jsonb)')) like '%today%', false) as board_ready;
   ```

   只有 `board_ready` 是 false，就是之后又单独重跑过「座位」那一份：再执行一次这一份就好。

   然后**说书人的页面和每台开着房间的手机都要刷新**，原因同「座位」。刷新后，白天的「时间线」里「新增提名」下面出现「开放手机提名」（至少有一个座位认领了才有），就是生效了。

前三份里的函数只改 `room_private.public_board` 一处：圆桌多留一项 `today`（见下），没有这一项时结果和原来一字不差。前三份的确认语句不变，重跑也不影响提名和举手；只有单独重跑「座位」那一份会去掉 `today`，当天刚上处决台的人手机上又会写「你已死亡」，再执行一次这一份就好。前端和 SQL 谁先上线都可以：只执行了前面几份时，缺函数（404）就不显示这些入口，每个页面只试一次；断网、超时、服务器出错不当成缺函数，过一会儿再试，也不影响圆桌同步。

### 云端存了什么

- `room_private.floors`：今天开没开放，和今天谁提过名、谁被提名过、谁是旅行者。都是大家在桌上看得到的。
- `room_private.calls`：手机发来的提名和说书人答复了没有。`room_private.ballots`：每次举手是哪条提名、进行到哪一步（`open`、`locked`、`done`、`cancelled`）、锁定那一刻的手。`room_private.hands`：每次认领在这次举手里举没举。
- 角色、中毒醉酒、票数算几票都不上传，说书人手动改的那几票也不上传。
- 提名和手都绑在「这一次认领」上，读的时候和现在的座位对：说书人换座时跟着人走；退出、自己换座、被释放、别人重新坐下，之前的都不算，不会算到别人头上。手机发提名和举手时写明自己是哪一次认领，换座前按的、路上耽搁晚到了的，不认。
- 按了举手又马上放下（或反过来），前一次还在路上、后一次先到：算他最后按的，前一次再到也不算。
- 手机上只看得到自己的提名和自己的手，和这次表决的是谁提名谁。别人提名、收回、举手、放下、说书人答复了别人，其他手机和没认领的人收到的回答一个字也不变，举了几人也不写。锁定后的结果由说书人记入后，照旧在公共圆桌上公开。
- 圆桌上当天处决或流放的人多一项 `today`：圆桌写死亡，但这一天他还照活人提名和投票，说书人核对时的那一格也这么算。大家都看着他上的处决台；别的死法（夜里死的、白天被技能杀的）不带，入夜以后谁都不带。
- 房间关闭或过期时一起删掉。

### 说书人

- 白天的「时间线」里，「新增提名」下面点「开放手机提名」。每天要重新开放，不开就什么都和以前一样。开放以后想停随时点「停止」；停了以后手机举手仍然可以用，两件事互不影响。入夜就停止，误点了入夜再撤销回白天也要重新开放；入夜前等着确认的提名还在，照样可以确认。
- 手机发来的提名列在下面，点「确认」才记进对局，点「不采用」会告诉那一位。提名人已死亡、今天提过、对方今天被提名过，只写一句提醒，不拦。流放旅行者不受这些限制，所以不提醒。
- 选好被提名人的提名里有「手机举手」。开始以后，座位从被提名人的下一位起顺时针排，被提名人最后。每一格写着举没举，**没用手机的写明要看桌上**，举了手的点一下就行。点任何一格都能改成说书人看到的样子，以他改的为准。
- 「锁定」以后手机改不动了，核对过再按「记入」，这时才写进对局，和手动记的票完全一样，一次撤销全退回，之后也能照常改。锁定前几秒刚改过的标「刚改过」。死人票已经用在别处的先不算，要算就点一下。
- **对局里已经记着的票不会被悄悄盖掉**。用过手机的以手机为准，没用手机的沿用已经记着的（写「原来有票」），说书人点过的最优先；记入会改掉已经记着的票时，写明原来是几票、哪几号，记入后变成几票、去掉谁加上谁。重新举手、换标签页、换设备接手都一样。按下「记入」时票和画着的已经不一样了（另一台设备刚改过），就先不记，请他再核对一次。
- 一次只能有一次举手。改了被提名人、删掉或撤销掉那条提名、入夜，举手自动取消，手机上收起来，这一块写明为什么取消。只是回看以前的阶段不取消，也不停手机提名，写「第 N 天：……请回到那一天处理」；提名和票只记在它自己的那一天，断网过夜后，昨天没确认的提名不会出现在今天。入夜按钮上面会提醒还有没处理的。
- 票数门槛、上处决台、处决结果都还是原来的算法。票数特殊的角色（管家、窃贼、官僚……）由说书人自己处理，页面上和手机上都不提：这一块常当着玩家的面看，说明白了就等于告诉大家场上有谁。
- 断网时可以「改为手动记」，照最后看到的样子接着点，记进对局，连上以后自动告诉服务器。还没记入就又连上了，手机马上锁定，票不会在说书人眼前变；手机上最后和他核对的不一样时写出是哪几号，要不要改由他点。刷新页面、换到另一个标签页同步，都接着用正在进行的那一次；手动改过哪几票只留在原来的标签页里，别的页面接手、或者换到过别的页面再换回来时，会请说书人再核对一次。
- 云同步合并、导入备份、从云端恢复删掉的对局时，正在进行的举手认的是对局编号和提名编号：合并以后那条提名还在就接着用，不在了就取消并写明；备份和「两份都留」多出来的那一局编号不同，不会接到这次举手。
- 夜里不能开放。刚天亮时圆桌要一两秒才更新到今天，点了会自己等到更新后再开。

### 手机

- 说书人开放以后，屏幕最下面出现一条：选人、「提名」。送到了写「等说书人确认」，可以「收回提名」。没采用的写明可以重新提。没坐下的手机没有这一条。
- 举手开始时换成一个大按钮「举手」，按一下举，再按一下放下，锁定之前都能改；流放写「举手支持流放」。按下去马上显示，没送到就一直试。连着两次没送到就写「请当面举手」。锁定时还没送到的，写明没赶上、请当面告诉说书人；已经记入了、问不到最后那一下有没有送到的，写请当面核对。
- 死人举手前写明会用掉死人票，圆桌上已经没有票的写明先问说书人，都不拦。当天刚上处决台或被流放的还照活人算，不写这些。每个座位的说法都一样，和是什么角色、有没有被瞒着无关。
- 按钮原地换成别的时，三分之一秒内的点击不算，免得正要按「提名」时按到「举手」。
- 手机锁屏或切到后台时不会响，回来马上更新。所以开始举手时，说书人还是要开口说一声。
- 圆桌下面写着「举手中」（锁定后是「正在核对」），不写几票。投在电视上的公共圆桌是说书人本机直接画的，举手时写的是 0 票，记入以后才变。

### 检查

`npm run db:check` 包含 `scripts/check-room-votes.mjs`（谁能提、谁能举、谁能看，别的手机的回答逐字不变，换座、释放之后的旧票，晚到的旧请求，锁定、过期、别的房间、次数上限、清理、重复执行、缺前一份、回滚）；后面带另一份迁移文件时用它代替，可以确认改坏权限之后会失败。`node scripts/check-room-votes-live.mjs [截图目录]` 用 Edge 从一份迁移也没执行走到全部执行，再走完一个白天，然后走容易记错的情形：换标签页、断网记入后关掉、晚到的旧举手、改为手动记以后又连上、回看以前的白天、断网过夜、两台设备经云同步合并、导入备份、删掉再从云端恢复，约三分半钟。前端规则在 `tests/room-votes.test.js`。

### 回滚

在没人开局时，到 SQL Editor 里执行下面整段即可，前端不用回退，刷新后入口自己收起来。它是一个事务，报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。还没确认的手机提名和正在进行的举手会删除；已经记进对局的提名和票在说书人的笔记里，不受影响。前三份都不用重跑。要连「座位」或「手机发身份」一起回滚时，直接执行它们的那一段，都会把这里的也一起去掉；只回滚「自己的对局和夜间信息」时，这里照常能用。

<!-- rollback:room_votes -->
```sql
begin;
set local lock_timeout = '5s';
lock table public.notes_rooms, public.notes_seats in access exclusive mode;
-- 「实时更新和等候室」那一份。各张表上的触发器跟着函数一起没有。
drop function if exists public.notes_room_visit(text,uuid,jsonb);
drop function if exists public.notes_room_live(text,uuid,jsonb);
drop function if exists room_private.live_changed() cascade;
drop function if exists room_private.live_started() cascade;
drop function if exists room_private.is_first_night(jsonb);
drop function if exists room_private.ring(uuid,text[]);
drop function if exists room_private.line(uuid,text);
drop function if exists room_private.floor_shown(jsonb,jsonb);
drop table if exists room_private.line_key;
drop function if exists room_private.push_on();
alter table public.notes_rooms drop column if exists waiting, drop column if exists hands_open;
drop function if exists public.notes_room_play(text,uuid,jsonb);
drop function if exists public.notes_room_floor(text,uuid,jsonb);
drop function if exists room_private.is_today(jsonb,int);
drop function if exists room_private.player_ids(jsonb);
drop function if exists room_private.seats_of(uuid,jsonb);
drop table if exists room_private.hands, room_private.ballots, room_private.calls, room_private.floors;
delete from room_private.sendings where kind in ('votes','live');
-- 圆桌上的字段改回「座位」那一份里的样子。
create or replace function room_private.public_board(snapshot jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('day',(snapshot->>'day')::boolean,'number',(snapshot->>'number')::int,
    'highest',(snapshot->>'highest')::int,'threshold',(snapshot->>'threshold')::int,
    'end',(snapshot->>'end')::bigint,'left',(snapshot->>'left')::bigint,
    'nomination',case when snapshot->'nomination'->>'to' is not null then
      jsonb_build_object('from',(snapshot#>>'{nomination,from}')::int,'to',(snapshot#>>'{nomination,to}')::int,
        'votes',(snapshot#>>'{nomination,votes}')::int) end,
    'players',(select jsonb_agg(jsonb_build_object('seat',(p->>'seat')::int,'name',left(p->>'name',80),
      'dead',(p->>'dead')::boolean,'vote',(p->>'vote')::boolean)) from jsonb_array_elements(snapshot->'players') p));
$$;
notify pgrst, 'reload schema';
commit;
```

## 实时更新和等候室

迁移 `supabase/migrations/20261228000000_room_live.sql` 做三件事：房间里有变化时通知手机和说书人早点去看；新开的临时局先进等候室；说书人可以让大家看到谁用手机举了手（默认关）。通知只是「可以去看一眼」，里面什么也没写，看到什么照旧由原来的接口按身份决定。没有通知、断了、被限流、额度用完、项目没开 Realtime、这份 SQL 没执行，页面都照旧每两秒看一次，功能一样不少。

### 上线

1. 先确认执行过前四份：`20261224000000_room_seats.sql`（座位）、`20261225000000_room_letters.sql`（手机发身份）、`20261226000000_room_notes_tells.sql`（自己的对局和夜间信息）、`20261227000000_room_votes.sql`（手机提名和举手）。少了哪一份，这一份会报错说明，什么也不改。
2. 在没人开局时，到 Supabase SQL Editor 里执行整份 `20261228000000_room_live.sql`。它是一个事务，可以重复执行，开着的房间、认领、笔记、发过的身份和夜间信息都保留。报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。
3. 确认生效，五列都应为 true：

   <!-- ready:room_live -->
   ```sql
   select to_regprocedure('public.notes_room_live(text,uuid,jsonb)') is not null as host_ready,
          coalesce(pg_get_functiondef(to_regprocedure('public.notes_room_visit(text,uuid,jsonb)')) like '%notes_room_play%', false) as phone_ready,
          (select count(*) = 12 from pg_trigger t join pg_proc p on p.oid = t.tgfoid
            where p.proname in ('live_changed','live_started') and t.tgenabled in ('O','A')) as signals_ready,
          coalesce(pg_get_functiondef(to_regprocedure('room_private.public_board(jsonb)')) like '%today%', false)
            and coalesce(pg_get_functiondef(to_regprocedure('public.notes_room_phone(text,uuid,jsonb)')) like '%notes_room_tell%', false) as earlier_ready,
          coalesce(pg_get_functiondef(to_regprocedure('room_private.push_on()')) like '%select true%', false) as push_on;
   ```

   `host_ready`、`phone_ready` 或 `signals_ready` 是 false：再执行一次这一份。`earlier_ready` 是 false：之后又单独重跑过前面某一份，把后面几份改过的函数盖回去了，从那一份起按顺序往后都再执行一遍。`push_on` 是 false：总开关关着，见「关掉推送」。

   然后**说书人的页面和每台开着房间的手机都要刷新**，原因同「座位」。

4. 在 Supabase 后台看一眼 Realtime → Settings：Realtime 是启用的，并且允许公开访问（Allow public access）。组队大厅的自动更新用的就是公开频道，大厅里写着「实时更新」就说明已经是这样，不用改。
5. 确认通知真的到了：开一间房，手机最上面写「已连接，实时更新」，说书人的「多人房间」面板靠下写「实时更新已连上，玩家一操作这里就会变」。再让手机认领一个座位，面板上一秒左右就变。写的是「已连接」（没有后半句）、「实时更新没有连上」，就是在用原来的轮询，照样能玩。连上了、通知却一直不来时，页面看到第一个没响过的变化以后会自己退回轮询，五分钟后再试。

前端和 SQL 谁先上线都可以：没执行时，页面第一次调用新函数得到 404，就用原来的，每个页面只试一次。前四份的迁移文件、已有函数的签名和行为都没改。

### 云端存了什么

- `notes_rooms` 多两列：`waiting`（还在等候室）、`hands_open`（大家看得到谁举了手）。另有一张表 `room_private.line_key`，只有一行：一个全站共用的随机编号。别的什么也没多存。
- 频道的名字是 `room-` 加 32 位，由房间、频道和那个随机编号用 SHA-256 算出来，光有邀请码、别的频道、认领的编号都推不出来。没有接口返回这个编号，它也不在房间那一行里：写入被约束拦下时，报错会带出整行。只有拿着链接的人能问到房间的频道，只有坐着这个座位的人能问到自己的，只有开房的账号能问到说书人的。
- 三种频道：**房间的**只在大家本来就看得到的东西变了时响（圆桌、几号有人坐、停止认领、开放提名、开始和结束举手、等候室），去查了却看不到变化的不响，例如入夜以后才到的「停止提名」；**每次认领自己的**在给他的身份、夜间信息、他的提名有了答复时响；**说书人的**在认领、收到、看过、提名、举手时响。发身份、夜间信息、重发、撤回、收到、看过、手机提名、收回、举手、放下、答复，房间频道一次也不响。同一次操作里同一个频道只响一次。
- 被瞒着的人（酒鬼、提线木偶、疯子、绮月）和别人走一样的路，响的次数也一样。
- 保存私人笔记哪个频道也不响。所以手机存笔记、退出座位之前先看一眼，另一台设备存过别的就先提醒，再按一次才盖掉。
- 频道跟着这一次认领：换座位、退出、被释放、重新认领以后，旧频道再也不响。
- 频道是公开的，知道名字的人可以往里乱发。那只会让手机多看几次：至少隔 0.85 秒，一分钟超过二十次就隔两秒，不比没有通知时更勤。
- 触发器出错只记一条警告，认领、发身份、举手照常成功。

### 等候室

- 第 1 夜、夜间向导一步也没走过时**新开**的临时局有等候室：手机上先写剧本、几名玩家、谁到了，照样能认领、换座、发身份。面板上写「等候室 · 已到 7/9，还差 3 号、8 号」和「开始对局」。
- 没到齐也能开始，先问一次；开始以后照样可以认领。开始以后不再回到等候室。
- 忘了点也没关系：圆桌一到第 1 天，数据库自己就结束，撤销回第 1 夜也不再回来，旧页面同步的也算。
- 小队局没有这一页：小队详情就是它的等候室，进行中的那一局写着「已进房间 5/8，还没进：3 号 · 丙」。
- 已经开着的房间、续上的旧房间和旧页面照旧，旧手机看到的一直是圆桌。

### 大家看不看得到谁举了手

- 「时间线」里手机提名的下面写着「手机举手：只有你看得到」，点「让大家都看得到」才打开，对这间房一直有效，随时可以改回来。举手的中途不能改，服务器也拒绝。
- 打开以后，正在举手时手机上写着谁举了手，圆桌上也标出来；锁定以后是锁定那一刻的，记入以后收起来。这是用手机举的，不是票数。
- 手机上举手之前就写明「大家都看得到谁举了手」还是「只有说书人看得到谁举了手」。没打开时，别的手机收到的回答里没有别人的手，也不会因为别人举手响一次。
- 有闭眼投票、票数保密的角色时不要打开，例如街头风琴手。这句提醒每桌都写，不看魔典里有没有这样的角色：说书人的屏幕常被旁边的人看到。
- 开着旧版页面的手机，和执行这份迁移之前就打开着、没刷新的手机，不知道大家看不看得到，就两句都不写。第一次打开时口头说一声，并请大家刷新。
- 换到别的页面同步时，断网没送出去的「让大家都看得到」就作废，接回来不会自己再送；还没问到现在是哪一种之前，面板上不写。

### 额度

免费版（2026 年 12 月的官方数字）：同时 200 个连接，每秒 100 条消息，每月 200 万条消息（发一条算一条，每个收到的人再算一条），流量 5 GB。下面是估算，没有在线上量过：

| 12 人 3 小时一局 | 只有轮询 | 有通知 |
| --- | --- | --- |
| 请求 | 约 6.9 万次 | 约 1.2 万次 |
| 流量 | 约 150 MB | 约 26 MB |
| 消息 | 0 | 约 4900 条，公开举手约 8800 条 |

也就是同时约 15 局，每月约 400 局（公开举手约 225 局）用完消息；流量每月约 190 局，以前约 33 局。连接和组队大厅共用。切到后台的手机不占连接，两个标签页只有正在同步的那个占。到了上限，新的连接会被拒绝，页面退回轮询。长期超出时 Supabase 会先通知，宽限期以后可能限制整个项目，用量在后台 Usage 里看；要省就用下面的总开关。

出处：supabase.com/docs/guides/realtime/limits、/realtime/settings、/platform/manage-your-usage/realtime-messages、supabase.com/pricing。

### 关掉推送

到 SQL Editor 里执行这一句，所有房间马上不再有通知。手机半分钟内、说书人的页面五分钟内自己断开，退回每两秒看一次；看到一个没响过的变化、刷新页面都会更早。等候室和公开举手不受影响，前端不用动：

<!-- push:off -->
```sql
create or replace function room_private.push_on() returns boolean language sql stable set search_path = '' as 'select false';
```

再打开（重新执行整份迁移也会打开）。开着的手机几秒内、说书人的页面最多五分钟自己接上，刷新就马上接上：

<!-- push:on -->
```sql
create or replace function room_private.push_on() returns boolean language sql stable set search_path = '' as 'select true';
```

### 检查

`npm run db:check` 包含 `scripts/check-room-push.mjs`（每种操作每个频道响几次；每次调用前后，每个人去查会看到的有没有变，和响没响对得上，另外随机走八百步，也这样核对，`SEED=7 node scripts/check-room-push.mjs` 换一批；被瞒着的人和别人一样，换座、释放以后的旧频道，通知发不出去时原来的操作照常，等候室和公开举手的规则，总开关，重复执行，缺前面几份，每一节的回滚）；后面带另一份迁移文件时用它代替，可以确认改坏之后会失败。用 Edge 走真页面的有两份，本机起一个假的 Realtime，只转发数据库里真的发出来的通知，约一分钟一份，可以同时跑：

- `node scripts/check-room-push-live.mjs [截图目录]`：从一份迁移也没执行走到全部执行，再走断线、连接数满、有人乱发、总开关、释放和重新认领、两个标签页。
- `node scripts/check-room-lobby-live.mjs [截图目录]`：等候室、公开举手、小队详情。

前面几节的联调脚本加上环境变量 `ROOM_LIVE=1`，会在有这份迁移的数据库上把同样的操作再走一遍。前端规则在 `tests/room-push.test.js`、`tests/room-lobby.test.js`、`tests/team-arrivals.test.js` 和 `tests/room-votes.test.js`，时间是虚拟的；`tests/room-votes-live.test.js` 在有通知时把 `room-votes.test.js` 整份再走一遍。

### 回滚

只想停掉通知时用上面的总开关就够了。要连等候室和公开举手一起去掉，在没人开局时到 SQL Editor 里执行下面整段，前端不用回退，刷新后就和「手机提名和举手」那时一样。它是一个事务，报 `deadlock detected` 或等锁超时（`lock timeout`）就过一会儿重跑，不会留下一半。前四份都不用重跑，它们存的东西不受影响。回滚前面任何一节时直接执行那一节的，都会把这里的也一起去掉。

<!-- rollback:room_live -->
```sql
begin;
set local lock_timeout = '5s';
lock table public.notes_rooms, public.notes_seats in access exclusive mode;
-- 「实时更新和等候室」那一份。各张表上的触发器跟着函数一起没有。
drop function if exists public.notes_room_visit(text,uuid,jsonb);
drop function if exists public.notes_room_live(text,uuid,jsonb);
drop function if exists room_private.live_changed() cascade;
drop function if exists room_private.live_started() cascade;
drop function if exists room_private.is_first_night(jsonb);
drop function if exists room_private.ring(uuid,text[]);
drop function if exists room_private.line(uuid,text);
drop function if exists room_private.floor_shown(jsonb,jsonb);
drop table if exists room_private.line_key;
drop function if exists room_private.push_on();
alter table public.notes_rooms drop column if exists waiting, drop column if exists hands_open;
delete from room_private.sendings where kind = 'live';
notify pgrst, 'reload schema';
commit;
```

## 分享管理

在已有 notes_shares 表和房间权限迁移的项目上执行 20261213000200_notes_share_management.sql。该迁移只增加两个函数，不重写旧快照。回滚时先回退前端，再撤销 authenticated 对 list_notes_shares()、revoke_notes_share(text) 的执行权限。撤销链接会删除服务端快照，无法从已打开的浏览器、备份或下载文件中收回数据。

默认仅分享公开视角。完整备份需要发送者确认已得到相关笔记作者的授权。说书人结算链接仅含对局标识和筛选后的结算，接收方应核实来源，按相同对局和玩家 ID 对照并确认后导入。链接本身不证明发布者身份。过往未标记范围的链接按可能包含私人信息提示。

## qrcode-generator 2.0.4

frontend/scripts/rooms/qr.js 由 npm 包的 ESM 入口通过 esbuild --bundle --minify --format=esm 生成。gzip 约 7.6 KB。

Copyright (c) 2009 Kazuhiko Arase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
