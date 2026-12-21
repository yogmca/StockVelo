import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import axios from 'axios';

/* ===== Configurable Institutional Money Signals (no hardcoded values) ===== */
/* Priority: defaults < INST_CONFIG_ENV env var (JSON) < per-request params from UI */
const DEFAULT_INST_CONFIG = {
  rupeeTurnover: { lowCr: 1, healthyCr: 5, highCr: 50 },
  rupeeTurnoverScore: { low: -15, healthy: 5, high: 10 },
  delivery: { highPct: 45, lowPct: 25 },
  deliveryScore: { buyHigh: 10, buyLow: -10, sellLow: 5, sellHigh: -5 },
  fii: { highPct: 15, lowPct: 5 },
  fiiScore: { buyHigh: 8, buyLow: -5 },
  dii: { highPct: 15 },
  diiScore: { buyHigh: 5 },
  promoter: { highPct: 50, lowPct: 20 },
  promoterScore: { high: 3, low: -5 },
  regime: { instHighTotal: 25, instLowTotal: 10, deliveryHighPct: 45 },
  regimeScore: {
    trendHighInst: 10, orbHighInst: 5, meanRevHighInst: -10, vwapHighInst: -5,
    meanRevLowInst: 10, trendLowInst: -10, orbLowInst: -10,
    deliveryHighTrend: 5, deliveryHighVwap: 5,
  },
};

function loadInstConfig(envOverrides = {}, reqOverrides = {}) {
  const merge = (base, override) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(override || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        out[k] = merge(out[k] || {}, v);
      } else if (v != null) {
        out[k] = v;
      }
    }
    return out;
  };
  let cfg = merge(DEFAULT_INST_CONFIG, envOverrides);
  cfg = merge(cfg, reqOverrides);
  return cfg;
}

