# Stellar Sponsored Trustline Reserves

Adding a trustline requires an account to hold an additional 0.5 XLM as a base reserve per trustline entry. For users with minimal XLM balances this prevents them from receiving non-XLM assets. This feature allows the platform to sponsor trustline reserves so users can receive assets without holding extra XLM.

## How It Works

Stellar's [sponsored reserves](https://developers.stellar.org/docs/encyclopedia/sponsored-reserves) protocol lets one account pay the base reserve on behalf of another. For trustlines the transaction structure is:

```
1. BeginSponsoringFutureReserves  (source = sponsor, sponsoredId = account)
2. ChangeTrust                    (source = account, asset, limit)
3. EndSponsoringFutureReserves    (source = account)
```

Both the sponsor and the account must sign the transaction. After this the 0.5 XLM reserve for the trustline is charged to the sponsor, not the account.

## Configuration

Set the platform sponsor account secret in your environment:

```env
SPONSOR_SECRET=S...your-sponsor-secret...
```

The sponsor account must have sufficient XLM to cover the reserves it sponsors.

## API Endpoints

### Create a Sponsored Trustline

```
POST /wallets/:id/trustlines
```

**Request body:**

| Field           | Type   | Required | Description                                      |
|-----------------|--------|----------|--------------------------------------------------|
| `asset`         | string | yes      | Asset in `"CODE:ISSUER"` format                  |
| `accountSecret` | string | yes      | Secret key of the wallet account (co-signs the op) |

**Example:**

```bash
curl -X POST http://localhost:3000/wallets/42/trustlines \
  -H "X-API-Key: your-api-key" \
  -H "Content-Type: application/json" \
  -d '{
    "asset": "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    "accountSecret": "S..."
  }'
```

**Response (201):**

```json
{
  "success": true,
  "data": {
    "transactionId": "abc123...",
    "ledger": 1234567,
    "sponsored": true,
    "asset": "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
  }
}
```

### Revoke a Trustline Sponsorship

```
DELETE /wallets/:id/trustlines/:asset/sponsorship
```

`:asset` must be URL-encoded (e.g. `USDC%3AGA5Z...`).

**Revocation is blocked** if the account's XLM balance is below 0.5 XLM — the account must be able to cover the reserve itself before the sponsor can exit.

**Example:**

```bash
curl -X DELETE \
  "http://localhost:3000/wallets/42/trustlines/USDC%3AGA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN/sponsorship" \
  -H "X-API-Key: your-api-key"
```

**Response (200):**

```json
{
  "success": true,
  "data": {
    "transactionId": "def456...",
    "ledger": 1234568,
    "revoked": true,
    "asset": "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
  }
}
```

**Response (422) — insufficient balance:**

```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "message": "Account balance (0.1 XLM) is insufficient to cover the 0.5 XLM trustline reserve after sponsorship revocation"
  }
}
```

## Sponsorship Tracking

Sponsored trustlines are tracked in the wallet's `sponsoredTrustlines` array in `data/wallets.json`:

```json
{
  "id": "42",
  "address": "G...",
  "sponsoredTrustlines": [
    {
      "asset": "USDC:GA5Z...",
      "transactionId": "abc123...",
      "createdAt": "2026-03-25T14:30:00.000Z",
      "revoked": false
    }
  ]
}
```

After revocation `revoked` becomes `true` and `revokedAt` is set.

## Security Considerations

- **Sponsor key management**: `SPONSOR_SECRET` must be stored securely (e.g. environment variable, secrets manager). Never commit it to source control.
- **Account secret handling**: `accountSecret` is transmitted in the request body over HTTPS and used only to co-sign the transaction in memory. It is never persisted.
- **Revocation guard**: The service enforces that the account holds ≥ 0.5 XLM before allowing revocation, preventing the account from being left in an unusable state.
- **Sponsor identity**: Only the original sponsor can revoke a trustline sponsorship. Cross-sponsor revocation is rejected.

## Running Tests

```bash
npm test tests/sponsored-trustlines.test.js
```
