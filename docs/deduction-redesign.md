# 推理模块重做设计方案

状态：阶段 0–5 已全部实施并合入 `main`（PR #12–#17）。对应代码：`frontend/scripts/deduction/`（阶段 5 从 `backend/deduction/` 迁来），基准测试：`tests/deduction-baseline.test.mjs`。

第 1–9 节是实施前的设计，其中的代价表、模块路径和阶段表已按最终结果更新；实施中与设计不一致的地方和遗留事项见第 10 节。

## 1. 目标与范围

**目标**

1. 世界能表达"随时间变化"和"需要额外假设"的情况：传位、醉/毒、错误登记、开局修饰。
2. 同一个假设只付一次代价，代价集中在一张表里，可以解释、可以调。
3. 输出每个座位的邪恶/恶魔占比，而不只是前 20 个世界。
4. 角色特例从代码里的字符串判断迁到 YAML。

**不在本次范围**

- 给每个座位分配完整角色（只给"有世界效果的邪恶角色"分配，见 3.2）。
- 模拟说书人的最优选择、旅行者、邪恶人数非标准的剧本（如军团）。
- 笔记存储格式不变，`/api/deduction/analyze` 的请求与响应保持向后兼容（只加字段）。

**保留不动的部分**

- `observations.js` 的模板机制和 YAML 里的 `abilityData.deduction.templates`。
- `claims.js`、`day-records.js`、`role-info-rows.js`、`validation.js`。
- `checkers.js` 的 19 种信息判定，只改它读取世界的方式（见 4.3）。

## 2. 重做前的现状与基准

重做开始时，基准测试共 9 局、13 个用例，6 通过、7 个 `todo`。每个 `todo` 对应一个要修的机制，也是各阶段的验收标准。现在 7 个 `todo` 已全部变成通过的硬断言：

| 基准局 | 现状 | 根因 | 在哪个阶段解决 |
|---|---|---|---|
| `empath-neighbor-dies-later` | 真相第 8 | 存活邻座按当前状态算 | 阶段 1 |
| `poisoned-repeat`（排名） | 未进前 20 | 每条错误信息单独计费 | 阶段 2 |
| `poisoned-repeat`（只计一次） | 3 条各收一次 | 同上 | 阶段 2 |
| `duplicate-claim`（重复声明假设） | 不计任何假设 | 没有处理重复声明 | 阶段 2 |
| `baron-outsiders` | 与另一世界并列第 1 | 只用标准配置表 | 阶段 3 |
| `spy-recluse-registration` | 未进前 20 | 没有错误登记模型 | 阶段 3 |
| `imp-starpass` | 真相第 12 | 世界只有一个恶魔座位 | 阶段 3 |

## 3. 世界模型

### 3.1 基础世界

和现在一样枚举"邪恶座位集合 + 初始恶魔座位"。15 人局是 5460 个，这一层不变。

### 3.2 假设（hypothesis）

基础世界之上挂一组显式假设。每个假设有类型、作用对象、生效时间和代价：

| 类型 | 含义 | 成立的前提 |
|---|---|---|
| `drunk(seat)` | 该座位是酒鬼类角色，全程信息不可靠 | 剧本里有 `self_malfunction` 角色；座位是好人且自称镇民；占用一个外来者名额 |
| `poisoned(seat, night)` | 该座位在某夜到次日白天失能 | 世界里能放下一个 `malfunction_source` 爪牙；同一来源每夜只能指向一人 |
| `misregister(seat)` | 该座位被信息技能看成别的阵营/类型 | 座位自称陌客类角色，或座位是邪恶且世界里能放下间谍类角色 |
| `minionRole(seat, roleId)` | 某爪牙座位是某个有世界效果的角色 | 每个爪牙座位至多一个角色，每个角色至多一个座位 |
| `succession(phase, toSeat)` | 恶魔在某阶段换人 | 见 3.3 |
| `globalInfoRule(roleId)` | 全局信息规则（如涡流） | 剧本允许；镇民信息中没有不可能为假的（见 11.2） |
| `redHerring(source, seat)` | 某善良座位始终被该信息源的能力当作恶魔 | 信息源自称的角色有 `red_herring`；每个信息源至多一个（见 11.3） |

