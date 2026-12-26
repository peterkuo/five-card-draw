# 產品評審團審查意見：`five-card-draw`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**74 / 100**（🔴 <75 需重構或大修）｜美學 78 · 介面合理性 68 · 極簡 66 · 傳播 74 · 護城河 84
> 一句總評：數學核心與三流派引擎極硬核，卻被半殘的 P2P 搶開局／悔棋斷鏈、Pot-Limit 假 All-In 與過胖設定牆拖累。

---

## 1. 一句總評與五維短評

- **總評（74 / 100｜🔴 <75 需重構或大修）**：數學核心與三流派規則極度硬核，卻被「半殘的 P2P 同步、Pot-Limit 假 All-In 按鈕、手機不到 44px 的拇指熱區，以及藏在第二分頁的差異化亮點」拖累成一部被過度包裝的單機引擎。

| 評審維度 | 分數 | 一句短評 |
| --- | --- | --- |
| 🎨 **美學（Aesthetics）** | **78** | 無印米紙暖底、四色純 SVG 牌面與四套護眼桌布質感佳，但 `.table-meta-bar` 一次堆滿 5–6 個圓角膠囊顯得零碎。 |
| 🖐️ **介面合理性（UX / Ergonomics）** | **68** | 單機雙欄與手機防重疊排列到位，但 Pot-Limit 下點 `All-In` 只下 `Pot`、P2P 建房搶開局且悔棋斷鏈、手機熱區全低於 44px。 |
| ✂️ **極簡（KISS Minimalism）** | **66** | 首屏 1 秒可用值得肯定，但 `#modeDialog` 攤開 15+ 控件還夾帶 `WebRTC (PeerJS Cloud)` 工程腔，外觀設定在兩處重複。 |
| 🚀 **傳播（Virality）** | **74** | `DRAW5-RECORD v1`、SVG QR 與 10 題經典殘局連結體質極佳，但 `?room=` 連結開窗狀態錯位，且單機分享不帶當前牌局。 |
| 🎯 **差異化護城河（Moat）** | **84** | 單機涵蓋 Classic／Jacks or Better／2-7 Lowball、嚴格 Bug、0–2 張完全枚舉換牌 EV 與換牌張數貝氏推論，同類罕見。 |

---

## 2. 七問直擊

### 賣點是什麼？
- **核心賣點**：瀏覽器零安裝即玩的「三大流派五張換牌撲克練習場」（Classic PL/NL/FL、Jacks or Better JJ+ 開注保留底池、2-7 Single Draw Lowball），搭配 0/1/2 張換牌精確枚舉與「換牌張數（Pat / D1–D5）貝氏範圍推論」AI（Lv.1–6）＋ 10 題經典殘局。
- **最受益族群**：想訓練換牌棄牌期待值（例如拆對追四張同花順 vs 留大對、2-7 棄 A 抽牌）與讀懂「對手換幾張＝什麼牌力範圍」的進階撲克玩家，以及偶爾懷舊開局的單機牌友。
- **重疊與模糊處**：主頁視覺與同家族其他撲克共享雙欄框架，真正把「五張換牌」和德州／奧馬哈拉開差距的靈魂——**「公開換牌張數推論表 + 4×13 棄牌矩陣」**與**「◎ 評估」**——在桌機預設被 `#paneSide[data-side-tab="record"]` 的流水帳蓋住，沒有在首屏第一眼凸顯產品個性。

### 功能有達到宣稱嗎？（功能核實）
對照 `README.md`、`docs/HANDOFF.md` 與實際 JS 程式，核出 **5 項真實斷鏈／誤導與 1 項核心正面確認**：

