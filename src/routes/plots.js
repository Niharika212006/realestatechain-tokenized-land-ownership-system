import express from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { appendLedgerBlock, documentSha256 } from '../services/blockchain.js';
import { calculateStampDutyAndTaxes, convertLandUnits } from '../services/indianRealEstate.js';

function formatPlotRow(db, p) {
  const docCount = db.prepare('SELECT COUNT(*) AS cnt FROM documents WHERE plot_id = ?').get(p.id).cnt;
  const pool = db
    .prepare(
      "SELECT shares FROM fractional_holdings WHERE plot_id = ? AND holder_wallet = '0x000000000000000000000000000000000000POOL'"
    )
    .get(p.id);
  const activeEscrow = db
    .prepare("SELECT id, status, agreed_price_inr, buyer_name FROM escrows WHERE plot_id = ? AND status IN ('INITIATED', 'FUNDED', 'VERIFIED') LIMIT 1")
    .get(p.id);

  let polygon = [];
  try {
    polygon = JSON.parse(p.polygon_json);
  } catch {
    polygon = [];
  }

  return {
    id: p.id,
    tokenId: p.token_id,
    surveyNumber: p.survey_number,
    name: p.name,
    location: p.location,
    city: p.city,
    stateCode: p.state_code,
    lat: p.lat,
    lng: p.lng,
    polygon,
    areaSqft: p.area_sqft,
    unitConversions: convertLandUnits(p.area_sqft),
    circleRateInr: p.circle_rate_inr,
    circleValueTotalInr: Math.round(p.area_sqft * p.circle_rate_inr),
    marketValueInr: p.market_value_inr,
    annualYieldPct: p.annual_yield_pct,
    reraId: p.rera_id,
    fsi: p.fsi,
    roadWidthFt: p.road_width_ft,
    zoneType: p.zone_type,
    ownerWallet: p.owner_wallet,
    ownerName: p.owner_name,
    ownerEmail: p.owner_email,
    ownerPhone: p.owner_phone,
    isEncumbered: Boolean(p.is_encumbered),
    encumbranceReason: p.encumbrance_reason,
    encumbranceAuthority: p.encumbrance_authority,
    isFractionalized: Boolean(p.is_fractionalized),
    totalShares: p.total_shares,
    availablePoolShares: pool ? pool.shares : 0,
    sharePriceInr: p.share_price_inr,
    txHash: p.tx_hash,
    docCount,
    activeEscrow: activeEscrow || null,
    createdAt: p.created_at,
  };
}

