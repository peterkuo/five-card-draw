# 品質驗收報告（AUDIT_REPORT）｜`five-card-draw` v001

> 驗收日期：2026-12-25  
> 專案：`five-card-draw`（五張換牌撲克｜撲克牌類家族第 29 款）  
> 分支／狀態：本機 `main` 初始提交完成（依冷卻策略**暫緩 `gh repo create`**，待冷卻期結束由總控補發布）

## 一、6 道強制品質驗收總表

| 關卡 | 指令 | 結果 | 關鍵量化數據 |
| --- | --- | --- | --- |
| **Gate 1：獨立 Reference Model 差分測試** | `node tools/test-differential.mjs` | **PASS** | 1,600 組 High／2-7 Lowball 對局（含 A-5 非順子、Bug 五條 A 壓皇家同花順）、Jacks+ 開注門檻與全員過牌保留底池、3/4(留 A) 上限、HU BTN=SB、6 人全換重洗棄牌堆（排除自身剛棄牌）、不足額全下退還、50 組 `DRAW5-RECORD v1` 無損往返全數一致 |
| **Gate 2：Property-Based 不變量與視野隔離** | `node tools/test-properties.mjs` | **PASS** | 10 題經典題庫零重複牌且全合法；120 局（2–6 人／Bug／3ace／JoB／2-7）牌張守恆（52/53）、籌碼守恆（含 `carriedPot`）、零 `-0`、`visibleState` 零暗牌／牌庫／`discardPile` 外洩、終局鎖定全數通過 |
| **Gate 3：AI 強度與 L1–L6 複式分級校準** | `node tools/calibrate-levels.mjs --deals 400` | **PASS** | Duplicate 輪換座位（每組 800 手牌）：**`illegal = 0`、`monotonic = OK (5/5)`** — L2vL1 `+515.6`、L3vL2 `+203.3`、L4vL3 `+257.4`、L5vL4 `+56.2`、L6vL5 `+53.3`、L6vL1 `+227.9` BB/100；**思考 P95**：L1 `0.6ms` / L2 `0.7ms` / L3 `0.7ms` / L4 `0.7ms` / L5 `0.8ms` / L6 `0.9ms` |
| **Gate 4：隔離定向 Mutation Testing** | `node tools/test-mutation.mjs` | **PASS** | 12 個 P0/P1 突變體（2-7 A-5 誤判順子、低牌反向比較、五條 A 降級、JoB 開注失效、棄牌重洗停用、Pot-Limit 錯式、`deck`/暗牌外洩、退注歸零、換 4 張未檢查留 A、SRA 私鑰過濾失效、觀戰遮罩失效）**12/12 KILLED (100%)** |
| **Gate 5：Mental Poker SRA 與 P2P 對抗測試** | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit $Q_p$ SRA 支援 `deckSize: 52` 與 `53`（大鬼 Bug）；Mode A 5 張暗牌發牌＋換牌階段 `drawNextPrivateCard(ownerId)` 私密補發；4 種偽造／竄改攻擊全數擋下；離開交接金鑰束；觀戰封包過濾暗牌／棄牌／新補牌並保留公開 `drawCount`；`Array.isArray` 畸形防禦；頻道 `taione-fcd-`／上限 8 觀戰／90 秒重連視窗 |
| **Gate 6a：靜態規範、18 語系與離線單檔** | `node --test tools/verify.mjs` ＋ `stability-lint.mjs` | **PASS** | 16/16 通過；18 語系齊備（`hant`/`hans` 先於地區）；零重複 `id`；禁詞檢查（無「重做」／「讓子」／`location.reload`／裸 `localStorage`／外部 CDN）；`offline.html` 排除 `p2p-net.js` 真實特徵並保留 R042 與意見許願箱白名單前綴；`stability-lint` **0 error(s), 0 warn(s)** |
| **Gate 6b：無頭 Edge 雙視窗 E2E 與按鈕巡檢** | `node tools/test-e2e-edge.mjs` | **PASS** | 桌機 `1280×800` `0px` 溢位、手機 `390×844` 四分頁全 `0px` 溢位、`de`/`ar` RTL `0px` 溢位、換牌浮起＋「棄」徽章＋動態按鈕數值、◎ 評估自動切頁與精確換牌 EV、4×13(+JR=53) 記牌矩陣＋棄牌標死＋公開換牌張數表、QR `<svg>` `180×180`、悔棋／前進／`DRAW5-RECORD v1` 匯出入／復盤 Summary、Solo→Pass&Play 自動補真人、防偷窺遮罩隱蔽記牌矩陣、同瀏覽器雙分頁 P2P（`DR88`）、`file://` `offline.html` 啟動正常、**`console.error` / `pageerror` = 0** |

