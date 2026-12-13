import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { appendLedgerBlock, documentSha256 } from '../services/blockchain.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

/**
 * Initializes the SQLite database, creates schema if missing,
 * and seeds realistic Indian tokenized land parcels & ledger genesis if empty.
 */
export function initDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'verifier', 'user')),
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      wallet_address TEXT UNIQUE NOT NULL,
      inr_balance REAL NOT NULL DEFAULT 15000000,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_id INTEGER UNIQUE NOT NULL,
      survey_number TEXT NOT NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      city TEXT NOT NULL,
      state_code TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      polygon_json TEXT NOT NULL,
      area_sqft REAL NOT NULL,
      circle_rate_inr REAL NOT NULL,
      market_value_inr REAL NOT NULL,
      annual_yield_pct REAL NOT NULL DEFAULT 6.5,
      rera_id TEXT,
      fsi REAL NOT NULL DEFAULT 2.5,
      road_width_ft INTEGER NOT NULL DEFAULT 60,
      zone_type TEXT NOT NULL DEFAULT 'Commercial',
      owner_wallet TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      owner_email TEXT NOT NULL,
      owner_phone TEXT NOT NULL,
      is_encumbered INTEGER NOT NULL DEFAULT 0,
      encumbrance_reason TEXT,
      encumbrance_authority TEXT,
      is_fractionalized INTEGER NOT NULL DEFAULT 0,
      total_shares INTEGER NOT NULL DEFAULT 0,
      share_price_inr REAL NOT NULL DEFAULT 0,
      tx_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fractional_holdings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plot_id INTEGER NOT NULL,
      holder_wallet TEXT NOT NULL,
      holder_name TEXT NOT NULL,
      shares INTEGER NOT NULL,
      avg_buy_price_inr REAL NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(plot_id, holder_wallet),
      FOREIGN KEY(plot_id) REFERENCES plots(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS escrows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plot_id INTEGER NOT NULL,
      seller_wallet TEXT NOT NULL,
      buyer_wallet TEXT NOT NULL,
      buyer_name TEXT NOT NULL,
      buyer_gender TEXT NOT NULL DEFAULT 'male',
      agreed_price_inr REAL NOT NULL,
      stamp_duty_inr REAL NOT NULL,
      registration_fee_inr REAL NOT NULL,
      tds_inr REAL NOT NULL,
      total_payable_inr REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('INITIATED', 'FUNDED', 'VERIFIED', 'SETTLED', 'CANCELLED')),
      ec_verified_by TEXT,
      tx_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(plot_id) REFERENCES plots(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plot_id INTEGER NOT NULL,
      doc_type TEXT NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      content_preview TEXT NOT NULL,
      sha256_hash TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 1,
      tx_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(plot_id) REFERENCES plots(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ledger_blocks (
      block_number INTEGER PRIMARY KEY,
      tx_hash TEXT UNIQUE NOT NULL,
      previous_hash TEXT NOT NULL,
      merkle_root TEXT NOT NULL,
      block_hash TEXT UNIQUE NOT NULL,
      action_type TEXT NOT NULL,
      plot_id INTEGER,
      actor_wallet TEXT NOT NULL,
      amount_inr REAL NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      gas_used INTEGER NOT NULL,
      gas_fee_inr REAL NOT NULL,
      timestamp TEXT NOT NULL
    );
  `);

  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    seedInitialData(db);
  }

  return db;
}

function makeParcelPolygon(lat, lng, dLat = 0.0022, dLng = 0.0028) {
  return JSON.stringify([
    [Number((lat + dLat).toFixed(6)), Number((lng - dLng).toFixed(6))],
    [Number((lat + dLat).toFixed(6)), Number((lng + dLng).toFixed(6))],
    [Number((lat - dLat).toFixed(6)), Number((lng + dLng).toFixed(6))],
    [Number((lat - dLat).toFixed(6)), Number((lng - dLng).toFixed(6))],
  ]);
}

function seedInitialData(db) {
  const now = new Date().toISOString();

  const insertUser = db.prepare(`
    INSERT INTO users (username, password_hash, role, full_name, email, phone, wallet_address, inr_balance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertUser.run(
    'admin',
    hashPassword('adminpass'),
    'admin',
    'Sub-Registrar Vikramaditya Rao',
    'registrar@bhoomichain.in',
    '+91-9820011223',
    '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1',
    50000000,
    now
  );
  insertUser.run(
    'verifier',
    hashPassword('verifypass'),
    'verifier',
    'Adv. Meenakshi Deshmukh (EC & Bank Verifier)',
    'verifier@bhoomichain.in',
    '+91-9845022334',
    '0xFFcf8FDEE72ac11b5c542428B35EEF5769C409f0',
    20000000,
    now
  );
  insertUser.run(
    'user',
    hashPassword('userpass'),
    'user',
    'Aarav Mehta',
    'aarav.mehta@investor.in',
    '+91-9811133445',
    '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b',
    15000000,
    now
  );
  insertUser.run(
    'priya',
    hashPassword('priyapass'),
    'user',
    'Priya Sharma',
    'priya.sharma@investor.in',
    '+91-9876543211',
    '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d',
    25000000,
    now
  );

  // Genesis block
  appendLedgerBlock(db, {
    actionType: 'GENESIS',
    plotId: null,
    actorWallet: '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1',
    amountInr: 0,
    payload: {
      network: 'BhoomiChain India Sovereign EVM-L2',
      currency: 'INR',
      contractAddress: '0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb4',
    },
  });

  const seedPlots = [
    {
      tokenId: 101,
      surveyNumber: 'CTS-1842/MH-MUM',
      name: 'Nariman Point Seafront Tower Plot',
      location: 'Nariman Point, Marine Drive, Mumbai',
      city: 'Mumbai',
      stateCode: 'MH',
      lat: 18.9256,
      lng: 72.8242,
      areaSqft: 5000,
      circleRateInr: 36000,
      marketValueInr: 225000000, // ₹22.50 Cr
      annualYieldPct: 8.4,
      reraId: 'P51900048210',
      fsi: 4.0,
      roadWidthFt: 100,
      zoneType: 'Commercial Grade-A',
      ownerWallet: '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d',
      ownerName: 'Priya Sharma',
      ownerEmail: 'priya.sharma@investor.in',
      ownerPhone: '+91-9876543211',
      isEncumbered: 0,
      encumbranceReason: null,
      encumbranceAuthority: null,
      isFractionalized: 1,
      totalShares: 10000,
      sharePriceInr: 22500,
    },
    {
      tokenId: 102,
      surveyNumber: 'KH-442/DL-CP',
      name: 'Connaught Place Outer Circle Block',
      location: 'Connaught Place, Central Delhi, New Delhi',
      city: 'New Delhi',
      stateCode: 'DL',
      lat: 28.6315,
      lng: 77.2167,
      areaSqft: 3200,
      circleRateInr: 42000,
      marketValueInr: 168000000, // ₹16.80 Cr
      annualYieldPct: 7.2,
      reraId: 'DLRERA2025P0014',
      fsi: 3.5,
      roadWidthFt: 80,
      zoneType: 'Mixed Retail',
      ownerWallet: '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d',
      ownerName: 'Priya Sharma',
      ownerEmail: 'priya.sharma@investor.in',
      ownerPhone: '+91-9876543211',
      isEncumbered: 0,
      encumbranceReason: null,
      encumbranceAuthority: null,
      isFractionalized: 0,
      totalShares: 0,
      sharePriceInr: 0,
    },
    {
      tokenId: 103,
      surveyNumber: 'SY-918/KA-BLR',
      name: 'Indiranagar 100ft Road Tech Parcel',
      location: 'Indiranagar 100 Feet Road, Bengaluru',
      city: 'Bengaluru',
      stateCode: 'KA',
      lat: 12.9784,
      lng: 77.6408,
      areaSqft: 4500,
      circleRateInr: 16500,
      marketValueInr: 94500000, // ₹9.45 Cr
      annualYieldPct: 9.1,
      reraId: 'PRM/KA/RERA/1251/446',
      fsi: 3.25,
      roadWidthFt: 100,
      zoneType: 'IT / Commercial',
      ownerWallet: '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b',
      ownerName: 'Aarav Mehta',
      ownerEmail: 'aarav.mehta@investor.in',
      ownerPhone: '+91-9811133445',
      isEncumbered: 0,
      encumbranceReason: null,
      encumbranceAuthority: null,
      isFractionalized: 1,
      totalShares: 9450,
      sharePriceInr: 10000,
    },
    {
      tokenId: 104,
      surveyNumber: 'TS-309/TN-CHE',
      name: 'Anna Salai Metro Corridor Parcel',
      location: 'Anna Salai (Mount Road), Chennai',
      city: 'Chennai',
      stateCode: 'TN',
      lat: 13.0604,
      lng: 80.2496,
      areaSqft: 4200,
      circleRateInr: 14000,
      marketValueInr: 71400000, // ₹7.14 Cr
      annualYieldPct: 6.8,
      reraId: 'TN/29/Building/0198/2025',
      fsi: 2.75,
      roadWidthFt: 80,
      zoneType: 'Commercial',
      ownerWallet: '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d',
      ownerName: 'Priya Sharma',
      ownerEmail: 'priya.sharma@investor.in',
      ownerPhone: '+91-9876543211',
      isEncumbered: 1,
      encumbranceReason: 'Active SBI Project Finance Mortgage Lien (₹3.20 Cr) — Transfer Locked',
      encumbranceAuthority: 'State Bank of India (CERSAI Ref #IN-88412)',
      isFractionalized: 0,
      totalShares: 0,
      sharePriceInr: 0,
    },
    {
      tokenId: 105,
      surveyNumber: 'LR-771/WB-KOL',
      name: 'Park Street Heritage Estate',
      location: 'Park Street, Mullick Bazar, Kolkata',
      city: 'Kolkata',
      stateCode: 'WB',
      lat: 22.5535,
      lng: 88.3532,
      areaSqft: 3600,
      circleRateInr: 12000,
      marketValueInr: 54000000, // ₹5.40 Cr
      annualYieldPct: 6.4,
      reraId: 'WBRERA/P/KOL/2025/000912',
      fsi: 2.5,
      roadWidthFt: 60,
      zoneType: 'Residential + Retail',
      ownerWallet: '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b',
      ownerName: 'Aarav Mehta',
      ownerEmail: 'aarav.mehta@investor.in',
      ownerPhone: '+91-9811133445',
      isEncumbered: 0,
      encumbranceReason: null,
      encumbranceAuthority: null,
      isFractionalized: 0,
      totalShares: 0,
      sharePriceInr: 0,
    },
    {
      tokenId: 106,
      surveyNumber: 'SY-204/TG-HYD',
      name: 'HITEC City Financial District Hub',
      location: 'Madhapur, HITEC City, Hyderabad',
      city: 'Hyderabad',
      stateCode: 'TG',
      lat: 17.4435,
      lng: 78.3772,
      areaSqft: 6000,
      circleRateInr: 13500,
      marketValueInr: 108000000, // ₹10.80 Cr
      annualYieldPct: 9.6,
      reraId: 'P02400006712',
      fsi: 4.5,
      roadWidthFt: 120,
      zoneType: 'SEZ / Fintech Hub',
      ownerWallet: '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d',
      ownerName: 'Priya Sharma',
      ownerEmail: 'priya.sharma@investor.in',
      ownerPhone: '+91-9876543211',
      isEncumbered: 0,
      encumbranceReason: null,
      encumbranceAuthority: null,
      isFractionalized: 1,
      totalShares: 10800,
      sharePriceInr: 10000,
    },
  ];

  const insertPlot = db.prepare(`
    INSERT INTO plots (
      token_id, survey_number, name, location, city, state_code, lat, lng, polygon_json,
      area_sqft, circle_rate_inr, market_value_inr, annual_yield_pct, rera_id, fsi, road_width_ft,
      zone_type, owner_wallet, owner_name, owner_email, owner_phone, is_encumbered,
      encumbrance_reason, encumbrance_authority, is_fractionalized, total_shares, share_price_inr,
      tx_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertHolding = db.prepare(`
    INSERT INTO fractional_holdings (plot_id, holder_wallet, holder_name, shares, avg_buy_price_inr, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const insertDoc = db.prepare(`
    INSERT INTO documents (plot_id, doc_type, title, file_name, content_preview, sha256_hash, uploaded_by, verified, tx_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const p of seedPlots) {
    const mintBlock = appendLedgerBlock(db, {
      actionType: 'MINT',
      plotId: p.tokenId,
      actorWallet: p.ownerWallet,
      amountInr: p.marketValueInr,
      payload: {
        tokenId: p.tokenId,
        surveyNumber: p.surveyNumber,
        name: p.name,
        city: p.city,
        marketValueInr: p.marketValueInr,
      },
    });

    const result = insertPlot.run(
      p.tokenId,
      p.surveyNumber,
      p.name,
      p.location,
      p.city,
      p.stateCode,
      p.lat,
      p.lng,
      makeParcelPolygon(p.lat, p.lng),
      p.areaSqft,
      p.circleRateInr,
      p.marketValueInr,
      p.annualYieldPct,
      p.reraId,
      p.fsi,
      p.roadWidthFt,
      p.zoneType,
      p.ownerWallet,
      p.ownerName,
      p.ownerEmail,
      p.ownerPhone,
      p.isEncumbered,
      p.encumbranceReason,
      p.encumbranceAuthority,
      p.isFractionalized,
      p.totalShares,
      p.sharePriceInr,
      mintBlock.txHash,
      now
    );

    const plotId = Number(result.lastInsertRowid);

    // Seed verifiable legal documents with real SHA-256 hashes
    const deedText = `REGISTERED SALE DEED | Survey: ${p.surveyNumber} | Parcel: ${p.name} | Area: ${p.areaSqft} sq.ft | Valuation: INR ${p.marketValueInr} | Owner: ${p.ownerName} (${p.ownerWallet})`;
    const deedHash = documentSha256(deedText);
    const docBlock = appendLedgerBlock(db, {
      actionType: 'DOCUMENT_ANCHOR',
      plotId,
      actorWallet: '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1',
      amountInr: 0,
      payload: { docType: 'Sale Deed & 7/12 Extract', sha256: deedHash },
    });

    insertDoc.run(
      plotId,
      'Sale Deed & 7/12 Extract',
      `${p.surveyNumber} Verified Title Deed`,
      `${p.surveyNumber.replace(/[^a-zA-Z0-9]/g, '_')}_deed.txt`,
      deedText,
      deedHash,
      'Sub-Registrar Vikramaditya Rao',
      1,
      docBlock.txHash,
      now
    );

    if (p.isEncumbered) {
      appendLedgerBlock(db, {
        actionType: 'ENCUMBRANCE_LOCK',
        plotId,
        actorWallet: '0xFFcf8FDEE72ac11b5c542428B35EEF5769C409f0',
        amountInr: 32000000,
        payload: { reason: p.encumbranceReason, authority: p.encumbranceAuthority },
      });
    }

    if (p.isFractionalized) {
      const fracBlock = appendLedgerBlock(db, {
        actionType: 'FRACTIONALIZE',
        plotId,
        actorWallet: p.ownerWallet,
        amountInr: p.marketValueInr,
        payload: { totalShares: p.totalShares, sharePriceInr: p.sharePriceInr },
      });

      // Split initial shares: 65% sponsor/owner, 15% Aarav Mehta, 20% Open Treasury Pool
      const ownerShares = Math.floor(p.totalShares * 0.65);
      const aaravShares = Math.floor(p.totalShares * 0.15);
      const poolShares = p.totalShares - ownerShares - aaravShares;

      insertHolding.run(plotId, p.ownerWallet, p.ownerName, ownerShares, p.sharePriceInr, now);
      if (p.ownerWallet !== '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b') {
        insertHolding.run(plotId, '0x22d491Bde2303f2f43325b2108D26f1eAbA1e32b', 'Aarav Mehta', aaravShares, p.sharePriceInr, now);
      } else {
        insertHolding.run(plotId, '0xE11BA2b4D45Eaed5996Cd0823791E0C93114882d', 'Priya Sharma', aaravShares, p.sharePriceInr, now);
      }
      insertHolding.run(plotId, '0x000000000000000000000000000000000000POOL', 'Public Fractional Pool (Available)', poolShares, p.sharePriceInr, now);

      void fracBlock;
    }
  }
}
