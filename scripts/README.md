# Scripts

`scripts/` 顶层只放可以直接运行的维护程序；共享 helper 放在 `scripts/lib/`。

命名约定：

- `check-*`：只检查，不写入文件。
- `validate-*`：加载项目数据并做结构校验。
- `sync-*`：默认 dry-run；加 `--write` 后把推断结果写回 YAML。
- `audit-*`：输出分析报告，不写入文件。
- `manage-*`：带子命令的导入/导出工具。
- `clean-*` / `dedupe-*` / `cache-*`：执行具体维护动作，通常支持 dry-run 或过滤参数。
- `generate-*`：生成要提交的文件；默认 dry-run，加 `--write` 才写入。
- `measure-*`：在本机 Chrome 里测耗时，不写入文件，不连外网。

## 常用命令

| 任务 | npm 命令 | 直接运行 |
| --- | --- | --- |
| 构建运行时资料缓存 | `npm run build` | `node scripts/build-library-data.js` |
| 全量检查 JS、测试、数据与推理画像 | `npm run check` | `npm run check:js && npm test && npm run validate:data && npm run deduction:check` |
| 只检查 JS 语法 | `npm run check:js` | `node scripts/check-javascript.js` |
| 只校验资料库数据 | `npm run validate:data` | `node scripts/validate-library-data.js` |
| 导入官方 JSON | `npm run official:import -- <json或目录>` | `node scripts/manage-official-json.js import <json或目录>` |
| 导出官方 JSON | `npm run official:export -- <scriptId或名称> <输出文件>` | `node scripts/manage-official-json.js export <scriptId或名称> <输出文件>` |
| 缓存远程图片 | `npm run images:cache -- [参数]` | `node scripts/cache-library-images.js [参数]` |
| 列出已上架板子缺哪些大图、哪些角色没有图标（存成 `tmp/missing-images.md`） | `npm run images:audit` | `node scripts/audit-missing-images.js [--out=<文件>]` |
| 检查拿到的新图做完没有：板子大图、角色图标、小图一起（要有 Python 的 `Pillow`） | `npm run images:check -- --source=<目录>` | `node scripts/generate-images.js --source=<目录>` |
| 把新图全部做好，再构建资料，见「拿到新图以后怎么加」 | `npm run images:generate -- --source=<目录>` | `node scripts/generate-images.js --source=<目录> --write` |
| 检查下载好的角色原图有没有做成图标（要有 Python 的 `Pillow`；`-- --source=<目录>` 指定原图在哪） | `npm run role-icons:check` | `python scripts/generate-role-icons.py` |
| 把角色原图缩成角色页的图标（写入 `frontend/assets/roles/`；`--force` 连已有的一起重做，`--id=<编号>` 只看一个角色） | `npm run role-icons:generate` | `python scripts/generate-role-icons.py --write` |
| 检查板子的大图有没有做完（要有 Python 的 `Pillow`；`-- --source=<目录>` 指定原图在哪） | `npm run script-art:check` | `python scripts/generate-script-art.py` |
| 把板子的大图缩成页面用的大小（写入 `frontend/assets/scripts/art/`；`--force` 连已有的一起重做，`--id=<编号>` 只看一个板子） | `npm run script-art:generate` | `python scripts/generate-script-art.py --write` |
| 检查应用图标是否需要重新生成 | `npm run icons:check` | `node scripts/generate-app-icons.js` |
| 生成应用图标（PWA / apple-touch-icon / favicon，写入 `frontend/assets/icons/`） | `npm run icons:generate` | `node scripts/generate-app-icons.js --write` |
| 检查板子配图的小图缺不缺、是不是旧的（要有 Python 的 `Pillow`） | `npm run thumbs:check` | `python scripts/generate-script-thumbs.py` |
| 生成板子配图的小图（写入 `frontend/assets/scripts/small/`） | `npm run thumbs:generate` | `python scripts/generate-script-thumbs.py --write` |
| 检查标题字体缺不缺字（先构建；要有 Python 的 `fontTools`） | `npm run font:check` | `python scripts/generate-heading-font.py` |
| 把缺的字切进标题字体（写入 `frontend/assets/fonts/` 和 `styles/fonts.css`） | `npm run font:generate` | `python scripts/generate-heading-font.py --write` |
| 检查每日推理的题库 | `npm run puzzles:check` | `node scripts/generate-daily-puzzles.mjs` |
| 给每日推理往后加题，补到第几周 | `npm run puzzles:generate -- --weeks 104` | `node scripts/generate-daily-puzzles.mjs --weeks 104 --write` |
| 检查技能术语 metadata | `npm run ability-terms:check` | `node scripts/sync-ability-terms.js` |
| 写入技能术语 metadata | `npm run ability-terms:sync` | `node scripts/sync-ability-terms.js --write` |
| 检查技能语义结构 | `npm run ability-semantics:check` | `node scripts/sync-ability-semantics.js` |
| 写入技能语义结构 | `npm run ability-semantics:sync` | `node scripts/sync-ability-semantics.js --write` |
| 检查重新生成未审核角色的能力数据 | `npm run ability-generate:check` | `node scripts/sync-generated-ability-data.js` |
| 重新生成未审核角色的能力数据 | `npm run ability-generate:sync` | `node scripts/sync-generated-ability-data.js --write` |
| 检查座位过滤（seatFilter） | `npm run seat-filters:check` | `node scripts/sync-seat-filters.js` |
| 写入座位过滤（已审核角色需加 `--include-reviewed`） | `npm run seat-filters:sync` | `node scripts/sync-seat-filters.js --write` |
| 检查推理画像（有待改项时退出码为 1） | `npm run deduction:check` | `node scripts/sync-deduction-profiles.js --check` |
| 写入推理画像 | `npm run deduction:sync` | `node scripts/sync-deduction-profiles.js --write` |
| 审计推理画像覆盖情况 | `npm run deduction:audit` | `node scripts/audit-deduction-profiles.js` |
| 用每日推理的题考世界线推理，看真相排第几（只出报告） | `npm run deduction:exam -- [--worst]` | `node scripts/audit-deduction-puzzles.mjs [--worst]` |
| 按剧本收录数审计能力数据审核进度 | `npm run ability-review:audit -- [--script=s001]` | `node scripts/audit-ability-review.js [--script=s001]` |
| 检查已审核角色残留的 needsReview | `npm run review-flags:check` | `node scripts/sync-review-flags.js` |
| 清除已审核角色残留的 needsReview | `npm run review-flags:sync` | `node scripts/sync-review-flags.js --write` |
| 检查 setupMeta | `npm run setup-meta:check` | `node scripts/sync-setup-meta.js` |
| 补写缺失 setupMeta | `npm run setup-meta:sync` | `node scripts/sync-setup-meta.js --write` |
| 刷新已有 setupMeta | `npm run setup-meta:refresh` | `node scripts/sync-setup-meta.js --write --refresh` |
| 检查重复角色能力 | `npm run roles:dedupe:check` | `node scripts/dedupe-role-abilities.js` |
| 合并重复角色引用 | `npm run roles:dedupe` | `node scripts/dedupe-role-abilities.js --write` |
| 检查英文标识 | `npm run roles:english-names:check` | `node scripts/clean-role-english-names.js` |
| 测量对局笔记保存和云同步占用主线程多久（先构建；`--typing` 测打字时每次输入要等多久，可选输入法、按住退格、不登录和分项耗时，见脚本开头） | — | `node scripts/measure-notes-sync.js [--games 30] [--cpu 1,4,6] [--repo <另一份代码>]` |
| 清理英文标识 | `npm run roles:english-names:clean` | `node scripts/clean-role-english-names.js --write` |

