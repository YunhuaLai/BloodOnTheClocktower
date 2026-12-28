# 登录

改「账号和同步」、邮箱验证码、Google 登录、删除账号，或 Supabase 的登录设置之前先读。

登录在「我的」下面的「账号和同步」（`/profile#account`），别处的「登录」都带着 `?return=<站内路径>` 跳过来，登录后回去。这个地址一打开就从网址里去掉（`routes/profile.js`），只认本站的路径；有「导入游客对局？」要选时，选好了才回去。会话、账号切换和同步在 `frontend/scripts/notes/notes-cloud.js`，这一屏的内容在 `notes-cloud-render.js` 的 `renderCloudPanelInner`，「我的」主页上那一块在 `profile/account.js`。

## Google 登录怎么走

1. 没登录时打开「我的」或「账号和同步」，先问一次 Supabase 的 `/auth/v1/settings`。云端开着 Google、这个浏览器也能用，才有按钮；微信、QQ 等应用自带的浏览器里不显示，Google 不让在那里登录；微信里另外写一句，请用同一个邮箱收验证码。所以在后台关掉 Google，按钮会自己消失，不用改代码。
2. 点按钮后，`google-login.js` 生成一次性的 verifier，和登录后要回的地址一起记在本机（`botc-google-login`，10 分钟内有效，用一次就删），再打开 Supabase 的授权地址（PKCE）。
3. 授权完回到 `/notes?code=…`。`router.js` 一启动就取走授权码，把地址换成 `/profile?return=…#account`，再用授权码和 verifier 换会话。取消、过期、断网都留在「账号和同步」里说明，邮箱登录照常可用。

约束：

- 回来的地址用 `/notes`，和邮件里的登录链接共用一个允许名单，不要另开一个
- 授权码、令牌和 `return` 不能写进页面、日志或 `history.state`；失败时不显示服务器返回的原文
- `google-login.js` 由 `router.js` 直接引用，首页也会加载，不要让它引用别的模块
- 对局按账号的用户 ID 分空间。邮箱相同、都验证过时，Supabase 会把 Google 归到原来的账号，用户 ID 不变；应用自己不按邮箱合并

## 后台设置

