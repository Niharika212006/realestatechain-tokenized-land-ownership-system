# BhoomiChain India (RealEstateChain v2.0)

**Sovereign Tokenized Land Ownership, Fractional SM-REIT Exchange & Smart Escrow Platform (100% INR ₹)**

RealEstateChain has been re-engineered from a single static HTML prototype into a full-stack, institutional-grade Indian PropTech & Blockchain Land Registry platform powered by **Node.js + Express 5 + SQLite (`node:sqlite`) + SHA-256 Merkle-Chained Ledger + Solidity Smart Contract + Modern Accessible Frontend**.

---

## Standout Features Implemented

1. **100% INR (₹) Native Financial Engine**
   - Every valuation, circle rate, stamp duty, registration fee, TDS, fractional share, rental yield, gas fee, and EMI calculation is denominated strictly in **Indian Rupees (INR ₹)** with Lakhs/Crores (`en-IN`) formatting.
2. **SM-REIT Style Fractional Land Ownership & Passive Yield Desk**
   - Tokenize commercial/high-value Indian parcels into thousands of affordable INR shares (e.g., ₹10,000–₹22,500/token).
   - Investors can buy from or sell back to the Public Fractional Liquidity Pool in real time, track cap-table stakes, and view estimated monthly & annual rental yield in INR.
3. **Trustless Smart Escrow + State-Wise Indian Stamp Duty & Section 194-IA 1% TDS Engine**
   - Supports Maharashtra (including ₹30k registration cap & 1% female rebate), Delhi NCT (4% female rebate), Karnataka, Tamil Nadu, Telangana, West Bengal, Gujarat, and Uttar Pradesh.
   - Automatically flags Ready Reckoner / Circle Rate undervaluation (`Section 56(2)(x)`), computes **1% TDS (`Section 194-IA`)** for properties `>= ₹50,00,000`, locks buyer INR in escrow, and atomically transfers NFT title + releases net seller proceeds upon Legal Verifier EC clearance.
4. **Encumbrance Certificate (EC), Mortgage Lien & Dispute Lock Guard**
   - Bank/Legal Verifiers or Sub-Registrars can lock a parcel with an active bank mortgage lien or court stay. Both direct transfers and escrow deals are blocked at the API/smart-contract level (`409 Conflict`) until formally cleared.
5. **Geospatial Bhu-Naksha Polygon Registry & 4-Point Boundary Drawer**
   - Interactive Leaflet map with Street & Satellite layers, color-coded GeoJSON parcel polygons, and an interactive **4-Point Polygon Drawer** in the Registrar Mint Console.
   - Automatic Indian land unit converter: **Sq. Ft., Sq. Meters, Gaj (Sq. Yards), Guntha, Cents, Grounds, Bigha, and Acres**.
6. **SHA-256 Document Vault, Zero-Tamper Verifier & Printable BhoomiPass e-Property Card**
   - Anchors Sale Deeds, 7/12 Extracts, RERA Certificates, and ECs onto the ledger with SHA-256 fingerprints. Anyone can verify document text against on-chain hashes and print a **BhoomiPass Digital e-Property Card**.
7. **Multi-Factor AI Property Valuation, 5-Year CAGR & INR Home Loan EMI Simulator**
   - Calculates Circle Rate floor, estimated market rate/sq.ft., 5-year appreciation forecast, rental yield, and monthly EMI in INR.
8. **Cryptographic Merkle-Chained Ledger Explorer**
   - Every state change seals a SHA-256 block linked to the previous block hash with a live **Verify Full SHA-256 Chain** integrity audit endpoint (`/api/ledger/verify`).

---

## Project Structure

- `server.js` — Express entry point
- `src/app.js` — Express app factory
- `src/db/database.js` — SQLite (`node:sqlite`) schema & Indian parcel seed data
- `src/services/blockchain.js` — SHA-256 Merkle-chained block engine & integrity verifier
- `src/services/indianRealEstate.js` — State Stamp Duty, 1% TDS, Unit Converter, AI Valuation & EMI engine
- `src/middleware/auth.js` — Scrypt password verification & HMAC-SHA256 bearer auth
- `src/routes/` — Modular REST endpoints (`auth`, `plots`, `escrow`, `fractional`, `ledger`, `valuation`)
- `contracts/RealEstateChainINR.sol` — Solidity ERC-721 + Escrow + Encumbrance + Fractional contract
- `public/` — Modern accessible frontend (`index.html`, `styles.css`, `js/api.js`, `js/map.js`, `js/app.js`)
- `tests/api.test.js` — End-to-end automated API integration tests

---

## Quick Start

```bash
npm install
npm test
npm start
```

Open `http://localhost:3000` in your browser.

### Pre-Seeded Demo Accounts

| Role | Username | Password | Capabilities |
| :--- | :--- | :--- | :--- |
| **Registrar Admin** | `admin` | `adminpass` | Mint parcels, draw map polygons, transfer, settle escrows, manage liens |
| **Legal / Bank Verifier** | `verifier` | `verifypass` | Place/clear bank liens & court stays, verify EC & settle escrows |
| **Citizen / Investor** | `user` | `userpass` | Buy/sell fractional INR shares, initiate & fund escrows, top up INR |
| **Property Owner** | `priya` | `priyapass` | Manage owned parcels, fractionalize assets, initiate transfers |
