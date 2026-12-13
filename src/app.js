import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initDatabase } from './db/database.js';
import { attachAuth } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createPlotsRouter } from './routes/plots.js';
import { createEscrowRouter } from './routes/escrow.js';
import { createFractionalRouter } from './routes/fractional.js';
import { createLedgerRouter } from './routes/ledger.js';
import { createValuationRouter } from './routes/valuation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export function createApp(dbPath = path.join(ROOT_DIR, 'data', 'realestatechain.db')) {
  const db = initDatabase(dbPath);
  const app = express();

  app.use(express.json({ limit: '2mb' }));
  app.use(attachAuth(db));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', currency: 'INR', platform: 'BhoomiChain India (RealEstateChain)' });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/plots', createPlotsRouter(db));
  app.use('/api/escrows', createEscrowRouter(db));
  app.use('/api/fractional', createFractionalRouter(db));
  app.use('/api/ledger', createLedgerRouter(db));
  app.use('/api/valuation', createValuationRouter());

  // Serve modern frontend static assets
  const publicDir = path.join(ROOT_DIR, 'public');
  app.use(express.static(publicDir));

  app.use((err, req, res, next) => {
    console.error('Unhandled API Error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, db };
}