## 示例

```bash
npm run check
npm run official:import -- "C:\path\官方剧本文件夹"
npm run official:export -- s001 ".\dist\暗流涌动.json"
npm run images:cache -- --kind=roles --limit=20 --dry-run
npm run images:cache -- --kind=all --force
npm run setup-meta:refresh
npm run ability-review:audit -- --script=s001,s002,s003
```

## 资料库的模板和导入时的分级

- `roles/r000-角色模板.yaml`、`scripts/s000-剧本模板.yaml` 只给人复制：`backend/data/library.js` 读资料库时跳过这两个编号，所以它们不进 `npm run build` 的产物和首页的计数。`npm run validate:data` 仍然检查这两个文件的格式，也会报出「复制后忘了改 `id`」的条目。`scripts/lib/library-io.js`（各个 `sync-*` / `audit-*` 用的）不跳过，照旧能看到模板文件。
- 「官方 JSON」是文件格式，不是出处。`official:import` 导入新剧本时只看 `_meta.author`：写着具体的人或社团的标成 `民间自定义剧本`，没写作者或像官方的留空等人填，不会自己写 `官方剧本`。已有剧本带着 `level` 或 `tags` 的原样保留。名字首尾的空格在读文件时去掉。`scripts/lib/library-io.js` 和 `backend/data/library.js` 一样认环境变量 `BOTC_LIBRARY_DIR`，`tests/official-import-run.test.js` 靠它在临时资料库里真的导入一次。
- 导入时遇到库里已有的角色（同名、同类型、能力相近），一律用库里的：能力、名字、标记、提醒和笔记结构都不改，只补库里空着的图片、介绍语和版本；能力文字一样、又没审核过的角色，空着的标记和提醒也补上。能力文字不同的（少一个「*」也算）在导入结果最后列出本站文字、JSON 文字和剧本名，要改就手动改 YAML。写成相克的传奇规则（「活跃」「帽匠可选规则」这些）先接到同一个 JSON 里那个同名传奇角色的能力后面，再对照库里的；JSON 里没有这个角色时用库里的同名传奇，不往他的能力后面接，文字不同的也列出来。要更新已有角色的能力，直接改 YAML，不能靠重新导入。
- 导入时遇到库里已有的相克规则，一律保留库里的文字，只把这个剧本记进 `sourceScriptIds`：民间剧本的 JSON 里常常是旧版。同一对角色不看名字先后，已有就不新建；只有编号（`source.officialId`）一样、角色不同的，算新的一条。文字不同的在导入结果最后列出本站文字、JSON 文字和剧本名，要改就对照官方的现行版手动改 YAML；JSON 里的名字和本站不同时也写出来，「疯子（改）」这样的会当成「疯子」认，要看看是不是另一个角色。写了 `appliesWhen: source` 的房规各算各的：只跟着自己板子（`sourceScriptIds`）的 JSON 更新，改了的在导入结果里写出原来和现在的文字；别的板子有同样角色的就另建一条，也写成 `appliesWhen: source`，同样列出来。板子是按名字认的，改了板子名就当成新的板子。文字完全一样也各建一条，不共用：共用的话，一个板子改了规则会牵动另一个。人写成几个板子共用的，哪个板子的 JSON 都不改它，文字不同就列出来。库里还没有同一对角色的房规时，新导入的「私货商人」房规要手动补上 `appliesWhen: source`，不然会被当成大家共用的相克。`appliesWhen: script` 的（「郎中&能力修改」）不分板子，还是跟着导入的 JSON 更新。库里没有的照常新建，并逐条列出：旧 JSON 里官方已经删掉的规则也会这样建回来，对照现行版没有的要删掉。名字认不出的相克也会新建并列出来，要手动补 `roleIds`，或者删掉重复的。`tests/official-import-jinxes.test.js` 查这几条。

