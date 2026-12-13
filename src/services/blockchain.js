import crypto from 'node:crypto';

/**
 * Computes a SHA-256 hex string prefixed with 0x.
 */
export function sha256Hex(input) {
  return '0x' + crypto.createHash('sha256').update(String(input)).digest('hex');
}

/**
 * Computes raw SHA-256 hex string (without 0x) for document fingerprinting.
 */
export function documentSha256(content) {
  return crypto.createHash('sha256').update(String(content)).digest('hex');
}

/**
 * Appends a cryptographically chained block to the SQLite ledger.
 * Every block links to the previous block's hash and seals a deterministic Merkle root.
 */
export function appendLedgerBlock(db, { actionType, plotId = null, actorWallet, amountInr = 0, payload = {} }) {
  const latest = db.prepare('SELECT block_number, block_hash FROM ledger_blocks ORDER BY block_number DESC LIMIT 1').get();
  const blockNumber = latest ? latest.block_number + 1 : 0;
  const previousHash = latest ? latest.block_hash : '0x' + '0'.repeat(64);
  const timestamp = new Date().toISOString();
  const payloadJson = JSON.stringify(payload);

  const txNonce = crypto.randomBytes(8).toString('hex');
  const txHash = sha256Hex(`${blockNumber}|${actionType}|${actorWallet}|${amountInr}|${timestamp}|${txNonce}|${payloadJson}`);
  const merkleRoot = sha256Hex(`${txHash}|${actionType}|${plotId ?? 'SYSTEM'}|${amountInr}`);
  const blockHash = sha256Hex(`${blockNumber}|${previousHash}|${merkleRoot}|${txHash}|${timestamp}|${payloadJson}`);

  // Realistic Polygon-like Layer-2 gas metrics expressed in INR
  const gasMap = {
    GENESIS: 21000,
    MINT: 148500,
    TRANSFER: 94200,
    ENCUMBRANCE_LOCK: 62400,
    ENCUMBRANCE_CLEAR: 58900,
    FRACTIONALIZE: 185000,
    FRACTIONAL_TRADE: 78400,
    ESCROW_INIT: 112000,
    ESCROW_FUND: 65000,
    ESCROW_SETTLE: 142000,
    DOCUMENT_ANCHOR: 54200,
  };
  const gasUsed = gasMap[actionType] || 65000;
  const gasFeeInr = Number(((gasUsed * 0.000025)).toFixed(2)); // ~₹1.35 - ₹4.63 per tx

  db.prepare(`
    INSERT INTO ledger_blocks (
      block_number, tx_hash, previous_hash, merkle_root, block_hash,
      action_type, plot_id, actor_wallet, amount_inr, payload_json,
      gas_used, gas_fee_inr, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    blockNumber,
    txHash,
    previousHash,
    merkleRoot,
    blockHash,
    actionType,
    plotId,
    actorWallet,
    amountInr,
    payloadJson,
    gasUsed,
    gasFeeInr,
    timestamp
  );

  return {
    blockNumber,
    txHash,
    previousHash,
    merkleRoot,
    blockHash,
    actionType,
    plotId,
    actorWallet,
    amountInr,
    gasUsed,
    gasFeeInr,
    timestamp,
  };
}

/**
 * Walks the entire blockchain ledger from Genesis to tip,
 * recomputing every Merkle root and Block Hash to prove zero tampering.
 */
export function verifyChainIntegrity(db) {
  const blocks = db.prepare('SELECT * FROM ledger_blocks ORDER BY block_number ASC').all();
  if (blocks.length === 0) {
    return { valid: true, totalBlocks: 0, checkedBlocks: 0, brokenAtBlock: null, latestBlockHash: null };
  }

  let expectedPrev = '0x' + '0'.repeat(64);
  for (const block of blocks) {
    if (block.previous_hash !== expectedPrev) {
      return {
        valid: false,
        totalBlocks: blocks.length,
        checkedBlocks: block.block_number,
        brokenAtBlock: block.block_number,
        reason: 'Previous block hash mismatch',
        latestBlockHash: blocks[blocks.length - 1].block_hash,
      };
    }

    const expectedMerkle = sha256Hex(`${block.tx_hash}|${block.action_type}|${block.plot_id ?? 'SYSTEM'}|${block.amount_inr}`);
    if (block.merkle_root !== expectedMerkle) {
      return {
        valid: false,
        totalBlocks: blocks.length,
        checkedBlocks: block.block_number,
        brokenAtBlock: block.block_number,
        reason: 'Merkle root mismatch',
        latestBlockHash: blocks[blocks.length - 1].block_hash,
      };
    }

    const expectedBlockHash = sha256Hex(
      `${block.block_number}|${block.previous_hash}|${block.merkle_root}|${block.tx_hash}|${block.timestamp}|${block.payload_json}`
    );
    if (block.block_hash !== expectedBlockHash) {
      return {
        valid: false,
        totalBlocks: blocks.length,
        checkedBlocks: block.block_number,
        brokenAtBlock: block.block_number,
        reason: 'Block hash integrity mismatch',
        latestBlockHash: blocks[blocks.length - 1].block_hash,
      };
    }

    expectedPrev = block.block_hash;
  }

  return {
    valid: true,
    totalBlocks: blocks.length,
    checkedBlocks: blocks.length,
    brokenAtBlock: null,
    latestBlockHash: blocks[blocks.length - 1].block_hash,
  };
}
