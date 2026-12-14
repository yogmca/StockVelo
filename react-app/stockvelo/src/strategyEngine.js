export function calcEMA(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function calcRSI(values, period = 14) {
  if (values.length < 2) return 50;
  const slice = values.slice(-(period + 1));
  let gains = 0;
  let losses = 0;
  for (let i = 1; i < slice.length; i++) {
    const diff = slice[i] - slice[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

export function calcBollinger(values, period = 20, mult = 2) {
  const slice = values.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance = slice.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return { upper: mean + mult * std, middle: mean, lower: mean - mult * std };
}

export function calcATR(values, period = 14) {
  if (values.length < 2) return values[0] * 0.005 || 1;
  const slice = values.slice(-(period + 1));
  let trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    trSum += Math.abs(slice[i] - slice[i - 1]);
  }
  return trSum / (slice.length - 1);
}

export function calcADX(values, period = 14) {
  if (values.length < 4) return 22;
  const slice = values.slice(-(period + 1));
  let plusDM = 0, minusDM = 0, trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const diff = slice[i] - slice[i - 1];
    if (diff > 0) plusDM += diff;
    else minusDM += Math.abs(diff);
    trSum += Math.abs(diff);
  }
  if (trSum === 0) return 15;
  const plusDI = (plusDM / trSum) * 100;
  const minusDI = (minusDM / trSum) * 100;
  const denom = plusDI + minusDI;
  return denom === 0 ? 15 : (Math.abs(plusDI - minusDI) / denom) * 100;
}

export function computeIndicators(history, tick, fallbackPrice) {
  const ltp = tick?.ltp ?? fallbackPrice ?? 0;
  const series = history && history.length > 0 ? history : [ltp];
  return {
    ltp,
    count: series.length,
    minBars: 15,
    ema20: calcEMA(series, 20),
    ema50: calcEMA(series, 50),
    rsi14: calcRSI(series, 14),
    adx14: calcADX(series, 14),
    atr14: calcATR(series, 14),
    bb: calcBollinger(series, 20, 2),
    vwap: tick?.vwap > 0 ? tick.vwap : tick?.open || ltp,
    orbHigh: tick?.orbHigh ?? Math.max(...series.slice(0, 15)),
    orbLow: tick?.orbLow ?? Math.min(...series.slice(0, 15)),
  };
}

export function evaluateStrategySignal({ strategyType, productType, config, ind, tick, pos, peakPrice }) {
  const canShort = Boolean(config.allowShortSell) && productType === "INTRADAY";
  const { ltp, ema20, ema50, rsi14, adx14, atr14, bb, vwap, orbHigh, orbLow } = ind;
  const imbalance = tick?.buySellImbalance ?? 0;
  const volRatio = tick?.volRatio ?? 1.6;
  const netQty = pos?.netQty ?? 0;

  // 1. EXIT LONG POSITION (SELL)
  if (netQty > 0) {
    const profitPct = ((ltp - pos.avgPrice) / pos.avgPrice) * 100;
    const atrTrailStop = peakPrice - atr14 * config.atrMultiplier;
    if (profitPct >= config.targetProfitPct) return { action: 'SELL', isExit: true, reason: 'Long Target Profit (+' + profitPct.toFixed(2) + '%)' };
    if (strategyType === 'MEAN_REVERSION' && ltp >= bb.middle && profitPct > 0.2) return { action: 'SELL', isExit: true, reason: 'Mean Reversion Target hit' };
    if (strategyType === 'VWAP_PULLBACK' && ltp < vwap && profitPct > 0.15) return { action: 'SELL', isExit: true, reason: 'Opposite VWAP close' };
    if ((strategyType === 'ORB' || strategyType === 'TOP_RISING_REVERSAL') && peakPrice > pos.avgPrice && ltp <= atrTrailStop) return { action: 'SELL', isExit: true, reason: 'ATR Trailing Stop hit' };
    if (profitPct <= -config.hardStopLossPct) return { action: 'SELL', isExit: true, reverseTo: (strategyType === 'TOP_RISING_REVERSAL' && canShort) ? 'SELL' : null, reason: 'Long Reversal Stop (' + profitPct.toFixed(2) + '%)' };
    if (strategyType === 'AGGRESSIVE_MOMENTUM_GAMBLE') {
    if ((ind.count || 0) < (ind.minBars || 15)) return null;
    const minBuyRsi = Number(config.rsiBuyThreshold ?? 55);
    const maxSellRsi = 100 - minBuyRsi;
    const minTrendAdx = Number(config.adxTrendMin ?? 22);
    const minSpike = Number(config.minVolSpike ?? 1.2);
    const vwapSpreadPct = vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0;
    if (ltp > vwap && ltp >= ema20 && rsi14 >= minBuyRsi && adx14 >= minTrendAdx && volRatio >= minSpike) {
      return { action: 'BUY', isExit: false, reason: 'Momentum Gamble Long (+' + vwapSpreadPct.toFixed(2) + '% vs VWAP | RSI=' + rsi14.toFixed(1) + ' | ADX=' + adx14.toFixed(1) + ')' };
    }
    if (canShort && ltp < vwap && ltp <= ema20 && rsi14 <= maxSellRsi && adx14 >= minTrendAdx && volRatio >= minSpike) {
      return { action: 'SELL', isExit: false, reason: 'Momentum Gamble Short (' + vwapSpreadPct.toFixed(2) + '% vs VWAP | RSI=' + rsi14.toFixed(1) + ' | ADX=' + adx14.toFixed(1) + ')' };
    }
  }

  return null;
  }

  // 2. EXIT SHORT POSITION (BUY TO COVER)
  if (netQty < 0) {
    const profitPct = ((pos.avgPrice - ltp) / pos.avgPrice) * 100;
    if (profitPct >= config.targetProfitPct) return { action: 'BUY', isExit: true, reason: 'Short Target Profit (+' + profitPct.toFixed(2) + '%)' };
    if (strategyType === 'MEAN_REVERSION' && ltp <= bb.middle && profitPct > 0.2) return { action: 'BUY', isExit: true, reason: 'Short Mean Reversion Target hit' };
    if (profitPct <= -config.hardStopLossPct) return { action: 'BUY', isExit: true, reason: 'Short Stop-Loss (' + profitPct.toFixed(2) + '%)' };
    return null;
  }

  // 3. NEW ENTRY (LONG BUY OR SHORT SELL)
  
  if (strategyType === "TOP_RISING_REVERSAL") {
    const pctGain = tick?.pctChange ?? (vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0);
    // Buy rising stock above VWAP
    if (pctGain >= 0.8 && ltp >= vwap && rsi14 >= config.rsiBuyThreshold && imbalance >= config.minBuyImbalancePct) {
      return { action: "BUY", isExit: false, reason: "Top Rising BUY (+" + pctGain.toFixed(2) + "%) | RSI=" + rsi14.toFixed(1) };
    }
    // Reverse Short SELL only when stock breaks below VWAP with downward momentum in INTRADAY
    if (canShort && pctGain <= -0.8 && ltp < vwap && rsi14 <= (100 - config.rsiBuyThreshold) && imbalance <= -config.minBuyImbalancePct) {
      return { action: "SELL", isExit: false, reason: "Reversal Short SELL (" + pctGain.toFixed(2) + "%) | RSI=" + rsi14.toFixed(1) };
    }
  }

  if (strategyType === 'VWAP_PULLBACK') {
    if (ema20 >= ema50 && ltp >= vwap && rsi14 >= config.rsiBuyThreshold && volRatio >= config.minVolSpike && imbalance >= config.minBuyImbalancePct) {
      return { action: 'BUY', isExit: false, reason: 'Bullish VWAP Pullback | RSI=' + rsi14.toFixed(1) };
    }
    if (canShort && ema20 < ema50 && ltp < vwap && rsi14 <= (100 - config.rsiBuyThreshold) && imbalance <= -config.minBuyImbalancePct) {
      return { action: 'SELL', isExit: false, reason: 'Bearish VWAP Breakdown | RSI=' + rsi14.toFixed(1) };
    }
  }

  if (strategyType === 'ORB') {
    if (ltp > orbHigh && adx14 >= config.adxTrendMin && volRatio >= config.minVolSpike) {
      return { action: 'BUY', isExit: false, reason: 'ORB Bullish Breakout > ₹' + orbHigh.toFixed(2) };
    }
    if (canShort && ltp < orbLow && adx14 >= config.adxTrendMin && volRatio >= config.minVolSpike) {
      return { action: 'SELL', isExit: false, reason: 'ORB Bearish Breakdown < ₹' + orbLow.toFixed(2) };
    }
  }

  if (strategyType === 'MEAN_REVERSION') {
    if (adx14 < config.adxSidewaysMax && ltp <= bb.lower && rsi14 <= config.rsiOversold) {
      return { action: 'BUY', isExit: false, reason: 'Oversold Lower BB Buy | RSI=' + rsi14.toFixed(1) };
    }
    if (canShort && adx14 < config.adxSidewaysMax && ltp >= bb.upper && rsi14 >= (100 - config.rsiOversold)) {
      return { action: 'SELL', isExit: false, reason: 'Overbought Upper BB Short | RSI=' + rsi14.toFixed(1) };
    }
  }

  if (strategyType === 'AGGRESSIVE_MOMENTUM_GAMBLE') {
    if ((ind.count || 0) < (ind.minBars || 15)) return null;
    const minBuyRsi = Number(config.rsiBuyThreshold ?? 55);
    const maxSellRsi = 100 - minBuyRsi;
    const minTrendAdx = Number(config.adxTrendMin ?? 20);
    const minSpike = Number(config.minVolSpike ?? 1.2);
    const vwapSpreadPct = vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0;
    if (ltp > vwap && ltp >= ema20 && rsi14 >= minBuyRsi && adx14 >= minTrendAdx && volRatio >= minSpike) {
      return { action: 'BUY', isExit: false, reason: 'Momentum Gamble Long (+' + vwapSpreadPct.toFixed(2) + '% vs VWAP | RSI=' + rsi14.toFixed(1) + ' | ADX=' + adx14.toFixed(1) + ')' };
    }
    if (canShort && ltp < vwap && ltp <= ema20 && rsi14 <= maxSellRsi && adx14 >= minTrendAdx && volRatio >= minSpike) {
      return { action: 'SELL', isExit: false, reason: 'Momentum Gamble Short (' + vwapSpreadPct.toFixed(2) + '% vs VWAP | RSI=' + rsi14.toFixed(1) + ' | ADX=' + adx14.toFixed(1) + ')' };
    }
  }

  // 6. TREND_FOLLOWER — Pyramids into strong trends, exits on dip or trailing stop
  if (strategyType === 'TREND_FOLLOWER') {
    const pctChange = tick?.pctChange ?? (vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0);
    const minPct = Number(config.trendMinPctChange ?? 0.5);
    const targetPct = Number(config.trendTargetPct ?? 1.0);
    const trailPct = Number(config.trendTrailPct ?? 0.8);
    const maxPyramid = Number(config.trendMaxPyramid ?? 3);
    const trendEma = ind.ema20 || ltp;
    const maxPyramidQty = Math.floor((config.maxCapitalPerTrade || 15000) * maxPyramid / ltp);

    // ----- EXIT LONG (SELL) -----
    if (netQty > 0) {
      const profitPct = ((ltp - pos.avgPrice) / pos.avgPrice) * 100;
      const trailStop = peakPrice * (1 - trailPct / 100);
      if (profitPct >= targetPct) {
        return { action: 'SELL', isExit: true, reason: 'Trend Follower Long Target (+' + profitPct.toFixed(2) + '%)' };
      }
      if (ltp < trendEma && profitPct > 0) {
        return { action: 'SELL', isExit: true, reason: 'Trend Follower Long Trend-Break (below EMA20)' };
      }
      if (ltp <= trailStop) {
        return { action: 'SELL', isExit: true, reason: 'Trend Follower Long Trailing Stop' };
      }
      if (profitPct <= -config.hardStopLossPct) {
        return { action: 'SELL', isExit: true, reason: 'Trend Follower Long Hard Stop (' + profitPct.toFixed(2) + '%)' };
      }
    }

    // ----- EXIT SHORT (BUY TO COVER) -----
    if (netQty < 0) {
      const profitPct = ((pos.avgPrice - ltp) / pos.avgPrice) * 100;
      const trailStop = peakPrice * (1 + trailPct / 100);
      if (profitPct >= targetPct) {
        return { action: 'BUY', isExit: true, reason: 'Trend Follower Short Target (+' + profitPct.toFixed(2) + '%)' };
      }
      if (ltp > trendEma && profitPct > 0) {
        return { action: 'BUY', isExit: true, reason: 'Trend Follower Short Trend-Break (above EMA20)' };
      }
      if (ltp >= trailStop) {
        return { action: 'BUY', isExit: true, reason: 'Trend Follower Short Trailing Stop' };
      }
      if (profitPct <= -config.hardStopLossPct) {
        return { action: 'BUY', isExit: true, reason: 'Trend Follower Short Hard Stop (' + profitPct.toFixed(2) + '%)' };
      }
    }

    // ----- ENTRY / PYRAMID LONG (trending up) -----
    if (pctChange >= minPct) {
      if (netQty < 0) return null; // Do not open Long while Short — close Short first via exit logic
      if (netQty > 0 && Math.abs(netQty) >= maxPyramidQty) return null;
      return { action: 'BUY', isExit: false, reason: 'Trend Follower ' + (netQty > 0 ? 'Pyramid ' : '') + 'Long (+' + pctChange.toFixed(2) + '%)' };
    }

    // ----- ENTRY / PYRAMID SHORT (trending down) -----
    if (canShort && pctChange <= -minPct) {
      if (netQty > 0) return null; // Do not open Short while Long — close Long first via exit logic
      if (netQty < 0 && Math.abs(netQty) >= maxPyramidQty) return null;
      return { action: 'SELL', isExit: false, reason: 'Trend Follower ' + (netQty < 0 ? 'Pyramid ' : '') + 'Short (' + pctChange.toFixed(2) + '%)' };
    }
  }

  // ===== STRICT MOMENTUM FALLBACK: Only high-conviction, liquid, volatile setups =====
  if (netQty === 0 && ltp > 0 && vwap > 0) {
    const sym = String(tick?.symbol || '').toUpperCase();
    const isEtfOrIndex = /(BEES|IETF|ETF|CASE|SML250|NIFTY|SENSEX|MIDCAP|SMALLCAP|LIQUID)/i.test(sym);
    const atrPct = ind?.atr14 > 0 ? (ind.atr14 / ltp) * 100 : 0;
    const pctChange = tick?.pctChange ?? (vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0);
    const rsiOk = rsi14 >= 52 && rsi14 <= 70;
    const strongMomentum = pctChange >= 0.5 && imbalance >= 12 && ltp > vwap * 1.002 && ema20 > ema50;
    const enoughVolatility = atrPct >= 0.45 && adx14 >= 20;

    if (!isEtfOrIndex && rsiOk && strongMomentum && enoughVolatility) {
      return {
        action: 'BUY',
        isExit: false,
        reason: 'High-conviction momentum BUY (' + pctChange.toFixed(2) + '% | RSI=' + rsi14.toFixed(1) + ' | Imb=+' + imbalance.toFixed(1) + '% | ATR=' + atrPct.toFixed(2) + '%)',
      };
    }
  }

  return null;
}

// ===== Professional Stock Scoring System =====
// Scores a candidate trade from 0-100 based on trend strength, volume, RSI, ADX, and VWAP alignment
// Returns { score, confidence, reasons } — only take trades with score >= minScore (default 60)
export function scoreTradeSetup({ strategyType, ind, tick, pos, marketRegime = 'SIDEWAYS', canShort = false }) {
  const { ltp, ema20, ema50, rsi14, adx14, atr14, bb, vwap } = ind;
  const imbalance = tick?.buySellImbalance ?? 0;
  const volRatio = tick?.volRatio ?? 1.0;
  const pctChange = tick?.pctChange ?? (vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0);
  const netQty = pos?.netQty ?? 0;

  let score = 0;
  const reasons = [];

  // --- Trend Alignment (0-25 points) ---
  const vwapSpreadPct = vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0;
  const emaAlignment = ema20 > 0 && ema50 > 0 ? (ema20 > ema50 ? 1 : ema20 < ema50 ? -1 : 0) : 0;

  if (strategyType === 'MEAN_REVERSION') {
    // Mean reversion: buy oversold (low RSI), short overbought (high RSI)
    if (rsi14 <= 30) { score += 20; reasons.push('Oversold RSI'); }
    else if (rsi14 <= 40) { score += 10; reasons.push('Near-oversold RSI'); }
    if (rsi14 >= 70) { score += 20; reasons.push('Overbought RSI'); }
    else if (rsi14 >= 60) { score += 10; reasons.push('Near-overbought RSI'); }
    if (adx14 < 20) { score += 5; reasons.push('Sideways ADX'); }
  } else {
    // Trend following: buy above VWAP/EMA, short below
    if (ltp > vwap && vwapSpreadPct > 0.3) { score += 15; reasons.push('Above VWAP'); }
    if (ltp > ema20 && emaAlignment === 1) { score += 10; reasons.push('Bullish EMA stack'); }
    if (ltp < vwap && vwapSpreadPct < -0.3) { score += 15; reasons.push('Below VWAP'); }
    if (ltp < ema20 && emaAlignment === -1) { score += 10; reasons.push('Bearish EMA stack'); }
  }

  // --- Momentum Strength (0-25 points) ---
  if (Math.abs(pctChange) >= 1.0) { score += 15; reasons.push('Strong ' + (pctChange > 0 ? 'up' : 'down') + ' move'); }
  else if (Math.abs(pctChange) >= 0.5) { score += 8; reasons.push('Moderate move'); }
  if (Math.abs(imbalance) >= 5) { score += 10; reasons.push('Imbalance ' + imbalance.toFixed(1) + '%'); }

  // --- Trend Confirmation (0-25 points) ---
  if (adx14 >= 25) { score += 15; reasons.push('Strong ADX ' + adx14.toFixed(0)); }
  else if (adx14 >= 20) { score += 8; reasons.push('ADX ' + adx14.toFixed(0)); }
  if (volRatio >= 1.5) { score += 10; reasons.push('Volume spike'); }

  // --- Risk/Reward Quality (0-25 points) ---
  const atrPct = atr14 > 0 && ltp > 0 ? (atr14 / ltp) * 100 : 0;
  if (atrPct >= 1.0 && atrPct <= 3.0) { score += 15; reasons.push('Healthy ATR ' + atrPct.toFixed(1) + '%'); }
  else if (atrPct > 0 && atrPct < 1.0) { score += 5; reasons.push('Low volatility'); }
  if (netQty === 0) { score += 10; reasons.push('Fresh entry'); }

  // Cap at 100
  score = Math.min(100, Math.max(0, score));

  // Confidence: only take trades with score >= 35
  const confidence = score >= 70 ? 'HIGH' : score >= 50 ? 'MEDIUM' : 'LOW';
  const shouldTrade = score >= 35;

  // Build a human-readable rejection reason when not tradeable
  let reason = 'Weak setup';
  if (shouldTrade) {
    reason = 'Score ' + score + '/100 — ' + reasons.join(', ');
  } else if (reasons.length > 0) {
    reason = 'Score ' + score + '/100 — ' + reasons.join(', ');
  }

  return {
    score,
    confidence,
    shouldTrade,
    reason,
    reasons: reasons.length > 0 ? reasons : ['Weak setup'],
    vwapSpreadPct,
    emaAlignment,
    atrPct,
  };
}
