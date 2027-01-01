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
    if (strategyType === 'MEAN_REVERSION' && ltp >= bb.middle && profitPct >= (config.targetProfitPct * 0.4)) return { action: 'SELL', isExit: true, reason: 'Mean Reversion Target hit' };
    if (strategyType === 'VWAP_PULLBACK' && ltp < vwap && profitPct > 0.15) return { action: 'SELL', isExit: true, reason: 'Opposite VWAP close' };
    if ((strategyType === 'ORB' || strategyType === 'TOP_RISING_REVERSAL') && peakPrice > pos.avgPrice && ltp <= atrTrailStop) return { action: 'SELL', isExit: true, reason: 'ATR Trailing Stop hit' };
    if (profitPct <= -config.hardStopLossPct) return { action: 'SELL', isExit: true, reverseTo: (strategyType === 'TOP_RISING_REVERSAL' && canShort) ? 'SELL' : null, reason: 'Long Reversal Stop (' + profitPct.toFixed(2) + '%)' };
    if (false && strategyType === 'AGGRESSIVE_MOMENTUM_GAMBLE') {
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
    if (strategyType === 'MEAN_REVERSION' && ltp <= bb.middle && profitPct >= (config.targetProfitPct * 0.4)) return { action: 'BUY', isExit: true, reason: 'Short Mean Reversion Target hit' };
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
    const _relNifty = Number(tick?.pctChange || 0);
    const _imb = Number(tick?.buySellImbalance || 0);
    const _uiRsiFloor = Number(config.rsiOversold);
    const _uiRsiCeil = 100 - _uiRsiFloor;
    if (ltp > vwap * 1.003 && ltp > ema20 && ema20 > ema50 && _relNifty >= 1.2 && _imb >= 18 && rsi14 >= 50 && rsi14 <= _uiRsiCeil) {
      return { action: "BUY", isExit: false, reason: "Strong Trend Continuation Breakout (+" + _relNifty.toFixed(1) + "% | Book +" + _imb.toFixed(0) + "% | RSI=" + rsi14.toFixed(1) + ")" };
    }
    if (canShort && ltp < vwap * 0.997 && ltp < ema20 && ema20 < ema50 && _relNifty <= -1.2 && _imb <= -18 && rsi14 <= 50 && rsi14 >= _uiRsiFloor) {
      return { action: "SELL", isExit: false, reason: "Strong Trend Continuation Breakdown (" + _relNifty.toFixed(1) + "% | Book " + _imb.toFixed(0) + "% | RSI=" + rsi14.toFixed(1) + ")" };
    }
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
    const _istMr=new Date(new Date().toLocaleString("en-US",{timeZone:"Asia/Kolkata"}));const _mrMins=_istMr.getHours()*60+_istMr.getMinutes();if(_mrMins>=555&&_mrMins<585)return null;
    if (imbalance >= -15 && adx14 < config.adxSidewaysMax && ltp <= bb.lower && rsi14 <= config.rsiOversold) {
      return { action: 'BUY', isExit: false, reason: 'Oversold Lower BB Buy | RSI=' + rsi14.toFixed(1) };
    }
    if (imbalance <= 15 && canShort && adx14 < config.adxSidewaysMax && ltp >= bb.upper && rsi14 >= (100 - config.rsiOversold)) {
      return { action: 'SELL', isExit: false, reason: 'Overbought Upper BB Short | RSI=' + rsi14.toFixed(1) };
    }
  }

  if (false && strategyType === 'AGGRESSIVE_MOMENTUM_GAMBLE') {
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
    const maxPyramid = Math.max(1, Number(config.trendMaxPyramid ?? 1));
    const trendEma = ind.ema20 || ltp;
    const unitCap = Number(config.maxCapitalPerTrade || 40000);
      const maxPyramidQty = maxPyramid <= 1 ? 0 : Math.floor((unitCap * maxPyramid) / ltp);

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
      if (netQty !== 0) return null; // Strictly 1 lot per symbol — no pyramiding
      return { action: 'BUY', isExit: false, reason: 'Trend Follower ' + (netQty > 0 ? 'Pyramid ' : '') + 'Long (+' + pctChange.toFixed(2) + '%)' };
    }

    // ----- ENTRY / PYRAMID SHORT (trending down) -----
    if (canShort && pctChange <= -minPct) {
      if (netQty !== 0) return null; // Strictly 1 lot per symbol — no pyramiding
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
    const shortRsiOk = rsi14 >= 30 && rsi14 <= 48;
    const strongBreakdown = pctChange <= -0.5 && imbalance <= -12 && ltp < vwap * 0.998 && ema20 < ema50;
    if (canShort && !isEtfOrIndex && shortRsiOk && strongBreakdown && enoughVolatility) {
      return {
        action: 'SELL',
        isExit: false,
        reason: 'High-conviction breakdown SHORT (' + pctChange.toFixed(2) + '% | RSI=' + rsi14.toFixed(1) + ' | Imb=' + imbalance.toFixed(1) + '% | ATR=' + atrPct.toFixed(2) + '%)',
      };
    }
  }

  return null;
}

