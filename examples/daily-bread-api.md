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
```

The `GET /daily-bread` response includes `residence.exists`, `items`, and `sections`. Grocery items without a residence have `status: address_required`.

After saving a residence, call `POST /daily-bread/:id/confirm-residence` to attach an immutable residence snapshot to that grocery gift.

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
