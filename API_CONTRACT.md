# TF API Contract

## Purpose

This file defines the API contract between the TF Flutter mobile app and the TF backend.

The Flutter app must only call TF backend APIs.

The Flutter app must NOT call:
- Lync directly
- Prembly or any KYC provider directly
- Sendchamp or any OTP provider directly
- Flutterwave directly
- Bill payment providers directly
- Gift card providers directly
- Push notification providers directly

All third-party provider integrations must happen only on the backend.

---

# Residence and Daily Bread

These routes are included in the generated Swagger document at `/api/v1/docs`.
The browser-friendly integration guide is available at `/api/v1/integration-guide`.
Locally, this is `http://localhost:4000/api/v1/integration-guide` when the API
runs on port 4000. The OpenAPI JSON is available at `/api/v1/docs-json`.
They require a mobile user Bearer token unless marked as admin.

## Residence

```text
GET    /api/v1/residence
POST   /api/v1/residence
PATCH  /api/v1/residence
DELETE /api/v1/residence
```

`POST` and `PATCH` accept `addressLine`, `postalCode`, `city`, `state`,
`landmark`, and `country`. The residence is used for grocery delivery.

## User Daily Bread

```text
GET  /api/v1/daily-bread
GET  /api/v1/daily-bread?type=grocery
GET  /api/v1/daily-bread/:id
GET  /api/v1/daily-bread/unread-counts
POST /api/v1/daily-bread/:id/confirm-residence
PATCH /api/v1/daily-bread/:id/open
```

`GET /daily-bread` returns the user's gifts, grouped sections, and whether a
gift is unread. After opening a gift, call `PATCH /api/v1/daily-bread/:id/open`
to mark the gift and its related Daily Bread notification as read; the response
includes refreshed unread counts. Push payloads continue to include the
`transfa://daily-bread/{type}/{giftId}` deep link.
residence exists. A grocery gift without a residence has
`status: address_required`. Confirming residence stores an address snapshot
on the gift.

## Admin grocery issuance

Admin routes require the `daily_bread.view` or `daily_bread.manage` permission:

```text
GET  /api/v1/admin/daily-bread
GET  /api/v1/admin/daily-bread/:id
POST /api/v1/admin/daily-bread/grocery
POST /api/v1/admin/daily-bread/:id/cancel
```

The grocery request contains `title`, optional `subtitle`, `description`,
`audience`, and `userIds` when `audience` is `specific_users`. Use
`audience: all_users` to issue the gift to all active customer accounts.

Each issued gift creates a `daily_bread_received` notification with a deep link
of the form `transfa://daily-bread/grocery/{giftId}`.

## Provider Integration Policy

Lync is the backend provider integration for DVA, wallet funding verification, NGN bank/account validation, NGN transfer submission, FX quotes, and USD/CNY payouts when `LYNC_ENABLED=true`.

When `LYNC_ENABLED=false`, the backend must use `MockLyncProvider` with the same Transfa request/response formats and `provider=mock_lync` in backend metadata.

The Flutter app must not receive Lync credentials, raw Lync payloads, or Lync endpoint paths. Mobile routes remain business routes such as `/wallet/dva/create`, `/funding/verify`, `/transfers/ngn/quote`, `/transfers/ngn/confirm`, `/transfers/usd/quote`, and `/transfers/cny/confirm`.

Sendchamp is the backend OTP provider when `OTP_PROVIDER=sendchamp` and `OTP_DEV_MODE=false`. Flutter continues to call only TF backend routes:

```text
POST /api/v1/auth/register/start  # creates registration session and sends its first OTP
POST /api/v1/auth/otp/send
POST /api/v1/auth/otp/resend
POST /api/v1/auth/otp/validate
```

Registration uses `register/start` for the initial OTP. `/auth/otp/send` remains
available for standalone OTP purposes and compatibility, but the registration
screen must not call both endpoints for the same button press.

The backend calls Sendchamp `/verification/create` and `/verification/confirm`, sends SMS OTPs with route `non_dnd`, stores only the TF OTP reference and provider reference in Redis, and never exposes `SENDCHAMP_API_KEY` or raw Sendchamp payloads to Flutter. In local development only, `OTP_DEV_MODE=true` may use the fixed mock OTP `123456`.

Provider callbacks use:

```text
POST /api/v1/webhooks/lync
POST /api/v1/webhooks/prembly
POST /api/v1/webhooks/sendchamp
```

Provider webhook routes are not JWT-protected. They must verify the provider signature using the matching webhook secret, store a `WebhookLog`, normalize the event, enforce idempotency, and then update Transfa ledger/transaction/KYC state. Duplicate valid webhooks must return success without repeating wallet credit, reversal, or KYC activation.

Strowallet callback URLs are `POST /api/v1/webhooks/strowallet/virtual-account` for DVA credits and `POST /api/v1/webhooks/strowallet/bank-transfer` for outgoing-transfer status. Both paths also accept `GET` provider/dashboard health probes and always acknowledge callback delivery with HTTP 200; unverified or malformed payloads are logged and are never applied to wallet or transaction state.

Sendchamp webhooks are delivery-status logs only. They must not verify OTPs, mark OTP sessions verified, log raw OTP codes, or change auth state. OTP verification remains controlled by the backend calling Sendchamp `/verification/confirm` from `POST /auth/otp/validate`.

---

# Base URLs

## Local Development

```text
http://localhost:4000/api/v1 

```

## Staging

```text
https://staging.transfaintel.xyz/api/v1

```

## Production

```text
https://api.transfaintel.xyz/api/v1

```





# Standard Response Format


## Success
```JSON
{
  "success": true,
  "message": "Request successful",
  "data": {}
}
```
## Error
```JSON
{
  "success": false,
  "message": "Something went wrong",
  "error": {
    "code": "ERROR_CODE"
  }
}
```

# Authentication 

Authenticated endpoints require:

Authorization: Bearer access_token

1. OTP

Phone number is the primary user identifier.

The login flow is:

Phone number + Passcode

OTP is used for phone verification and sensitive actions.

Provider behavior:
- Supported OTP purposes are `registration`, `login_verification`, `passcode_reset`, `sensitive_action`, and legacy `phone_verification`.
- Send/resend is rate limited per phone number and purpose.
- Validation allows a maximum of 3 attempts per OTP reference unless configured otherwise.
- Redis tracks `otpReference`, `phoneNumber`, `provider`, `providerReference`, `purpose`, `attempts`, `expiresAt`, and `verified`.
- Sendchamp SMS is used for live OTP delivery. The backend confirms OTPs with Sendchamp during validation.
- Local development may use `OTP_DEV_MODE=true` and `MOCK_OTP_CODE=123456`.
- Common OTP error codes: `INVALID_PHONE_NUMBER`, `OTP_SEND_FAILED`, `OTP_INVALID`, `OTP_EXPIRED`, `OTP_TOO_MANY_ATTEMPTS`, `OTP_VERIFICATION_FAILED`, `OTP_PROVIDER_UNAVAILABLE`.


## Send OTP

POST /auth/otp/send

### Request

```JSON
{
  "phoneNumber": "08103100000"
}
```
### Success Response
```JSON
{
  "success": true,
  "message": "OTP sent successfully",
  "data": {
    "phoneNumber": "2348103100000",
    "otpReference": "otp_ref_12345"
  }
}
```

## Resend OTP

POST /auth/otp/resend

### Request
```JSON
{
  "phoneNumber": "08103100000",
  "otpReference": "otp_ref_12345"
}
```
### Success Response
```JSON
{
  "success": true,
  "message": "OTP resent successfully",
  "data": {
    "otpReference": "otp_ref_67890"
  }
}
```

## Validate OTP

POST /auth/otp/validate

### Request
```JSON
{
  "phoneNumber": "08103100000",
  "otp": "123456",
  "otpReference": "otp_ref_12345"
}
```
### Success Response
```JSON
{
  "success": true,
  "message": "OTP validated successfully",
  "data": {
    "phoneVerified": true,
    "phoneNumber": "2348103100000"
  }
}
```

2. REGISTRATION

## Start Registration

POST /auth/register/start

This checks the user's phone number, prepares registration, and sends the first
live OTP in the same request. The mobile app must not immediately follow this
with `/auth/otp/send`; that would send a duplicate OTP and add latency.

If the normalized phone number already belongs to an account, no OTP is sent
and the endpoint returns HTTP 409 with
`error.code: "PHONE_NUMBER_ALREADY_REGISTERED"`.

### Request
```JSON
{
  "phoneNumber": "08103100000"
}
```
### Success Response
```JSON
{
  "success": true,
  "message": "Registration started successfully",
  "data": {
    "registrationToken": "reg_temp_12345",
    "phoneNumber": "2348103100000",
    "requiresOtp": true,
    "otpReference": "otp_ref_12345"
  }
}
```

## Complete Registration

POST /auth/register/complete

This endpoint creates the real TF user account only after pre-registration KYC has been completed successfully with the same `registrationToken`.

If BVN or selfie verification has not passed, the backend returns:

```JSON
{
  "success": false,
  "message": "KYC verification is required to complete registration",
  "error": {
    "code": "REGISTRATION_KYC_REQUIRED"
  }
}
```

### Request
```JSON
{
  "registrationToken": "reg_temp_12345",
  "passcode": "12345"
}
```
### Success Response
```JSON
{
  "success": true,
  "message": "Registration completed successfully",
  "data": {
    "accessToken": "jwt_access_token",
    "refreshToken": "jwt_refresh_token",
    "user": {
      "id": "usr_12345",
      "phoneNumber": "2348103100000",
      "kycStatus": "verified",
      "walletStatus": "active"
    }
  }
}
```

# BVN / KYC

BVN verification is required before DVA creation, wallet activation, wallet funding, and transfers.

A verified BVN can belong to only one Transfa account. Registration BVN lookup
checks the SHA-256 hash before calling the live provider, and registration is
checked again before account creation. An existing BVN returns HTTP 409 with
`error.code: "BVN_ALREADY_REGISTERED"`. A database unique constraint provides
the final race-condition safeguard; failed BVN checks do not reserve a BVN.

