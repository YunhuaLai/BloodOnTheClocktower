# 数据模板

新增剧本和角色时，可以直接复制这些模板：

- `scripts/s000-剧本模板.yaml`
- `roles/r000-角色模板.yaml`

这两个文件只给人复制，不是资料：`s000`、`r000` 两个编号保留给模板，读资料库时会跳过（`backend/data/library.js`），所以不进编译数据、不计数、也没有页面。`npm run validate:data` 仍会按同样的规则检查它们的格式。复制后一定要改 `id`：还带着模板编号的新条目也会被跳过（校验会报错）。

建议流程：

1. 复制剧本模板，改成新的 `sxxx-中文名.yaml`
2. 填写剧本 `id`、`englishName`、`name`、官方导入/导出字段和 `roleIds`
   - 新导入或未复查的剧本先用 `status: draft`
   - 复查中用 `status: review`，确认可展示后改成 `status: published`
   - 暂时不想出现在常用目录里的旧剧本用 `status: archived`
3. 复制角色模板，改成新的 `rxxx-中文名.yaml`
4. 填写角色自身字段，不要在角色里维护所属剧本
5. 如果这个角色需要笔记页结构化记录，维护角色文件里的 `abilityData`

官方 JSON 导入/导出约定：

- 单文件导入：`npm run official:import -- "C:\path\#暗流涌动.json"`
- 文件夹批量导入：`npm run official:import -- "C:\path\官方剧本文件夹"`，会递归导入所有子文件夹中的 `.json`
- 导出官方格式：`npm run official:export -- s001 ".\dist\暗流涌动.json"`
- `roleIds` 只维护常规剧本角色：`townsfolk`、`outsider`、`minion`、`demon`
- 旅行者维护在 `travellerIds` 中；传奇角色维护在 `fabledIds` 中；只属于特定剧本的标记或信息片维护在 `tokenIds` 中
- 后端会从 `roleIds` 反向派生普通角色的 `scriptIds`、`scriptNames`、`script` 和 `scriptId`
- `scripts` 中的 `author`、`logo`、`description`、`townsfolkName`、`additional` 对应官方 JSON 的 `_meta`
- 「官方 JSON」说的是文件格式，不是出处。导入新剧本时 `level` / `tags` 只看 `_meta.author`：写着具体的人或社团的标 `民间自定义剧本` / `民间剧本`；没写作者，或作者一栏像官方的（官方机构、游戏作者或 TPI 成员的全名），留空，核对出处后手填。页面上不显示 `level` 和这几种出处标签，只在资料里分得清来源。`官方剧本` 只由人来写。已有剧本带着 `level` 或 `tags` 的，重新导入时原样保留。角色名、相克规则名和板子名首尾的空格在读文件时去掉
- 板子的介绍：`text` 是目录里的一句话（40 字以内），`detail.overview` 两三句，写这个板子特有的角色、规则和它们怎么互相影响，每一句都对照角色能力核对。没得写就留空，不写占位句、板子名和换到哪个板子都成立的话。`sourceUrl` 记文字和作者的出处，页面上不显示。`author` 照原帖或封面写，查不到就留空
- 相克规则默认给每个同时有 `roleIds` 里那些角色的板子显示。某个板子自己的房规（例如写在「私货商人」名下的）要写 `appliesWhen: source` 和 `sourceScriptIds: [那个板子]`，这样只在那个板子里显示，角色页不列；一个板子的房规不止和某个角色有关时，单独建一个「私货商人：名字」的传奇角色放进它的 `fabledIds`，不要改 r348 的能力。导入剧本 JSON 不会改已有的角色，也不会改已有相克的文字；房规只跟着自己板子的 JSON 更新，别的板子有同名的就各写一条，见 `scripts/README.md`
- 改角色的 `name` 时，把原来的名字写进 `formerNames`（可选，字符串数组，可以写多个）。对局里存的是名字，不写的话旧对局认不出这个角色，看不到他的记录，推理也可能不算他。旧名字只用来认角色和搜索：按旧名字搜得到他，结果里写「原名 …」，别的地方不显示；还没有对局用过的名字（没上架过的新角色）不用写
- **PR 181（认得 `formerNames` 的代码）上线满四周以前，不要给已上架板子的角色改 `name`，也不要换它们的 `id`。** 在那之前的页面不认识 `formerNames`，存着的编号和按名字认出来的对不上时就当作换了角色：改名以后说书人的对局认不出名字，换编号以后说书人和玩家的对局都对不上；改成别的角色也在用的名字时，手打过那个名字的玩家对局也对不上（原来认成全库里的那一个，现在认成本局的这一个）。对不上时编辑这名玩家，他以前每一夜的记录就会清空，云同步以后别的设备上也没了。换编号的情形按 `r050` 换成 `r140` 实测过，要先后发生两件事才会清空：先在新页面上编辑过这名玩家或给他记过一条（存着的编号变成新的，名字还是旧的），再在 PR 181 以前的旧页面上编辑同一名玩家。只打开对局、改别的座位、推进阶段都不会。只改名、不换编号的情形没有这样测过，不要照搬。这样的旧页面发布以后还会开着：一直没刷新的、停在首页后来才进对局的、网慢时 Service Worker 退回的旧版本，都会用旧代码配上新资料，而它们已经改不了。`r4127` 的错别字「共情着」也因此还没改。上线日期看 PR 181 的合并时间。唯一的例外：`s008` 瞒天过海的 `r050`「热气球」就是 `r140`「气球驾驶员」，2026-12-28 由维护者决定提前换掉。`r050` 的文件不再有板子用，但不要删：旧对局的记录里写着这个编号（赛后结算靠它的名字认出现在是谁），自选角色的对局里也可能选了他。这样留下来的角色，页面上会自动链接到旧名字里有他、已上架板子在用的那一个，不用另写字段
- 按名字认角色时先找本局能用的角色，再找全库，所以不同板子的角色可以同名；同一个板子里不能有两个角色同名，或者一个的旧名字是另一个现在的名字（`tests/library-data-integrity.test.js` 会查）
- `scripts.nightOrder.first` 和 `scripts.nightOrder.other` 使用角色 id 的有序数组；导出官方 JSON 时由它们生成角色的 `firstNight` / `otherNight` 数字。已上架的板子写了夜序时，原文写了「每个夜晚*」的恶魔必须在里面（写「每个夜晚，」的首夜也要有），否则夜间向导没有他的步骤（`validate:data` 会报错）
- `roles` 中的 `edition`、`image`、`flavor`、`setup`、`reminders`、`remindersGlobal`、`firstNightReminder`、`otherNightReminder` 对应官方角色对象字段
- `roles.setupMeta` 是本站说书人/随机分配用字段，不导出到官方 JSON
- `setupMeta.randomAssignable: false` 表示不能直接随机分配该角色标记，例如酒鬼、提线木偶
- `setupMeta.identityOverlay` 用于身份覆盖类角色：实际身份由说书人记录，玩家拿到另一个角色标记
- `setupMeta.configurationAdjustments` 用于配置调整类角色，每项写明 `type`、`min`、`max`：`outsider_count` / `minion_count` / `demon_count` 是在标准人数上加减（`[-1或+1外来者]`、`【-2爪牙】`，“任意”写作 ±15）；`outsider_total` / `minion_total` / `demon_total` 是总数必须落在的范围（`[固定2名外来者]`、`[无恶魔在场]`）。`setupAlertLevel: danger` 可在说书人模式中标红提示
- `setupMeta.manualAdjustments`（可选，手写）：发完标记后还要说书人动手换的角色，换好之后的人数，写法同上，镇民是剩下的座位，不用写。小怪宝、心魔的标记不发给任何玩家，位置换成一名爪牙或镇民；妄想乐园最后有 2–4 名，好人都是乐园游民。只给开局检查用：四类人数全都符合换好的样子才算对，否则按发完的样子提示。换好后自己的标记没人拿的（自己这一类写成减，如小怪宝、心魔），板子上有就算；留在玩家手里的（妄想乐园）要真的在场。随机分配仍按 `configurationAdjustments`，要怎么换写在 `setupNotes`
- `setupMeta.typeFilledBy`（可选）：该角色在场时，某个类型的玩家全是同一个角色，如绮月 `[你的爪牙都是凶星]` 写作 `{ type: minion, roleName: 凶星 }`。智能身份配置只在写了它时才让同一个身份覆盖角色出现多次；写的是普通角色（`[所有爪牙都是白骨军团]`）时不会自动照发，只在开局提醒里写明
- `setupMeta.identityOverlay.keepsAbility: true`（可选）：玩家以为自己是的那个角色，能力他确实有（毒蛇♦“且拥有该角色能力”）。夜间向导不把那一步标成“装样子”，应给也不提示给假信息
- `notesRules.evilInfo`（可选）：该角色会改变首夜的爪牙信息、恶魔信息时手写，夜间向导按它决定给谁看什么。没写而能力提到互认的，向导只显示原文让说书人裁定。写了的角色有夜间步骤时，这两步排在他后面。轮到这两步时他醉酒、中毒或其实是酒鬼的不算，之后才中毒的照算
  - `rule: strangers`：爪牙和恶魔互不相识，恶魔照样得知三个伪装（罂粟种植者）。有几名恶魔时，能力都写着「你也会被当作是爪牙」的（军团）彼此也不认识，逐个叫醒、只看伪装；别的恶魔能不能互相认识没有定论，要给他们看的话留空，由说书人写；`rule: none`：两步都没有（罂粟园、小怪宝）
  - `rule: decoy`：爪牙以为他是恶魔，恶魔以为他是爪牙（魔术师），有几名恶魔又没有别的爪牙时留空；`rule: minions_get_bluffs`：三个伪装改给爪牙（超新星）
  - `note`：两步里都显示的一句提醒，可以和 `rule` 一起写，也可以单独写（卡扎力）
  - `gainsAbility: true`：他可能获得别人的能力（哲学家），板子里有写了 `rule` 的善良角色时提醒；他当晚的记录里选了这样的角色，两步都留空，由说书人写