`minionRole` 的作用是防止过度解释：1 爪牙的局里，不能同时用投毒者解释错误信息、又用男爵解释外来者数量。

**邪恶玩家说谎不是假设。** 邪恶来源的信息在该世界里不构成约束。为了让排序倾向"更多记录信息成立"的世界，保留一个很小的假报代价，按来源只收一次（现在是每条收 10）。这是经验性的排序偏好，不是规则推导，数值靠基准校准。

**用户手动标记**沿用现有语义：标了醉/毒的座位，对应假设代价降到最低；标了"清醒"的座位，禁止对它使用醉/毒假设。

### 3.3 时间线

新增 `timeline.js`，提供三个查询，所有判定都通过它们读状态：

- `phaseIndex(type, number)`：阶段排序，沿用 `role-info-rows.js` 的 `phaseOrderIndex` 规则。
- `aliveAt(seat, phase)`：基于 `player.death`，沿用 `day-records.js` 的 `isAliveDuringDay` 逻辑。死亡阶段未记录时返回 `null`，调用方退回"当前状态"并在结果里标注。
- `demonAt(world, phase)`：考虑 `succession` 后，某阶段的现任恶魔。

每条 observation 增加 `phase` 字段，来自 v3 记录的 `phaseType` / `phaseNumber`。旧的 v2 记录没有阶段，`phase` 为空，行为与现在一致。

**传位的枚举方式**：对"初始恶魔在某阶段已死亡"的基础世界，展开成若干变体，每个变体的继任者是当时存活的一名爪牙，前提是剧本里有 `demon_succession` 角色（小恶魔自刀、红唇女郎）。没有可用继任者的世界标为不可行。每个基础世界最多多出 3 个变体。

### 3.4 硬约束与软代价

| 类别 | 例子 | 处理 |
|---|---|---|
| 硬约束 | 现任恶魔已死且无继任；好人外来者声明数超过名额；好人镇民声明数超过名额且其中没有酒鬼（实施时新增）；两名好人同报一个角色且都不是酒鬼 | 标为不可行，排在所有可行世界之后 |
| 软代价 | 各类假设；手动阵营判断与世界不符；邪恶假报 | 计入代价 |
| 无法解释 | 好人来源的错误信息找不到任何可用假设 | 高代价，保留在列表里 |

硬约束不直接删除世界。用户的记录可能有误点，全部世界都不可行时，要能告诉用户是哪条约束冲突，而不是返回空列表。

外来者名额 = 标准配置 + 世界中 `setup_modifier` 的修正。只在好人外来者声明数**超过**名额时判不可行；声明不全时不做"恰好等于"的判断。

## 4. 评分

### 4.1 代价表

所有数值集中在 `costs.js`，以该文件为准。下表是基准校准后的最终值，括号里是设计时的起始值：

| 项 | 最终值 | 说明 |
|---|---|---|
| 已标记醉/毒的座位失能 | 1 | 用户已确认 |
| `drunk(seat)` | 8（起始 6） | 每个座位一次；基准中并列最少 |
| `poisoned` 某来源的第一夜 | 8 | |
| `poisoned` 同一目标的后续每夜 | 3 | 连续毒同一人很常见 |
| `misregister` 每条受影响信息：自称陌客类 | 2（起始 3，未区分） | 声明本身已经公开了这个可能 |
| `misregister` 每条受影响信息：隐藏的间谍类 | 8（起始 3，未区分） | 与一次中毒相当 |
| 通用"可能失能"（每座位一次） | 10（新增） | 降级规则用；必须比有明确来源更贵 |
| 全局信息规则（涡流） | 8（新增） | 每个世界一次 |
| 红鲱鱼 | 7（新增，见 11.3） | 每个信息源一次 |
| 开局修饰（男爵） | 0（新增） | 它已经占用一个爪牙座位 |
| 传位 | 4（新增） | |
| 邪恶来源有假信息 | 8（起始 4） | 每个来源一次；4 时"邪恶占卜师 + 隐藏间谍"会压过真相 |
| 手动判断"好人"但世界中为邪恶 | 18 | 沿用旧值 |
| 手动判断"邪恶"但世界中为好人 | 16 | 沿用旧值 |
| 手动"存疑"与世界吻合 / 不吻合 | -3 / +3 | 沿用旧值 |
| 自称恶魔 / 爪牙 / 好人但与世界不符 | 24 / 16 / 4 | 沿用旧值 |
| 无法解释的错误信息 | 30 | 每条 |