1. **【嚴重落差】「Zero-Trust Mental Poker P2P」實為房主本機全盤代理，且搶開局＋悔棋斷鏈**：
   - `app.js` 的 `startP2PRound()`（`status === 'ready'` 時觸發）在**還沒等任何遠端真人進房前**，就直接在房主本機呼叫 `MP.runFullProtocol(playerIds, ...)` 把所有人的 `presetHands` 與整副 `stockDeck` 明文寫進房主 `state`，並在 `260ms` 後自動開始跑 AI 回合——遠端好友輸入房號連入時（`onPeerJoin`）牌局早已開打，且房主記憶體實際握有全部暗牌與牌庫，並未透過 `p2p-net.js` 進行真正的多方 SRA 金鑰交換。
   - **P2P 悔棋實質壞掉**：房客發送 `fcd_action` 時自己不會寫入 `ui.undoStack`，導致 `renderActionButtons` 裡的 `canUndoP2P` 永遠為 `false`（房客 `↶ Undo` 永遠禁用）；房主在 `onMessage` 收到 `fcd_action` 也沒呼叫 `pushUndoSnapshot()`；房主同意 `fcd_undo_req` 後呼叫 `executeUndo()` 卻忘了呼叫 `broadcastP2PState()` 同步給遠端；房客收到 `fcd_undo_req` 點「接受」只會執行自己空的 `executeUndo()`，不會回傳同意封包給房主。
   - **模式套用誤殺 P2P**：在 `#modeDialog` 選 `Online P2P` 後若點底部 `Apply & Start`（`#applyModeBtn`），程式寫死 `ui.mode = ui.modalModeDraft === 'p2p' ? 'solo' : ui.modalModeDraft`，直接把你踢回 `solo` 且沒關閉已連上的 `ui.transport`。
2. **【誤導控件】Pot-Limit 下 `All-In` 鈕變成假 All-In；Fixed-Limit 比例鈕全亮**：
   - 在預設 **Pot-Limit** 模式下，`#betAllInBtn` 保持啟用且文字寫 `All-In`，但 `app.js` 點擊後設的是 `Math.min(leg.allInTo, leg.maxTo)`——當你籌碼 2000、底池 30 時，按 **`All-In` 跟按 `#betPotBtn`（`Pot`）一樣只會下注 60**，完全不是 All-In。
   - 切到 **Fixed-Limit**（如 `Jacks or Better`）時，`1/3`、`½ Pot`、`Pot`、`All-In` 四顆 `.q-btn` 依然全亮可點，點每一顆卻全都設成同一個固定注額。
3. **【深層連結狀態錯位】`?room=XXXX` 進房頁籤亮錯**：
   - `checkDeepLinks()` 先跑 `populateModeDialog()` 把 `Solo vs AI` 設為 `.active`，再把 `ui.modalModeDraft` 改為 `'p2p'` 並打開 `#p2pLobbyBox`，造成對話框上方高亮 `Solo vs AI`、下方卻顯示 P2P 房號欄。
4. **【半成品文案與數值語意】「◎ 評估」秀無單位純量且多處寫死英文**：
   - 宣稱「exact best-discard EV」，實際在 `#evalBody` 換牌畫面顯示的是 `Exact 640`、`Exact 912`（`draw-ai.js` `handUtilityForDraw` 的 40–1200 內部純量），沒有說明單位，玩家看不出好在哪或差多少勝率／BB。
   - `renderEval`（`Equity`、`vs Lv.`、`Pot Odds`、`Current Hand`、`EV (Call)`）、`renderTrackerMatrix`（`Bug Joker (53)`）、`renderSeatConfigDraft`（`Human`、`AI Lv.`）與 `limitTag`（`Max ...`）未走 `t()` 多語字典，切到繁中會中英混雜。
5. **【死角邏輯】`Free Rebuy` 與 `autoRebuy` 打架**：
   - `draw-core.js` `startHand()` 有預留 `o.skipAutoRebuySeat0`，但 `app.js` `startNewHand()` 從未傳入，導致歸零後點 `Next Hand` 就已自動補滿；若在 `local` 同機模式（Pass & Play）非 Seat 0 歸零，點 `#rebuyBtn` 卻寫死補給 `seatTemplates[0]`。
6. **【正面核實】演算法與規則引擎紮實**：
   - 實查 `draw-core.js` 與 `draw-ai.js`，5 張 High／2-7 Lowball（關閉 A-5 輪順取負）／嚴格 Bug（只當 A 或補齊順子／同花／五條 A，絕不誤開 Jacks or Better）／`applyDraw` 先洗先前玩家棄牌再收當下棄牌（6 人全換不會抽回自己剛棄的牌）／邊池與未跟注退注／嚴格 `visibleState` 零偷窺皆正確實作。

### 操作方式、任務流程與介面配置合理且最佳化了嗎？
檢視端到端主流程（打開 → 預換下注 → 換牌 → 換後下注 → 結算／分享／下一手）：
- **首屏 1 秒可用**：無教學遮罩與登入牆，打開即可按 `Check / Call / Bet` 開打，這點很好。
- **換牌階段缺少兩個爽感與效率設計**：
  1. 換完牌進入 `postdraw` 時，手牌區 `#heroCards` **沒有標記哪幾張是剛抽進來的新牌**（雖然右側記牌矩陣有黃底 `Drawn`，但玩家眼睛在牌桌左下角，看新牌還要轉去分頁對照）。
  2. 換牌只能逐張點或按 `#clearDiscardBtn`（Keep All），沒有快捷鍵（`1–5` 選牌、`Space/Enter` 確認、`F/C/R` 下注）也沒有手機單手「全換（Draw 5）」一鍵；預換輪 4 家 AI 以 `260ms` 連閃完畢，玩家經常還沒看清誰加注誰跟注就輪到自己。