- `setupMeta` 由 `scripts/lib/setup-meta.js` 按能力原文推断；改了能力文字后跑 `npm run setup-meta:check`，再用 `setup-meta:refresh` 重算。少数原文表达不清、手写的角色登记在 `tests/setup-meta.test.js`，重算后要还原
- 导出官方 JSON 时，角色对象的 `id` 可以直接使用本站角色 id；不需要单独维护官方 `sourceId`
- 官方 JSON 中的旅行者会导入到 `travellerIds`，传奇角色会导入到 `fabledIds`，`team: token` 会导入到 `tokenIds`
- 导出官方 JSON 时顺序为 `_meta`、旅行者、常规剧本角色、传奇角色
- 自动生成 `roles.abilityData` 时会优先生成结构化字段，如目标号码、选择角色、数字结果、是否结果、身份结果、阵营结果；复杂角色会标记 `needsReview: true`
- `roles.abilityData` 是本站笔记页交互结构。官方 JSON 只能半自动生成初稿，复杂角色应标记 `needsReview: true`
- v2 `roles.abilityData` 会同时保存 `sourceAbility` 和 `abilitySemantics`：
  - `sourceAbility` 指回 `roles/*.yaml`，只保存 `roleId`、`officialId`、`sourceHash` 和参与 hash 的字段列表；官方技能文字、类型、提醒标记仍以 `roles` 为准
  - `abilitySemantics` 是从官方文字抽出的技能语义层；它先描述“技能本质做什么”，再派生笔记页 `interactionSchema` 和推理 `deduction`
  - `reviewStatus: auto` 表示自动生成未人工确认；`needs_review` 表示复杂技能需复核；`reviewed` 表示人工确认；`source_changed` 表示官方源文本变化后需要重新确认
  - `reviewed` 的角色带 `abilitySemantics.review`（审核者、`reviewerKind: ai|human`、日期、范围）；`ai` 表示 AI 审核、尚未经维护者抽查。`sync-*` 脚本不会改写已审核角色的 `abilityPattern` 和 `deduction`
  - 用 `npm run ability-review:audit -- --script=s001` 按剧本收录数查看审核进度，报告写到 `tmp/`
