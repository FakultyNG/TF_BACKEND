# Daily Bread and Residence API

All routes are prefixed with `/api/v1` and require the user's Bearer access token unless marked as admin.

## Residence

```text
GET    /residence
POST   /residence
PATCH  /residence
DELETE /residence
```

`POST` and `PATCH` accept:

```json
{
  "addressLine": "12 Example Street",
  "postalCode": "100001",
  "city": "Ikeja",
  "state": "Lagos",
  "landmark": "Near the market",
  "country": "Nigeria"
}
```

## User Daily Bread

```text
GET  /daily-bread
GET  /daily-bread?type=grocery
GET  /daily-bread/:id
GET  /daily-bread/unread-counts
POST /daily-bread/:id/confirm-residence
PATCH /daily-bread/:id/open
```

The `GET /daily-bread` response includes `residence.exists`, `items`, and `sections`. Grocery items without a residence have `status: address_required`.

After saving a residence, call `POST /daily-bread/:id/confirm-residence` to attach an immutable residence snapshot to that grocery gift.
When the mobile app opens a gift, call `PATCH /daily-bread/:id/open` to mark the gift and its related notification as read and refresh unread counts.

## Admin grocery issuance

Admin routes require an admin Bearer token and `daily_bread.manage` permission:

```text
GET  /admin/daily-bread
POST /admin/daily-bread/grocery
POST /admin/daily-bread/:id/cancel
```

Example request:

```json
{
  "title": "10kg Rice",
  "subtitle": "For another day to try again.",
  "description": "We’ll deliver to your home. Keep using CashDrop every day.",
  "audience": "specific_users",
  "userIds": ["user_id_1", "user_id_2"]
}
```

Use `"audience": "all_users"` without `userIds` to issue the gift to all active customer accounts.

Every issued gift creates a `daily_bread_received` notification with a deep link in the form:

```text
transfa://daily-bread/grocery/{giftId}
```

## Cash Bread

```text
GET /api/v1/wallet/cash-bread
GET /api/v1/wallet/cash-bread/ledger
POST /api/v1/admin/daily-bread/cash
```

Cash Bread is separate from the main wallet. When the main wallet is below the
admin-configured threshold (₦5,000 by default), the backend automatically uses
the main wallet first and Cash Bread for the remaining amount. This can include
transaction fees, Cash Bread does not expire, and it is not shown as a separate
payment option in the mobile UI.

Transfer quotes return `cashBreadEligible`, `cashBreadReason`, and
`cashBreadBalance`, and `threshold`. The deprecated `paymentSource` field is
ignored; the backend selects the funding split automatically.

```json
{
  "quoteId": "quote_ngn_12345",
  "passcode": "12345"
}
```

## Fee gifts

```text
POST /api/v1/admin/daily-bread/fees
GET  /api/v1/daily-bread
```

Fee gifts are usage entitlements, not wallet funds. The backend atomically
decrements `remainingUses` when an eligible transfer is confirmed and sets its
fee to zero.

## Demo data gifts

```text
GET  /api/v1/daily-bread/data-plans
GET  /api/v1/admin/daily-bread/data-plans
POST /api/v1/admin/daily-bread/data
```

Demo data gifts are recorded with `provider: DEMO` and
`fulfillmentStatus: SIMULATED`; no real bundle is sent. Stable plan IDs allow a
future VTU adapter to replace demo fulfillment without changing the mobile API.

Example admin data request:

```json
{
  "dataPlanId": "demo_2gb_30d",
  "subtitle": "To create new memories.",
  "description": "Keep using CashDrop every day.",
  "audience": "specific_users",
  "userIds": ["user_id_1"]
}
```