- [Google Auth Platform](https://console.cloud.google.com/auth/overview)：Web application 类型的客户端，Authorized redirect URI 是 `https://njgcbpadnunvonouatiy.supabase.co/auth/v1/callback`。受众（Audience）要是 External 并已发布，不然只有测试名单里的人能登录
- Google Auth Platform 的 [Branding](https://console.cloud.google.com/auth/branding) 页填三个网址，要和首页页脚里的链接一致：
  - Application home page：`https://botc-encyclopedia.vercel.app`
  - Application privacy policy link：`https://botc-encyclopedia.vercel.app/privacy`
  - Application terms of service link：`https://botc-encyclopedia.vercel.app/terms-of-service`
- Supabase「Authentication → Providers → Google」：填 Client ID 和 Client Secret。密钥只放在后台，不写进代码、日志或环境变量
- Supabase「Authentication → URL Configuration」：每个站点把 `https://<域名>/notes` 加进 Redirect URLs，不要用通配整个托管域名的写法。不在名单里的站点，登录后会跳到 Site URL，邮件里的登录链接也一样

检查一个站点在不在名单里（只模拟「取消授权」，不会登录）：

```bash
SB=https://njgcbpadnunvonouatiy.supabase.co; SITE=https://botc-encyclopedia.vercel.app
STATE=$(curl -s -o /dev/null -w '%{redirect_url}' "$SB/auth/v1/authorize?provider=google&redirect_to=$SITE/notes&code_challenge=$(printf 'a%.0s' $(seq 43))&code_challenge_method=s256" | grep -oE '[?&]state=[^&]*' | cut -d= -f2)
curl -s -o /dev/null -w '%{redirect_url}\n' "$SB/auth/v1/callback?error=access_denied&state=$STATE"
```

输出以这个站点的 `/notes` 开头就是在名单里。2026-12-27 查过：`https://botc-encyclopedia.vercel.app` 和 `http://localhost:3000` 在名单里，Site URL 是 `http://localhost:3000`。

## 删除账号

入口是「账号和同步」最下面的「删除账号」。列出到期会一起消失的东西，用户勾选「我知道到期后无法恢复」再点一次就算申请了。之后有 14 天冷静期：一切照常，登录着的任何一台设备上都能点「撤销删除」。到期那天凌晨才真的删，删了就没有恢复的办法。

### 云端

迁移是 `supabase/migrations/20261230000000_account_deletion.sql`，依赖前面全部迁移，在 SQL Editor 里手动执行，可以重复执行。没执行时点「删除账号」只会提示云端还没有开放，其他功能不受影响。这份迁移最早的写法没有冷静期，调用就立刻删除；执行过那一版的话要再执行一次现在的，它会把旧函数去掉。

- `account_deletion(op)`：`look` 只看，`request` 申请，`cancel` 撤销。申请只在 `player_private.deletions` 里记一行到期时间，重复申请不会往后推。扫码认领座位的匿名会话不能用
- **冷静期多长只写在 `player_private.deletion_due()` 里**，要改成 30 天就新开一份迁移改那里的 `14 days`，隐私政策里和「删除账号」按钮下面（`notes-cloud-render.js`）的天数一起改，已经申请的还按原来的日子。到期时间对齐到 20:10（UTC），每天的清理任务在 20:17，页面上只写日期，写哪天就是哪天删；两个时间要一起改
- `purge_deleted_accounts()`：清理任务 `accounts-purge-deleted` 每天调用它。先以那个账号的身份从报了名、还没开始的小队里退出，候补才会递补，房主也收得到消息；再删 `auth.users` 里的那一行，其余的表靠外键级联。一个删不掉不影响别的，明天再试
- **以后新建的表引用 `auth.users` 必须写 `on delete cascade`**，不然到期时会删不掉；不用外键、只存着用户 ID 的表要在清理函数里自己删
- 会影响到别人的：他当说书人的场次一起删，别人小队里记的胜负和复盘也没了；别人收件箱里带着他昵称的通知不会一起删，满 60 天后，对方收到新通知时才清掉
- `account_gone(account)`：只回答这个 ID 的账号还在不在，没登录也能问，给设备分清「登录过期」和「账号没了」。执行的角色必须看得全 `auth.users`，不然还在的账号也会答「不在了」，迁移开头会检查
- Supabase 自己的日志和数据库备份不归这些函数管，按它的保留期过期。「Authentication → Audit Logs」里要是开着「Write audit logs to the database」，`auth.audit_log_entries` 里还会留着这个账号的登录记录

执行后确认清理任务登记上了，应该有一行：

```sql
select jobname, schedule, active from cron.job where jobname = 'accounts-purge-deleted';
```

再确认还在的账号不会被当成删掉了，应该是 `false`：

```sql
select public.account_gone(id) from auth.users limit 1;
```

没有 `pg_cron` 的库不会登记，到期的账号要手动清：`select public.purge_deleted_accounts();`，返回删了几个。

### 谁看得到

不发消息，也不发邮件，只在平常的页面上写一句「账号将在 X 月 X 日删除」：好友列表、同一个小队和车队、同一个房间的手机和说书人的面板。房主走了小队会消失、队长走了车队会解散，这两种另外写明。

- 都由 `account_leaving(invitation)` 回答，没有改好友、小队和房间原来的函数。只给名字和到期时间，不给账号标识；公开大厅里和自己无关的小队不说
- 文字在 `frontend/scripts/account-leaving.js`，手机上的圆桌也用它，不要在那里引用对局笔记的模块
- 只在打开页面、坐下、同桌的人变了的时候问，不单独定时去问，也不让房间频道响。问不到就不写，不影响别的
- 房间里的回答是按几号说的，说书人换了座就作废重问，不能写到别人头上

### 本机

到期以后，设备上的对局还在，由用户选搬到当前空间，还是从本机删除。逻辑在 `notes-deleted-accounts.js`，已删除的账号记在 `botc-notes-deleted-accounts`，选好之前一直留着。

- 登录着的设备在续期被拒，或同步时云端一局都没有而本机有的时候，去问 `account_gone`。答「不在了」才退出登录并给出选择；问不到就当账号还在，什么也不动
- 早就退出了登录的设备发现不了：打开对局页或「我的」页时，本机还有哪些账号的对局就各问一次，每个账号一天最多一次。同一个邮箱重新登录的新账号里也会问
- 没处理完的同步冲突，云端那一版也搬成一局，标题带「（冲突副本）」；云端的已经删了，这是最后一份
- 清理会删掉键名里带这个用户 ID 的所有本机数据，所以只认完整的 UUID。新增按账号存的本机数据时，键名里要带用户 ID
- 同一个邮箱以后再登录是一个新账号，用户 ID 不同，读不到旧空间

### 写给用户看的

隐私政策（`/privacy#delete-account`，正文在 `frontend/scripts/legal-pages.js`）写着怎么申请、保留几天、谁看得到、删掉什么、什么不会跟着消失，也写了退出登录的设备会去问账号还在不在，和登录不进去的账号不能代为删除。改了这里的做法要一起改，天数和按钮名由 `tests/legal-pages.test.js` 对照。

有人在 GitHub Issues 里要求删除账号时，请对方登录后自己申请。公开的 Issue 确认不了账号是谁的，不要照里面写的邮箱去后台删。对方写了邮箱的，删掉整条 Issue，请他重新开（编辑过的 Issue 还能看到旧内容）。

### 检查

`npm run db:check` 包含 `scripts/check-account-deletion.mjs`（申请和撤销、到期的日子、谁看得到谁、只删到期的、每张表都不留痕迹、别人的数据还在、候补递补、没过期的令牌写不回来、所有外键都级联、重复执行、回滚）。前端规则在 `tests/account-deletion.test.js`，写给别人看的那几句在 `tests/account-leaving.test.js`。

### 回滚

在 SQL Editor 里执行下面整段即可，前端不用回退，点「删除账号」会提示还没有开放。还在冷静期里的申请会一起取消，已经删掉的账号不会回来。

<!-- rollback:account_deletion -->
```sql
begin;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'accounts-purge-deleted';
  end if;
end $$;
drop function public.account_deletion(text), public.account_leaving(uuid), public.purge_deleted_accounts(), public.account_gone(uuid);
drop table player_private.deletions;
drop function player_private.deletion_due();
notify pgrst, 'reload schema';
commit;
```
