/**
 * Tests: Stellar Sponsored Trustline Reserves
 *
 * Covers:
 *  - MockStellarService.sponsorTrustline / revokeTrustlineSponsorship
 *  - WalletService integration
 *  - HTTP endpoints POST /wallets/:id/trustlines and
 *    DELETE /wallets/:id/trustlines/:asset/sponsorship
 *
 * No live Stellar network required.
 */

process.env.MOCK_STELLAR = 'true';
process.env.API_KEYS = 'test-key-trustlines';
process.env.SPONSOR_SECRET = 'SCZST3XVCDTUJ76ZAV2HA72KYQM4YQQ5DUJTHIGQ5ESE3JNEZUAEUA7X';

const MockStellarService = require('../src/services/MockStellarService');
const WalletService = require('../src/services/WalletService');
const Wallet = require('../src/routes/models/wallet');

// ─── Helpers ────────────────────────────────────────────────────────────────

async function makeWallet(svc) {
  const kp = await svc.createWallet();
  await svc.fundTestnetWallet(kp.publicKey);
  return kp;
}

const ASSET = 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

// ─── MockStellarService unit tests ──────────────────────────────────────────

describe('MockStellarService – sponsorTrustline', () => {
  let svc;
  let sponsor;
  let account;

  beforeEach(async () => {
    svc = new MockStellarService();
    sponsor = await makeWallet(svc);
    account = await makeWallet(svc);
  });

  test('creates sponsored trustline without user holding extra XLM', async () => {
    const result = await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET);

    expect(result.sponsored).toBe(true);
    expect(result.transactionId).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof result.ledger).toBe('number');
  });

  test('records trustline sponsorship in trustlinesSponsorships map', async () => {
    await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET);

    const key = `${account.publicKey}:${ASSET}`;
    const record = svc.trustlinesSponsorships.get(key);
    expect(record).toBeDefined();
    expect(record.sponsor).toBe(sponsor.publicKey);
    expect(record.account).toBe(account.publicKey);
    expect(record.asset).toBe(ASSET);
    expect(record.revokedAt).toBeNull();
  });

  test('throws if sponsor account not found', async () => {
    const other = new MockStellarService();
    const kp = await other.createWallet();
    await expect(svc.sponsorTrustline(kp.secretKey, account.secretKey, ASSET))
      .rejects.toThrow('Sponsor account not found');
  });

  test('throws if account not found', async () => {
    const other = new MockStellarService();
    const kp = await other.createWallet();
    await expect(svc.sponsorTrustline(sponsor.secretKey, kp.secretKey, ASSET))
      .rejects.toThrow('Account not found');
  });

  test('throws if asset format is invalid', async () => {
    await expect(svc.sponsorTrustline(sponsor.secretKey, account.secretKey, 'BADFORMAT'))
      .rejects.toThrow('Asset must be in "CODE:ISSUER" format');
  });

  test('throws if trustline sponsorship already exists for asset', async () => {
    await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET);
    await expect(svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET))
      .rejects.toThrow('Trustline sponsorship already exists for this asset');
  });

  test('allows different assets on the same account', async () => {
    const ASSET2 = 'BTC:GDPJALI4AZKUU2W426U5WKMAT6CN3AJRPIIRYR2YM54TL2GDWO5O2MZM';
    const r1 = await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET);
    const r2 = await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET2);
    expect(r1.sponsored).toBe(true);
    expect(r2.sponsored).toBe(true);
  });
});

describe('MockStellarService – revokeTrustlineSponsorship', () => {
  let svc;
  let sponsor;
  let account;

  beforeEach(async () => {
    svc = new MockStellarService();
    sponsor = await makeWallet(svc);
    account = await makeWallet(svc);
    // Give account enough balance to cover the 0.5 XLM reserve
    svc.wallets.get(account.publicKey).balance = '1.0000000';
    await svc.sponsorTrustline(sponsor.secretKey, account.secretKey, ASSET);
  });

  test('revokes sponsorship when account has sufficient balance', async () => {
    const result = await svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET);

    expect(result.revoked).toBe(true);
    expect(result.transactionId).toMatch(/^[0-9a-f]{64}$/);
  });

  test('marks sponsorship record as revoked', async () => {
    await svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET);

    const key = `${account.publicKey}:${ASSET}`;
    const record = svc.trustlinesSponsorships.get(key);
    expect(record.revokedAt).not.toBeNull();
  });

  test('blocks revocation when account balance is insufficient', async () => {
    svc.wallets.get(account.publicKey).balance = '0.1000000';

    await expect(svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET))
      .rejects.toThrow(/insufficient/i);
  });

  test('blocks revocation when account balance is exactly 0', async () => {
    svc.wallets.get(account.publicKey).balance = '0.0000000';

    await expect(svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET))
      .rejects.toThrow(/insufficient/i);
  });

  test('throws if no sponsorship record exists', async () => {
    const OTHER_ASSET = 'BTC:GDPJALI4AZKUU2W426U5WKMAT6CN3AJRPIIRYR2YM54TL2GDWO5O2MZM';
    await expect(svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, OTHER_ASSET))
      .rejects.toThrow('No trustline sponsorship found for this asset');
  });

  test('throws if sponsorship already revoked', async () => {
    await svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET);
    await expect(svc.revokeTrustlineSponsorship(sponsor.secretKey, account.publicKey, ASSET))
      .rejects.toThrow('Trustline sponsorship already revoked');
  });

  test('throws if wrong sponsor tries to revoke', async () => {
    const other = await makeWallet(svc);
    await expect(svc.revokeTrustlineSponsorship(other.secretKey, account.publicKey, ASSET))
      .rejects.toThrow('Trustline is not sponsored by this sponsor');
  });
});