## 能力数据审核报告参数

`audit-ability-review.js` 只读 YAML，按“被多少个剧本收录”给角色排序，列出 `reviewStatus`、`confidence`、可记录但无字段、自由文本字段、泛泛的字段标签、推理状态，以及审核后原文是否又变了。报告写到 `tmp/ability-review-audit[-剧本id].md` 和 `.json`。

- `--script=<id>[,<id>]`：只看这些剧本收录的角色（含旅行者、传奇角色）。
- `--status=<状态>[,<状态>]`：只看某些审核状态，例如 `needs_review,source_changed`。
- `--all`：不按剧本过滤时也列出未被任何剧本收录的角色。
- `--limit=<数量>`：控制台打印的明细条数；报告文件始终包含全部。

已审核（`reviewStatus: reviewed`）的角色由 `abilitySemantics.review` 记录审核者和日期；`sync-*` 脚本不会改写它们的 `abilityPattern` 和 `deduction`，只会刷新 `termIds`。

审核完一个角色后要删掉生成器留下的 `needsReview` 和 `reviewReason`（`npm run validate:data` 会对残留发警告）。`sync-review-flags.js` 批量做这件事：只处理 `reviewStatus: reviewed`、审核记录完整、且原文在审核后没有变过（`sourceAbility.sourceHash` 与当前原文一致）的角色，只删这两个键。原文在审核后变了的角色不动，列出来等人重新审核。