- `abilityData.deduction.templates` 里的一条模板可以加 `information: false`：玩家记录的是能力的效果，不是说书人给的信息（猎手的目标死没死、赌徒猜完死没死、道士选中恶魔后死没死）。涡流只让镇民**得到的信息**为假，这类记录照常约束世界，但既不能用涡流解释，也不与涡流矛盾。得知的内容一律不写这个字段
- `abilityData.interactionSchema.result.fields` 里的字段可以加 `told`：说书人要不要把这个值告诉行动的玩家。说书人夜间向导只把 `told: true` 的字段自动带进「实际告知」和大字展示
  - `told: true`：能力文字明写玩家会得知，而且字段记的就是得知的内容（共情者的数字、洗衣妇的两个座位和角色）
  - `told: false`：说书人自己的记录，玩家不会得知（驱魔人是否选中恶魔、水手谁醉酒、心上人让谁醉酒），或玩家自己说的、选的内容（艺术家的问题）
  - 不写：拿不准，或字段是笼统的「记录」。向导不会自动带出，由说书人手写。新增角色、导入后重新生成的字段默认就是这样，不会误展示
  - `toldAs`（可选，只能和 `told: true` 一起写）：告知时连同这个值是什么一起说，单独成行，例如空中飞人的四个座位写 `toldAs: 镇民` 等，向导带出「镇民：3号」。玩家不该知道哪个是哪个时（洗衣妇的两个候选）不要写。不必填的留空时不显示，因为可能没有这一类玩家在场
  - 和 `information: false` 的区别：`information` 写在推理模板上，决定涡流能不能让这条记录为假；`told` 写在字段上，只决定夜间向导展示什么，推理不读它。`information: false` 引用的结果字段不能是 `told: true`（`npm run validate:data` 会检查）；反过来，`told: false` 不代表要写 `information: false`