求解与汇总的参数也在 `costs.js`：每个世界的搜索节点上限 4000；只对代价可能进入最优 30 以内的世界做精确搜索；整次分析的节点预算 10 万；汇总温度 `T = 6`。

### 4.2 解释求解

对每个世界：

1. 用 `checkers.js` 判定每条信息，得到不成立的集合。
2. 邪恶来源的失败信息归入"假报"，按来源收一次。
3. 好人来源的失败信息，逐条列出能覆盖它的候选假设（来源是酒鬼、来源当夜中毒、目标错误登记）。
4. 求覆盖全部失败信息的最小代价假设集合，同时满足 3.2 的前提和 `minionRole` 的互斥。

失败信息通常不超过十来条，用分支限界做精确搜索；设置节点上限，超过后退回贪心并在结果里标注。

### 4.3 `checkers.js` 的改动

判定函数不再直接读 `world.demonSeat` 和 `player.status`，改为通过 `timeline.js`：

- `evil_count_group` 的邻座组在提取阶段按 `aliveAt(seat, observation.phase)` 计算。
- `demon_in_group`、`not_demon_group`、`demon_voted_today` 用 `demonAt(world, phase)`。
- `evil_dead_count` 按信息所在阶段统计死亡人数。

登记敏感的信息类型（查阵营、查角色类型、数邪恶）在失败时，才会把 `misregister` 列为候选假设；判定本身不变。

### 4.4 汇总输出

新增 `summary.js`，对**全部可行世界**计算，再截取前 N 个展示：

- 权重：`w = exp(-(cost - best) / T)`，`T` 起始取 6。
- `seatSummary[seat] = { evilShare, demonShare }`：该座位为邪恶 / 现任恶魔的加权占比。
- `signals`：每条信息的加权成立占比，最接近 50% 的最有分歧。现在只看前 12 个世界。

占比不是概率。文案用"在可行局势中的占比"，保留现有的 `matchScore`，`tests/deduction-validation.test.js` 里"不是概率"的断言继续成立。

## 5. 角色数据（YAML）

在 `abilityData.deduction` 下新增可选的 `worldEffects` 列表，取代 `explainers.js` 里按名字判断涡流/门之钥和 `profiles.js` 里按 id 写死的 `worldEffectProfiles`：

```yaml
deduction:
  status: world_effect
  effectType: poison_drunk
  worldEffects:
    - type: malfunction_source   # 投毒者
      scope: one_player_per_night
```

| `type` | 用于 | 首批角色 |
|---|---|---|
| `malfunction_source` | 允许 `poisoned` 假设 | 投毒者 |
| `self_malfunction` | 允许 `drunk` 假设 | 酒鬼 |
| `setup_modifier` | 修正外来者名额 | 男爵 |
| `misregistration` | 允许 `misregister` 假设 | 间谍、陌客 |
| `demon_succession` | 允许 `succession` 变体 | 小恶魔、红唇女郎 |
| `global_info_rule` | 全局信息规则 | 涡流 |
| `red_herring` | 允许 `redHerring` 假设 | 占卜师 |

**降级规则**：角色库里已有 681 个 `world_effect` 角色只标了粗粒度的 `effectType`。剧本里存在 `effectType: poison_drunk` 但没有 `worldEffects` 的角色时，允许一个通用的"可能失能"假设，代价高于有明确来源的情况。剧本未知时同样处理。这样自定义剧本不会比现在更差。

配套改动：`meta/role-ability-schema.yaml` 增加枚举，`scripts/validate-library-data.js` 增加校验，`TEMPLATES.md` 补说明。首批只写暗流涌动的 6 个角色，其余不动。

