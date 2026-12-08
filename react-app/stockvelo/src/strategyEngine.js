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
    const maxPyramidQty = Math.floor((algoConfig.maxCapitalPerTrade || 15000) * maxPyramid / ltp);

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
    if (pctChange >= minPct && ltp >= trendEma && rsi14 >= config.rsiBuyThreshold && imbalance >= config.minBuyImbalancePct) {
      if (netQty > 0 && Math.abs(netQty) >= maxPyramidQty) return null;
      return { action: 'BUY', isExit: false, reason: 'Trend Follower ' + (netQty > 0 ? 'Pyramid ' : '') + 'Long (+' + pctChange.toFixed(2) + '%) | EMA20=' + trendEma.toFixed(2) };
    }

    // ----- ENTRY / PYRAMID SHORT (trending down) -----
    if (canShort && pctChange <= -minPct && ltp <= trendEma && rsi14 <= (100 - config.rsiBuyThreshold) && imbalance <= -config.minBuyImbalancePct) {
      if (netQty < 0 && Math.abs(netQty) >= maxPyramidQty) return null;
      return { action: 'SELL', isExit: false, reason: 'Trend Follower ' + (netQty < 0 ? 'Pyramid ' : '') + 'Short (' + pctChange.toFixed(2) + '%) | EMA20=' + trendEma.toFixed(2) };
    }
  }

  return null;
}
