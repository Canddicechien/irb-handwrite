# IRB 同意書手機簽署（irb-handwrite）

讓研究參與者用自己的手機掃 QR Code，直接在研究知情同意書 PDF 上手寫簽名，系統把筆跡寫回原始 PDF 並保存。適合需要「紙本等效手寫簽名」的 IRB（人體研究倫理審查）同意流程，不必列印、掃描或傳遞紙本。

## 畫面

<table>
  <tr>
    <td align="center" width="34%"><img src="docs/screenshots/phone-signing.png" alt="手機上在同意書簽名欄手寫簽名" width="260"></td>
    <td align="center" width="34%"><img src="docs/screenshots/phone-saved.png" alt="送出後顯示已送出與檔名" width="260"></td>
  </tr>
  <tr>
    <td align="center">受試者在手機上手寫簽名</td>
    <td align="center">送出後顯示完成與檔名</td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/screenshots/researcher-qr.png" alt="研究者產生可重複使用的 QR Code" width="620"></td>
  </tr>
  <tr>
    <td colspan="2" align="center">研究者上傳同意書並產生 QR Code</td>
  </tr>
</table>

截圖使用虛構的示範同意書與姓名，不含任何實際研究資料。

## 運作方式

```
研究者（電腦）                          研究參與者（手機）
上傳同意書 PDF ─► 產生 QR Code ───掃碼──► 取得一份獨立的空白副本
                                         閱讀、縮放、手寫簽名
保存簽好的 PDF ◄─ 伺服器把筆跡寫入原 PDF ◄─ 輸入姓名後送出
```

- 同一個 QR Code 可重複使用（90 天內有效）：每次掃描都會開出一份**獨立的空白副本**，彼此的筆跡互不影響。
- 輸出檔以「簽署人姓名_流水號」命名，原始 PDF 的文字與版面保持不變。

## 功能

**研究參與者（手機）**
- 所有頁面連續排列；「瀏覽」模式單指捲動，「手寫」模式單指書寫。
- 雙指縮放與拖動（50%–300%），不會被誤判成筆跡；縮放時以手指位置為中心。
- 使用觸控筆時自動忽略手掌觸碰（palm rejection）。
- 「前往簽名位置」：自動找出 PDF 中「簽名：」欄位並跳到該處。
- 復原、清除（清除最後書寫的那一頁）、顯示今日日期。
- 送出與下載分開：送出後即完成；需要副本時，iPhone 透過分享選單「儲存到檔案」，Android 存到「下載」。在 LINE 等 App 內建瀏覽器中會提示改用一般瀏覽器開啟。

**研究者（電腦）**
- 上傳自己的同意書 PDF（12 MB、80 頁以內）、產生 QR Code 與分享連結。
- 部署在自己的主機時，以共用研究者密碼登入。

## 技術架構

| 層級 | 使用技術 |
|---|---|
| 前端 | React 19、TypeScript，[vinext](https://github.com/cloudflare/vinext)（在 Vite 上執行的 Next.js App Router） |
| PDF | pdf.js 顯示頁面；pdf-lib 把向量筆跡寫回原始 PDF（處理裁切框與 0/90/180/270 度旋轉） |
| 後端 | Cloudflare Workers 執行環境（workerd），單一 API 路由 `app/api/[...path]/route.ts` |
| 資料 | D1（SQLite）：文件、填寫副本、筆跡快照、檔案、儲存事件、分享連結；R2：原始與輸出 PDF |
| 部署 | Cloudflare，或以 wrangler 本機模式自架於 Windows 主機，透過 Cloudflare Tunnel 對外 |

### 設計重點

- **筆跡以向量保存**：座標以頁面比例（0–1）記錄，伺服器輸出時再轉成 PDF 線段，放大不失真，也不改動原文件內容。
- **儲存不會重複或互相覆蓋**：每次儲存帶冪等鍵（idempotency key）與版本號，重送不會產生兩份檔案，另一台裝置的較新變更也不會被靜默覆蓋。
- **連結權杖只存雜湊**：QR Code 與填寫連結的權杖在資料庫中只保存 SHA-256 雜湊值。
- **自架時的研究者登入**：密碼以 PBKDF2-SHA256 雜湊保存，登入狀態用 HMAC 簽章的 HttpOnly Cookie；外部送來的身分標頭一律移除，連續輸錯會暫時鎖定（`lib/researcher-auth.ts`）。
- **手機手寫體驗**：讀取瀏覽器合併的觸控點（coalesced events）並只重畫新增線段，快速簽名也平順；縮放以 CSS transform 即時預覽，放開後才重新渲染 PDF。

## 快速開始（Windows）

需要 [Node.js 24 LTS](https://nodejs.org/en/download)。

| 用途 | 步驟 | 說明文件 |
|---|---|---|
| 在自己電腦試用 | 執行 `首次安裝.cmd`，再執行 `啟動.cmd` | [開始使用.md](開始使用.md) |
| 讓手機臨時連線測試 | 改用 `手機連線啟動.cmd`（需安裝 cloudflared） | [開始使用.md](開始使用.md) |
| 在學校主機長期收案 | `伺服器設定.cmd` → `伺服器啟動.cmd`，可設定開機自動啟動與每日備份 | [學校主機安裝說明.md](學校主機安裝說明.md) |

## 開發

```powershell
npm ci
node scripts/local-tool.mjs init     # 準備 pdf.js 資源、建立本機資料庫
node scripts/local-tool.mjs start    # 開發伺服器 http://127.0.0.1:43191
npm run build                        # 建置正式版本
```

- 開發模式使用本機測試身分：開啟 `/signin-with-chatgpt?return_to=/` 即可以研究者身分操作。
- 資料表定義在 `db/schema.ts`，遷移檔在 `drizzle/`。本機資料庫與檔案存放在 `.wrangler/`（已排除於版本控制）。
- 研究者首頁會預先開啟 `public/example.pdf`（選用，未包含在儲存庫中）；沒有這個檔案時，首頁直接請研究者選擇 PDF。
- 瀏覽器端對端測試：`tests/signing.mjs`（需要 Playwright，以 `PLAYWRIGHT_MODULE`、`TEST_CHROMIUM` 指定路徑；測試需先在 `public/` 放一份 `example.pdf`）。

## 專案結構

```
app/            頁面（研究者首頁、/sign 簽署頁、/join 掃碼入口）與 API
lib/            研究者登入等共用程式
build/          Worker 進入點與 Vite 外掛
db/、drizzle/   資料表定義與資料庫遷移
scripts/        安裝、啟動、自架伺服器與備份工具
public/         靜態檔（可另放 example.pdf 作為首頁預設文件）
```

本專案以 Vinext starter 為基礎建立。儲存庫不附任何實際的同意書 PDF。

## 授權

本專案未採用開放原始碼授權，保留所有權利；歡迎閱讀，如需使用請先聯絡作者。專案中引用的第三方元件依其原有授權（見 `vendor/` 與 `build/sites-vite-plugin.LICENSE`）。
