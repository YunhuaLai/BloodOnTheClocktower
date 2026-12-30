# 更新记录

每个 PR 一条，新的在前，日期是悉尼时间。「内部」是网站上看不出来的改动。

## 2026-12-30

**改进**

- 手机上的板子页，页头只放剧名图，不再同时有文字的名字和横幅，角色表往上挪了，一屏能多看几行；图上没有的版本号和副标题写在图下面。宽屏的板子页不变。[#228](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/228)

**修复**

- 改过名字的板子，在对局统计里新旧对局算成一行，显示现在的名字；原来会分成两行。[#231](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/231)
- 板子改名以前存下的对局，在首页、对局列表、对局页、分享、复盘报告和「我的」里也写现在的名字；在对局列表里搜，新名字和旧名字都找得到。[#232](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/232)
- 新建对局时，搜剧本名的下拉列表里只写板子的名字和英文名，不再出现改名前的旧名字和没有意义的「item」；输入旧名字仍然选得到。[#231](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/231)

**资料**

- 又有 104 个板子配上了横幅、剧名图和封面，其中 103 个还能看原版角色表：已上架的 197 个里，有横幅的从 48 个增加到 152 个，目录里也换成了横幅。[#229](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/229)
- 「果帝登基」的角色和原版角色表对齐：气球驾驶员、渔夫、入殓师换成占卜师、博学者、煞星，写上房规「果帝的龙椅」，介绍也重写了。[#230](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/230)
- 「异数略算」改名为「异数算略」，「凶诡难辨」改名为「凶诡难辩」，和图上写的一致；搜原来的名字也找得到。[#230](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/230)
- 「果皇登基」改名为「果帝登基」，「梅伊阁诗人」改名为「梅姨阁诗人」，和图上写的一致；搜原来的名字也找得到。[#229](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/229)
- 官方角色之间的相克规则逐条对照钟楼百科的现行版：改了 78 条，例如炼金术士遇到间谍、寡妇或召唤师，异端分子遇到男爵、教父、麻脸巫婆、寡妇或痢蛭，利维坦、暴乱遇到能保护人的角色；补上原来没有的 75 条，例如魔术师遇到军团、食人族遇到管家。[#222](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/222)
- 去掉 15 条不该有的相克规则：把「食人魔」写成「食人族」的两条、和别的重复的 6 条、7 条官方已经删掉的旧规则。[#222](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/222)
- 又去掉 7 条官方已经删掉的旧相克规则，例如食人族遇到罂粟种植者、卡扎力遇到莽夫。[#224](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/224)

**内部**

- 导入剧本 JSON 时不再改动库里已有的相克规则（剧本自己的房规除外）：文字不同的列出来给人对照，同一对角色不会多出一条，编号碰巧一样的别的相克也不会顶掉原来的。[#223](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/223)
- 导入剧本 JSON 时也不再改动库里已有的角色：以前 JSON 里的旧能力会盖掉本站的，没写的提醒和标记会被清空，审核过的角色会被打回重审。现在只补空着的，能力不同的列出来给人对照。[#225](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/225)
- 导入剧本 JSON 时，别的板子的同名房规不再顶掉原来那条：各个板子各有一条，只跟着自己的文件更新，另建的会列出来。[#226](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/226)
- 推理接口的测试不再靠计时：电脑忙的时候，`npm run check` 不会再卡在「排队和超时」那条。[#227](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/227)

## 2026-12-29

**改进**

- 「规则」页重写：按胜负、角色、流程、投票、状态、能力、旅行者分开，加上 5 到 15 人各有几名镇民、外来者、爪牙和恶魔的表；点一条规则，就到讲得更细的那个术语。[#220](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/220)
- 术语写上了英文名，也能按英文名搜到；搜索结果里直接写着这个词的意思。角色能力里，同一个术语只在第一次出现的地方是链接。[#220](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/220)
- 百科里「角色、板子、术语、规则」这一行一直留在屏幕顶部，往下滑也能直接换；换回来时停在原来看到的地方，再点一次当前的标签就回到顶部。[#216](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/216)
- 备份可以粘贴文字导入：在「我的 → 对局备份」里，把另一个浏览器复制出来的备份贴进去就行，和选文件导入一样不会盖掉原有对局。[#215](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/215)
- 在微信里打开时，登录、同设备公共屏幕和自制剧本的打印会说明微信里用不了、改用什么；「对局备份」和分享面板也写明微信里要注意的地方。[#215](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/215)

**修复**

- 角色能力里的「杀死了」「避免死亡」不再有一半被当成术语。[#220](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/220)
- 在微信里点导出、备份和下载不再没有反应：改成复制文字，并说明怎么保存和恢复；复盘的曲线图改成长按保存，小队日历改成复制活动信息。[#215](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/215)
- 不让网页直接写剪贴板的浏览器里，分享链接、房间链接、好友码、昵称、手机上的笔记和自制剧本的链接也能一点就复制。[#215](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/215)
- 用键盘时，弹层上面又开了一个窗口，按 Esc 只关最上面的那个，不再先关掉底下的弹层。[#215](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/215)
- 瞒天过海换角色以前开的对局，「赛后结算」又会自动填上「热气球」玩家开局时的身份和阵营。[#214](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/214)
- 搜角色以前的名字也找得到他，结果里写着「原名」；已经没有板子用的「热气球」页面，会链接到现在的「气球驾驶员」。[#214](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/214)
- 板子页「介绍」里，来自外站的剧名图完整显示，不再被裁掉左右两边。[#217](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/217)

**资料**

- 术语重写了一遍，从 32 个增加到 45 个：写清规则、例子和常见误区，新加胜负、黄昏、黎明、即将被处决、复活、在场、伪装、当作、邻近等；「镇长胜利」并进了「胜负」。由 Claude 写，对照官方百科核对过，不是人工审核。[#220](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/220)
- 新上架 124 个民间剧本，每个都写了一句话简介和介绍，已上架的从 64 个增加到 188 个；还没有自己的图的先显示剧名首字，12 个剧名去掉了作者后缀。简介和介绍由 Claude 写，对照角色能力核对过，不是人工审核。[#217](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/217)
- 从生死狭间、百密一疏、宾至如归、志怪书的首夜里去掉梼杌：他第一个夜晚不行动。戏法师的能力开头去掉多出来的引号。[#217](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/217)
- 去掉作者后缀的 12 个剧本，页面上作者旁边也不再写着带后缀的旧名。[#218](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/218)
- 私货商人换成官方原文和官方图标：原来写的是另一个剧本的房规，夜行者、皇家赌场、蠕动的圣典都跟着错。[#219](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/219)
- 夜行者照原版角色表改：夜间向导不再让说书人告诉爪牙落难少女在场，介绍写明科学怪人只会给恶魔守夜人的能力。[#219](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/219)
- 新上架 9 个带私货商人的民间剧本：十八层地狱、瓦路易基的胡须、惊鸿照影、果皇登基、天外来宝、少管闲事、以身试法、杀手皇后、亡骸密院，已上架的增加到 197 个；其中瓦路易基的胡须、亡骸密院照原版角色表写上了各自的房规。[#221](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/221)
- 私货商人名下的房规只在自己的剧本里显示，不再出现在别的剧本、角色页和自制剧本的相克规则里。[#221](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/221)

**内部**

- 角色文件里记的术语改用单独的词表来认，加术语、改别名不再牵动几千个角色文件；数据校验开始检查术语和规则。[#220](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/220)

## 2026-12-28

**改进**

- 说书人的页面重新排过：分配身份时直接在圆桌上点座位选；魔典每行写着角色、标记和死亡，不只靠颜色分，最多排 20 个座位；电脑上魔典、圆桌和这一步要做的事三栏并排。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 夜间向导一步一屏，标题写着几号和角色，下面的按钮写着下一步是谁；横过来拿手机时，按钮也一直在最下面。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 说书人标死亡和标醉、毒各少点一下；圆桌上选中一个座位，底部的按钮就能直接记死亡。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 多人房间的面板重新排过：二维码和谁到了一眼看得到，点开一个座位再发身份、撤回或释放。每个人收没收到身份只写在点开的座位里，扫码的人看不到。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 赛后结算、复盘报告、历史回放和分享链接重新排过：结算一人一行，点开才填细节；复盘先写谁赢了、怎么赢的，再看恶魔座位占比的曲线。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 做每日推理时把手机横过来，圆桌在左边，选中的人说的话和「提交」在右边，不再盖住座位。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 每日推理的页面上写着「每日推理」，不再只有「第几题」；删除好友的按钮直接写着「删除」。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 首页右上角可以直接登录，登录以后回到首页；登录着的时候不显示。[#206](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/206)
- 首页的「继续这一局」只在今天开的局还没结束时出现（早上 6 点以前算前一天，打过零点也还在）；更早没结束的局在「对局」里。[#206](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/206)
- 首页的「规则速览」搬到百科，和角色、板子、术语并排，首页留一个「规则」入口。[#206](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/206)
- 说书人的圆桌更容易看出谁是什么：爪牙、恶魔和变成邪恶的人整圈填满颜色，其他人淡淡填上；死亡和选中的座位也留着类型的颜色。[#206](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/206)
- 创建对局时，自选角色和传奇角色的「批量添加当前显示」改短成「批量添加」。[#206](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/206)
- 公共屏幕放在横着的手机上时，圆桌在左边、时间和提名在右边，一屏看得全。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 小队详情左上角的返回写着去哪里：从「我的小队」「消息」「车队」进来的，就回到那里。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 角色页顶上显示角色自己的图标，不再只有名字的首字；已上架板子的 676 个角色里有 589 个有图标，其余找不到原图，仍写首字。[#207](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/207)
- 48 个板子的页面顶上换成横幅，「介绍」里放封面，「角色」里可以点开原版角色表，放大看清小字、长按保存（图可能是别的版本，角色以页面为准）；双重人格的页面顶上是剧名图。[#209](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/209)
- 板子目录和首页的三个板子换成画着剧名的横幅，每张一样大，一眼认得出是哪个板子；没有横幅的仍用原来的图，草稿的剧名图不再被裁掉。[#210](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/210)
- 角色目录、板子页的角色表和夜序、相克规则、关联角色、站内搜索和自制剧本里，角色的名字前面都有图标；没有图标的是写着首字的圆，颜色是角色类型的。[#211](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/211)
- 手机上搜索资料时，板子名太长不再把角色的名字挤没。[#211](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/211)
- 64 个已上架板子的介绍重新写过：只说这个板子特有的角色和规则，空话、占位的字和写错的角色都去掉了；草稿里占位的字也清掉，没有介绍的不留空位。[#213](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/213)
- 板子页写出作者，角色页的「在 N 个板子里」也写；没有查到作者的不写。[#213](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/213)
- 板子不再标「民间自定义剧本」这类分级，板子目录的「难度」筛选和排序也去掉了；目录和首页写的是一句介绍。[#213](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/213)

**修复**

- 角色目录显示全部角色时，色带上镇民的人数不再断成两行。[#212](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/212)
- 说书人收起座位、提前天亮、进入夜晚或「停止认领」时手快点了两下，第二下不会再碰到下面的「隐藏私密信息」、打开别人的座位，或者又重新开放认领。[#204](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/204)
- 说书人撤回身份以后，「释放」不会移到手指下面；点开的座位正好没人认领了，会说明为什么关掉；在另一个标签页隐藏私密信息，这边写着的「他已经看过了」也会收起来。[#204](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/204)
- 复盘导出的图片，字体和页面上的一样。[#204](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/204)
- 分配身份的「清空」、「+ 新增能力」和窄屏手机顶上的按钮更容易点中；「提醒标记」的输入框和别的输入框一个样子。[#204](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/204)
- 说书人在电脑上或横过来的手机上打开「多人房间」时，面板四周不再露出魔典，来扫码的人看不到身份。[#202](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/202)
- 连着看几道往日题以后，按一次返回就能离开；打开没有题的日期，手机上也有返回。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 小屏手机上点开信息多的人，他的座位不会再被下面的内容盖住。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 网络慢时打开每日推理，标题不再中途换一次字体。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 从对局的「分享」或「多人房间」去登录，光标直接在邮箱框里，左上角的返回回到那一局；填完邮箱按回车，接着就能输验证码。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 从好友页去登录，登录后按一次返回就能离开。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 保存昵称和签名的时候，如果在别的标签页换了账号，不会写到新账号上。[#200](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/200)
- 连点两下打开一局时，不会再顺手改掉里面座位的醉/毒或状态；换到别的一页、返回列表时也一样。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 连点两下「新增提名」只加一条，不再多出一条空的。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 计时器在走时，换到时间线、推理或夜间向导的下一步，开头不会被计时那一条盖住。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 批量删除对局时，确认框写明要删几局；全选以后再搜索，按钮上的数目跟着变。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 「建我的对局」的核对框在每台手机上都一样，旁边的人看不出你收没收到身份；真的没有身份时，建好以后再告诉你。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 手机横过来看身份和夜间信息，打开的卡片不会再跑到屏幕外面。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 房间里切出去马上又回来，「正在重新连接」不会再多等两秒。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 窄屏手机上，圆桌下面的时间、提名和票数不会再折成三行；右上角的 ⋯ 可以按 Esc 收起来。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 换了账号以后，组队大厅不再留着上一个人的搜索词和筛选；第一次没打开时，几秒后就会再试。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 在「我的小队」点搜索不会再跳到别的页面；创建小队时加了候选剧本，接着按回车不会把它去掉。[#205](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/205)
- 「记一条信息」的速记写完按回车就能写入。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 屏幕矮的手机上，在圆桌点了座位，马上看得到下面的自称、判断和状态。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 弹层开着时，「最近的修改没有保存到本机」的提示也看得到。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 左右滑动一局以后，下一次点按不会没反应；创建对局时改完自选角色的名称，直接点「创建并进入对局」也有反应。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 圆桌超过 15 个座位时，标记不再互相盖住：每个座位留最要紧的两个，其余点开座位后写在下面。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 列表里的自称、座位弹层的折叠标题和创建页的人数更容易点中。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)
- 打着自称去点旁边的按钮，用键盘和读屏软件时不会丢掉位置；推理的进度不再贴着屏幕边。[#201](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/201)

**资料**

- 瞒天过海里的「热气球」换成「气球驾驶员」，和别的板子是同一个角色，以前记的对局照样认得；瓦釜雷鸣、夜半狂欢、美愿成真的介绍里也改成这个名字。[#212](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/212)
- 18 个共用同几张照片的板子换成了各自的封面，在目录里一眼分得清。[#207](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/207)

**内部**

- 加了缺图清单（还有 16 个板子的大图不全、86 个角色没有图标），拿到新图以后一条命令就能全部做好。[#212](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/212)
- 49 个板子的剧名、横幅、封面和角色表大图存进本站（双重人格只有剧名），资料里写着每个板子有哪几张；页面还没有用上。[#208](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/208)
- 对局存储和离线更新、登录和同步的两个浏览器检查脚本在新外观上重新能从头跑到尾。[#203](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/203)

## 2026-12-27

**新功能**

- 可以用 Google 账号登录，和同一个邮箱的登录进的是同一个账号。[#190](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/190)
- 加了「隐私政策」和「使用条款」两页，写明存了哪些内容、谁看得到、怎么删除，页脚和登录卡片都能打开。[#191](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/191)
- 「我的」页可以申请删除账号：14 天内随时能撤销，好友、队友和同房间的人看得到哪天删除；到期后云端的数据永久删除，设备上的对局由你选留下还是删掉。[#192](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/192)
- 一个搜索框同时搜角色、板子和术语：手机上在首页，电脑上每一页的页头都有。[#194](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/194)
- 板子页的首夜和其他夜晚，每个角色后面都写着说书人要做什么。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 角色页和板子页的右上角可以收藏，和目录里是同一份；术语目录可以搜索。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 每日推理可以直接在圆桌上标：点一个座位看他说了什么，再标成善良、爪牙或恶魔；想一次看完所有人的话就换成列表，标记两边共用，电脑上两种并排。[#196](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/196)
- 自制剧本的菜单里可以「清空」，正在拼的还没有保存过时先问一句。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 对局列表可以搜索：按局名、剧本和玩家名字找。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 对局页加「记一条信息」：选谁说的、哪一晚，直接填他的技能结果；速记和文字记录也在这里。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)

**改进**

- 去掉没有内容的描述：板子页和角色页由程序拼出来的介绍、「核心体验」和「特殊关注」，首页入口下的说明，以及手机上术语页的大方块。自己写的介绍照常显示。[#193](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/193)
- 首页的「规则速览」在手机上默认收成一行，点开才展开；电脑上不变。[#193](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/193)
- 换上新外观：夜色底配金色，标题改用宋体，角色类型的颜色全站统一成镇民蓝、外来者青、爪牙橙、恶魔红。其他页面这次只换颜色和字体。[#194](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/194)
- 首页重新排过，最上面就是正在进行的那一局，点一下接着记。[#194](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/194)
- 导航改成首页、百科、对局、组队、我的五项，手机上固定在屏幕底部；角色、板子、术语在「百科」里切换。[#194](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/194)
- 百科重新排过：目录按角色类型和术语分类分组；板子页在手机上分「角色、首夜、其他夜晚、介绍」四个标签，电脑上并排显示，点一下角色名就在原地看能力。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 从目录点进一个角色或板子再返回，回到原来的位置，展开过的列表也还在。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 自制剧本单独成了一屏，从板子目录最下面进；存过的版本和发出去的链接照常能打开。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 板子目录改用小张的配图，手机上打开时要下载的图不到原来的一半。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 打开不存在的网址时，是一面停在四点零四分的钟，下面可以直接去首页、角色、板子和术语。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 组队的页面重新排过：手机上最上面就是四个标签，名单左边是日期；小队详情、创建和编辑整屏显示，下一步要做的固定在屏幕底部；分享、二维码、导出日历和招募文案在右上角的 ⋯ 里。[#197](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/197)
- 组队的名单可以只看「本周」；从小队详情返回时，搜索词、筛选和位置都还在。[#197](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/197)
- 公共圆桌画成钟面：自己的座位是金色，指针指着正在被提名的人，超过十五人时里外错开坐，名字看得清；投到大屏幕时，剩余时间、当前提名、得票、最高和处决门槛用大字写在右边。[#197](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/197)
- 玩家手机上的房间页重新排过：身份和夜间信息盖在圆桌上面看，不再推动页面；提名和举手固定在屏幕底部；换座位、退出座位在右上角的 ⋯ 里。[#197](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/197)
- 说书人发来或改了身份以后，手机上不再写「身份已送到」「身份有更新」，旁边的人看不出谁收到过；自己打开「按住查看身份」才看得到。[#197](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/197)
- 「我的」重新排过：最上面是昵称和三个数，下面一行一项；账号和同步、好友、详细统计、成就、角色图鉴、常用玩家、对局备份、本机存储各是单独一屏，返回时还在原来的位置。[#196](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/196)
- 隐私政策和使用条款改成先说重点，其余每节一行，点开看；正文没有改。[#196](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/196)
- 板子页的介绍里写着一共有多少个角色；读屏软件能读出夜序里每个角色的类型。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 对局页顶上收成一行：返回、撤销、阶段、防窥和「更多」。重做、计时器、待确认、剧本、分享、结束对局等都在「更多」里，座位一打开就看得到。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 玩家的列表和圆桌重新排过：列表每一行直接改自称、醉/毒、状态和判断，点座位看全部记录；圆桌最多排 20 个座位，点座位在下面直接改。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 座位里的判断、状态和醉/毒一下就能选中，不用一个个点过去。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 对局大厅改成一行一局，创建对局用圆盘选人数和自己的座位。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)
- 电脑上的对局页分成列表、圆桌、时间线和推理三栏。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)

**修复**

- 玩家对局里，自称换成别的角色、清空或撤回以后再改回来，他之前每晚的记录会跟着回来，推理和回放也读得到。[#189](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/189)
- 页头的搜索框，改完字马上按回车，打开的是新搜的第一条，不再是上一次的结果；资料还没加载完时，等加载完再打开。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 更新标题字体以后，设备上存着的旧字体会删掉，不再一直占着地方。[#195](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/195)
- 登录以后，手机底部导航里「我的」的图标不再消失。[#196](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/196)
- 隐私政策里跳到某一节的链接，网络慢时也马上有反应；断网时点它，正文不会变成报错。[#196](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/196)
- 手机上点开板子页最下面的角色，能力不再被「用这个板子开一局」挡住。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 打印板子页时，夜序、介绍和每个角色的能力都摊开，不印导航和按钮；用着深色外观也按浅色打印。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 自制剧本同时开着两个标签页时，各自保存的版本都留着；存着的版本里有坏的，页面照样能打开。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 自制剧本导出再导入，和别的角色英文名相同的角色不再变成那个角色。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 横着拿手机时，目录的搜索和筛选不再一直占着小半个屏幕。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 「暗夜公爵」等几个改版的旅行者，在角色目录里搜得到，也列得出来。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 按住 Ctrl 点搜索结果里的「全部 N 个角色」，新标签页里就是这些角色，原来的页面不变。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 首页点开「规则速览」，卡片下面不再多出一截空白；还没有录入角色的草稿板子，手机上写明「0 个已录入角色」。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 网慢时，板子页的夜序补上说明，手机上正在看的一行不再往下跳。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 网站更新后，还开着的旧页面不会再删掉新页面存下的标题字体。[#199](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/199)
- 直接打开一局对局、创建对局或别人分享的对局时，页头和底部导航不再先闪一下；网慢时先看到的是返回和「正在加载资料」。[#198](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/198)

## 2026-12-26

**新功能**

- 对局列表加「导入备份」，首页的同名链接直接打开这里。[#184](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/184)
- 板子页加「用这个板子开一局」。[#177](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/177)
- 浏览器里的脚本报错、页面打不开和推理出错，会记到 Supabase 给站长看。[#175](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/175) [#180](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/180)

**改进**

- 角色页把能力原文提到最前，去掉模板句，加上相克规则、夜间提醒和英文名。[#177](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/177)
- 手机返回键先关弹层，再回对局列表；点输入框不再放大整页。[#178](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/178)
- 角色资料可以登记旧名字，改名后旧对局仍认得出他；按名字认角色时先找本局的。技能记录只在用户自己改名字时清空。[#181](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/181)

**修复**

- 复活的人以前死着的那几天不再算成活着，当天的存活人数和票数门槛不再跟着变。[#173](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/173)
- 角色页的「所属剧本」里，没有分级的板子显示「未分级」，不再空白。[#183](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/183)
- 用拼音重打一个人的身份，打回同一个角色时，他每晚的记录不再被清空。[#186](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/186)

**资料**

- 修正审阅中核实的分级、术语、夜序、名字和相克问题。[#179](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/179)
- 相克规则换成现行写法，去掉术语的占位提示和乱码英文名。[#182](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/182)
- 半兽人、炼金术士、巫师改回官方现行版。[#185](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/185)
- 补上四个板子的出处。[#183](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/183)

**内部**

- 新增这份更新记录，README 写明现有功能；精简 `CLAUDE.md`，细节移到 `docs/`。[#187](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/187)
- `CLAUDE.md` 改正角色改名后旧对局会怎样，并写明改名字的输入框不能边打字边写进对局。[#188](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/188)

## 2026-12-25

**新功能**

- 多人房间：玩家可以用座位表一键建自己的对局，说书人可以把夜间信息发到玩家手机。[#167](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/167)
- 多人房间：玩家用手机提名和举手，说书人确认后才记入对局。[#169](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/169)
- 多人房间：实时更新、等候室，以及默认关闭的公开举手。[#170](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/170)
- 每日推理换成用暗流涌动真角色出的逻辑题，一天一道，有单独的页面和首页入口。[#168](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/168)

**改进**

- 世界线推理：信息点名的角色要和自称、爪牙身份对得上。[#171](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/171)
- 健康检查会核对数据文件是否齐全，服务重启前先处理完进行中的请求。[#176](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/176)

**修复**

- 被处决或流放后又复活的人，不再被以前那天的记录重新标死。[#172](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/172)
- 推理接口收到的中文不再偶尔变成乱码。[#176](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/176)

**内部**

- 测试收尾删除临时目录时会重试，不再偶发失败。[#174](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/174)

## 2026-12-24

**新功能**

- 多人房间：说书人核对后把身份发到玩家手机，玩家按住才显示。[#166](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/166)
- 多人房间：座位跟着玩家走；说书人可以释放和停止认领，玩家可以退出、换座、回来。[#165](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/165)
- 首页和对局页加「加入房间」，说书人的开房按钮移到页面顶部。[#163](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/163)
- 可能分出胜负时提示说书人；结束后直接进入结算，内容按魔典预填。[#160](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/160)

**改进**

- 说书人页：点座位在弹层里编辑，开局先显示分配身份，白天写明昨夜死亡。[#159](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/159)
- 夜间向导越过今晚不行动的死者；恶魔死后点一下就能选接任者；恶魔选中的人可能不死时给出提示。[#162](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/162)

**修复**

- 随机分配抽到男爵等会改人数的角色时，发出的人数符合规则。[#158](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/158)
- 对局结束后又继续时，同一阶段里之后的变化也会进历史回放。[#161](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/161)

**内部**

- 多人房间的数据库权限检查接进 `npm run check` 和 CI。[#164](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/164)

## 2026-12-23

**新功能**

- 夜间向导：点一下就把死亡、中毒、醉酒标到魔典，到期自动恢复；手动标的「清醒」不会被改回。[#142](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/142) [#148](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/148)
- 夜间向导：7 人及以上的首夜加「爪牙信息」「恶魔信息」两步；爪牙和恶魔互不相识时，军团彼此也不认识。[#144](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/144) [#150](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/150)
- 夜间向导：分配角色后也列出本局的传奇角色。[#136](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/136)

**改进**

- 夜间向导：又有 27 个角色可以一键标中毒、醉酒，并补上夜序里漏排的角色。[#151](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/151) [#153](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/153)
- 夜间向导：来源自己中毒、醉酒后恢复，他造成的中毒、醉酒自动继续。[#152](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/152)
- 大局里打字快时不再卡住；对局多时，云同步不再卡住页面。[#154](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/154) [#137](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/137)
- 开局检查按在场角色算人数，男爵、教父、小怪宝等不再误报。[#138](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/138) [#143](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/143)
- 世界线推理：来源死亡后中毒、醉酒立刻结束，爪牙都死了就没人能下毒。[#145](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/145)
- 世界线推理：状态标「?」的玩家按死活不明处理，不再当成已死。[#147](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/147) [#149](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/149)
- 已上架板子打不开的配图换成新图，全部配图存到本站。[#135](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/135) [#155](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/155) [#156](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/156)

**修复**

- 隐私遮罩开着时，时间线不再露出真实技能；撤销不会撤掉遮罩；开关只留在本机，不随云同步。[#133](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/133) [#140](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/140) [#143](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/143)
- 重新随机分配前先确认，不再直接换掉手工填的内容。[#133](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/133) [#141](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/141)
- 没保存的赛后结算，关掉窗口后内容还在。[#133](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/133) [#140](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/140)
- 没有夜序的对局，首夜不再列出当晚不该行动的角色。[#130](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/130) [#132](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/132)
- 自己死亡当晚才处理的步骤不再标灰。[#139](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/139)
- 以用户身份走查全站，修掉一批小问题。[#134](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/134)

**资料**

- 已上架板子的角色全部对照中文原文核对完：这两批共 160 个，并补上 12 个板子的夜序。由 Claude 核对，不是人工审核。[#129](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/129) [#131](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/131)
- 变脸师当晚获得能力时，告诉他是谁的能力；异教徒记录加入的阵营；落叶、椰树补全提醒。[#146](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/146) [#139](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/139)
- 去掉「决战利维坦」简介里的「测试」。[#157](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/157)

## 2026-12-22

**新功能**

- 成就系统：25 项成就、成就墙和解锁提示。[#105](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/105)
- 说书人夜间向导：一步一屏记完技能和告知，一键天亮 / 入夜。[#113](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/113)
- 角色、板子、术语的详情页由服务端直接带内容下发，每页有自己的标题和简介；不存在的地址返回 404，并提供站点地图。[#118](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/118)

**改进**

- 每局对局单独存放，重复的快照只存一份，本机占用大幅减少；恢复备份不再出现重复对局。[#109](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/109)
- 首次打开要下载的资料从约 3 MB 降到约 1 MB，断网能力不变。[#114](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/114)
- 网络一直没有响应时，详情页约 3 秒后改用本机资料。[#116](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/116)
- 世界线推理：修正否定类信息、涡流和红鲱鱼的判断。[#107](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/107)
- 世界线推理：黯月初升、梦殒春宵按每个角色自己的规则判断中毒、醉酒。[#111](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/111)
- 世界线推理：计入旅行者，笔记页的「醉/毒」「清」标记开始生效。[#121](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/121) [#122](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/122)
- 组队和好友限频限量；推理接口排队、限流，不再拖住整个网站。[#106](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/106)

**修复**

- 「创建对局」直达建局表单，夜间向导不再丢输入，慢请求不再盖住后来打开的百科页。[#112](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/112)
- 没改过的对局不再误报云同步冲突。[#125](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/125)
- 推理关系图、自制剧本的搜索列表和打印页恢复应有的样式。[#108](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/108)
- 隐士不再被误改名成「陌客」。[#124](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/124)

**资料**

- 对照中文原文核对已上架板子的角色，四批共 321 个。由 Claude 核对，不是人工审核。[#117](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/117) [#119](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/119) [#120](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/120) [#128](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/128)
- 普查开局资料，不该直接发的角色不再被随机发到。[#123](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/123)
- 空中飞人告知时写明每名玩家是哪种类型；交换师第三晚起每晚都能互换；糊涂蛋、精神分裂、烽烟的告知改正。[#126](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/126) [#127](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/127) [#115](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/115)

**内部**

- 修好两个跑不到尾的浏览器检查脚本。[#110](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/110)

## 2026-12-21

**新功能**

- 组队详情加「复制招募文案」。[#100](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/100)

**改进**

- 角色详情、对局页首屏和百科页重新排版。[#101](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/101)
- 宽屏下对局页分成两栏；对局房间加首页和组队入口。[#102](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/102)
- 登录和云同步入口统一到「我的」页顶部，登录后回到原来的页面。[#103](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/103) [#104](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/104)

**内部**

- 好友与组队的数据库检查接进 `npm run check`。[#100](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/100)

## 2026-12-20

**新功能**

- 好友：申请与管理、在线状态、多人房间邀请。[#92](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/92) [#93](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/93)
- 组队大厅：发布小队、报名和候补。[#95](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/95)
- 组队大厅：报名审核、好友邀请、剧本投票和站内通知。[#96](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/96)
- 组队大厅：一键开局、发布复盘、原班再约、固定车队和周期活动。[#97](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/97)
- 组队大厅的状态、审核、投票和消息自动更新。[#99](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/99)

**改进**

- 好友可以按昵称搜索，房间内可以复制链接。[#94](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/94)

**修复**

- 刷新组队大厅后马上编辑公告，不再丢输入。[#98](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/98)

## 2026-12-19

**新功能**

- 对局页加防窥、实战速记、待确认清单和屏幕常亮；百科目录可以收藏。[#86](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/86)
- 推理关系图、重跳提醒和世界线证据对照。[#87](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/87)
- 夜间遗漏复核和状态提醒。[#88](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/88)
- 自制剧本：编辑、历史版本、分享和打印。[#89](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/89)
- 第一版每日推理、角色图鉴、成就和本机好友车队。[#90](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/90)

**修复**

- 自制剧本改名后，首次选的角色不再丢失；历史版本的排序改正。[#91](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/91)

## 2026-12-15

**新功能**

- 「我的」页：统计、备份、云同步、分享链接和账号集中到一处，对局首页随之精简。[#85](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/85)

## 2026-12-13

**新功能**

- 讨论和私聊倒计时、笔记遮挡、对局归档。[#52](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/52)
- 每个阶段自动存快照，每条信息可以设定谁能看到，公开分享只含公开信息。[#58](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/58)
- 身份声明历史：改口、纠错、撤回。[#59](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/59)
- 私聊记录和转述来源。[#60](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/60)
- 推理页：记录复核提醒、临时假设、方案对比，以及候选目标的结果划分。[#61](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/61) [#63](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/63) [#64](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/64) [#66](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/66)
- 赛后结算、分视角历史回放、复盘曲线和脱敏导出。[#65](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/65) [#67](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/67) [#68](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/68)
- 说书人：第一版夜间行动向导、大字展示、智能身份配置和相克复核。[#69](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/69) [#70](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/70)
- 同设备公共圆桌和白天倒计时。[#71](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/71)
- 多人房间：扫码查看公共圆桌，匿名认领座位。[#72](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/72)
- 个人统计，玩家和说书人分开算。[#73](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/73)
- 分享链接可以管理和撤销，同一局可以对照多个视角复盘。[#74](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/74)
- 可以部署到 Vercel，同时保留 Render。[#84](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/84)

**改进**

- 首页加夜景插画，目录和对局界面更简洁。[#77](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/77)
- 推理页逐条说明信息有没有用上，并标出近似的结果。[#62](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/62)
- 离开页面前先保存笔记，写入失败时提醒并可以重试。[#75](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/75) [#76](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/76)
- 30 个角色改为分阶段录入；工程师切换目标类型前先确认。[#79](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/79)
- 删除提名后的「撤销」并入全局撤销。[#54](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/54)
- 换座的下拉框加上标签，撤销和重做按钮加大。[#56](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/56)
- 可以清理旧版笔记留在本机的副本。[#57](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/57)

**修复**

- 用旧版页面打开新格式的分享链接时提示升级，不再只说「数据无效」。[#53](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/53)
- 提示音第一次在离线时使用也能响。[#55](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/55)

**资料**

- 补录 46 本中文剧本（草稿），夜序是推算的，页面上有标注。[#78](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/78) [#82](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/82)
- 复核七个角色，校正提夫林的推理。[#80](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/80)
- 补全传奇角色资料，导入剧本时不再混淆同名角色。[#81](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/81)

**内部**

- 新增离线更新、跨账号和房间隔离的验收脚本。[#83](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/83)

## 2026-12-12

**新功能**

- 对局可以逐步撤销和重做，每局最多 50 步。[#50](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/50)
- 常用玩家名单、快速开局和局内换座。[#51](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/51)

**改进**

- 云同步检查对局的格式版本，过期或不兼容的写入不再覆盖云端对局。[#48](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/48) [#49](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/49)
- 各账号的对局在本机分开存放。这项没有 PR，是直接提交的 [293377ef](https://github.com/YunhuaLai/BloodOnTheClocktower/commit/293377ef)。

## 2026-12-10

**新功能**

- 云同步：邮箱登录后，对局在手机和电脑之间共享。[#45](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/45)
- 对局分享链接，30 天内有效，对方不用登录。[#47](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/47)

**修复**

- 深色模式里三处看不清的文字和按钮。[#46](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/46)

## 2026-12-09

**新功能**

- 自选角色可以导入官方剧本工具的 JSON。[#42](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/42)
- 可以安装到手机主屏幕。[#43](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/43)
- 深色模式，默认跟随系统，也可以手动切换。[#44](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/44)

**改进**

- 首次打开更快：需要的文件提前一起下载，对局页的代码用到时才加载。[#41](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/41)
- 笔记保存失败时，页面上会提示。[#40](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/40)

**内部**

- 每个 PR 自动运行构建和检查。[#40](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/40)

## 2026-12-07

**新功能**

- 断网时也能打开网站和对局笔记。[#39](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/39)

**改进**

- 百科资料下载量变小，没有变化时不重复下载。[#38](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/38)

## 2026-12-03

**改进**

- 旅行者流放的后续：手动处决名单不再列出旅行者，中途加入的旅行者不影响之前几天的人数。[#37](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/37)

**修复**

- 提名面板的一批小问题，例如同一人两次提名票数并列时的标记。[#36](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/36)

**资料**

- 按原文重新判断哪些角色会让信息出错，去掉误报，找回漏掉的。[#34](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/34) [#35](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/35)

## 2026-12-02

**新功能**

- 提名旅行者按流放处理，和处决分开。[#32](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/32)
- 投票格标出死人，自动标记死人票已用；同一张死人票重复使用时提示。[#24](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/24) [#31](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/31)
- 提名卡片折叠成一行，直接标出票数、门槛和是否上处决台。[#23](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/23) [#25](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/25)
- 删除提名后可以撤销。[#26](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/26)
- 玩家状态加「白」，表示白天因技能死亡。[#22](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/22)

**改进**

- 时间线里每天的投票摘要改成一条提名一行。[#27](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/27)
- 快速标签精简，手机圆桌的座位上显示角标。[#21](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/21)

**修复**

- 撤销删除提名后，不再带回过期的死人票标记。[#30](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/30)

**资料**

- 清理过期的推理资料，保留真正会造成中毒的角色。[#33](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/33)

**内部**

- 白天处决和死亡记录的规则只留一份实现，笔记页和推理共用。[#28](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/28) [#29](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/29)

## 2026-12-01

**新功能**

- 提名和投票自动保存，不用再点按钮。[#10](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/10)
- 世界线推理重做：按得知信息那一刻的局面判断，用最省的假设解释错误信息。[#13](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/13) [#14](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/14)
- 世界线推理显示每个座位是邪恶、是恶魔的占比。[#16](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/16)

**改进**

- 角色对推理的影响写在角色资料里，不再写死在代码里。[#15](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/15)
- 推理改在浏览器后台计算，超时或加载失败时改用服务器。[#17](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/17) [#19](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/19)

**修复**

- 移除旅行者后，投票、提名和技能记录仍对着原来的玩家。[#11](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/11)

**内部**

- 新增推理基准对局，拆分推理代码，加入 `CLAUDE.md` 和推理设计记录。[#12](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/12) [#20](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/20) [#18](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/18)

## 2026-11-30

**新功能**

- 阶段选择器：点页头的阶段文字，直接跳到任意一天或一夜。[#9](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/9)

**改进**

- 建局更快：常用板子直接点选，沿用上一局的设置。[#4](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/4)
- 对局页改版：「总览」和「玩家」合并、改了就存，推理页显示自动分析，时间线随日夜变化。[#5](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/5) [#6](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/6) [#7](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/7)

**修复**

- 时间线的玩家更新只写真正改动过的内容。[#8](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/8)

## 2026-11-25

**新功能**

- 记录每名玩家的死亡时间和原因，死人票用过后自动标记。[#2](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/2)

**改进**

- 对局、百科目录、导航和首页按手机单手使用重新调整。[#3](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/3)
- 技能录入可以点座位选人；重写能力数据生成规则，减少填错的字段。[#1](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/1)

**修复**

- 最高票平票时无人处决；某天的票数门槛不再受之后几天的死亡影响。[#2](https://github.com/YunhuaLai/BloodOnTheClocktower/pull/2)

## 2026-04-18 至 2026-11-23

这段时间没有用 PR，以下按提交记录概括。

- 4 月：网站建立，有角色、板子、术语页和对局笔记；资料改存为 YAML，可以导入导出官方剧本 JSON；加入说书人模式，部署到 Render。
- 5 月：魔典视图、随机分配、夜间流程、提名投票记录和第一版世界线推理；支持传奇角色和旅行者。
- 6 月：批量导入剧本，相克规则改为独立资料，板子页重新排版。
- 8 月：备份恢复，资料加载提速，改进选角、推理和说书人工具。
- 10 月：自由模式，记录中途获得的能力。
- 11 月：技能记录按阶段填写，可以点选座位和角色；说书人能看到按真相给出的建议。
