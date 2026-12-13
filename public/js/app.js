import {
  api,
  esc,
  formatINR,
  formatShortINR,
  getToken,
  setToken,
  showToast,
  initDialogLightDismissFallback,
  initAriaValidation,
} from './api.js';
import { RegistryMap } from './map.js';

const state = {
  user: null,
  plots: [],
  selectedPlotDetail: null,
  capturedPolygon: null,
  web3Connected: false,
  metaMaskAddress: null,
};

let registryMap = null;

// ---------------- Initialization ----------------
document.addEventListener('DOMContentLoaded', async () => {
  initDialogLightDismissFallback();
  initAriaValidation();
  bindNavigation();
  bindAuthControls();
  bindRegistryControls();
  bindValuationAndDutyForms();
  bindLedgerControls();
  bindMintForm();
  bindMetaMask();

  registryMap = new RegistryMap('map', {
    onSelectPlot: (plotId) => selectPlot(plotId),
    onPolygonCaptured: (points) => {
      state.capturedPolygon = points;
      const avgLat = points.reduce((s, p) => s + p[0], 0) / points.length;
      const avgLng = points.reduce((s, p) => s + p[1], 0) / points.length;
      document.getElementById('mint-lat').value = avgLat.toFixed(4);
      document.getElementById('mint-lng').value = avgLng.toFixed(4);
      document.getElementById('polygon-draw-status').hidden = false;
      document.getElementById('polygon-draw-status').textContent =
        `Captured 4-corner GeoJSON boundary (${avgLat.toFixed(4)}, ${avgLng.toFixed(4)}). Switch to Registrar Mint Console to mint.`;
      showToast('4-point land boundary captured! Ready to mint in Registrar Console.');
      switchTab('panel-mint');
    },
  });

  await restoreSession();
  await Promise.all([loadPlots(), loadLedgerAndStats(), loadEscrows(), verifyChain()]);

  if (state.plots.length > 0) {
    await selectPlot(state.plots[0].id, false);
  }
});

// ---------------- Tab Navigation ----------------
function bindNavigation() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      switchTab(tab.getAttribute('aria-controls'));
    });
  });
}

function switchTab(panelId) {
  document.querySelectorAll('.nav-tab').forEach((t) => {
    const active = t.getAttribute('aria-controls') === panelId;
    t.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.id !== panelId;
  });

  if (panelId === 'panel-registry') registryMap?.invalidate();
  if (panelId === 'panel-fractional') loadFractionalView();
  if (panelId === 'panel-escrow') loadEscrows();
  if (panelId === 'panel-ledger') loadLedgerAndStats();
}