Current KYC provider: backend-selected provider. `KYC_PROVIDER=strowallet` is the default; `KYC_PROVIDER=bytid` and `KYC_PROVIDER=prembly` are switchable server-side, and `KYC_PROVIDER=mock` is for local development.

The frontend must not call KYC providers directly.
The frontend must not call Prembly directly.

Strowallet server-side implementation:

- Live BVN lookup: `GET {STROWALLET_BASE_URL}/api/kyc_getbvn/`
- The backend submits the BVN and public key, requires the returned first name, last name, and date of birth, and returns those details to the mobile app before selfie verification. The OTP-oriented Strowallet BVN endpoint is not used for this flow.

BytID selfie KYC implementation:

- BVN lookup: `POST {BYTID_BASE_URL}/identity/bvn` when `KYC_PROVIDER=bytid`
- BVN face match: `POST {BYTID_BASE_URL}/identity/bvn/face-match`
- `SELFIE_KYC_PROVIDER=bytid` uses BytID only for the selfie endpoint. `KYC_PROVIDER=strowallet` can remain the default for BVN lookup/verification.
- The selfie request does not accept another BVN. The backend reads the original BVN from the short-lived registration/KYC Redis session using `kycReference`, sends that same BVN with the selfie to BytID, then removes the plain BVN after a successful face match or normal session expiry.
- TF backend sends the BVN number, the selfie image, and the first name, last name, and date of birth already returned by the BVN verification step. The app must not ask the user to re-enter those identity fields.
- Each selfie attempt uses a new BytID `reference` derived from the internal `kycReference`. This prevents a retry from being rejected as `duplicate_reference`; the public `kycReference` does not change.
- The camera face shot and BVN-image face match are always required. Configure `BYTID_API_KEY` for both static and liveness-backed matching.
- Configure BytID dashboard webhooks to `POST {PUBLIC_API_BASE_URL}/api/v1/webhooks/bytid`. TF verifies `Bytid-Signature` with `BYTID_WEBHOOK_SECRET`, logs the event, deduplicates `Bytid-Event-Id`, and updates matched KYC records from `verification.completed` / `kyc.completed` events.

Prembly server-side implementation:

- BVN Advance: `POST {PREMBLY_BASE_URL}/verification/bvn`
- BVN + Face Validation: `POST {PREMBLY_BASE_URL}/verification/bvn_w_face`
- Status lookup: `GET {PREMBLY_BASE_URL}/verification/:id/status`
- Headers are sent server-side only: `app-id`, `x-api-key`, and JSON content headers.
- `KYC_FACE_MATCH_THRESHOLD` defaults to `95`.
- PostgreSQL stores BVN/NIN hashes or masked values only. Plain BVN is kept only in Redis for the short temporary KYC/session TTL needed between BVN verification and selfie validation.

1. Verify BVN During Registration

POST /kyc/bvn/verify

This endpoint verifies BVN during onboarding before a JWT exists. It is scoped by `registrationToken`.

Legacy authenticated KYC is still supported by omitting `registrationToken` and sending a valid `Authorization: Bearer access_token` header, but new mobile registration should use `registrationToken`.

## Request
```JSON
{
  "registrationToken": "reg_temp_12345",
  "bvn": "12345678901"
}
```
## Success Response
```JSON
{
  "success": true,
  "message": "BVN verified successfully",
  "data": {
    "kycReference": "kyc_ref_12345",
    "bvnVerified": true,
    "firstName": "John",
    "lastName": "Musa",
    "email": "test@test.com",
    "dateOfBirth": "yyyy-mm-dd",
    "country": "Nigeria",
  }
}
```

2. Validate BVN with Selfie During Registration

POST /auth/register/kyc/selfie-validate

This endpoint validates the user's live selfie against the BVN identity record.

The frontend captures the selfie image and sends it to TF backend.

TF backend cleans the base64 image and calls the KYC provider.

The frontend must not call Prembly or any provider directly.

The frontend must never skip the camera step after BVN success. It reads the public feature config at `GET /cash-drop/config`: `kycSelfieMode=static` performs a direct face-shot-to-BVN-image match, while `kycSelfieMode=bytid_liveness` performs BytID liveness before the BVN face match.

If face matching returns `faceMatch=false`, the temporary registration session
retains the already-verified BVN until its normal TTL expires. The frontend may
reset the camera and retry this endpoint with a new selfie and the same
`registrationToken` and `kycReference`. The raw BVN is cleared after a successful
face match.

`faceMatchStatus` is the provider outcome (`matched`, `not_matched`, or
`unavailable`). `faceMatchReason` explains a rejection without turning a normal
non-match into an API transport error. `livenessStatus` is `not_checked` when a
static `selfie_image` is used and `passed` when a BytID liveness session is used.

BytID non-2xx responses are mapped to safe actionable API errors instead of a
generic provider failure. Supported codes include `BYTID_VALIDATION_ERROR`,
`BYTID_INVALID_API_KEY`, `BYTID_INSUFFICIENT_BALANCE`,
`BYTID_LIVE_NOT_ENABLED`, `BYTID_IP_NOT_ALLOWED`,
`BYTID_INSUFFICIENT_SCOPE`, `BYTID_DUPLICATE_REFERENCE`, and
`BYTID_RATE_LIMITED`. Provider `request_id` and sanitized details are returned
under `error.details` for support diagnostics.

## Request

```json
{
  "registrationToken": "reg_temp_12345",
  "kycReference": "kyc_ref_12345",
  "selfieImageBase64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD..."
}
```
## Success Response
```JSON
{
  "success": true,
  "message": "Selfie validation successful",
  "data": {
    "kycStatus": "verified",
    "faceMatch": true,
    "confidenceScore": 99.9962,
    "faceMatchStatus": "matched",
    "faceMatchReason": null,
    "livenessStatus": "not_checked",
    "profileImageUrl": "https://res.cloudinary.com/dcqfxryee/image/upload/v174852/profile_usr_12345.jpg"
  }
}
```

3. Start BytID Liveness During Registration

`POST /kyc/bvn/liveness/start`

Used when `KYC_SELFIE_MODE=bytid_liveness`. The backend binds the BytID session
to the temporary registration/BVN session and returns the hosted camera URL.

```json
{
  "registrationToken": "reg_temp_12345",
  "kycReference": "kyc_ref_12345"
}
```

```json
{
  "success": true,
  "data": {
    "livenessSessionId": "5f1d9c2a-3b7e-4c0d-8a6f-2e9b1c4d7a30",
    "status": "pending",
    "url": "https://verify.elasto.ng/liveness/...",
    "expiresAt": "2026-10-15T12:30:00.000Z"
  }
}
```

4. Poll BytID Liveness Status

`POST /kyc/bvn/liveness/status`

The app polls this lightweight endpoint while the hosted camera is open. It sends
only `registrationToken`, `kycReference`, and `livenessSessionId`; the camera
image is not repeatedly uploaded. The response contains `status`, `score`,
`reasons`, and `usableForFaceMatch`.

5. Complete BytID Liveness and BVN Face Match

`POST /kyc/bvn/liveness/complete`

The app captures `profileImageBase64` with its front camera for the customer
profile and CashDrop. It is not sent to BytID for matching. The backend retrieves
the named liveness session directly from BytID, requires `status=passed` and
`usable_for_face_match=true`, then calls `/identity/bvn/face-match` with the
server-held BVN and `liveness_session_id`. Only after a successful live face
match is the camera image stored as the profile/CashDrop image.

```json
{
  "registrationToken": "reg_temp_12345",
  "kycReference": "kyc_ref_12345",
  "livenessSessionId": "5f1d9c2a-3b7e-4c0d-8a6f-2e9b1c4d7a30",
  "profileImageBase64": "data:image/jpeg;base64,/9j/4AAQ..."
}
```

While the hosted check is unfinished, `kycStatus` and `livenessStatus` are
`pending`. A completed success has `faceMatchStatus=matched` and
`livenessStatus=passed`. Failed and expired sessions require a new liveness
session; BytID sessions are single-use for face matching.

6. Get KYC Status

GET /kyc/status

## Success Response
```JSON
{
  "success": true,
  "message": "KYC status fetched successfully",
  "data": {
    "kycStatus": "verified",
    "provider": "prembly",
    "bvnVerified": true,
    "selfieVerified": true,
    "walletEligible": true,
    "ninVerified": true,
    "ninMasked": "*******8901",
    "ninVerificationScore": 100,
    "ninVerificationRoute": "phone_match_otp"
  }
}
```

The mobile app should call `GET /kyc/status` before opening a screen that requires
NIN verification. If `ninVerified` is `true`, skip the NIN entry screen and open
the next screen. If it is `false`, show the NIN entry screen and submit the NIN
to `POST /kyc/nin/verify`. The score and route are informational for displaying
verification state; they are not required to decide whether the NIN screen is skipped.

# LOGIN

1. Login with Phone and Passcode

POST /auth/login

## Request
```JSON
{
  "phoneNumber": "08103100000",
  "passcode": "12345"
}
```
## Success Response
```JSON
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "jwt_access_token",
    "refreshToken": "jwt_refresh_token",
    "user": {
      "id": "usr_12345",
      "phoneNumber": "2348103100000",
      "kycStatus": "verified",
      "walletStatus": "active"
    }
  }
}
```

2. Refresh Token

POST /auth/refresh-token

## Request
```JSON
{
  "refreshToken": "jwt_refresh_token"
}
```
## Success Response
```JSON
{
  "success": true,
  "message": "Token refreshed successfully",
  "data": {
    "accessToken": "new_jwt_access_token"
  }
}
```

3. Logout

POST /auth/logout

## Success Response
```JSON
{
  "success": true,
  "message": "Logged out successfully",
  "data": {
    "loggedOut": true
  }
}
```



# PASSCODE

Passcode is a 5-digit numeric app password.

1. Verify Active-Session Passcode

POST /auth/passcode/verify

Requires `Authorization: Bearer <access_token>`. Mobile uses this endpoint on
`/unlock/passcode` when a locally restored access/refresh session is still
active.

