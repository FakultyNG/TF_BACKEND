import { Controller, Get, Header } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";

@ApiExcludeController()
@Controller("integration-guide")
export class IntegrationGuideController {
  @Get()
  @Header("Content-Type", "text/html; charset=utf-8")
  get() {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Transfa API Integration Guide</title>
  <style>
    body{font-family:Arial,sans-serif;max-width:900px;margin:40px auto;padding:0 20px;line-height:1.6;color:#161616}
    code,pre{background:#f4f4f4;border-radius:6px}code{padding:2px 5px}pre{padding:14px;overflow:auto}
    h1,h2{color:#f41e42}li{margin:6px 0}.note{background:#fff4f5;border-left:4px solid #f41e42;padding:12px 16px}
  </style>
</head>
<body>
  <h1>Transfa API Integration Guide</h1>
  <p>Base URL: <code>/api/v1</code>. Mobile routes require a user Bearer token. Admin routes require an admin Bearer token and the required permission.</p>
  <p>Swagger: <a href="/api/v1/docs">/api/v1/docs</a> · <a href="/api/v1/docs-json">OpenAPI JSON</a></p>

  <h2>Residence</h2>
  <pre>GET    /residence
POST   /residence
PATCH  /residence
DELETE /residence</pre>
  <p>Save <code>addressLine</code>, <code>postalCode</code>, <code>city</code>, <code>state</code>, <code>landmark</code>, and <code>country</code>. Grocery gifts require a residence before delivery confirmation.</p>

  <h2>Daily Bread</h2>
  <pre>GET  /daily-bread
GET  /daily-bread/:id
GET  /daily-bread/unread-counts
PATCH /daily-bread/:id/open
POST /daily-bread/:id/confirm-residence</pre>
  <p>The response contains grocery, cash, data, and fee sections. Gift notifications use deep links such as <code>transfa://daily-bread/grocery/{giftId}</code>.</p>

  <h2>KYC status and NIN screen routing</h2>
  <pre>GET /kyc/status</pre>
  <p>Call this endpoint before opening a screen that requires NIN verification. It returns the complete KYC state, including whether the customer already has a verified NIN:</p>
  <pre>{
  "ninVerified": true,
  "ninMasked": "*******8901",
  "ninVerificationScore": 100,
  "ninVerificationRoute": "phone_match_otp"
}</pre>
  <p>If <code>ninVerified</code> is <code>true</code>, skip the NIN entry screen and open the next Debit Bread screen. If it is <code>false</code>, show the NIN entry screen and submit the NIN to <code>POST /kyc/nin/verify</code>. If that response has <code>otpRequired: true</code>, show the OTP screen and use <code>POST /kyc/nin/otp/confirm</code>.</p>

  <h2>CashDrop Transfer-to-Transfer payments</h2>
  <pre>POST /cash-drop/register
POST /cash-drop/resolve
POST /transfers/internal/quote
POST /transfers/internal/confirm</pre>
  <p>CashDrop registration links the verified profile image to the customer’s Transfer user. A dedicated virtual account is optional for this flow and is retained only for the future interbank CashDrop version.</p>
  <p>After <code>/cash-drop/resolve</code> recognizes a customer, use the returned <code>phoneNumber</code> with the internal quote endpoint:</p>
  <pre>POST /transfers/internal/quote
{
  "receiverPhoneNumber": "08012345678",
  "amount": 2500,
  "narration": "CashDrop payment"
}</pre>
  <p>The quote returns the recipient summary, <code>fee: 0</code>, and <code>totalDebit</code> equal to the amount. The confirmation endpoint atomically debits the sender’s main wallet and credits the recipient’s main wallet. It does not use a DVA, external bank provider, or Cash Bread.</p>
  <pre>POST /transfers/internal/confirm
{
  "quoteId": "quote_internal_...",
  "passcode": "12345"
}</pre>
  <p>Use the normal transaction authorization fields. The quote expires after 10 minutes and confirmation is idempotent.</p>

  <h2>Cash Bread</h2>
  <pre>GET /wallet/cash-bread
GET /wallet/cash-bread/ledger
POST /admin/daily-bread/cash</pre>
  <div class="note">Cash Bread is automatically used for the shortfall when the main wallet is below the admin-configured threshold (₦5,000 by default). The backend can combine main-wallet and Cash Bread funds, including transaction fees. Cash Bread does not expire and is not shown as a separate payment option in the transaction UI.</div>
  <p>Transfer quotes return <code>cashBreadEligible</code>, <code>cashBreadReason</code>, <code>cashBreadBalance</code>, and <code>threshold</code>. The backend selects the funding split automatically during confirmation.</p>

  <h2>Fee gifts</h2>
  <pre>POST /admin/daily-bread/fees</pre>
  <p>Fee gifts are usage entitlements. The backend atomically decrements <code>remainingUses</code> during eligible transfer confirmation and sets the fee to zero.</p>

  <h2>Demo data gifts</h2>
  <pre>GET  /daily-bread/data-plans
GET  /admin/daily-bread/data-plans
POST /admin/daily-bread/data</pre>
  <p>Demo plans use <code>provider: DEMO</code> and <code>fulfillmentStatus: SIMULATED</code>. Stable plan IDs can later be connected to a VTU provider without changing the mobile API.</p>
  <pre>GET /daily-bread/data-plans

POST /admin/daily-bread/data
{
  "dataPlanId": "demo_2gb_30d",
  "subtitle": "To create new memories.",
  "description": "Keep using CashDrop every day.",
  "audience": "specific_users",
  "userIds": ["user_id_1"]
}</pre>

  <h2>Admin gift issuance</h2>
  <pre>GET  /admin/daily-bread
GET  /admin/daily-bread/:id
POST /admin/daily-bread/grocery
POST /admin/daily-bread/cash
POST /admin/daily-bread/data
POST /admin/daily-bread/fees
POST /admin/daily-bread/:id/cancel</pre>
  <p>Use <code>audience: "specific_users"</code> with <code>userIds</code>, or <code>audience: "all_users"</code> for all active customer accounts.</p>
  <h2>Cash Bread threshold</h2>
  <pre>GET   /admin/cash-bread/threshold
PATCH /admin/cash-bread/threshold
{ "threshold": 5000 }</pre>
  <p>Finance and Super Admin users can change the threshold. A transfer below the threshold uses the main-wallet balance first and Cash Bread for the remaining amount when available. Daily Bread fee entitlements still waive fees and are consumed atomically.</p>
</body>
</html>`;
  }
}
