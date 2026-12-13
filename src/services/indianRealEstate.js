/**
 * Indian Real Estate Legal, Stamp Duty, TDS & AI Valuation Engine (Strictly INR)
 */

export const STATE_DUTY_RATES = {
  MH: { name: 'Maharashtra', maleStampPct: 6.0, femaleStampPct: 5.0, registrationPct: 1.0, registrationCapInr: 30000 },
  DL: { name: 'Delhi NCT', maleStampPct: 6.0, femaleStampPct: 4.0, registrationPct: 1.0, registrationCapInr: null },
  KA: { name: 'Karnataka', maleStampPct: 5.0, femaleStampPct: 5.0, registrationPct: 1.0, registrationCapInr: null },
  TN: { name: 'Tamil Nadu', maleStampPct: 7.0, femaleStampPct: 7.0, registrationPct: 2.0, registrationCapInr: null },
  WB: { name: 'West Bengal', maleStampPct: 6.0, femaleStampPct: 6.0, registrationPct: 1.0, registrationCapInr: null },
  TG: { name: 'Telangana', maleStampPct: 4.0, femaleStampPct: 4.0, registrationPct: 0.5, registrationCapInr: null },
  GJ: { name: 'Gujarat', maleStampPct: 4.9, femaleStampPct: 3.9, registrationPct: 1.0, registrationCapInr: null },
  UP: { name: 'Uttar Pradesh', maleStampPct: 7.0, femaleStampPct: 6.0, registrationPct: 1.0, registrationCapInr: null },
};

export const CITY_BASE_RATES_INR = {
  Mumbai: { circleRatePerSqft: 36000, marketMultiplier: 1.25, growthCagrPct: 8.8 },
  'New Delhi': { circleRatePerSqft: 42000, marketMultiplier: 1.25, growthCagrPct: 7.9 },
  Bengaluru: { circleRatePerSqft: 16500, marketMultiplier: 1.28, growthCagrPct: 10.4 },
  Hyderabad: { circleRatePerSqft: 13500, marketMultiplier: 1.32, growthCagrPct: 11.2 },
  Chennai: { circleRatePerSqft: 14000, marketMultiplier: 1.21, growthCagrPct: 8.1 },
  Kolkata: { circleRatePerSqft: 12000, marketMultiplier: 1.25, growthCagrPct: 7.4 },
  Pune: { circleRatePerSqft: 14500, marketMultiplier: 1.24, growthCagrPct: 9.5 },
  Ahmedabad: { circleRatePerSqft: 11000, marketMultiplier: 1.22, growthCagrPct: 9.1 },
};