## 推理画像

`sync-deduction-profiles.js` 用 `lib/deduction-profile-inference.js` 从角色的 `abilityData` 重新推断推理画像（`abilityData.deduction`），已审核角色和手写画像（`source: manual`，且不在脚本的显式表里）不动，其它角色只保留手写的 `worldEffects`。`lib/ability-generator.js` 在清理规则之后用同一套推断，所以生成器和这个脚本写出的画像一致。

- 不带参数：dry-run，列出画像与推断不一致的角色，退出码总是 0。
- `--check`：同上，但有待改项时退出码为 1。`npm run check` 通过 `npm run deduction:check` 跑它，改了角色能力数据（例如清理规则把角色改成不可记录）却没重新同步画像时会报错；按提示运行 `npm run deduction:sync`。
- `--write`：写回 YAML，只改 `abilityData.deduction`。

中毒/醉酒类世界效果（`effectType: poison_drunk`）只用来开启推理的「可能失效」假设：池里有这样的角色时，任何善良玩家的错误信息都可以解释为失效。所以角色能让某个玩家的信息出错才算来源，可记录和不可记录的角色用同一套判断（`abilityCausesMalfunction`）：

- 只看能力正文，不看提示标记、标签和字段标签（一次性能力的「失去能力」标记不算）。
- 先去掉不造成失效的说法：让步（「即使…」）、「（无论是否醉酒）」「（…除外）」、以中毒状态为条件的整句（「如果你中毒…」「直到你中毒…」「如果醉酒或中毒玩家的能力…，说书人可能会给出错误信息」）、免疫与否定（「不会/不受/免疫…中毒」「中毒或醉酒不会影响…」「不会得知错误信息」「只会因自身能力中毒」）、以中毒状态为主语或定语的说明（「醉酒的玩家获取的信息必然错误」「让所有中毒的善良玩家死亡」「首次中毒/醉酒期间」）、带引号的标记名（“中毒”的提示标记）、「证明…是错误的」、「因为涡流的能力产生错误信息」。
- 只让自己失去能力（「你失去能力」「令自己失去能力」）或只让恶魔/爪牙/邪恶玩家失去能力的不算：没有能力的玩家得不到信息，而不是得到错误信息。让自己醉酒/中毒仍算。
- 角色自己的信息按规则出错（「如果…，你会得知错误信息」「说书人会给你一条错误信息」「你要拜访说书人得知一条错误信息」「则会获得错误信息」）不算。
- 只是描述或询问状态（「处于异常状态（中毒、醉酒）」）、自己的「幻觉（…错误信息…）」、别人说过的错误信息（「说出了错误的信息」）、「错误信息…成真」不算。
- 剩下的正文里让人中毒/醉酒/失去能力，或让别人得到错误/虚假/「有问题」的信息（「产生错误信息」「信息必定错误」「正误对调」）才算；另外「只有一人不会醉酒」（其余都醉酒）、「以为自己拥有能力，但其实没有」、以及有玩家「以为你是/以为自己是」某个角色但不拥有该能力也算：持有者自己（酒鬼、弃徒、假海龟；邪恶持有者不算）或别的玩家（星之彩「他…以为自己是该角色」、讨债人）。以为的是恶魔、爪牙、邪恶角色或阵营的不算（疯子、「仍然以为自己是初始的阵营」），同句或紧接的「你拥有…能力」表示拥有该能力（双生子、少年勇者）。