## Request
```json
{
  "passcode": "12345"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Passcode verified successfully",
  "data": {
    "verified": true
  }
}
```

2. Change Passcode

PATCH /auth/passcode/change

## Request
```JSON
{
  "oldPasscode": "12345",
  "newPasscode": "54321"
}
```
## Success Response
```JSON
{
  "success": true,
  "message": "Passcode changed successfully",
  "data": {
    "changed": true
  }
}
```
3. Reset Passcode

POST /auth/passcode/reset/request

Sends OTP to the user's registered phone number.

## Request
```json
{
  "phoneNumber": "08103100000"
}
```

## Success Response

```json
{
  "success": true,
  "message": "Passcode reset OTP sent successfully",
  "data": {
    "otpReference": "otp_ref_x7ab92"
  }
}
```

4. Verify Passcode Reset OTP

POST /auth/passcode/reset/verify

## Request

```json
{
  "phoneNumber": "08103100000",
  "otp": "123456",
  "otpReference": "otp_ref_x7ab92"
}
```

## Success Response

```json
{
  "success": true,
  "message": "OTP verified successfully",
  "data": {
    "resetToken": "reset_temp_12345"
  }
}
```

5. Complete Passcode Reset

POST /auth/passcode/reset/complete

## Request

```json
{
  "resetToken": "reset_temp_12345",
  "newPasscode": "54321"
}
```

## Success Response

```json
{
  "success": true,
  "message": "Passcode reset successfully",
  "data": {
    "reset": true
  }
}
```

# FACE UNLOCK

Face unlock compares a newly captured front-camera image with the customer's
active CashDrop camera profile. It does not use the BVN provider photo. A
successful match issues the same mobile access and refresh tokens as passcode
login. Face unlock is available only when both `CASH_DROP_ENABLED` and
`FACE_UNLOCK_ENABLED` are enabled.

1. Fetch Face Unlock Configuration

GET /auth/face-unlock/config

## Success Response
```json
{
  "success": true,
  "message": "Face unlock config fetched successfully",
  "data": {
    "enabled": true,
    "countdownEnabled": true,
    "countdownSeconds": 5,
    "maxAttempts": 3,
    "lockoutSeconds": 3600
  }
}
```

2. Unlock With Face

POST /auth/face-unlock

## Request
```json
{
  "phoneNumber": "08103100000",
  "faceImageBase64": "data:image/jpeg;base64,/9j/4AAQ..."
}
```

## Success Response
```json
{
  "success": true,
  "message": "Face unlock successful",
  "data": {
    "accessToken": "jwt_access_token",
    "refreshToken": "jwt_refresh_token",
    "user": {
      "id": "user_uuid",
      "phoneNumber": "2348103100000"
    }
  }
}
```

Failed matches return `FACE_UNLOCK_FAILED`. After `FACE_UNLOCK_MAX_ATTEMPTS`
failed matches, requests return `FACE_UNLOCK_LOCKED` until
`FACE_UNLOCK_LOCKOUT_SECONDS` expires. Matching uses
`CASH_DROP_MATCH_THRESHOLD`.

Relevant environment variables:

```text
FACE_UNLOCK_ENABLED=true
FACE_UNLOCK_COUNTDOWN_ENABLED=true
FACE_UNLOCK_COUNTDOWN_SECONDS=5
FACE_UNLOCK_MAX_ATTEMPTS=3
FACE_UNLOCK_LOCKOUT_SECONDS=3600
```

# DEDICATED VIRTUAL ACCOUNT

DVA is created only after required KYC is completed.

Backend uses verified BVN and phone number to request DVA from provider.

With Strowallet, `preferredBank: "auto"` uses the provider's default
`/api/virtual-bank/new-customer/` route. The bank-specific Sterling route is
used only when `preferredBank` explicitly requests Sterling. Production must
set `STROWALLET_MODE=live`, a live `STROWALLET_PUBLIC_KEY`, and a public HTTPS
webhook URL. If the verified BVN record contains no email, the backend derives
a unique provider-only address under `STROWALLET_CUSTOMER_EMAIL_DOMAIN`; it
does not write that fallback address into the customer's profile.

Frontend must not call provider directly.

1. Create Dedicated Virtual Account

POST /wallet/dva/create

## Request
```json
{
  "preferredBank": "auto"
}
Success Response
{
  "success": true,
  "message": "Dedicated virtual account created successfully",
  "data": {
    "bankName": "Wema Bank",
    "accountNumber": "1234567890",
    "accountName": "TransFa JOHN MUSA",
    "provider": "lync",
    "status": "active"
  }
}
```

2. Get Dedicated Virtual Account

GET /wallet/dva

## Success Response
```json
{
  "success": true,
  "message": "Dedicated virtual account fetched successfully",
  "data": {
    "bankName": "Wema Bank",
    "accountNumber": "1234567890",
    "accountName": "TransFa JOHN MUSA",
    "provider": "lync",
    "status": "active"
  }
}
```


# WALLET

Users only hold NGN wallet balance in the app.

USD and CNY are payout currencies, not wallet balances.

1. Get Wallet Balance

GET /wallet/balance

## Success Response
```json
{
  "success": true,
  "message": "Wallet balance fetched successfully",
  "data": {
    "balance": 250000,
    "currency": "NGN",
    "status": "active"
  }
}
```

2. Get Wallet Summary

GET /wallet/summary

## Success Response
```json
{
  "success": true,
  "message": "Wallet summary fetched successfully",
  "data": {
    "balance": 250000,
    "currency": "NGN",
    "totalInflow": 500000,
    "totalOutflow": 250000,
    "pendingTransactions": 1
  }
}
```

# FUNDING

Funding happens when user transfers to their DVA.

Provider webhook confirms funding.

The app may also request manual verification using transaction reference.

1. Verify Funding

POST /funding/verify

## Request
```json
{
  "reference": "TRFA_REF_12345"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Funding verified successfully",
  "data": {
    "transactionId": "txn_001",
    "amount": 50000,
    "currency": "NGN",
    "status": "successful"
  }
}
```


# NGN TRANSFER

0. Match Device Contacts

POST /transfers/contacts/match (Bearer token required)

```json
{ "phoneNumbers": ["+2348012345678", "08098765432"] }
```

The API normalizes at most 500 submitted numbers and returns only active Transfa users among them that have an active DVA. Each item includes `userId`, canonical `phoneNumber`, `displayName`, CashDrop/profile `profileImageUrl`, `accountNumber`, `accountName`, `bankName`, and `bankCode`. The mobile Contacts picker uses this response and fills the existing Pay Sheet after selection.

1. Get Banks

GET /transfers/ngn/banks

## Success Response
```json
{
  "success": true,
  "message": "Banks fetched successfully",
  "data": [
    {
      "code": "044",
      "name": "Access Bank"
    },
    {
      "code": "058",
      "name": "GTBank"
    }
  ]
}
```

2. Resolve Account

POST /transfers/ngn/resolve-account

## Request
```json
{
  "bankCode": "044",
  "accountNumber": "0123456789"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Account resolved successfully",
  "data": {
    "accountName": "JOHN DOE",
    "accountNumber": "0123456789",
    "bankCode": "044",
    "bankName": "Access Bank",
    "transfaUserMatched": true,
    "transfaUserId": "cm_user_id",
    "profileImageUrl": "https://cdn.example.com/cashdrop-profile.jpg"
  }
}
```

`transfaUserMatched` is true only when the live resolved account number, or the
resolved account name, exactly matches an active Transfa user's active DVA at
the same bank. `profileImageUrl` is populated only from that user's active
CashDrop profile; otherwise both nullable fields are `null` and the mobile app
renders the resolved account-name initials.

When Strowallet is the live banking provider, account resolution must also
return the provider's name-enquiry reference. The backend accepts Strowallet's
documented and legacy reference-key variants, stores the normalized reference
inside the server-side quote, and never exposes it to the mobile client. If it
is absent, resolution fails before a wallet debit can be attempted.

3. Suggest Banks by Account Number

POST /transfers/ngn/suggest-banks

This endpoint is used when the user enters a 10-digit NGN account number and the app wants possible bank/account matches before the user selects a bank. The backend returns up to 5 suggestions ordered by highest confidence first.

## Request
```json
{
  "accountNumber": "0123456789"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Bank suggestions fetched successfully",
  "data": {
    "accountNumber": "0123456789",
    "suggestions": [
      {
        "accountName": "JOHN DOE",
        "accountNumber": "0123456789",
        "bankCode": "044",
        "bankName": "Access Bank",
        "confidence": 95
      },
      {
        "accountName": "JOHN DOE",
        "accountNumber": "0123456789",
        "bankCode": "058",
        "bankName": "GTBank",
        "confidence": 88
      },
      {
        "accountName": "JOHN DOE",
        "accountNumber": "0123456789",
        "bankCode": "035",
        "bankName": "Wema Bank",
        "confidence": 80
      }
    ]
  }
}
```

Notes:
- Mobile should call this after the account number reaches 10 digits.
- Suggestions are capped at 5 and sorted by `confidence` descending. Mobile should display them in the returned order.
- If more than one suggestion is returned, the user should select the correct bank before proceeding.
- The backend still requires `bankCode` and `accountNumber` for `/transfers/ngn/resolve-account` and `/transfers/ngn/quote`.
- In local mock mode, suggestions are deterministic placeholders. With Strowallet, production candidates are computed locally using the CBN NUBAN checksum algorithm from `03balogun/nuban-bank-prediction-algorithm` and the bundled comprehensive Nigerian-bank directory. Candidates are mapped to Strowallet's live bank codes and returned without repeated name-enquiry calls, so the list is near-instant. The selected bank/account is still verified by Strowallet before a quote or payment can proceed.

4. NGN Transfer Quote

POST /transfers/ngn/quote

## Request
```json
{
  "bankCode": "044",
  "accountNumber": "0123456789",
  "amount": 10000,
  "narration": "TF Transfer"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Transfer quote generated successfully",
  "data": {
    "amount": 10000,
    "fee": 50,
    "totalDebit": 10050,
    "currency": "NGN",
    "quoteId": "quote_ngn_12345",
    "narration": "TF Transfer",
    "expiresAt": "2026-05-25T10:35:00Z"
  }
}
```