// ─── WalletService integration tests ────────────────────────────────────────

describe('WalletService – sponsorTrustline', () => {
  let svc;
  let stellarSvc;
  let walletId;

  beforeEach(async () => {
    stellarSvc = new MockStellarService();
    svc = new WalletService(stellarSvc);

    // Seed sponsor wallet in mock
    const sponsorKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(sponsorKp.publicKey);
    // Override SPONSOR_SECRET to map to this funded wallet
    stellarSvc.wallets.get(sponsorKp.publicKey).secretKey = process.env.SPONSOR_SECRET;

    // Create a wallet record and seed it in mock
    const accountKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(accountKp.publicKey);

    const w = Wallet.create({ address: accountKp.publicKey });
    walletId = w.id;
    // Store the secret for use in tests
    svc._testAccountSecret = accountKp.secretKey;
  });

  afterEach(() => {
    // Clean up wallet file entries created during tests
    const wallets = Wallet.loadWallets().filter(w => w.id !== walletId);
    Wallet.saveWallets(wallets);
  });

  test('creates sponsored trustline and tracks it on the wallet', async () => {
    const result = await svc.sponsorTrustline(walletId, ASSET, svc._testAccountSecret);

    expect(result.sponsored).toBe(true);
    expect(result.asset).toBe(ASSET);
    expect(result.transactionId).toBeDefined();

    const updated = Wallet.getById(walletId);
    expect(updated.sponsoredTrustlines).toHaveLength(1);
    expect(updated.sponsoredTrustlines[0].asset).toBe(ASSET);
    expect(updated.sponsoredTrustlines[0].revoked).toBe(false);
  });

  test('throws ValidationError when SPONSOR_SECRET is missing', async () => {
    const orig = process.env.SPONSOR_SECRET;
    delete process.env.SPONSOR_SECRET;
    await expect(svc.sponsorTrustline(walletId, ASSET, 'secret'))
      .rejects.toThrow('SPONSOR_SECRET is not configured');
    process.env.SPONSOR_SECRET = orig;
  });

  test('throws ValidationError for invalid asset format', async () => {
    await expect(svc.sponsorTrustline(walletId, 'BADFORMAT', 'secret'))
      .rejects.toThrow('Asset must be in "CODE:ISSUER" format');
  });

  test('throws ValidationError when accountSecret is missing', async () => {
    await expect(svc.sponsorTrustline(walletId, ASSET, ''))
      .rejects.toThrow('accountSecret is required');
  });

  test('throws NotFoundError for unknown wallet', async () => {
    await expect(svc.sponsorTrustline('nonexistent-id', ASSET, 'secret'))
      .rejects.toThrow('Wallet not found');
  });
});

describe('WalletService – revokeTrustlineSponsorship', () => {
  let svc;
  let stellarSvc;
  let walletId;
  let accountPublic;

  beforeEach(async () => {
    stellarSvc = new MockStellarService();
    svc = new WalletService(stellarSvc);

    const sponsorKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(sponsorKp.publicKey);
    stellarSvc.wallets.get(sponsorKp.publicKey).secretKey = process.env.SPONSOR_SECRET;

    const accountKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(accountKp.publicKey);
    stellarSvc.wallets.get(accountKp.publicKey).balance = '1.0000000';
    accountPublic = accountKp.publicKey;

    const w = Wallet.create({ address: accountPublic });
    walletId = w.id;
    svc._testAccountSecret = accountKp.secretKey;

    // Pre-create the trustline sponsorship
    await svc.sponsorTrustline(walletId, ASSET, accountKp.secretKey);
  });

  afterEach(() => {
    const wallets = Wallet.loadWallets().filter(w => w.id !== walletId);
    Wallet.saveWallets(wallets);
  });

  test('revokes sponsorship when account has sufficient balance', async () => {
    const result = await svc.revokeTrustlineSponsorship(walletId, ASSET);

    expect(result.revoked).toBe(true);
    expect(result.asset).toBe(ASSET);

    const updated = Wallet.getById(walletId);
    expect(updated.sponsoredTrustlines[0].revoked).toBe(true);
    expect(updated.sponsoredTrustlines[0].revokedAt).toBeDefined();
  });

  test('blocks revocation when account balance is insufficient', async () => {
    stellarSvc.wallets.get(accountPublic).balance = '0.0000000';

    await expect(svc.revokeTrustlineSponsorship(walletId, ASSET))
      .rejects.toThrow(/insufficient/i);
  });

  test('throws ValidationError when SPONSOR_SECRET is missing', async () => {
    const orig = process.env.SPONSOR_SECRET;
    delete process.env.SPONSOR_SECRET;
    await expect(svc.revokeTrustlineSponsorship(walletId, ASSET))
      .rejects.toThrow('SPONSOR_SECRET is not configured');
    process.env.SPONSOR_SECRET = orig;
  });

  test('throws NotFoundError for unknown wallet', async () => {
    await expect(svc.revokeTrustlineSponsorship('nonexistent-id', ASSET))
      .rejects.toThrow('Wallet not found');
  });
});

