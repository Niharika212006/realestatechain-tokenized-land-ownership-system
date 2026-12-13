import crypto from 'node:crypto';

const TOKEN_SECRET = process.env.BHOOMI_TOKEN_SECRET || 'bhoomichain-india-sovereign-ledger-secret-2026';

export function signAuthToken(user) {
  const payload = {
    id: user.id,
    username: user.username,
    role: user.role,
    walletAddress: user.wallet_address,
    exp: Date.now() + 1000 * 60 * 60 * 24, // 24h
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

export function attachAuth(db) {
  return (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    if (!token) {
      req.user = null;
      return next();
    }
    const decoded = verifyAuthToken(token);
    if (!decoded) {
      req.user = null;
      return next();
    }
    const user = db
      .prepare('SELECT id, username, role, full_name, email, phone, wallet_address, inr_balance FROM users WHERE id = ?')
      .get(decoded.id);
    req.user = user || null;
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Access denied. Required role: ${roles.join(' or ')}` });
    }
    next();
  };
}