可记录的信息型角色先按笔记页字段推断出 `candidate`（可模板化）、`manual`（信息型但需人工语义）或推断的 `supported` 画像；正文同时造成失效时（狐狸手套、档案官），画像保留原来的 `status`、`label`、`templates`，另加 `effectType: poison_drunk`。推理的 `effects.js` 只看 `effectType`，`observations.js` 只用 `status: supported` 的模板，所以两者互不影响。

规则难以区分的个别角色（如梦如醉、[沉沦]、“修正”）按已审核处理，不写画像。投票提名、自然语言这类只解释记录为何不校验的标签，只给可记录的角色。

## 重新生成能力数据

`sync-generated-ability-data.js` 用 `lib/ability-generator.js`（导入官方 JSON 也用它）按当前技能原文重新生成能力数据：笔记页字段、时机、语义、推理画像。生成器按句（。；）和分句（，：）读原文，只把角色自己的选择和得知算作字段（「任何…选择你的玩家」「所有玩家都知道」不算），再按「得知」后面的内容判断字段类型。

只处理仍是生成器原样输出的角色：未审核、`generatedFromOfficial: true`、所有字段的 key / 类型 / 标签都是生成器会写的。手工改过字段或标签的角色会被跳过并列出。报告写到 `tmp/generated-ability-data.md`。

- `--id=<id>[,<id>]`：只处理这些角色。

时机按每个分句自己的时间词判断（`readClauseTimes` / `readNights`），不是整段原文取一个：

- 首个夜晚做的事和之后各夜做的事分开：字段带 `nightScope: first` / `later`，只在对应的夜晚显示；两边都问同一件事时合成一个不带 `nightScope` 的字段；同一个 key 含义不同（首夜下毒、之后每晚杀人）时首夜那个叫 `first_<key>`。首夜之后没有东西可记的，按首夜一次；之后各夜还有自己的行动、只是读不出字段的（「你可以选择杀死该玩家」），仍保留每晚一行，字段不限夜次。某一夜得知的内容读不出类型时，那一夜单独留一个「记录」框。首夜的行动之后还会再来（「重获能力」「再次进行选择」），或夜间提醒在之后各夜还会告知、询问这个角色本人时，首夜的字段每晚都显示，但不必填；「前三个夜晚」「第三天夜晚」这类只在某几夜做的事也不必填。对局中途换上的角色，换上的当晚按它的首夜显示（`notes-role-info-form.js`），不用在数据里另外写。`validate:data` 会检查 `nightScope` 的字段在这个时机下能不能显示出来。
- 「每个夜晚*，……。每局游戏限一次，……」里只有后一句每局一次：整体仍是每晚一行，限次的字段可不填，标签带「（每局一次）」，key 冲突时叫 `once_<key>`。「该能力每局游戏限一次」「（每局游戏限一次）」才是整个能力每局一次。
- 「至多三名」「一名或三名」的座位可不填，最多列 5 个；「任意名玩家」用 `repeatMode: variable`，一行一名。
- 「非恶魔角色」是恶魔以外的三种类型；「更少/相同/更多」是选项，不是数字；「得知他是否中毒」不算下毒来源。

