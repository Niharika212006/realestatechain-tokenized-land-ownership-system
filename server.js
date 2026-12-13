import { createApp } from './src/app.js';

const PORT = Number(process.env.PORT) || 3000;
const { app } = createApp();

app.listen(PORT, () => {
  console.log(`\n🏛️  BhoomiChain India (RealEstateChain INR) running at http://localhost:${PORT}`);
  console.log(`   • Currency Standard: INR (₹)`);
  console.log(`   • Demo Accounts: admin/adminpass | verifier/verifypass | user/userpass | priya/priyapass\n`);
});