- `abilityData.interactionSchema.target.fields` 里的座位字段可以加 `dies`：选中的人当晚会不会死。夜间向导平时自己读能力文字（「选择一名玩家：他死亡」），在这一步给出「夜里死亡 / 没有死亡」；只有读错的角色才需要写
  - `dies: tonight`：会死。确认后没标的，天亮前核对会提醒（食人花生长后的第二名）
  - `dies: maybe`：看情况。有按钮，但不提醒（浪劫的第二名、军医、狂戮）
  - `dies: never`：不会因此在当晚死，或死了也不能让人看出来（画皮），不给按钮
  - 推理不读它。谁会中毒、醉酒，持续多久，不写在这里，写在下面的 `malfunction_source`；向导按它给出「中毒」「醉酒」按钮并在到期时恢复，没写的角色只提示说书人手动标记
- `abilityData.deduction.worldEffects`（可选，手写）告诉推理模块这个角色在场时世界可以怎样变化。可以写在任何 `status` 下；没有 `deduction` 的角色先补 `status: world_effect` 和 `effectType`。每项一个 `type`，各类型的字段如下（以 `frontend/scripts/deduction/effects.js` 的 `WORLD_EFFECT_SPEC` 为准，`npm run validate:data` 会校验）：

  | `type` | 含义 | 字段 | 例子 |
  | --- | --- | --- | --- |
  | `malfunction_source` | 能让别人中毒/醉酒 | 见下表 | 投毒者、普卡、诺-达鲺 |
  | `self_malfunction` | 好人可能不知情地拿到它，信息全程不可靠，占一个外来者名额 | `believesRoleType: townsfolk` | 酒鬼 |
  | `setup_modifier` | 修改外来者数量 | `outsiderDelta: [2]`（可写多个可选值，如 `[-1, 1]`） | 男爵 |
  | `misregistration` | 可能被登记成别的阵营/类型 | `registersAs`：`good`/`evil`/`townsfolk`/`outsider`/`minion`/`demon` 的列表 | 间谍、陌客 |
  | `demon_succession` | 恶魔死后由爪牙继任；说书人页的接任按钮也读它 | `trigger: self_kill_at_night`（夜里自杀）或 `demon_death`（恶魔任何方式死亡）；`successor: any_minion` 或 `self`；可选 `minAlive` | 小恶魔、红唇女郎 |
  | `global_info_rule` | 恶魔的全局信息规则：这个恶魔在场时，镇民信息必须全错，有一条不可能为假就构成冲突 | `rule: townsfolk_info_false` | 涡流 |
  | `red_herring` | 有一名善良玩家始终被本角色的能力当作别的身份（整局固定一人） | `registersAs`：`evil`、`minion` 或 `demon` | 占卜师 |

  `malfunction_source` 的字段都可以不写，不写时取第一个值（`trigger`、`victimDies` 不写表示没有）：

  | 字段 | 可选值 | 例子 |
  | --- | --- | --- |
  | `scope` 一次影响几个人 | `one_player_per_night` 每夜一人；`one_player_per_game` 整局一人；`one_player_per_trigger` 每次触发一人（必须写 `trigger`）；`every_victim` 符合条件的所有人 | 水手；侍臣；亡骨魔；诺-达鲺 |
  | `victims` 谁会受影响 | `anyone` 任何人；`townsfolk_neighbours` 来源（有爪牙触发时是那名爪牙）两侧最近的镇民；`choosers_of_source` 当夜用自己的能力选择了来源的玩家；`recorded` 按这一步记录的玩家或角色；`source` 来源自己。后两个只供夜间向导使用（见下），不能写 `trigger` | 普卡；诺-达鲺、亡骨魔；莽夫；蚀疫魔、蛊雕；忍者 |
  | `when` 选中的人要满足什么才发生（不写就是总会发生） | 只能和 `recorded`、`source` 一起写：`chosen_demon` 选中恶魔；`chosen_evil` 选中邪恶玩家；`chosen_not_townsfolk` 选中的不是镇民；`all_in_play` 选的角色都在场 | 舞蛇人；堇菜；忍者；地外生命★ |
  | `trigger` 由什么触发 | `source_death` 来源死亡；`minion_executed` 爪牙被处决；`minion_killed_at_night` 爪牙夜里死亡 | 心上人；吟游诗人；亡骨魔 |
  | `lasts` 持续到什么时候 | `until_dusk` 次日黄昏；`until_next_night` 下一夜（夜间向导：那一夜轮到来源时他醉毒，就顺延到他能行动的下一夜）；`until_changed` 来源换目标为止（`scope` 只能是 `one_player_per_night`）；`until_tomorrow_dusk` 触发后下一个白天的黄昏；`three_nights` 三夜三天；`while_source_alive` 来源活着期间；`rest_of_game` 整局；`permanent` 整局，而且来源之后死亡、醉毒、换了角色都不恢复（只能和 `recorded`、`source` 一起写）。除 `rest_of_game`、`permanent` 和来源死亡才触发的以外，来源一死就提前结束，不用另写；原文写明「即使你已死亡」的写 `rest_of_game`。来源自己醉酒、中毒或失去能力时，夜间向导让受影响的玩家恢复，写了 `rest_of_game` 也一样，只有原文写明「即使你失去能力」的除外（向导读原文，不用另写） | 投毒者；普卡；麻醉师；吟游诗人；侍臣；哲学家、诺-达鲺；心上人；舞蛇人 |
  | `fromNight` 第几夜起才能行动 | 正整数 | 旅店老板写 `2` |
  | `victimDies` 受影响的人会死 | `next_night` 下一夜死亡 | 普卡 |
  | `state` 醉酒还是中毒（只影响文案） | `poisoned`、`drunk` | 水手写 `drunk` |

  来源由谁持有看角色类型：爪牙占一个爪牙座位；恶魔必须是当时的恶魔，且全局只能有一个恶魔身份；善良角色由自称它的善良玩家持有，没有就由身份未知的善良玩家持有；谁都没有自称时，也可能是某名善良玩家隐瞒了身份（代价更高）。

  受害者由规则决定、上面的字段表达不了（左侧下一名镇民、被杀者的邻座等），但这一步的记录里写着是谁时，写 `victims: recorded`：夜间向导照样给出按钮并按 `lasts` 恢复，推理仍当作没有数据。记录里也看不出是谁的不要写。来源自己中毒或醉酒的写 `victims: source`，必须同时写 `when`（`all_in_play` 除外），按钮标在来源自己身上，自己造成的中毒不会反过来取消这次效果。写了 `when` 的，选的人不满足条件时没有按钮，只写明这次不会发生；可能被当作别的类型或阵营的（陌客、间谍，读 `misregistration`）仍有按钮，由说书人决定。一个角色可以有两条效果，一条影响别人、一条影响自己（堇菜），每种最多一条：来源自己中了自己的毒，就失去能力，影响别人的那条随即结束。

  夜间向导从这一步的记录里找受影响的玩家：先看「目标」里的座位（当晚会死的除外），没有可选的座位时看「结果」里的座位；选的是角色时，找扮演该角色的玩家。`recorded` 优先看名称里带「毒」「醉」的字段。标签带「猜」的不算（解谜大师的「猜测醉酒者」），这样的角色仍提示说书人手动标记。

  只标了 `effectType: poison_drunk`、没有写 `worldEffects`（或只写了 `victims: recorded`、`source`）的角色在场时，推理只能用代价更高的通用"可能失能"假设。`effectType` 不限于 `status: world_effect`：既能被记录信息、又会让人中毒的角色可以是 `status: candidate`（或 `manual`、`supported`）加 `effectType: poison_drunk`。`sync-deduction-profiles.js` 重新推断推理画像时会保留手写的 `worldEffects`。

