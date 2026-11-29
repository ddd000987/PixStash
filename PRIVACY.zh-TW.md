# PixStash 隱私權政策

[English](PRIVACY.md) | 繁體中文

最後更新：2026-11-29

PixStash 是一款用來將 Pixiv 作者、作品與單張圖片收藏到私人收藏庫的瀏覽器擴充功能。所有核心功能都在您的瀏覽器本機運作，Google 雲端硬碟功能完全為選用。

## PixStash 儲存的資料與位置

所有本機資料皆保存在您的瀏覽器中：

- **IndexedDB**：您收藏的項目（Pixiv 作品、圖片與作者的資訊快照）、您的備註與評分、分類、資料夾、本機快取縮圖、同步狀態、已發布連結清單（含設有密碼的發布內容的加密金鑰，以便之後更新）與訂閱內容。開啟「**保留 Pixiv 收藏資訊**」時，也會儲存您 Pixiv 收藏作品的資訊快照與縮圖。
- **`chrome.storage.local`**：擴充功能設定、同步狀態、您的 Pixiv 使用者 ID 與上次掃描收藏的結果（僅在開啟「**保留 Pixiv 收藏資訊**」時），以及僅在您使用 Google 登入時儲存的 Google 帳號電子郵件與顯示名稱（用於顯示目前登入帳號及在憑證過期時自動更新工作階段）。
- **`chrome.storage.session`**：登入時取得的 Google OAuth 存取憑證與有效期限，會在瀏覽器關閉時自動清除。
- **`localStorage`**：收藏庫頁面側邊欄的分類收合狀態。

## PixStash 傳送給 Pixiv 的請求

- PixStash 會向 Pixiv 的 `ajax` 端點（`www.pixiv.net`）與圖片伺服器（`i.pximg.net`）送出 `GET` 請求，以取得您收藏或在收藏庫中檢視的作品資訊、縮圖、大圖預覽與動圖影格。
- 開啟「**保留 Pixiv 收藏資訊**」並執行掃描時，PixStash 會讀取您自己的公開與非公開 Pixiv 收藏清單。
- 取得作品與作者資訊時會使用您瀏覽器現有的 Pixiv 登入 Cookie（載入 R-18 作品所需），並透過可自訂的請求間隔限制頻率（預設 1000 毫秒）。
- PixStash 絕不對 Pixiv 寫入任何資料：不會對 Pixiv 送出 `POST` 請求，也不會替您加入 Pixiv 收藏、追蹤、取消追蹤或發文。

## Google 雲端硬碟（選用）

Google 雲端硬碟功能完全為選用，除非您主動使用，否則不會啟用：

- **登入、同步與發布**：PixStash 僅要求 `https://www.googleapis.com/auth/drive.file` 這項 OAuth 權限，因此只能存取 PixStash 自己建立的檔案（即 `PixStash/library.json` 與 `PixStash/Published` 中的檔案），或您明確以 PixStash 開啟的檔案。
- **登入憑證與帳號**：OAuth 存取憑證只會保存在 `chrome.storage.session`，直到瀏覽器關閉為止。登入期間，您的 Google 帳號電子郵件與顯示名稱會保存在 `chrome.storage.local`。登出時會盡力向 `oauth2.googleapis.com` 送出撤銷憑證請求，並清除憑證、帳號資訊與本機同步狀態。
- **從連結匯入與訂閱**：從公開的 Google 雲端硬碟連結匯入備份，或訂閱別人發布的分類／資料夾時，會直接從 `drive.usercontent.google.com` 下載檔案，不附帶 Cookie 也不需要登入。
- **發布**：當您選擇發布分類或資料夾時，PixStash 會將其上傳至您的 Google 雲端硬碟並設為「知道連結的任何人」可檢視，讓其他人可以訂閱。知道該連結的任何人皆可檢視內容，包含 R-18 作品；除非您明確勾選「包含備註」或「包含評分」，否則不會包含您的備註與評分。若您為發布內容設定密碼，內容會加密，只有同時知道密碼的人才能檢視。

## 無追蹤、無廣告、無 PixStash 伺服器

- PixStash 沒有自己的伺服器，也沒有 PixStash 帳號。
- PixStash 不含任何分析工具、遙測回報或廣告。
- 本擴充功能只會與 Pixiv（`www.pixiv.net`、`i.pximg.net`）連線，以及在您使用選用雲端功能時與 Google（`accounts.google.com`、`oauth2.googleapis.com`、`www.googleapis.com`、`drive.usercontent.google.com`）連線。

## 不出售也不分享資料

- 絕不出售您的資料。
- 絕不將您的資料用於與 PixStash 核心功能無關的用途，也不會用於信用評估或放款。
- 除了在您明確要求使用同步或發布功能時傳送至您的 Google 雲端硬碟外，絕不將資料移轉給任何第三方。

## 權限說明

- `storage`：將擴充功能設定儲存於 `chrome.storage.local`。
- `unlimitedStorage`：允許 IndexedDB 儲存收藏庫資料與本機縮圖快取，不受預設容量上限限制。
- `declarativeNetRequest`：為擴充功能向 `i.pximg.net` 和 Pixiv `ajax` 端點發出的請求加上 `Referer: https://www.pixiv.net/` 標頭，使縮圖、動圖影格與作品資訊能正常載入。
- `*://www.pixiv.net/*`：在 Pixiv 頁面執行內容腳本，並從 Pixiv 的 `ajax` 端點取得作品與作者資訊。
- `*://i.pximg.net/*`：為收藏庫頁面與本機縮圖快取載入縮圖與動圖影格。
- `identity`：用 Google 帳號登入，以進行同步與發布。
- `alarms`：執行自動同步與訂閱更新檢查。
- `https://drive.usercontent.google.com/*`（選用，第一次使用時詢問）：下載公開檔案，用於從連結匯入與訂閱。
- `https://www.googleapis.com/*`（選用，登入時詢問）：讀寫 PixStash 在你 Google 雲端硬碟中建立的檔案。

## 如何刪除您的資料

- **本機資料**：從瀏覽器移除／解除安裝 PixStash，即可刪除所有本機的 IndexedDB、`chrome.storage` 與 `localStorage` 資料。您也可以在收藏庫頁面刪除個別項目、資料夾或分類，並在設定中清除縮圖快取。
- **Google 登入資料**：在設定中點選「**登出**」，即可撤銷工作階段憑證，並清除本機儲存的 Google 帳號資訊與同步狀態。
- **Google 雲端硬碟資料**：在您的 Google 雲端硬碟中刪除 `PixStash` 資料夾（包含 `library.json` 與 `Published`）。您也可以在 Google 帳戶的第三方應用程式權限設定中撤銷 PixStash 的存取權。

## 聯絡方式

若有任何疑問或隱私相關問題，請至專案的 GitHub Issues 回報：https://github.com/ddd000987/PixStash/issues