- **手機（`390×844`）拇指熱區全面未達標**：
  - `.mobile-quick-bar .mq-btn` 只有 `30px`、`.quick-bet-row .q-btn` 只有 `29px`、`.act-btn` 在手機縮到 `38px`、`.tab-btn` 為 `40px`、頂部 `.icon-btn` 為 `36px`，全部低於 `≥44×44px` 基準；同時單一牌桌分頁垂直堆了 9 層控件，略顯壓迫。
- **R053 分享動機二分評估**：
  - 本作為對戰＋題庫／牌譜帶參數型應用，分享放主頁頂部與局後結算合理；但目前單機按「複製連結」只會帶 `#rules=...`（不會把剛剛那手精彩牌譜一起打包進連結或提示），如果想分享單手精彩牌譜得先去「Record → Save / Load → Copy」或點「Share → Copy Record」，流程略繞。

### KISS 了嗎？最簡了嗎？
- **未達 80/20 克制**：
  - **頂部與牌桌膠囊重複**：`#modeBadge`、`#ruleTag`、`#handTag`、`#phaseTag`、`#limitTag`、`#casualBadge` 同框出現，手機版藏掉兩個仍顯雜。
  - **設定彈窗過胖＋重複＋工程師腔**：`#modeDialog` 同時放遊玩模式、人數、逐座設定、電腦輔助、P2P 房號、`Transport: WebRTC (PeerJS Cloud) / Same-Browser Tabs`（一般玩家看不懂 PeerJS/WebRTC）、4 流派快選、6 項細部規則、桌布與四色花色；其中桌布與四色花色又在 `#helpDialog` 重複擺了一次（導致全頁高達 `11` 個 `<select>`）。
  - **「Reset」危險鍵無確認／無 Undo**：`#resetScoreBtn` 緊貼累計戰績標題旁，誤觸直接清空所有歷史淨勝籌碼，沒有二次確認或復原提示。

### 有更好的做法嗎？
- **把「Five-Card Draw 靈魂」拉回主視覺，把低頻工程選項收起來**：
  1. 桌機右側邊欄預設改停在 **`Cards`（換牌張數範圍＋4×13 矩陣）** 或做一個「精簡換牌張數條」在牌桌內，開局立刻展現五張換牌「讀換牌張數」的獨門樂趣；Action Record 退居次要分頁或精簡事件流。
  2. `#modeDialog` 拆為兩層：「開局設定」（模式／人數／流派預設／房號）與摺疊的「進階規則（限注／3 張留 A／大鬼 Bug／起始籌碼）」；外觀（桌布與四色）統一收進 `#helpDialog`（或只留一處），並將 `WebRTC (PeerJS Cloud) / Same-Browser Tabs` 改白話為「線上好友房 / 同裝置雙分頁測試」。
  3. 換牌後的 `heroCards` 給剛抽入的新牌加上低調金色小圓點或微框（`NEW`），把「換牌開獎感」直接送進玩家視線中心。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：整體無印米紙底＋松綠／亞麻桌布＋純 SVG 牌面很有歐美經典撲克的克制感，但 `.table-meta-bar` 上掛一整排半透明圓角藥丸、加上手機端 9 層垂直堆疊，把好不容易營造的留白呼吸感切碎了。
