import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

let server;
let baseUrl;
let db;

test.before(async () => {
  const created = createApp(':memory:');
  db = created.db;
  await new Promise((resolve) => {
    server = created.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function request(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

async function loginAs(username, password) {
  const res = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  return res.body;
}

test('Health check and seeded Indian INR parcels', async () => {
  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.currency, 'INR');

  const plots = await request('/api/plots');
  assert.equal(plots.status, 200);
  assert.equal(plots.body.plots.length, 6);
  assert.ok(plots.body.plots.some((p) => p.isEncumbered));
  assert.ok(plots.body.plots.some((p) => p.isFractionalized));
});

test('Authentication, registration, and INR wallet top-up', async () => {
  const bad = await request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'wrong' }),
  });
  assert.equal(bad.status, 401);

  const reg = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username: 'rohan_test',
      password: 'securepassword',
      fullName: 'Rohan Kulkarni',
      email: 'rohan@example.in',
      phone: '+91-9822011223',
    }),
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.user.inrBalance, 10000000);
  assert.match(reg.body.user.walletAddress, /^0x[a-f0-9]{40}$/);

  const topup = await request('/api/auth/wallet/topup', {
    method: 'POST',
    headers: { Authorization: `Bearer ${reg.body.token}` },
    body: JSON.stringify({ amountInr: 2500000 }),
  });
  assert.equal(topup.status, 200);
  assert.equal(topup.body.inrBalance, 12500000);
});

test('Role-based minting and automatic SHA-256 deed anchoring', async () => {
  const userAuth = await loginAs('user', 'userpass');
  const forbidden = await request('/api/plots', {
    method: 'POST',
    headers: { Authorization: `Bearer ${userAuth.token}` },
    body: JSON.stringify({ name: 'Unauthorized' }),
  });
  assert.equal(forbidden.status, 403);

  const adminAuth = await loginAs('admin', 'adminpass');
  const minted = await request('/api/plots', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminAuth.token}` },
    body: JSON.stringify({
      surveyNumber: 'CTS-9901/MH-PUNE',
      name: 'Koregaon Park Tech Annex',
      location: 'Lane 7, Koregaon Park, Pune',
      city: 'Pune',
      stateCode: 'MH',
      lat: 18.5362,
      lng: 73.8939,
      areaSqft: 3000,
      circleRateInr: 14500,
      marketValueInr: 55000000,
      ownerWallet: userAuth.user.walletAddress,
      ownerName: userAuth.user.fullName,
      ownerEmail: userAuth.user.email,
      ownerPhone: userAuth.user.phone,
    }),
  });
  assert.equal(minted.status, 201);
  assert.equal(minted.body.plot.city, 'Pune');
  assert.equal(minted.body.plot.docCount, 1);
});

test('Encumbrance lock blocks transfer & escrow until cleared by Verifier', async () => {
  const adminAuth = await loginAs('admin', 'adminpass');
  const verifierAuth = await loginAs('verifier', 'verifypass');
  const plotsRes = await request('/api/plots');
  const encumberedPlot = plotsRes.body.plots.find((p) => p.isEncumbered);
  assert.ok(encumberedPlot);

  // Direct transfer must be blocked
  const blockedTransfer = await request(`/api/plots/${encumberedPlot.id}/transfer`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminAuth.token}` },
    body: JSON.stringify({
      newOwnerWallet: '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b',
      considerationInr: encumberedPlot.marketValueInr,
    }),
  });
  assert.equal(blockedTransfer.status, 409);

  // Escrow initiation must also be blocked
  const blockedEscrow = await request('/api/escrows', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminAuth.token}` },
    body: JSON.stringify({
      plotId: encumberedPlot.id,
      agreedPriceInr: encumberedPlot.marketValueInr,
    }),
  });
  assert.equal(blockedEscrow.status, 409);

  // Clear lien as Legal Verifier
  const cleared = await request(`/api/plots/${encumberedPlot.id}/encumbrance`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${verifierAuth.token}` },
    body: JSON.stringify({ isEncumbered: false }),
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.plot.isEncumbered, false);
});