// ---------------- Auth & INR Wallet ----------------
function bindAuthControls() {
  const authDialog = document.getElementById('auth-dialog');
  const topupDialog = document.getElementById('topup-dialog');
  const actionDialog = document.getElementById('action-dialog');

  [authDialog, topupDialog, actionDialog].forEach((d) => {
    d.addEventListener('close', () => {
      d.returnValue = '';
    });
  });

  document.getElementById('open-auth-btn').addEventListener('click', () => authDialog.showModal());
  document.getElementById('close-auth-dialog').addEventListener('click', () => authDialog.close());

  document.getElementById('open-topup-btn').addEventListener('click', () => topupDialog.showModal());
  document.getElementById('close-topup-dialog').addEventListener('click', () => topupDialog.close());
  document.getElementById('cancel-topup-btn').addEventListener('click', () => topupDialog.close());
  document.getElementById('close-action-dialog').addEventListener('click', () => actionDialog.close());

  document.querySelectorAll('.demo-fill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('login-username').value = btn.dataset.user;
      document.getElementById('login-password').value = btn.dataset.pass;
    });
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity()) return;

    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value;
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setToken(data.token);
      state.user = data.user;
      updateUserUI();
      authDialog.close();
      showToast(`Signed in as ${data.user.fullName} (${data.user.role.toUpperCase()})`);
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.reportValidity()) return;

    try {
      const data = await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: document.getElementById('reg-fullname').value,
          username: document.getElementById('reg-username').value,
          email: document.getElementById('reg-email').value,
          phone: document.getElementById('reg-phone').value,
          password: document.getElementById('reg-password').value,
        }),
      });
      setToken(data.token);
      state.user = data.user;
      updateUserUI();
      authDialog.close();
      showToast(`Welcome ${data.user.fullName}! ₹1,00,00,000 starter wallet credited.`);
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('logout-btn').addEventListener('click', async () => {
    setToken(null);
    state.user = null;
    updateUserUI();
    showToast('Signed out.');
    await refreshCurrentViews();
  });

  document.getElementById('topup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const amountInr = Number(document.getElementById('topup-amount').value);
    try {
      const data = await api('/api/auth/wallet/topup', {
        method: 'POST',
        body: JSON.stringify({ amountInr }),
      });
      state.user.inrBalance = data.inrBalance;
      updateUserUI();
      topupDialog.close();
      showToast(`Credited ${formatINR(amountInr)} via simulated RTGS/UPI.`);
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

async function restoreSession() {
  if (!getToken()) {
    updateUserUI();
    return;
  }
  try {
    const data = await api('/api/auth/me');
    state.user = data.user;
  } catch {
    setToken(null);
    state.user = null;
  }
  updateUserUI();
}

function updateUserUI() {
  const pill = document.getElementById('user-wallet-pill');
  const logoutBtn = document.getElementById('logout-btn');
  const mintTab = document.getElementById('tab-mint');

  if (state.user) {
    pill.hidden = false;
    logoutBtn.hidden = false;
    document.getElementById('user-role-badge').textContent = state.user.role.toUpperCase();
    document.getElementById('user-name-label').textContent = state.user.fullName;
    document.getElementById('user-inr-balance').textContent = formatShortINR(state.user.inrBalance);
    document.getElementById('open-auth-btn').textContent = 'Switch Role';
    mintTab.hidden = state.user.role !== 'admin';
  } else {
    pill.hidden = true;
    logoutBtn.hidden = true;
    document.getElementById('open-auth-btn').textContent = 'Sign In / Switch Role';
    mintTab.hidden = true;
  }
}

async function refreshCurrentViews() {
  await Promise.all([loadPlots(), loadLedgerAndStats(), loadEscrows()]);
  if (state.selectedPlotDetail?.plot?.id) {
    await selectPlot(state.selectedPlotDetail.plot.id, false);
  }
  if (!document.getElementById('panel-fractional').hidden) {
    await loadFractionalView();
  }
}

// ---------------- MetaMask Optional Web3 Connector ----------------
function bindMetaMask() {
  document.getElementById('connect-metamask-btn').addEventListener('click', async () => {
    if (typeof window.ethereum === 'undefined') {
      showToast('MetaMask extension not detected — operating on BhoomiChain Local EVM-L2.', true);
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      state.metaMaskAddress = accounts[0];
      state.web3Connected = true;
      const short = `${accounts[0].slice(0, 6)}...${accounts[0].slice(-4)}`;
      document.getElementById('web3-status-text').textContent = `MetaMask: ${short}`;
      showToast(`MetaMask connected: ${short}`);
    } catch (err) {
      showToast(err.message || 'MetaMask connection rejected.', true);
    }
  });
}

// ---------------- Registry & Parcel Dossier ----------------
function bindRegistryControls() {
  document.getElementById('reset-map-btn').addEventListener('click', () => registryMap.resetView());

  document.getElementById('filter-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await loadPlots();
  });
}

async function loadPlots() {
  const q = document.getElementById('filter-query').value.trim();
  const city = document.getElementById('filter-city').value;
  const cleanOnly = document.getElementById('filter-clean').checked;
  const fractionalOnly = document.getElementById('filter-fractional').checked;

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (city !== 'ALL') params.set('city', city);
  if (cleanOnly) params.set('cleanOnly', 'true');
  if (fractionalOnly) params.set('fractionalOnly', 'true');

  try {
    const data = await api(`/api/plots?${params.toString()}`);
    state.plots = data.plots;
    renderPlotCards();
    registryMap.renderPlots(state.plots, state.selectedPlotDetail?.plot?.id);
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderPlotCards() {
  const container = document.getElementById('parcel-cards-container');
  if (state.plots.length === 0) {
    container.innerHTML = '<p class="hint">No land parcels match your filters.</p>';
    return;
  }

  const selectedId = state.selectedPlotDetail?.plot?.id;
  container.innerHTML = state.plots
    .map((p) => {
      const badge = p.isEncumbered
        ? '<span class="badge badge-encumbered">🔒 Lien Locked</span>'
        : p.isFractionalized
        ? '<span class="badge badge-fractional">📈 Fractional</span>'
        : '<span class="badge badge-clean">✅ Clean Title</span>';

      return `
        <button type="button" class="parcel-mini-card ${p.id === selectedId ? 'selected' : ''}" data-plot-id="${p.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <span class="mono" style="color:var(--ink-muted);">${esc(p.surveyNumber)}</span>
            ${badge}
          </div>
          <strong>${esc(p.name)}</strong>
          <span class="hint">${esc(p.city)}, ${esc(p.stateCode)} &bull; ${Number(p.areaSqft).toLocaleString('en-IN')} sq.ft.</span>
          <strong style="color:var(--primary);">${esc(formatShortINR(p.marketValueInr))}</strong>
        </button>
      `;
    })
    .join('');

  container.querySelectorAll('.parcel-mini-card').forEach((card) => {
    card.addEventListener('click', () => selectPlot(Number(card.dataset.plotId)));
  });
}

async function selectPlot(plotId, focusMap = true) {
  try {
    const detail = await api(`/api/plots/${plotId}`);
    state.selectedPlotDetail = detail;
    renderPlotCards();
    registryMap.renderPlots(state.plots, plotId);
    if (focusMap) registryMap.focusPlot(detail.plot);
    renderDossier(detail);
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderDossier(detail) {
  const { plot, documents, holdings, history, stampQuotes } = detail;
  const badge = document.getElementById('dossier-status-badge');
  badge.className = `badge ${plot.isEncumbered ? 'badge-encumbered' : plot.isFractionalized ? 'badge-fractional' : 'badge-clean'}`;
  badge.textContent = plot.isEncumbered ? '🔒 Encumbered / Locked' : plot.isFractionalized ? '📈 Fractional SM-REIT' : '✅ Verified Clean Title';

  const u = plot.unitConversions;
  const canManageEncumbrance = state.user && (state.user.role === 'admin' || state.user.role === 'verifier');
  const isOwnerOrAdmin =
    state.user && (state.user.role === 'admin' || state.user.walletAddress.toLowerCase() === plot.ownerWallet.toLowerCase());

  const encumbranceBanner = plot.isEncumbered
    ? `<div class="alert-box alert-danger">
         <strong>⚠️ Smart Contract Transfer Lock Active</strong><br>
         ${esc(plot.encumbranceReason)}<br>
         <small>Authority: ${esc(plot.encumbranceAuthority || 'Sub-Registrar / Bank')}</small>
       </div>`
    : `<div class="alert-box alert-success">
         <strong>🛡️ Clean Encumbrance Certificate (EC)</strong> — Zero active bank liens or court stays. Eligible for transfer &amp; escrow.
       </div>`;

  const fractionalSummary = plot.isFractionalized
    ? `<div class="alert-box alert-info">
         <strong>SM-REIT Fractional Vault Active:</strong> ${Number(plot.totalShares).toLocaleString('en-IN')} shares @ <strong>${esc(formatINR(plot.sharePriceInr))}</strong>/share
         &bull; Available in Pool: <strong>${Number(plot.availablePoolShares).toLocaleString('en-IN')}</strong>
         &bull; Est. Yield: <strong>${plot.annualYieldPct}% p.a.</strong>
       </div>`
    : '';

  const capTableHtml =
    holdings.length > 0
      ? `<h3 style="margin-block:0.9rem 0.4rem;font-size:0.95rem;">Fractional Cap Table</h3>
         <ul style="margin:0;padding-inline-start:1.1rem;font-size:0.84rem;">
           ${holdings
             .map(
               (h) =>
                 `<li><strong>${esc(h.holder_name)}</strong>: ${Number(h.shares).toLocaleString('en-IN')} shares (${(
                   (h.shares / plot.totalShares) *
                   100
                 ).toFixed(1)}%) — ${esc(formatShortINR(h.shares * plot.sharePriceInr))}</li>`
             )
             .join('')}
         </ul>`
      : '';

  const docsHtml = documents
    .map(
      (d) => `
      <div style="padding:0.55rem;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);margin-block-end:0.45rem;font-size:0.82rem;">
        <div style="display:flex;justify-content:space-between;gap:0.5rem;">
          <strong>${esc(d.doc_type)}</strong>
          <span class="badge badge-clean">SHA-256 Anchored</span>
        </div>
        <div>${esc(d.title)}</div>
        <div class="mono" style="color:var(--ink-muted);font-size:0.74rem;">${esc(d.sha256_hash)}</div>
      </div>`
    )
    .join('');

  document.getElementById('dossier-content').innerHTML = `
    <h3 style="margin:0 0 0.2rem;">${esc(plot.name)}</h3>
    <p class="hint" style="margin:0;">Token #${plot.tokenId} &bull; Survey: <strong>${esc(plot.surveyNumber)}</strong> &bull; ${esc(plot.location)}</p>

    ${encumbranceBanner}
    ${fractionalSummary}

    <div class="dossier-metrics">
      <div class="metric-box">
        <div class="m-label">Market Value (INR)</div>
        <div class="m-val">${esc(formatShortINR(plot.marketValueInr))}</div>
        <small class="hint">${esc(formatINR(plot.marketValueInr))}</small>
      </div>
      <div class="metric-box">
        <div class="m-label">Circle Rate Total</div>
        <div class="m-val">${esc(formatShortINR(plot.circleValueTotalInr))}</div>
        <small class="hint">${esc(formatINR(plot.circleRateInr))}/sq.ft.</small>
      </div>
      <div class="metric-box">
        <div class="m-label">Area &amp; Zoning</div>
        <div class="m-val">${Number(plot.areaSqft).toLocaleString('en-IN')} sq.ft.</div>
        <small class="hint">${esc(plot.zoneType)} &bull; FSI ${plot.fsi}</small>
      </div>
      <div class="metric-box">
        <div class="m-label">Stamp Duty (${esc(plot.stateCode)})</div>
        <div class="m-val">${esc(formatShortINR(stampQuotes.male.stampDutyInr))}</div>
        <small class="hint">Female: ${esc(formatShortINR(stampQuotes.female.stampDutyInr))}</small>
      </div>
    </div>

    <div class="unit-pills" aria-label="Indian Land Unit Conversions">
      <span class="unit-pill">${u.sqMeters} sq.m</span>
      <span class="unit-pill">${u.sqYardsGaj} Gaj</span>
      <span class="unit-pill">${u.guntha} Guntha</span>
      <span class="unit-pill">${u.cent} Cents</span>
      <span class="unit-pill">${u.ground} Grounds</span>
      <span class="unit-pill">${u.acres} Acres</span>
    </div>

    <div style="background:var(--surface-muted);padding:0.75rem;border-radius:var(--radius-sm);font-size:0.84rem;margin-block-end:0.85rem;">
      <strong>Current Registered Owner:</strong> ${esc(plot.ownerName)}<br>
      <span class="mono">${esc(plot.ownerWallet)}</span><br>
      <span>📧 <a href="mailto:${esc(plot.ownerEmail)}">${esc(plot.ownerEmail)}</a> &bull; 📞 <a href="tel:${esc(plot.ownerPhone)}">${esc(plot.ownerPhone)}</a></span><br>
      <span>RERA: <strong>${esc(plot.reraId || 'N/A')}</strong> &bull; Road: ${plot.roadWidthFt} ft</span>
    </div>

    <div class="btn-group" style="margin-block-end:0.9rem;">
      ${
        plot.isFractionalized
          ? `<button type="button" class="btn btn-primary btn-sm" id="btn-open-frac-trade">Buy / Sell Fractional Shares</button>`
          : `<button type="button" class="btn btn-primary btn-sm" id="btn-open-escrow" ${plot.isEncumbered ? 'disabled' : ''}>Initiate Smart Escrow</button>
             ${isOwnerOrAdmin ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-open-transfer" ${plot.isEncumbered ? 'disabled' : ''}>Transfer Whole NFT</button>` : ''}
             ${isOwnerOrAdmin && !plot.isEncumbered ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-enable-fractional">Fractionalize Asset</button>` : ''}`
      }
      <button type="button" class="btn btn-secondary btn-sm" id="btn-open-docs">Document Vault &amp; Verify</button>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-bhoomipass">e-Property Card</button>
      ${
        canManageEncumbrance
          ? `<button type="button" class="btn ${plot.isEncumbered ? 'btn-amber' : 'btn-danger'} btn-sm" id="btn-manage-lien">${
              plot.isEncumbered ? 'Clear Lien Lock' : 'Place Lien / Stay'
            }</button>`
          : ''
      }
    </div>

    ${capTableHtml}

    <h3 style="margin-block:0.9rem 0.4rem;font-size:0.95rem;">Verified On-Chain Documents (${documents.length})</h3>
    ${docsHtml || '<p class="hint">No documents anchored.</p>'}

    <h3 style="margin-block:0.9rem 0.4rem;font-size:0.95rem;">Parcel Ledger Trail (${history.length})</h3>
    <div style="max-block-size:170px;overflow-y:auto;overscroll-behavior:contain;font-size:0.78rem;">
      ${history
        .map(
          (h) => `
          <div style="padding:0.4rem 0;border-block-end:1px solid var(--border-subtle);">
            <strong>#${h.block_number} ${esc(h.action_type)}</strong> &bull; ${esc(formatShortINR(h.amount_inr))}<br>
            <span class="mono" style="color:var(--ink-muted);">${esc(h.tx_hash.slice(0, 26))}...</span>
          </div>`
        )
        .join('')}
    </div>
  `;

  // Bind dossier action buttons
  document.getElementById('btn-open-frac-trade')?.addEventListener('click', () => openFractionalTradeModal(plot));
  document.getElementById('btn-open-escrow')?.addEventListener('click', () => openEscrowModal(plot, stampQuotes));
  document.getElementById('btn-open-transfer')?.addEventListener('click', () => openTransferModal(plot));
  document.getElementById('btn-enable-fractional')?.addEventListener('click', () => openEnableFractionalModal(plot));
  document.getElementById('btn-open-docs')?.addEventListener('click', () => openDocumentModal(plot, documents));
  document.getElementById('btn-bhoomipass')?.addEventListener('click', () => openBhoomiPassModal(plot, documents));
  document.getElementById('btn-manage-lien')?.addEventListener('click', () => openEncumbranceModal(plot));
}

// ---------------- Action Dialog Helpers ----------------
function openActionDialog(title, html) {
  const dialog = document.getElementById('action-dialog');
  document.getElementById('action-dialog-title').textContent = title;
  document.getElementById('action-dialog-body').innerHTML = html;
  dialog.showModal();
  return dialog;
}

function ensureLoggedIn() {
  if (!state.user) {
    showToast('Please sign in first to execute this blockchain action.', true);
    document.getElementById('auth-dialog').showModal();
    return false;
  }
  return true;
}

function openFractionalTradeModal(plot) {
  if (!ensureLoggedIn()) return;
  const dialog = openActionDialog(
    `Trade Fractional Tokens — ${plot.name}`,
    `
      <p>Share Price: <strong>${esc(formatINR(plot.sharePriceInr))}</strong> &bull; Pool Available: <strong>${Number(plot.availablePoolShares).toLocaleString('en-IN')}</strong> shares &bull; Est. Yield: <strong>${plot.annualYieldPct}% p.a.</strong></p>
      <p class="hint">Your INR Balance: <strong>${esc(formatINR(state.user.inrBalance))}</strong></p>
      <form id="frac-trade-form">
        <div class="field">
          <label for="frac-side">Order Side</label>
          <select id="frac-side">
            <option value="buy">Buy Shares from Pool (INR)</option>
            <option value="sell">Sell Owned Shares to Pool (Instant INR Exit)</option>
          </select>
        </div>
        <div class="field">
          <label for="frac-shares">Number of Fractional Tokens</label>
          <input type="number" id="frac-shares" min="1" max="${plot.totalShares}" value="10" required autofocus>
        </div>
        <p id="frac-est-total" style="font-weight:700;">Estimated Order Value: ${esc(formatINR(10 * plot.sharePriceInr))}</p>
        <button type="submit" class="btn btn-primary" style="inline-size:100%;">Execute INR Fractional Order</button>
      </form>
    `
  );

  const qtyInput = document.getElementById('frac-shares');
  qtyInput.addEventListener('input', () => {
    const qty = Number(qtyInput.value) || 0;
    document.getElementById('frac-est-total').textContent = `Estimated Order Value: ${formatINR(qty * plot.sharePriceInr)}`;
  });

  document.getElementById('frac-trade-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const side = document.getElementById('frac-side').value;
    const shares = Number(qtyInput.value);
    try {
      const res = await api(`/api/fractional/${plot.id}/${side}`, {
        method: 'POST',
        body: JSON.stringify({ shares }),
      });
      state.user.inrBalance = res.inrBalance;
      updateUserUI();
      dialog.close();
      showToast(res.message);
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openEnableFractionalModal(plot) {
  if (!ensureLoggedIn()) return;
  const dialog = openActionDialog(
    `Fractionalize Land Parcel — ${plot.name}`,
    `
      <p>Convert <strong>${esc(plot.name)}</strong> (${esc(formatShortINR(plot.marketValueInr))}) into tradable SM-REIT micro-ownership INR tokens.</p>
      <form id="enable-frac-form">
        <div class="field">
          <label for="ef-total">Total Fractional Shares</label>
          <input type="number" id="ef-total" min="100" max="1000000" value="10000" required>
        </div>
        <div class="field">
          <label for="ef-pool">Public Liquidity Pool Allocation (%)</label>
          <input type="number" id="ef-pool" min="10" max="90" value="35" required>
        </div>
        <button type="submit" class="btn btn-primary">Mint Fractional Vault</button>
      </form>
    `
  );

  document.getElementById('enable-frac-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api(`/api/fractional/${plot.id}/enable`, {
        method: 'POST',
        body: JSON.stringify({
          totalShares: Number(document.getElementById('ef-total').value),
          publicPoolPercent: Number(document.getElementById('ef-pool').value),
        }),
      });
      dialog.close();
      showToast(`Fractionalized into ${res.totalShares.toLocaleString('en-IN')} shares @ ${formatINR(res.sharePriceInr)}/share.`);
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openEscrowModal(plot, stampQuotes) {
  if (!ensureLoggedIn()) return;
  const dialog = openActionDialog(
    `Initiate Trustless INR Escrow — ${plot.name}`,
    `
      <p>Smart Escrow locks buyer INR + State Stamp Duty (${esc(plot.stateCode)}) + 1% Sec 194-IA TDS until a Legal Verifier confirms a clean Encumbrance Certificate.</p>
      <form id="init-escrow-form">
        <div class="field">
          <label for="esc-price">Agreed Sale Consideration (INR ₹)</label>
          <span class="hint">Circle Rate Floor: ${esc(formatINR(plot.circleValueTotalInr))}</span>
          <input type="number" id="esc-price" min="100000" step="50000" value="${plot.marketValueInr}" required autofocus>
        </div>
        <div class="field">
          <label for="esc-gender">Primary Buyer Category</label>
          <select id="esc-gender">
            <option value="male">Standard / Male (${stampQuotes.male.stampDutyRatePct}% Stamp Duty)</option>
            <option value="female">Female Buyer (${stampQuotes.female.stampDutyRatePct}% Stamp Duty)</option>
          </select>
        </div>
        <button type="submit" class="btn btn-primary" style="inline-size:100%;">Initiate Escrow Deal</button>
      </form>
    `
  );

  document.getElementById('init-escrow-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/escrows', {
        method: 'POST',
        body: JSON.stringify({
          plotId: plot.id,
          agreedPriceInr: Number(document.getElementById('esc-price').value),
          buyerGender: document.getElementById('esc-gender').value,
        }),
      });
      dialog.close();
      showToast(`Escrow #${res.escrow.id} initiated! Fund it from the Smart Escrow tab.`);
      await refreshCurrentViews();
      switchTab('panel-escrow');
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openTransferModal(plot) {
  if (!ensureLoggedIn()) return;
  const dialog = openActionDialog(
    `Direct NFT Title Transfer — ${plot.name}`,
    `
      <form id="direct-transfer-form">
        <div class="field">
          <label for="tr-wallet">Recipient EVM Wallet Address (0x...)</label>
          <span class="hint">Quick sample (Aarav): 0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b</span>
          <input type="text" id="tr-wallet" pattern="^0x[a-fA-F0-9]{40}$" required placeholder="0x..." autofocus>
        </div>
        <div class="field">
          <label for="tr-name">Recipient Full Name</label>
          <input type="text" id="tr-name" required placeholder="e.g. Rohan Deshmukh">
        </div>
        <div class="field">
          <label for="tr-price">Consideration Amount (INR ₹)</label>
          <input type="number" id="tr-price" min="100000" value="${plot.marketValueInr}" required>
        </div>
        <button type="submit" class="btn btn-primary" style="inline-size:100%;">Execute On-Chain Title Transfer</button>
      </form>
    `
  );

  document.getElementById('direct-transfer-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    try {
      const res = await api(`/api/plots/${plot.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({
          newOwnerWallet: document.getElementById('tr-wallet').value.trim(),
          newOwnerName: document.getElementById('tr-name').value.trim(),
          considerationInr: Number(document.getElementById('tr-price').value),
        }),
      });
      dialog.close();
      showToast(
        `NFT #${plot.tokenId} transferred! Stamp Duty: ${formatShortINR(res.stampDutyBreakdown.stampDutyInr)}`
      );
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openEncumbranceModal(plot) {
  if (!ensureLoggedIn()) return;
  const currentlyLocked = plot.isEncumbered;
  const dialog = openActionDialog(
    currentlyLocked ? `Clear Lien / Encumbrance — ${plot.name}` : `Place Bank Lien / Court Stay — ${plot.name}`,
    `
      <form id="lien-form">
        ${
          currentlyLocked
            ? `<div class="alert-box alert-danger">Current Lock: ${esc(plot.encumbranceReason)}</div>
               <p>Confirming clearance will record an <code>ENCUMBRANCE_CLEAR</code> block and unlock transfers.</p>`
            : `<div class="field">
                 <label for="lien-reason">Encumbrance / Mortgage / Court Stay Reason</label>
                 <input type="text" id="lien-reason" required placeholder="e.g. HDFC Bank Mortgage Lien ₹2.50 Cr">
               </div>
               <div class="field">
                 <label for="lien-auth">Issuing Authority</label>
                 <input type="text" id="lien-auth" required value="${esc(state.user.fullName)}">
               </div>`
        }
        <button type="submit" class="btn ${currentlyLocked ? 'btn-amber' : 'btn-danger'}" style="inline-size:100%;">
          ${currentlyLocked ? 'Verify NOC & Clear Encumbrance Lock' : 'Lock Parcel on Smart Contract'}
        </button>
      </form>
    `
  );

  document.getElementById('lien-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/api/plots/${plot.id}/encumbrance`, {
        method: 'PATCH',
        body: JSON.stringify(
          currentlyLocked
            ? { isEncumbered: false }
            : {
                isEncumbered: true,
                reason: document.getElementById('lien-reason').value,
                authority: document.getElementById('lien-auth').value,
              }
        ),
      });
      dialog.close();
      showToast(currentlyLocked ? 'Encumbrance cleared! Parcel unlocked.' : 'Parcel locked with active encumbrance.');
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openDocumentModal(plot, documents) {
  const firstDoc = documents[0];
  const dialog = openActionDialog(
    `SHA-256 Document Vault & Tamper Verifier — ${plot.surveyNumber}`,
    `
      <h2 style="font-size:1rem;margin-block-start:0;">1. Verify Document Integrity (Zero-Tamper Check)</h2>
      <p class="hint">Paste exact deed text (or test modifying 1 character!) to verify against the immutable SHA-256 ledger anchor.</p>
      <form id="doc-verify-form">
        <div class="field">
          <label for="verify-doc-text">Document Content to Hash &amp; Verify</label>
          <textarea id="verify-doc-text" required>${esc(firstDoc?.content_preview || '')}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-sm">Compute SHA-256 &amp; Verify On-Chain</button>
      </form>
      <div id="doc-verify-result" style="margin-block:0.75rem;"></div>

      <hr style="border:0;border-block-start:1px solid var(--border-subtle);margin-block:1rem;">
      <h2 style="font-size:1rem;">2. Anchor New Legal Document</h2>
      <form id="doc-anchor-form">
        <div class="form-grid">
          <div class="field">
            <label for="anchor-type">Document Type</label>
            <select id="anchor-type">
              <option value="Encumbrance Certificate (EC)">Encumbrance Certificate (EC)</option>
              <option value="7/12 Extract / Khata / Patta">7/12 Extract / Khata / Patta</option>
              <option value="RERA Approval Certificate">RERA Approval Certificate</option>
              <option value="Bank NOC">Bank NOC</option>
            </select>
          </div>
          <div class="field">
            <label for="anchor-title">Title</label>
            <input type="text" id="anchor-title" required placeholder="e.g. Form 15 Clean EC 2026">
          </div>
        </div>
        <div class="field">
          <label for="anchor-content">Document Record Text</label>
          <textarea id="anchor-content" required placeholder="Enter official certificate text or extract summary..."></textarea>
        </div>
        <button type="submit" class="btn btn-secondary btn-sm">Anchor SHA-256 Fingerprint</button>
      </form>
    `
  );

  document.getElementById('doc-verify-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api(`/api/plots/${plot.id}/documents/verify`, {
        method: 'POST',
        body: JSON.stringify({ contentText: document.getElementById('verify-doc-text').value }),
      });
      const box = document.getElementById('doc-verify-result');
      box.innerHTML = res.verified
        ? `<div class="alert-box alert-success">✅ <strong>AUTHENTIC DOCUMENT:</strong> SHA-256 matches on-chain anchor <strong>${esc(res.matchedDocument.title)}</strong>.<br><span class="mono">${esc(res.computedHash)}</span></div>`
        : `<div class="alert-box alert-danger">❌ <strong>TAMPER ALERT / NO MATCH:</strong> Computed SHA-256 does not match any anchored document.<br><span class="mono">${esc(res.computedHash)}</span></div>`;
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('doc-anchor-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ensureLoggedIn()) return;
    try {
      await api(`/api/plots/${plot.id}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          docType: document.getElementById('anchor-type').value,
          title: document.getElementById('anchor-title').value,
          contentText: document.getElementById('anchor-content').value,
        }),
      });
      dialog.close();
      showToast('Document SHA-256 anchored onto blockchain ledger!');
      await refreshCurrentViews();
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

function openBhoomiPassModal(plot, documents) {
  const latestDoc = documents[0];
  openActionDialog(
    `BhoomiPass — Digital Sovereign e-Property Card`,
    `
      <div style="border:2px solid #0f766e;border-radius:0.75rem;padding:1.1rem;background:linear-gradient(135deg,#f0fdfa,#ffffff);">
        <div style="display:flex;justify-content:space-between;align-items:start;gap:1rem;border-block-end:2px solid #0f766e;padding-block-end:0.75rem;margin-block-end:0.75rem;">
          <div>
            <div style="font-size:0.75rem;font-weight:700;color:#0f766e;text-transform:uppercase;">Government &amp; EVM-L2 Tokenized Title</div>
            <h2 style="margin:0.15rem 0 0;font-size:1.15rem;">${esc(plot.name)}</h2>
            <div class="mono">NFT Token #${plot.tokenId} &bull; Survey: ${esc(plot.surveyNumber)}</div>
          </div>
          <span class="badge ${plot.isEncumbered ? 'badge-encumbered' : 'badge-clean'}">
            ${plot.isEncumbered ? 'LIEN LOCKED' : 'VERIFIED CLEAN'}
          </span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem;font-size:0.86rem;">
          <div><strong>Owner:</strong> ${esc(plot.ownerName)}</div>
          <div><strong>Location:</strong> ${esc(plot.city)}, ${esc(plot.stateCode)}</div>
          <div><strong>Area:</strong> ${Number(plot.areaSqft).toLocaleString('en-IN')} sq.ft.</div>
          <div><strong>Valuation:</strong> ${esc(formatINR(plot.marketValueInr))}</div>
          <div><strong>RERA ID:</strong> ${esc(plot.reraId || 'N/A')}</div>
          <div><strong>Circle Rate:</strong> ${esc(formatINR(plot.circleRateInr))}/sq.ft.</div>
        </div>
        <div style="margin-block-start:0.8rem;padding-block-start:0.65rem;border-block-start:1px dashed #94a3b8;font-size:0.76rem;">
          <strong>Owner Wallet:</strong> <span class="mono">${esc(plot.ownerWallet)}</span><br>
          <strong>Latest TX Hash:</strong> <span class="mono">${esc(plot.txHash)}</span><br>
          <strong>Deed SHA-256:</strong> <span class="mono">${esc(latestDoc?.sha256_hash || 'N/A')}</span>
        </div>
      </div>
      <div class="btn-group no-print" style="margin-block-start:1rem;">
        <button type="button" class="btn btn-primary" id="print-pass-btn">Print / Save PDF Certificate</button>
      </div>
    `
  );
  document.getElementById('print-pass-btn').addEventListener('click', () => window.print());
}

// ---------------- Fractional Exchange View ----------------
async function loadFractionalView() {
  const marketContainer = document.getElementById('fractional-market-list');
  const fracPlots = state.plots.filter((p) => p.isFractionalized);
  marketContainer.innerHTML =
    fracPlots.length === 0
      ? '<p class="hint">No fractionalized parcels available yet.</p>'
      : fracPlots
          .map(
            (p) => `
          <div class="parcel-mini-card" style="cursor:default;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="mono">${esc(p.surveyNumber)}</span>
              <span class="badge badge-fractional">${p.annualYieldPct}% Yield</span>
            </div>
            <strong>${esc(p.name)}</strong>
            <span class="hint">${esc(p.city)} &bull; Share Price: <strong>${esc(formatINR(p.sharePriceInr))}</strong></span>
            <span class="hint">Pool Available: <strong>${Number(p.availablePoolShares).toLocaleString('en-IN')}</strong> / ${Number(p.totalShares).toLocaleString('en-IN')}</span>
            <button type="button" class="btn btn-primary btn-sm frac-quick-trade" data-plot-id="${p.id}">Buy / Sell Shares</button>
          </div>`
          )
          .join('');

  marketContainer.querySelectorAll('.frac-quick-trade').forEach((btn) => {
    btn.addEventListener('click', () => {
      const plot = state.plots.find((x) => x.id === Number(btn.dataset.plotId));
      if (plot) openFractionalTradeModal(plot);
    });
  });

  const portfolioBox = document.getElementById('portfolio-summary');
  if (!state.user) {
    portfolioBox.innerHTML = '<p class="hint">Sign in to view your fractional INR portfolio and monthly rental yield.</p>';
    return;
  }
  try {
    const port = await api('/api/fractional/portfolio');
    portfolioBox.innerHTML = `
      <div class="kpi-grid" style="margin-block-end:0.85rem;">
        <div class="metric-box"><div class="m-label">Portfolio Value (INR)</div><div class="m-val">${esc(formatShortINR(port.totalPortfolioValueInr))}</div></div>
        <div class="metric-box"><div class="m-label">Est. Annual Yield</div><div class="m-val">${esc(formatINR(port.estimatedAnnualYieldInr))}</div></div>
        <div class="metric-box"><div class="m-label">Est. Monthly Rent</div><div class="m-val">${esc(formatINR(port.estimatedMonthlyYieldInr))}</div></div>
        <div class="metric-box"><div class="m-label">Available Cash (INR)</div><div class="m-val">${esc(formatShortINR(port.inrBalance))}</div></div>
      </div>
      ${
        port.holdings.length === 0
          ? '<p class="hint">You do not hold any fractional land tokens yet. Buy from the Live Fractional Order Book below!</p>'
          : `<div tabindex="0" role="region" aria-label="My Fractional Holdings" class="table-wrapper">
              <table>
                <thead><tr><th>Parcel</th><th>City</th><th>Shares Held</th><th>Stake %</th><th>Value (₹)</th><th>Annual Yield (₹)</th></tr></thead>
                <tbody>
                  ${port.holdings
                    .map(
                      (h) => `<tr>
                        <th>${esc(h.plot_name)}</th>
                        <td data-label="City">${esc(h.city)}</td>
                        <td data-label="Shares">${Number(h.shares).toLocaleString('en-IN')}</td>
                        <td data-label="Stake">${h.ownershipPct}%</td>
                        <td data-label="Value">${esc(formatINR(h.currentValueInr))}</td>
                        <td data-label="Yield">${esc(formatINR(h.estAnnualIncomeInr))}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    `;
  } catch (err) {
    showToast(err.message, true);
  }
}

document.getElementById('refresh-portfolio-btn')?.addEventListener('click', loadFractionalView);

// ---------------- Escrows View ----------------
async function loadEscrows() {
  try {
    const data = await api('/api/escrows');
    const tbody = document.getElementById('escrow-table-body');
    if (data.escrows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7">No escrow deals initiated yet. Select a clean parcel in the Registry to initiate one.</td></tr>';
      return;
    }

    tbody.innerHTML = data.escrows
      .map((e) => {
        const isBuyer = state.user && state.user.walletAddress.toLowerCase() === e.buyer_wallet.toLowerCase();
        const isVerifierOrAdmin = state.user && (state.user.role === 'admin' || state.user.role === 'verifier');
        const actions = [];
        if (e.status === 'INITIATED' && (isBuyer || state.user?.role === 'admin')) {
          actions.push(`<button type="button" class="btn btn-primary btn-sm esc-fund" data-id="${e.id}">Fund ₹</button>`);
        }
        if (e.status === 'FUNDED' && isVerifierOrAdmin) {
          actions.push(`<button type="button" class="btn btn-amber btn-sm esc-settle" data-id="${e.id}">Verify EC &amp; Settle</button>`);
        }
        if (['INITIATED', 'FUNDED'].includes(e.status) && state.user) {
          actions.push(`<button type="button" class="btn btn-secondary btn-sm esc-cancel" data-id="${e.id}">Cancel</button>`);
        }

        const totalCharges = e.stamp_duty_inr + e.registration_fee_inr + e.tds_inr;
        return `
          <tr>
            <th>#${e.id}</th>
            <td data-label="Parcel">${esc(e.plot_name)} (${esc(e.state_code)})</td>
            <td data-label="Buyer">${esc(e.buyer_name)}</td>
            <td data-label="Price">${esc(formatShortINR(e.agreed_price_inr))}</td>
            <td data-label="Duties+TDS">${esc(formatShortINR(totalCharges))}</td>
            <td data-label="Status"><span class="badge ${e.status === 'SETTLED' ? 'badge-clean' : e.status === 'CANCELLED' ? 'badge-encumbered' : 'badge-warn'}">${esc(e.status)}</span></td>
            <td data-label="Actions"><div class="btn-group">${actions.join('') || '—'}</div></td>
          </tr>`;
      })
      .join('');

    tbody.querySelectorAll('.esc-fund').forEach((b) =>
      b.addEventListener('click', () => handleEscrowAction(b.dataset.id, 'fund', 'Escrow funded in INR!'))
    );
    tbody.querySelectorAll('.esc-settle').forEach((b) =>
      b.addEventListener('click', () => handleEscrowAction(b.dataset.id, 'settle', 'EC verified & NFT title settled atomically!'))
    );
    tbody.querySelectorAll('.esc-cancel').forEach((b) =>
      b.addEventListener('click', () => handleEscrowAction(b.dataset.id, 'cancel', 'Escrow cancelled & any funds refunded.'))
    );
  } catch (err) {
    showToast(err.message, true);
  }
}

async function handleEscrowAction(id, action, successMsg) {
  try {
    const res = await api(`/api/escrows/${id}/${action}`, { method: 'POST' });
    if (res.inrBalance !== undefined && state.user) {
      state.user.inrBalance = res.inrBalance;
      updateUserUI();
    }
    showToast(successMsg);
    await refreshCurrentViews();
  } catch (err) {
    showToast(err.message, true);
  }
}

document.getElementById('refresh-escrows-btn')?.addEventListener('click', loadEscrows);

// ---------------- Stamp Duty & Valuation Forms ----------------
function bindValuationAndDutyForms() {
  document.getElementById('stamp-duty-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    try {
      const res = await api('/api/valuation/stamp-duty', {
        method: 'POST',
        body: JSON.stringify({
          stateCode: document.getElementById('sd-state').value,
          considerationInr: Number(document.getElementById('sd-price').value),
          circleRateTotalInr: Number(document.getElementById('sd-circle').value),
          buyerGender: document.getElementById('sd-gender').value,
        }),
      });
      document.getElementById('stamp-duty-output').innerHTML = `
        <div class="alert-box ${res.isBelowCircleRate ? 'alert-danger' : 'alert-success'}">
          <strong>${esc(res.stateName)} Statutory Breakdown (${esc(res.buyerGender)})</strong>
          ${res.isBelowCircleRate ? '<br>⚠️ Consideration is below Circle Rate — duties computed on Circle Rate floor per Sec 56(2)(x).' : ''}
        </div>
        <div class="dossier-metrics">
          <div class="metric-box"><div class="m-label">Stamp Duty (${res.stampDutyRatePct}%)</div><div class="m-val">${esc(formatINR(res.stampDutyInr))}</div></div>
          <div class="metric-box"><div class="m-label">Registration (${res.registrationRatePct}%)</div><div class="m-val">${esc(formatINR(res.registrationFeeInr))}</div></div>
          <div class="metric-box"><div class="m-label">TDS (Sec 194-IA 1%)</div><div class="m-val">${esc(formatINR(res.tdsInr))}</div></div>
          <div class="metric-box"><div class="m-label">Total Payable</div><div class="m-val">${esc(formatShortINR(res.totalPayableInr))}</div></div>
        </div>
      `;
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('valuation-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    try {
      const res = await api('/api/valuation/estimate', {
        method: 'POST',
        body: JSON.stringify({
          city: document.getElementById('val-city').value,
          areaSqFt: Number(document.getElementById('val-area').value),
          locationFactor: Number(document.getElementById('val-factor').value),
          zoneType: document.getElementById('val-zone').value,
          roadWidthFt: Number(document.getElementById('val-road').value),
          fsi: Number(document.getElementById('val-fsi').value),
          loanPercent: Number(document.getElementById('val-loan-pct').value),
          interestRatePct: Number(document.getElementById('val-rate').value),
          tenureYears: Number(document.getElementById('val-tenure').value),
          metroProximity: document.getElementById('val-metro').checked,
          reraApproved: document.getElementById('val-rera').checked,
          cornerPlot: document.getElementById('val-corner').checked,
        }),
      });

      const u = res.unitConversions;
      document.getElementById('valuation-output').innerHTML = `
        <div class="card-header">
          <h2>AI Valuation Report — ${esc(res.city)}</h2>
          <span class="badge badge-clean">${res.projectedCagrPct}% Projected CAGR</span>
        </div>
        <div class="dossier-metrics">
          <div class="metric-box"><div class="m-label">Estimated Value</div><div class="m-val">${esc(formatShortINR(res.estimatedMarketValueInr))}</div><small class="hint">${esc(formatINR(res.estimatedMarketValueInr))}</small></div>
          <div class="metric-box"><div class="m-label">Rate / Sq. Ft.</div><div class="m-val">${esc(formatINR(res.estimatedRatePerSqftInr))}</div><small class="hint">Circle: ${esc(formatINR(res.circleRatePerSqftInr))}</small></div>
          <div class="metric-box"><div class="m-label">5-Year Forecast</div><div class="m-val">${esc(formatShortINR(res.projected5YrValueInr))}</div><small class="hint">${res.projectedCagrPct}% p.a.</small></div>
          <div class="metric-box"><div class="m-label">Est. Monthly EMI</div><div class="m-val">${esc(formatINR(res.loanSimulation.monthlyEmiInr))}</div><small class="hint">Loan: ${esc(formatShortINR(res.loanSimulation.loanPrincipalInr))}</small></div>
        </div>
        <p><strong>Rental Yield Potential:</strong> ${res.annualYieldPct}% p.a. (${esc(formatINR(res.estimatedMonthlyRentInr))}/month)</p>
        <div class="unit-pills">
          <span class="unit-pill">${u.sqMeters} sq.m</span>
          <span class="unit-pill">${u.sqYardsGaj} Gaj</span>
          <span class="unit-pill">${u.guntha} Guntha</span>
          <span class="unit-pill">${u.cent} Cents</span>
          <span class="unit-pill">${u.ground} Grounds</span>
          <span class="unit-pill">${u.bighaStandard} Bigha</span>
          <span class="unit-pill">${u.acres} Acres</span>
        </div>
      `;
    } catch (err) {
      showToast(err.message, true);
    }
  });
}

// ---------------- Ledger & Chain Verification ----------------
function bindLedgerControls() {
  document.getElementById('ledger-filter').addEventListener('change', loadLedgerAndStats);
  document.getElementById('verify-chain-btn').addEventListener('click', () => verifyChain(true));
}

async function loadLedgerAndStats() {
  const actionType = document.getElementById('ledger-filter')?.value || 'ALL';
  try {
    const data = await api(`/api/ledger?actionType=${encodeURIComponent(actionType)}`);
    const s = data.stats;
    document.getElementById('kpi-total-value').textContent = formatShortINR(s.totalMarketValueInr);
    document.getElementById('kpi-parcel-count').textContent = `${s.totalParcels} Registered NFTs • ${s.totalBlocks} Blocks`;
    document.getElementById('kpi-settled-volume').textContent = formatShortINR(s.settledVolumeInr);
    document.getElementById('kpi-fractional-count').textContent = s.fractionalParcels;
    document.getElementById('kpi-encumbered-count').textContent = `${s.encumberedParcels} Encumbered / Lien Locked`;

    const tbody = document.getElementById('ledger-table-body');
    tbody.innerHTML = data.blocks
      .map(
        (b) => `
        <tr>
          <th>#${b.block_number}</th>
          <td data-label="Action"><span class="badge badge-fractional">${esc(b.action_type)}</span></td>
          <td data-label="Parcel">${b.plot_id ?? 'SYSTEM'}</td>
          <td data-label="Amount">${b.amount_inr > 0 ? esc(formatShortINR(b.amount_inr)) : '—'}</td>
          <td data-label="Actor" class="mono">${esc(b.actor_wallet.slice(0, 12))}...</td>
          <td data-label="Tx Hash" class="mono">${esc(b.tx_hash.slice(0, 18))}...</td>
          <td data-label="Gas">${esc(formatINR(b.gas_fee_inr))}</td>
          <td data-label="Time">${new Date(b.timestamp).toLocaleString('en-IN')}</td>
        </tr>`
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

async function verifyChain(announce = false) {
  try {
    const res = await api('/api/ledger/verify');
    const kpi = document.getElementById('kpi-chain-status');
    kpi.textContent = res.valid ? `✅ ${res.totalBlocks}/${res.totalBlocks} Verified` : `❌ Broken #${res.brokenAtBlock}`;
    kpi.style.color = res.valid ? 'var(--success)' : 'var(--danger)';

    const banner = document.getElementById('chain-verify-banner');
    if (banner) {
      banner.innerHTML = res.valid
        ? `<div class="alert-box alert-success">✅ <strong>SHA-256 Merkle Chain Verified:</strong> All ${res.checkedBlocks} blocks from Genesis to tip match cryptographic hashes. Latest Block: <span class="mono">${esc(res.latestBlockHash)}</span></div>`
        : `<div class="alert-box alert-danger">❌ <strong>Integrity Error</strong> at Block #${res.brokenAtBlock}: ${esc(res.reason)}</div>`;
    }
    if (announce) showToast(`Chain audit passed: ${res.checkedBlocks} blocks verified.`);
  } catch (err) {
    showToast(err.message, true);
  }
}

// ---------------- Registrar Mint Console ----------------
function bindMintForm() {
  document.getElementById('draw-polygon-toggle').addEventListener('click', () => {
    registryMap.setDrawingMode(true);
    switchTab('panel-registry');
    showToast('Click 4 boundary points on the map to draw the land parcel polygon.');
  });

  document.getElementById('mint-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    const submitBtn = document.getElementById('mint-submit-btn');
    submitBtn.disabled = true;

    try {
      const res = await api('/api/plots', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('mint-name').value,
          surveyNumber: document.getElementById('mint-survey').value,
          city: document.getElementById('mint-city').value,
          stateCode: document.getElementById('mint-state').value,
          location: document.getElementById('mint-location').value,
          lat: Number(document.getElementById('mint-lat').value),
          lng: Number(document.getElementById('mint-lng').value),
          polygon: state.capturedPolygon,
          areaSqft: Number(document.getElementById('mint-area').value),
          circleRateInr: Number(document.getElementById('mint-circle').value),
          marketValueInr: Number(document.getElementById('mint-market').value),
          zoneType: document.getElementById('mint-zone').value,
          reraId: document.getElementById('mint-rera').value,
          ownerWallet: document.getElementById('mint-owner-wallet').value,
          ownerName: document.getElementById('mint-owner-name').value,
          ownerEmail: document.getElementById('mint-owner-email').value,
          ownerPhone: document.getElementById('mint-owner-phone').value,
        }),
      });
      state.capturedPolygon = null;
      document.getElementById('polygon-draw-status').hidden = true;
      showToast(`Minted NFT #${res.plot.tokenId} (${res.plot.surveyNumber}) on ledger!`);
      await refreshCurrentViews();
      switchTab('panel-registry');
      await selectPlot(res.plot.id, true);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      submitBtn.disabled = false;
    }
  });
}
