const STORAGE_KEY = 'stockvelo_ai_brain_v1';

const DEFAULT_BRAIN_STATE = {
  regimeStats: {
    TOP_RISING_REVERSAL: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    VWAP_PULLBACK: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    ORB: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
    MEAN_REVERSION: { trades: 0, wins: 0, netPnL: 0, weight: 1.0 },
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

export function loadAiBrain() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return JSON.parse(JSON.stringify(DEFAULT_BRAIN_STATE));
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_BRAIN_STATE,
      ...parsed,
      regimeStats: { ...DEFAULT_BRAIN_STATE.regimeStats, ...(parsed.regimeStats || {}) },
      learnedAdjustments: { ...DEFAULT_BRAIN_STATE.learnedAdjustments, ...(parsed.learnedAdjustments || {}) },
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_BRAIN_STATE));
  }
}

export function saveAiBrain(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('AI Brain save error:', err);
  }
}

export function resetAiBrain() {
  const fresh = JSON.parse(JSON.stringify(DEFAULT_BRAIN_STATE));
  saveAiBrain(fresh);
  return fresh;
}

// Choose best strategy regime automatically based on market telemetry + learned win-rate weights
export function selectOptimalRegime(brain, ind) {
  const stats = brain.regimeStats;
  const scoreRegime = (name, marketFit) => {
    const s = stats[name] || { trades: 0, wins: 0, netPnL: 0, weight: 1.0 };
    const winRate = s.trades > 0 ? s.wins / s.trades : 0.55;
    return marketFit * (0.6 + 0.8 * winRate) * s.weight;
  };

  const isTrending = ind.adx14 >= 22;
  const isSideways = ind.adx14 < 20;
  const isStrongMover = Math.abs(ind.ltp - ind.vwap) / Math.max(ind.vwap, 1) >= 0.006;

  const candidates = [
    { name: 'TOP_RISING_REVERSAL', score: scoreRegime('TOP_RISING_REVERSAL', isStrongMover ? 1.3 : 0.9) },
    { name: 'VWAP_PULLBACK', score: scoreRegime('VWAP_PULLBACK', isTrending ? 1.2 : 0.8) },
    { name: 'ORB', score: scoreRegime('ORB', ind.adx14 >= 24 ? 1.25 : 0.7) },
    { name: 'MEAN_REVERSION', score: scoreRegime('MEAN_REVERSION', isSideways ? 1.3 : 0.6) },
  ];

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].name;
}

// Apply AI learned parameter adjustments dynamically on top of user base config
export function getAdaptedConfig(baseConfig, brain) {
  const adj = brain.learnedAdjustments;
  return {
    ...baseConfig,
    rsiBuyThreshold: Math.min(72, Math.max(50, baseConfig.rsiBuyThreshold + adj.rsiDelta)),
    adxTrendMin: Math.min(35, Math.max(15, baseConfig.adxTrendMin + adj.adxDelta)),
    minBuyImbalancePct: Math.min(25, Math.max(2, baseConfig.minBuyImbalancePct + adj.imbalanceDelta)),
    maxCapitalPerTrade: Math.max(500, Math.round(baseConfig.maxCapitalPerTrade * adj.sizeMultiplier)),
  };
}

// Reinforcement update after every closed trade
export function recordTradeOutcome(brain, { symbol, regime, realizedPnL, reason }) {
  const next = JSON.parse(JSON.stringify(brain));
  const key = next.regimeStats[regime] ? regime : 'TOP_RISING_REVERSAL';
  const stat = next.regimeStats[key];
  const isWin = realizedPnL > 0;

  stat.trades += 1;
  if (isWin) stat.wins += 1;
  stat.netPnL = Number((stat.netPnL + realizedPnL).toFixed(2));
  const winRate = stat.wins / stat.trades;
  stat.weight = Number(Math.min(1.8, Math.max(0.4, 0.5 + winRate)).toFixed(2));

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

  next.decisionLog = [
    { id: String(Date.now()) + '_' + Math.random(), time: new Date().toLocaleTimeString(), symbol, regime: key, realizedPnL, note, reason },
    ...next.decisionLog.slice(0, 29),
  ];

  saveAiBrain(next);
  return next;
}