- **🖐️ 互動／流程與介面合理性審查員**：Pot-Limit 按 `All-In` 卻只下 `Pot`、Fixed-Limit 四顆比例鈕全亮、P2P 房主搶先本機洗牌跑 AI 且房客悔棋鍵永遠反灰，加上手機按鈕高度全在 `29–40px`，這些都是實戰一玩就撞牆的硬傷。
- **✂️ 80/20 減法極簡師**：全頁 68 顆按鈕、11 個下拉選單太重了；`Felt` 與 `4-Color` 在 Mode 和 Help 各放一份完全冗餘，`WebRTC (PeerJS Cloud)` 這種開發測試用語更不該出現在給休閒玩家看的選項裡。
- **🚀 病毒傳播與分享顧問**：10 題經典題庫（像「棄一對 A 追皇家同花順」、「Bug 五條 A 壓皇同」）搭配 QR 與 `DRAW5-RECORD v1` 非常有社群討論潛力，但目前結算分享與 P2P 房號邀請（`?room=` 高亮錯頁籤）沒打通最後一哩路。
- **😈 魔鬼代言人**：README 大寫特寫「Zero-Trust Mental Poker」，結果程式碼裡房主竟然在本機 `runFullProtocol()` 解出所有人的暗牌與牌庫再廣播 `fcd_state`，只要對方打開 DevTools 看房主端就破功了——這在對外宣稱上屬於超標承諾，要嘛補完真實多方訊息流，要嘛老實標註「房主託管 SRA 驗證房」。
- **🎯 領域／目標族群專家**：單次換牌最重要的「換牌後開獎感」與「對手換幾張的牌力意涵」，在引擎裡寫得像教科書一樣準，卻被表現成 `Exact 640` 這種沒人懂的分數和被蓋住的第二分頁，白白浪費了 L1–L6 複式校準的好底子。
- **⚡ 評審團觀點衝突處**：**減法極簡師**主張把 `#levelSelect` 與 `#language` 甚至桌面上方快速切換全收進選單，只留牌桌；但**領域專家**與**撲克家族規範**堅持快速切 Lv.1–6 難度與「◎ 評估」是練習核心不能藏太深。**折衷共識**：保留頂部難度與語言（精簡尺寸）、保留牌桌與「◎ 評估」主軸，但把「Mode 對話框內重複的外觀選單、進階規則變體與工程傳輸選單」全部收斂摺疊。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **修正下注快選鈕誠實度與手機 ≥44px 拇指熱區（投入小 × 爽度極高）**
   - **位置**：`app.js` `renderActionButtons()`（L661-662）、`betAllInBtn.onclick`（L1489）與 `style.css` `@media (max-width: 959px)`（L607-630）。
   - **改法**：
     - Pot-Limit 下當 `leg.potRaiseTo < leg.allInTo` 時，把 `#betAllInBtn` 改名為 `Pot Max`（或直接禁用並只保留 `1/3`、`½ Pot`、`Pot`），別再掛名 `All-In` 卻下成 `Pot`；Fixed-Limit 下直接隱藏或整排禁用 `.quick-bet-row` 與 `.slider-row`，只留明確的 `Bet 20`／`Raise 40` 主鈕。
     - 將手機 `.act-btn`、`draw-submit-btn`、`.tab-btn` 拉高到 `min-height: 44px`，`.q-btn` 與 `.mq-btn` 至少 `36–40px`（或合併精簡 `mobile-quick-bar` 與 `quick-bet-row` 的間距）避免誤觸。
   - **改後爽感**：玩家點下去的籌碼與按鈕字面 100% 一致，單手盲點不再按錯或點空。

2. **打通 P2P 連線開局時機、悔棋雙向同步與 `?room=` 深層連結狀態（修補最大功能斷層）**
   - **位置**：`app.js` `connectP2P()`、`startP2PRound()`、`onMessage`、`executeUndo()`、`applyModeBtn.onclick` 與 `checkDeepLinks()`。
   - **改法**：
     - 房主建立房間進入 `ready` 後**先停在等待大廳（顯示房號＋QR＋「開始發牌」按鈕）**，等好友加入並按下開始才發牌，別讓 AI 在 260ms 後自己開打。
     - `#applyModeBtn` 若當前仍在 `p2p` 房間連線中，先確認或正確處理 `ui.transport`；`checkDeepLinks()` 讀到 `?room=` 時同步把 `#modeSegRow` 的 `.active` 切到 `Online P2P`。
     - 補完 P2P 雙向悔棋：房主端處理所有動作（含收到 `fcd_action`）統一 `pushUndoSnapshot()`；`fcd_undo_req` 經雙方確認後由房主執行 `executeUndo()` 並立刻 `broadcastP2PState()`；若暫不做真實網路多方 SRA 交換，請把文案誠實調整為「房主託管＋局後 SRA 驗牌」或接上真正的多方承諾流程。
   - **改後爽感**：雙人約戰終於能順利等齊人再發牌，P2P 悔棋也能真正退回一步而不卡死。

