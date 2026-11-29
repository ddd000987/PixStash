# Chrome 線上應用程式商店 / Edge 附加元件 上架文字（繁體中文）

## 名稱

PixStash

## 簡短說明（最多 132 字元）

在瀏覽器裡私下收藏 Pixiv 作者、作品和單張圖片，支援資料夾、收藏庫頁面與選用的 Google 雲端硬碟同步。

## 詳細說明

PixStash 把你收藏的 Pixiv 內容存在自己的瀏覽器裡。不會寫入你的 Pixiv 帳號，雲端同步也是完全選用的，而且只使用你自己的 Google 雲端硬碟。

在 Pixiv 上收藏
- 在縮圖或作品頁按 S，把作品存進「未整理」。
- Shift+S 開啟資料夾選擇器，Shift+W 收藏整個作品，Shift+A 收藏作者。
- 在作品大圖旁、滑鼠停在縮圖上時，以及作者追蹤按鈕旁提供收藏按鈕：點擊即可收藏或移除；長按（或按下後拖曳）會打開圓盤選單，內圈顯示分類、移過去展開底下的資料夾，移到資料夾放開就能選擇；Shift+點擊會開啟資料夾選擇器。
- 支援 PixivBatchDownloader 的預覽：預覽到第 4 頁時按 S，只收藏第 4 頁（動圖也可以）。
- 已收藏的縮圖會加上標記，部分收藏會顯示像 3/10 這樣的數量。
- 每個快捷鍵都能在設定裡修改，頁面上的按鈕也可以個別關閉。

收藏庫頁面
- 資料夾分組在分類底下；同一個項目可以放在多個資料夾。
- 依類型、標籤、作者、AI、R-18 篩選，文字搜尋，排序。
- 多選、拖曳到資料夾、備註、滑鼠停留大圖預覽、一鍵模糊 R-18。
- 縮圖快取在本機，離線也能瀏覽收藏庫。
- 詳細面板與預覽視窗可以播放動圖。

匯入、匯出與 Google 雲端硬碟（選用）
- 可以把整個收藏庫、單一分類或單一資料夾匯出成 JSON 或 zip。
- 匯入收藏庫會整個取代；匯入分類或資料夾則是新增（單一資料夾會放在「未分類」底下）。
- 不用登入也能直接從公開的 Google 雲端硬碟連結匯入備份。
- 使用 Google 帳號登入後，可透過自己的 Google 雲端硬碟在多台電腦間手動或自動同步收藏庫。
- 可以把分類或資料夾發布成雲端連結，也能不用登入就訂閱別人發布的分類或資料夾。

隱私
- 所有本機資料都存在你的瀏覽器裡（IndexedDB 與 chrome.storage.local）。
- PixStash 只用你現有的登入狀態向 Pixiv 送出 GET 請求，並拉開間隔避免被限制頻率。不會在 Pixiv 上發文、加入收藏或追蹤。
- 選用的雲端功能只會連線到你自己的 Google 雲端硬碟（僅要求 `drive.file` 權限）或直接下載公開的雲端硬碟連結。沒有 PixStash 伺服器、沒有 PixStash 帳號，也沒有分析追蹤。
- 隱私權政策：https://github.com/ddd000987/PixStash/blob/main/PRIVACY.zh-TW.md

## 單一用途

把 Pixiv 的作者、作品和圖片收藏到本機的私人收藏庫並瀏覽、整理，亦可選用 Google 雲端硬碟同步與分享。

## 權限用途說明

- storage：在 `chrome.storage.local` 儲存擴充功能設定、同步狀態，以及（登入時）Google 帳號的電子郵件與名稱，並在 `chrome.storage.session` 暫存工作階段登入憑證。
- unlimitedStorage：讓 IndexedDB 儲存收藏庫與本機縮圖快取，不受預設容量上限限制。
- declarativeNetRequest：替擴充功能向 `i.pximg.net` 與 Pixiv `ajax` 端點發出的請求加上 `Referer: https://www.pixiv.net/` 標頭，使縮圖、動圖影格和作品資訊能正常載入。
- identity：透過 Google 帳號登入（OAuth `drive.file` 權限），用於選用的 Google 雲端硬碟同步與發布功能。
- alarms：排程自動執行 Google 雲端硬碟收藏庫同步（變更後與每 15 分鐘）以及定期檢查訂閱更新（每 30 分鐘）。
- 主機權限 `*://www.pixiv.net/*`：在 Pixiv 頁面執行內容腳本（快捷鍵、收藏按鈕、已收藏標記），並以 GET 請求從 Pixiv 的 `ajax` 端點讀取作品與作者資訊。
- 主機權限 `*://i.pximg.net/*`：為收藏庫頁面與本機縮圖快取載入縮圖、預覽圖與動圖影格。
- 選用主機權限 `https://drive.usercontent.google.com/*`：下載公開分享的 Google 雲端硬碟檔案，用於從連結匯入與訂閱功能。
- 選用主機權限 `https://www.googleapis.com/*`：讀寫 PixStash 在使用者自己的 Google 雲端硬碟中建立的檔案，用於同步與發布功能。

## 資料使用

PixStash 處理的資料包含使用者收藏的 Pixiv 作品與作者資訊、縮圖、使用者自行撰寫的備註，以及僅在使用者以 Google 登入時使用的 Google 帳號電子郵件／名稱與 OAuth 存取憑證。

- 絕不向第三方出售使用者資料。
- 絕不將資料用於與 PixStash 單一用途無關的任何目的。
- 絕不將資料用於信用評估或放款用途。
- 除了在使用者主動要求時傳送至使用者自己的 Google 雲端硬碟（用於同步或發布）外，絕不將資料移轉給任何第三方。
- 隱私權政策：https://github.com/ddd000987/PixStash/blob/main/PRIVACY.zh-TW.md
