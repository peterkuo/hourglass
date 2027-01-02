# hourglass 接手紀錄

## 施工前查核與適用條件

- **查核日期與規範基準**：`2026-12-30`｜依據 `webapp-kit/NEW-APP-PLAYBOOK.md`、`docs/TASTE.md`、`docs/KNOWLEDGE-TIMER-RHYTHM.md`、`docs/RULE-DELTA.md`（R227）與 `docs/KNOWLEDGE-LINKS.md`（R223）。
- **核心任務與設備適用矩陣**：[核心任務與設備適用矩陣](../tools/test-profile.json)（`status: confirmed`，`checkedVersion: v003`，`device: general`；主力涵蓋 `390×844` 直向觸控、`844×390` 橫向觸控與 `1280×800` 桌面滑鼠／鍵盤，0 待實機、0 待判定）。
- **核准設計定案（見 [知識庫](KNOWLEDGE.md)）**：
  - `immersive-object`（`v001` 創作者拍板核准）：創作者最高要求「質感要像真品實物，不要旁邊多字眼，設定好就是個實物的感覺」——全螢幕 `100dvh` 單一攝影棚級吹製玻璃沙漏舞台，主畫面 100% 零倒數數字、零進度條、零滑桿、零按鈕；翻轉或閒置時頂列自動柔和淡化（輕點空白背景、滑鼠移近頂緣或按 `Tab`／`?`／`Esc` 皆可喚回），5 段時長（`1 / 3 / 5 / 15 / 30 分鐘`）、翻轉鈕、音效開關、全螢幕、18 語系與 `R053` 分享全數收納於「？」彈窗。
  - `real-backdrop-framing`（`v003` 創作者拍板核准）：於「？」選單支援匯入／拖放／貼上實景背景照片（本機 IndexedDB 儲存、零上傳）、雙層硼矽玻璃真光學 Snell 折射、黃銅立柱與黑胡桃木清漆實景環境反射、直出 sRGB 零接縫透明承影桌面，以及「調整構圖」拖曳縮放對齊桌面與景深柔焦鎖定。
- **不適用項目與依據**：
  - `Siri 捷徑（R035/R038）`：不適用（純視覺實物沉浸沙漏作品，未提供 `.shortcut` 檔案）。
  - `硬法規地區限定（R130/R254）`：不適用（全球通用實物器物作品，首版直接內建完整 18 語系 UI）。

## 預覽編號與自動化驗收紀錄

- **目前預覽版號**：`v003`（基於 `origin/main` 已發布之 `v002`「胡桃木沙漏」SEO 名稱版升級實景背景光學融合與構圖鎖定；由 `node tools/prepare-preview.mjs` 產生，`offline.html` 與 `version.js` 同步一致）。
- **自動化硬防線實測（全綠）**：
  - `node --test tools/verify.mjs`：**20 / 20 通過**（18 語系、首繪語言與 RTL 防閃 `R233`、離線單檔 MIT 授權與 `#moreApps` 精確白名單 `R110`/`R174`、SW 快取隔離含 `./real-backdrop.js`、GoatCounter 隱私隔離、無孤兒控件）。
  - `node tools/state-test.mjs`：**通過**（驗證 320 層內壁旋轉體積積分單調性 `V_top + V_bottom === V_total`、10%／37%／85%／100% 中途連續翻轉 20 次與空中雙翻沙量 100% 守恆無 `NaN`、跨背景長時間 `Date.now()` 差值補算精確收斂至流盡靜止）。
  - `node ../webapp-kit/tools/test-profile.mjs . --require-confirmed`：**通過**（`R219 planned v003 general`）。
  - `node ../webapp-kit/tools/stability-lint.mjs . --strict`：**0 error(s), 0 warn(s)**。
  - `node ../webapp-kit/tools/stability-smoke.mjs .`：**8 / 8 gates 全數通過**。
  - `verify-backdrop-shots.mjs hourglass`：**通過**（桌機／手機實景背景匯入、硼矽玻璃折射、透明桌面承影、構圖調整鎖定與熱區全綠）。
