# 多人房间上线与回滚

1. 保留数据库备份。先在测试项目应用 20261213 的 notes_rooms 迁移，再启用 Supabase Auth 的 Anonymous Sign-Ins。检查该项目其他授予 authenticated 的表和函数，确认不会向匿名用户授权。匿名玩家也受 IP 注册速率限制，按同一网络实际人数配置限流和监控。当前客户端未集成 CAPTCHA，开启强制验证会阻止认领。按项目策略清理不再使用的匿名账号。
2. 邮箱用户在说书人页顶部点「多人房间」开房（未登录时先去登录，登录后回到这一局）。玩家扫码，或从首页、对局页的「加入房间」（/board）粘贴房间链接或邀请码。每个浏览器按房间单独保存匿名凭证，清除站点数据会失去私人笔记访问权。同设备共用浏览器的玩家应使用独立配置。公开链接按持有者授权，勿在公开场合转发。两名玩家分别认领，验证抢座失败、断网后恢复、说书人不能读私人笔记、关闭后链接不可用。房间 24 小时过期，下一次建房清除过期数据。云同步面板可手动合并档案，同名冲突由用户选择。
3. 本地临时 PostgreSQL 验证用 NODE_PATH 指向含 @electric-sql/pglite 的 node_modules，运行 node scripts/check-notes-rooms.js。生产环境按相同顺序上线。回滚时关闭房间、禁用匿名注册、回退前端并撤销 notes_room 和 notes_profiles_sync 执行权限。保留数据、RLS 和匿名写入限制，已签发令牌仍可能有效。

通信使用现有 CSP 允许的项目 HTTPS 地址。官方 supabase-js 2.120.0 浏览器包实测 minify 232348 字节，gzip 61664 字节。房间只需最新快照，采用两秒轮询，未变化时说书人每约 16 秒发心跳。超时后重试，后台标签页可能被节流。二维码随版本缓存，离线可生成，加入和同步需要网络。首版估算 4–6 人日，含权限和断线测试。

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
