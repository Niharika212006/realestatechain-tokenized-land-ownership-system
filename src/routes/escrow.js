import express from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { appendLedgerBlock } from '../services/blockchain.js';
import { calculateStampDutyAndTaxes } from '../services/indianRealEstate.js';
import { runInTransaction } from '../db/tx.js';

export function createEscrowRouter(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const escrows = db
      .prepare(`
        SELECT e.*, p.name AS plot_name, p.survey_number, p.city, p.state_code, p.token_id, p.owner_name AS seller_name
        FROM escrows e
        JOIN plots p ON p.id = e.plot_id
        ORDER BY e.id DESC
      `)
      .all();
    res.json({ escrows });
  });

  // Buyer or Registrar initiates an INR Escrow Deal on a clean, non-fractionalized plot
  router.post('/', requireAuth, (req, res) => {
    const { plotId, agreedPriceInr, buyerGender = 'male', buyerWallet, buyerName } = req.body || {};
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(plotId));
    if (!plot) return res.status(404).json({ error: 'Land parcel not found.' });

    if (plot.is_encumbered) {
      return res.status(409).json({
        error: `Cannot initiate escrow: Active encumbrance (${plot.encumbrance_reason}).`,
      });
    }
    if (plot.is_fractionalized) {
      return res.status(409).json({
        error: 'This parcel is fractionalized. Trade individual shares in the Fractional Exchange instead.',
      });
    }

    const existing = db
      .prepare("SELECT id FROM escrows WHERE plot_id = ? AND status IN ('INITIATED', 'FUNDED', 'VERIFIED')")
      .get(plot.id);
    if (existing) {
      return res.status(409).json({ error: 'An active escrow deal already exists for this parcel.' });
    }

    const effectiveBuyerWallet = buyerWallet?.trim() || req.user.wallet_address;
    const effectiveBuyerName = buyerName?.trim() || req.user.full_name;
    if (effectiveBuyerWallet.toLowerCase() === plot.owner_wallet.toLowerCase()) {
      return res.status(400).json({ error: 'Buyer and Seller wallets cannot be the same.' });
    }

    const price = Number(agreedPriceInr) || plot.market_value_inr;
    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({ error: 'Agreed consideration in INR must be positive.' });
    }

    const taxes = calculateStampDutyAndTaxes({
      stateCode: plot.state_code,
      considerationInr: price,
      circleRateTotalInr: Math.round(plot.area_sqft * plot.circle_rate_inr),
      buyerGender,
    });

    const now = new Date().toISOString();
    const result = runInTransaction(db, () => {
      const block = appendLedgerBlock(db, {
        actionType: 'ESCROW_INIT',
        plotId: plot.id,
        actorWallet: req.user.wallet_address,
        amountInr: taxes.totalPayableInr,
        payload: {
          plotId: plot.id,
          surveyNumber: plot.survey_number,
          buyerWallet: effectiveBuyerWallet,
          agreedPriceInr: price,
          stampDutyInr: taxes.stampDutyInr,
          registrationFeeInr: taxes.registrationFeeInr,
          tdsInr: taxes.tdsInr,
        },
      });

      const ins = db
        .prepare(`
          INSERT INTO escrows (
            plot_id, seller_wallet, buyer_wallet, buyer_name, buyer_gender,
            agreed_price_inr, stamp_duty_inr, registration_fee_inr, tds_inr, total_payable_inr,
            status, tx_hash, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INITIATED', ?, ?, ?)
        `)
        .run(
          plot.id,
          plot.owner_wallet,
          effectiveBuyerWallet,
          effectiveBuyerName,
          buyerGender,
          price,
          taxes.stampDutyInr,
          taxes.registrationFeeInr,
          taxes.tdsInr,
          taxes.totalPayableInr,
          block.txHash,
          now,
          now
        );

      return { escrowId: Number(ins.lastInsertRowid), block };
    });

    const escrow = db.prepare('SELECT * FROM escrows WHERE id = ?').get(result.escrowId);
    res.status(201).json({ escrow, taxBreakdown: taxes, block: result.block });
  });

  // Buyer funds the INR Escrow Vault
  router.post('/:id/fund', requireAuth, (req, res) => {
    const escrow = db.prepare('SELECT * FROM escrows WHERE id = ?').get(Number(req.params.id));
    if (!escrow) return res.status(404).json({ error: 'Escrow deal not found.' });
    if (escrow.status !== 'INITIATED') {
      return res.status(409).json({ error: `Escrow cannot be funded in status ${escrow.status}.` });
    }

    const isBuyer = req.user.wallet_address.toLowerCase() === escrow.buyer_wallet.toLowerCase();
    if (!isBuyer && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the designated buyer or admin can fund this escrow.' });
    }

    const payer = db.prepare('SELECT * FROM users WHERE LOWER(wallet_address) = LOWER(?)').get(escrow.buyer_wallet);
    if (!payer) return res.status(404).json({ error: 'Buyer wallet account not found.' });
    if (payer.inr_balance < escrow.total_payable_inr) {
      return res.status(400).json({
        error: `Insufficient INR balance. Need ₹${escrow.total_payable_inr.toLocaleString('en-IN')}, available ₹${payer.inr_balance.toLocaleString('en-IN')}. Top up your INR wallet first.`,
      });
    }

    const now = new Date().toISOString();
    const block = runInTransaction(db, () => {
      db.prepare('UPDATE users SET inr_balance = inr_balance - ? WHERE id = ?').run(escrow.total_payable_inr, payer.id);
      const b = appendLedgerBlock(db, {
        actionType: 'ESCROW_FUND',
        plotId: escrow.plot_id,
        actorWallet: payer.wallet_address,
        amountInr: escrow.total_payable_inr,
        payload: { escrowId: escrow.id, lockedInr: escrow.total_payable_inr },
      });
      db.prepare("UPDATE escrows SET status = 'FUNDED', tx_hash = ?, updated_at = ? WHERE id = ?").run(b.txHash, now, escrow.id);
      return b;
    });

    const updatedEscrow = db.prepare('SELECT * FROM escrows WHERE id = ?').get(escrow.id);
    const updatedUser = db.prepare('SELECT inr_balance FROM users WHERE id = ?').get(req.user.id);
    res.json({ escrow: updatedEscrow, inrBalance: updatedUser.inr_balance, block });
  });

  // Legal Verifier or Registrar Admin verifies Clean EC & settles Escrow atomically
  router.post('/:id/settle', requireRole('admin', 'verifier'), (req, res) => {
    const escrow = db.prepare('SELECT * FROM escrows WHERE id = ?').get(Number(req.params.id));
    if (!escrow) return res.status(404).json({ error: 'Escrow deal not found.' });
    if (escrow.status !== 'FUNDED') {
      return res.status(409).json({ error: 'Escrow must be FUNDED by buyer before verification & settlement.' });
    }

    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(escrow.plot_id);
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });
    if (plot.is_encumbered) {
      return res.status(409).json({ error: `Cannot settle escrow: Active encumbrance (${plot.encumbrance_reason}).` });
    }

    const buyerUser = db.prepare('SELECT * FROM users WHERE LOWER(wallet_address) = LOWER(?)').get(escrow.buyer_wallet);
    const sellerUser = db.prepare('SELECT * FROM users WHERE LOWER(wallet_address) = LOWER(?)').get(escrow.seller_wallet);
    const now = new Date().toISOString();

    const block = runInTransaction(db, () => {
      // Seller receives agreed consideration minus 1% TDS if applicable
      const netSellerProceeds = escrow.agreed_price_inr - escrow.tds_inr;
      if (sellerUser) {
        db.prepare('UPDATE users SET inr_balance = inr_balance + ? WHERE id = ?').run(netSellerProceeds, sellerUser.id);
      }

      const b = appendLedgerBlock(db, {
        actionType: 'ESCROW_SETTLE',
        plotId: plot.id,
        actorWallet: req.user.wallet_address,
        amountInr: escrow.agreed_price_inr,
        payload: {
          escrowId: escrow.id,
          from: escrow.seller_wallet,
          to: escrow.buyer_wallet,
          netSellerProceedsInr: netSellerProceeds,
          stampDutyInr: escrow.stamp_duty_inr,
          registrationFeeInr: escrow.registration_fee_inr,
          tdsInr: escrow.tds_inr,
          verifiedBy: req.user.full_name,
        },
      });

      db.prepare(`
        UPDATE plots
        SET owner_wallet = ?, owner_name = ?, owner_email = ?, owner_phone = ?, market_value_inr = ?, tx_hash = ?
        WHERE id = ?
      `).run(
        escrow.buyer_wallet,
        buyerUser?.full_name || escrow.buyer_name,
        buyerUser?.email || plot.owner_email,
        buyerUser?.phone || plot.owner_phone,
        escrow.agreed_price_inr,
        b.txHash,
        plot.id
      );

      db.prepare("UPDATE escrows SET status = 'SETTLED', ec_verified_by = ?, tx_hash = ?, updated_at = ? WHERE id = ?").run(
        req.user.full_name,
        b.txHash,
        now,
        escrow.id
      );

      return b;
    });

    const settled = db.prepare('SELECT * FROM escrows WHERE id = ?').get(escrow.id);
    res.json({ escrow: settled, block });
  });

  // Cancel escrow & refund buyer if already funded
  router.post('/:id/cancel', requireAuth, (req, res) => {
    const escrow = db.prepare('SELECT * FROM escrows WHERE id = ?').get(Number(req.params.id));
    if (!escrow) return res.status(404).json({ error: 'Escrow deal not found.' });
    if (!['INITIATED', 'FUNDED'].includes(escrow.status)) {
      return res.status(409).json({ error: `Cannot cancel escrow in status ${escrow.status}.` });
    }

    const allowed =
      req.user.role === 'admin' ||
      req.user.role === 'verifier' ||
      req.user.wallet_address.toLowerCase() === escrow.buyer_wallet.toLowerCase() ||
      req.user.wallet_address.toLowerCase() === escrow.seller_wallet.toLowerCase();

    if (!allowed) return res.status(403).json({ error: 'Not authorized to cancel this escrow.' });

    const now = new Date().toISOString();
    runInTransaction(db, () => {
      if (escrow.status === 'FUNDED') {
        const buyerUser = db.prepare('SELECT id FROM users WHERE LOWER(wallet_address) = LOWER(?)').get(escrow.buyer_wallet);
        if (buyerUser) {
          db.prepare('UPDATE users SET inr_balance = inr_balance + ? WHERE id = ?').run(escrow.total_payable_inr, buyerUser.id);
        }
      }
      db.prepare("UPDATE escrows SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(now, escrow.id);
    });

    const updated = db.prepare('SELECT * FROM escrows WHERE id = ?').get(escrow.id);
    res.json({ escrow: updated });
  });

  return router;
}