5. Confirm NGN Transfer

POST /transfers/ngn/confirm

## Request
```json
{
  "quoteId": "quote_ngn_12345",
  "biometricDeviceId": "device_12345",
  "narration": "TF Transfer"
}
```

Exactly one authorization method is required. Send `biometricDeviceId` only
after a successful local Face ID/fingerprint prompt on an enabled trusted
device. If biometric authentication is unavailable or cancelled, send the
user's 5-digit `passcode` instead.

## Success Response
```json
{
  "success": true,
  "message": "Transfer submitted successfully",
  "data": {
    "transactionId": "txn_002",
    "status": "processing",
    "amount": 10000,
    "fee": 50,
    "totalDebit": 10050,
    "currency": "NGN",
    "narration": "TF Transfer",
    "reference": "TF-20260525-001",
    "accountName": "John Musa",
    "accountNumber": "0123456789",
    "bankName": "Access Bank"
  }
}
```

For Strowallet failures, the backend returns a provider-safe actionable error
code such as `STROWALLET_NAME_ENQUIRY_REFERENCE_MISSING`,
`STROWALLET_TRANSFER_REQUEST_FAILED`, or `STROWALLET_TRANSFER_REJECTED`.
Rejected submissions are reversed automatically and cannot leave the user's
wallet debited. Messages distinguish live credential/mode problems, provider
payout balance, beneficiary verification expiry, amount limits, and temporary
provider outages without exposing credentials or raw provider payloads. Safe
provider rejection text is retained in `error.details.providerReason`, and the
public message distinguishes an invalid `STROWALLET_PUBLIC_KEY` from a valid
account that has not been authorized for live bank transfers.

For successful NGN transfers, the backend sends the authenticated customer's
`Transfa | FirstName LastName` as Strowallet's `SenderName`. When an incoming DVA
credit's sender name (with the Transfa prefix removed) matches an active Transfa profile, beneficiary
history and receipt responses use that sender name, report `bankName` as
`Transfa`, and use the sender's active CashDrop image. Unmatched external bank
credits retain the originating bank name supplied by the provider.

Configure the Strowallet transfer callback as:

`POST {PUBLIC_API_BASE_URL}/{API_PREFIX}/webhooks/strowallet/bank-transfer`

The default path is `/api/v1/webhooks/strowallet/bank-transfer`. Both `GET` and
`POST` return HTTP 200 so the Strowallet dashboard can validate the callback.
POST payloads are logged before processing; unverified payloads are acknowledged
but never applied. Transfer status and reference fields may be supplied either at
the payload root or under `data` / `data.transfer`. A verified successful event
updates the matched NGN transfer from `processing` to `successful`.

The bank-transfer submission response is the primary completion signal. When
Strowallet returns an explicit `success: true` (or the string `"true"`) at the
response root or inside `data`, the backend immediately records the transaction
as `successful` and returns that status to the app. The callback and status
polling paths remain reconciliation fallbacks for submissions without an
explicit success signal.

The mobile receipt also polls `GET /transactions/:id` every three seconds while
the transfer is processing. That endpoint asks Strowallet's configured
`STROWALLET_VERIFY_TRANSFER_WEBHOOK_PATH` for the latest provider status, so a
successful transfer is reconciled even when callback delivery is delayed or
temporarily unreachable. The response then returns `status: successful`, which
the app maps to its transfer-success popup and completed receipt.


# USD TRANSFER

USD transfer is a payout flow, User pays from NGN wallet.

Backend handles FX, provider routing, payout, and reconciliation.
This endpoint receives the full USD transfer details before quote generation.

The backend validates the beneficiary details, calculates fees, checks payout route availability, and returns a locked quote.

1. USD Transfer Quote

POST /transfers/usd/quote

## Request

```json
{
  "amount": 100,
  "recipientCountry": "US",
  "purpose": "supplier_payment",
  "paymentReference": "Invoice #US-9282",
  "beneficiary": {
    "bankName": "Bank of America",
    "accountNumber": "1234567890",
    "accountName": "ABC Trading Ltd",
    "swiftCode": "BOFAUS3N",
    "routingNumber": "026009593"
  }
}
```

## Success Response

```json
{
  "success": true,
  "message": "USD transfer quote generated successfully",
  "data": {
    "quoteId": "quote_usd_12345",
    "payoutCurrency": "USD",
    "payoutAmount": 100,
    "purpose": "supplier_payment",
    "recipientName": "ABC Trading Ltd",
    "recipientCountry": "US",
    "fxRate": 1650,
    "providerFee": 2500,
    "tfFee": 1500,
    "totalNgnDebit": 169000,
    "estimatedSettlementTime": "1-3 business days",
    "expiresAt": "2026-05-25T10:35:00Z"
  }
}
```

2. Confirm USD Transfer

POST /transfers/usd/confirm

This endpoint confirms a previously generated quote.

The backend uses the quoteId to retrieve the stored transfer details.

## Request

```json
{
  "quoteId": "quote_usd_12345",
  "passcode": "12345",
  "purpose": "supplier_payment"
}
```

### Success Response

```json
{
  "success": true,
  "message": "USD transfer submitted successfully",
  "data": {
    "transactionId": "txn_usd_001",
    "status": "processing",
    "payoutAmount": 100,
    "purpose": "supplier_payment",
    "payoutCurrency": "USD",
    "totalNgnDebit": 169000
  }
}
```


# CNY TRANSFER

CNY transfer is a payout flow, User pays from NGN wallet.

Backend handles FX, provider routing, payout, and reconciliation.
This endpoint receives the full Chinese CNY transfer details before quote generation.

The backend validates the beneficiary details, calculates fees, checks payout route availability, and returns a locked quote.

1. CNY Transfer Quote

POST /transfers/cny/quote

## Request
```json
{
  "amount": 5000,
  "recipientCountry": "China",
  "purpose": "supplier_payment",
  "paymentReference": "Invoice #CN-9282",
  "beneficiary": {
    "bankName": "Bank of China",
    "accountNumber": "1234567890",
    "accountName": "Shenzhen ABC Trading Ltd",
    "swiftCode": "BKCHCNBJ"
  }
}
```

### Success Response

```json
{
  "success": true,
  "message": "CNY transfer quote generated successfully",
  "data": {
    "quoteId": "quote_cny_12345",
    "payoutCurrency": "CNY",
    "payoutAmount": 5000,
    "purpose": "supplier_payment",
    "recipientName": "Shenzhen ABC Trading Ltd",
    "recipientCountry": "China",
    "fxRate": 230,
    "providerFee": 3000,
    "tfFee": 2500,
    "totalNgnDebit": 1155500,
    "estimatedSettlementTime": "1-3 business days",
    "expiresAt": "2026-05-25T10:35:00Z"
  }
}
```

2. Confirm CNY Transfer

POST /transfers/cny/confirm

This endpoint confirms a previously generated quote.

The backend uses the quoteId to retrieve the stored transfer details.

## Request

```json
{
  "quoteId": "quote_cny_12345",
  "passcode": "12345",
  "purpose": "supplier_payment"
}
```

## Success Response

```json
{
  "success": true,
  "message": "CNY transfer submitted successfully",
  "data": {
    "transactionId": "txn_cny_001",
    "status": "processing",
    "payoutAmount": 5000,
    "purpose": "supplier_payment",
    "payoutCurrency": "CNY",
    "totalNgnDebit": 1155500
  }
}
```


# GIFT CARDS

1. List Gift Cards

GET /gift-cards

## Success Response
```json
{
  "success": true,
  "message": "Gift cards fetched successfully",
  "data": [
    {
      "id": "gift_reeplay_usd",
      "name": "Reeplay Gift Card",
      "currency": "USD",
      "minAmount": 10,
      "maxAmount": 2500
    }
  ]
}
```

2. Gift Card Quote

POST /gift-cards/quote

## Request
```json
{
  "giftCardId": "gift_reeplay_usd",
  "amount": 50,
  "currency": "USD"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Gift card quote generated successfully",
  "data": {
    "quoteId": "quote_gift_12345",
    "giftCardId": "gift_reeplay_usd",
    "giftCardName": "Reeplay Gift Card",
    "amount": 50,
    "currency": "USD",
    "totalNgnDebit": 85000,
    "fee": 1000,
    "expiresAt": "2026-05-25T10:35:00Z"
  }
}
```

3. Create/Buy Gift Card

POST /gift-cards/create

## Request
```json
{
  "quoteId": "quote_gift_12345",
  "passcode": "12345"
}
```

## Success Response
```json
{
  "success": true,
  "message": "Gift card purchase submitted successfully",
  "data": {
    "purchaseId": "gift_purchase_001",
    "transactionId": "txn_gift_001",
    "status": "processing",
    "giftCardName": "Reeplay Gift Card",
    "amount": 50,
    "currency": "USD",
    "totalNgnDebit": 85000,
    "fee": 1000,
    "createdAt": "2026-05-25T10:35:00Z"
  }
}
```

`purchaseId` identifies the gift-card order. `transactionId` identifies the
related NGN wallet ledger transaction. Clients must not treat these identifiers
as interchangeable.

4. List My Gift Card Purchases

GET /gift-cards/purchases?page=1&limit=20&status=delivered

`status` is optional. Supported values are `processing`, `delivered`, `failed`,
`reversed`, and `expired`.

## Success Response
```json
{
  "success": true,
  "message": "Gift card purchases fetched successfully",
  "data": {
    "items": [
      {
        "purchaseId": "gift_purchase_001",
        "transactionId": "txn_gift_001",
        "giftCardName": "Reeplay Gift Card",
        "productImageUrl": "https://cdn.example.com/gift-cards/reeplay.png",
        "amount": 50,
        "currency": "USD",
        "totalNgnDebit": 85000,
        "fee": 1000,
        "status": "delivered",
        "redemptionCodeMasked": "****-****-4821",
        "createdAt": "2026-05-25T10:35:00Z",
        "deliveredAt": "2026-05-25T10:36:00Z",
        "expiresAt": "2027-05-25T23:59:59Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 1,
      "totalPages": 1
    }
  }
}
```

