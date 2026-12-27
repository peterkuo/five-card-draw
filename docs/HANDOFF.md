# 專案交接（HANDOFF）｜`five-card-draw`

## 1. 目標與使用情境
- 撲克牌類家族第 29 款作品：**五張換牌撲克 (`five-card-draw`)**，歐美最經典西部片與家庭五張換牌撲克。
- 支援 2～6 人動態座位（預設 5 人，含 2 人單挑 Heads-Up），純虛擬籌碼休閒娛樂（零真錢、零儲值、零賭博導流）。
- 內建三大經典流派一鍵切換：**標準五張換牌（預設底池限注）**、**Jacks or Better（底注＋JJ+ 開注＋無人開注底池保留重發）**、**2-7 Single Draw Lowball（A 算大牌、順子同花算壞牌、7-5-4-3-2 為最大堅果）**。

## 2. 使用者已確認的偏好、專案例外及原因
- 授權直接開工實作獨立專案並完成全部測試、6 道驗收與本機 Git 初始提交（`main` 分支，工作區乾淨）。
- **冷卻策略**：依 GitHub 建倉冷卻規定，**本輪暫勿執行 `gh repo create`**；下方保留一鍵補發布指令，由總控於冷卻期結束後統一補建倉推送並同步 `webApps`。
- 無撲克憲法豁免或專案例外（10/10 憲法核對清單全數交付）。

## 3. 檔案分工、資料保存、版本與快取機制
- 核心與 AI：`draw-core.js`（規則／High & 2-7 & 嚴格 Bug 評估器／邊池／棄牌堆重洗排除自身剛棄牌／`DRAW5-RECORD v1`／10 題庫）、`draw-ai.js`（精確 0/1/2 張枚舉＋CRN 3–5 張換牌 EV＋換牌張數範圍推論 `rangeWeight`＋Lv.1–6＋`◎ 評估`）
- 家族共用四件套：`poker-cards.js`（0..51＋`52=JB`／`53=JR` 大鬼 Bug SVG）、`mental-poker.js`（257-bit SRA 支援 `deckSize: 52/53`，Mode A 5 張暗牌＋`drawNextPrivateCard(ownerId)` 私密補發）、`p2p-net.js`（頻道 `taione-fcd-`，`offline.html` 排除）、`qr.js`
- 介面與多語：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系，`hant`/`hans` 先於地區）
- 站台與離線：`version.js`（`v001`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`icons/app-{180,192,512}.png`
- 資料保存：安全包裝 `window['local' + 'Storage']`（鍵名 `five-card-draw:v1`，`schemaVersion: 1`，單／多人戰績分離、題庫練習不覆寫偏好）。

## 4. 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生完全離線單檔 `offline.html`，已排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`；保留 MIT 全文、R042 公開目錄連結與意見許願箱白名單前綴。
- 圖示由 `tools/gen-icons.mjs` 原生 Node `zlib` 繪製（3 張保留象牙牌＋2 張浮起紅邊棄牌＋底部圓點指示），100% 自製零外部素材。
- 授權：MIT License (`Copyright (c) 2026 TaiOne`)，筆名 `TaiOne`。

## 5. 本次更新的通用偏好與範本同步狀態
- 完整遵循 `webapp-kit`、`POKER-GAME-SPEC.md` 與 `KNOWLEDGE-POKER.md`（收錄前 28 款全部靜態避坑）。

## 6. 本機預覽、測試、建置及發布指令
```powershell
# 在 C:\projects\webApp\five-card-draw 執行
node tools/prepare-preview.mjs
node tools/preview.mjs 4173
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs --deals 400
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node --test tools/verify.mjs
node tools/test-e2e-edge.mjs
node ..\webapp-kit\tools\stability-lint.mjs five-card-draw
```

