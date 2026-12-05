// Technical Indicator & Strategy Engine for StockVelo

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
  const variance =
    slice.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return {
    upper: mean + mult * std,
    middle: mean,
    lower: mean - mult * std,
  };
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
  let plusDM = 0;
  let minusDM = 0;
  let trSum = 0;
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
  const series = history.length > 0 ? history : [ltp];
  const ema20 = calcEMA(series, 20);
  const ema50 = calcEMA(series, 50);
  const rsi14 = calcRSI(series, 14);
  const adx14 = calcADX(series, 14);
  const atr14 = calcATR(series, 14);
  const bb = calcBollinger(series, 20, 2);
  const vwap = tick?.vwap > 0 ? tick.vwap : tick?.open || ltp;
  const orbHigh = tick?.orbHigh ?? Math.max(...series.slice(0, 15));
  const orbLow = tick?.orbLow ?? Math.min(...series.slice(0, 15));

  return { ltp, ema20, ema50, rsi14, adx14, atr14, bb, vwap, orbHigh, orbLow };
}

export function evaluateStrategySignal({ strategyType, config, ind, tick, pos, peakPrice }) {
  const { ltp, ema20, ema50, rsi14, adx14, atr14, bb, vwap, orbHigh } = ind;
  const imbalance = tick?.buySellImbalance ?? 0;
  const volRatio = tick?.volRatio ?? 1.6;

  // 1. EXIT EVALUATION (If holding a position)
  if (pos && pos.netQty > 0) {
    const profitPct = ((ltp - pos.avgPrice) / pos.avgPrice) * 100;
    const atrTrailStop = peakPrice - atr14 * config.atrMultiplier;

    if (profitPct >= config.targetProfitPct) {
      return { action: 'SELL', reason: `Target Profit (+${profitPct.toFixed(2)}%)` };
    }
    if (strategyType === 'MEAN_REVERSION' && ltp >= bb.middle && profitPct > 0.2) {
      return { action: 'SELL', reason: `Mean Reversion Target hit (Middle BB ₹${bb.middle.toFixed(2)})` };
    }
    if (strategyType === 'VWAP_PULLBACK' && ltp < vwap && profitPct > 0.15) {
      return { action: 'SELL', reason: `Opposite VWAP close (₹${ltp.toFixed(2)} < VWAP ₹${vwap.toFixed(2)})` };
    }
    if (strategyType === 'ORB' && peakPrice > pos.avgPrice && ltp <= atrTrailStop) {
      return { action: 'SELL', reason: `ATR Trailing Stop hit (₹${ltp.toFixed(2)} <= ₹${atrTrailStop.toFixed(2)})` };
    }
    if (profitPct <= -config.hardStopLossPct) {
      return { action: 'SELL', reason: `Hard Stop-Loss (${profitPct.toFixed(2)}%)` };
    }
    return null;
  }

  // 2. ENTRY EVALUATION (When flat)
  if (!pos || pos.netQty === 0) {
    if (strategyType === 'VWAP_PULLBACK') {
      const trendOk = ema20 >= ema50;
      const vwapBounce = ltp >= vwap;
      const rsiOk = rsi14 >= config.rsiBuyThreshold;
      const volOk = volRatio >= config.minVolSpike && imbalance >= config.minBuyImbalancePct;
      if (trendOk && vwapBounce && rsiOk && volOk) {
        return {
          action: 'BUY',
          reason: `VWAP Pullback | EMA20>50, RSI=${rsi14.toFixed(1)}, Imb=+${imbalance.toFixed(0)}%`,
        };
      }
    }

    if (strategyType === 'ORB') {
      const orbBreak = ltp > orbHigh;
      const adxOk = adx14 >= config.adxTrendMin;
      const volOk = volRatio >= config.minVolSpike;
      if (orbBreak && adxOk && volOk) {
        return {
          action: 'BUY',
          reason: `ORB Breakout > ₹${orbHigh.toFixed(2)} | ADX=${adx14.toFixed(1)}, Vol=${volRatio.toFixed(1)}x`,
        };
      }
    }

    if (strategyType === 'MEAN_REVERSION') {
      const rangeMarket = adx14 < config.adxSidewaysMax;
      const lowerTouch = ltp <= bb.lower;
      const rsiOversold = rsi14 <= config.rsiOversold;
      if (rangeMarket && lowerTouch && rsiOversold) {
        return {
          action: 'BUY',
          reason: `Mean Reversion Lower BB (₹${bb.lower.toFixed(2)}) | ADX=${adx14.toFixed(1)}, RSI=${rsi14.toFixed(1)}`,
        };
      }
    }
  }

  return null;
}