5. Get Gift Card Purchase Details

GET /gift-cards/purchases/:purchaseId

## Success Response
```json
{
  "success": true,
  "message": "Gift card details fetched successfully",
  "data": {
    "purchaseId": "gift_purchase_001",
    "transactionId": "txn_gift_001",
    "giftCardName": "Amazon Gift Card",
    "amount": 50,
    "currency": "USD",
    "status": "delivered",
    "totalNgnDebit": 85000,
    "fee": 1000,
    "redemptionCode": "AMZN-ABCD-EFGH-4821",
    "redemptionCodeMasked": "****-****-4821",
    "redemptionInstructions": "Redeem with the issuing merchant.",
    "createdAt": "2026-05-25T10:35:00Z",
    "deliveredAt": "2026-05-25T10:36:00Z",
    "expiresAt": "2027-05-25T23:59:59Z"
  }
}
```

The backend must encrypt redemption codes at rest. Purchase-list responses must
return only `redemptionCodeMasked`; the full `redemptionCode` is returned only
from the authenticated purchase-detail endpoint.


# SUPPORT TICKETS

Support tickets are linked to:
- transactions
- wallet funding
- KYC
- transfer issues
- account issues

when creating support ticket, transactionId is optional.
If provided, backend attaches transaction metadata.
If not provided, backend creates a general support ticket.

1. Create Support Ticket

`POST /support/tickets`

Creates a support ticket.
If transactionId is provided, backend automatically attaches transaction metadata.

## Request

```json
{
  "transactionId": "txn_usd_001",
  "subject": "Recipient has not received payment",
  "message": "The transfer is still pending after 24 hours."
}
```

## Success Response

```json
{
  "success": true,
  "message": "Support ticket created successfully",
  "data": {
    "ticketId": "ticket_12345",
    "status": "open",
    "createdAt": "2026-05-25T10:35:00Z"
  }
}
```

2. Get User Tickets

`GET /support/tickets`

## Success Response

```json
{
  "success": true,
  "message": "Support tickets fetched successfully",
  "data": {
    "items": [
      {
        "ticketId": "ticket_12345",
        "subject": "Recipient has not received payment",
        "status": "in_review",
        "createdAt": "2026-05-25T10:35:00Z"
      }
    ]
  }
}
```

3. Get Ticket Details

`GET /support/tickets/:ticketId`

## Success Response

```json
{
  "success": true,
  "message": "Support ticket details fetched successfully",
  "data": {
    "ticketId": "ticket_12345",
    "transactionId": "txn_usd_001",
    "subject": "Recipient has not received payment",
    "status": "in_review",
    "messages": [
      {
        "sender": "user",
        "message": "The transfer is still pending after 24 hours.",
        "createdAt": "2026-05-25T10:35:00Z"
      },
      {
        "sender": "support",
        "message": "We are currently checking with the provider.",
        "createdAt": "2026-05-25T11:00:00Z"
      }
    ]
  }
}
```

4. Reply to Ticket

`POST /support/tickets/:ticketId/reply`

## Request

```json
{
  "message": "Any update on this issue?"
}
```

## Success Response

```json
{
  "success": true,
  "message": "Reply sent successfully",
  "data": {
    "ticketId": "ticket_12345",
    "replyId": "reply_001"
  }
}
```

5. Close Ticket

`POST /support/tickets/:ticketId/close`

## Success Response

```json
{
  "success": true,
  "message": "Ticket closed successfully",
  "data": {
    "ticketId": "ticket_12345",
    "status": "closed"
  }
}
```

# TRANSACTIONS

1. Get Transaction History

GET /transactions

## Optional Query Params
?type=ngn_transfer&status=successful&page=1&limit=20

### Success Response
```json
{
  "success": true,
  "message": "Transactions fetched successfully",
  "data": {
    "items": [
      {
        "id": "txn_001",
        "type": "wallet_funding",
        "amount": 50000,
        "currency": "NGN",
        "status": "successful",
        "description": "Wallet funding",
        "fee": 0,
        "totalDebit": 50000,
        "reference": "TF-20260525-001",
        "displayReference": "TF482",
        "counterpartyName": "John Musa",
        "counterpartyAccount": "0123456789",
        "bankName": "Access Bank",
        "narration": "TF Transfer",
        "createdAt": "2026-05-25T10:30:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 1
    }
  }
}
```

2. Get Transaction Details

GET /transactions/:id

### Success Response
```json
{
  "success": true,
  "message": "Transaction fetched successfully",
  "data": {
    "id": "txn_001",
    "type": "wallet_funding",
    "amount": 50000,
    "currency": "NGN",
    "status": "successful",
    "reference": "TF-20260525-001",
    "displayReference": "TF482",
    "description": "Wallet funding",
    "createdAt": "2026-05-25T10:30:00Z"
  }
}
```

`displayReference` is the short, customer-facing transaction reference used in
receipts and transaction screens. It is five characters and starts with `TF`.
The full `id` and `reference` remain internal reconciliation identifiers and
must be used for transaction lookup, webhooks, provider reconciliation, and
support-ticket attachment.


# PROFILE

1. Get Profile

GET /profile

## Success Response
```json
{
  "success": true,
  "message": "Profile fetched successfully",
  "data": {
    "id": "usr_12345",
    "firstName": "John",
    "lastName": "Musa",
    "email": "test@test.com",
    "phoneNumber": "2348103100000",
    "dateOfBirth": "yyyy-mm-dd",
    "gender": "Male",
    "country": "Nigeria",
    "profileImageUrl": "https://cdn.example.com/kyc-selfie.jpg",
    "kycStatus": "verified",
    "walletStatus": "active"
  }
}
```

2. Update Profile

PATCH /profile

## Request
```json
{
    "firstName": "newfirstname",
    "lastName": "newlastname",
    "email": "newemail@test.com",
    "dateOfBirth": "yyyy-mm-dd",
    "gender": "Male"
}
```

`phoneNumber`, `kycStatus`, `walletStatus`, and `profileImageUrl` are
server-controlled fields and cannot be changed through this endpoint. Phone
number changes require a separate OTP-verified flow.
## Success Response
```json
{
  "success": true,
  "message": "Profile updated successfully",
  "data": {
    "firstName": "newfirstname",
    "lastName": "newlastname",
    "email": "newemail@test.com",
    "phoneNumber": "2348103100000",
    "dateOfBirth": "yyyy-mm-dd",
    "kycStatus": "verified"
  }
}
```


# BIOMETRICS

Biometric authentication is handled locally on the mobile device.

## Supported methods:
Face ID
Fingerprint

The backend does not receive or store biometric data.

## The frontend handles:
device biometric check
Face ID prompt
fingerprint prompt
secure local token storage

## The backend handles:
enabling biometric login
disabling biometric login
confirming biometric login session
tracking biometric status
Get Biometric Status


1. Get Biometric Status

GET /auth/biometric/status?deviceId=device_12345

### Success Response
```json
{
  "success": true,
  "message": "Biometric status fetched successfully",
  "data": {
    "enabled": true,
    "method": "face_id",
    "deviceId": "device_12345"
  }
}
```

2. Enable Biometric Login

`POST /auth/biometric/enable`

The frontend automatically detects the biometric method supported by the device. If the device supports multiple biometric types or the exact type cannot be determined, use "biometric".

Possible methods:
- face_id
- fingerprint

### Request

```json
{
  "method": "face_id",
  "deviceId": "device_12345"
}
```

### Success Response
```json
{
  "success": true,
  "message": "Biometric login enabled successfully",
  "data": {
    "enabled": true,
    "method": "face_id",
    "deviceId": "device_12345"
  }
}
```

3. Disable Biometric Login

POST /auth/biometric/disable

### Request
```json
{
  "deviceId": "device_12345"
}
```

### Success Response
```json
{
  "success": true,
  "message": "Biometric login disabled successfully",
  "data": {
    "enabled": false
  }
}
```

4. Biometric Login

POST /auth/biometric/login

This endpoint is called after the frontend successfully completes local biometric authentication.

### Request
```json
{
  "deviceId": "device_12345"
}
```

### Success Response
```json
{
  "success": true,
  "message": "Biometric login successful",
  "data": {
    "accessToken": "jwt_access_token",
    "refreshToken": "jwt_refresh_token",
    "user": {
      "id": "usr_12345",
      "phoneNumber": "2348103100000",
      "kycStatus": "verified",
      "walletStatus": "active"
    }
  }
}
```


# NOTIFICATIONS

## Notifications support:
- app updates
- wallet activities
- transfer alerts
- security alerts
- KYC updates
- support updates
- promotional campaigns

## The frontend controls:
- colors
- icons
- card styles
- badges

### based on:
- notificationCategory
- priority
- type

## Backend sends semantic notification data only.



1. Get Notifications

`GET /notifications?page=1&limit=20`

#### Success Response

```json
{
  "success": true,
  "message": "Notifications fetched successfully",
  "data": {
    "items": [
      {
        "id": "notif_001",
        "type": "app_update",
        "notificationCategory": "update",
        "mainHeader": "Software Update",
        "subHeader": "Transfa 1.5",
        "body": "Transfa 1.5 intoduces list for vendors",
        "imageUrl": "https://tfapp.com/update-banner.png",
        "priority": "normal",
        "deepLink": "tf://wallet",
        "ctaText": "Get Transfa",
        "ctaUrl": "https://appstore.com/tf",
        "isRead": false,
        "createdAt": "2026-05-25T10:30:00Z"
      },
      {
        "id": "notif_002",
        "type": "security_alert",
        "notificationCategory": "security",
        "header": "New Login Detected",
        "body": "Your TF account was accessed from a new device.",
        "imageUrl": "https://tfapp.com/update-banner.png",
        "priority": "high",
        "deepLink": "tf://security/activity",
        "isRead": false,
        "createdAt": "2026-05-25T11:00:00Z"
      },
      {
        "id": "notif_003",
        "type": "usd_transfer",
        "notificationCategory": "transactions",
        "header": "Edward Bette",
        "body": "Sent $420 for Goof",
        "imageUrl": "https://tfapp.com/update-banner.png",
        "priority": "high",
        "deepLink": "tf://security/activity",
        "isRead": false,
        "createdAt": "2026-05-25T11:00:00Z"
      },
      {
        "id": "notif_004",
        "type": "promotion",
        "notificationCategory": "system",
        "header": "Get a Transfa card",
        "body": "Transfa card is now available for collection.",
        "imageUrl": "https://tfapp.com/update-banner.png",
        "priority": "high",
        "deepLink": "tf://security/activity",
        "isRead": false,
        "createdAt": "2026-05-25T11:00:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 2
    }
  }
}
```


