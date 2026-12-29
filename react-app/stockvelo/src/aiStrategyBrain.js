const STORAGE_KEY = 'stockvelo_ai_brain_v1';
import { API_BASE } from './config';

const DEFAULT_BRAIN_STATE = {
  regimeStats: {
    AI_AUTO_ADAPTIVE: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    TREND_FOLLOWER: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    TOP_RISING_REVERSAL: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    VWAP_PULLBACK: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    ORB: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    MEAN_REVERSION: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    AGGRESSIVE_MOMENTUM_GAMBLE: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
  },
  lossStreak: 0,
  winStreak: 0,
  learnedAdjustments: {
    rsiDelta: 0,
    adxDelta: 0,
    imbalanceDelta: 0,
    sizeMultiplier: 1.0,
  },
  decisionLog: [],
};

function mergeBrainState(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return JSON.parse(JSON.stringify(DEFAULT_BRAIN_STATE));
  }
  return {
    ...DEFAULT_BRAIN_STATE,
    ...parsed,
    regimeStats: { ...DEFAULT_BRAIN_STATE.regimeStats, ...(parsed.regimeStats || {}) },
    learnedAdjustments: { ...DEFAULT_BRAIN_STATE.learnedAdjustments, ...(parsed.learnedAdjustments || {}) },
    decisionLog: Array.isArray(parsed.decisionLog) ? parsed.decisionLog.slice(0, 12) : [],
  };
}

export function loadAiBrain() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? mergeBrainState(JSON.parse(raw)) : mergeBrainState(null);
  } catch {
    return mergeBrainState(null);
  }
}

export async function fetchCloudAiBrain() {
  try {
    const res = await fetch(API_BASE + '/api/ai-brain');
    const data = await res.json();
    if (data.success && data.state) {
      const merged = mergeBrainState(data.state);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      return merged;
    }
  } catch (err) {
    console.error('Cloud AI Brain fetch warning:', err.message);
  }
  return null;
}

export function saveAiBrain(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    fetch(API_BASE + '/api/ai-brain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    }).catch((err) => console.error('Cloud AI Brain sync error:', err.message));
  } catch (err) {
    console.error('AI Brain save error:', err);
  }
}

export function resetAiBrain() {
  const fresh = mergeBrainState(null);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    fetch(API_BASE + '/api/ai-brain', { method: 'DELETE' }).catch(console.error);
  } catch (err) {
    console.error(err);
  }
  return fresh;
}

export function selectOptimalRegime(brain, ind, marketContext = {}) {
  const stats = brain.regimeStats;
  const scoreRegime = (name, marketFit) => {
    const s = stats[name] || { trades: 0, wins: 0, netPnL: 0, weight: 1.0 };
    const winRate = s.trades > 0 ? s.wins / s.trades : 0.55;
    return marketFit * (0.6 + 0.8 * winRate) * s.weight;
  };

  const isTrending = ind.adx14 >= 22;
  const isSideways = ind.adx14 < 20;
  const isStrongMover = Math.abs(ind.ltp - ind.vwap) / Math.max(ind.vwap, 1) >= 0.006;

  const regime = marketContext.marketRegime || 'SIDEWAYS';
  const isDirectionalIndex = regime === 'BULLISH' || regime === 'BEARISH';
  const candidates = [
    { name: 'TOP_RISING_REVERSAL', score: scoreRegime('TOP_RISING_REVERSAL', isStrongMover ? 1.3 : 0.9) },
    { name: 'VWAP_PULLBACK', score: scoreRegime('VWAP_PULLBACK', isTrending ? (isDirectionalIndex ? 1.35 : 1.2) : 0.8) },
    { name: 'ORB', score: scoreRegime('ORB', ind.adx14 >= 24 ? (isDirectionalIndex ? 1.35 : 1.25) : 0.7) },
    { name: 'MEAN_REVERSION', score: scoreRegime('MEAN_REVERSION', isSideways ? (regime === 'SIDEWAYS' ? 1.4 : 1.25) : 0.6) },
    { name: 'AGGRESSIVE_MOMENTUM_GAMBLE', score: scoreRegime('AGGRESSIVE_MOMENTUM_GAMBLE', (isTrending && isStrongMover) ? (isDirectionalIndex ? 1.45 : 1.3) : 0.85) },
  ];

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].name;
}

