import express from 'express';
import { calculateStampDutyAndTaxes, evaluateIndianProperty, STATE_DUTY_RATES, CITY_BASE_RATES_INR } from '../services/indianRealEstate.js';

export function createValuationRouter() {
  const router = express.Router();

  router.get('/rates', (req, res) => {
    res.json({
      states: STATE_DUTY_RATES,
      cities: CITY_BASE_RATES_INR,
    });
  });

  router.post('/estimate', (req, res) => {
    const { areaSqFt } = req.body || {};
    if (!areaSqFt || Number(areaSqFt) <= 0) {
      return res.status(400).json({ error: 'Area in sq. ft. must be greater than zero.' });
    }
    const result = evaluateIndianProperty(req.body);
    res.json(result);
  });

  router.post('/stamp-duty', (req, res) => {
    const { stateCode, considerationInr, circleRateTotalInr, buyerGender } = req.body || {};
    if (!considerationInr || Number(considerationInr) <= 0) {
      return res.status(400).json({ error: 'Consideration amount in INR must be greater than zero.' });
    }
    const result = calculateStampDutyAndTaxes({
      stateCode,
      considerationInr,
      circleRateTotalInr: circleRateTotalInr || 0,
      buyerGender: buyerGender || 'male',
    });
    res.json(result);
  });

  return router;
}