2. Mark Notification As Read

`PATCH /notifications/:notificationId/read`

#### Success Response

```json
{
  "success": true,
  "message": "Notification marked as read successfully",
  "data": {
    "notificationId": "notif_001",
    "isRead": true
  }
}
```



3. Mark All Notifications As Read

`PATCH /notifications/read-all`

#### Success Response

```json
{
  "success": true,
  "message": "All notifications marked as read successfully",
  "data": {
    "updated": true
  }
}
```

4. Notification Categories

```text
system
transactions
update
security
```


5. Notification Priorities

```text
low
normal
high
critical
```


6. Notification Types

```text
app_update
wallet_funded
wallet_debited
ngn_transfer
usd_transfer
cny_transfer
processing
security_alert
kyc_verified
kyc_rejected
support_reply
promotion
```

## Frontend Rendering Rules

Frontend should:
- determine colors from notificationCategory/type
- determine icons from notificationCategory/type
- determine badge styles from priority
- deep link users to the appropriate screen using deepLink
- display CTA button only if ctaText exists


# FIREBASE FCM

1. Notifications Device Tokens

POST /notifications/device-token/register

## Request:
```json
{
  "deviceId": "device_12345",
  "fcmToken": "firebase_device_token",
  "platform": "android"
}
```

### Supported platforms:
- android
- ios
- web

### Behavior:
- authenticated user only
- save or update token
- if same deviceId exists for user, update token
- mark token active
- save platform
- save lastUsedAt

## Response:
```json
{
  "success": true,
  "message": "Device token registered successfully",
  "data": {
    "registered": true
  }
}
```

2. Remove FCM Device Token

POST /notifications/device-token/remove

## Request:
```json
{
  "deviceId": "device_12345"
}
```

### Behavior:
- authenticated user only
- deactivate token for that device/user

## Response:
```json
{
  "success": true,
  "message": "Device token removed successfully",
  "data": {
    "removed": true
  }
}
```

# CASHDROP

## Purpose
CashDrop allows a TF user to scan another user's verified profile image and start a fee-free Transfer-to-Transfer wallet payment. The current flow resolves the recipient's Transfer phone number; DVA details remain for the future interbank CashDrop version.

Important:
- This is NOT QR code scanning.
- This is image matching.
- The Flutter app invokes the phone camera, captures the profile image, and sends it to the backend.
- The backend resolves the scanned image against stored verified profile image fingerprints.
- The backend returns the matched Transfer user and current phone number if a safe match is found.
- The frontend must not perform image matching locally.
- The frontend must not expose raw DVA lookup logic.
- The frontend must call `GET /cash-drop/config` before showing CashDrop camera actions. If `featureEnabled=false`, do not request camera permission and do not show scan/register actions.


## Product Flow

```text
User completes KYC
→ Selfie is verified
→ Selfie becomes profile image
→ Backend generates image fingerprint/hash
→ Backend links image fingerprint to the user's Transfer profile

Another user taps Scan to Pay
→ Flutter opens camera
→ User scans/captures receiver's profile image
→ Flutter sends scanned image to backend
→ Backend generates scanned image fingerprint/hash
→ Backend compares scanned fingerprint with stored fingerprints
→ Backend resolves receiver
→ Flutter shows the receiver and opens the Transfer-to-Transfer dial pad
→ Flutter requests a fee-free internal-transfer quote
→ Flutter shows the transaction summary
→ Flutter confirms the main-wallet-to-main-wallet payment
```

---

## Feature Config

`GET /cash-drop/config`

This endpoint is public and is used by the mobile app before opening CashDrop or KYC selfie camera flows.

### Success Response

```json
{
  "success": true,
  "message": "CashDrop config fetched successfully",
  "data": {
    "featureEnabled": false,
    "kycSelfieRequired": true,
    "kycSelfieMode": "bytid_liveness",
    "selfieCountdownEnabled": true,
    "selfieCountdownSeconds": 5
  }
}
```

Frontend behavior:
- if `featureEnabled=false`, hide or disable CashDrop camera actions and do not call `/cash-drop/register` or `/cash-drop/resolve`.
- `kycSelfieRequired` is always `true`; registration cannot bypass the face-shot/BVN-image match.
- `kycSelfieMode=bytid_liveness` uses the hosted live check; `static` uses the existing image face-match endpoint.
- if `selfieCountdownEnabled=true`, show the configured countdown before automatic capture. `selfieCountdownSeconds` is clamped by the backend to 1–10 seconds.
- `KYC_SELFIE_COUNTDOWN_ENABLED` defaults to `true`; `KYC_SELFIE_COUNTDOWN_SECONDS` defaults to `5`.

Authorized admins with KYC management permission control the additional liveness step through:

- `GET /admin/cash-drop/kyc-liveness`
- `PATCH /admin/cash-drop/kyc-liveness` with `{ "enabled": true | false }`

The setting is persisted and audited. When no admin setting exists, `KYC_SELFIE_MODE`
provides the initial default. Disabling liveness selects `static`; it never disables
the required BVN face match.

---

## Backend Rule

The backend must only register an image for CashDrop if:

```text
kycStatus = verified
walletStatus = active
profileImageUrl exists
```

---

1. Register Profile Image for CashDrop

`POST /cash-drop/register`

This links the user's verified selfie image to their payment profile.

The backend should:
- fetch the authenticated user
- confirm KYC is verified
- confirm profile image exists
- generate image fingerprint/hash from the stored profile image
- link the fingerprint to userId; the current Transfer phone is read from the user record
- return Cashdrop registration status

### Request

```json
{
  "useCurrentProfileImage": true
}
```

### Success Response

```json
{
  "success": true,
  "message": "Profile image linked to CashDrop successfully",
  "data": {
    "CashDropId": "cashdrop_12345",
    "userId": "usr_12345",
    "status": "active",
    "linkedToDva": false,
    "linkedToTransferPhone": true,
    "phoneNumber": "08012345678"
  }
}
```

2. Error Response

```json
{
  "success": false,
  "message": "CashDrop registration failed",
  "error": {
    "code": "CASH_DROP_REGISTRATION_FAILED"
  }
}
```

---

3. Get My CashDrop Status

`GET /cash-drop/status`

### Success Response

```json
{
  "success": true,
  "message": "CashDrop status fetched successfully",
  "data": {
    "featureEnabled": true,
    "enabled": true,
    "CashDropId": "cashdrop_12345",
    "profileImageUrl": "https://res.cloudinary.com/dcqfxryee/profileimage/upload/v174852/profile_usr_12345.jpg",
    "status": "active"
  }
}
```

When CashDrop is disabled by env, status returns:

```json
{
  "success": true,
  "message": "CashDrop status fetched successfully",
  "data": {
    "featureEnabled": false,
    "enabled": false,
    "CashDropId": null,
    "profileImageUrl": null,
    "status": "disabled_by_config"
  }
}
```

---

4. Disable CashDrop

`POST /cash-drop/disable`

### Request

```json
{
  "reason": "User disabled CashDrop"
}
```

### Success Response

```json
{
  "success": true,
  "message": "CashDrop disabled successfully",
  "data": {
    "enabled": false,
    "status": "disabled"
  }
}
```

---

5. Resolve Scanned Profile Image

`POST /cash-drop/resolve`

The Flutter app calls this after capturing/scanning another user's profile image.

The backend should:
- receive scanned image
- generate image fingerprint/hash
- compare against stored CashDrop fingerprints
- only return a result if confidence is above safe threshold
- return the receiver's current Transfer phone and wallet-payment profile
- never return multiple users
- fail safely if confidence is low

### Request

```json
{
  "scannedImageBase64": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD..."
}
```

### Success Response

```json
{
  "success": true,
  "message": "Payment profile resolved successfully",
  "data": {
    "receiverId": "usr_12345",
    "phoneNumber": "08012345678",
    "displayName": "John Musa",
    "profileImageUrl": "https://res.cloudinary.com/dcqfxryee/profileimage/upload/v174852/profile_usr_12345.jpg",
    "paymentMethod": "transfer_wallet",
    "transferQuoteEndpoint": "/api/v1/transfers/internal/quote",
    "matchConfidence": 96.4
  }
}
```

### Low Confidence / No Match Response

```json
{
  "success": false,
  "message": "Could not safely identify this profile image",
  "error": {
    "code": "CASH_DROP_NO_SAFE_MATCH"
  }
}
```

---

## Transfer-to-Transfer wallet payment

### Generate internal payment quote

`POST /transfers/internal/quote`

The mobile app calls this after CashDrop resolution and amount entry. The receiver phone must be the phone returned by `/cash-drop/resolve`.

```json
{
  "receiverPhoneNumber": "08012345678",
  "amount": 2500,
  "narration": "CashDrop payment"
}
```

The response includes `receiverName`, `receiverPhoneNumber`, `amount`, `fee: 0`, `totalDebit`, `currency`, `quoteId`, and `expiresAt`. The quote expires after 10 minutes and the backend confirms the recipient is an active Transfer user with an active wallet.

### Confirm internal payment

`POST /transfers/internal/confirm`

```json
{
  "quoteId": "quote_internal_...",
  "passcode": "12345"
}
```

Confirmation atomically debits the sender's main wallet and credits the recipient's main wallet. It creates a `wallet_transfer` transaction with zero fee and uses an idempotency key derived from the quote. Cash Bread, DVA settlement, and external banking providers are not used.

