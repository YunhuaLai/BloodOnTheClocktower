# 登录

改登录卡片、邮箱验证码、Google 登录，或 Supabase 的登录设置之前先读。

登录的唯一入口是档案页顶部的云同步卡片（`/profile#account`），别处的「登录」都带着 `?return=<站内路径>` 跳过来，登录后回去。会话、账号切换和同步在 `frontend/scripts/notes/notes-cloud.js`，卡片在 `notes-cloud-render.js`。

## Google 登录怎么走

1. 没登录时打开档案页，先问一次 Supabase 的 `/auth/v1/settings`。云端开着 Google、这个浏览器也能用，卡片上才有按钮；微信、QQ 等应用自带的浏览器里不显示，Google 不让在那里登录。所以在后台关掉 Google，按钮会自己消失，不用改代码。
2. 点按钮后，`google-login.js` 生成一次性的 verifier，和登录后要回的地址一起记在本机（`botc-google-login`，10 分钟内有效，用一次就删），再打开 Supabase 的授权地址（PKCE）。
3. 授权完回到 `/notes?code=…`。`router.js` 一启动就取走授权码，把地址换成 `/profile?return=…#account`，再用授权码和 verifier 换会话。取消、过期、断网都留在登录卡片上说明，邮箱登录照常可用。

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

## 有人申请删除账号

网站没有自助删除。隐私政策（`/privacy#delete-account`）请用户在 GitHub Issues 开一条「申请删除账号」，再登录着把个人签名改成「删除账号 #编号」。签名只有账号本人能改，所以不用在公开的 Issue 里报邮箱。

1. 在 Supabase 的 SQL Editor 里按签名找账号，把 `123` 换成那条 Issue 的编号：

   ```sql
   select p.owner_id, u.created_at, u.last_sign_in_at
   from player_private.players p join auth.users u on u.id = p.owner_id
   where regexp_replace(p.bio, '\s', '', 'g') in ('删除账号#123', '删除账号＃123');
   ```

2. 正好查到一个时，到「Authentication → Users」按这个 ID 找到并删除。对局、分享链接、资料、好友、房间、小队和车队都按外键一起删掉（`scripts/check-teams.mjs` 和 `tests/legal-pages.test.js` 会检查）。「Authentication → Audit Logs」里要是开着「Write audit logs to the database」，`auth.audit_log_entries` 里还有这个账号的登录记录，要另外删。
3. 在那条 Issue 里回复已删除，不写账号的任何信息。查不到或查到多个时不要删，请对方检查签名；对方在 Issue 里写了邮箱的，删掉整条 Issue，请对方重新开（编辑过的 Issue 还能看到旧内容）。
