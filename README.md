# BloodOnTheClocktower

血染钟楼（Blood on the Clocktower）中文百科和对局笔记网站，主要在手机浏览器上使用。每次更新了什么见 [CHANGELOG.md](CHANGELOG.md)。

## 功能

- **首页**：登录，接着记今天的一局，看今天的每日推理，一个搜索框同时搜角色、板子和术语（电脑上每一页的页头都有）
- **百科**：角色、板子（剧本）、术语、相克规则和规则速览，可以搜索、筛选和收藏，角色的名字旁有图标；板子页有角色表、带说书人提醒的夜序，多数还有横幅、封面和能放大的原版角色表；可以自制剧本，保存、分享和打印
- **对局笔记**（`/notes`）：玩家和说书人两种模式，用列表或圆桌记录座位、身份声明、提名投票、死亡和每晚信息；「记一条信息」里可以速记，也可以按角色填；有撤销、计时、历史回放和赛后结算；对局列表可以按局名、剧本和玩家名字搜索
- **说书人工具**：随机分配身份、夜间向导，中毒和醉酒到期自动恢复
- **世界线推理**：按对局记录列出可能的局势，在浏览器里计算
- **多人房间**（`/board`）：玩家扫码认领座位，用手机接收身份和夜间信息、提名、举手，由说书人确认后记入，见 [docs/rooms.md](docs/rooms.md)
- **组队大厅**（`/teams`）：发布活动、报名候补、剧本投票、一键开局和固定车队，见 [docs/teams.md](docs/teams.md)
- **每日推理**（`/puzzle`）：用暗流涌动的角色出的逻辑题，一天一道，可以看圆桌，也可以看列表
- **我的**（`/profile`）：昵称和签名、对局统计、成就、角色图鉴、好友、常用玩家、备份（文件，或复制粘贴的文字）和云同步，每一项点进单独一屏
- **云同步与分享**：用邮箱或 Google 登录后在多台设备间同步；对局分享链接 30 天内有效，对方不用登录；账号可以自己删除，14 天内能撤销
- 断网可用，可以安装到手机主屏幕，有浅色和深色两种外观
- **隐私政策**（`/privacy`）和**使用条款**（`/terms-of-service`）：存了哪些内容、谁看得到、怎么删除

## 项目结构

- `frontend/`：前端页面、样式和浏览器交互逻辑
- `backend/`：Node.js 后端服务与 API
- `backend/data/library/`：当前唯一主数据源
- `backend/data/library/scripts/*.yaml`：剧本数据
- `backend/data/library/roles/*.yaml`：角色数据
- `backend/data/library/roles/*.yaml` 中的 `abilityData`：角色技能结构化数据
- `backend/data/library/meta/role-ability-schema.yaml`：技能结构化数据 schema
- `backend/data/library/rules.yaml`：基础规则资料
- `backend/data/library/terms.yaml`、`jinxes/`：术语和相克规则
- `frontend/scripts/deduction/`：世界线推理，浏览器和服务端共用
- `supabase/migrations/`：云同步、分享、房间、好友和组队用的数据库迁移
- `scripts/`：项目辅助脚本
- `tests/`：自动化测试
- `docs/`：各功能的开发说明、上线和回滚步骤

## 数据组织

当前数据采用“分目录 YAML 源文件”结构：

- 每个剧本一个 YAML 文件
- 每个角色一个 YAML 文件
- 每个角色的笔记页技能结构内嵌在对应角色文件的 `abilityData` 中
- 剧本 `id` 使用 `s001` 这类编号，原英文标识保存在 `englishName`
- 角色 `id` 使用 `r001` 这类编号，原英文标识保存在 `englishName`
- 文件名使用 `id-中文名.yaml`，方便人工整理；程序实际只依赖文件内容里的 `id`

## 本地运行

需要 Node.js 18 或更高版本。

```bash
npm install
npm run build
npm start
```

`npm run build` 会把 YAML 资料预编译到忽略提交的 `dist/data/`。服务会优先读取这些构建产物；修改 YAML 后请重新运行构建。若构建产物不存在，服务仍会回退到直接读取 YAML。

打开：[http://localhost:3000](http://localhost:3000)

## 维护脚本

常用数据维护入口都在 `package.json` 的 `scripts` 中，完整脚本说明见 `scripts/README.md`。

```bash
npm run check
npm test
npm run build
npm run official:import -- "C:\path\官方剧本文件夹"
npm run official:export -- s001 ".\dist\暗流涌动.json"
npm run images:cache -- --kind=roles --limit=20 --dry-run
npm run setup-meta:refresh
```

## 页面与搜索引擎

- 每个百科页面有自己的标题、简介和规范网址；角色、板子、术语的详情页，以及隐私政策和使用条款，由服务端直接带上内容
- 不存在的条目和地址返回 404
- `GET /sitemap.xml`：目录页、每日推理、隐私政策和使用条款、已上架板子、它们用到的角色和术语；`GET /robots.txt` 指向它
- 环境变量 `SITE_ORIGIN`（如 `https://example.com`，要带 `https://`，格式不对会被忽略并在启动时警告）：站点的正式域名，写进规范网址和站点地图。不设时用 Vercel / Render 提供的域名，再没有就用请求的域名

## API

- `GET /api/health`：服务健康检查；`npm run build` 的产物读得到是 200，否则 503。只读接口都接受 `HEAD`
- `GET /api/catalog`：全部条目的列表字段（按列压缩，格式见 `backend/data/catalog-payloads.js`）
- `GET /api/details`：其余字段，和上一个按 id 合并
- `GET /api/encyclopedia`：返回百科总数据（旧格式，保留给更新前打开的页面和回退）
- `GET /api/scripts`：返回剧本列表
- `GET /api/scripts/:id`：返回指定剧本详情
- `GET /api/roles`：返回角色列表
- `GET /api/roles/:id`：返回指定角色详情，`related` 里是详情页要显示的相关名称（剧本、术语同样）
- `GET /api/terms`：返回术语列表
- `GET /api/terms/:id`：返回指定术语详情
- `POST /api/deduction/analyze`：世界线推理，浏览器里算不了时的回退；排队执行，并按 IP 限流

## 技术说明

- 后端使用 Node.js 原生 `http` 模块
- 前端使用原生 HTML、CSS 和 JavaScript
- 运行时依赖 `js-yaml`，用于读取 YAML 数据文件
- 登录、云同步、分享、房间和组队使用 Supabase
- 可以部署到 Render（`render.yaml`）或 Vercel（`vercel.json`）