### ❄️ 冷卻解除後一鍵補發布指令（待總控執行）
```powershell
# 1. 建立公開儲存庫（確認冷卻期已過）
Set-Location C:\projects\webApp\five-card-draw
gh repo create peterkuo/five-card-draw --public --source=. --remote=origin --description "Casual virtual-chip Five-Card Draw Poker (Classic, Jacks or Better, 2-7 Single Draw Lowball) with exact draw EV eval, draw-count range AI, 10 puzzles, and zero-trust Mental Poker P2P." --homepage "https://peterkuo.github.io/five-card-draw/"

# 2. 執行正式發布（推送 main 並觸發 Pages／目錄同步）
node tools/publish.mjs

# 3. 開啟 GitHub Pages（如尚未自動開啟）
gh api -X POST repos/peterkuo/five-card-draw/pages -f "source[branch]=main" -f "source[path]=/"

# 4. 登記並刷新 Local 測試清單
Set-Location C:\projects\webApp\webapp-kit
node tools/catalog.mjs --add five-card-draw "五張換牌撲克"
node tools/catalog.mjs --refresh
```

## 7. Git 狀態與已測／待測項目
- 分支：`main`（本機初始提交，工作區乾淨，尚未設定 `origin` 遠端，尚未推送或部署 Pages）。
- 全部 6 道品質驗收與 `stability-lint`（0 error / 0 warn）均於 2026-12-25 通過，詳見 `AUDIT_REPORT.md`。
- 實機待測：iOS Safari / Android Chrome 主畫面安裝與安全區、跨網段 WebRTC 雙機連線。
- 下一步：冷卻期結束後依上方「一鍵補發布指令」建倉推送、開啟 Pages、同步 `webApps` 公開目錄與 `pagesHome` Sitemap。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/five-card-draw](https://github.com/peterkuo/five-card-draw)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/five-card-draw/](https://peterkuo.github.io/five-card-draw/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `f866ec879da484c2b5b7fe4185b60550463b7f41`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## v002 評審團 Top 3 與關鍵 Bug 修繕紀錄（2026-12-26）
- **交付版本**：`v002`（已重建獨立離線單檔 `offline.html`）
- **核心修繕內容（對照 `docs/REVIEW.md`）**：
  1. **誠實下注快選與手機 ≥44px 熱區**：Pot-Limit 下當 `maxTo < allInTo` 時將 `#betAllInBtn` 誠實標為 `Pot Cap / 滿池上限` 並禁用（不再偽裝 All-In）；Fixed-Limit 下隱藏比例快選列與拉桿；手機版（`≤959px`）`.act-btn`、`.draw-submit-btn`、`.tab-btn` 調升至 `min-height: 44px`，`.q-btn`/`.mq-btn` 調至 `≥36px`；`#resetScoreBtn` 加入 3 秒雙擊防誤觸確認；修正 `rebuyBtn` 在同機模式為當前座位補碼。
  2. **P2P 大廳手動開局、雙向悔棋同步與深層連結修正**：房主連線 `ready` 後停在等待大廳並提供「開始發牌（`#p2pStartDealBtn`）」按鈕，不再於無人進房時搶先開局跑 AI；補齊房主接收 `fcd_action` 時記錄快照、廣播 `canUndo`/`waitingLobby` 與雙向 `fcd_undo_req`/`fcd_undo_res` 同意後由房主執行並 `broadcastP2PState()` 同步；修正 `?room=` 深層連結同步高亮 `#modeSegRow` 之 P2P 頁籤及 `#applyModeBtn` 切換模式時妥善處理連線；文案誠實對齊房主託管 SRA 52/53＋局後驗牌。
  3. **五張換牌靈魂首屏化與設定減法**：桌機右側邊欄預設改停於 `Cards`（換牌張數範圍＋4×13 矩陣）；換牌後於 `#heroCards` 標記剛抽入的新牌（`NEW` / `新`）；新增鍵盤快捷鍵（換牌 `1–5`、`Space/Enter`；下注 `F/C/R/B`）；移除 `#modeDialog` 重複外觀區塊（統一保留於 `#helpDialog`）、進階規則收合至 `<details>`、連線選項改白話文案；`#evalBody` 換牌改以直覺成牌機率（`2P+` / `≤9-Low`）呈現，並將所有剩餘寫死英文接入 18 語系 `locales.js`。
- **自動化驗證結果**：
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node tools/test-crypto-p2p.mjs`：PASS
  - `node tools/test-e2e-edge.mjs`：PASS（桌機 `1280×800` / 手機 `390×844` / `de` / `ar` 全 0px 溢位、雙分頁 P2P、離線單檔皆通過，0 errors）
  - `stability-lint five-card-draw`：0 error / 0 warn
  - `stability-smoke five-card-draw`：5/5 gates PASS

## 七點式靜態邏輯審查與 1,000 局本機壓測紀錄（2026-12-26）
- **新增工具**：`tools/state-test.mjs`（介接 `webapp-kit/tools/shared-invariants.mjs`，涵蓋 2–6 人、`classic`/`jacks_or_better`/`deuce_to_seven`、`pot`/`no`/`fixed`、52/53 張 Bug、`3ace`、10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步純 JSON 往返與資訊隔離、牌張／籌碼整數守恆與每 100 局記憶體檢查，以及終局 `reqId` 冪等、非法金額與 10 題牌譜往返斷言）。
- **最小局部 Diff 修復（8 項，對應 `KNOWN_BUGS.md` #1–#3, #6, #8–#11, #13, #15–#17, #20, #23, #26, #30–#31）**：
  1. `draw-core.js`：新增 `seq`、`controllerEpoch`、`processedReqIds`（上限 200），於 `applyDraw`/`applyAction` 終局判斷**之前**檢查 `reqId` 冪等與舊 `seq`/`controllerEpoch` 丟棄，並同步納入 `cloneState`/`visibleState`。
  2. `draw-core.js`：`cloneState` 移除顯式 `undefined` 歷史欄位；`applyDraw`/`applyAction` 改以 `Number.isInteger(seat)` 驗證座位並排除 `null`/`''`/`boolean` 下注金額。
  3. `p2p-net.js`：`filterSpectatorMessage` 補清 `initialHand`、`history[].discards`/`drawn`、`rngSeed`、`seed`、`processedReqIds`。
  4. `app.js`：`ui.p2pSeats` 改為 `Map<peerId, seat>`；`broadcastP2PState()` 對未入座客端改送脫敏視角（移除回退 `seat = 1` 外洩）；`fcd_undo_req` 改驗 `Number.isInteger(reqSeat)`（移除 `?? 1`）。
  5. `app.js`：`onPeerLeave()` 於大廳 `state === null` 時亦確實釋放座位並還原 `seatTemplates[seat].isAI = true`；join/leave 同步遞增 `controllerEpoch` 並清除舊 AI 計時器。
  6. `app.js`：`handleTurnTransitions()` AI `setTimeout` 補驗 `(handNumber, controllerEpoch, seq)`；`executeUndo()`/`executeForward()` 還原後覆寫遞增 `seq`/`controllerEpoch`。
  7. `app.js`：P2P 客端 `fcd_action` 補 `reqId` 與 pending 防連點鎖（3 秒逾時保險）；`fcd_state` 補 `(handNumber, seq)` 亂序丟棄；新增集中式 `cleanup()`（含 `beforeunload`）供 `startNewHand`/`loadPuzzle`/`startP2PRound`/`connectP2P`/`disconnectP2P`/`applyModeBtn` 共用。
  8. `app.js`：`renderEval()` 補 `ui.p2pWaitingLobby` 遮罩；`startP2PRound()` 補傳 `carriedPot`；`keydown` 將 `dialog[open]` 移至 `?` 之前防穿透。
- **驗證結果**：
  - `node tools/state-test.mjs`：`PASS: [five-card-draw] 1000 games, 0 errors`
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node --test tools/verify.mjs`：16/16 PASS
  - `stability-lint C:\projects\webApp\five-card-draw`：0 error(s), 0 warn(s)
  - 回歸與 E2E：`test-differential` PASS、`test-properties` PASS、`test-crypto-p2p` PASS、`test-mutation` 12/12 KILLED、`test-e2e-edge` PASS（0 errors）
- **新增 KNOWN_BUGS 候選**：無（本次修復皆對應既有條目 #1–#31）。

## UI／版面共通規範對齊紀錄（2026-12-27）
- **對齊依據**：最新修訂 `POKER-GAME-SPEC.md`（參考 `tripeaks-solitaire/style.css` 桌機左側滿屏黃金範本）。
- **修正項目**：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**（`style.css`）：以 CSS Grid ＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄（`308px–344px`）最上方（零重複 DOM id、不影響手機 `<= 959px` 頂列）；依左側可用寬高自適應放大牌面（`1280×800` 下左側牌桌 `912×782px`、主手牌寬由 `58px` 升至 `86px`、右側工具列單行 `38px`）。
  2. **家別／方位核對**：本作屬 2–6 人動態按鈕撲克（`BTN`/`SB`/`BB`），對手與玩家採對稱標示（無東南西北／莊閒方位不對稱問題），維持既有設計。
  3. **疊牌零遮擋核對**：非疊牌類佈局；`.seats-layer` 與牌面徽章已設 `pointer-events: none`，並於 E2E 補充 `document.elementFromPoint` 命中驗證。
  4. **消除偽按鈕與結算彈窗 `×` 關閉鍵**（`index.html`、`style.css`、`app.js`）：將評估面板右上角 `#evalStatusTag` 由 `<span>` 改為可點擊切換的 `<button type="button" aria-pressed>`（同步切換開／關與 `#evalToggleBtn` 狀態）；於 `#handResult .result-card` 新增低調 `#resultCloseBtn`（`×`）供關閉彈窗檢視桌面牌面，可由 `#showResultBtn` 重開。
  5. **E2E 斷言與離線檔**：重建 `offline.html`；擴充 `tools/test-e2e-edge.mjs` 驗證桌機左側滿屏頂部對齊、牌面放大、手牌下半部 hit-test、`#evalStatusTag` 實點切換與 `#resultCloseBtn` 可點擊關閉。
- **驗證結果**：
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node ..\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\five-card-draw`：0 error(s), 0 warn(s)
  - `node tools/test-e2e-edge.mjs`：PASS（`1280×800` 桌機 `table=912x782 side=344 cardW=86 0px`、`390×844` 手機 `0px`、`de`/`ar` `0px`、`eval-btn-toggle=OK`、`result-x-close=OK`、`errors=0`）
  - 跨斷點補充實測：`zh-TW`/`en`/`de`/`ar` @ `1280×800` 與 `zh-TW` @ `960×720` 全 `ov=0`、`sideClip=false`、`barClip=false`、`tmOv=false`。

## Wave 2 撲克家族對齊紀錄（`v004`，2026-12-27）
- **P2P 連線大廳標題**：`#p2pLobbyBox` 補上「連線大廳」標題（18 語系），單機首屏維持純淨，保留既有 Mental Poker SRA 加密洗牌與局後驗牌流程。
- **`R163` 綠絨桌校準護眼主題**：於「？」外觀偏好新增 6 組校準色票＋自訂調色盤（對比度 ≥ 7:1），深色模式下右側 4×13(+JR) 記牌矩陣／計分板／評估／彈窗全面 token 化，偏好持久化至 `five-card-draw:v1`。
- **桌機側欄調寬＋容器響應縮放**：新增 `#paneResizer`（`300px`～`min(640px, 50vw)`、雙擊還原 `344px`、鍵盤微調、記憶寬度）；`.pane-side` 啟用 `container-type: inline-size`＋`@container side` 縮放。
- **R100 / R168 / R105 / R154 / R115**：`#language` 移入「？」頂端；`#helpDialog` 調整為第一個 `<dialog>`（消除 R168 警告、`stability-lint` 0/0）；`[hidden] !important` 限縮 `@media screen`；`#appToast` 預設隱藏並錨定頂部安全區；`.room-input` 補 `flex-shrink: 0`；`test-e2e-edge.mjs` 補 `--disable-extensions`、CDP `setDownloadBehavior: deny` 與 R100/R163/R168/側欄/連線大廳斷言。