## 二、撲克憲法 10 項核對清單

1. **靈活混搭補位（真人不夠 AI 補）**：✅ 2～6 人動態座位（預設 5 人，支援單挑 Heads-Up），單機／同機／P2P 混搭，AI Lv.1–Lv.6。
2. **悔棋鐵律與統一用語**：✅ 打電腦隨時同意；真人採請求→接受／拒絕；統一使用「↶ 悔棋 │ ↷ 前進」（禁用「重做」）。
3. **Mental Poker 可交換加密（SRA）**：✅ 257-bit SRA 52/53 張，Mode A 發 5 張暗牌＋`drawNextPrivateCard(ownerId)` 私密補發新牌＋局後驗牌。
4. **人類天花板 AI＋嚴禁偷窺＋L1–L6 校準**：✅ 嚴格 `visibleState` 隔離，精確換牌 EV＋換牌張數範圍推論（`drawCount`），400 組 Duplicate 複式輪換 5/5 單調遞增。
5. **即時輔助評估（「◎ 評估」）**：✅ 換牌階段推薦最佳保留與精確改良機率（高牌／2-7 低牌雙模式）並標記牌面；下注階段顯示勝率、`vs Lv.X`、底池賠率、EV(Call) 與對手換牌範圍；多人可設定輔助（禁用「讓子」）。
6. **變體規則選項化＋全鏈路同步**：✅ 標準盲注版 / Jacks or Better / 2-7 Single Draw、PL/NL/FL、換牌上限（5 或 3 留 A 可 4）、53 張大鬼 Bug，全鏈路編入 `DRAW5-RECORD v1`、分享連結、題目連結、P2P 與 AI。
7. **完整牌譜、復盤與 10 題經典題庫**：✅ `#ioDialog` 匯出文字／下載 `.txt`／手動貼上還原（含一般手牌與題庫快照）；10 題涵蓋留對 A、拆對追四張同花順、拆 A 追皇同、三條換 2 vs 1、面對 Stand Pat、雪球詐唬、J+ 開注、2-7 8-6 Pat、2-7 棄 A、大鬼五條 A。
8. **桌機單頁雙欄＋手機滿版 4 輕分頁＋同機防偷窺**：✅ 桌機 `1280×800` 單頁雙欄、手機 `390×844` 底部 `牌桌 / 記牌 / 紀錄 / 評估` 0px 溢位、同機傳玩全螢幕防偷窺遮罩。
9. **純 SVG 牌面＋四色花色＋護眼桌布＋多局累計戰績**：✅ 內建 `poker-cards.js`（0..51 + `52=JB` / `53=JR` 大鬼 SVG）、四色花色切換、4 套桌布主題、單／多人分離累計戰績板。
10. **純休閒免費娛樂定性（零賭博邊界）**：✅ 純虛擬籌碼、歸零一鍵免費補充，零真錢、零儲值、零賭博導流。

## 三、待實機驗證項目（發布後）
- iOS Safari / Android Chrome 主畫面安裝、安全區與觸控手感實測。
- 跨網段 WebRTC（PeerJS Cloud）雙機連線與 90 秒斷線重連實測。