## 每日推理的题库

`generate-daily-puzzles.mjs` 给 `/puzzle` 出题，写进 `frontend/scripts/puzzle/puzzle-bank.js`，一行一道。第 1 题是 2026-12-21（周一），一天一道。现在有 364 道，用到 2027-12-19，之后从头再来，所以不加也不会没有题。要加就在用完之前加：已经从头再来以后再加，那之后的日子会换成新加的题，和做过的记录对不上。

- 不带参数：查题库里每道题是不是只有一个答案、难度对不对得上星期几，并列出每个星期几有多少种情况要考虑、同一份名单里各个爪牙角色当了几次答案、死了的人和活着的人里爪牙各占多少。有问题时退出码为 1。
- `--weeks <周数>`：补到这么多周，只列出会加的题；再加 `--write` 才写进题库。只往后加，已有的题不会动。
- `--jobs <线程数>`：默认用一半的核心。10 个线程出一年的题大约 6 分钟。

出题的办法：先编一局真的发生过的暗流涌动（`lib/puzzle-story.mjs`），再一处一处地改，改到求解器只找得到一个真相；每道题攒 80 道合格的，按「多少人的话是必要的」「有没有中毒或间谍造成的错误信息」等打分，再避开前几天刚出过的样子。每个星期几的人数、天数和可能的爪牙在脚本的 `WEEKDAYS` 里。

不能让人做几天就摸出规律，不用推理也能猜。`tests/puzzle-solver.test.mjs` 会查这几样：

- 爪牙是哪个角色先定好再出题：同一份名单一年里每个角色一样多，顺序打乱。只挑好题的话，有的角色从来不是答案，看名单就能猜。名单里的角色还得真能推出来：有投毒者时不放红唇女郎，她和「毒了人却看不出来的投毒者」几乎分不开。
- 恶魔夜里有时杀自己的爪牙，不然死在夜里的人就一定不是爪牙。
- 坏人有没有编造信息不参加打分。早先偏爱会编信息的坏人，结果没有信息的人几乎全是好人。坏人自称外来者的也不能太少。
- 酒鬼说错了不加分。早先加分，外来者多半就是酒鬼，结果只有一个人自称外来者时，他有七成是坏人。
- 守鸦人直接看到恶魔的题扣分，不然答案等于写在题面上。

## 标题用的宋体

`generate-heading-font.py` 从 Windows 自带的 `C:\Windows\Fonts\NotoSerifSC-VF.ttf`（别处用 `--font <文件>`）裁出网站用到的字，只留 900 一种粗细，切成 16 片 woff2。要有 Python 的 `fontTools`；woff2 的压缩用 Node 自带的 Brotli，不用另装。

- 界面里的字来自前端代码里 `<h1>`–`<h3>` 的内容和脚本里的 `FIXED_TEXT`；不写在标题标签里、却用标题字体的固定文字，加进 `FIXED_TEXT`。名字来自 `dist/data/catalog.json`，所以先 `npm run build`。
- 加字时只重切要变的一片：界面的字进 `heading-ui`，名字的字进最后一片，别的片不动，用户不用重新下载。`--write --all` 全部重新切。
- 界面那一片超过 100 KB 会报错：每一页都要下载它。

## 图片缓存参数

`cache-library-images.js` 支持这些参数：

- `--dry-run`：只列出将要下载的图片。
- `--force`：已有缓存文件时也重新下载。
- `--kind=roles|scripts|all`：选择缓存角色、剧本或全部图片，默认是 `roles`。
- `--limit=<数量>`：限制本次处理数量。
- `--id=<id>`：只处理指定角色或剧本。
- `--host=<域名>`：只处理放在这个网站上的图片。
- `--published`：只处理已上架的板子，和它们用到的角色（旅行者、传奇角色也算）。

