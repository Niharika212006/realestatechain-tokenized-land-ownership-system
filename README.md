# RealEstateChain — Land Ownership UI Prototype

A single-file HTML prototype exploring land records and ownership transfers through a map-based interface. The repository currently contains `realestate_fixed (3).html`, which loads Leaflet and Web3.js from CDNs and includes a MetaMask connection path plus a simulated/mock mode.

> **Prototype status:** The configured contract address is explicitly marked as a mock address and no contract deployment is provided. Mock mode simulates blockchain interactions; this repository does not demonstrate a working, deployed land registry or production-ready ownership system.

## Concept

The project explores how a map-oriented interface could present sample land records and ownership transfers. Its current implementation is a browser-only prototype with hard-coded sample data and UI login; there is no backend service or persistent database.

## Implemented in the prototype

- Static HTML interface with admin/user views and sample plot information.
- Leaflet map visualization.
- Optional MetaMask connection code using Web3.js.
- Mock mode for simulated minting and transfer flows.
- Frontend calls for mint/transfer against the configured contract interface when a wallet is connected; a deployed contract and verified network are not included.

The presence of Web3.js or an ABI in this prototype is not evidence that a smart contract is deployed or that ownership data is legally authoritative.

## Technology

HTML · CSS · JavaScript · Leaflet · Web3.js · MetaMask (optional)

## Architecture

```mermaid
flowchart LR
    Browser[Single HTML page]
    Browser --> Leaflet[Leaflet CDN map]
    Browser --> Web3[Web3.js CDN]
    Web3 --> MetaMask[Optional MetaMask wallet]
    Browser --> Mock[In-memory sample data and simulated mode]
```

There is no backend or database in the repository. Sample records and mock state are managed by client-side JavaScript.

## Run locally

Prerequisites: a modern browser. MetaMask is optional; mock mode is available in the prototype.

```bash
git clone https://github.com/Niharika212006/realestatechain-tokenized-land-ownership-system.git
cd realestatechain-tokenized-land-ownership-system
python -m http.server 8000
```

Open `http://localhost:8000/realestate_fixed%20(3).html`. The page loads Leaflet and Web3.js from public CDNs, so those resources require network access. Wallet-based interactions depend on a configured, deployed contract; the repository currently provides no deployed contract address or deployment instructions.

## Testing and screenshots

No automated tests or screenshots are included in the repository.

## Security and known limitations

- This is a demonstration only. Do not use it to record or verify legal land ownership.
- The configured contract address is a placeholder/mock value; the repository has no contract source, deployment configuration or verified network setup.
- Login and sample record data are implemented in client-side code. They are not authentication or secure data storage and must not be used with real user information.
- Mock-mode transaction history and ownership state are not persisted by a backend.
- The page includes hard-coded demo account and contact data. Review and replace/remove any real credentials or personal information before using or sharing the prototype further.
- No automated tests or license file are present in the repository.

## Achievement

The project was presented at the Innovergence XXV 24-hour hackathon; the repository owner reports a 5th-place finalist result.

## Maintainer

Repository maintained by [Niharika212006](https://github.com/Niharika212006).