export function formatINR(amount) {
  return '₹' + Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/**
 * Computes Indian Stamp Duty, Registration Fee, Section 194-IA TDS (1% >= ₹50 Lakhs),
 * and Ready Reckoner / Circle Rate compliance.
 */
export function calculateStampDutyAndTaxes({
  stateCode = 'MH',
  considerationInr,
  circleRateTotalInr = 0,
  buyerGender = 'male',
}) {
  const rule = STATE_DUTY_RATES[stateCode] || STATE_DUTY_RATES.MH;
  const taxableValueInr = Math.max(Number(considerationInr) || 0, Number(circleRateTotalInr) || 0);
  const stampPct = buyerGender === 'female' ? rule.femaleStampPct : rule.maleStampPct;
  const stampDutyInr = Math.round((taxableValueInr * stampPct) / 100);

  let registrationFeeInr = Math.round((taxableValueInr * rule.registrationPct) / 100);
  if (rule.registrationCapInr && registrationFeeInr > rule.registrationCapInr) {
    registrationFeeInr = rule.registrationCapInr;
  }

  // Section 194-IA Income Tax Act: 1% TDS applicable when property value >= ₹50,00,000
  const tdsApplicable = Number(considerationInr) >= 5000000;
  const tdsInr = tdsApplicable ? Math.round(Number(considerationInr) * 0.01) : 0;

  const isBelowCircleRate = circleRateTotalInr > 0 && Number(considerationInr) < circleRateTotalInr;

  return {
    stateCode,
    stateName: rule.name,
    buyerGender,
    considerationInr: Number(considerationInr),
    circleRateTotalInr: Number(circleRateTotalInr),
    taxableValueInr,
    stampDutyRatePct: stampPct,
    stampDutyInr,
    registrationRatePct: rule.registrationPct,
    registrationFeeInr,
    tdsApplicable,
    tdsInr,
    isBelowCircleRate,
    totalGovernmentChargesInr: stampDutyInr + registrationFeeInr + tdsInr,
    totalPayableInr: Number(considerationInr) + stampDutyInr + registrationFeeInr,
  };
}

/**
 * Converts sq. ft. into traditional Indian land measurement units.
 */
export function convertLandUnits(areaSqFt) {
  const sqft = Number(areaSqFt) || 0;
  return {
    sqFt: Number(sqft.toFixed(2)),
    sqMeters: Number((sqft * 0.092903).toFixed(2)),
    sqYardsGaj: Number((sqft / 9).toFixed(2)),
    guntha: Number((sqft / 1089).toFixed(4)),
    cent: Number((sqft / 435.6).toFixed(4)),
    ground: Number((sqft / 2400).toFixed(4)),
    bighaStandard: Number((sqft / 27000).toFixed(4)),
    acres: Number((sqft / 43560).toFixed(4)),
  };
}

/**
 * Multi-factor Indian AI Property Valuation + 5-Year CAGR & Home Loan EMI Simulator (INR).
 */
export function evaluateIndianProperty({
  city = 'Mumbai',
  areaSqFt,
  locationFactor = 7,
  roadWidthFt = 60,
  fsi = 2.5,
  zoneType = 'Commercial Grade-A',
  metroProximity = true,
  reraApproved = true,
  cornerPlot = false,
  loanPercent = 75,
  interestRatePct = 8.5,
  tenureYears = 15,
}) {
  const area = Number(areaSqFt) || 0;
  const locFactor = Math.min(10, Math.max(1, Number(locationFactor) || 5));
  const cityInfo = CITY_BASE_RATES_INR[city] || { circleRatePerSqft: 12000, marketMultiplier: 1.22, growthCagrPct: 8.5 };

  const zoneMultiplierMap = {
    'Commercial Grade-A': 1.22,
    'SEZ / Fintech Hub': 1.2,
    'IT / Commercial': 1.15,
    'Mixed Retail': 1.12,
    'Residential + Retail': 1.05,
    Residential: 1.0,
    Agricultural: 0.45,
  };
  const zoneMult = zoneMultiplierMap[zoneType] || 1.0;

  const localityScale = 0.72 + locFactor * 0.068; // 0.788 to 1.40
  const roadBonus = roadWidthFt >= 100 ? 1.12 : roadWidthFt >= 60 ? 1.05 : 0.96;
  const fsiBonus = 1 + Math.max(0, Number(fsi) - 1.5) * 0.06;
  const infraBonus = (metroProximity ? 1.07 : 1.0) * (reraApproved ? 1.05 : 0.92) * (cornerPlot ? 1.06 : 1.0);

  const circleTotalInr = Math.round(area * cityInfo.circleRatePerSqft);
  const estimatedRatePerSqftInr = Math.round(
    cityInfo.circleRatePerSqft * cityInfo.marketMultiplier * zoneMult * localityScale * roadBonus * fsiBonus * infraBonus
  );
  const estimatedMarketValueInr = Math.round(area * estimatedRatePerSqftInr);

  // 5-year projection
  const cagr = cityInfo.growthCagrPct + (metroProximity ? 0.9 : 0) + (reraApproved ? 0.4 : -0.5);
  const projected5YrValueInr = Math.round(estimatedMarketValueInr * Math.pow(1 + cagr / 100, 5));

  // Rental yield & EMI in INR
  const annualYieldPct = Number((zoneType.includes('Commercial') || zoneType.includes('IT') || zoneType.includes('SEZ') ? 8.2 : 4.2).toFixed(2));
  const estimatedMonthlyRentInr = Math.round((estimatedMarketValueInr * (annualYieldPct / 100)) / 12);

  const loanPrincipalInr = Math.round(estimatedMarketValueInr * (Number(loanPercent) / 100));
  const monthlyRate = Number(interestRatePct) / 12 / 100;
  const months = Number(tenureYears) * 12;
  const emiInr =
    monthlyRate > 0 && months > 0
      ? Math.round((loanPrincipalInr * monthlyRate * Math.pow(1 + monthlyRate, months)) / (Math.pow(1 + monthlyRate, months) - 1))
      : 0;

  return {
    currency: 'INR',
    city,
    areaSqFt: area,
    unitConversions: convertLandUnits(area),
    circleRatePerSqftInr: cityInfo.circleRatePerSqft,
    circleValueTotalInr: circleTotalInr,
    estimatedRatePerSqftInr,
    estimatedMarketValueInr,
    projected5YrValueInr,
    projectedCagrPct: Number(cagr.toFixed(2)),
    annualYieldPct,
    estimatedMonthlyRentInr,
    loanSimulation: {
      loanPercent: Number(loanPercent),
      loanPrincipalInr,
      interestRatePct: Number(interestRatePct),
      tenureYears: Number(tenureYears),
      monthlyEmiInr: emiInr,
    },
    breakdown: {
      zoneMult: Number(zoneMult.toFixed(2)),
      localityScale: Number(localityScale.toFixed(2)),
      roadBonus: Number(roadBonus.toFixed(2)),
      fsiBonus: Number(fsiBonus.toFixed(2)),
      infraBonus: Number(infraBonus.toFixed(2)),
    },
  };
}