板子的图存在 `frontend/assets/scripts/`，文件名是 `<id>.<扩展名>`。有这个文件时页面用它，YAML 的 `image` 仍写原网址作出处，文件删掉就退回原网址。换图要先改 YAML 再加 `--force` 重新下载，忘了加会一直用旧图。加图、换图、删图之后都跑一次 `npm run thumbs:generate`：没有横幅和剧名图的板子，在目录和首页用的是 `small/` 里的小图。有大图的板子现在用不到自己的小图，但先留着，为什么、什么时候能删见 `docs/offline.md` 的「板子配图」。

最早上架的 64 个板子，配图都存在本站；2026-12-29 起上架的还是外部图床的链接。存在本站的有几个用 `frontend/assets/` 下的公用照片（YAML 直接写 `/assets/…`），其余每个一张，分两种：

- **照片**（`.jpg`，铺满裁切）：Unsplash 上免费可用的照片（Unsplash License），用 `--kind=scripts --host=images.unsplash.com` 下载，网址里写 `w=900&h=675&q=75`（页面上最窄的比例是 4:3；主体靠上时加 `crop=top`）。`s060` 的插画来源不明，也按照片放。
- **剧本标志**（`.webp`，完整显示）：版权属于剧本作者或出版方，由维护者决定存放。从 YAML 的原网址下载后裁掉四周的透明边，缩到 900×600 以内，转成 WebP，没有改动图案。作者要求撤下时，删掉文件并把 YAML 的 `image` 换掉。
- **专栏封面**：YAML 的 `image` 写着 `i0.hdslb.com` 的 18 张，是 B 站「钟楼剧本博物馆」（https://space.bilibili.com/44902471 ）给各个剧本做的封面，版权属于制作者或剧本作者，2026-12-28 由维护者决定存放。16:9 的缩到宽 900 存成 `.jpg`；`s005`、`s006`、`s008`、`s011` 是长条，铺满会裁掉剧名，所以存成 `.webp` 完整显示。撤下的做法和剧本标志一样。

## 拿到新图以后怎么加

板子大图和角色图标都从原图缩小，原图不提交，缩好的要提交，不要手改。要有 Python 的 `Pillow`。

1. `npm run images:audit`：列出还缺哪些，每一项写着该叫什么名字，角色另外写着在哪些板子里、YAML 里记的原图网址。同一份清单存在 `tmp/missing-images.md`。
2. 按清单的名字放好。只认开头的编号，后面的名字给人看：

   ```text
   <目录>/板子大图/s027-群星弑元/1-剧名.png、2-封面.png、3-内容.png、4-横幅.jpg
   <目录>/角色/r162-盲眼骑士.png
   ```

3. `npm run images:generate -- --source=<目录>`（例如 `--source="C:\血染钟楼图标"`）：做板子大图、角色的大小两张图标和板子配图的小图，再构建资料。已经有的不动，只补新的。先看会做什么，用 `images:check`。
4. 新横幅在板子目录里会裁成 13:5，看一眼剧名有没有被切掉（见 `docs/offline.md` 的「板子配图」）；再跑 `npm run check`，把 `frontend/assets/` 里的新文件提交。

**换图**不走上面这条，已经有的它不会重做。换掉原图以后单独重做这一个，再 `npm run build`：

```bash
npm run script-art:generate -- --source="<目录>/板子大图" --id=s001 --force
npm run role-icons:generate -- --source="<目录>/角色" --id=r001 --force
```

### 板子大图

`frontend/assets/scripts/art/` 里是板子的剧名、横幅、封面和角色表，由 `generate-script-art.py` 生成。

| 原图 | 做成 | 最大尺寸 | 平均大小 |
| --- | --- | --- | --- |
| `1-剧名` | `<id>-title.webp`（透明底，裁掉透明边），和手机上板子页用的 `<id>-title-outline.webp`（描一圈浅色边） | 500×200，描边另加 | 36 / 18 KB |
| `2-封面` | `<id>-cover.webp` | 宽 800 | 96 KB |
| `3-内容` | `<id>-sheet.webp`（角色表，放大后小字要读得清） | 宽 1200 | 199 KB |
| `4-横幅` | `<id>-banner.webp`，和目录用的 `<id>-banner-small.webp` | 宽 1080 / 560 | 68 / 24 KB |

