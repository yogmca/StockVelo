import React, { useState, useEffect } from 'react';
import { API_BASE } from './config';
const h = React.createElement;

export default function StockResearchModal({ stock, onClose }) {
  const [interval, setInterval] = useState('ONE_DAY');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hoverIdx, setHoverIdx] = useState(null);

  useEffect(() => {
    if (!stock) return;
    let cancelled = false;
    setLoading(true);
    setHoverIdx(null);
    const params = new URLSearchParams({
      symbol: stock.symbol || '',
      token: stock.token || '',
      exchange: stock.exchange || 'NSE',
      interval,
    });
    fetch(API_BASE + '/api/market/stock-research?' + params.toString())
      .then((r) => r.json())
      .then((res) => {
        if (!cancelled) { setData(res); setLoading(false); }
      })
      .catch(() => {
        if (!cancelled) { setData({ success: false }); setLoading(false); }
      });
    return () => { cancelled = true; };
  }, [stock, interval]);

  if (!stock) return null;

  const candles = Array.isArray(data?.candles) && data.candles.length > 0
    ? data.candles
    : (Array.isArray(stock.fallbackCloses) && stock.fallbackCloses.length > 0
        ? stock.fallbackCloses.map((c, idx) => ({
            timestamp: 'Bar ' + (idx + 1),
            open: idx > 0 ? stock.fallbackCloses[idx - 1] : c,
            high: Math.max(c, idx > 0 ? stock.fallbackCloses[idx - 1] : c),
            low: Math.min(c, idx > 0 ? stock.fallbackCloses[idx - 1] : c),
            close: c,
            volume: 0,
          }))
        : []);

  const ltp = Number(stock.ltp ?? candles[candles.length - 1]?.close ?? 0);
  const vwap = Number(stock.vwap ?? ltp);
  const ema20 = Number(stock.ema20 ?? ltp);
  const ema50 = Number(stock.ema50 ?? ema20);
  const rsi14 = Number(stock.rsi14 ?? 50);
  const adx14 = Number(stock.adx14 ?? 0);
  const bbLower = Number(stock.bbLower ?? ltp * 0.98);
  const bbUpper = Number(stock.bbUpper ?? ltp * 1.02);

  const isUptrend = ltp > ema20 && ema20 >= ema50;
  const isDowntrend = ltp < ema20 && ema20 <= ema50;

  let verdictLabel = 'SIDEWAYS_CONSOLIDATION';
  let verdictColor = '#b45309';
  let verdictBg = '#fff3e0';
  let verdictNote = 'Price is ranging near moving averages. Watch for a clean breakout above ' + bbUpper.toFixed(2) + ' or a pullback near ' + bbLower.toFixed(2) + '.';

  if (isUptrend && rsi14 >= 45 && rsi14 <= 72) {
    verdictLabel = 'BULLISH UPTREND (INVESTMENT GRADE)';
    verdictColor = '#065f46';
    verdictBg = '#d1fae5';
    verdictNote = 'Trading above both 20 & 50 EMAs with healthy momentum (RSI ' + rsi14.toFixed(1) + '). Favourable trend structure for accumulation above VWAP (' + vwap.toFixed(2) + ').';
  } else if (rsi14 <= 32) {
    verdictLabel = 'OVERSOLD VALUE PULLBACK';
    verdictColor = '#1e40af';
    verdictBg = '#dbeafe';
    verdictNote = 'RSI (' + rsi14.toFixed(1) + ') indicates oversold conditions near lower Bollinger support (' + bbLower.toFixed(2) + '). Watch for reversal confirmation before accumulating.';
  } else if (rsi14 >= 75) {
    verdictLabel = 'OVERBOUGHT / EXTENDED';
    verdictColor = '#991b1b';
    verdictBg = '#fee2e2';
    verdictNote = 'RSI (' + rsi14.toFixed(1) + ') is overextended near upper resistance (' + bbUpper.toFixed(2) + '). Avoid chasing highs; wait for a dip toward EMA20 (' + ema20.toFixed(2) + ').';
  } else if (isDowntrend) {
    verdictLabel = 'BEARISH DOWNTREND';
    verdictColor = '#991b1b';
    verdictBg = '#fee2e2';
    verdictNote = 'Price is below 20 & 50 EMAs. Avoid fresh long investments until price reclaims EMA20 (' + ema20.toFixed(2) + ').';
  }

  const W = 720, H = 260, PAD_L = 56, PAD_R = 16, PAD_T = 18, PAD_B = 26;
  const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;
  let minP = Infinity, maxP = -Infinity;
  candles.forEach((c) => { if (c.low < minP) minP = c.low; if (c.high > maxP) maxP = c.high; });
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || minP === maxP) { minP = ltp * 0.98; maxP = ltp * 1.02; }
  const padRange = (maxP - minP) * 0.08 || 1;
  minP -= padRange; maxP += padRange;
  const yOf = (price) => PAD_T + ((maxP - price) / (maxP - minP)) * plotH;

  const activeCandle = candles.length > 0 ? ((hoverIdx !== null && candles[hoverIdx]) || candles[candles.length - 1]) : { open: ltp, high: ltp, low: ltp, close: ltp };

  return h('div', {
    onClick: onClose,
    style: { position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, padding: 16 },
  },
    h('div', {
      onClick: (e) => e.stopPropagation(),
      style: { background: '#fff', borderRadius: 10, width: '100%', maxWidth: 800, maxHeight: '92vh', overflowY: 'auto', padding: 20, boxShadow: '0 20px 40px rgba(0,0,0,0.25)' },
    },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e5e7eb', paddingBottom: 12, marginBottom: 14 } },
        h('div', null,
          h('h2', { style: { margin: 0, fontSize: 20, color: '#0f172a' } }, stock.symbol),
          h('span', { style: { fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#f1f5f9', color: '#475569', marginLeft: 8 } }, stock.exchange || 'NSE')
        ),
        h('button', { onClick: onClose, style: { border: '1px solid #cbd5e1', background: '#f8fafc', borderRadius: 6, padding: '6px 12px', cursor: 'pointer', fontWeight: 600, fontSize: 13 } }, 'Close')
      ),
      h('div', { style: { marginBottom: 14 } },
        h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase', color: '#64748b', marginBottom: 6 } }, 'Investment & Technical Outlook'),
        h('span', { style: { fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 99, background: verdictBg, color: verdictColor } }, verdictLabel),
        h('div', { style: { marginTop: 4, fontSize: 12, color: '#334155', lineHeight: 1.4 } }, verdictNote)
      ),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 } },
        h('div', { style: { flex: 1, minWidth: 110, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 } },
          h('div', { style: { fontSize: 10, color: '#64748b' } }, 'LTP'),
          h('div', { style: { fontSize: 14, fontWeight: 700, color: '#0f172a' } }, '₹' + ltp.toFixed(2))
        ),
        h('div', { style: { flex: 1, minWidth: 110, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 } },
          h('div', { style: { fontSize: 10, color: '#64748b' } }, 'VWAP'),
          h('div', { style: { fontSize: 14, fontWeight: 700, color: ltp >= vwap ? '#065f46' : '#b91c1c' } }, '₹' + vwap.toFixed(2))
        ),
        h('div', { style: { flex: 1, minWidth: 110, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, padding: 8 } },
          h('div', { style: { fontSize: 10, color: '#64748b' } }, 'Support / Resistance'),
          h('div', { style: { fontSize: 13, fontWeight: 700, color: '#0f172a' } }, '₹' + bbLower.toFixed(2) + ' / ₹' + bbUpper.toFixed(2))
        ),
      h('div', { style: { marginBottom: 12 } },
        h('div', { style: { fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 6 } }, 'OHLC Candlestick Chart (' + (interval === 'ONE_DAY' ? '1D' : interval) + ')'),
        h('svg', { viewBox: '0 0 ' + W + ' ' + H, style: { width: '100%', height: 'auto', display: 'block', background: '#fff', border: '1px solid #e2e8f0', borderRadius: 6 } },
          candles.map((c, idx) => {
            const step = plotW / Math.max(candles.length - 1, 1);
            const cx = PAD_L + idx * step;
            const isUp = c.close >= c.open;
            const color = isUp ? '#22c55e' : '#ef4444';
            const yHigh = yOf(c.high || 0), yLow = yOf(c.low || 0);
            const yOpen = yOf(c.open || 0), yClose = yOf(c.close || 0);
            const bodyTop = Math.min(yOpen, yClose), bodyBottom = Math.max(yOpen, yClose);
            const bodyH = Math.max(1.5, bodyBottom - bodyTop);
            return h('g', { key: idx, onMouseEnter: () => setHoverIdx(idx), onMouseLeave: () => setHoverIdx(null), style: { cursor: 'crosshair' } },
              h('line', { x1: cx, y1: yOf(c.high || 0), x2: cx, y2: yOf(c.low || 0), stroke: color, strokeWidth: 1 }),
              h('rect', { x: cx - 3, y: bodyTop, width: 6, height: bodyH, fill: color, rx: 1 }),
              h('text', { x: W - PAD_R + 4, y: yClose + 3, fill: color, fontSize: 9, fontWeight: 600, textAnchor: 'start' }, (c.close || 0).toFixed(2))
            );
          }),
          (vwap > 0 && vwap >= minP && vwap <= maxP) && h('line', { x1: PAD_L, y1: yOf(vwap), x2: W - PAD_R, y2: yOf(vwap), stroke: '#38bdf8', strokeWidth: 1, strokeDasharray: '4 3' }),
          h('text', { x: W - PAD_R - 4, y: (vwap > 0 && vwap >= minP && vwap <= maxP ? yOf(vwap) : PAD_T) - 4, fill: '#38bdf8', fontSize: 9, textAnchor: 'end' }, 'VWAP ' + vwap.toFixed(2)),
          h('text', { x: PAD_L - 6, y: yOf(maxP) - 4, fill: '#94a3b8', fontSize: 9, textAnchor: 'end' }, maxP.toFixed(2)),
          h('text', { x: PAD_L - 6, y: yOf(minP) + 4, fill: '#94a3b8', fontSize: 9, textAnchor: 'end' }, minP.toFixed(2))
        ),
        activeCandle && h('div', { style: { fontSize: 11, color: '#475569', fontFamily: 'monospace', marginTop: 4 } },
          'O ' + activeCandle.open.toFixed(2) + '  H ' + activeCandle.high.toFixed(2) + '  L ' + activeCandle.low.toFixed(2) + '  C ' + activeCandle.close.toFixed(2)
        )
      ),
      h('div', { style: { display: 'flex', gap: 6, marginBottom: 12 } },
        [{ id: 'FIVE_MINUTE', label: '5m' }, { id: 'FIFTEEN_MINUTE', label: '15m' }, { id: 'ONE_DAY', label: '1D' }].map((tf) =>
          h('button', {
            key: tf.id,
            onClick: () => setInterval(tf.id),
            style: { padding: '5px 10px', fontSize: 12, fontWeight: 600, borderRadius: 6, cursor: 'pointer', border: interval === tf.id ? '1px solid #0f766e' : '1px solid #cbd5e1', background: interval === tf.id ? '#d1fae5' : '#f9fafb', color: '#1e293b' }
          }, tf.label)
        )
      ),
      h('div', { style: { fontSize: 11, color: '#475569', fontFamily: 'monospace', marginBottom: 8 } },
        'RSI (' + rsi14.toFixed(1) + ')  ADX (' + adx14.toFixed(1) + ')  EMA20 ' + ema20.toFixed(2) + '  EMA50 ' + ema50.toFixed(2)
      ),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 12 } },
        h('button', { onClick: onClose, style: { border: '1px solid #cbd5e1', background: '#f8fafc', borderRadius: 6, padding: '6px 14px', cursor: 'pointer', fontWeight: 600 } }, 'Close Research')
      )
    )
  )
  );
}