3. **把「◎ 評估」翻譯成玩家語言＋換牌後高亮新進牌＋收斂 `#modeDialog` 工程腔（放大產品靈魂）**
   - **位置**：`app.js` `renderHero()`、`renderEval()`、`renderSeatConfigDraft()`、`index.html` `#modeDialog` 與 `#paneSide`。
   - **改法**：
     - 在 `postdraw` 階段於 `#heroCards` 上，為 `me.drawn` 對應的新抽進手牌加上極簡小標籤（如 `NEW` 微圓點），讓換牌開獎感一目了然。
     - `#evalBody` 把 `Exact 640` 改為直覺的「綜合評分／成牌機率摘要」（例如直接突出 `改良成兩對+ 28.5%` 或相較 Stand Pat 的預期排名變化），並將 `Equity / vs Lv. / Pot Odds / Current Hand / EV (Call) / Bug Joker (53) / Human` 全數納入語系翻譯。
     - 將桌機右側預設分頁從 `record` 改為 `tracker`（Cards & Draw Counts），把五張換牌最有辨識度的「換牌張數範圍表＋4×13 矩陣」放在首屏；把 `#modeDialog` 裡重複的外觀選項（`feltSelect` / `fourColorToggle`）移除統一留一處，進階規則改為 `<details>` 折疊，把 `WebRTC (PeerJS Cloud)` 改為白話中文。
   - **改後爽感**：第一次打開就能感受到「這是專為五張換牌設計的讀牌＋算牌神器」，不再被埋在分數純量與設定牆後面。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

1. **`draw-core.js` 嚴絲合縫的撲克數學核心**：2-7 Lowball 關閉 A-5 輪順取負的統一評分、嚴格 Bug（只充當 A 或補齊順／同花／五條 A，不可當 J 對開注）、6 人全換時重洗先前棄牌堆卻**絕不抽回自己剛棄的牌**之順序控制、Jacks or Better 無人開注保留底池重發，全部準到可直接當標準教材。
2. **純 SVG 四色牌面與零依賴離線體系**：`poker-cards.js` 精緻的無印風 SVG 牌面、`★JR` Bug 專屬牌圖、四套護眼桌布與 `file://` 單檔離線版，視覺與隱私邊界非常乾淨。
3. **10 題經典殘局題庫與 `DRAW5-RECORD v1` 牌譜往返**：涵蓋「拆一對 A 追皇家同花順」、「三條換 2 vs 1 偽裝」、「面對 Stand Pat 威脅」、「Snow 詐唬」到「大鬼五條 A」，連中盤題庫都能無損匯出／貼上還原，教學價值極高。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請針對 `five-card-draw` 進行一輪「互動實戰修補與減法打磨」，保留 `draw-core.js` / `draw-ai.js` 核心演算法與 10 題題庫不動，聚焦處理以下 4 項：
> 1. **修誠實下注與手機熱區**：Pot-Limit 下當 `potRaiseTo < allInTo` 時將 `#betAllInBtn` 改為 `Pot Max`（或禁用偽 All-In）；Fixed-Limit 隱藏比例快選鈕；將手機端 `.act-btn`、`.draw-submit-btn`、`.tab-btn` 調升至 `min-height: 44px`，`.q-btn`/`.mq-btn` 調至 `≥36px`，並為 `#resetScoreBtn` 補確認防誤觸。
> 2. **修 P2P 開局與悔棋斷鏈**：房主連線 `ready` 後改由大廳按鈕手動發牌（勿在無人進房時直接開局跑 AI）；補齊房主端記錄 `fcd_action` 快照與雙向悔棋後 `broadcastP2PState()` 同步；修復 `checkDeepLinks()` `?room=` 未同步高亮 `#modeSegRow` 頁籤，以及 `#applyModeBtn` 誤切回 `solo` 的邏輯；同步檢視文件對房主端 SRA 權限的描述是否與實作一致。
> 3. **把五張換牌靈魂拉到首屏**：桌機 `#paneSide` 預設改顯示 `tracker`（Cards & Draw Counts），並在換牌後的 `#heroCards` 標記剛抽入的新牌；為電腦補 `1–5` 選牌與 `Space/Enter` 確認快捷鍵。
> 4. **精簡 `#modeDialog` 與翻譯收尾**：移除 `#modeDialog` 與 `#helpDialog` 重複的外觀設定（僅保留一處）、將進階規則收進折疊區塊並去除 `WebRTC (PeerJS Cloud)` 工程詞彙；將 `#evalBody`（`Exact 640` 改為直覺改良機率／勝率對比）及 `renderEval`／`renderTrackerMatrix`／`seatConfig` 剩餘寫死英文字串全數接入 `t()` 多語字典。