- **獨立唯讀評審團 2.1 審查與增量精修紀錄**：
  - **初審分數**：現況體質總分 **`93 / 100`**｜實物擬真度獨立分 **`92 / 100`**｜**零 P0 / 零 P1**｜合規底線 `R105`、`R110`、`R099`、`R053`、`R100`、`R042`/`R155` 全數 **PASS**。
  - **增量精修（R225 / R227 r2）**：已全數採納並修妥 3 項 `P2` 細節——(`HG-01`) `scheduleAudioSuspend` 新增 `audioHoldUntilMs` 最晚保持時刻保護，確保流盡當幀 `1600ms` 閒置排程絕不提前切斷 `playCompletionChime` 的 `2.85s` 溫潤磬音尾韻；(`HG-02`) `deskShadowAndAO` 升級離地抬升與橫傾橢圓半影衰減（中段透明玻璃腰身透光、消弭翻轉騰空時的深黑正圓斑），並柔化黑胡桃木山紋對比使其更溫潤自然；(`HG-03`) 點擊彈窗內 `#flipBtn` 自動關閉對話框直接觀賞全螢幕 3D 翻轉、`#durationGroup` 補齊左右／上下方向鍵（含 RTL 鏡像與 `Home`/`End`）切換支援，並於 `dialog` 加入 `clip-path: inset(0 round 18px)` 防捲軸削平圓角。
  - **R227 r2 獨立增量複驗定案分數（`v001`）**：`HG-01`～`HG-03` 全數核簽 **PASS（3/3 Resolved）** → 最終評審團 2.1 體質總分 **`96 / 100`**｜實物擬真度獨立分 **`95 / 100`**｜**零 P0 / 零 P1**（准予出廠）。
  - **`v003` 實景背景光學折射融合評審團 2.1 終審（R230）**：現況體質總分 **`96 / 100`**｜實景光學融合獨立分 **`96 / 100`**｜**零 P0 / 零 P1 / 零 P2**（准予放行出廠）。

## 歷史版本

- 首發 `v001`，`history/index.json` 與 `tools/blocked-versions.json` 均為空陣列 `[]`；未來升版時由 `tools/publish.mjs` 自動透過 `tools/history.mjs` 封存已確認之前一正式版並隔離 `localStorage` 前綴。

## 正式站瀏覽統計

- 使用 `taione` 的 GoatCounter，嚴格限定正式站 `/hourglass/` 及其 `index.html` 頂層可見頁面單次計數，零第三方腳本，不傳網址參數或操作內容；本機預覽與 `offline.html` 完全不觸發連線。

## 共用測試清單與 GitHub 公開目錄（待 GH 發布員單線發布）

- **18 語系公開名稱**：已完整填妥並通過 `tools/directory-names.json` 驗證（繁中：`沙漏`、簡中：`沙漏`、英文：`Hourglass` 等 18 語）。
- **公開清單 1 行介紹草稿**：
  - 繁中：`全螢幕無字吹製玻璃實物沙漏——雙層硼矽玻璃、黑胡桃木與拋光黃銅三柱質感，上下滑動即可 3D 正反翻轉並嚴格守恆流沙體積。`
  - 英文：`Full-screen tactile borosilicate glass, black walnut, and brass hourglass with volume-conserving quartz sand, 3D flip inertia, and gentle chime.`

## 雙端模擬、離線與待實機驗收摘要

- **模擬與本機無頭 Chrome（R221 合規）已驗項目**：
  - `1280×800` 桌機（首屏、沉浸流沙態、3D 翻轉動態、流盡靜止態、`?` 彈窗）、`390×844` 手機直向（頁首單行 `48px ≤ 56px`、`#help` 五點熱區全命中、沉浸態、阿拉伯文 `?lang=ar` 首繪 RTL 彈窗）、`844×390` 手機橫向、以及 `file://` 斷網單檔 `offline.html`（`R224`）時長切換／翻轉／音效全數零錯誤通過。
- **擬真器物對照（R022）**：對照經典三柱黑胡桃木鑲黃銅護圈吹製硼矽玻璃桌上沙漏（雙球腰部內縮厚玻璃壁、上室漏斗凹陷、下室約 32° 休止角圓錐沙丘）；主畫面不加任何數位字眼，僅於「？」內收納 1／3／5／15／30 分鐘規格選擇、翻轉、音效與全螢幕切換。
- **待正式站部署後補驗**：GitHub Pages 線上實機（iOS Safari 主畫面／WakeLock 與實體靜音鍵解除後音訊體驗、Android Chrome 安裝與全螢幕切換）。

## 2026-12-30 搜尋辨識

現名「胡桃木沙漏」（Walnut Hourglass）。18 語名稱同步於首頁、離線版和目錄。沿用原網址、儲存鍵與操作，歷史版本保留舊名。

## 2027-01-02 本機修繕預覽｜`R344` 沉浸頂列淡出期間 `#help` 首擊修復與 `R343`/`R345` 四象限回歸測試（待發布放行）
- **修繕內容**：移除 `style.css` 中提前關閉點擊之 `#chrome.is-immersive * { pointer-events: none !important; }`（`prayer-wheel`／`gilt-steed` 同步補齊 `visibility: visible/hidden` `0.36s` 延遲切換），於 `prefers-reduced-motion: reduce` 補上 `transition-delay: 0ms !important;`；於 `app.js` 補齊 `#help` `pointerdown` 取消淡出與畫布點按喚醒 `140ms` 幽靈觸控 `click` 保護窗，執行 `prepare-preview.mjs` 推進預覽版號並重建 `offline.html`。
- **驗證與發布邊界**：通過 `verify`、`state-test`、`test-profile`、`stability-lint --strict`、`stability-smoke` 與 `tools/smoke.mjs` 四象限淡出與真實遮擋反例測試；依 `START-HERE.md` 維護案停發規範僅保留本機 `git commit`，未執行 `git push` 或發布。