---

## Frontend Flutter Instruction

For CashDrop scanning, the Flutter app should:

```text
1. Call GET /cash-drop/config.
2. If featureEnabled=false, keep CashDrop disabled and do not invoke camera.
3. Use the "CashDrop to Pay" button only when enabled.
4. Invoke the phone camera using Flutter camera/image capture package.
5. Capture the receiver's displayed profile image.
6. Convert captured image to base64.
7. Send captured image to POST /cash-drop/resolve.
8. If success, show the matched recipient and navigate to the Transfer-to-Transfer dial pad.
9. Auto-populate:
   - receiverId
   - phoneNumber
   - displayName
   - profileImageUrl
10. User enters amount and calls `POST /transfers/internal/quote` with `receiverPhoneNumber`.
11. Show the returned transaction summary. The fee is always zero.
12. Call `POST /transfers/internal/confirm` with the quote ID and normal transfer authorization.
```

Recommended Flutter packages:

```text
camera
image_picker
permission_handler
```

Do not use QR code scanner packages for this feature because CashDrop scans profile images, not QR codes.

---

## Frontend Success Behavior

After successful image resolution:

```text
Navigate to:
Transfer-to-Transfer Dial Pad

Pre-fill:
- receiver name
- profile image
- Transfer phone number

The summary screen must show:
- amount
- fee: ₦0
- total debit: amount

The backend debits the sender's main wallet and credits the recipient's main wallet atomically. This flow does not use the recipient's DVA, Cash Bread, or an external bank provider.

Do not allow frontend to edit resolved account details manually before confirmation unless user cancels and starts a normal transfer.
```


# RECENT TRANSFER BENEFICIARIES

## Purpose

Recent transfer beneficiaries allow the app to suggest previous recipients when a user starts typing an account number on any transfer quote screen.

This improves transfer speed by auto-populating saved recipient/payment details.

Supported flows:
- NGN transfers
- USD transfers
- CNY transfers

---

## Backend Rule

The backend should automatically save/update a recent beneficiary after a successful transfer or submitted processing transfer.

The frontend should not manually create recent beneficiaries unless explicitly allowed.

---

1. Search Recent Beneficiaries

`GET /transfers/recent-beneficiaries/search?q=0123&type=ngn_transfer&page=1&limit=20`

This endpoint is called while the user types an account number or recipient identifier.

### Query Params

```text
q=0123
type=ngn_transfer
```

Supported `type` values:

```text
ngn_transfer
usd_transfer
cny_transfer
```

### Success Response

```json
{
  "success": true,
  "message": "Recent beneficiaries search successful",
  "data": {
    "items": [
      {
      "id": "ben_12345",
      "type": "ngn_transfer",
      "displayName": "JOHN DOE",
      "bankName": "Access Bank",
      "bankCode": "044",
      "accountNumber": "0123456789",
      "accountName": "JOHN DOE",
      "lastUsedAt": "2026-05-25T10:30:00Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 1 }
  }
}
```

---

2. Get Recent Beneficiaries

`GET /transfers/recent-beneficiaries?type=ngn_transfer&page=1&limit=20`

### Success Response

```json
{
  "success": true,
  "message": "Recent beneficiaries fetched successfully",
  "data": {
    "items": [
      {
      "id": "ben_12345",
      "type": "ngn_transfer",
      "displayName": "JOHN DOE",
      "bankName": "Access Bank",
      "bankCode": "044",
      "accountNumber": "0123456789",
      "accountName": "JOHN DOE",
      "lastUsedAt": "2026-05-25T10:30:00Z"
      }
    ],
    "pagination": { "page": 1, "limit": 20, "total": 1 }
  }
}
```

---

3. Delete Recent Beneficiary

`DELETE /transfers/recent-beneficiaries/:beneficiaryId`

### Success Response

```json
{
  "success": true,
  "message": "Recent beneficiary deleted successfully",
  "data": {
    "deleted": true
  }
}
```

---

## Frontend Behavior

When user types into account number field:

```text
1. User types at least 3 digits.
2. Flutter calls:
   GET /transfers/recent-beneficiaries/search?q=012&type=ngn_transfer
3. App shows matching recent beneficiaries.
4. User taps one beneficiary.
5. App auto-populates:
   - bankName
   - bankCode
   - accountNumber
   - accountName
6. User continues transfer quote flow.
```

For USD/CNY payments, search can match:
- account name
- account number
- bank name
- payment reference
- country

---

# SUPPORT TICKET ATTACHMENTS

## Purpose

Users can attach files/images to support tickets and support replies.

Supported attachment examples:
- payment receipt screenshot
- failed transaction screenshot
- profile/account issue screenshot

Files must be uploaded through TF backend and stored in secure cloud storage such as Cloudinary.

---

1. Upload Support Attachment

`POST /uploads/support-attachment`

Content-Type:

```text
multipart/form-data
```

### Form Fields

```text
file: image/file upload
```

### Success Response

```json
{
  "success": true,
  "message": "Support attachment uploaded successfully",
  "data": {
    "attachmentUrl": "https://res.cloudinary.com/tf/support/attachments/file_12345.jpg",
    "fileName": "receipt.jpg",
    "fileType": "image/jpeg",
    "fileSize": 245000
  }
}
```

---

2. Create Support Ticket with Attachment

`POST /support/tickets`

### Request

```json
{
  "subject": "Wallet funding issue",
  "message": "I funded my wallet but my balance has not updated.",
  "category": "wallet",
  "transactionId": "txn_12345",
  "attachmentUrls": [
    "https://res.cloudinary.com/tf/support/attachments/file_12345.jpg"
  ]
}
```

### Success Response

```json
{
  "success": true,
  "message": "Support ticket created successfully",
  "data": {
    "ticketId": "ticket_12345",
    "status": "open"
  }
}
```

---

3. Reply to Ticket with Attachment

`POST /support/tickets/:ticketId/reply`

### Request

```json
{
  "message": "Here is the screenshot of the failed transaction.",
  "attachmentUrls": [
    "https://res.cloudinary.com/tf/support/attachments/file_67890.jpg"
  ]
}
```

### Success Response

```json
{
  "success": true,
  "message": "Ticket reply sent successfully",
  "data": {
    "messageId": "msg_12345",
    "ticketId": "ticket_12345",
    "status": "open"
  }
}
```

---

## Support Attachment Rules

```text
1. Users can only attach files to their own tickets.
2. Supported files: jpg, jpeg, png, webp, pdf.
3. Maximum file size: 5MB.
4. Files must be uploaded to backend first.
5. Backend uploads files to Cloudinary or secure storage.
6. Frontend sends returned attachmentUrl when creating/replying to ticket.
7. Do not store files permanently on local server.
```

---

# ADMIN KYC MANAGEMENT

## Admin dashboard and access management

The dashboard is served from `/admin-dashboard/`. Authentication uses `POST /api/v1/admin/auth/login` with the phone number and 5-digit passcode configured for the environment-seeded super-admin or created by an existing super-admin.

New dashboard endpoints:

- `GET /api/v1/admin/auth/me` returns the logged-in administrator, role, profile, and effective permissions.
- `GET /api/v1/admin/dashboard` returns user, wallet, transaction-volume, and open-conversation summary data plus recent transactions.
- `GET /api/v1/admin/admins` lists administrators and available feature permissions. `SUPER_ADMIN` only.
- `POST /api/v1/admin/admins` creates an administrator with a role, profile, 5-digit passcode, and selected `permissions`. `SUPER_ADMIN` only.
- `PATCH /api/v1/admin/admins/:adminId` updates permissions, role, passcode, name, or active state. `SUPER_ADMIN` only.
- `GET /api/v1/admin/support/tickets/conversations/list` returns one continuous support-thread summary per user.
- `GET /api/v1/admin/support/tickets/conversations/:userId` returns retained support-message history across that user's threads.
- `POST /api/v1/admin/support/tickets/conversations/:userId/messages` sends an admin chat message with optional previously uploaded `attachmentUrls`.
- `POST /api/v1/admin/notifications/broadcast` creates an in-app notification for `all_users` and sends it to every active FCM device token in batches.

Supported permission values are `dashboard.view`, `users.view`, `users.manage`, `wallets.view`, `wallets.manage`, `transactions.view`, `transactions.manage`, `kyc.view`, `kyc.manage`, `support.view`, `support.reply`, `notifications.view`, `notifications.send`, `fees.view`, `fees.manage`, `audit.view`, and `admins.manage`. The environment-created `SUPER_ADMIN` always has all permissions.

Admin creation request example:

```json
{
  "phoneNumber": "2348012345678",
  "passcode": "48291",
  "firstName": "Ada",
  "lastName": "Okafor",
  "email": "ada@transfa.app",
  "role": "SUPPORT",
  "permissions": ["dashboard.view", "users.view", "support.view", "support.reply"]
}
```

Broadcast request example:

```json
{
  "title": "Scheduled maintenance",
  "message": "Transfers will be briefly unavailable at 02:00 WAT.",
  "deepLink": "tf://home"
}
```

Admin endpoints require admin JWT:

```http
Authorization: Bearer admin_access_token
```

## List KYC Records

`GET /admin/kyc-records`

Optional query parameters:

- `take`
- `skip`
- `provider` such as `prembly`, `mock`, or legacy provider values

The response includes provider metadata, provider reference, BVN/selfie status, confidence score, masked BVN/NIN values, identity fields returned by the backend provider adapter, and the related user summary.

# ADMIN USER MANAGEMENT

Admin endpoints require admin JWT:

```text
Authorization: Bearer admin_access_token
```

## Update User Details

`PATCH /admin/users/:userId`

Requires `users.manage`. Supports `phoneNumber`, `firstName`, `lastName`, `email`, `dateOfBirth`, `gender`, `country`, `profileImageUrl`, `accountTier`, `walletStatus`, `supportNotes`, and `riskNotes`. Phone numbers are normalized and remain globally unique. Every update is audit logged without copying the edited PII into the audit payload.

## Suspend, Disable, or Restore User

`PATCH /admin/users/:userId/status`