export function getAdaptedConfig(baseConfig, brain, marketContext = {}) {
  const adj = brain.learnedAdjustments;
  const regime = marketContext.marketRegime || 'SIDEWAYS';
  const isIntraday = marketContext.productType === 'INTRADAY';
  // Suppress short-selling when NIFTY 50 is BULLISH; auto-enable intraday shorting when NIFTY 50 turns BEARISH
  const autoAllowShortSell = regime === 'BULLISH'
    ? false
    : regime === 'BEARISH'
    ? isIntraday
    : Boolean(baseConfig.allowShortSell);
  return {
    ...baseConfig,
    allowShortSell: autoAllowShortSell,
    rsiBuyThreshold: Math.min(72, Math.max(50, baseConfig.rsiBuyThreshold + adj.rsiDelta)),
    adxTrendMin: Math.min(35, Math.max(15, baseConfig.adxTrendMin + adj.adxDelta)),
    minBuyImbalancePct: Math.min(25, Math.max(2, baseConfig.minBuyImbalancePct + adj.imbalanceDelta)),
    maxCapitalPerTrade: Math.max(500, Math.round(baseConfig.maxCapitalPerTrade * Math.max(1 - (1 / Math.max(2, Number(baseConfig.maxConsecutiveLosses || 4))), Number(adj.sizeMultiplier || 1)))),
  };
}

export function recordTradeOutcome(brain, { symbol, regime, strategyMode, realizedPnL, reason, marketContext } = {}) {
  const next = mergeBrainState(brain);
  const bestActiveKey = Object.entries(next.regimeStats || {})
    .filter(([k]) => k !== "AI_AUTO_ADAPTIVE")
    .sort((a, b) => Number(b[1]?.weight || 1) - Number(a[1]?.weight || 1))[0]?.[0];
  const key = (regime && regime !== "AI_AUTO_ADAPTIVE" && next.regimeStats[regime]) ? regime : bestActiveKey;
  const stat = next.regimeStats[key];
  const isWin = realizedPnL > 0;

  stat.trades += 1;
  if (isWin) stat.wins += 1;
  stat.netPnL = Number((stat.netPnL + realizedPnL).toFixed(2));
  const winRate = stat.wins / stat.trades;
  stat.weight = Number(Math.min(1.8, Math.max(0.4, 0.5 + winRate)).toFixed(2));
  if (next.regimeStats.AI_AUTO_ADAPTIVE) {
    const activeEntries = Object.entries(next.regimeStats).filter(([k]) => k !== "AI_AUTO_ADAPTIVE");
    const totTrades = activeEntries.reduce((s, [, v]) => s + Number(v.trades || 0), 0);
    const totWins = activeEntries.reduce((s, [, v]) => s + Number(v.wins || 0), 0);
    const totPnL = activeEntries.reduce((s, [, v]) => s + Number(v.netPnL || 0), 0);
    const aiStat = next.regimeStats.AI_AUTO_ADAPTIVE;
    aiStat.trades = totTrades;
    aiStat.wins = totWins;
    aiStat.netPnL = Number(totPnL.toFixed(2));
    aiStat.weight = totTrades > 0 ? Number(Math.min(1.8, Math.max(0.4, 0.5 + (totWins / totTrades))).toFixed(2)) : 1;
  }

  let note = '';
  if (isWin) {
    next.winStreak += 1;
    next.lossStreak = 0;
    if (next.winStreak >= 2) {
      next.learnedAdjustments.rsiDelta = Math.max(0, next.learnedAdjustments.rsiDelta - 1);
      next.learnedAdjustments.sizeMultiplier = Math.min(1.2, Number((next.learnedAdjustments.sizeMultiplier + 0.05).toFixed(2)));
      note = `Win streak (${next.winStreak}): Relaxed RSI filter & boosted ${key} weight to ${stat.weight}x`;
    } else {
      note = `Profit +₹${realizedPnL.toFixed(2)} on ${symbol} (${key}) — Win rate ${(winRate * 100).toFixed(0)}%`;
    }
  } else {
    next.lossStreak += 1;
    next.winStreak = 0;
    next.learnedAdjustments.rsiDelta = Math.min(10, next.learnedAdjustments.rsiDelta + 2);
    next.learnedAdjustments.adxDelta = Math.min(8, next.learnedAdjustments.adxDelta + 1);
    next.learnedAdjustments.sizeMultiplier = Math.max(0.5, Number((next.learnedAdjustments.sizeMultiplier - 0.1).toFixed(2)));
    note = `Loss ₹${realizedPnL.toFixed(2)} on ${symbol} (${key}): Tightened RSI (+${next.learnedAdjustments.rsiDelta}) & scaled position size to ${(next.learnedAdjustments.sizeMultiplier * 100).toFixed(0)}%`;
  }

  // Track per-symbol performance (professional: know which stocks work)
  if (!next.symbolStats) next.symbolStats = {};
  if (!next.symbolStats[symbol]) {
    next.symbolStats[symbol] = { trades: 0, wins: 0, netPnL: 0, weight: 1.0 };
  }
  const sStat = next.symbolStats[symbol];
  sStat.trades += 1;
  if (isWin) sStat.wins += 1;
  sStat.netPnL = Number((sStat.netPnL + realizedPnL).toFixed(2));
  sStat.weight = Number(Math.min(1.5, Math.max(0.5, 0.5 + (sStat.wins / sStat.trades))).toFixed(2));

  // Track market regime performance
  if (!next.regimeMarketStats) next.regimeMarketStats = {};
  const mKey = marketContext?.marketRegime || 'SIDEWAYS';
  if (!next.regimeMarketStats[mKey]) {
    next.regimeMarketStats[mKey] = { trades: 0, wins: 0, netPnL: 0 };
  }
  const mStat = next.regimeMarketStats[mKey];
  mStat.trades += 1;
  if (isWin) mStat.wins += 1;
  mStat.netPnL = Number((mStat.netPnL + realizedPnL).toFixed(2));

  // Log decision for audit trail
  next.decisionLog.push({
    t: Date.now(),
    symbol,
    regime: key,
    realizedPnL,
    reason,
    win: isWin,
  });
  if (next.decisionLog.length > 50) next.decisionLog = next.decisionLog.slice(-50);

  saveAiBrain(next);
  return next;
}

