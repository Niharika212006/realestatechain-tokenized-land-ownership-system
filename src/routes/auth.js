import express from 'express';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword } from '../db/database.js';
import { signAuthToken, requireAuth } from '../middleware/auth.js';

export function createAuthRouter(db) {
  const router = express.Router();

  router.post('/login', (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim());
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    const token = signAuthToken(user);
    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: user.full_name,
        email: user.email,
        phone: user.phone,
        walletAddress: user.wallet_address,
        inrBalance: user.inr_balance,
      },
    });
  });

  router.post('/register', (req, res) => {
    const { username, password, fullName, email, phone } = req.body || {};
    if (!username || !password || !fullName || !email || !phone) {
      return res.status(400).json({ error: 'All registration fields are required.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    const cleanUser = String(username).trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUser);
    if (existing) {
      return res.status(409).json({ error: 'Username is already taken.' });
    }

    const walletAddress = '0x' + crypto.randomBytes(20).toString('hex');
    const now = new Date().toISOString();
    const starterBalanceInr = 10000000; // ₹1,00,00,000 (₹1 Cr starter INR wallet)

    const result = db
      .prepare(`
        INSERT INTO users (username, password_hash, role, full_name, email, phone, wallet_address, inr_balance, created_at)
        VALUES (?, ?, 'user', ?, ?, ?, ?, ?, ?)
      `)
      .run(cleanUser, hashPassword(String(password)), fullName.trim(), email.trim(), phone.trim(), walletAddress, starterBalanceInr, now);

    const created = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(result.lastInsertRowid));
    const token = signAuthToken(created);

    res.status(201).json({
      token,
      user: {
        id: created.id,
        username: created.username,
        role: created.role,
        fullName: created.full_name,
        email: created.email,
        phone: created.phone,
        walletAddress: created.wallet_address,
        inrBalance: created.inr_balance,
      },
    });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({
      user: {
        id: req.user.id,
        username: req.user.username,
        role: req.user.role,
        fullName: req.user.full_name,
        email: req.user.email,
        phone: req.user.phone,
        walletAddress: req.user.wallet_address,
        inrBalance: req.user.inr_balance,
      },
    });
  });

  router.post('/wallet/topup', requireAuth, (req, res) => {
    const amountInr = Number(req.body?.amountInr);
    if (!Number.isFinite(amountInr) || amountInr < 1000 || amountInr > 500000000) {
      return res.status(400).json({ error: 'Top-up amount must be between ₹1,000 and ₹50,00,00,000.' });
    }
    db.prepare('UPDATE users SET inr_balance = inr_balance + ? WHERE id = ?').run(amountInr, req.user.id);
    const updated = db.prepare('SELECT inr_balance FROM users WHERE id = ?').get(req.user.id);
    res.json({ inrBalance: updated.inr_balance });
  });

  return router;
}