// ─── HTTP endpoint tests ─────────────────────────────────────────────────────

describe('HTTP endpoints – sponsored trustlines', () => {
  const supertest = require('supertest');
  const express = require('express');
  const walletRouter = require('../src/routes/wallet');
  const { attachUserRole } = require('../src/middleware/rbac');

  function createTestApp() {
    const app = express();
    app.use(express.json());
    app.use(attachUserRole());
    app.use('/wallets', walletRouter);
    app.use((err, req, res, next) => {
      void next;
      res.status(err.statusCode || err.status || 500).json({
        success: false,
        error: { code: err.errorCode || 'ERROR', message: err.message }
      });
    });
    return app;
  }

  let app;
  let stellarSvc;
  let walletId;
  let accountKp;
  let sponsorKp;

  beforeAll(async () => {
    const { getStellarService } = require('../src/config/stellar');
    stellarSvc = getStellarService();
    app = createTestApp();

    // Seed sponsor
    sponsorKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(sponsorKp.publicKey);
    stellarSvc.wallets.get(sponsorKp.publicKey).secretKey = process.env.SPONSOR_SECRET;

    // Seed account
    accountKp = await stellarSvc.createWallet();
    await stellarSvc.fundTestnetWallet(accountKp.publicKey);
    stellarSvc.wallets.get(accountKp.publicKey).balance = '1.0000000';
  });

  beforeEach(() => {
    Wallet.saveWallets([]);
    if (stellarSvc.trustlinesSponsorships) stellarSvc.trustlinesSponsorships.clear();
    const w = Wallet.create({ address: accountKp.publicKey });
    walletId = w.id;
  });

  afterEach(() => {
    Wallet.saveWallets([]);
  });

  test('POST /wallets/:id/trustlines returns 201 with sponsored trustline', async () => {
    const res = await supertest(app)
      .post(`/wallets/${walletId}/trustlines`)
      .set('x-api-key', 'test-key-trustlines')
      .send({ asset: ASSET, accountSecret: accountKp.secretKey });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.sponsored).toBe(true);
    expect(res.body.data.asset).toBe(ASSET);
  });

  test('DELETE /wallets/:id/trustlines/:asset/sponsorship returns 200 when balance sufficient', async () => {
    await supertest(app)
      .post(`/wallets/${walletId}/trustlines`)
      .set('x-api-key', 'test-key-trustlines')
      .send({ asset: ASSET, accountSecret: accountKp.secretKey });

    const encodedAsset = encodeURIComponent(ASSET);
    const res = await supertest(app)
      .delete(`/wallets/${walletId}/trustlines/${encodedAsset}/sponsorship`)
      .set('x-api-key', 'test-key-trustlines');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.revoked).toBe(true);
  });

  test('DELETE returns 422 when account balance is insufficient', async () => {
    await supertest(app)
      .post(`/wallets/${walletId}/trustlines`)
      .set('x-api-key', 'test-key-trustlines')
      .send({ asset: ASSET, accountSecret: accountKp.secretKey });

    // Drain the balance
    stellarSvc.wallets.get(accountKp.publicKey).balance = '0.0000000';

    const encodedAsset = encodeURIComponent(ASSET);
    const res = await supertest(app)
      .delete(`/wallets/${walletId}/trustlines/${encodedAsset}/sponsorship`)
      .set('x-api-key', 'test-key-trustlines');

    expect(res.status).toBe(422);

    // Restore balance for subsequent tests
    stellarSvc.wallets.get(accountKp.publicKey).balance = '1.0000000';
  });

  test('POST /wallets/:id/trustlines returns 401 without API key', async () => {
    const res = await supertest(app)
      .post(`/wallets/${walletId}/trustlines`)
      .send({ asset: ASSET, accountSecret: accountKp.secretKey });

    expect([401, 403]).toContain(res.status);
  });

  test('POST /wallets/:id/trustlines returns 404 for unknown wallet', async () => {
    const res = await supertest(app)
      .post('/wallets/999999/trustlines')
      .set('x-api-key', 'test-key-trustlines')
      .send({ asset: ASSET, accountSecret: accountKp.secretKey });

    expect(res.status).toBe(404);
  });
});