术语（`terms.yaml`）和规则速览（`rules.yaml`）：

- 术语必填 `name`、`englishName`（官方的英文说法）、`category`、`summary`。`summary` 用一两句话说清它是什么，目录和搜索结果里直接显示。`detail.howItWorks` 是「规则」，`examples` 是「例子」，`commonMistakes` 是「常见误区」，误区直接写对的说法。每一句都对照官方规则核对；没得写就不写，不写占位句
- `aliases` 写在名字旁边，能搜到，角色能力里第一次出现的地方也会连到这个术语。所以只收大家真的会这么叫的词，不收在能力里有别的意思的：「死了」会连上「杀死了」，「免死」会连上「避免死亡」。一个词只能属于一个术语
- 角色的 `abilityData.termIds` 由 `scripts/lib/ability-term-metadata.js` 自己的词表（`ROLE_TERM_WORDS`）推断，不看这里的名字和别名：加术语、改别名都不用重新生成角色文件
- 名字里有标题字体没有的字时，跑 `npm run build` 和 `npm run font:generate`，见 `docs/theme.md`
- 规则每条写 `section`（页面上的分组）、`title` 和 `text`，照文件里的先后显示。可选 `termId`（整行链接到那个术语）或 `table: player-counts`（画出 5 到 15 人的配置表），两个不能一起写

注意：

- 程序实际依赖的是文件内容里的 `id`，不是文件名
- `id` 要保持唯一
- `englishName` 建议保持英文稳定标识，后续不要频繁改
- 给剧本改名时，文件名和 `name` 用新名字，旧名字写两处：
  - `formerNames`（字符串数组，可以写多个）：旧对局靠它显示现在的名字，首页也只认它
  - `en`：在百科里搜旧名字还找得到。中文的 `en` 不显示在页面上；`en` 是英文名的不用改
- `roleIds`、`nightOrder`、`relatedRoleIds` 这些关联字段都使用编号 id
- 角色文件不再存放 `script`、`scriptId`、`scriptIds` 或 `scriptNames`