export function createPlotsRouter(db) {
  const router = express.Router();

  router.get('/', (req, res) => {
    const { q, city, cleanOnly, fractionalOnly } = req.query;
    let sql = 'SELECT * FROM plots WHERE 1=1';
    const params = [];

    if (q) {
      sql += ' AND (name LIKE ? OR location LIKE ? OR survey_number LIKE ? OR city LIKE ?)';
      const like = `%${String(q).trim()}%`;
      params.push(like, like, like, like);
    }
    if (city && city !== 'ALL') {
      sql += ' AND city = ?';
      params.push(String(city));
    }
    if (cleanOnly === 'true') {
      sql += ' AND is_encumbered = 0';
    }
    if (fractionalOnly === 'true') {
      sql += ' AND is_fractionalized = 1';
    }

    sql += ' ORDER BY id ASC';
    const rows = db.prepare(sql).all(...params);
    res.json({ plots: rows.map((p) => formatPlotRow(db, p)) });
  });

  router.get('/:id', (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.id));
    if (!plot) return res.status(404).json({ error: 'Land parcel not found.' });

    const formatted = formatPlotRow(db, plot);
    const documents = db.prepare('SELECT * FROM documents WHERE plot_id = ? ORDER BY id DESC').all(plot.id);
    const holdings = db
      .prepare('SELECT holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at FROM fractional_holdings WHERE plot_id = ? AND shares > 0 ORDER BY shares DESC')
      .all(plot.id);
    const history = db
      .prepare('SELECT block_number, tx_hash, action_type, actor_wallet, amount_inr, gas_fee_inr, timestamp FROM ledger_blocks WHERE plot_id = ? OR plot_id = ? ORDER BY block_number DESC')
      .all(plot.id, plot.token_id);

    const stampQuoteMale = calculateStampDutyAndTaxes({
      stateCode: plot.state_code,
      considerationInr: plot.market_value_inr,
      circleRateTotalInr: Math.round(plot.area_sqft * plot.circle_rate_inr),
      buyerGender: 'male',
    });
    const stampQuoteFemale = calculateStampDutyAndTaxes({
      stateCode: plot.state_code,
      considerationInr: plot.market_value_inr,
      circleRateTotalInr: Math.round(plot.area_sqft * plot.circle_rate_inr),
      buyerGender: 'female',
    });

    res.json({
      plot: formatted,
      documents,
      holdings,
      history,
      stampQuotes: { male: stampQuoteMale, female: stampQuoteFemale },
    });
  });

  // Admin: Mint new Land Parcel NFT
  router.post('/', requireRole('admin'), (req, res) => {
    const {
      surveyNumber,
      name,
      location,
      city,
      stateCode,
      lat,
      lng,
      polygon,
      areaSqft,
      circleRateInr,
      marketValueInr,
      annualYieldPct = 7.0,
      reraId = '',
      fsi = 2.5,
      roadWidthFt = 60,
      zoneType = 'Commercial',
      ownerWallet,
      ownerName,
      ownerEmail,
      ownerPhone,
      clientTxHash = null,
    } = req.body || {};

    if (!name || !location || !city || !stateCode || isNaN(Number(lat)) || isNaN(Number(lng)) || isNaN(Number(areaSqft))) {
      return res.status(400).json({ error: 'Missing required parcel fields.' });
    }
    if (!ownerWallet || !/^0x[a-fA-F0-9]{40}$/.test(String(ownerWallet))) {
      return res.status(400).json({ error: 'Valid 0x Ethereum/EVM owner wallet address is required.' });
    }
    if (!ownerName || !ownerEmail || !ownerPhone) {
      return res.status(400).json({ error: 'Owner contact details (name, email, phone) are required.' });
    }

    const area = Number(areaSqft);
    const circleRate = Number(circleRateInr) || 12000;
    const marketVal = Number(marketValueInr) || Math.round(area * circleRate * 1.25);

    const maxToken = db.prepare('SELECT COALESCE(MAX(token_id), 100) AS m FROM plots').get().m;
    const nextTokenId = maxToken + 1;
    const cleanSurvey = surveyNumber?.trim() || `SY-${nextTokenId}/${stateCode}-${city.slice(0, 3).toUpperCase()}`;

    const polyArray =
      Array.isArray(polygon) && polygon.length >= 3
        ? polygon
        : [
            [Number((Number(lat) + 0.002).toFixed(6)), Number((Number(lng) - 0.0025).toFixed(6))],
            [Number((Number(lat) + 0.002).toFixed(6)), Number((Number(lng) + 0.0025).toFixed(6))],
            [Number((Number(lat) - 0.002).toFixed(6)), Number((Number(lng) + 0.0025).toFixed(6))],
            [Number((Number(lat) - 0.002).toFixed(6)), Number((Number(lng) - 0.0025).toFixed(6))],
          ];

    const now = new Date().toISOString();
    const block = appendLedgerBlock(db, {
      actionType: 'MINT',
      plotId: nextTokenId,
      actorWallet: req.user.wallet_address,
      amountInr: marketVal,
      payload: { tokenId: nextTokenId, surveyNumber: cleanSurvey, name, city, marketValueInr: marketVal, clientTxHash },
    });

    const effectiveTxHash = clientTxHash || block.txHash;

    const result = db
      .prepare(`
        INSERT INTO plots (
          token_id, survey_number, name, location, city, state_code, lat, lng, polygon_json,
          area_sqft, circle_rate_inr, market_value_inr, annual_yield_pct, rera_id, fsi, road_width_ft,
          zone_type, owner_wallet, owner_name, owner_email, owner_phone, is_encumbered,
          is_fractionalized, total_shares, share_price_inr, tx_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)
      `)
      .run(
        nextTokenId,
        cleanSurvey,
        name.trim(),
        location.trim(),
        city.trim(),
        stateCode.trim().toUpperCase(),
        Number(lat),
        Number(lng),
        JSON.stringify(polyArray),
        area,
        circleRate,
        marketVal,
        Number(annualYieldPct),
        reraId.trim(),
        Number(fsi),
        Number(roadWidthFt),
        zoneType,
        ownerWallet.trim(),
        ownerName.trim(),
        ownerEmail.trim(),
        ownerPhone.trim(),
        effectiveTxHash,
        now
      );

    const plotId = Number(result.lastInsertRowid);

    // Anchor initial Sale Deed document automatically
    const deedText = `REGISTERED SALE DEED | Survey: ${cleanSurvey} | Parcel: ${name.trim()} | Area: ${area} sq.ft | Valuation: INR ${marketVal} | Owner: ${ownerName.trim()} (${ownerWallet.trim()})`;
    const deedHash = documentSha256(deedText);
    const docBlock = appendLedgerBlock(db, {
      actionType: 'DOCUMENT_ANCHOR',
      plotId,
      actorWallet: req.user.wallet_address,
      amountInr: 0,
      payload: { docType: 'Sale Deed & 7/12 Extract', sha256: deedHash },
    });

    db.prepare(`
      INSERT INTO documents (plot_id, doc_type, title, file_name, content_preview, sha256_hash, uploaded_by, verified, tx_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      plotId,
      'Sale Deed & 7/12 Extract',
      `${cleanSurvey} Initial Minted Deed`,
      `${cleanSurvey.replace(/[^a-zA-Z0-9]/g, '_')}_deed.txt`,
      deedText,
      deedHash,
      req.user.full_name,
      docBlock.txHash,
      now
    );

    const created = db.prepare('SELECT * FROM plots WHERE id = ?').get(plotId);
    res.status(201).json({ plot: formatPlotRow(db, created), block });
  });

  // Admin or Legal Verifier: Lock or Clear Encumbrance / Bank Lien / Dispute
  router.patch('/:id/encumbrance', requireRole('admin', 'verifier'), (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.id));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });

    const { isEncumbered, reason = '', authority = '' } = req.body || {};
    const encVal = isEncumbered ? 1 : 0;

    if (encVal === 1 && !String(reason).trim()) {
      return res.status(400).json({ error: 'Please specify the lien/dispute reason when locking a parcel.' });
    }

    db.prepare('UPDATE plots SET is_encumbered = ?, encumbrance_reason = ?, encumbrance_authority = ? WHERE id = ?').run(
      encVal,
      encVal ? String(reason).trim() : null,
      encVal ? String(authority || req.user.full_name).trim() : null,
      plot.id
    );

    const block = appendLedgerBlock(db, {
      actionType: encVal ? 'ENCUMBRANCE_LOCK' : 'ENCUMBRANCE_CLEAR',
      plotId: plot.id,
      actorWallet: req.user.wallet_address,
      amountInr: 0,
      payload: {
        tokenId: plot.token_id,
        surveyNumber: plot.survey_number,
        encumbered: Boolean(encVal),
        reason: encVal ? reason : 'Clearance verified by ' + req.user.full_name,
      },
    });

    const updated = db.prepare('SELECT * FROM plots WHERE id = ?').get(plot.id);
    res.json({ plot: formatPlotRow(db, updated), block });
  });

  // Direct NFT Title Transfer (Enforces Encumbrance Lock & Fractional Guard!)
  router.post('/:id/transfer', requireAuth, (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.id));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });

    // Only Registrar Admin or current owner can transfer
    const isOwner = req.user.wallet_address.toLowerCase() === plot.owner_wallet.toLowerCase();
    if (req.user.role !== 'admin' && !isOwner) {
      return res.status(403).json({ error: 'Only the Registrar Admin or the current parcel owner can transfer this NFT.' });
    }

    if (plot.is_encumbered) {
      return res.status(409).json({
        error: `Smart Contract Transfer Blocked: Active encumbrance (${plot.encumbrance_reason}). Clear lien before transfer.`,
      });
    }
    if (plot.is_fractionalized) {
      return res.status(409).json({
        error: 'Cannot transfer whole NFT title while fractional co-ownership shares are active.',
      });
    }

    const { newOwnerWallet, newOwnerName, newOwnerEmail, newOwnerPhone, considerationInr, buyerGender = 'male', clientTxHash = null } =
      req.body || {};
    if (!newOwnerWallet || !/^0x[a-fA-F0-9]{40}$/.test(String(newOwnerWallet))) {
      return res.status(400).json({ error: 'Valid 0x recipient wallet address is required.' });
    }

    const priceInr = Number(considerationInr) || plot.market_value_inr;
    const duty = calculateStampDutyAndTaxes({
      stateCode: plot.state_code,
      considerationInr: priceInr,
      circleRateTotalInr: Math.round(plot.area_sqft * plot.circle_rate_inr),
      buyerGender,
    });

    const recipientUser = db.prepare('SELECT * FROM users WHERE LOWER(wallet_address) = LOWER(?)').get(String(newOwnerWallet).trim());
    const finalName = newOwnerName?.trim() || recipientUser?.full_name || 'Verified Transferee';
    const finalEmail = newOwnerEmail?.trim() || recipientUser?.email || 'owner@bhoomichain.in';
    const finalPhone = newOwnerPhone?.trim() || recipientUser?.phone || '+91-9800000000';

    const block = appendLedgerBlock(db, {
      actionType: 'TRANSFER',
      plotId: plot.id,
      actorWallet: req.user.wallet_address,
      amountInr: priceInr,
      payload: {
        tokenId: plot.token_id,
        from: plot.owner_wallet,
        to: newOwnerWallet.trim(),
        considerationInr: priceInr,
        stampDutyInr: duty.stampDutyInr,
        registrationFeeInr: duty.registrationFeeInr,
        tdsInr: duty.tdsInr,
        clientTxHash,
      },
    });

    const effectiveTx = clientTxHash || block.txHash;

    db.prepare(`
      UPDATE plots
      SET owner_wallet = ?, owner_name = ?, owner_email = ?, owner_phone = ?, market_value_inr = ?, tx_hash = ?
      WHERE id = ?
    `).run(newOwnerWallet.trim(), finalName, finalEmail, finalPhone, priceInr, effectiveTx, plot.id);

    const updated = db.prepare('SELECT * FROM plots WHERE id = ?').get(plot.id);
    res.json({ plot: formatPlotRow(db, updated), stampDutyBreakdown: duty, block });
  });

  // Anchor a legal document with SHA-256 fingerprint
  router.post('/:id/documents', requireAuth, (req, res) => {
    const plot = db.prepare('SELECT * FROM plots WHERE id = ?').get(Number(req.params.id));
    if (!plot) return res.status(404).json({ error: 'Parcel not found.' });

    const { docType, title, fileName, contentText } = req.body || {};
    if (!docType || !title || !contentText) {
      return res.status(400).json({ error: 'Document type, title, and document content are required.' });
    }

    const sha = documentSha256(contentText);
    const now = new Date().toISOString();
    const block = appendLedgerBlock(db, {
      actionType: 'DOCUMENT_ANCHOR',
      plotId: plot.id,
      actorWallet: req.user.wallet_address,
      amountInr: 0,
      payload: { docType, title, sha256: sha },
    });

    const result = db
      .prepare(`
        INSERT INTO documents (plot_id, doc_type, title, file_name, content_preview, sha256_hash, uploaded_by, verified, tx_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(
        plot.id,
        docType.trim(),
        title.trim(),
        (fileName || `${docType.toLowerCase().replace(/\s+/g, '_')}.txt`).trim(),
        String(contentText).slice(0, 500),
        sha,
        req.user.full_name,
        block.txHash,
        now
      );

    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(result.lastInsertRowid));
    res.status(201).json({ document: doc, block });
  });

  // Verify document integrity against on-chain SHA-256 hash
  router.post('/:id/documents/verify', (req, res) => {
    const plotId = Number(req.params.id);
    const { contentText, sha256Hash } = req.body || {};
    if (!contentText && !sha256Hash) {
      return res.status(400).json({ error: 'Provide document content or a SHA-256 hash to verify.' });
    }

    const computedHash = contentText ? documentSha256(contentText) : String(sha256Hash).trim().toLowerCase().replace(/^0x/, '');
    const match = db
      .prepare('SELECT * FROM documents WHERE plot_id = ? AND LOWER(sha256_hash) = ?')
      .get(plotId, computedHash.toLowerCase());

    res.json({
      verified: Boolean(match),
      computedHash,
      matchedDocument: match || null,
    });
  });

  return router;
}