test('Full Smart Escrow lifecycle with State Stamp Duty and 1% TDS settlement', async () => {
  const buyerAuth = await loginAs('user', 'userpass'); // Aarav Mehta
  const verifierAuth = await loginAs('verifier', 'verifypass');

  // Top up Aarav so he can afford Connaught Place / Park Street
  // Plot #2 (Connaught Place) is owned by Priya; let's use agreedPriceInr = 2,00,00,000 (₹2 Cr)
  await request('/api/auth/wallet/topup', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerAuth.token}` },
    body: JSON.stringify({ amountInr: 200000000 }),
  });

  const plotsRes = await request('/api/plots');
  const targetPlot = plotsRes.body.plots.find((p) => p.city === 'New Delhi' && !p.isFractionalized && !p.isEncumbered);
  assert.ok(targetPlot);

  // Initiate Escrow
  const initRes = await request('/api/escrows', {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerAuth.token}` },
    body: JSON.stringify({
      plotId: targetPlot.id,
      agreedPriceInr: 168000000,
      buyerGender: 'male',
    }),
  });
  assert.equal(initRes.status, 201);
  assert.equal(initRes.body.escrow.status, 'INITIATED');
  assert.equal(initRes.body.escrow.tds_inr, 1680000); // 1% TDS >= ₹50L

  const escrowId = initRes.body.escrow.id;

  // Fund Escrow
  const fundRes = await request(`/api/escrows/${escrowId}/fund`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${buyerAuth.token}` },
  });
  assert.equal(fundRes.status, 200);
  assert.equal(fundRes.body.escrow.status, 'FUNDED');

  // Verify EC & Settle Escrow
  const settleRes = await request(`/api/escrows/${escrowId}/settle`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${verifierAuth.token}` },
  });
  assert.equal(settleRes.status, 200);
  assert.equal(settleRes.body.escrow.status, 'SETTLED');

  // Verify ownership transferred to Aarav
  const updatedPlot = await request(`/api/plots/${targetPlot.id}`);
  assert.equal(updatedPlot.body.plot.ownerWallet.toLowerCase(), buyerAuth.user.walletAddress.toLowerCase());
});

test('Fractional SM-REIT buy, portfolio yield, and instant INR sell exit', async () => {
  const investorAuth = await loginAs('user', 'userpass');
  const plotsRes = await request('/api/plots?fractionalOnly=true');
  const fracPlot = plotsRes.body.plots[0];
  assert.ok(fracPlot);

  const buyRes = await request(`/api/fractional/${fracPlot.id}/buy`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${investorAuth.token}` },
    body: JSON.stringify({ shares: 20 }),
  });
  assert.equal(buyRes.status, 200);

  const portRes = await request('/api/fractional/portfolio', {
    headers: { Authorization: `Bearer ${investorAuth.token}` },
  });
  assert.equal(portRes.status, 200);
  assert.ok(portRes.body.totalPortfolioValueInr > 0);
  assert.ok(portRes.body.estimatedAnnualYieldInr > 0);

  const sellRes = await request(`/api/fractional/${fracPlot.id}/sell`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${investorAuth.token}` },
    body: JSON.stringify({ shares: 10 }),
  });
  assert.equal(sellRes.status, 200);
});

test('SHA-256 document tamper detection and full cryptographic chain verification', async () => {
  const detail = await request('/api/plots/1');
  const doc = detail.body.documents[0];

  const validVerify = await request('/api/plots/1/documents/verify', {
    method: 'POST',
    body: JSON.stringify({ contentText: doc.content_preview }),
  });
  assert.equal(validVerify.status, 200);
  assert.equal(validVerify.body.verified, true);

  const tamperedVerify = await request('/api/plots/1/documents/verify', {
    method: 'POST',
    body: JSON.stringify({ contentText: doc.content_preview + ' TAMPERED' }),
  });
  assert.equal(tamperedVerify.status, 200);
  assert.equal(tamperedVerify.body.verified, false);

  const chain = await request('/api/ledger/verify');
  assert.equal(chain.status, 200);
  assert.equal(chain.body.valid, true);
  assert.ok(chain.body.totalBlocks >= 10);
});

test('Indian Stamp Duty female rebate and AI Valuation INR calculations', async () => {
  const maleDuty = await request('/api/valuation/stamp-duty', {
    method: 'POST',
    body: JSON.stringify({ stateCode: 'MH', considerationInr: 10000000, buyerGender: 'male' }),
  });
  const femaleDuty = await request('/api/valuation/stamp-duty', {
    method: 'POST',
    body: JSON.stringify({ stateCode: 'MH', considerationInr: 10000000, buyerGender: 'female' }),
  });
  assert.equal(maleDuty.body.stampDutyInr, 600000);
  assert.equal(femaleDuty.body.stampDutyInr, 500000);
  assert.equal(maleDuty.body.tdsInr, 100000);
  assert.equal(maleDuty.body.registrationFeeInr, 30000); // MH cap ₹30,000

  const val = await request('/api/valuation/estimate', {
    method: 'POST',
    body: JSON.stringify({ city: 'Bengaluru', areaSqFt: 2400, locationFactor: 8 }),
  });
  assert.equal(val.status, 200);
  assert.equal(val.body.currency, 'INR');
  assert.ok(val.body.estimatedMarketValueInr > 0);
  assert.ok(val.body.loanSimulation.monthlyEmiInr > 0);
  assert.equal(val.body.unitConversions.ground, 1);
});
