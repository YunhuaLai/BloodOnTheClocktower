# 对局可靠性验收 · 2026-12-13

在 ed980b81 上使用本地构建、独立 Chrome 配置和临时 PostgreSQL 数据库。以下场景未观察到丢档、跨账号写入或越权读取。未接入生产数据，没有修改远端数据库。

|场景|检查内容|结果|
|---|---|---|
|玩家、说书人各一局|390 × 844 触屏模拟及 1440 × 900 桌面，共四局。每次先导入 v2 玩家和说书人备份，再创建新局，断网推进到首日并刷新，重连后更新前端，再次离线打开。核对模式、阶段、两局旧标题及对局数|四组通过|
|游客、账号 A、账号 B|1440、375、320 宽度。模拟登录，保留游客空间、断线和重连、保留冲突双方、恢复已删除的云端对局、退出并切换账号。核对界面和写入目标|三组通过|
|访客重连|模拟认领、断线保存失败、自动重连、手动重试、刷新、关房与重新访问。验证不重复注册且未提交文字仍在原编辑框；关房后不能再保存，写过的笔记留在本机可以复制，刷新后也在|通过|
|房间与分享|在临时 PostgreSQL 执行仓库迁移。主持人、两名访客、独立账号和未登录状态分别核验公开内容、抢座、私人笔记、关房、撤销链接及重新访问|通过|
|对局版本|临时 PostgreSQL 校验跨账号写入、旧版本覆盖、冲突和墓碑权限|通过|

## 更新时机

第一次实验在新版页面已打开但新版离线缓存尚未就绪时断网，刷新读到旧页面，对局仍在。随后改为检查新版 HTML 包含相同版本的入口脚本，并等待新 Service Worker 激活接管，再断网刷新。四组均加载新版本。测试只向临时副本中的 CSS 添加版本标记，不修改开发目录。

## 复跑

从项目根目录执行。常规 CI 运行 npm run check，其中的 npm run db:check 已包含房间与分享的权限检查（scripts/check-notes-rooms.js），本机先执行 npm install --prefix tmp/social-test @electric-sql/pglite@0.6.3，没装则跳过。下列专项测试需要可选依赖，建议安装在独立目录。示例使用 PowerShell，其他系统将 BOTC_BROWSER 设为本地 Chromium 可执行文件路径。

```powershell
npm ci
npm run build
npm install --prefix tmp/phase2-tools --no-save playwright-core@1.66.0 @electric-sql/pglite@0.6.3
$env:NODE_PATH = (Resolve-Path tmp/phase2-tools/node_modules).Path
$env:BOTC_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node scripts/check-notes-browser.js
node scripts/check-notes-accounts.js
node scripts/check-notes-versions.js
```

两个浏览器脚本从头跑到尾、退出码是 0 才算通过，不在 CI 里：改了对局存储、离线缓存、登录和同步、玩家的房间页之后手动跑。云端请求都由脚本里的假服务端回答，不连线上；遇到它不认识的请求会失败，这时照迁移里的真接口补上回答。访客那一段按最新的 notes_room_visit 回答，旧接口由 tests/room-guest.test.js 检查。

2026-12-28 在新外观上重跑过这两个脚本（Chrome 159.0.8154.113，playwright-core 1.56.1），全部通过。

## 覆盖边界

浏览器版本为 Chrome 158.0.8127.109。手机采用触屏视口模拟，实体 iOS、Android 和后台回收仍待实测。账号与访客界面使用模拟 HTTP 响应，数据库测试独立执行实际迁移和权限逻辑，没有验证远端 Supabase 的 Auth 设置、真实邮件、网络或多设备延迟。公开分享撤销不能回收对方已保存的副本。上线复核见[房间说明](rooms.md)和[版本回退说明](notes-version-rollout.md)。
