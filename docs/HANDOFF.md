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