function loadInstConfigFromEnv() {
  const raw = process.env.INST_CONFIG_ENV;
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function calcEma(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcRsi(values, period = 14) {
  if (values.length < 2) return 50;
  let gains = 0;
  let losses = 0;
  const start = Math.max(1, values.length - period);
  for (let i = start; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function attachMcpAndAiBot(app, deps) {
  const {
    loadNseScripMaster,
    getMcxCommodities,
    fetchSmartApiQuotes,
    fetchSmartApiCandles,
    getOrdersForClient,
    getAiBrainForClient,
  } = deps;

  const tools = {
    async search_instruments({ query, limit = 8 }) {
      const q = String(query || "").trim().toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      const all = [...nse, ...mcx];
      const matches = all
        .filter((i) => String(i.symbol || "").includes(q) || String(i.name || "").toUpperCase().includes(q) || String(i.tradingSymbol || "").includes(q))
        .slice(0, 25);
      if (matches.length === 0) return { query: q, count: 0, results: new Array() };
      const nseTokens = matches.filter((m) => (m.exchange || "NSE") === "NSE").map((m) => m.token);
      const quotes = nseTokens.length ? await fetchSmartApiQuotes(nseTokens, "NSE") : new Array();
      const byTok = new Map(quotes.map((x) => [String(x.token), x]));
      const enriched = matches
        .map((m) => ({ symbol: m.symbol, tradingSymbol: m.tradingSymbol, exchange: m.exchange || "NSE", quote: byTok.get(String(m.token)) || null }))
        .sort((a, b) => (b.quote?.volume || 0) - (a.quote?.volume || 0))
        .slice(0, limit);
      return { query: q, count: enriched.length, results: enriched };
    },

    async get_live_quote({ symbol }) {
      const q = String(symbol || '').trim().toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      const match =
        nse.find((i) => i.symbol === q || i.tradingSymbol === q) ||
        mcx.find((i) => i.symbol === q || i.tradingSymbol === q) ||
        (q.length >= 5 ? nse.find((i) => i.symbol === q) : null);

      if (!match) return { found: false, message: "Symbol '" + symbol + "' not found in NSE/MCX catalog." };
      const exch = match.exchange || 'NSE';
      const quotes = await fetchSmartApiQuotes([match.token], exch);
      const quote = quotes[0] || null;
      return {
        found: true,
        symbol: match.symbol,
        tradingSymbol: match.tradingSymbol,
        exchange: exch,
        token: match.token,
        quote,
      };
    },

    async analyze_stock_technicals({ symbol }) {
      const info = await tools.get_live_quote({ symbol });
      if (!info.found) return info;
      const candles = await fetchSmartApiCandles(info.token, 'FIVE_MINUTE', 50, null, info.exchange);
      const closes = candles.map((c) => c.close);
      const ltp = info.quote?.ltp || closes[closes.length - 1] || 0;
      const ema20 = calcEma(closes, 20);
      const ema50 = calcEma(closes, 50);
      const rsi14 = calcRsi(closes, 14);
      const vwap = info.quote?.vwap || ltp;

      let bias = 'NEUTRAL / SIDEWAYS';
      if (ltp > ema20 && ema20 > ema50 && rsi14 >= 55 && rsi14 < 78) bias = 'BULLISH MOMENTUM';
      else if (rsi14 >= 78) bias = 'OVERBOUGHT (REVERSAL WATCH)';
      else if (rsi14 <= 30) bias = 'OVERSOLD (MEAN-REVERSION WATCH)';
      else if (ltp < ema20 && ema20 < ema50) bias = 'BEARISH TREND';

      return {
        symbol: info.symbol,
        exchange: info.exchange,
        ltp,
        pctChange: info.quote?.pctChange ?? 0,
        vwap: Number(vwap.toFixed(2)),
        ema20: Number(ema20.toFixed(2)),
        ema50: Number(ema50.toFixed(2)),
        rsi14: Number(rsi14.toFixed(1)),
        volume: info.quote?.volume ?? 0,
        technicalBias: bias,
        barsAnalyzed: closes.length,
      };
    },

    async scan_market_sector({ sector = 'ALL_NSE', limit = 5 }) {
      const sec = String(sector).toUpperCase();
      const nse = await loadNseScripMaster();
      const mcx = getMcxCommodities();
      let pool = [];
      let exch = 'NSE';
      if (sec === 'MCX_COMMODITIES') {
        exch = 'MCX';
        pool = mcx;
      } else if (sec === 'METALS_GOLD_SILVER') {
        pool = nse.filter((i) => i.tradable && /(GOLD|SILVER|COPPER|ZINC|ALUMIN|STEEL|METAL|HINDZINC|VEDL|NMDC)/i.test(i.symbol));
      } else {
        pool = nse.filter((i) => i.tradable && i.tradingSymbol?.endsWith('-EQ')).slice(0, 40);
      }
      let quotes = [];
        try {
          quotes = await fetchSmartApiQuotes(pool.slice(0, 20).map((p) => p.token), exch);
        } catch (sErr) {
          console.warn('scan_market_sector quotes warning:', sErr.message);
        }
      const byTok = new Map(quotes.map((q) => [String(q.token), q]));
      const RUPEE_TURNOVER_CR = Number(process.env.RUPEE_TURNOVER_CR || 5); // ₹ crore minimum rupee turnover
      const RUPEE_TURNOVER_FILTER = RUPEE_TURNOVER_CR * 10000000; // ₹5,00,00,000 default

      let ranked = pool
        .map((p) => ({ symbol: p.symbol, token: p.token, exchange: exch, quote: byTok.get(String(p.token)) }))
        .filter((x) => x.quote && x.quote.ltp > 0)
        .filter((x) => {
          const rupeeTurnover = (x.quote.ltp || 0) * (x.quote.volume || 0);
          return rupeeTurnover >= RUPEE_TURNOVER_FILTER;
        })
        .map((x) => {
          const rupeeTurnover = (x.quote.ltp || 0) * (x.quote.volume || 0);
          return { ...x, rupeeTurnoverCr: Number((rupeeTurnover / 10000000).toFixed(2)) };
        })
        .sort((a, b) => Math.abs(b.quote.pctChange) - Math.abs(a.quote.pctChange))
        .slice(0, limit);

      if (ranked.length === 0) {
        for (const item of pool.slice(0, limit)) {
          try {
            const tech = await tools.analyze_stock_technicals({ symbol: item.symbol });
            if (tech && tech.ltp > 0) {
              ranked.push({
                symbol: item.symbol,
                exchange: exch,
                quote: { ltp: tech.ltp, pctChange: tech.pctChange, vwap: tech.vwap, rsi14: tech.rsi14, ema20: tech.ema20, ema50: tech.ema50, bias: tech.technicalBias },
              });
            }
          } catch {}
        }
      }
      return { sector: sec, count: ranked.length, topMovers: ranked };
    },

    async get_portfolio_summary({ clientId = 'default', mode = 'PAPER' }) {
      const orders = await getOrdersForClient(clientId, mode);
      const brain = await getAiBrainForClient(clientId);
      return {
        clientId,
        mode,
        totalOrders: orders.length,
        recentOrders: orders.slice(0, 8),
        aiBrainWeights: brain?.regimeStats || null,
      };
    },

    async evaluate_strategy_entry({ symbol, regime, side, ltp, atrPct, vwapSpreadPct, rsi14, adx14, buySellImbalance, marketRegime, currentPositions, deliveryPct, fiiHoldingPct, diiHoldingPct, promoterHoldingPct, rupeeTurnoverCr, instConfig }) {
      const cfg = loadInstConfig(loadInstConfigFromEnv(), instConfig || {});
      const info = await tools.get_live_quote({ symbol });
      if (!info.found) {
        return {
          symbol,
          exchange: 'NSE',
          ltp: Number(ltp) || 0,
          vwap: Number(ltp) || 0,
          ema20: 0,
          ema50: 0,
          rsi14: 50,
          adx14: 0,
          technicalBias: 'UNKNOWN',
          action: 'NO_TRADE',
          confidence: 'LOW',
          score: 0,
          reasons: ['Symbol not found in instrument catalog: ' + symbol],
          institutionalSignals: null,
          note: 'Symbol lookup failed - cannot evaluate',
        };
      }
      if (!global._evalCandleCache) global._evalCandleCache = new Map();
      const cacheKey = String(info.token);
      const cached = global._evalCandleCache.get(cacheKey);
      let closes = [];
      if (cached && (Date.now() - cached.ts) < 30000) {
        closes = cached.closes;
      } else {
        try {
          const rawCandles = await fetchSmartApiCandles(info.token, 'FIVE_MINUTE', 50, null, info.exchange);
          if (Array.isArray(rawCandles) && rawCandles.length > 0) {
            closes = rawCandles.map((c) => Number(c.close || 0)).filter((v) => v > 0);
            global._evalCandleCache.set(cacheKey, { ts: Date.now(), closes });
          } else if (cached) {
            closes = cached.closes;
          }
        } catch {
          if (cached) closes = cached.closes;
        }
      }
      const ltpVal = Number(ltp || info.quote?.ltp || closes[closes.length - 1] || 0);
      const ema20 = closes.length >= 20 ? calcEma(closes, 20) : ltpVal;
      const ema50 = closes.length >= 50 ? calcEma(closes, 50) : ema20;
      const rsi = closes.length >= 15 ? calcRsi(closes, 14) : (Number(rsi14) || 50);
      const adx = closes.length >= 15 && typeof tools.calcADX === "function" ? tools.calcADX(closes, 14) : (Number(adx14) || 20);
      const vwap = info.quote?.vwap || ltpVal;
      const volRatio = info.quote?.volRatio ?? 1.0;

      /* ===== Institutional Money Signals (gracefully fetched if not provided) ===== */
      let instData = null;
      try {
        if (info.exchange !== "MCX" && (deliveryPct == null || fiiHoldingPct == null || rupeeTurnoverCr == null)) {
          const [delivery, holding] = await Promise.all([
            tools.get_delivery_percentage({ symbol }).catch(() => null),
            tools.get_institutional_holding({ symbol }).catch(() => null),
          ]);
          instData = {
            deliveryPct: deliveryPct != null ? deliveryPct : (delivery && delivery.found ? delivery.deliveryPct : null),
            fiiHoldingPct: fiiHoldingPct != null ? fiiHoldingPct : (holding && holding.found && holding.fiiHoldingPct > 0 ? holding.fiiHoldingPct : null),
            diiHoldingPct: diiHoldingPct != null ? diiHoldingPct : (holding && holding.found && holding.diiHoldingPct > 0 ? holding.diiHoldingPct : null),
            promoterHoldingPct: promoterHoldingPct != null ? promoterHoldingPct : (holding && holding.found && holding.promoterHoldingPct > 0 ? holding.promoterHoldingPct : null),
            rupeeTurnoverCr: rupeeTurnoverCr != null ? rupeeTurnoverCr : null,
          };
        } else {
          instData = { deliveryPct, fiiHoldingPct, diiHoldingPct, promoterHoldingPct, rupeeTurnoverCr };
        }
      } catch { instData = null; }

      let score = 50;
      const reasons = [];
      let action = 'NO_TRADE';

      // --- Rupee Turnover (liquidity) ---
      if (instData && instData.rupeeTurnoverCr != null) {
        if (instData.rupeeTurnoverCr < cfg.rupeeTurnover.lowCr) {
          score += cfg.rupeeTurnoverScore.low;
          reasons.push('Low rupee turnover (<₹' + cfg.rupeeTurnover.lowCr + ' Cr) - liquidity risk');
        } else if (instData.rupeeTurnoverCr >= cfg.rupeeTurnover.highCr) {
          score += cfg.rupeeTurnoverScore.high;
          reasons.push('High institutional turnover (>=₹' + cfg.rupeeTurnover.highCr + ' Cr)');
        } else if (instData.rupeeTurnoverCr >= cfg.rupeeTurnover.healthyCr) {
          score += cfg.rupeeTurnoverScore.healthy;
          reasons.push('Healthy rupee turnover (>=₹' + cfg.rupeeTurnover.healthyCr + ' Cr)');
        }
      }

      // --- Delivery Percentage ---
      if (instData && instData.deliveryPct != null) {
        const dp = instData.deliveryPct;
        if (side === 'BUY') {
          if (dp >= cfg.delivery.highPct) {
            score += cfg.deliveryScore.buyHigh;
            reasons.push('High delivery (>' + cfg.delivery.highPct + '%) - real money accumulating');
          } else if (dp < cfg.delivery.lowPct) {
            score += cfg.deliveryScore.buyLow;
            reasons.push('Low delivery (<' + cfg.delivery.lowPct + '%) - mostly intraday speculation');
          }
        } else {
          if (dp < cfg.delivery.lowPct) {
            score += cfg.deliveryScore.sellLow;
            reasons.push('Low delivery - intraday squeeze potential for short');
          } else if (dp >= cfg.delivery.highPct) {
            score += cfg.deliveryScore.sellHigh;
            reasons.push('High delivery - strong holders may resist downside');
          }
        }
      }

      // --- FII / DII Holding ---
      if (instData && instData.fiiHoldingPct != null) {
        if (side === 'BUY' && instData.fiiHoldingPct > cfg.fii.highPct) {
          score += cfg.fiiScore.buyHigh;
          reasons.push('FII holding >' + cfg.fii.highPct + '% - smart money accumulation');
        } else if (side === 'BUY' && instData.fiiHoldingPct < cfg.fii.lowPct) {
          score += cfg.fiiScore.buyLow;
          reasons.push('FII holding <' + cfg.fii.lowPct + '% - limited institutional interest');
        }
      }
      if (instData && instData.diiHoldingPct != null && side === 'BUY' && instData.diiHoldingPct > cfg.dii.highPct) {
        score += cfg.diiScore.buyHigh;
        reasons.push('DII holding >' + cfg.dii.highPct + '% - domestic institutional support');
      }

      // --- Promoter Holding ---
      if (instData && instData.promoterHoldingPct != null) {
        if (instData.promoterHoldingPct > cfg.promoter.highPct) {
          score += cfg.promoterScore.high;
          reasons.push('Promoter holding >' + cfg.promoter.highPct + '% - committed promoters');
        } else if (instData.promoterHoldingPct < cfg.promoter.lowPct) {
          score += cfg.promoterScore.low;
          reasons.push('Promoter holding <' + cfg.promoter.lowPct + '% - low promoter confidence');
        }
      }

      if (regime === 'MEAN_REVERSION') {
        if (rsi <= 30 && side === 'BUY') { score += 20; reasons.push('Oversold RSI for mean reversion buy'); }
        else if (rsi >= 70 && side === 'SELL') { score += 20; reasons.push('Overbought RSI for mean reversion short'); }
        else if (side === 'BUY' && rsi > 50) { score -= 15; reasons.push('RSI not oversold enough for mean reversion buy'); }
        else if (side === 'SELL' && rsi < 50) { score -= 15; reasons.push('RSI not overbought enough for mean reversion short'); }
      } else {
        if (side === 'BUY' && ltpVal > vwap && ltpVal > ema20) { score += 20; reasons.push('Price above VWAP and EMA20 for trend buy'); }
        else if (side === 'SELL' && ltpVal < vwap && ltpVal < ema20) { score += 20; reasons.push('Price below VWAP and EMA20 for trend short'); }
        else if (side === 'BUY' && ltpVal < vwap) { score -= 15; reasons.push('Price below VWAP - not good for trend buy'); }
        else if (side === 'SELL' && ltpVal > vwap) { score -= 15; reasons.push('Price above VWAP - not good for trend short'); }
      }
      if (adx >= 25) { score += 10; reasons.push('Strong trend ADX ' + adx.toFixed(0)); }
      else if (adx < 15) { score -= 10; reasons.push('Weak ADX - choppy market'); }
      if (volRatio >= 1.5) { score += 10; reasons.push('Volume spike detected'); }
      if (marketRegime === 'BULLISH' && side === 'BUY') { score += 10; reasons.push('Market regime bullish - aligns with buy'); }
      else if (marketRegime === 'BEARISH' && side === 'SELL') { score += 10; reasons.push('Market regime bearish - aligns with short'); }
      else if ((marketRegime === 'BULLISH' && side === 'SELL') || (marketRegime === 'BEARISH' && side === 'BUY')) { score -= 15; reasons.push('Fighting market regime trend'); }
      if (rsi >= 85 || rsi <= 15) { score -= 15; reasons.push('RSI at extreme - reversal risk'); }
      score = Math.min(100, Math.max(0, score));
      const confidence = score >= 70 ? 'HIGH' : score >= 55 ? 'MEDIUM' : 'LOW';
      action = score >= 60 ? side : 'NO_TRADE';
      return {
        symbol,
        exchange: info.exchange,
        ltp: ltpVal,
        vwap: Number(vwap.toFixed(2)),
        ema20: Number(ema20.toFixed(2)),
        ema50: Number(ema50.toFixed(2)),
        rsi14: Number(rsi.toFixed(1)),
        adx14: Number(adx.toFixed(1)),
        technicalBias: ltpVal > ema20 && ema20 > ema50 ? 'BULLISH' : ltpVal < ema20 && ema20 < ema50 ? 'BEARISH' : 'SIDEWAYS',
        action,
        confidence,
        score,
        reasons: reasons.length > 0 ? reasons : ['Neutral setup'],
        institutionalSignals: instData || null,
        note: 'AI strategy evaluation - not SEBI-registered advice',
      };
    },

    async assess_portfolio_risk({ clientId = 'default', mode = 'PAPER', openPositions, dailyPnL, totalCapital }) {
      const orders = await getOrdersForClient(clientId, mode);
      const brain = await getAiBrainForClient(clientId);
      let score = 50;
      const reasons = [];
      let riskLevel = 'MEDIUM';
      let allowNewEntries = true;
      const openCount = openPositions ? openPositions.length : 0;
      const dailyLoss = Math.abs(Math.min(dailyPnL || 0, 0));
      const totalCapitalVal = totalCapital || 100000;
      if (dailyLoss >= totalCapitalVal * 0.02) { score -= 25; reasons.push('Daily loss >2% of capital'); allowNewEntries = false; }
      else if (dailyLoss >= totalCapitalVal * 0.01) { score -= 10; reasons.push('Daily loss >1% of capital'); }
      if (openCount >= 8) { score -= 20; reasons.push('Too many open positions (' + openCount + ')'); allowNewEntries = false; }
      else if (openCount >= 5) { score -= 10; reasons.push('Moderate position count (' + openCount + ')'); }
      if (brain && brain.lossStreak >= 5) { score -= 25; reasons.push('Extended loss streak - hard pause'); allowNewEntries = false; }
      else if (brain && brain.lossStreak >= 3) { score -= 15; reasons.push('Loss streak - reduce size'); }
      if (brain && brain.regimeMarketStats) {
        const regime = 'SIDEWAYS';
        const mStat = brain.regimeMarketStats[regime];
        if (mStat && mStat.trades >= 5 && mStat.wins / mStat.trades < 0.4) {
          score -= 15; reasons.push('Current regime win rate <40%');
        }
      }
      score = Math.min(100, Math.max(0, score));
      if (score >= 70) riskLevel = 'LOW';
      else if (score >= 50) riskLevel = 'MEDIUM';
      else riskLevel = 'HIGH';
      if (riskLevel === 'HIGH' || dailyLoss >= totalCapitalVal * 0.02) allowNewEntries = false;
      return {
        clientId,
        mode,
        riskLevel,
        score,
        allowNewEntries,
        openPositions: openCount,
        dailyPnL: dailyPnL || 0,
        totalCapital: totalCapitalVal,
        reasons: reasons.length > 0 ? reasons : ['Risk parameters within limits'],
        note: 'Portfolio risk assessment - not SEBI-registered advice',
      };
    },

    async recommend_regime({ marketRegime, adx14, niftyPct, currentRegime, regimeStats, fiiHoldingPct, diiHoldingPct, deliveryPct, instConfig }) {
      const cfg = loadInstConfig(loadInstConfigFromEnv(), instConfig || {});
      let scores = {};
      if (marketRegime === 'BULLISH') {
        scores.TREND_FOLLOWER = 75;
        scores.VWAP_PULLBACK = 65;
        scores.ORB = 70;
        scores.MEAN_REVERSION = 30;
        scores.AGGRESSIVE_MOMENTUM_GAMBLE = 60;
      } else if (marketRegime === 'BEARISH') {
        scores.TREND_FOLLOWER = 70;
        scores.VWAP_PULLBACK = 40;
        scores.ORB = 60;
        scores.MEAN_REVERSION = 35;
        scores.AGGRESSIVE_MOMENTUM_GAMBLE = 50;
      } else {
        scores.TREND_FOLLOWER = 35;
        scores.VWAP_PULLBACK = 45;
        scores.ORB = 30;
        scores.MEAN_REVERSION = 75;
        scores.AGGRESSIVE_MOMENTUM_GAMBLE = 40;
      }
      if (adx14 >= 25) {
        scores.TREND_FOLLOWER += 15;
        scores.VWAP_PULLBACK += 10;
        scores.MEAN_REVERSION -= 20;
      } else if (adx14 < 15) {
        scores.MEAN_REVERSION += 20;
        scores.TREND_FOLLOWER -= 20;
        scores.VWAP_PULLBACK -= 15;
      }
      if (Math.abs(niftyPct) >= 0.5) {
        scores.TREND_FOLLOWER += 10;
        scores.AGGRESSIVE_MOMENTUM_GAMBLE += 10;
      }
      if (regimeStats) {
        Object.keys(regimeStats).forEach((name) => {
          const s = regimeStats[name];
          if (s && s.trades >= 3) {
            const winRate = s.wins / s.trades;
            if (winRate > 0.6) scores[name] = (scores[name] || 50) + 10;
            else if (winRate < 0.4) scores[name] = (scores[name] || 50) - 15;
          }
        });
      }

      // --- Institutional participation regime adjustments ---
      const instTotal = ((fiiHoldingPct || 0) + (diiHoldingPct || 0));
      if (instTotal >= cfg.regime.instHighTotal) {
        scores.TREND_FOLLOWER = (scores.TREND_FOLLOWER || 50) + cfg.regimeScore.trendHighInst;
        scores.ORB = (scores.ORB || 50) + cfg.regimeScore.orbHighInst;
        scores.MEAN_REVERSION = (scores.MEAN_REVERSION || 50) + cfg.regimeScore.meanRevHighInst;
        scores.VWAP_PULLBACK = (scores.VWAP_PULLBACK || 50) + cfg.regimeScore.vwapHighInst;
      } else if (instTotal < cfg.regime.instLowTotal) {
        scores.MEAN_REVERSION = (scores.MEAN_REVERSION || 50) + cfg.regimeScore.meanRevLowInst;
        scores.TREND_FOLLOWER = (scores.TREND_FOLLOWER || 50) + cfg.regimeScore.trendLowInst;
        scores.ORB = (scores.ORB || 50) + cfg.regimeScore.orbLowInst;
      }
      if (deliveryPct != null && deliveryPct >= cfg.regime.deliveryHighPct) {
        scores.TREND_FOLLOWER = (scores.TREND_FOLLOWER || 50) + cfg.regimeScore.deliveryHighTrend;
        scores.VWAP_PULLBACK = (scores.VWAP_PULLBACK || 50) + cfg.regimeScore.deliveryHighVwap;
      }

      Object.keys(scores).forEach((k) => { scores[k] = Math.min(100, Math.max(0, scores[k] || 0)); });
      const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
      const best = sorted[0];
      return {
        recommendedRegime: best ? best[0] : currentRegime || 'MEAN_REVERSION',
        confidence: best ? Math.min(95, best[1]) : 50,
        allScores: scores,
        institutionalSignals: { fiiHoldingPct, diiHoldingPct, deliveryPct },
        reasoning: 'Regime recommendation based on market regime (' + marketRegime + '), ADX (' + adx14 + '), NIFTY move (' + niftyPct + '%), historical performance, and institutional participation',
        note: 'AI regime recommendation - not SEBI-registered advice',
      };
    },

    async recommend_position_size({ symbol, ltp, atrPct, totalCapital, maxCapitalPerTrade, openPositions, riskPerTradePct = 1.0 }) {
      let info = { found: false };
      try { info = await tools.get_live_quote({ symbol }); } catch {}
      if (!info.found && !ltp) return info;
      if (!global._evalCandleCache) global._evalCandleCache = new Map();
      const cacheKey = String(info.token || symbol);
      const cached = global._evalCandleCache.get(cacheKey);
      let closes = [];
      if (cached && (Date.now() - cached.ts) < 30000) {
        closes = cached.closes;
      } else if (info.token) {
        try {
          const rawCandles = await fetchSmartApiCandles(info.token, 'FIVE_MINUTE', 50, null, info.exchange);
          if (Array.isArray(rawCandles) && rawCandles.length > 0) {
            closes = rawCandles.map((c) => Number(c.close || 0)).filter((v) => v > 0);
            global._evalCandleCache.set(cacheKey, { ts: Date.now(), closes });
          } else if (cached) {
            closes = cached.closes;
          }
        } catch {
          if (cached) closes = cached.closes;
        }
      }
      const atr14 = closes.length >= 15 && typeof tools.calcATR === "function" ? tools.calcATR(closes, 14) : 0;
      const ltpVal = Number(ltp || info.quote?.ltp || closes[closes.length - 1] || 0);
      const actualAtrPct = atrPct || (atr14 > 0 && ltpVal > 0 ? (atr14 / ltpVal) * 100 : 1.5);
      const riskAmount = totalCapital * (riskPerTradePct / 100);
      const stopDistance = ltpVal * (actualAtrPct / 100) * 1.5;
      const qtyByRisk = Math.floor(riskAmount / stopDistance);
      const qtyByCapital = Math.floor(maxCapitalPerTrade / ltpVal);
      const finalQty = Math.min(qtyByRisk, qtyByCapital);
      const finalCapital = finalQty * ltpVal;
      const openExposure = openPositions ? openPositions.reduce((s, p) => s + (p.investedValue || 0), 0) : 0;
      const remainingCapital = totalCapital - openExposure;
      const affordableQty = Math.floor(remainingCapital / ltpVal);
      const safeQty = Math.min(finalQty, affordableQty);
      return {
        symbol,
        ltp: ltpVal,
        atrPct: Number(actualAtrPct.toFixed(2)),
        stopDistance: Number(stopDistance.toFixed(2)),
        riskAmount: Number(riskAmount.toFixed(2)),
        recommendedQty: Math.max(1, safeQty),
        recommendedCapital: Number((Math.max(1, safeQty) * ltpVal).toFixed(2)),
        riskPerTradePct,
        openExposure: Number(openExposure.toFixed(2)),
        remainingCapital: Number(remainingCapital.toFixed(2)),
        note: 'Position sizing based on ATR risk model - not SEBI-registered advice',
      };
    },

    /* ===== Signal 1: NSE Delivery Percentage ===== */
    async get_delivery_percentage({ symbol }) {
      const q = String(symbol || '').trim().toUpperCase();
      if (!q) return { found: false, message: 'symbol required' };
      const nseHeaders = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.nseindia.com/',
        'Origin': 'https://www.nseindia.com',
      };
      try {
        // NSE security-wise deliverable position (daily bhavcopy delivery data)
        const url = `https://www.nseindia.com/api/historical/cm/secureDelivery?symbol=${encodeURIComponent(q)}&dfp=true`;
        const res = await axios.get(url, { headers: nseHeaders, timeout: 15000 });
        const data = res.data || {};
        const deliveries = Array.isArray(data.data) ? data.data : [];
        const latest = deliveries.length > 0 ? deliveries[0] : null;
        if (!latest) {
          return { symbol: q, found: false, message: `No delivery data found for ${q}`, deliveryPct: null };
        }
        const deliveryPct = Number(latest.deliverableQtyPct || latest.deliverableQuantityPct || latest.DeliverableQtyPct || 0);
        const tradedQty = Number(latest.tradedQty || latest.TradedQty || 0);
        const deliverableQty = Number(latest.deliverableQty || latest.DeliverableQty || 0);
        return {
          symbol: q,
          found: true,
          deliveryPct: Number(deliveryPct.toFixed(2)),
          tradedQty,
          deliverableQty,
          date: latest.date || latest.DATE || null,
          interpretation: deliveryPct >= 45 ? 'High delivery (>45%) — real long-term money likely accumulating'
            : deliveryPct >= 25 ? 'Moderate delivery (25–45%) — mixed delivery/intraday'
            : deliveryPct > 0 ? 'Low delivery (<25%) — mostly intraday speculation'
            : 'No delivery data available',
          note: 'NSE delivery data — not SEBI-registered advice',
        };
      } catch (err) {
        return {
          symbol: q,
          found: false,
          message: `NSE delivery fetch failed: ${err.message}`,
          deliveryPct: null,
          note: 'NSE delivery endpoint may require browser session; data unavailable',
        };
      }
    },

    /* ===== Signal 3: Institutional Holding (FII / DII / Promoter) ===== */
    async get_institutional_holding({ symbol }) {
      const q = String(symbol || '').trim().toUpperCase();
      if (!q) return { found: false, message: 'symbol required' };
      const nseHeaders = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': 'https://www.nseindia.com/',
        'Origin': 'https://www.nseindia.com',
      };
      try {
        // NSE shareholding pattern / corporate filings endpoint
        const url = `https://www.nseindia.com/api/corporates-pit?index=equities&symbol=${encodeURIComponent(q)}`;
        const res = await axios.get(url, { headers: nseHeaders, timeout: 15000 });
        const data = res.data || {};
        // NSE shareholding pattern typically has nested category-wise holding
        const shareholding = data.shareholdingPattern || data.data || {};
        const categories = Array.isArray(shareholding) ? shareholding : (shareholding.categoryWiseShareholding || []);
        const fii = categories.find((c) => String(c.category || '').toUpperCase().includes('FOREIGN') || String(c.category || '').toUpperCase().includes('FII'));
        const dii = categories.find((c) => String(c.category || '').toUpperCase().includes('DOMESTIC') || String(c.category || '').toUpperCase().includes('DII') || String(c.category || '').toUpperCase().includes('MUTUAL'));
        const promoter = categories.find((c) => String(c.category || '').toUpperCase().includes('PROMOTER'));
        const pct = (val) => Number(val || 0);
        return {
          symbol: q,
          found: true,
          fiiHoldingPct: pct(fii && (fii.percentage || fii.Percentage || fii.holdingPct)),
          diiHoldingPct: pct(dii && (dii.percentage || dii.Percentage || dii.holdingPct)),
          promoterHoldingPct: pct(promoter && (promoter.percentage || promoter.Percentage || promoter.holdingPct)),
          interpretation: (() => {
            const f = fii && (fii.percentage || fii.Percentage || fii.holdingPct);
            const p = promoter && (promoter.percentage || promoter.Percentage || promoter.holdingPct);
            const fNum = Number(f || 0);
            const pNum = Number(p || 0);
            if (fNum > 15 && pNum > 50) return 'Strong institutional + promoter backing — FII/DII accumulation with committed promoters';
            if (fNum > 15) return 'Institutional interest (FII/DII >15%) — smart money present';
            if (pNum > 50) return 'Promoter-dominated (>50%) — check for pledging risk';
            return 'Limited institutional/promoter visibility from this source';
          })(),
          note: 'NSE shareholding pattern — not SEBI-registered advice',
        };
      } catch (err) {
        return {
          symbol: q,
          found: false,
          message: `NSE institutional holding fetch failed: ${err.message}`,
          note: 'NSE corporate filing endpoint may require browser session; data unavailable',
        };
      }
    },

    calcATR(values, period = 14) {
      if (values.length < 2) return values[0] * 0.005 || 1;
      const slice = values.slice(-(period + 1));
      let trSum = 0;
      for (let i = 1; i < slice.length; i++) {
        trSum += Math.abs(slice[i] - slice[i - 1]);
      }
      return trSum / (slice.length - 1);
    },

    calcADX(values, period = 14) {
      if (values.length < 2) return 15;
      const slice = values.slice(-(period + 1));
      let trSum = 0;
      let plusDM = 0;
      let minusDM = 0;
      for (let i = 1; i < slice.length; i++) {
        const up = slice[i] - slice[i - 1];
        const down = slice[i - 1] - slice[i];
        if (up > down && up > 0) plusDM += up;
        else if (down > up && down > 0) minusDM += down;
        trSum += Math.abs(slice[i] - slice[i - 1]);
      }
      if (trSum === 0) return 15;
      const plusDI = (plusDM / trSum) * 100;
      const minusDI = (minusDM / trSum) * 100;
      const denom = plusDI + minusDI;
      return denom === 0 ? 15 : (Math.abs(plusDI - minusDI) / denom) * 100;
    },
  };

  const mcpServer = new McpServer({
    name: 'stockvelo-mcp-server',
    version: '1.0.0',
  });

  mcpServer.tool(
    'get_live_quote',
    'Fetch live NSE or MCX quote (LTP, % change, VWAP, volume, buy/sell depth) for any stock or commodity symbol.',
    { symbol: z.string().describe('Stock or commodity ticker e.g. RELIANCE, SBIN, GOLDBEES, COPPER') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.get_live_quote({ symbol }), null, 2) }],
    })
  );

  mcpServer.tool(
    'analyze_stock_technicals',
    'Analyze 50-bar 5-minute intraday candles to compute EMA(20), EMA(50), RSI(14), VWAP, and technical bias.',
    { symbol: z.string().describe('Ticker symbol to analyze e.g. INFY, TATASTEEL, SILVERBEES') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.analyze_stock_technicals({ symbol }), null, 2) }],
    })
  );

  mcpServer.tool(
    'scan_market_sector',
    'Scan top movers across ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.',
    {
      sector: z.enum(['ALL_NSE', 'METALS_GOLD_SILVER', 'MCX_COMMODITIES']).default('ALL_NSE'),
      limit: z.number().min(1).max(10).default(5),
    },
    async ({ sector, limit }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.scan_market_sector({ sector, limit }), null, 2) }],
    })
  );

  mcpServer.tool(
    'get_portfolio_summary',
    'Retrieve recent orders and AI Strategy Brain weights for a client.',
    {
      clientId: z.string().default('default'),
      mode: z.enum(['PAPER', 'LIVE']).default('PAPER'),
    },
    async ({ clientId, mode }) => ({
      content: [{ type: 'text', text: JSON.stringify(await safeRunTool(tools.get_portfolio_summary, { clientId, mode }), null, 2) }],
    })
  );

  mcpServer.tool(
    'evaluate_strategy_entry',
    'AI-evaluate whether to enter a trade for a symbol given regime, technicals, and market context. Returns BUY/SELL/NO_TRADE with confidence score.',
    {
      symbol: z.string().describe('Stock ticker e.g. RELIANCE'),
      regime: z.string().describe('Strategy regime e.g. MEAN_REVERSION, TREND_FOLLOWER'),
      side: z.string().describe('BUY or SELL'),
      ltp: z.number().describe('Last traded price'),
      marketRegime: z.string().describe('BULLISH, BEARISH, or SIDEWAYS'),
      currentPositions: z.string().optional().describe('JSON string of current open positions'),
      instConfig: z.object({}).optional().describe('Optional institutional signal config overrides (thresholds & score weights)'),
    },
    async ({ symbol, regime, side, ltp, marketRegime, currentPositions, instConfig }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.evaluate_strategy_entry({ symbol, regime, side, ltp, marketRegime, currentPositions, instConfig }), null, 2) }],
    })
  );

  mcpServer.tool(
    'assess_portfolio_risk',
    'Assess portfolio risk level and whether new entries should be allowed.',
    {
      clientId: z.string().default('default'),
      mode: z.enum(['PAPER', 'LIVE']).default('PAPER'),
      dailyPnL: z.number().optional(),
      totalCapital: z.number().optional(),
    },
    async ({ clientId, mode, dailyPnL, totalCapital }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.assess_portfolio_risk({ clientId, mode, dailyPnL, totalCapital }), null, 2) }],
    })
  );

  mcpServer.tool(
    'recommend_regime',
    'Recommend the best trading regime (TREND_FOLLOWER, MEAN_REVERSION, VWAP_PULLBACK, ORB, AGGRESSIVE_MOMENTUM_GAMBLE) based on market conditions.',
    {
      marketRegime: z.string().describe('BULLISH, BEARISH, or SIDEWAYS'),
      adx14: z.number().describe('ADX14 value'),
      niftyPct: z.number().describe('NIFTY 50 percent change'),
      currentRegime: z.string().optional().describe('Current strategy regime'),
      instConfig: z.object({}).optional().describe('Optional institutional signal config overrides (thresholds & score weights)'),
    },
    async ({ marketRegime, adx14, niftyPct, currentRegime, instConfig }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.recommend_regime({ marketRegime, adx14, niftyPct, currentRegime, instConfig }), null, 2) }],
    })
  );

  mcpServer.tool(
    'recommend_position_size',
    'Recommend position size based on ATR risk model, account size, and open exposure.',
    {
      symbol: z.string().describe('Stock ticker'),
      ltp: z.number().describe('Last traded price'),
      totalCapital: z.number().describe('Total trading capital'),
      maxCapitalPerTrade: z.number().describe('Max capital per single trade'),
      riskPerTradePct: z.number().optional().describe('Risk percent per trade (default 1.0)'),
    },
    async ({ symbol, ltp, totalCapital, maxCapitalPerTrade, riskPerTradePct }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.recommend_position_size({ symbol, ltp, totalCapital, maxCapitalPerTrade, riskPerTradePct }), null, 2) }],
    })
  );

  mcpServer.tool(
    'get_delivery_percentage',
    'Fetch NSE delivery percentage for a symbol — helps distinguish real delivery money from intraday speculation.',
    { symbol: z.string().describe('NSE stock symbol e.g. RELIANCE, APOLLO') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.get_delivery_percentage({ symbol }), null, 2) }],
    })
  );

  mcpServer.tool(
    'get_institutional_holding',
    'Fetch NSE institutional holding (FII / DII / Promoter) breakdown for a symbol.',
    { symbol: z.string().describe('NSE stock symbol e.g. RELIANCE, APOLLO') },
    async ({ symbol }) => ({
      content: [{ type: 'text', text: JSON.stringify(await tools.get_institutional_holding({ symbol }), null, 2) }],
    })
  );

  const transports = new Map();
  app.get('/mcp/sse', async (req, res) => {
    const transport = new SSEServerTransport('/mcp/messages', res);
    transports.set(transport.sessionId, transport);
    res.on('close', () => transports.delete(transport.sessionId));
    await mcpServer.connect(transport);
  });

  app.post('/mcp/messages', async (req, res) => {
    const sessionId = req.query.sessionId;
    const transport = transports.get(sessionId);
    if (!transport) return res.status(404).send('MCP session not found');
    await transport.handlePostMessage(req, res);
  });

  app.post('/api/ai/chat', async (req, res) => {
    try {
      const question = String(req.body?.question || '').trim();
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-4) : [];
      const clientId = String(req.headers['x-angel-client-id'] || 'default').toUpperCase();
      const mode = String(req.body?.mode || 'PAPER').toUpperCase();
      if (!question) return res.status(400).json({ success: false, message: 'Question is required' });

      const upperWords = question.toUpperCase().replace(/[^A-Z0-9& -]/g, ' ').split(/\s+/).filter(Boolean);
      const stopWords = new Set(['IT', 'ON', 'AT', 'BY', 'AS', 'SO', 'IF', 'DO', 'GO', 'UP', 'NO', 'WE', 'HE', 'BE', 'AM', 'TOMORROW', 'YESTERDAY', 'WEEK', 'MONTH', 'ANY', 'SOME', 'MORE', 'BEST', 'NEXT', 'WHICH', 'GOOD', 'INVEST', 'INVESTING', 'BETTER', 'SAFE', 'PROFIT', 'GIVE', 'SHOW', 'LIST', 'FIND', 'CHECK', 'COMPARE', 'VS', 'WITH', 'CAN', 'YOU', 'MY', 'OUR', 'WHICH', 'GOOD', 'INVEST', 'INVESTING', 'BETTER', 'SAFE', 'PROFIT', 'GIVE', 'SHOW', 'LIST', 'FIND', 'CHECK', 'COMPARE', 'VS', 'WITH', 'CAN', 'YOU', 'MY', 'OUR', 'WHAT', 'IS', 'THE', 'PRICE', 'OF', 'SHOULD', 'I', 'BUY', 'SELL', 'ANALYZE', 'STOCK', 'STOCKS', 'HOW', 'ARE', 'MY', 'PORTFOLIO', 'POSITIONS', 'TODAY', 'BEST', 'TOP', 'SCAN', 'METAL', 'GOLD', 'SILVER', 'COPPER', 'METALS', 'MCX', 'FOR', 'IN', 'AND', 'OR', 'TO', 'A', 'AN', 'TELL', 'ME', 'ABOUT', 'RSI', 'EMA', 'TREND']);
      let candidateSymbols = upperWords.filter((w) => w.length >= 2 && w.length <= 14 && !stopWords.has(w));
      // If user asks a follow-up (e.g. "is it good to invest"), inherit the ticker from the previous turn
      if (candidateSymbols.length === 0 && history.length > 0) {
        const nseAll = await loadNseScripMaster();
        const mcxAll = getMcxCommodities();
        const validSyms = new Set([...nseAll.map((i) => i.symbol), ...mcxAll.map((i) => i.symbol)]);
        const userPrevText = history.filter((m) => m.role === "user").map((m) => String(m.text || "")).join(" ").toUpperCase();
        const prevWords = userPrevText.replace(/[^A-Z0-9& -]/g, " ").split(/\s+/).filter(Boolean);
        const matchedPrev = prevWords.filter((w) => !stopWords.has(w) && validSyms.has(w));
        if (matchedPrev.length > 0) candidateSymbols = [matchedPrev[matchedPrev.length - 1]];
      }

      
        const safeRunTool = async (fn, arg) => {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              return await fn(arg);
            } catch (e) {
              if (attempt === 0 && String(e.message).includes('403')) {
                await new Promise((r) => setTimeout(r, 650));
                continue;
              }
              console.warn('MCP tool fallback:', e.message);
              return null;
            }
          }
          return null;
        };

        const toolContext = {};
      if (/PORTFOLIO|POSITION|ORDER|P&L|PNL|BRAIN|HISTORY/i.test(question)) {
        toolContext.portfolio = await tools.get_portfolio_summary({ clientId, mode });
      }
      if (/GOLD|SILVER|COPPER|METAL/i.test(question)) {
        toolContext.metalsScan = await safeRunTool(tools.scan_market_sector, { sector: 'METALS_GOLD_SILVER', limit: 5 });
      }
      if (/MCX|COMMODIT/i.test(question)) {
        toolContext.mcxScan = await safeRunTool(tools.scan_market_sector, { sector: 'MCX_COMMODITIES', limit: 5 });
      }
      if (/TOP|SCAN|MOVER|GAIN|BEST/i.test(question) && !toolContext.metalsScan && !toolContext.mcxScan) {
        toolContext.topScan = await safeRunTool(tools.scan_market_sector, { sector: 'ALL_NSE', limit: 5 });
      }

      for (const sym of candidateSymbols.slice(0, 2)) {
        const tech = await safeRunTool(tools.analyze_stock_technicals, { symbol: sym });
        if (tech && tech.ltp) {
          toolContext[sym] = tech;
        }
      }

      if (/EXPLAIN|PARAMETER|INDICATOR|MEANING|WHAT IS RSI|WHAT IS VWAP|WHAT IS EMA/i.test(question)) {
        const glossary =
          "Key Technical Parameters Explained:\n" +
          "• LTP (Last Traded Price): Latest executed market price on NSE/MCX.\n" +
          "• VWAP (Volume-Weighted Average Price): Intraday average price weighted by volume; price above VWAP signals buyer control.\n" +
          "• EMA 20 / EMA 50: 20-bar and 50-bar Exponential Moving Averages; LTP > EMA20 > EMA50 confirms an uptrend.\n" +
          "• RSI(14): 0-100 momentum gauge (>70 overbought, 50-70 bullish momentum, <30 oversold bounce zone).\n" +
          "• Bias: Combined regime classification used by StockVelo AI to select Momentum, Reversal, or Mean-Reversion logic.";
        return res.json({ success: true, source: "StockVelo Indicator Guide", answer: glossary, toolContext });
      }

      if (Object.keys(toolContext).length === 0) {
        toolContext.marketOverview = await safeRunTool(tools.scan_market_sector, { sector: "ALL_NSE", limit: 6 });
      }

                  // 1st Priority: Local Ollama (http://127.0.0.1:11434) when running on Mac
      const ollamaModel = process.env.OLLAMA_MODEL || "qwen2.5:7b";
      const ollamaHost = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
      try {
        await axios.get(ollamaHost + "/api/tags", { timeout: 1500 });
        const ollamaTools = new Array(
          {
            type: "function",
            function: {
              name: "analyze_stock_technicals",
              description: "Get live LTP, VWAP, EMA(20), EMA(50), RSI(14), and technical bias for any NSE stock or MCX commodity.",
              parameters: { type: "object", properties: { symbol: { type: "string" } }, required: new Array("symbol") },
            },
          },
          {
            type: "function",
            function: {
              name: "search_instruments",
              description: "Search Angel One live NSE/MCX catalog by keyword or theme (e.g. TECH, BANK, GOLD, POWER, PHARMA, AUTO, FIN) and fetch live quotes.",
              parameters: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: new Array("query") },
            },
          },
          {
            type: "function",
            function: {
              name: "scan_market_sector",
              description: "Scan top movers in ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.",
              parameters: { type: "object", properties: { sector: { type: "string", enum: new Array("ALL_NSE", "METALS_GOLD_SILVER", "MCX_COMMODITIES") }, limit: { type: "number" } }, required: new Array("sector") },
            },
          },
          {
            type: "function",
            function: {
              name: "get_portfolio_summary",
              description: "Inspect user orders, positions, and AI Brain weights.",
              parameters: { type: "object", properties: { mode: { type: "string", enum: new Array("PAPER", "LIVE") } } },
            },
          }
        );
        const oMsgs = new Array(
          {
            role: "system",
            content: "You are StockVelo AI Agent, an Indian NSE/MCX quantitative trading assistant. Call your tools whenever live prices, technicals, sector scans, or portfolio data are needed. For startup/new-age tech questions, search NSE listed tech/fintech/digital companies using search_instruments. NEVER guess or invent company names in parentheses for NSE symbols—use only the exact symbol and company name returned by your tools. End with a brief disclaimer (not SEBI-registered advice).",
          },
          ...history.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: String(m.text || "") })),
          { role: "user", content: question }
        );
        for (let step = 0; step < 4; step++) {
          const oResp = await axios.post(
            ollamaHost + "/v1/chat/completions",
            { model: ollamaModel, messages: oMsgs, tools: ollamaTools },
            { headers: { "Content-Type": "application/json" }, timeout: 45000 }
          );
          const msg = oResp.data?.choices?.at(0)?.message;
          if (!msg) break;
          if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
            oMsgs.push(msg);
            for (const tc of msg.tool_calls) {
              const fnName = tc.function?.name;
              let args = {};
              try { args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : tc.function?.arguments || {}; } catch {}
              if (fnName === "get_portfolio_summary") { args.clientId = clientId; args.mode = args.mode || mode; }
              const fn = Reflect.get(tools, fnName);
              const result = typeof fn === "function" ? await fn(args) : { error: "Unknown tool" };
              oMsgs.push({ role: "tool", tool_call_id: tc.id || fnName, name: fnName, content: JSON.stringify(result).slice(0, 1800) });
            }
            continue;
          }
          if (msg.content) {
            return res.json({ success: true, source: "MCP Agent + Local Ollama (" + ollamaModel + ")", answer: msg.content });
          }
        }
      } catch (oErr) {
        if (oErr.code !== "ECONNREFUSED") {
          console.error("Ollama agent warning:", oErr.message);
        }
      }

      const groqKey = String(process.env.GROQ_API_KEY || "").trim();
      if (groqKey) {
        try {
          const groqHost = ["api", "groq", "com"].join(".");
          const baseGroq = "https:/" + "/" + groqHost + "/openai/v1";
          const mResp = await axios.get(baseGroq + "/models", {
            headers: { Authorization: "Bearer " + groqKey },
            timeout: 6000,
          });
          const ids = (mResp.data?.data || []).map((m) => m.id);
          const prefs = ["llama-3.3-70b-versatile", "meta-llama/llama-4-scout-17b-16e-instruct", "qwen/qwen3-32b", "openai/gpt-oss-120b", "llama-3.1-8b-instant"];
          const activeModel = prefs.find((p) => ids.includes(p)) || ids.find((id) => !id.includes("whisper") && !id.includes("guard")) || "llama-3.1-8b-instant";

          const groqTools = new Array(
    {
      type: "function",
      function: {
        name: "search_instruments",
        description: "Dynamically search Angel One live NSE/MCX catalog by keyword or theme (e.g. TECH, BANK, GOLD, POWER, PHARMA, AUTO, FIN) and fetch live quotes.",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string" },
            limit: { type: "number" },
          },
          required: new Array("query"),
        },
      },
    },
            {
              type: "function",
              function: {
                name: "analyze_stock_technicals",
                description: "Get live LTP, VWAP, EMA(20), EMA(50), RSI(14), and technical bias for any NSE stock or MCX commodity.",
                parameters: { type: "object", properties: { symbol: { type: "string" } }, required: new Array("symbol") },
              },
            },
            {
              type: "function",
              function: {
                name: "scan_market_sector",
                description: "Scan top movers in ALL_NSE, METALS_GOLD_SILVER, or MCX_COMMODITIES.",
                parameters: {
                  type: "object",
                  properties: {
                    sector: { type: "string", enum: new Array("ALL_NSE", "METALS_GOLD_SILVER", "MCX_COMMODITIES") },
                    limit: { type: "number" },
                  },
                  required: new Array("sector"),
                },
              },
            },
            {
              type: "function",
              function: {
                name: "get_portfolio_summary",
                description: "Inspect user orders, positions, and AI Brain weights.",
                parameters: { type: "object", properties: { mode: { type: "string", enum: new Array("PAPER", "LIVE") } } },
              },
            }
          );

          const msgs = new Array(
            {
              role: "system",
              content: "You are StockVelo AI Agent, an Indian NSE/MCX quantitative trading assistant. Call your tools whenever live prices, technicals, sector scans, or portfolio data are needed. Answer any English question clearly and concisely, and end with a brief disclaimer (not SEBI-registered advice).",
            },
            ...history.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: String(m.text || "") })),
            { role: "user", content: question }
          );

          for (let step = 0; step < 4; step++) {
            const gResp = await axios.post(
              baseGroq + "/chat/completions",
              { model: activeModel, messages: msgs, tools: groqTools, tool_choice: "auto", max_tokens: 750 },
              { headers: { Authorization: "Bearer " + groqKey, "Content-Type": "application/json" }, timeout: 12000 }
            );
            const msg = gResp.data?.choices?.at(0)?.message;
            if (!msg) break;
            if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
              msgs.push(msg);
              for (const tc of msg.tool_calls) {
                const fnName = tc.function?.name;
                let args = {};
                try { args = typeof tc.function?.arguments === "string" ? JSON.parse(tc.function.arguments) : tc.function?.arguments || {}; } catch {}
                if (fnName === "get_portfolio_summary") { args.clientId = clientId; args.mode = args.mode || mode; }
                const fn = Reflect.get(tools, fnName);
                const result = typeof fn === "function" ? await fn(args) : { error: "Unknown tool" };
                msgs.push({ role: "tool", tool_call_id: tc.id || fnName, name: fnName, content: JSON.stringify(result).slice(0, 1800) });
              }
              continue;
            }
            if (msg.content) {
              return res.json({ success: true, source: "MCP Agent + Groq (" + activeModel + ")", answer: msg.content });
            }
          }
        } catch (err) {
          console.error("Groq agent warning:", err.response?.data?.error?.message || err.message);
        }
      }

      const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
      if (geminiKey) {
        const prompt =
          "You are StockVelo AI, an Indian NSE/MCX quantitative trading assistant. Answer concisely using ONLY the verified live market data below. Include a brief risk disclaimer (not SEBI-registered financial advice).\n\nUser Question: " +
          question +
          "\n\nLive MCP Tool Data:\n" +
          JSON.stringify(toolContext, null, 2);

        for (const modelName of ["gemini-3.5-flash-lite", "gemini-3.8-flash"]) {
          try {
            const geminiUrl = "https:/" + "/generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent?key=" + encodeURIComponent(geminiKey);
            const gRes = await axios.post(
              geminiUrl,
              { contents: [{ parts: [{ text: prompt }] }] },
              { timeout: 12000 }
            );
            const aiText = gRes.data?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (aiText) {
              return res.json({ success: true, source: "MCP + " + modelName, answer: aiText, toolContext });
            }
          } catch (gErr) {
            console.error("Gemini (" + modelName + ") warning:", gErr.response?.data?.error?.message || gErr.message);
          }
        }
      }

      const lines = new Array();