// ===== Professional: Score whether current market is worth trading =====
// Returns { tradeable, confidence, reasons } — skip trading when conditions are poor
export function scoreMarketCondition(brain, marketContext = {}, ind = {}) {
  // Guard against missing brain or market context
  if (!brain) {
    return { tradeable: true, score: 50, confidence: 'LOW', reasons: ['Brain not loaded'], regimeWinRate: 0.5, lossStreak: 0 };
  }
  if (!marketContext) marketContext = {};
  const regime = marketContext.marketRegime || 'SIDEWAYS';
  const adx14 = ind.adx14 || 0;
  const rsi14 = ind.rsi14 || 50;
  const stats = brain.regimeMarketStats || {};
  const mStat = stats[regime] || { trades: 0, wins: 0, netPnL: 0 };
  const regimeWinRate = mStat.trades > 0 ? mStat.wins / mStat.trades : 0.5;
  const regimeNetPnL = mStat.netPnL || 0;

  let score = 50; // neutral start
  const reasons = [];

  // Regime-based scoring
  if (regime === 'BULLISH' && regimeNetPnL > 0) { score += 15; reasons.push('Bullish regime profitable'); }
  if (regime === 'BEARISH' && regimeNetPnL > 0) { score += 15; reasons.push('Bearish regime profitable'); }
  if (regime === 'SIDEWAYS' && regimeWinRate > 0.5) { score += 10; reasons.push('Sideways win rate OK'); }

  // ADX filter: avoid choppy markets
  if (adx14 < 15) { score -= 20; reasons.push('ADX too low (choppy)'); }
  else if (adx14 >= 25) { score += 10; reasons.push('Strong trend ADX'); }

  // RSI extremes: avoid trading at absolute extremes
  if (rsi14 >= 85 || rsi14 <= 15) { score -= 15; reasons.push('RSI extreme - reversal risk'); }

  // Regime win rate filter
  if (mStat.trades >= 5) {
    if (regimeWinRate < 0.4) { score -= 5; reasons.push('Regime win rate < 40% (caution)'); }
    else if (regimeWinRate > 0.6) { score += 10; reasons.push('Regime win rate > 60%'); }
  }

  // Loss streak guard (auto-heals after 5 minutes cooldown so bot never deadlocks)
  const streakExpired = brain.lastLossAt && (Date.now() - brain.lastLossAt) >= 5 * 60 * 1000;
  const effectiveLossStreak = streakExpired ? 0 : (brain.lossStreak || 0);
  if (effectiveLossStreak >= 3) { score -= 25; reasons.push('Loss streak - pause trading'); }
  if (effectiveLossStreak >= 5) { score -= 25; reasons.push('Extended loss streak - hard pause (auto-resumes in 5m)'); }

  score = Math.min(100, Math.max(0, score));
  const tradeable = score >= 40;

  return {
    tradeable,
    score,
    confidence: score >= 70 ? 'HIGH' : score >= 55 ? 'MEDIUM' : 'LOW',
    reasons: reasons.length > 0 ? reasons : ['Neutral conditions'],
    regimeWinRate,
    lossStreak: brain.lossStreak,
  };
}

