import { API_BASE } from './config';
import React, { useState, useEffect } from 'react';
import { computeIndicators } from './strategyEngine';
import StockResearchModal from './StockResearchModal';
const h = React.createElement;

export default function StrategyTab({ orders = [],
  marketSector, setMarketSector, aiBrain, onResetAiBrain,
  tradingMode, productType, algoEnabled, setAlgoEnabled,
  strategyType, setStrategyType, algoConfig, setAlgoConfig,
  instruments, instrumentByToken, priceHistoryRef, liveTicks,
  algoLogs, setAlgoLogs, appendAlgoLog, simulateRegimeTick,
  autoScanEnabled, setAutoScanEnabled, runAutoMarketScan,
  onLoadCatalystStocks, premarketBrief, setPremarketBrief,
  squareOffAll, openPositions,
}) {
  const [briefLoading, setBriefLoading] = useState(false);
  const [scanPage, setScanPage] = useState(1);
  const [logTab, setLogTab] = useState('ALL');
  const [aiAuditReport, setAiAuditReport] = useState('');
  const [isAuditing, setIsAuditing] = useState(false);
  const auditTriggerRef = React.useRef(null);
  useEffect(() => { if (!algoEnabled) return; const t0 = setTimeout(() => { if (auditTriggerRef.current) auditTriggerRef.current(); }, 5000); const iv = setInterval(() => { if (auditTriggerRef.current) auditTriggerRef.current(); }, 300000); return () => { clearTimeout(t0); clearInterval(iv); }; }, [algoEnabled]);
  const [auditProvider, setAuditProvider] = useState('Auto LLM');
  const [scanLimit, setScanLimit] = useState(20);
  const [scanSearch, setScanSearch] = useState('');
  const [dbScanData, setDbScanData] = useState({ rows: [], total: 0, totalPages: 1, tradingDate: '' });
  const [scanLoading, setScanLoading] = useState(false);
  const [selectedResearchStock, setSelectedResearchStock] = useState(null);

  const fetchDbScanner = async (p = scanPage, lim = scanLimit, q = scanSearch, signal) => {
    setScanLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), limit: String(lim), search: q });
      const res = await fetch(API_BASE + '/api/scanner?' + params.toString(), signal ? { signal } : undefined);
      const data = await res.json();
      if (data.success) {
        setDbScanData({ rows: data.rows || [], total: data.total || 0, totalPages: data.totalPages || 1, tradingDate: data.tradingDate || '' });
      }
    } catch (e) {
      if (e?.name !== 'AbortError') {}
    } finally {
      setScanLoading(false);
    }
  };

  const handleClearEodScanner = async () => {
    if (!window.confirm('Clear all stored scanner records for today (EOD)?')) return;
    await fetch(API_BASE + '/api/scanner/clear', { method: 'DELETE' });
    setScanPage(1);
    fetchDbScanner(1, scanLimit, scanSearch);
  };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchDbScanner(scanPage, scanLimit, scanSearch, controller.signal);
    }, scanSearch ? 200 : 0);
    const pollId = setInterval(() => {
      fetchDbScanner(scanPage, scanLimit, scanSearch);
    }, 15000);
    return () => {
      clearTimeout(timer);
      clearInterval(pollId);
      controller.abort();
    };
  }, [scanPage, scanLimit, scanSearch]);

  useEffect(() => {
    let cancelled = false;
    const syncToDb = async () => {
      const valid = (algoConfig.selectedTokens || []).filter((t) => instrumentByToken.has(String(t)));
      const tokens = valid.length > 0 ? valid : instruments.filter((i) => i.tradable).map((i) => String(i.token));
      const items = [];
      const CHUNK_SIZE = 25;
      for (let i = 0; i < tokens.length; i += CHUNK_SIZE) {
        if (cancelled) return;
        const batch = tokens.slice(i, i + CHUNK_SIZE);
        for (const token of batch) {
          const inst = instrumentByToken.get(token);
          if (!inst) continue;
          const ind = computeIndicators(priceHistoryRef.current[token] || [], liveTicks[token], inst.fallbackPrice);
          items.push({
            token,
            symbol: inst.symbol,
            ltp: ind.ltp,
            vwap: ind.vwap,
            ema20: ind.ema20,
            ema50: ind.ema50,
            rsi14: ind.rsi14,
            adx14: ind.adx14,
            bbLower: ind.bb.lower,
            bbUpper: ind.bb.upper,
          });
        }
        if (i + CHUNK_SIZE < tokens.length) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      if (cancelled) return;

      if (items.length > 0) {
        await fetch(API_BASE + '/api/scanner/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        }).catch(() => {});
        fetchDbScanner(scanPage, scanLimit, scanSearch);
      }
    };

    syncToDb();
    const timer = setInterval(syncToDb, 5000);
    return () => clearInterval(timer);
  }, [algoConfig.selectedTokens, instruments, scanPage, scanLimit, scanSearch]);
  const fetchPremarketBrief = async () => {
    setBriefLoading(true);
    try {
      const res = await fetch(API_BASE + '/api/premarket/brief?t=' + Date.now(), { cache: 'no-store' });
      const data = await res.json();
      if (data.success) {
        setPremarketBrief(data);
        if (typeof appendAlgoLog === 'function') {
          appendAlgoLog('Pre-Market Brief: ' + data.macroTone + ' macro tone | ' + (data.catalysts?.length || 0) + ' catalyst NSE stocks found', 'INFO');
        }
      }
    } catch (e) {
      if (typeof appendAlgoLog === 'function') appendAlgoLog('Pre-Market Brief error: ' + e.message, 'INFO');
    } finally {
      setBriefLoading(false);
    }
  };
  const [scanning, setScanning] = useState(false);

  const toggleAlgoToken = (token) => {
    setAlgoConfig((prev) => ({
      ...prev,
      selectedTokens: prev.selectedTokens.includes(token)
        ? prev.selectedTokens.filter((t) => t !== token)
        : [...prev.selectedTokens, token],
    }));
  };

  const handleManualScan = async () => {
    setScanning(true);
    await runAutoMarketScan();
    setScanning(false);
  };

  const numInput = (label, field, step, color) =>
    h('label', { style: { fontSize: 11, fontWeight: 600, color: color || '#111' } },
      label,
      h('input', {
        type: 'number',
        step: step || '1',
        value: algoConfig[field],
        onChange: (e) => setAlgoConfig((p) => ({ ...p, [field]: Number(e.target.value) })),
        style: { width: '100%', padding: 5, boxSizing: 'border-box' },
      })
    );

  return h('div', null,
    h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 } },
      h('div', null,
        h('h3', { style: { margin: 0 } }, 'Auto-Scan Bi-Directional Strategy Engine'),
        h('small', { style: { color: '#555' } }, 'Mode: ', h('strong', null, tradingMode), ' (' + productType + ') | Auto-discovers NSE stocks & executes BUY / SELL signals')
      ),
      h('div', { style: { display: 'flex', gap: 8 } },
        h('button', {
          disabled: briefLoading,
          onClick: fetchPremarketBrief,
          style: { background: '#7c3aed', color: '#fff', border: 'none', padding: '8px 14px', borderRadius: 6, fontWeight: 600, cursor: 'pointer' },
        }, briefLoading ? 'Scanning Overnight News...' : 'Pre-Market Catalyst & News Brief'),
        h('button', {
          disabled: scanning,
          onClick: handleManualScan,
          style: { background: '#1d4ed8', color: '#fff', border: 'none', padding: '8px 14px', borderRadius: 6, fontWeight: 600, cursor: 'pointer' },
        }, scanning ? 'Scanning SmartAPI...' : 'Scan & Load Market Assets'),
        h('button', {
          onClick: async () => {
            const next = !algoEnabled;
            if (next && tradingMode === 'LIVE') {
              const ok = window.confirm(
                "WARNING: You are starting Auto Strategy in REAL-MONEY LIVE MODE (" + productType + ").\n\n" +
                "• Max Capital / Stock: ₹" + algoConfig.maxCapitalPerTrade + "\n" +
                "• Max Open Positions: " + (algoConfig.maxOpenPositions || 5) + "\n" +
                "• Total Capital Cap: ₹" + (algoConfig.maxTotalCapital || 75000) + "\n\n" +
                "Real orders will be placed on Angel One SmartAPI. Proceed?"
              );
              if (!ok) return;
            }
            // When stopping, offer to square off all open positions first so P&L freezes
            if (!next && openPositions.length > 0) {
              const sqOff = window.confirm(
                "Stop Auto Strategy?\\n\\n" +
                "You have " + openPositions.length + " open " + tradingMode + " position(s).\\n" +
                "Square off all open positions now to lock in P&L?\\n\\n" +
                "• OK = Square off all positions, then stop strategy\\n" +
                "• Cancel = Stop strategy but keep positions open (P&L will keep moving with live ticks)"
              );
              if (sqOff) {
                await squareOffAll(true);
              }
            }
            setAlgoEnabled(next);
            appendAlgoLog(next ? 'Started ' + strategyType + ' (' + tradingMode + ' / ' + productType + ')' : 'Stopped Auto Strategy', 'INFO');
          },
          style: { background: algoEnabled ? '#c62828' : '#0f766e', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: 6, fontWeight: 700, cursor: 'pointer' },
        }, algoEnabled ? 'Stop Auto Strategy' : 'Start Auto Strategy')
      )
    ),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 16, padding: 12, background: '#eef6ff', borderRadius: 6, border: '1px solid #b6d4fe', marginBottom: 12, fontSize: 13 } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          checked: autoScanEnabled,
          onChange: (e) => setAutoScanEnabled(e.target.checked),
        }),
        'Auto-Search & Subscribe Top NSE Stocks from SmartAPI (every 30s)'
      ),
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, cursor: 'pointer' } },
        h('input', {
          type: 'checkbox',
          checked: Boolean(algoConfig.allowShortSell),
          onChange: (e) => setAlgoConfig((p) => ({ ...p, allowShortSell: e.target.checked })),
        }),
        productType === 'INTRADAY' ? 'Enable Bi-Directional Trading (Long BUY & Intraday Short SELL)' : 'Bi-Directional Shorting (Switch Product to INTRADAY to enable Short SELL)'
      )
      ),
    strategyType === 'TREND_FOLLOWER' && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 16, padding: 12, background: '#eef6ff', borderRadius: 6, border: '1px solid #b6d4fe', marginBottom: 12, fontSize: 13 } },
      h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 } },
        'Min Trend %: ',
        h('input', { type: 'number', step: '0.1', value: algoConfig.trendMinPctChange, onChange: (e) => setAlgoConfig((p) => ({ ...p, trendMinPctChange: Number(e.target.value) })), style: { width: '70px', padding: 5 } }),
        ' Target %: ',
        h('input', { type: 'number', step: '0.1', value: algoConfig.trendTargetPct, onChange: (e) => setAlgoConfig((p) => ({ ...p, trendTargetPct: Number(e.target.value) })), style: { width: '70px', padding: 5 } }),
        ' Trail %: ',
        h('input', { type: 'number', step: '0.1', value: algoConfig.trendTrailPct, onChange: (e) => setAlgoConfig((p) => ({ ...p, trendTrailPct: Number(e.target.value) })), style: { width: '70px', padding: 5 } }),
        ' Max Pyramid: ',
        h('input', { type: 'number', step: '1', value: algoConfig.trendMaxPyramid, onChange: (e) => setAlgoConfig((p) => ({ ...p, trendMaxPyramid: Number(e.target.value) })), style: { width: '70px', padding: 5 } }),
      ),
    ),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd', marginBottom: 12 } },
      h('div', null,
        h('label', { style: { display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 6 } }, 'Select Asset Universe / Sector:'),
        h('select', {
          value: marketSector || 'MULTI_ASSET',
          onChange: (e) => {
            const nextSec = e.target.value;
            if (typeof setMarketSector === 'function') setMarketSector(nextSec);
            if (typeof appendAlgoLog === 'function') appendAlgoLog('Switched Asset Universe -> ' + nextSec, 'INFO');
          },
          style: { width: '100%', padding: 8, fontWeight: 600, background: '#f8fafc' }
        },
          h('option', { value: 'MULTI_ASSET' }, 'Multi-Asset Mode (NSE Equities + Metals 9:15–3:30 PM -> MCX Commodities 3:30–11:30 PM IST)'),
          h('option', { value: 'ALL_NSE' }, 'All NSE Equities Only'),
          h('option', { value: 'METALS_GOLD_SILVER' }, 'Metals, Gold & Silver (NSE Stocks & ETFs)'),
          h('option', { value: 'MCX_COMMODITIES' }, 'MCX Commodities Only (GOLD, SILVER, CRUDEOIL, COPPER)')
        )
      ),
      h('div', null,
        h('label', { style: { display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 6 } }, 'Select Strategy Regime:'),
      h('select', { value: strategyType, onChange: (e) => { const next = e.target.value; setStrategyType(next); if (typeof appendAlgoLog === 'function') appendAlgoLog('Switched Strategy Regime -> ' + next); }, style: { width: '100%', padding: 8, fontWeight: 600 } },
        h('option', { value: 'AI_AUTO_ADAPTIVE' }, '0. AI Adaptive Brain (Self-Learning Multi-Strategy Selector & Auto-Tuner)'),
        h('option', { value: 'TOP_RISING_REVERSAL' }, '1. Intraday Top Rising Momentum + Reversal Flip (Buys Top Gainers + Reverses at Threshold)'),
        h('option', { value: 'VWAP_PULLBACK' }, '2. VWAP + Momentum Pullback (Trend: EMA20/50 + RSI 14 + Volume Imbalance)'),
        h('option', { value: 'ORB' }, '3. Opening Range Breakout — ORB (15m Breakout/Breakdown + ADX 14 > 22 + ATR Stop)'),
        h('option', { value: 'MEAN_REVERSION' }, '4. Mean Reversion (Sideways ADX 14 < 20 + Bollinger Bands + RSI)'),
        h('option', { value: 'AGGRESSIVE_MOMENTUM_GAMBLE' }, '5. Aggressive Momentum Gamble (Bi-Directional Top +ve/-ve Trend Rider + Dynamic ATR Trail)'),
        h('option', { value: 'TREND_FOLLOWER' }, '6. Trend Follower (Pyramids into Uptrends/Downtrends, Trailing Stop + Profit Target)')
      )
      )
    ),

    premarketBrief && h('div', { style: { padding: 12, background: '#faf5ff', borderRadius: 6, border: '1px solid #d8b4fe', marginBottom: 12, fontSize: 12 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 } },
        h('div', null,
          h('strong', { style: { color: '#6b21a8', fontSize: 13 } }, 'Pre-Market Catalyst & Overnight News Brief '), premarketBrief.generatedAt && h('span', { style: { color: '#6b7280', fontSize: 11, marginRight: 6 } }, '(' + new Date(premarketBrief.generatedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST) '),
          h('span', { style: { padding: '2px 8px', borderRadius: 999, fontWeight: 700, fontSize: 11, background: premarketBrief.macroTone + (premarketBrief.nextDayPrediction ? " — " + premarketBrief.nextDayPrediction.replace(/\n+/g, " | ") : "") === 'BULLISH' ? '#dcfce7' : premarketBrief.macroTone === 'BEARISH' ? '#fee2e2' : '#fef3c7', color: premarketBrief.macroTone === 'BULLISH' ? '#166534' : premarketBrief.macroTone === 'BEARISH' ? '#991b1b' : '#92400e' } }, 'Macro Tone: ' + premarketBrief.macroTone)
        ),
        premarketBrief.catalysts && premarketBrief.catalysts.length > 0 && h('button', {
          onClick: () => onLoadCatalystStocks && onLoadCatalystStocks(premarketBrief.catalysts),
          style: { background: '#6b21a8', color: '#fff', border: 'none', padding: '5px 10px', borderRadius: 4, fontWeight: 600, cursor: 'pointer', fontSize: 11 }
        }, 'Load ' + premarketBrief.catalysts.length + ' Catalyst Stocks into Auto Strategy')
      ),
      premarketBrief.catalysts && premarketBrief.catalysts.length > 0
        ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6, marginBottom: 8 } },
            premarketBrief.catalysts.map((c) =>
              h('div', { key: c.token, style: { background: '#fff', padding: 8, borderRadius: 4, border: '1px solid #e9d5ff' } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontWeight: 700 } },
                  h('span', null, c.symbol + (c.quote?.ltp ? ' (₹' + c.quote.ltp.toFixed(2) + ')' : '')),
                  h('span', { style: { color: c.bias === 'BEARISH' ? '#c62828' : '#0f766e', fontSize: 11 } }, c.bias)
                ),
                c.link ? h('a', { href: c.link, target: '_blank', rel: 'noreferrer', style: { display: 'block', color: '#1d4ed8', textDecoration: 'none', fontSize: 11, marginTop: 3 } }, c.headline) : h('div', { style: { color: '#4b5563', fontSize: 11, marginTop: 3 } }, c.headline)
              )
            )
          )
        : h('div', { style: { color: '#555', marginBottom: 6 } }, 'No direct NSE ticker matches in latest headlines — review macro cues below:'),
      h('div', { style: { borderTop: '1px solid #e9d5ff', paddingTop: 6 } },
        h('strong', { style: { fontSize: 11, color: '#4b5563' } }, 'Latest Overnight Deals, Macro & Geopolitical Headlines:'),
        (premarketBrief.headlines || []).slice(0, 5).map((hl, idx) =>
          h('div', { key: idx, style: { marginTop: 3 } },
            '• ',
            hl.link ? h('a', { href: hl.link, target: '_blank', rel: 'noreferrer', style: { color: '#1d4ed8', textDecoration: 'none' } }, hl.title) : hl.title
          )
        )
      )
    ),
    aiBrain && h("div", { style: { padding: 12, background: "#f5f3ff", borderRadius: 6, border: "1px solid #c4b5fd", marginBottom: 12, fontSize: 12 } },
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 } },
        h("strong", { style: { color: "#5b21b6", fontSize: 13 } }, "AI Strategy Brain — Live Reinforcement Memory & Auto-Tuning"),
        h("button", { onClick: onResetAiBrain, style: { fontSize: 11, padding: "3px 8px" } }, "Reset AI Memory")
      ),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: 14, marginBottom: 8 } },
        h("span", null, "RSI Auto-Shift: ", h("strong", null, (aiBrain.learnedAdjustments.rsiDelta >= 0 ? "+" : "") + aiBrain.learnedAdjustments.rsiDelta)),
        h("span", null, "ADX Auto-Shift: ", h("strong", null, "+" + aiBrain.learnedAdjustments.adxDelta)),
        h("span", null, "AI Position Sizing: ", h("strong", null, (aiBrain.learnedAdjustments.sizeMultiplier * 100).toFixed(0) + "%")),
        h("span", null, "Streak: ", h("strong", null, aiBrain.winStreak > 0 ? aiBrain.winStreak + "W" : aiBrain.lossStreak > 0 ? aiBrain.lossStreak + "L" : "0"))
      ),
      h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", alignItems: "stretch", gap: 8 } },
        Object.entries(aiBrain.regimeStats).map(([name, s]) =>
          h("div", { key: name, style: { background: "#fff", padding: 8, borderRadius: 4, border: "1px solid #ddd" } },
            h("div", { style: { fontWeight: 700, fontSize: 11, lineHeight: 1.25, marginBottom: 3 } }, (name === "AI_AUTO_ADAPTIVE" ? "AI ADAPTIVE BRAIN" : name.replace(/_/g, " "))),
            h("div", null, "Trades: " + s.trades + " | Win: " + (s.trades > 0 ? Math.round((s.wins / s.trades) * 100) : 0) + "% | Weight: " + s.weight + "x"),
            h("div", { style: { color: s.netPnL >= 0 ? "#0f766e" : "#c62828", fontWeight: 600 } }, "Net P&L: ₹" + s.netPnL.toFixed(2))
          )
        )
      )
    ),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd', marginBottom: 12 } },
      numInput('RSI Buy Cross (>=)', 'rsiBuyThreshold'),
      numInput('RSI Oversold (<=)', 'rsiOversold'),
      numInput('ADX Trend Min (>)', 'adxTrendMin'),
      numInput('ADX Sideways Max (<)', 'adxSidewaysMax'),
      numInput('ATR Trail Multiplier', 'atrMultiplier', '0.1'),
      numInput('Take-Profit Target (%)', 'targetProfitPct', '0.1', '#0f766e'),
      numInput('Hard Stop-Loss (%)', 'hardStopLossPct', '0.1', '#c62828'),
      numInput('Max Capital / Stock (₹)', 'maxCapitalPerTrade', '1000'),
      numInput('Max Open Positions', 'maxOpenPositions', '1'),
      numInput('Total Capital Cap (₹)', 'maxTotalCapital', '5000'),
      numInput('Min NSE Score (0-100)', 'minNseScore', '1'),
      numInput('Min AI Signal Score (0-100)', 'minAiSignalScore', '5'),
      numInput('Min MCX Score (0-100)', 'minMcxScore', '1'),
      numInput('Max NSE Trend (%)', 'maxNseTrendPct', '0.1'),
      numInput('Max MCX Trend (%)', 'maxMcxTrendPct', '0.1'),
      numInput('Extreme Mover Alert (%)', 'extremeMoverPct', '0.1', '#7c3aed'),
      numInput('Max Daily Trades', 'maxDailyTrades', '5'),
      numInput('Max Consecutive Losses', 'maxConsecutiveLosses', '1'),
      numInput('Min Warmup Bars', 'minWarmupBars', '1'),
      numInput('Parallel Scan Workers', 'parallelWorkers', '1'),
      numInput('MCX Triple Boost (pts)', 'mcxTripleBoost', '1'),
      numInput('Stagnant Exit (mins)', 'stagnantExitMins', '5'),
      h('div', { style: { display: 'flex', flexDirection: 'column', justifyContent: 'center', background: '#f8fafc', padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' } },
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#0f172a', cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: algoConfig.autoBuyEarlySurge !== false,
            onChange: (e) => setAlgoConfig({ ...algoConfig, autoBuyEarlySurge: e.target.checked }),
          }),
          'Auto-Buy Early Surge Movers'
        )
      )
    ),
    (() => {
        const validSelected = (algoConfig.selectedTokens || []).filter((t) => instrumentByToken.has(String(t)));
        const displayTokens = validSelected.length > 0 ? validSelected : instruments.filter((i) => i.tradable).slice(0, 10).map((i) => String(i.token));
        const usingDb = dbScanData.rows && dbScanData.rows.length > 0;
        const totalItems = usingDb ? dbScanData.total : displayTokens.length;
        const totalPages = usingDb ? dbScanData.totalPages : Math.max(1, Math.ceil(displayTokens.length / scanLimit));
        const fallbackSlice = displayTokens.slice((scanPage - 1) * scanLimit, scanPage * scanLimit);

        return h('div', { style: { padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd', marginBottom: 12, overflowX: 'auto' } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 } },
            h('strong', { style: { fontSize: 13 } }, 'Monitored Stocks & Live Indicator Telemetry (' + totalItems + ' stored in DB' + (dbScanData.tradingDate ? ' • ' + dbScanData.tradingDate : '') + (scanLoading ? ' • Loading...' : '') + '):'),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
              h('input', {
                type: 'text',
                placeholder: 'Search symbol...',
                value: scanSearch,
                onChange: (e) => { setScanSearch(e.target.value); setScanPage(1); },
                style: { padding: '4px 8px', fontSize: 12, borderRadius: 4, border: '1px solid #ccc', width: 140 }
              }),
              h('select', {
                value: scanLimit,
                onChange: (e) => { setScanLimit(Number(e.target.value)); setScanPage(1); },
                style: { padding: '4px 6px', fontSize: 12, borderRadius: 4, border: '1px solid #ccc' }
              },
                h('option', { value: 15 }, '15 / page'),
                h('option', { value: 20 }, '20 / page'),
                h('option', { value: 50 }, '50 / page')
              ),
              h('button', {
                onClick: handleClearEodScanner,
                style: { padding: '4px 8px', fontSize: 12, background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }
              }, 'Clear EOD')
            )
          ),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 } },
            instruments.filter((i) => i.tradable).slice(0, 40).map((inst) => {
              const active = algoConfig.selectedTokens.includes(inst.token);
              return h('button', {
                key: inst.token,
                onClick: () => toggleAlgoToken(inst.token),
                style: { padding: '4px 8px', borderRadius: 4, border: active ? '1px solid #0f766e' : '1px solid #ccc', background: active ? '#d1fae5' : '#f9fafb', fontSize: 12, cursor: 'pointer' },
              }, (active ? '✓ ' : '+ ') + inst.symbol);
            })
          ),
          h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' } },
            h('thead', null,
              h('tr', { style: { borderBottom: '1px solid #ddd', background: '#f9fafb' } },
                ['Stock', 'LTP', 'VWAP', 'EMA 20/50', 'RSI(14)', 'ADX(14)', 'BB Band'].map((col) => h('th', { key: col, style: { padding: 6 } }, col))
              )
            ),
            h('tbody', null,
              usingDb
                ? dbScanData.rows.map((row) => {
                    const liveInd = liveTicks[row.token] && instrumentByToken.get(row.token)
                      ? computeIndicators(priceHistoryRef.current[row.token] || [], liveTicks[row.token], row.ltp)
                      : null;
                    const ltp = liveInd ? liveInd.ltp : row.ltp;
                    const vwap = liveInd ? liveInd.vwap : row.vwap;
                    const ema20 = liveInd ? liveInd.ema20 : row.ema20;
                    const ema50 = liveInd ? liveInd.ema50 : row.ema50;
                    const rsi14 = liveInd ? liveInd.rsi14 : row.rsi14;
                    const adx14 = liveInd ? liveInd.adx14 : row.adx14;
                    const bbLower = liveInd ? liveInd.bb.lower : row.bbLower;
                    const bbUpper = liveInd ? liveInd.bb.upper : row.bbUpper;
                    return h('tr', { key: row.token || row._id, onClick: () => setSelectedResearchStock({ symbol: row.symbol, token: row.token, exchange: instrumentByToken.get(row.token)?.exchange || 'NSE', ltp, vwap, ema20, ema50, rsi14, adx14, bbLower, bbUpper, fallbackCloses: priceHistoryRef.current[row.token] || [] }), title: 'Click to view candlestick chart & investment metrics', style: { borderBottom: '1px solid #eee', cursor: 'pointer' } },
                      h('td', { style: { padding: 6 } }, h('strong', null, row.symbol)),
                      h('td', { style: { padding: 6 } }, '₹' + Number(ltp).toFixed(2)),
                      h('td', { style: { padding: 6 } }, '₹' + Number(vwap).toFixed(2)),
                      h('td', { style: { padding: 6 } }, Number(ema20).toFixed(1) + ' / ' + Number(ema50).toFixed(1)),
                      h('td', { style: { padding: 6 } }, Number(rsi14).toFixed(1)),
                      h('td', { style: { padding: 6 } }, Number(adx14).toFixed(1)),
                      h('td', { style: { padding: 6 } }, '₹' + Number(bbLower).toFixed(1) + ' - ₹' + Number(bbUpper).toFixed(1))
                    );
                  })
                : fallbackSlice.map((token) => {
                    const inst = instrumentByToken.get(token);
                    if (!inst) return null;
                    const ind = computeIndicators(priceHistoryRef.current[token] || [], liveTicks[token], inst.fallbackPrice);
                    return h('tr', { key: token, onClick: () => setSelectedResearchStock({ symbol: inst.symbol, token, exchange: inst.exchange || 'NSE', ltp: ind.ltp, vwap: ind.vwap, ema20: ind.ema20, ema50: ind.ema50, rsi14: ind.rsi14, adx14: ind.adx14, bbLower: ind.bb.lower, bbUpper: ind.bb.upper, fallbackCloses: priceHistoryRef.current[token] || [] }), title: 'Click to view candlestick chart & investment metrics', style: { borderBottom: '1px solid #eee', cursor: 'pointer' } },
                      h('td', { style: { padding: 6 } }, h('strong', null, inst.symbol)),
                      h('td', { style: { padding: 6 } }, '₹' + ind.ltp.toFixed(2)),
                      h('td', { style: { padding: 6 } }, '₹' + ind.vwap.toFixed(2)),
                      h('td', { style: { padding: 6 } }, ind.ema20.toFixed(1) + ' / ' + ind.ema50.toFixed(1)),
                      h('td', { style: { padding: 6 } }, ind.rsi14.toFixed(1)),
                      h('td', { style: { padding: 6 } }, ind.adx14.toFixed(1)),
                      h('td', { style: { padding: 6 } }, '₹' + ind.bb.lower.toFixed(1) + ' - ₹' + ind.bb.upper.toFixed(1))
                    );
                  })
            )
          ),
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, fontSize: 12 } },
            h('button', {
              disabled: scanPage <= 1,
              onClick: () => setScanPage((p) => Math.max(1, p - 1)),
              style: { padding: '4px 10px', cursor: scanPage <= 1 ? 'not-allowed' : 'pointer' }
            }, '← Prev'),
            h('span', null, 'Page ' + scanPage + ' of ' + totalPages + ' (' + totalItems + ' total)'),
            h('button', {
              disabled: scanPage >= totalPages,
              onClick: () => setScanPage((p) => Math.min(totalPages, p + 1)),
              style: { padding: '4px 10px', cursor: scanPage >= totalPages ? 'not-allowed' : 'pointer' }
            }, 'Next →')
          )
        );
      })(),
    (() => {
      let savedAudit = [];
      try { savedAudit = JSON.parse(localStorage.getItem("stockvelo_ai_audit_logs_v1") || "[]"); } catch {}
      if (savedAudit.length === 0 && Array.isArray(algoLogs) && algoLogs.length > 0) {
        savedAudit = algoLogs.filter((l) => {
          const m = String(l.message || "");
          return l.type === "BUY" || l.type === "SELL" || m.startsWith("AI Signal Confirm:") || m.startsWith("AI Signal Reject:") || m.startsWith("Order REJECTED:") || m.includes("Trailing Stop") || m.includes("Stop-Loss") || m.includes("Take-Profit");
        }).map((l) => {
          const m = String(l.message || "");
          const isMissed = m.startsWith("Order REJECTED:") || (m.startsWith("AI Signal Reject:") && (m.includes("Neutral setup") || m.includes("not overbought enough") || m.includes("fight trend")));
          return { ...l, category: isMissed ? "MISSED" : "EXEC_AI" };
        });
        if (savedAudit.length > 0) { try { localStorage.setItem("stockvelo_ai_audit_logs_v1", JSON.stringify(savedAudit)); } catch {} }
      }
      const liveMissedFromLogs = (algoLogs || []).filter((l) => { const m = String(l.message || ""); return m.startsWith("AI Signal Reject:") || m.startsWith("Order REJECTED:") || m.includes("F&O Short Guard:") || m.includes("Ask-Book Depth Guard:") || m.includes("Cap Gate:"); }).map((l) => ({ ...l, category: "MISSED" }));
      const _todayIstStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const _mKey = "stockvelo_movers_archive_v1";
      let _savedMovers = [];
      try { _savedMovers = JSON.parse(localStorage.getItem(_mKey) || "[]").filter((x) => x.dateIst === _todayIstStr); } catch {}
      const _freshMovers = (algoLogs || []).filter((l) => { const m = String(l.message || ""); return m.includes("EXTREME MOVER:") || m.includes("9:15 AM Early-Mover"); }).map((l) => ({ ...l, dateIst: _todayIstStr }));
      if (_freshMovers.length > 0) {
        const _seenM = new Set(_savedMovers.map((x) => x.time + "|" + x.message));
        const _addedM = _freshMovers.filter((x) => !_seenM.has(x.time + "|" + x.message));
        if (_addedM.length > 0) {
          _savedMovers = [..._addedM, ..._savedMovers].slice(0, 400);
          try { localStorage.setItem(_mKey, JSON.stringify(_savedMovers)); } catch {}
        }
      }
      const _allMoversToday = [..._freshMovers, ..._savedMovers].filter((v, idx, arr) => arr.findIndex((a) => a.time === v.time && a.message === v.message) === idx);
      const early915Logs = _allMoversToday.filter((l) => String(l.message || "").includes("9:15 AM Early-Mover")); //  (algoLogs || []).filter((l) => String(l.message || "").includes("9:15 AM Early-Mover"));
      const _clearedTs = Number(localStorage.getItem("stockvelo_logs_cleared_ts_v1") || 0); const _executedOrderLogs = (orders || []).filter((o) => o.status === "EXECUTED" && new Date(o.timestamp || Date.now()).getTime() > _clearedTs && new Date(o.timestamp || Date.now()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) === _todayIstStr).map((o) => ({ id: "ord_" + (o.orderId || o._id || o.timestamp), time: new Date(o.timestamp || Date.now()).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }), type: o.side === "BUY" ? "BUY" : "SELL", category: "EXEC_AI", message: "EXECUTED " + o.side + " " + o.quantity + " " + o.symbol + " @ ₹" + Number(o.executionPrice || o.price || 0).toFixed(2) + " (" + (o.productType || "INTRADAY") + ")" + (() => { try { const r = JSON.parse(localStorage.getItem("stockvelo_last_ai_reason_v1") || "{}")[String(o.symbol || "")]; return r ? " | AI: " + r : ""; } catch { return ""; } })() }));
      const liveExecFromLogs = (algoLogs || []).filter((l) => { const m = String(l.message || ""); return !m.includes("9:15 AM Early-Mover") && (l.type === "BUY" || l.type === "SELL" || m.startsWith("EXECUTED ") || m.startsWith("AI Signal Confirm:") || m.includes("STOP-LOSS") || m.includes("TRAILING STOP") || m.includes("TAKE-PROFIT") || m.includes("Square Off")); }).map((l) => ({ ...l, category: "EXEC_AI" }));
      const seenIds = new Set();
      const execAiLogs = [..._executedOrderLogs, ...savedAudit.filter((x) => x.category === "EXEC_AI" || x.category === "BOTH"), ...liveExecFromLogs].filter((x) => { const k = x.time + "_" + x.message; if (seenIds.has(k)) return false; seenIds.add(k); return true; }); if (liveExecFromLogs.length > 0) { try { const mergedAll = [...execAiLogs, ...savedAudit.filter((x) => x.category === "MISSED")].slice(0, 500); if (mergedAll.length > savedAudit.length) localStorage.setItem("stockvelo_ai_audit_logs_v1", JSON.stringify(mergedAll)); } catch {} }
      const missedLogs = [...liveMissedFromLogs, ...savedAudit.filter((x) => x.category === "MISSED" || x.category === "BOTH")].filter((v, idx, arr) => arr.findIndex((a) => a.time === v.time && a.message === v.message) === idx);
      const _auditExtreme = savedAudit.filter((l) => l.category === "EXTREME" || String(l.message || "").includes("EXTREME MOVER:"));
      const extremeLogs = [..._allMoversToday.filter((l) => String(l.message || "").includes("EXTREME MOVER:")), ..._auditExtreme].filter((v, idx, arr) => arr.findIndex((a) => a.message === v.message) === idx);
      const minExtPct = Number(algoConfig?.extremeMoverPct || 2.5);
      const minVwapGap = Number(algoConfig?.hardStopLossPct || 0.95) * 1.2;
      const minContRank = Math.round(Number(algoConfig?.hardStopLossPct || 0.95) * 75);
      if (!window.__svLiveSymCache) window.__svLiveSymCache = {};
      const earliestBySym = new Map();
      [...extremeLogs].reverse().forEach((el) => {
        const rm = String(el.message || "").replace(/^⭐[^—]+—\s*/, "");
        const s = rm.split("EXTREME MOVER:")[1]?.trim().split(/\s+/)[0]?.toUpperCase() || "";
        const lM = rm.match(/LTP ₹(\d+\.\d+)/);
        const pM = rm.match(/([+-]?\d+\.\d+)%/);
        if (s && lM && !earliestBySym.has(s)) earliestBySym.set(s, { ltp: Number(lM[1]), pct: pM ? Number(pM[1]) : 0 });
        if (s && lM) {
          const prevC = window.__svLiveSymCache[s]?.tick;
          if (!prevC || !prevC._isLiveWs) window.__svLiveSymCache[s] = { inst: { symbol: s }, tick: { ltp: Number(lM[1]), pctChange: pM ? Number(pM[1]) : 0 } };
        }
      });
      Object.entries(liveTicks || {}).forEach(([tok, tk]) => {
        const s = String(tk?.symbol || "").toUpperCase().replace(/-EQ$/, "");
        if (s && Number(tk?.ltp || 0) > 0) window.__svLiveSymCache[s] = { inst: { token: tok, symbol: s }, tick: { ...tk, _isLiveWs: true } };
      });
      const liveBySym = new Map(Object.entries(window.__svLiveSymCache));
      Object.entries(liveTicks || {}).forEach(([tok, tk]) => {
        const s = String(tk?.symbol || "").toUpperCase().replace(/-EQ$/, "");
        if (s) liveBySym.set(s, { inst: { token: tok, symbol: s }, tick: tk });
      });
      (instruments || []).forEach((ins) => {
        const s = String(ins.symbol || "").toUpperCase();
        if (s && !liveBySym.has(s)) liveBySym.set(s, { inst: ins, tick: (liveTicks || {})[String(ins.token)] || {} });
      });
      const scoredExtremeLogs = extremeLogs.map((l) => {
        const raw = String(l.message || "").replace(/^⭐[^—]+—\s*/, "");
        const sym = raw.split("EXTREME MOVER:")[1]?.trim().split(/\s+/)[0]?.toUpperCase() || "";
        const pctM = raw.match(/([+-]?\d+\.\d+)%/);
        const ltpM = raw.match(/LTP ₹(\d+\.\d+)/);
        const vwapM = raw.match(/VWAP ₹(\d+\.\d+)/);
        const alertPct = pctM ? Number(pctM[1]) : 0;
        const alertLtp = earliestBySym.get(sym)?.ltp || (ltpM ? Number(ltpM[1]) : 0);
        const vwap = vwapM ? Number(vwapM[1]) : 0;
        const liveEntry = liveBySym.get(sym);
        const liveLtp = Number(liveEntry?.tick?.ltp || alertLtp);
        const livePct = Number(liveEntry?.tick?.pctChange ?? alertPct);
        const postAlertGainPct = alertLtp > 0 ? ((liveLtp - alertLtp) / alertLtp) * 100 : 0;
        const vwapGapPct = vwap > 0 ? ((liveLtp - vwap) / vwap) * 100 : 0;
        const tbq = Number(liveEntry?.tick?.totalBuyQty || 0);
        const tsq = Number(liveEntry?.tick?.totalSellQty || 0);
        const bookImbPct = (tbq + tsq) > 0 ? ((tbq - tsq) / (tbq + tsq)) * 100 : 0;
        const uc = Number(liveEntry?.tick?.upperCircuit || 0);
        const headroomPct = (uc > 0 && liveLtp > 0) ? ((uc - liveLtp) / liveLtp) * 100 : 10;
        const isLongBreakout = raw.includes("SURGE LONG WATCH") && livePct >= minExtPct && vwapGapPct >= minVwapGap && postAlertGainPct >= 0 && headroomPct >= minExtPct;
        const isShortBreakdown = raw.includes("CRASH SHORT WATCH") && livePct <= -minExtPct && vwapGapPct <= -minVwapGap && postAlertGainPct <= 0;
        const accelPts = Math.min(25, Math.max(0, (isLongBreakout ? postAlertGainPct : -postAlertGainPct) * 6));
        const vwapPts = Math.min(20, Math.abs(vwapGapPct) * 5);
        const bookPts = Math.min(15, Math.max(0, (isLongBreakout ? bookImbPct : -bookImbPct) * 0.4));
        const headPts = isLongBreakout ? Math.min(10, headroomPct) : 8;
        const contScore = Math.min(99, Math.round(30 + accelPts + vwapPts + bookPts + headPts));
        const isTopPick = (isLongBreakout || isShortBreakdown) && contScore >= minContRank;
        const infoStr = "[Score " + contScore + "/99 | Live " + (livePct >= 0 ? "+" : "") + livePct.toFixed(2) + "% | Since Alert " + (postAlertGainPct >= 0 ? "+" : "") + postAlertGainPct.toFixed(2) + "% | VWAP Gap " + (vwapGapPct >= 0 ? "+" : "") + vwapGapPct.toFixed(2) + "%] — ";
        const tag = isTopPick ? ("⭐ TOP #" + contScore + " " + infoStr) : infoStr;
        return { ...l, _sym: sym, _contScore: contScore, _isTopPick: isTopPick, message: tag + raw };
      }).sort((a, b) => (b._isTopPick ? 1 : 0) - (a._isTopPick ? 1 : 0) || b._contScore - a._contScore).filter((item, idx, arr) => !item._sym || arr.findIndex((x) => x._sym === item._sym) === idx);
      const activeList = logTab === "EXEC_AI" ? execAiLogs : logTab === "MISSED" ? missedLogs : logTab === "EXTREME" ? scoredExtremeLogs : logTab === "EARLY_915" ? early915Logs : algoLogs;
      const latestAiLine = execAiLogs.find((x) => String(x.message || "").includes("Ollama ") || String(x.message || "").includes("Groq") || String(x.message || "").includes("Gemini"));
      const detectedProvider = latestAiLine ? (String(latestAiLine.message).match(/(Ollama\s+[^:|)]+|Groq|Gemini)/)?.[1]?.trim() || "Ollama qwen2.5:7b") : auditProvider;
      const runAiSelfAudit = async () => {
        setIsAuditing(true);
        try {
          const vetoCounts = {};
          missedLogs.forEach((m) => {
            const r = String(m.message || "").split("—")[1]?.trim() || String(m.message || "").slice(0, 60);
            vetoCounts[r] = (vetoCounts[r] || 0) + 1;
          });
          const topVetoes = Object.entries(vetoCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + " (" + v + "x)").join("; ") || "None";
          const liveCounts = {}; (typeof algoLogs !== "undefined" ? algoLogs : []).forEach((l) => { const m = String(l.message || ""); const k = m.includes("trade score reject") ? "Score < Min" : m.includes("no strategy signal") ? "No Signal" : m.includes("daily max trend exhausted") ? "Max Trend Exhausted" : m.includes("AI Signal Reject:") ? ("LLM Veto: " + (m.split("—")[1]?.trim() || "Other")) : m.includes("AI Signal Confirm:") ? "LLM Confirm" : null; if (k) liveCounts[k] = (liveCounts[k] || 0) + 1; }); const activeLogSummary = Object.entries(liveCounts).sort((a,b) => b[1]-a[1]).map(([k,v]) => k + " (" + v + "x)").join(", ") || "None";
        const recentFills = "Active Stream (" + (typeof algoLogs !== "undefined" ? algoLogs : []).length + " ticks): " + activeLogSummary + "\n" + (execAiLogs.filter((x) => x.type === "BUY" || x.type === "SELL").slice(0, 12).map((x) => "[" + x.time + "] " + x.message).join("\n") || "") + "\nOpen Positions: " + ((openPositions || []).map((p) => p.symbol + " " + (p.netQty > 0 ? "LONG" : "SHORT") + " " + Math.abs(p.netQty) + " @ ₹" + Number(p.avgPrice || 0).toFixed(2)).join(", ") || "None");
          const brainStats = Object.entries(aiBrain?.strategies || {}).map(([k, s]) => k + ": " + (s.trades || 0) + " trades, Net ₹" + Number(s.netPnL || 0).toFixed(0)).join(" | ");
          const prompt = "You are an algorithmic trading strategy auditor. Analyze these live trading logs and suggest 3 concrete code or strategy logic improvements (NOT UI parameter changes):\nBrain Stats: " + brainStats + "\nTop Non-UI Missed Setups / LLM Vetoes: " + topVetoes + "\nRecent Fills:\n" + recentFills;
          const ac = new AbortController(); const tid = setTimeout(() => ac.abort(), 40000); auditTriggerRef.current = runAiSelfAudit; const bResp = await fetch(API_BASE + "/api/ai/strategy-audit", { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brainStats, topVetoes, recentFills }) }); clearTimeout(tid);
          const bData = await bResp.json();
          const replyText = bData?.answer || bData?.reply || bData?.response || bData?.text;
          if (replyText) {
            const prov = (bData.source || bData.provider) || detectedProvider || "Ollama qwen2.5:7b";
            setAuditProvider(prov);
            const stamped = "[" + new Date().toLocaleTimeString() + " · " + prov + "]\n" + replyText;
            setAiAuditReport(stamped);
            try {
              const hKey = "stockvelo_ai_improviser_history_v1";
              const prevH = JSON.parse(localStorage.getItem(hKey) || "[]");
              const normR = String(replyText || "").trim(); if (!prevH.some((h) => String(h.text || "").split("Active Stream")[0].trim() === normR.split("Active Stream")[0].trim())) { localStorage.setItem(hKey, JSON.stringify([{ id: Date.now(), time: new Date().toLocaleTimeString(), provider: prov, text: normR }, ...prevH].slice(0, 30))); }
            } catch {}
            setIsAuditing(false);
            return;
          }
          throw new Error("No LLM reply field");
        } catch (err) {
          setAuditProvider("Deterministic Engine");
          const vetoCounts = {};
          missedLogs.forEach((m) => { const r = String(m.message || "").split("—")[1]?.trim() || "Veto"; vetoCounts[r] = (vetoCounts[r] || 0) + 1; });
          const topVetoes = Object.entries(vetoCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + " (" + v + "x)").join("; ") || "None";
          const rejMap = {}; (typeof algoLogs !== "undefined" ? algoLogs : []).forEach((l) => { const m = String(l.message || ""); const k = m.includes("trade score reject") ? "Score < Min" : m.includes("no strategy signal") ? "No Pullback/Breakout" : m.includes("daily max trend exhausted") ? "Max Trend Exhausted" : m.includes("AI Signal Reject:") ? (m.split("—")[1]?.trim() || "LLM Veto") : null; if (k) rejMap[k] = (rejMap[k] || 0) + 1; }); const liveBreakdown = Object.entries(rejMap).sort((a,b) => b[1]-a[1]).map(([k,v]) => k + ": " + v).join(" | ") || "Warming up"; setAiAuditReport("[" + new Date().toLocaleTimeString() + " · Deterministic Engine]\n1. Live Scan Breakdown (" + (typeof algoLogs !== "undefined" ? algoLogs : []).length + " recent ticks): " + liveBreakdown + ".\n2. Non-UI Missed Setups / LLM Vetoes (" + missedLogs.length + " logged): " + topVetoes + ".\n3. Runtime Advice: With " + (algoConfig?.parallelWorkers || 8) + " parallel workers active, keep Max NSE Trend (" + (algoConfig?.maxNseTrendPct || 3.5) + "%) <= 3.5% to avoid late midday extensions.");
        }
        setIsAuditing(false);
      };
      const tabBtn = (id, label) => h('button', {
        onClick: () => { setLogTab(id); if (id === "IMPROVE" && !aiAuditReport) runAiSelfAudit(); },
        style: { padding: '4px 10px', fontSize: 12, fontWeight: 600, borderRadius: 4, border: '1px solid #cbd5e1', background: logTab === id ? '#0f172a' : '#f8fafc', color: logTab === id ? '#fff' : '#1e293b', cursor: 'pointer' }
      }, label);
      return h('div', { style: { padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' } },
        h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
            tabBtn('ALL', 'All Logs (' + algoLogs.length + ')'),
            tabBtn('EXEC_AI', 'Bought & AI Decisions (' + execAiLogs.length + ')'),
            tabBtn('MISSED', 'Missed Setups & Issues (' + missedLogs.length + ')'),
            tabBtn('EXTREME', 'Extreme Movers (' + extremeLogs.length + ')'),
            tabBtn('EARLY_915', '9:15 Early Movers (' + early915Logs.length + ')'),
            tabBtn('IMPROVE', 'AI Brain Improviser')
          ),
          h('div', { style: { display: 'flex', gap: 6 } },
            h('button', { onClick: () => simulateRegimeTick('BREAKOUT'), style: { fontSize: 12 } }, 'Test BUY Breakout'),
            h('button', { onClick: () => simulateRegimeTick('MEAN_REV'), style: { fontSize: 12 } }, 'Test SELL Breakdown'),
            h('button', { onClick: () => simulateRegimeTick('PROFIT'), style: { fontSize: 12 } }, 'Test +1.8% Exit'),
            h('button', { onClick: () => { try { localStorage.setItem("stockvelo_logs_cleared_ts_v1", String(Date.now())); localStorage.removeItem("stockvelo_movers_archive_v1"); localStorage.removeItem("stockvelo_ai_audit_logs_v1"); localStorage.removeItem("stockvelo_ai_improviser_history_v1"); } catch {} setAiAuditReport(""); setAlgoLogs([]); }, style: { fontSize: 12 } }, 'Clear')
          )
        ),
        logTab === "IMPROVE"
          ? h('div', { style: { padding: 10, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 12 } },
              h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
                h('strong', { style: { color: '#0f172a' } }, `AI Strategy Brain — Live Log Auditor & Improvement Advisor (${detectedProvider})`),
                h('button', { onClick: runAiSelfAudit, disabled: isAuditing, style: { padding: '4px 10px', fontSize: 12, fontWeight: 600, background: '#0284c7', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' } }, isAuditing ? 'Analyzing Logs...' : 'Re-Run AI Log Audit')
              ),
              (() => { let hist = []; try { hist = JSON.parse(localStorage.getItem("stockvelo_ai_improviser_history_v1") || "[]"); } catch {} if (hist.length === 0) return h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0, lineHeight: 1.5, color: '#1e293b' } }, aiAuditReport || 'Click "Re-Run AI Log Audit" to scan executed trades and non-UI missed setups.'); return h('div', { style: { maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 } }, hist.map((item) => h('div', { key: item.id, style: { padding: 8, background: '#fff', border: '1px solid #cbd5e1', borderRadius: 4 } }, h('div', { style: { fontWeight: 700, color: '#0369a1', marginBottom: 4 } }, "[" + item.time + " · " + item.provider + "]"), h('pre', { style: { whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0, lineHeight: 1.45, color: '#1e293b' } }, item.text)))); })()
            )
          : h('div', { style: { maxHeight: 240, overflowY: 'auto', fontSize: 12 } },
              activeList.length === 0
                ? h('p', { style: { color: '#666', margin: 0 } }, logTab === "ALL" ? 'Enable Auto-Search or Start Auto Strategy to scan live NSE stocks.' : 'No entries recorded in this tab yet — live fills, LLM decisions, and non-UI missed setups will appear here automatically.')
                : activeList.map((l) =>
                    h('div', {
                      key: l.id,
                      style: { padding: '5px 0', borderBottom: '1px solid #eee', color: l.type === 'BUY' ? '#0f766e' : l.type === 'SELL' ? '#b45309' : l.category === 'MISSED' ? '#b91c1c' : '#333', fontWeight: l.type !== 'INFO' || l.category === 'MISSED' ? 600 : 400 },
                    }, '[' + l.time + '] ' + l.message)
                  )
            )
      );
    })(),
    selectedResearchStock && h(StockResearchModal, { stock: selectedResearchStock, onClose: () => setSelectedResearchStock(null) })
  );
}