// ===== Professional Institutional Stock Scoring System (Long vs Short Probability) =====
export function scoreTradeSetup({ strategyType, productType = "INTRADAY", config = {}, ind, tick, pos, marketRegime = "SIDEWAYS", canShort = false, niftyPct = 0, aiBrain = null }) {
  const _rawSym = String(tick?.symbol || "").toUpperCase();
  if (/(BEES|IETF|ETF|CASE|SML250|NIFTY|SENSEX|MIDCAP|SMALLCAP|LIQUID)/i.test(_rawSym)) {
    return { score: 0, longScore: 0, shortScore: 0, preferredSide: "LONG", confidence: "LOW", shouldTrade: false, reason: "ETF/Index excluded", reasons: ["ETF/Index excluded"], vwapSpreadPct: 0, isDailyTrendExhausted: false };
  }
  const { ltp, ema20, ema50, rsi14, adx14, atr14, bb, vwap } = ind;
  const imbalance = Number(tick?.buySellImbalance ?? 0);
  const volume = Number(tick?.volume ?? 0);
  const volRatio = Number(tick?.volRatio ?? (volume > 50000 ? 1.5 : volume > 10000 ? 1.1 : 0.85));
  const pctChange = Number(tick?.pctChange ?? (vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0));
  const dayHigh = Number(tick?.high ?? ltp);
  const dayLow = Number(tick?.low ?? ltp);
  const dayRange = dayHigh - dayLow;
  const rangePos = dayRange > 0 ? (ltp - dayLow) / dayRange : 0.5; // 0 = at day low, 1 = at day high
  const relStrength = pctChange - Number(niftyPct || 0);
  const netQty = pos?.netQty ?? 0;

  const vwapSpreadPct = vwap > 0 ? ((ltp - vwap) / vwap) * 100 : 0;
  const emaAlignment = ema20 > 0 && ema50 > 0 ? (ema20 > ema50 ? 1 : ema20 < ema50 ? -1 : 0) : 0;
  const atrPct = atr14 > 0 && ltp > 0 ? (atr14 / ltp) * 100 : 0;

  let longScore = 0;
  let shortScore = 0;
  const longReasons = [];
  const shortReasons = [];

  // 1. Trend & VWAP Alignment (0-25 pts) + Overextension Trap Guard
  if (strategyType === "MEAN_REVERSION") {
    if (rsi14 <= 30) { longScore += 22; longReasons.push("Oversold RSI " + rsi14.toFixed(0)); }
    else if (rsi14 <= 38) { longScore += 12; longReasons.push("Near-oversold RSI"); }
    if (rsi14 >= 70) { shortScore += 22; shortReasons.push("Overbought RSI " + rsi14.toFixed(0)); }
    else if (rsi14 >= 62) { shortScore += 12; shortReasons.push("Near-overbought RSI"); }
    if (adx14 < 20) { longScore += 6; shortScore += 6; }
  }
    {
      if (ltp > vwap && vwapSpreadPct >= 0.15 && vwapSpreadPct <= 2.0) { longScore += 18; longReasons.push("Clean above VWAP +" + vwapSpreadPct.toFixed(1) + "%"); }
    else if (vwapSpreadPct > 2.2) { longScore -= 10; shortScore += 10; shortReasons.push("Extended +" + vwapSpreadPct.toFixed(1) + "% vs VWAP"); }
    if (ltp > ema20 && emaAlignment === 1) { longScore += 10; longReasons.push("Bullish EMA"); }

    if (ltp < vwap && vwapSpreadPct <= -0.15 && vwapSpreadPct >= -2.0) { shortScore += 18; shortReasons.push("Clean below VWAP " + vwapSpreadPct.toFixed(1) + "%"); }
    else if (vwapSpreadPct < -2.2) { shortScore -= 10; longScore += 10; longReasons.push("Oversold vs VWAP " + vwapSpreadPct.toFixed(1) + "%"); }
    if (ltp < ema20 && emaAlignment === -1) { shortScore += 10; shortReasons.push("Bearish EMA"); }
  }

  // 2. Directional Order-Book Pressure (totalBuyQty vs totalSellQty imbalance)
  if (imbalance >= 20) { longScore += 14; shortScore -= 8; longReasons.push("Buy book +" + imbalance.toFixed(0) + "%"); }
  else if (imbalance >= 8) { longScore += 8; longReasons.push("Buy imbalance +" + imbalance.toFixed(0) + "%"); }
  if (imbalance <= -20) { shortScore += 14; longScore -= 8; shortReasons.push("Sell book " + imbalance.toFixed(0) + "%"); }
  else if (imbalance <= -8) { shortScore += 8; shortReasons.push("Sell imbalance " + imbalance.toFixed(0) + "%"); }

  // 3. Intraday High/Low Range Position (Breakout vs Breakdown Confirmation)
  if (dayRange > 0) {
    if (rangePos >= 0.78) { longScore += 12; longReasons.push("Near day high (" + (rangePos * 100).toFixed(0) + "%)"); }
    else if (rangePos <= 0.22 && strategyType !== "MEAN_REVERSION") { longScore -= 8; }
    if (rangePos <= 0.22) { shortScore += 12; shortReasons.push("Near day low (" + (rangePos * 100).toFixed(0) + "%)"); }
    else if (rangePos >= 0.78 && strategyType !== "MEAN_REVERSION") { shortScore -= 8; }
  }

  // 4. Relative Strength vs NIFTY Index
  if (relStrength >= 0.5) { longScore += 12; longReasons.push("Outperforming NIFTY +" + relStrength.toFixed(1) + "%"); }
  if (relStrength <= -0.5) { shortScore += 12; shortReasons.push("Underperforming NIFTY " + relStrength.toFixed(1) + "%"); }

  const isMcxSym=/^(GOLD|SILVER|CRUDEOIL|NATURALGAS|COPPER|ZINC|ALUMINIUM|LEAD)/i.test(String(tick?.symbol||""));const maxDayTrendPct=isMcxSym?Number(config.maxMcxTrendPct):Number(config.maxNseTrendPct);const estDailyRangePct=atrPct>0?Math.max(maxDayTrendPct,atrPct*4.5):maxDayTrendPct;const isDailyTrendExhausted=String(productType||"INTRADAY").toUpperCase()==="INTRADAY"&&strategyType!=="MEAN_REVERSION"&&(Math.abs(pctChange)>=maxDayTrendPct);if(isDailyTrendExhausted){if(pctChange>0){longScore-=10;longReasons.push("Extended day trend +"+pctChange.toFixed(1)+"%");}if(pctChange<0){shortScore-=10;shortReasons.push("Extended day drop "+pctChange.toFixed(1)+"%");}}
  if(!isMcxSym){longScore+=14;shortScore+=14;}if(isMcxSym&&(Number(tick?.volume||0)>0||Math.abs(imbalance)>=25)){longScore+=12;shortScore+=12;longReasons.push("MCX liquidity");shortReasons.push("MCX liquidity");}
  const mcxTriplePts = Math.max(0, Number(config.mcxTripleBoost ?? 6));
  if (isMcxSym && mcxTriplePts > 0 && ltp < vwap && ema20 < ema50 && rangePos <= 0.15) { shortScore += mcxTriplePts; shortReasons.push("MCX triple alignment +" + mcxTriplePts); }
  if (isMcxSym && mcxTriplePts > 0 && ltp > vwap && ema20 > ema50 && rangePos >= 0.85) { longScore += mcxTriplePts; longReasons.push("MCX triple alignment +" + mcxTriplePts); }
  if(imbalance>=30){longScore+=10;longReasons.push("Heavy book");}else if(imbalance<=-30){shortScore+=10;shortReasons.push("Heavy book");}
  // 5. Momentum, Volume Surge & ADX Confirmation
  if (pctChange >= 0.6) { longScore += 14; longReasons.push("Up +" + pctChange.toFixed(1) + "%"); }
  if (pctChange <= -0.6) { shortScore += 14; shortReasons.push("Down " + pctChange.toFixed(1) + "%"); }
  if (emaAlignment === 1 && imbalance >= 8) { longScore += 4; }
  if (emaAlignment === -1 && imbalance <= -8) { shortScore += 4; }
  if (ltp > vwap && emaAlignment === 1 && relStrength >= 0.5) { longScore += 10; }
  if (ltp < vwap && emaAlignment === -1 && relStrength <= -0.5) { shortScore += 10; }
  if (adx14 >= 25) { longScore += 12; shortScore += 12; longReasons.push("Strong ADX " + adx14.toFixed(0)); shortReasons.push("Strong ADX " + adx14.toFixed(0)); }
  else if (adx14 >= 20) { longScore += 10; shortScore += 10; longReasons.push("Trend ADX " + adx14.toFixed(0)); shortReasons.push("Trend ADX " + adx14.toFixed(0)); }
  if (volRatio >= 1.4) { longScore += 10; shortScore += 10; longReasons.push("High volume"); shortReasons.push("High volume"); }
  else if (volRatio < 0.7) { longScore -= 6; shortScore -= 6; }

  // 6. Volatility & Historical Symbol Win-Rate Memory
  const _effRangePct = dayRange > 0 && ltp > 0 ? Math.max(atrPct, (dayRange / ltp) * 100) : atrPct;
  const _minVolFloor = Number(config?.stopLossPct || 0);
  if (_effRangePct >= _minVolFloor && _effRangePct > 0) { longScore += 10; shortScore += 10; }
  else if (_effRangePct > 0) { longScore += 3; shortScore += 3; }
  if (netQty === 0) { longScore += 6; shortScore += 6; }

  const symKey = String(tick?.symbol || "").toUpperCase();
  const symStat = aiBrain?.symbolStats?.[symKey];
  if (symStat && symStat.trades >= 3) {
    const wr = symStat.wins / symStat.trades;
    if (wr >= 0.6) { longScore += 8; shortScore += 8; }
    else if (wr <= 0.3) { longScore -= 12; shortScore -= 12; }
  }

  if (strategyType !== "MEAN_REVERSION") {
    if (rsi14 > 80) { longScore -= 35; longReasons.push("Exhausted overbought RSI " + rsi14.toFixed(0)); }
    if (rsi14 < 20) { shortScore -= 35; shortReasons.push("Exhausted oversold RSI " + rsi14.toFixed(0)); }
  }
  longScore = Math.min(100, Math.max(0, Math.round(longScore)));
  shortScore = canShort ? Math.min(100, Math.max(0, Math.round(shortScore))) : 0;

  const preferredSide = shortScore > longScore ? "SHORT" : "LONG";
  const score = preferredSide === "SHORT" ? shortScore : longScore;
  const activeReasons = preferredSide === "SHORT" ? shortReasons : longReasons;
  if (activeReasons.length === 0) activeReasons.push(atrPct < 0.8 ? "Low volatility" : "Neutral flow");

  const confidence = score >= 70 ? "HIGH" : score >= 50 ? "MEDIUM" : "LOW";
  const shouldTrade = score >= 35;
  const reason = "Score " + score + "/100 (" + preferredSide + " L:" + longScore + "/S:" + shortScore + ") — " + activeReasons.slice(0, 4).join(", ");

  return {
    score,
    longScore,
    shortScore,
    preferredSide,
    confidence,
    shouldTrade,
    reason,
    reasons: activeReasons,
    vwapSpreadPct,
    emaAlignment,
    atrPct,
    rangePos,
    relStrength,
    isDailyTrendExhausted,
  };
}
