import express from 'express';
import { verifyChainIntegrity } from '../services/blockchain.js';

export function createLedgerRouter(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const actionType = req.query.actionType;

    let sql = 'SELECT * FROM ledger_blocks';
    const params = [];
    if (actionType && actionType !== 'ALL') {
      sql += ' WHERE action_type = ?';
      params.push(String(actionType));
    }
    sql += ' ORDER BY block_number DESC LIMIT ?';
    params.push(limit);

    const blocks = db.prepare(sql).all(...params);
    const stats = db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM plots) AS totalParcels,
          (SELECT COALESCE(SUM(market_value_inr), 0) FROM plots) AS totalMarketValueInr,
          (SELECT COUNT(*) FROM plots WHERE is_fractionalized = 1) AS fractionalParcels,
          (SELECT COUNT(*) FROM plots WHERE is_encumbered = 1) AS encumberedParcels,
          (SELECT COUNT(*) FROM ledger_blocks) AS totalBlocks,
          (SELECT COALESCE(SUM(amount_inr), 0) FROM ledger_blocks WHERE action_type IN ('TRANSFER', 'ESCROW_SETTLE', 'FRACTIONAL_TRADE')) AS settledVolumeInr
      `)
      .get();

    res.json({ blocks, stats });
  });

  router.get('/verify', (req, res) => {
    const integrity = verifyChainIntegrity(db);
    res.json(integrity);
  });

  return router;
}