## 6. 模块结构

```
frontend/scripts/deduction/      前后端共用的唯一一份 ESM
  package.json      {"type": "module"}，让 Node 把目录内的 .js 当作 ESM
  observations.js   保留；补 phase，邻座组改用 aliveAt
  timeline.js       phaseIndex / aliveAt / demonAt
  worlds.js         基础世界 + 传位变体
  effects.js        从剧本角色读 worldEffects，给出可用假设
  constraints.js    硬约束
  checkers.js       保留；通过 timeline 读状态
  explain.js        最小代价假设求解的入口（替换了 explainers.js）：选开局方案、组装结果
  explain-seats.js       每个座位的醉/毒标记、能否是酒鬼、错误登记
  explain-problem.js     假设模型（Problem）与每类假设的代价
  explain-candidates.js  为一个世界列出候选假设、要求和可尝试的开局方案
  explain-solver.js      求解状态、贪心覆盖、分支限界
  explain-describe.js    给用户看的假设文案
  costs.js          代价表与求解参数
  summary.js        权重、座位占比、分歧信息
  scorer.js         只做编排；analyzeWorlds(game, catalog) 签名不变
  catalog-subset.js 把完整百科数据裁剪成一局所需的角色（阶段 5）
  claims.js / day-records.js / role-info-rows.js / profiles.js / setup.js / validation.js   保留
frontend/scripts/notes/
  notes-analysis-client.js            Worker 客户端：缓存、取消过期分析、回退到 API
  notes-analysis-worker.js            模块 Worker 入口
  notes-worldline-summary-render.js   座位占比等汇总面板
```

**响应字段**：原有字段全部保留，`results[]` 每项增加 `hypotheses` 和 `feasible`；顶层增加 `seatSummary` 和 `infeasibleCount`。

## 7. 实施阶段

每个阶段单独一个 PR，验收标准是去掉对应基准用例的 `todo` 并保持 `npm run check` 通过。

| 阶段 | 内容 | 去掉的 `todo` | PR / 合并提交 |
|---|---|---|---|
| 0 | 基准对局测试 | — | #12 / `fac8030d` |
| 1 | `timeline.js`；observation 带 `phase`；邻座和死亡数按当时状态算 | `empath-neighbor-dies-later` | #13 / `61de0db5` |
| 2 | `costs.js`、`explain.js`、`constraints.js`；假设按来源计费；重复声明 | `poisoned-repeat` 两项、`duplicate-claim` | #14 / `d386c8b9` |
| 3 | YAML `worldEffects`、`effects.js`；开局修饰、错误登记、传位 | `baron-outsiders`、`spy-recluse-registration`、`imp-starpass` | #15 / `502669ed` |
| 4 | `summary.js`；前端增加座位占比展示 | 新增汇总相关测试 | #16 / `af57bd15` |
| 5 | 核心改为在浏览器的模块 Web Worker 里运行 | — | #17 / `8bb3a205` |

阶段 1 和 2 不依赖 YAML 改动。阶段 2 里投毒者来源的前提先用 `effectType: poison_drunk` 判断，阶段 3 换成了 `worldEffects`。阶段 2–5 的每个 PR 都由不了解实现思路的独立审核者看过，审核意见在各 PR 的评论里。

## 8. 已定的决定

1. **搬到浏览器端运行：已做（阶段 5）。** 核心迁到 `frontend/scripts/deduction/` 并改成 ESM，后端、脚本和测试用 `import()` 加载。`POST /api/deduction/analyze` 保留为回退：浏览器不支持模块 Worker、Worker 出错、或百科数据尚未加载时使用，响应格式不变。接口在一个 `worker_threads` 线程里逐个计算（2026-12-22）：最多 4 个排队、等候最长 30 秒、单次最长 45 秒，空闲一分钟释放线程，节点预算 20000（浏览器是 100000，15 人加 2 名旅行者的局耗时约少四成、前几名局势不变），每个 IP 每分钟 20 次；对应返回 503、504、429 和中文提示。
2. **座位占比显示成百分比：已做（阶段 4）。** 文案写明是"可行局势中的占比"，不称为概率。
3. **代价数值：已用基准局校准（见 4.1），尚未用真实对局校准。** 基准局都是手工构造的。说书人模式有真实身份，之后可以加一个"导出为基准局"的入口。

