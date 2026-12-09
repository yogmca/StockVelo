const fs = require("fs");
const f = "/Users/avydiya/VS_Workspace_StockVelo/backend/src/stockMcpServer.mjs";
let c = fs.readFileSync(f, "utf8");
const routes = `
  // ===== NEW: AI Strategy Signal API Routes =====
  app.post('/api/ai/strategy-signal', async (req, res) => {
    try {
      const { symbol, regime, side, ltp, marketRegime, currentPositions } = req.body || {};
      if (!symbol || !regime || !side || ltp == null) {
        return res.status(400).json({ success: false, message: 'symbol, regime, side, ltp required' });
      }
      const result = await tools.evaluate_strategy_entry({
        symbol, regime, side, ltp: Number(ltp),
        marketRegime: marketRegime || 'SIDEWAYS',
        currentPositions: currentPositions || [],
      });
      res.json({ success: true, signal: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/regime-recommendation', async (req, res) => {
    try {
      const { marketRegime, adx14, niftyPct, currentRegime, regimeStats } = req.body || {};
      if (!marketRegime || adx14 == null || niftyPct == null) {
        return res.status(400).json({ success: false, message: 'marketRegime, adx14, niftyPct required' });
      }
      const result = await tools.recommend_regime({
        marketRegime, adx14: Number(adx14), niftyPct: Number(niftyPct),
        currentRegime, regimeStats,
      });
      res.json({ success: true, recommendation: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/position-size', async (req, res) => {
    try {
      const { symbol, ltp, totalCapital, maxCapitalPerTrade, riskPerTradePct, atrPct, openPositions } = req.body || {};
      if (!symbol || ltp == null || !totalCapital || !maxCapitalPerTrade) {
        return res.status(400).json({ success: false, message: 'symbol, ltp, totalCapital, maxCapitalPerTrade required' });
      }
      const result = await tools.recommend_position_size({
        symbol, ltp: Number(ltp), totalCapital: Number(totalCapital),
        maxCapitalPerTrade: Number(maxCapitalPerTrade),
        riskPerTradePct: riskPerTradePct ? Number(riskPerTradePct) : 1.0,
        atrPct: atrPct ? Number(atrPct) : undefined,
        openPositions: openPositions || [],
      });
      res.json({ success: true, sizing: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

`;
const lines = c.split('\n');
let idx = -1;
for (let i = lines.length - 1; i >= 0; i--) {
  if (lines[i].trim() === '}') {
    idx = i;
    break;
  }
}
if (idx >= 0) {
  lines.splice(idx, 0, routes);
  fs.writeFileSync(f, lines.join('\n'));
  console.log('Routes added at line', idx + 1);
} else {
  console.log('ERROR: no insertion point');
}
