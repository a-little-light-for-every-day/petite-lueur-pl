# PL3｜主購人工預收款回填（Draft／未驗收部署）

> 這是主購專用的內部營運命令，不是公開客人建單入口。此檔使用虛構範例，不含真實客人、銀行或採購識別資料。

## 可用條件

1. **先讀登入後的正式 PL3 D1**（`GET /api/admin/ops`）；禁止以 Notion／Sheets 同步鏡像替代。確認既有 `purchases` 官方訂單 ID、通路、原幣總額、商品分配、銀行實收、付款回報、通知與客單是否已存在。
2. 必須有一張已存在、經官方證據核對的採購。若 D1 中沒有、原幣總額不符、六件商品行不明或已被分配完，**停止並人工核對**；不建立新採購、不抬高原採購總額，也不再次請款。
3. 來源 Notion 人工客單與其精確更新版本需確認；銀行證據（日期時間、末五碼、金額、銀行唯一或主購防重鍵）需人工查重。
4. 需主購登入及近期高風險操作 OTP；透過 `POST /api/admin/ops/command` 發送，每次帶實際最新 `version`、唯一 `key` 與 `command`。
5. **若舊採購 `items` 缺 `official_line_key`，必須用 `existing_line_mappings` 逐筆對應原件數及商品行**，否則自動拒絕；不得猜測。

## 寫入行為

`manual_prepaid_backfill` 是單筆原子操作。成功後：
- 一筆人工客單（每款原幣商品價保留、`goods_twd:null`、台幣單價 `null`），該筆三款已購，等待出貨。
- 原有官方採購下新增三個已核對的品項分配以及一筆 `allocation_history`，原幣總額與卡額不變。
- 一筆 `phase:'deposit'`、`issue_basis:'owner_manual_prepaid'`、`goods_amount_twd:null` 的預收帳款；一筆 `bank_confirmed` 實收及一筆只對應這張預收帳款的分配。
- 不建立或寄送 Gmail 通知；營運待辦持續顯示「最終台幣商品價待確認」。
- **不要用 `deposit` 帳款表示商品全額已收清**；後續最終商品成本、國際運費與差額結算需另經核定。

## 呼叫形狀（純虛構測試資料；不可直接在正式環境使用）

```json
{
  "key": "owner-prepaid-example-0001",
  "version": 123,
  "command": {
    "type": "manual_prepaid_backfill",
    "confirmed": true,
    "evidence": "主購已核對人工客單、原付款通知及交易紀錄並同意恢復客訂",
    "purchase_evidence": "既有官方單據、商品行及原幣總額已逐筆核對",
    "order_id": "MANUAL-EXAMPLE-CUSTOMER-01",
    "customer_name": "測試顧客",
    "email": "buyer@example.com",
    "source_order_url": "https://app.notion.com/p/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "source_revision": "2026-11-01T14:54:30.583Z",
    "purchase_id": "EXISTING_D1_PURCHASE_ID",
    "official_order": "EXAMPLE-ORDER-001",
    "shop": "Example Official Store",
    "expected_original_amount": 16080,
    "expected_purchase_items": 3,
    "expected_official_quantity": 6,
    "official_manifest": {
      "japan_shipping_jpy": 680,
      "items": [
        {"official_line_key":"A-EYE","name":"A款眼影盤","quantity":1,"unit_price_jpy":3080},
        {"official_line_key":"A-LIP","name":"A款唇彩","quantity":1,"unit_price_jpy":1760},
        {"official_line_key":"A-NAIL","name":"A款指甲油","quantity":1,"unit_price_jpy":2860},
        {"official_line_key":"B-EYE","name":"B款眼影盤","quantity":1,"unit_price_jpy":3080},
        {"official_line_key":"B-LIP","name":"B款唇彩","quantity":1,"unit_price_jpy":1760},
        {"official_line_key":"B-NAIL","name":"B款指甲油","quantity":1,"unit_price_jpy":2860}
      ]
    },
    "existing_line_mappings": [
      {"order_id":"EXISTING_ASSIGNEE","item_id":"OLD-ITEM-1","quantity":1,"official_line_key":"A-EYE"},
      {"order_id":"EXISTING_ASSIGNEE","item_id":"OLD-ITEM-2","quantity":1,"official_line_key":"A-LIP"},
      {"order_id":"EXISTING_ASSIGNEE","item_id":"OLD-ITEM-3","quantity":1,"official_line_key":"A-NAIL"}
    ],
    "customer_japan_shipping_jpy": 340,
    "items": [
      {"official_line_key":"B-EYE","name":"B款眼影盤","quantity":1,"unit_price_jpy":3080,"sku":"EXAMPLE-B-EYE"},
      {"official_line_key":"B-LIP","name":"B款唇彩","quantity":1,"unit_price_jpy":1760,"sku":"EXAMPLE-B-LIP"},
      {"official_line_key":"B-NAIL","name":"B款指甲油","quantity":1,"unit_price_jpy":2860,"sku":"EXAMPLE-B-NAIL"}
    ],
    "receipt": {
      "kind": "bank_confirmed",
      "transaction_id": "PL3-BANK-EXAMPLE-TRANSACTION-01",
      "amount_twd": 1200,
      "bank_last5": "12345",
      "received_at": "2026-11-01T12:10:52+08:00",
      "evidence": "已由主購核對銀行帳面入帳、付款回覆與來源紀錄"
    }
  }
}
```

**注意：** 範例的 `expected_purchase_items=3` 與 `existing_line_mappings` 純屬測試；真正的 D1 可能是零筆、三筆、六筆或不在 D1。請用線上讀到的最新值替換，並核對對應的完整官方證據，不可複製測試編號寫入正式資料。

## 線上驗收標準

回讀 `GET /api/admin/ops` 及 D1 `pl_ops_commands`、`pl_ops_entity_history`：
- 新客單 ID 唯一，商品三行各 `quantity=1`，`purchased=1`，台幣商品總價維持 `null`。
- 銀行實收 ID、交易鍵唯一；預收帳款 `deposit` 恰有一筆對應分配，無多收或重複核銷。
- 既有採購共六件、原幣總額不變；沒有新 `purchase_record`、沒有新卡額扣除。
- 原 Gmail 訊息與狀態均不改變，沒有新 `notice` 或發信紀錄。
- 若回應 409，先重讀正式快照；若已成功，不重送；若尚未成功，先查明版本／品項／銀行衝突再決定是否重試。

**目前僅限 Draft PR 與隔離測試，未獲正式 D1 線上驗收之前不得宣布已回填。**