## 9. 风险

- **旧记录没有阶段信息。** v2 记录和未填死亡阶段的玩家只能按当前状态处理，时间相关的改进对它们不生效。结果里要标出哪些信息是按当前状态判定的。
- **硬约束遇到错误记录。** 已在 3.4 用"不可行但保留"处理，前端需要一个"所有局势都有冲突"的提示。
- **求解器性能。** 世界数乘以传位变体再乘以求解，仍在毫秒到几十毫秒量级；保留 `deduction-validation.test.js` 里的上限测试，并给求解器加节点上限。
- **代价调整引起排序抖动。** 所有数值改动都要过基准测试；真相排名下降视为回归。

## 10. 实施结果与偏差

### 10.1 基准对局的真相排名

| 对局 | 重做前 | 现在 |
|---|---|---|
| `clean-7`、`clean-10`、`evil-false-info`、`duplicate-claim` | 第 1 | 第 1 |
| `empath-neighbor-dies-later` | 第 8 | 第 1 |
| `imp-starpass` | 第 12 | 第 1，唯一 |
| `baron-outsiders` | 并列第 1 | 第 1，唯一 |
| `poisoned-repeat` | 未进前 20 | 第 3（要求前 3） |
| `spy-recluse-registration` | 未进前 20 | 第 3（要求前 3） |

`poisoned-repeat` 中排在真相前面的两个世界是"单夜中毒"和"传位"，它们都与记录相符。

### 10.2 与设计不一致的地方

- **代价数值**：见 4.1 表中括号标注的项。
- **镇民数量规则**：设计里没有。好人自称镇民的人数超过名额时，其中必须有一个酒鬼，否则世界不可行。剧本里有模型未覆盖的开局修饰或换角色能力、或剧本未知时，这条规则跳过。
- **`aliveAt` 的夜晚边界**：第 N 夜死亡的玩家，对第 N 夜获得的信息已算死亡。
- **`duplicate-claim` 的测试断言改过**：7 人局没有外来者名额，两名占卜师声明者不可能有酒鬼，按 3.4 这类世界全部不可行。原断言要求它们出现在前 20 并带一个软假设，与硬约束冲突。现在的断言检查全部世界：两名声明者都是好人时，要么其中一人带酒鬼假设，要么世界不可行并带 `duplicate_claim` 冲突；另有一个 8 人局用例覆盖"酒鬼可用"的分支。夹具的 `expect` 没有改。
- **目录数据**：阶段 5 没有新增接口。笔记页原本就加载完整百科数据，由 `catalog-subset.js` 在主线程裁剪后交给 Worker。

### 10.3 性能

阶段 5 在内置 Chromium 预览里实测：8 人局约 36 毫秒；15 人、8 人死亡（12012 个世界）约 0.9 秒，期间主线程最长卡顿 31 毫秒。同一局走服务端回退接口约 4 秒，而且是同步计算，会阻塞其他请求。

### 10.4 遗留事项

- 只在 Chromium 里验证过。Firefox、Safari 和真机没有测；不支持模块 Worker 的浏览器（如 Firefox 114 之前）走服务端回退。
- ~~"Worker 加载失败后回退到接口"只有单元测试覆盖~~：已在内置 Chromium 里触发（Worker 脚本返回 404 → 控制台警告 → `POST /api/deduction/analyze` → 页面正常出结果）。
- ~~Worker 的单次运行没有超时~~：已加超时 `ANALYSIS_WORKER_TIMEOUT_MS = 20000`（`notes-analysis-client.js`），超时后终止 Worker、这一次回退到接口；这个 Worker 之前回答过就在下一次重新建，从没回答过（多半没加载完）就和加载失败一样，这一页之后都走接口。取消正在进行的分析时仍然重建 Worker：核心是同步计算，只能 `terminate()` 停下；实测新建一个模块 Worker 约 18 毫秒（复用约 1 毫秒），远小于被取消的那次分析，所以保留现状。
- 服务端回退路径慢（见 10.3）。
- ~~`explain.js` 超过 1000 行~~：已按职责拆成 6 个文件（见第 6 节），纯重构，对外导出不变；拆分前后所有基准局的 `analyzeWorlds` / `analyzeAllWorlds` 输出深度相等。
- `npm run deduction:check` 报告有 213 处待同步，重做开始前就存在，尚未处理。
- 首批只有暗流涌动的 7 个角色和涡流写了 `worldEffects`，其余剧本走第 5 节的降级规则。
- 推理核心现在作为前端代码公开提供。

