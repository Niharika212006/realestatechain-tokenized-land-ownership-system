import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { appendLedgerBlock } from '../services/blockchain.js';
import { runInTransaction } from '../db/tx.js';

const PUBLIC_POOL_WALLET = '0x000000000000000000000000000000000000POOL';

export function createFractionalRouter(db) {
  const router = express.Router();

  // Current user's fractional real estate portfolio & INR passive yield summary
  router.get('/portfolio', requireAuth, (req, res) => {
    const holdings = db
      .prepare(`
        SELECT fh.*, p.name AS plot_name, p.survey_number, p.city, p.state_code,
               p.share_price_inr, p.total_shares, p.annual_yield_pct, p.market_value_inr
        FROM fractional_holdings fh
        JOIN plots p ON p.id = fh.plot_id
        WHERE LOWER(fh.holder_wallet) = LOWER(?) AND fh.shares > 0
        ORDER BY (fh.shares * p.share_price_inr) DESC
      `)
      .all(req.user.wallet_address);

    let totalValueInr = 0;
    let annualYieldInr = 0;
    const enriched = holdings.map((h) => {
      const currentValueInr = Math.round(h.shares * h.share_price_inr);
      const ownershipPct = Number(((h.shares / h.total_shares) * 100).toFixed(2));
      const estAnnualIncomeInr = Math.round(currentValueInr * (h.annual_yield_pct / 100));
      totalValueInr += currentValueInr;
      annualYieldInr += estAnnualIncomeInr;
      return {
        ...h,
        currentValueInr,
        ownershipPct,
        estAnnualIncomeInr,
        estMonthlyIncomeInr: Math.round(estAnnualIncomeInr / 12),
      };
    });

    res.json({
      inrBalance: req.user.inr_balance,
      totalPortfolioValueInr: totalValueInr,
      estimatedAnnualYieldInr: annualYieldInr,
      estimatedMonthlyYieldInr: Math.round(annualYieldInr / 12),
      holdings: enriched,
    });
  });

  // Enable Fractional Ownership (SM-REIT style) on a clean plot
  router.post('/:plotId/enable', requireAuth, (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.plotId));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });

    const isOwner = req.user.wallet_address.toLowerCase() === plot.owner_wallet.toLowerCase();
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({ error: 'Only the parcel owner or Registrar Admin can fractionalize this asset.' });
    }
    if (plot.is_encumbered) {
      return res.status(409).json({ error: 'Cannot fractionalize an encumbered parcel.' });
    }
    if (plot.is_fractionalized) {
      return res.status(409).json({ error: 'Parcel is already fractionalized.' });
    }

    const totalShares = Number(req.body?.totalShares) || 10000;
    const poolPct = Math.min(90, Math.max(10, Number(req.body?.publicPoolPercent) || 35));
    if (totalShares < 100 || totalShares > 1000000) {
      return res.status(400).json({ error: 'Total shares must be between 100 and 1,000,000.' });
    }

    const sharePriceInr = Math.round(plot.market_value_inr / totalShares);
    const poolShares = Math.floor((totalShares * poolPct) / 100);
    const sponsorShares = totalShares - poolShares;
    const now = new Date().toISOString();

    const block = runInTransaction(db, () => {
      db.prepare('UPDATE plots SET is_fractionalized = 1, total_shares = ?, share_price_inr = ? WHERE id = ?').run(
        totalShares,
        sharePriceInr,
        plot.id
      );

      db.prepare(`
        INSERT INTO fractional_holdings (plot_id, holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(plot.id, plot.owner_wallet, plot.owner_name, sponsorShares, sharePriceInr, now);

      db.prepare(`
        INSERT INTO fractional_holdings (plot_id, holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(plot.id, PUBLIC_POOL_WALLET, 'Public Fractional Pool (Available)', poolShares, sharePriceInr, now);

      return appendLedgerBlock(db, {
        actionType: 'FRACTIONALIZE',
        plotId: plot.id,
        actorWallet: req.user.wallet_address,
        amountInr: plot.market_value_inr,
        payload: { totalShares, sharePriceInr, poolShares, sponsorShares },
      });
    });

    res.json({ message: 'Parcel fractionalized successfully.', totalShares, sharePriceInr, poolShares, block });
  });

  // Buy fractional INR shares from the Public Fractional Pool
  router.post('/:plotId/buy', requireAuth, (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.plotId));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });
    if (!plot.is_fractionalized) return res.status(400).json({ error: 'This parcel is not fractionalized.' });
    if (plot.is_encumbered) return res.status(409).json({ error: 'Trading halted: active encumbrance on parcel.' });

    const sharesToBuy = parseInt(req.body?.shares, 10);
    if (!Number.isFinite(sharesToBuy) || sharesToBuy <= 0) {
      return res.status(400).json({ error: 'Specify a positive integer number of shares to buy.' });
    }

    const pool = db
      .prepare('SELECT * FROM fractional_holdings WHERE plot_id = ? AND holder_wallet = ?')
      .get(plot.id, PUBLIC_POOL_WALLET);

    if (!pool || pool.shares < sharesToBuy) {
      return res.status(409).json({
        error: `Only ${pool ? pool.shares : 0} fractional shares available in the public liquidity pool.`,
      });
    }

    const totalCostInr = Math.round(sharesToBuy * plot.share_price_inr);
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (freshUser.inr_balance < totalCostInr) {
      return res.status(400).json({
        error: `Insufficient INR balance. Need ₹${totalCostInr.toLocaleString('en-IN')}, available ₹${freshUser.inr_balance.toLocaleString('en-IN')}.`,
      });
    }

    const now = new Date().toISOString();
    const block = runInTransaction(db, () => {
      db.prepare('UPDATE users SET inr_balance = inr_balance - ? WHERE id = ?').run(totalCostInr, freshUser.id);
      db.prepare('UPDATE fractional_holdings SET shares = shares - ?, updated_at = ? WHERE id = ?').run(sharesToBuy, now, pool.id);

      const existingHolding = db
        .prepare('SELECT * FROM fractional_holdings WHERE plot_id = ? AND LOWER(holder_wallet) = LOWER(?)')
        .get(plot.id, freshUser.wallet_address);

      if (existingHolding) {
        const newShares = existingHolding.shares + sharesToBuy;
        const newAvg = Math.round(
          (existingHolding.shares * existingHolding.avg_buy_price_inr + totalCostInr) / newShares
        );
        db.prepare('UPDATE fractional_holdings SET shares = ?, avg_buy_price_inr = ?, updated_at = ? WHERE id = ?').run(
          newShares,
          newAvg,
          now,
          existingHolding.id
        );
      } else {
        db.prepare(`
          INSERT INTO fractional_holdings (plot_id, holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(plot.id, freshUser.wallet_address, freshUser.full_name, sharesToBuy, plot.share_price_inr, now);
      }

      return appendLedgerBlock(db, {
        actionType: 'FRACTIONAL_TRADE',
        plotId: plot.id,
        actorWallet: freshUser.wallet_address,
        amountInr: totalCostInr,
        payload: {
          side: 'BUY',
          shares: sharesToBuy,
          sharePriceInr: plot.share_price_inr,
          totalInr: totalCostInr,
        },
      });
    });

    const updatedBalance = db.prepare('SELECT inr_balance FROM users WHERE id = ?').get(req.user.id).inr_balance;
    res.json({
      message: `Purchased ${sharesToBuy} fractional tokens of ${plot.name} for ₹${totalCostInr.toLocaleString('en-IN')}`,
      inrBalance: updatedBalance,
      block,
    });
  });

  // Sell fractional INR shares back to the Public Pool (instant liquidity exit)
  router.post('/:plotId/sell', requireAuth, (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.plotId));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });
    if (!plot.is_fractionalized) return res.status(400).json({ error: 'This parcel is not fractionalized.' });

    const sharesToSell = parseInt(req.body?.shares, 10);
    if (!Number.isFinite(sharesToSell) || sharesToSell <= 0) {
      return res.status(400).json({ error: 'Specify a positive integer number of shares to sell.' });
    }

    const userHolding = db
      .prepare('SELECT * FROM fractional_holdings WHERE plot_id = ? AND LOWER(holder_wallet) = LOWER(?)')
      .get(plot.id, req.user.wallet_address);

    if (!userHolding || userHolding.shares < sharesToSell) {
      return res.status(409).json({
        error: `You only hold ${userHolding ? userHolding.shares : 0} shares in this parcel.`,
      });
    }

    const proceedsInr = Math.round(sharesToSell * plot.share_price_inr);
    const now = new Date().toISOString();

    const block = runInTransaction(db, () => {
      db.prepare('UPDATE fractional_holdings SET shares = shares - ?, updated_at = ? WHERE id = ?').run(
        sharesToSell,
        now,
        userHolding.id
      );

      const pool = db
        .prepare('SELECT * FROM fractional_holdings WHERE plot_id = ? AND holder_wallet = ?')
        .get(plot.id, PUBLIC_POOL_WALLET);
      if (pool) {
        db.prepare('UPDATE fractional_holdings SET shares = shares + ?, updated_at = ? WHERE id = ?').run(
          sharesToSell,
          now,
          pool.id
        );
      } else {
        db.prepare(`
          INSERT INTO fractional_holdings (plot_id, holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(plot.id, PUBLIC_POOL_WALLET, 'Public Fractional Pool (Available)', sharesToSell, plot.share_price_inr, now);
      }

      db.prepare('UPDATE users SET inr_balance = inr_balance + ? WHERE id = ?').run(proceedsInr, req.user.id);

      return appendLedgerBlock(db, {
        actionType: 'FRACTIONAL_TRADE',
        plotId: plot.id,
        actorWallet: req.user.wallet_address,
        amountInr: proceedsInr,
        payload: {
          side: 'SELL',
          shares: sharesToSell,
          sharePriceInr: plot.share_price_inr,
          totalInr: proceedsInr,
        },
      });
    });

    const updatedBalance = db.prepare('SELECT inr_balance FROM users WHERE id = ?').get(req.user.id).inr_balance;
    res.json({
      message: `Sold ${sharesToSell} fractional tokens for ₹${proceedsInr.toLocaleString('en-IN')}`,
      inrBalance: updatedBalance,
      block,
    });
  });

  return router;
}