- **原图**：`.png`、`.jpg` 或 `.webp`，缺哪张就不做哪张。单独运行时默认从 `tmp/script-art/` 找，`--source` 指的是放着各个板子文件夹的那一层。资料里的 `art` 按文件在不在写，不用改 YAML。
- **出处**：B 站「钟楼剧本博物馆」（https://space.bilibili.com/44902471 ）给各个剧本做的图，图上带着设计者的标记和水印（有的署的是别人，例如 `s016` 的「Lei & 摸鱼」），没有去掉。版权属于制作者或剧本作者，2026-12-28 由维护者决定存放，和上面的「专栏封面」一样。从别处来的图，在这里另写一条出处。
- **角色表要对一遍**：同一个板子的图可能是另一个版本。差一两个角色没关系，板子页写着「版本可能不同」；差得多的不放角色表，把原图改个名字（不以 `3-内容.` 开头），免得下次又生成。`s391` 惊鸿照影就是这样，图上有八个以上的角色不同。
- **撤下**：删掉这个板子在 `art/` 里的文件，再 `npm run build`，页面就当作没有大图，退回配图。原图也要从原图目录里拿掉，不然下次生成又会补上。

### 角色图标

角色页顶上的圆里和各个列表的名字前面显示角色的图标，只显示存在本站的，不引用外部图床；没有的写名字的首字。一个角色两张：`frontend/assets/roles/<id>.webp` 是角色页用的（192 像素以内），`frontend/assets/roles/small/<id>.webp` 是列表用的（96 像素以内，平均不到 3 KB），从大的那张缩小，由 `generate-role-icons.py` 生成。

- **原图**：要透明底，四周的透明边会裁掉。名字写 `r001.png` 或 `r001-洗衣妇.png` 都行。单独运行时默认从 `tmp/role-images/` 找；`npm run images:cache -- --kind=roles --published` 会从 YAML 的网址下载到那里，图床失效的列为 `failed`。
- **检查**：`npm run role-icons:check` 会列出小图标缺哪些、哪些和大的对不上、哪些多余。有图标的角色在资料里带 `hasIcon`，按文件在不在算，和 YAML 的 `image` 写没写无关。
- **反色版**：官方图标的文件名带 `_b`（善良）或 `_r`（邪恶）的是阵营反转时用的，YAML 里要写不带后缀的那张。
- **出处**：YAML 的 `image` 写原网址；没有记、现在知道从哪来的，补上。图案的版权属于官方或剧本作者，2026-12-28 由维护者决定存放。
- **撤下**：作者要求撤下时，删掉大小两张再 `npm run build`，页面就退回首字。原图也要从原图目录里拿掉。

## 内部模块

- `lib/library-io.js`：共享路径和 YAML 读写。
- `lib/ability-generator.js`：从技能原文生成 abilityData（导入与重新生成共用）。
- `lib/ability-term-metadata.js`：技能术语与模式推断。认术语用的词表也在这里，不是 `terms.yaml` 的别名。
- `lib/deduction-profile-inference.js`：笔记页推理画像推断。
- `lib/ability-review.js`：审核状态判断、源文本 hash、审核报告用的字段检查。
- `lib/puzzle-story.mjs`：编一局暗流涌动，让每个人照规则开口，得到一道题和它的真相（出题和测试用）。
- `lib/puzzle-game.mjs`：把每日推理的一道题写成对局记录（考世界线推理和测试用）。

新增可直接运行的维护程序时，放在 `scripts/` 顶层并补充 npm script；只有被两个以上命令复用的逻辑才放进 `scripts/lib/`。
