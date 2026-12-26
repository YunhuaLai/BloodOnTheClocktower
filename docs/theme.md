# 浅色和深色配色

改 `frontend/styles/` 的颜色或外观切换之前先读。由 `tests/theme.test.js` 检查。

- 所有颜色都是 `frontend/styles/theme.css` 里的变量（浅色一套，深色两份相同的副本：跟随系统 + 手动选择）。
- 其他 CSS 里不要写颜色字面量（`tests/theme.test.js` 会检查，命名颜色和 `rgb()` / `hsl()` 等也算），新颜色先在 theme.css 加变量并给出深色值。
- 例外只有在两套配色下都固定为深色的几处（首页的深色卡片、说书人隐私遮罩、已投的死人票、一个下拉箭头），按「文件 + 选择器 + 声明」登记在该测试的 `SANCTIONED_LITERALS` 里；这些深色底上的文字和按钮不要用 `--ink` / `--on-fill`（它们随配色反转）。
- 实心色块上的文字用 `--on-fill`（金色块用 `--on-gold`），不要用 `#fff` 或 `--surface`。
- 外观选择存在 localStorage 的 `botc-theme`，由 `<head>` 里的普通（非 module）脚本 `scripts/theme-boot.js` 在首帧前应用，切换按钮在 `scripts/theme.js`