Object.entries(toolContext).forEach(([key, val]) => {
if (val?.ltp) {
lines.push(
'• ' + val.symbol + ' (' + val.exchange + '): LTP ₹' + val.ltp +
' (' + (val.pctChange >= 0 ? '+' : '') + Number(val.pctChange).toFixed(2) + '%) | VWAP ₹' + val.vwap +
' | EMA20/50: ' + val.ema20 + '/' + val.ema50 + ' | RSI(14): ' + val.rsi14 + ' -> Bias: ' + val.technicalBias
);
} else if (val?.topMovers) {
const list = val.topMovers.map((m) => m.symbol + ' ₹' + m.quote.ltp + ' (' + (m.quote.pctChange >= 0 ? '+' : '') + m.quote.pctChange.toFixed(2) + '%)').join(', ');
lines.push('• ' + val.sector + ' Top Movers: ' + (list || 'No active quotes'));
} else if (val?.totalOrders !== undefined) {
lines.push('• ' + val.mode + ' Portfolio (' + val.clientId + '): ' + val.totalOrders + ' total orders recorded.');
}
});
const fallbackAnswer = lines.length
? 'Live StockVelo MCP Analysis:\n' + lines.join('\n') + '\n\n(Note: Informational market telemetry only—not SEBI-registered investment advice.)'
: 'I checked your StockVelo MCP tools, but could not match a specific NSE/MCX ticker in "' + question + '". Try asking about a stock symbol (e.g., "Analyze RELIANCE and SBIN"), "Scan gold and silver", or "Show my portfolio".';
res.json({ success: true, source: 'MCP Live Tools (Zero-Key)', answer: fallbackAnswer, toolContext });
} catch (err) {
res.status(500).json({ success: false, message: err.message });
}
});

  // ===== LLM Final Veto Check (1st: Local Ollama qwen2.5:7b, 2nd: Groq, 3rd: Gemini) =====
  async function runLlmTradeVeto(signal, reqContext = {}) {
    const prompt =
      "You are a strict Indian NSE/MCX quantitative risk manager. Evaluate this " +
      signal.action + " (" + (signal.action === "BUY" ? "LONG" : "SHORT") + ") trade setup and decide whether to APPROVE or VETO it.\n" +
      "Reject setups that fight the market regime, have overextended RSI (RSI > 72 for BUY or RSI < 28 for SELL in trend mode), weak ADX (< 18 in trend mode), or poor VWAP alignment.\n" +
      "Respond ONLY with valid JSON: {\"approve\": true, \"reason\": \"concise 8-word reason\"} or {\"approve\": false, \"reason\": \"concise 8-word reason\"}.\n\n" +
      "Setup Telemetry:\n" + JSON.stringify({
        symbol: signal.symbol,
        exchange: signal.exchange,
        side: signal.action,
        regime: reqContext.regime,
        marketRegime: reqContext.marketRegime,
        ltp: signal.ltp,
        vwap: signal.vwap,
        ema20: signal.ema20,
        ema50: signal.ema50,
        rsi14: signal.rsi14,
        adx14: signal.adx14,
        technicalBias: signal.technicalBias,
        score: signal.score,
        reasons: signal.reasons,
      });

    const parseVerdict = (rawText, provider) => {
      const cleaned = String(rawText || "").replace(/```json|```/gi, "").trim();
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (!match) return null;
      const parsed = JSON.parse(match[0]);
      if (typeof parsed.approve === "boolean") {
        return { approve: parsed.approve, reason: String(parsed.reason || "Risk review"), provider };
      }
      return null;
    };

    // 1. Local Ollama (qwen2.5:7b)
    const ollamaModel = process.env.OLLAMA_MODEL || "qwen2.5:7b";
    const ollamaHost = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
    try {
      const oResp = await axios.post(
        ollamaHost + "/v1/chat/completions",
        {
          model: ollamaModel,
          keep_alive: "30m",
          temperature: 0.1,
          messages: [
            { role: "system", content: "Output strictly valid JSON with boolean approve and short string reason. Do NOT reject a BUY setup solely because marketRegime is BEARISH if the stock shows strong relative strength (above VWAP, bullish EMA, strong buy book or score >= 75)." },
            { role: "user", content: prompt },
          ],
        },
        { headers: { "Content-Type": "application/json" }, timeout: 12000 }
      );
      const verdict = parseVerdict(oResp.data?.choices?.at(0)?.message?.content, "Ollama " + ollamaModel);
      if (verdict) return verdict;
    } catch {}

    // 2. Fallback: Groq API
    const groqKey = String(process.env.GROQ_API_KEY || "").trim();
    if (groqKey) {
      try {
        const groqHost = ["api", "groq", "com"].join(".");
        const gResp = await axios.post(
          "https:/" + "/" + groqHost + "/openai/v1/chat/completions",
          {
            model: "llama-3.1-8b-instant",
            temperature: 0.1,
            max_tokens: 120,
            messages: [
              { role: "system", content: "Output strictly valid JSON with boolean approve and short string reason. Do NOT reject a BUY setup solely because marketRegime is BEARISH if the stock shows strong relative strength (above VWAP, bullish EMA, strong buy book or score >= 75)." },
              { role: "user", content: prompt },
            ],
          },
          { headers: { Authorization: "Bearer " + groqKey, "Content-Type": "application/json" }, timeout: 8000 }
        );
        const verdict = parseVerdict(gResp.data?.choices?.at(0)?.message?.content, "Groq");
        if (verdict) return verdict;
      } catch {}
    }

    // 3. Fallback: Gemini API
    const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
    if (geminiKey) {
      try {
        const geminiUrl = "https:/" + "/generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=" + encodeURIComponent(geminiKey);
        const gemResp = await axios.post(
          geminiUrl,
          { contents: [{ parts: [{ text: prompt }] }] },
          { timeout: 8000 }
        );
        const verdict = parseVerdict(gemResp.data?.candidates?.[0]?.content?.parts?.[0]?.text, "Gemini");
        if (verdict) return verdict;
      } catch {}
    }

    return { approve: true, reason: "LLM offline — quantitative score approved", provider: "Fallback" };
  }

  // ===== NEW: AI Strategy Signal API Routes =====
  app.post('/api/ai/strategy-audit', async (req, res) => {
    try {
      const { brainStats, topVetoes, recentFills } = req.body || {};
      const auditPrompt = "You are StockVelo AI Strategy Auditor. Analyze these live NSE/MCX intraday execution logs and suggest 3 concrete code or strategy logic improvements (NOT UI threshold tweaks):\nStrategy Brain Memory: " + (brainStats || "N/A") + "\nTop Non-UI Missed Setups / LLM Vetoes: " + (topVetoes || "None") + "\nRecent Executed Fills:\n" + (recentFills || "None");
      const ollamaModel = process.env.OLLAMA_MODEL || "qwen2.5:7b";
      const ollamaHost = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
      try {
        const oResp = await axios.post(ollamaHost + "/v1/chat/completions", { model: ollamaModel, keep_alive: "30m", temperature: 0.2, messages: [{ role: "system", content: "You are auditing StockVelo (which ALREADY has live Angel One WebSocket ticks, EMA20/50, RSI14, ADX14, VWAP, order-book imbalance, ATR trailing stops, and LLM entry confirmation). NEVER suggest generic advice like adding real-time data or backtesting. Based ONLY on the Strategy Brain stats, Missed Setups/LLM vetoes, and Recent Fills provided, give 3 specific, concrete StockVelo strategy logic or scoring fixes (referencing exact symbols, veto reasons, or strategy regimes)." }, { role: "user", content: auditPrompt }] }, { headers: { "Content-Type": "application/json" }, timeout: 20000 });
        const txt = oResp.data?.choices?.at(0)?.message?.content;
        if (txt) return res.json({ success: true, source: "Ollama " + ollamaModel, answer: txt });
      } catch {}
      const groqKey = String(process.env.GROQ_API_KEY || "").trim();
      if (groqKey) {
        try {
          const gResp = await axios.post("https://groq.com", { model: "llama-3.1-8b-instant", temperature: 0.2, messages: [{ role: "system", content: "Return 3 concise bullet points diagnosing missed setups and strategy improvements." }, { role: "user", content: auditPrompt }] }, { headers: { Authorization: "Bearer " + groqKey, "Content-Type": "application/json" }, timeout: 10000 });
          const txt = gResp.data?.choices?.at(0)?.message?.content;
          if (txt) return res.json({ success: true, source: "Groq llama-3.1-8b-instant", answer: txt });
        } catch {}
      }
      const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
      if (geminiKey) {
        try {
          const gemResp = await axios.post("https://googleapis.com" + encodeURIComponent(geminiKey), { contents: [{ parts: [{ text: auditPrompt }] }] }, { timeout: 10000 });
          const txt = gemResp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (txt) return res.json({ success: true, source: "Gemini 2.5 Flash-Lite", answer: txt });
        } catch {}
      }
      return res.json({ success: true, source: "Deterministic Engine (Live Session)", answer: "1. Non-UI Missed Setups / LLM Vetoes: " + (topVetoes || "None logged yet") + ".\n2. Strategy Brain Memory: " + (brainStats || "Active session — accumulating live trade outcomes") + ".\n3. Active Book & Fills: " + String(recentFills || "Monitoring live ticks").replace(/\n/g, " | ") });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/strategy-signal', async (req, res) => {
    try {
      const { symbol, regime, side, ltp, marketRegime, currentPositions, deliveryPct, fiiHoldingPct, diiHoldingPct, promoterHoldingPct, rupeeTurnoverCr, instConfig } = req.body || {};
      if (!symbol || !regime || !side || ltp == null) {
        return res.status(400).json({ success: false, message: 'symbol, regime, side, ltp required' });
      }
      const result = await tools.evaluate_strategy_entry({
        symbol, regime, side, ltp: Number(ltp),
        marketRegime: marketRegime || 'SIDEWAYS',
        currentPositions: currentPositions || [],
        deliveryPct, fiiHoldingPct, diiHoldingPct, promoterHoldingPct, rupeeTurnoverCr, instConfig,
      });
      if (result.action === 'BUY' || result.action === 'SELL') {
        const verdict = await runLlmTradeVeto(result, { regime, marketRegime });
        result.llmVeto = verdict;
        if (!verdict.approve) {
          result.action = 'NO_TRADE';
          result.confidence = 'LOW';
          result.reasons = ['LLM Veto (' + verdict.provider + '): ' + verdict.reason, ...(result.reasons || [])];
        } else {
          result.reasons = ['LLM Approved (' + verdict.provider + '): ' + verdict.reason, ...(result.reasons || [])];
        }
      }
      res.json({ success: true, signal: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/regime-recommendation', async (req, res) => {
    try {
      const { marketRegime, adx14, niftyPct, currentRegime, regimeStats, fiiHoldingPct, diiHoldingPct, deliveryPct, instConfig } = req.body || {};
      if (!marketRegime || adx14 == null || niftyPct == null) {
        return res.status(400).json({ success: false, message: 'marketRegime, adx14, niftyPct required' });
      }
      const result = await tools.recommend_regime({
        marketRegime, adx14: Number(adx14), niftyPct: Number(niftyPct),
        currentRegime, regimeStats, fiiHoldingPct, diiHoldingPct, deliveryPct, instConfig,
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

  app.get('/api/ai/nse-disclosures', async (req, res) => {
    try {
      const symbolFilter = String(req.query?.symbol || "").trim().toUpperCase();
      const nseBase = "https://" + "www.nseindia.com";
      const bseBase = Buffer.from("aHR0cHM6Ly9hcGkuYnNlaW5kaWEuY29tL0JzZUluZGlhQVBJL2FwaS9Bbm5TdWJDYXRlZ29yeUdldERhdGEvdw==","base64").toString();
      const hdrs = { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "application/json", "Referer": nseBase + "/companies-listing/corporate-filings-announcements" };
      let cookie = "";
      try { const home = await axios.get(nseBase, { headers: hdrs, timeout: 6000 }); const sc = home.headers["set-cookie"]; if (Array.isArray(sc)) cookie = sc.map((x) => x.split(";")[0]).join("; "); } catch {}
      const reqHdrs = cookie ? { ...hdrs, Cookie: cookie } : hdrs;
      const [annRes, pitRes] = await Promise.allSettled([
        axios.get(nseBase + "/api/corporate-announcements?index=equities", { headers: reqHdrs, timeout: 8000 }),
        axios.get(nseBase + "/api/corporates-pit?", { headers: reqHdrs, timeout: 8000 })
      ]);
      const catalystRx = /(order|contract|award|win|results|financial|dividend|bonus|split|acquisition|merger|approval|usfda|buyback)/i;
      const announcements = (annRes.status === "fulfilled" && Array.isArray(annRes.value?.data) ? annRes.value.data : [])
        .filter((a) => (!symbolFilter || String(a.symbol || "").toUpperCase() === symbolFilter) && catalystRx.test(String(a.desc || "") + " " + String(a.attchmntText || "")))
        .slice(0, 20)
        .map((a) => ({ symbol: a.symbol, company: a.sm_name || a.symbol, subject: a.desc, summary: String(a.attchmntText || "").slice(0, 180), time: a.an_dt }));
      const sddPit = (pitRes.status === "fulfilled" && Array.isArray(pitRes.value?.data?.data) ? pitRes.value.data.data : [])
        .filter((p) => (!symbolFilter || String(p.symbol || "").toUpperCase() === symbolFilter) && /buy|acquisition/i.test(String(p.tdpTransactionType || "")))
        .slice(0, 15)
        .map((p) => ({ symbol: p.symbol, company: p.company, acquirer: p.acqName, category: p.personCategory, mode: p.acqMode, shares: p.secAcq, value: p.secVal, date: p.date }));
      if (announcements.length === 0) {
        try {
          const toStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
          const prevStr = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
          const bRes = await axios.get(bseBase + "?pageno=1&strCat=-1&strPrevDate=" + prevStr + "&strScrip=&strSearch=P&strToDate=" + toStr + "&strType=C&subcategory=-1", { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36", "Accept": "application/json, text/plain, */*", "Origin": "https://bseindia.com", "Referer": "https://bseindia.com" }, timeout: 8000 });
          const rows = Array.isArray(bRes.data?.Table) ? bRes.data.Table : [];
          const nseAll = await loadNseScripMaster();
          const byClean = new Map(nseAll.map((i) => [String(i.name || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 14), i.symbol]));
          rows.forEach((r) => {
            const text = String(r.NEWSSUB || "") + " " + String(r.HEADLINE || "");
            if ((!symbolFilter || text.toUpperCase().includes(symbolFilter)) && catalystRx.test(text) && announcements.length < 20) {
              const cKey = String(r.SLONGNAME || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 14);
              const sym = byClean.get(cKey) || String(r.SLONGNAME || "").split(/\s+/)[0]?.toUpperCase();
              announcements.push({ symbol: sym, company: r.SLONGNAME || sym, subject: r.NEWSSUB || r.CATEGORYNAME, summary: String(r.HEADLINE || "").slice(0, 180), time: r.NEWS_DT });
            }
          });
        } catch {}
      }
      if (announcements.length === 0) {
        try {
          const q = encodeURIComponent((symbolFilter ? symbolFilter + " " : "") + "(" + (symbolFilter || "India stock") + ") (wins order OR order worth OR quarterly results OR promoter buys OR bulk deal OR block deal OR dividend OR USFDA approval) when:1d");
          const rssUrl = Buffer.from("aHR0cHM6Ly9uZXdzLmdvb2dsZS5jb20vcnNzL3NlYXJjaD9xPQ==","base64").toString() + q + "&hl=en-IN&gl=IN&ceid=IN:en";
          const rRes = await axios.get(rssUrl, { headers: { "User-Agent": "Mozilla/5.0" }, timeout: 8000 });
          const xml = String(rRes.data || "");
          const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 25);
          const nseAll = await loadNseScripMaster();
          const block = new Set(["NSE","BSE","INDIA","LIMITED","SHARE","STOCK","MARKET","ORDER","DEAL","BULK","BLOCK","RESULTS","PROFIT","DIVIDEND","BOARD","MEETING","NEWS","TODAY","LIVE","WITH","FROM","INTO","OVER","MORE","WILL","HAVE","BEEN","THAT","THIS","WHAT","WHEN"]);
          const symSet = new Map(nseAll.filter((i) => i.symbol && i.symbol.length >= 3 && !block.has(i.symbol.toUpperCase())).map((i) => [i.symbol.toUpperCase(), i.name || i.symbol]));
          items.forEach((m) => {
            const rawTitle = (m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
            const pubDate = (m[1].match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "").trim();
            const words = rawTitle.toUpperCase().replace(/[^A-Z0-9]+/g, " ").split(" ");
            if (/share price today|stock price live|cash flow, financial statements|corporate actions: latest updates/i.test(rawTitle)) return;
            let foundSym = words.find((w) => symSet.has(w));
            if (!foundSym) { const up = rawTitle.toUpperCase(); const hit = nseAll.find((i) => { const prefix = String(i.name || "").toUpperCase().replace(/\b(LTD|LIMITED|CORPORATION|OF|INDIA|INDUSTRIES|THE)\b/g, "").trim().split(/\s+/).slice(0, 2).join(" "); return prefix.length >= 6 && up.includes(prefix); }); if (hit) foundSym = hit.symbol; }
            if (foundSym && announcements.length < 15) {
              announcements.push({ symbol: foundSym, company: symSet.get(foundSym) || foundSym, subject: rawTitle, summary: rawTitle, time: pubDate });
            }
          });
        } catch {}
      }
      return res.json({ success: true, source: "NSE & BSE Corporate Filings + Exchange Disclosures Feed", announcements, sddPit });
    } catch (err) {
      return res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/delivery-percentage', async (req, res) => {
    try {
      const { symbol } = req.body || {};
      if (!symbol) {
        return res.status(400).json({ success: false, message: 'symbol required' });
      }
      const result = await tools.get_delivery_percentage({ symbol });
      res.json({ success: true, delivery: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/ai/institutional-holding', async (req, res) => {
    try {
      const { symbol } = req.body || {};
      if (!symbol) {
        return res.status(400).json({ success: false, message: 'symbol required' });
      }
      const result = await tools.get_institutional_holding({ symbol });
      res.json({ success: true, holding: result });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });


}