```json
{
  "status": "suspended",
  "reason": "Manual compliance review"
}
```

Supported statuses are `active`, `suspended`, and `disabled`. Suspending or disabling revokes active sessions, device tokens and trusted devices, and deactivates wallet, DVA and CashDrop access. Restoring a KYC-verified customer reactivates their internal wallet, inactive DVA, and disabled CashDrop payment profile; the device must authenticate and register notification/biometric credentials again.

## Update KYC Record

`PATCH /admin/kyc-records/:kycRecordId`

Requires `kyc.manage`. Supports `status`, `bvnVerified`, `selfieVerified`, `faceMatch`, `confidenceScore`, identity fields, and `syncProfile`. When `syncProfile` is not `false`, edited identity fields are also copied to the customer's profile. Changing KYC status to `verified` activates the wallet; any other KYC status makes the wallet inactive. Raw BVN/NIN values and their hashes are not editable from the dashboard.

## Permanently Delete User

`DELETE /admin/users/:userId`

This endpoint is restricted to `SUPER_ADMIN` and is irreversible. It hard-deletes the user row and database records connected by cascade, including profile, KYC, wallet, ledger, transactions, DVA, CashDrop, sessions, devices, notifications, beneficiaries, purchases, and support history. Linked KYC provider logs, security audits, and prior audit entries directly identifying the user are deleted explicitly. A new minimal administrator deletion audit entry remains and does not retain the deleted customer's phone number or identity fields.

### Request

```json
{
  "reason": "User requested account deletion",
  "confirmation": "DELETE 2348012345678"
}
```

### Success Response

```json
{
  "success": true,
  "message": "User deleted successfully",
  "data": {
    "deleted": true,
    "userId": "usr_12345",
    "permanent": true
  }
}
```

### Error Responses

```json
{
  "success": false,
  "message": "User not found",
  "error": {
    "code": "USER_NOT_FOUND"
  }
}
```

```json
{
  "success": false,
  "message": "Type DELETE 2348012345678 to confirm permanent deletion",
  "error": {
    "code": "USER_DELETE_CONFIRMATION_INVALID"
  }
}
```


# SECURITY RULES
- The frontend must only call TF backend APIs.
- Provider API keys must never be placed in the mobile app.
- BVN, NIN, selfie images, and KYC data must be stored securely.
- Biometric data must never be sent to the backend.
- All financial actions must require authenticated access.
- Sensitive actions may require OTP or passcode confirmation.
- Payment webhooks must be verified before wallet balances are updated.
- Wallet balance must be controlled by backend ledger, not frontend state.
- Failed transfers must trigger reversal logic.
- API responses must follow the standard response format.

# FRONTEND RULES
- Flutter app must follow this API contract exactly.
- Mock APIs must use the same request and response formats.
- Real backend responses must match this contract.
- If the frontend needs a new field, this file must be updated first.
- The app must not expose provider names to users unless necessary.
- The app must show NGN wallet balance only.
- USD and CNY are payout currencies, not wallet balances.
# 2026-10-17 account access, tiers, NIN, and Add Money updates

- Mobile refresh sessions expire after 72 hours by default (`JWT_REFRESH_TTL_DAYS=3`). A successful passcode unlock performs a fresh login, beginning a new 72-hour session. Expired sessions return `401` and the app opens `/unlock/phone`.
- `POST /api/v1/kyc/nin/verify` (Bearer auth), body `{ "nin": "12345678901" }`: performs the live BytID `POST /identity/nin` lookup. A verified NIN stores only its hash/masked value, fills a missing profile email if the provider supplies one, and upgrades Citizen to Captain without downgrading Prime.
- `POST /api/v1/wallet/add-money/clicked` (Bearer auth): permanently records the first Add Money click for the account and returns `{ "showAddMoney": false, "addMoneyClickedAt": "..." }`.
- Profile and authentication user objects now include `accountTier` (`citizen | captain | prime`) and `showAddMoney`.
- `PATCH /api/v1/admin/users/:userId/profile/operational` accepts `accountTier`, in addition to the existing operational fields.
- On the mobile Money Limits screen, an unverified Prime tier shows **Click to start**. It opens support chat with `I want to upgrade my limits to the Prime tier` prefilled for the customer to review and send. Captain and Prime controls become non-clickable **Verified** states when the user's `accountTier` reaches the corresponding tier.

### NIN upgrade verification

`POST /api/v1/kyc/nin/verify` evaluates NIN verification in strict priority order:

1. If the NIN phone matches the Transfer phone, it returns `otpRequired: true`; the OTP is sent to the NIN phone and successful confirmation records a **100%** score.
2. If phone matching fails and at least two normalized NIN name tokens match the verified BVN names, verification completes immediately with no OTP and a **50%** score.
3. If the two-name BVN match fails and exactly one normalized NIN name token matches a verified BVN name, verification completes immediately with no OTP and a **30%** score.
4. If the previous checks fail and at least two normalized NIN name tokens match the Transfer profile names, verification completes immediately with no OTP and a **30%** score.

The name checks are order-independent and use distinct normalized first, middle, and last-name tokens. The lower-priority checks are not evaluated after a higher-priority check succeeds. CashDrop/profile face matching is not required for NIN verification. For the 50% and 30% paths, the backend stores the score and creates an admin warning/risk notification. If all four paths fail, the response includes `supportRequired: true` and the support-chat preset `I need help with NIN verification.` After successful verification, the NIN is saved and a Citizen user is upgraded to Captain.

`POST /api/v1/kyc/nin/otp/confirm`

```json
{ "otpReference": "otp_ref_...", "otp": "123456" }
```

`POST /api/v1/kyc/nin/otp/resend`

```json
{ "otpReference": "otp_ref_..." }
```

After three unsuccessful NIN/OTP attempts, the error details include `supportRequired: true` and the support-chat preset.

### Transaction presentation updates

- Strowallet DVA-credit transactions store the sender account name, sender bank/account, provider narration, and a matching Transfa profile image when one exists.
- Transaction list/detail responses can include `counterpartyProfileImageUrl` and `memo`.
- `GET /api/v1/transfers/ngn/banks` uses Strowallet's live `GET /api/banks/lists/` endpoint when `BANKING_PROVIDER=strowallet`. Empty provider responses are not cached; the mobile Bank Center displays the returned bank names and codes in its original Suggestions/All Banks UI.
- The wallet share action exports only the original white account card as PNG, populated with the authenticated user's profile image/name and the live DVA bank name/account number.
- The general notification badge is derived from notification receipt `isRead` state.
- `GET /api/v1/notifications/support/unread-count` returns `{ "count": number }` for the Support app-icon badge.
- `PATCH /api/v1/notifications/support/read-all` marks support notifications read when the user opens the support conversation.
- Admin support-reply pushes default to `tf://support`; legacy ticket-specific support links are also routed to the same continuous conversation after app authentication.
- Transfer quotes enforce the tier's daily send ceiling. Wallet credits enforce daily receive and maximum-balance ceilings. Defaults are configurable through `CITIZEN_*`, `CAPTAIN_*`, and `PRIME_*` environment variables.

### Money-limit held credits

- A successful DVA credit that exceeds the recipient's current daily-receive or maximum-balance limit is recorded as a `pending` `wallet_funding` transaction and is not added to the wallet ledger or balance.
- Its transaction `metadata` includes `moneyLimitHold: true`, `holdStatus`, `holdExpiresAt`, and `requiredTier` (`captain | prime`). Sender name, bank/account, message, and profile image remain available in the same metadata.
- Authenticated transaction list/detail responses expose those four safe hold fields at the response-item root so the mobile receipt can render without receiving private provider metadata.
- The server rechecks held credits after tier changes and on the configured sweep. If the upgraded tier permits the credit before expiry, the original transaction becomes `successful` and the same transaction is atomically posted to the wallet ledger.
- After the default 24-hour window, the server uses the sender bank/account from the verified webhook to return the funds. The original held transaction becomes `reversed` only after the provider accepts the reversal.
- Reversal attempts are idempotent and are separately recorded as `reversal` transactions with `metadata.category = money_limit_reversal`.
- `GET /api/v1/admin/transactions/money-limit-reversals` (Finance/Super Admin) returns `{ count, reversalAmount, providerCharges, totalSpend, items }` for dashboard reporting.
- `MONEY_LIMIT_HOLD_HOURS`, `MONEY_LIMIT_HOLD_SWEEP_MS`, `MONEY_LIMIT_HOLD_SWEEP_ENABLED`, and `MONEY_LIMIT_REVERSAL_FEE` configure the lifecycle.
## Milestones 4–6: Cash Bread, fee gifts, and demo data

Cash Bread routes:

```text
GET /api/v1/wallet/cash-bread
GET /api/v1/wallet/cash-bread/ledger
POST /api/v1/admin/daily-bread/cash
```

Cash Bread is a separate NGN wallet. When the main wallet is below the
admin-configured threshold (₦5,000 by default), the backend automatically uses
the main wallet first and Cash Bread for the remaining amount. This can include
transaction fees, and Cash Bread does not expire. Cash Bread is not shown as a
separate payment option in the mobile UI. Transfer quotes expose
`cashBreadEligible`, `cashBreadReason`, `cashBreadBalance`, and `threshold`.
The deprecated `paymentSource` field is ignored during confirmation.

Finance and Super Admin users can manage the threshold:

```text
GET   /api/v1/admin/cash-bread/threshold
PATCH /api/v1/admin/cash-bread/threshold
{ "threshold": 5000 }
```

Fee gifts are issued with:

```text
POST /api/v1/admin/daily-bread/fees
```

They are usage entitlements, not wallet funds. The backend atomically reduces
`remainingUses` during eligible transfer confirmation and sets the transaction
fee to zero.

Demo data plans are available through:

```text
GET  /api/v1/daily-bread/data-plans
GET  /api/v1/admin/daily-bread/data-plans
POST /api/v1/admin/daily-bread/data
```

Demo data gifts use `provider: DEMO` and
`fulfillmentStatus: SIMULATED`. Their stable IDs are intended to remain valid
when a future VTU provider adapter is added.