## 11. 否定信息、涡流与红鲱鱼（2026-12-22）

全站审阅发现三处系统性误导，都是把"世界没说的事"当成了"世界否认的事"，或者反过来。对应的基准局是 `bmr-*`、`snv-*` 和 `red-herring-10`。

### 11.1 身份判定是三值的

世界只确定谁邪恶、谁是恶魔，不确定具体身份。`checkers.js` 的 `seatHasRole` 因此回答"是 / 否 / 不确定"：

- 阵营或类型对不上是"否"；
- 善良座位自称该角色，或该爪牙 / 恶魔角色是剧本里唯一的一个，是"是"；
- 其余是"不确定"。

"猜错了""都不是 X"只在答案为"是"时不成立；"猜中 N 个"按"确定猜中的个数"到"可能猜中的个数"的区间判断。肯定类信息（"3 号是祖母"）沿用原来的宽松判定：善良座位自称别的角色不算冲突。`not_role_type_group` 另外支持按角色类型排除（`roleType`，牧师记录的就是类型）。

自称该角色的善良座位也可能是酒鬼，此时"猜错了"成立；剧本里有酒鬼类角色时，求解器会把它列为候选。反过来，选了"2 号是酒鬼"，别人得知"2 号是厨师"的信息就不成立，也要另找解释；涡流在场时则要防止酒鬼让本该为假的镇民信息变成真的。

### 11.2 涡流必须让全部镇民信息为假

`canBeFalse` 判断一条信息在某个世界里能否为假。选用"涡流在场"时，每条不可能为假的镇民信息都要另找解释（来源其实是酒鬼、目标错误登记），找不到就按"无法解释"计 30。剧本里唯一的恶魔就是涡流时，这条规则在每个世界都生效。

实现上是带 `when` 的条目（`explain-problem.js`）：只有选中 `when` 里的全部假设后才需要覆盖。涡流的代价仍是 8：改成 10 或 12，真涡流的基准局 `snv-vortox` 会掉到第 4、第 12。

### 11.3 红鲱鱼

`red_herring` 写在占卜师的 `worldEffects` 里。求解器从"报是但没有恶魔"的目标中选一个善良座位，整局只收一次代价。红鲱鱼每晚都有效，所以涉及该座位的"否"会与它矛盾，需要另外解释（例如那一夜中毒）。被选中的假设推翻的信息不算"成立"，卡片和"争议信息"的统计口径一致。

代价取 7：6 或更低时，"红鲱鱼 + 中毒一夜"会追平或压过 `poisoned-repeat` 的三夜中毒；8 时与"占卜师是邪恶方"并列。

只有占卜信息时，"2 号是恶魔、9 号是红鲱鱼"与反过来的情形无法区分，两者并列是对的。

### 11.4 并列提示

匹配分是与最优局势的差距，信息很少时会有几十个局势同为 96 分。每个结果增加 `tiedCount`（全部可行局势中代价相同的其他局势数），卡片显示"与另外 N 个局势并列"。

### 11.5 未处理

- 肯定类信息不利用善良座位的声明，杂耍艺人的"猜中 1 个"因此仍偏宽松。
- 涡流的"白天没人被处决则邪恶获胜"没有用来排除涡流。
- 黯月初升、梦殒春宵的醉酒 / 中毒来源仍走降级规则，没有写 `worldEffects`。
