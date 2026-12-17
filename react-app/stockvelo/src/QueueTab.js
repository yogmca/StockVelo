import React, { useMemo, useRef } from 'react';
const top5HoldMap = {};
import { computeIndicators, scoreTradeSetup } from './strategyEngine';

const h = React.createElement;

export default function QueueTab({
  instruments,
  liveTicks,
  priceHistoryRef,
  openPositions,
  algoConfig,
  productType,
  strategyType,
  aiBrain,
}) {
  const niftyTick = liveTicks['99926000'] || {};
  const niftyPct = Number(niftyTick.pctChange || 0);

  const rankedQueue = useMemo(() => {
    const openSet = new Set((openPositions || []).map((p) => String(p.token)));
    const canShort = Boolean(algoConfig?.allowShortSell) && productType === 'INTRADAY';
    const minNse = Number(algoConfig.minNseScore);
    const minMcx = Number(algoConfig.minMcxScore);

    const ranked = (instruments || [])
      .filter((inst) => !openSet.has(String(inst.token)))
      .filter((inst) => {
        const sym = String(inst.symbol || '').toUpperCase();
        return !/(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|INDIAVIX|BEES|IETF|ETF|LIQUID)/i.test(sym);
      })
      .map((inst) => {
        const tick = liveTicks[inst.token] || {};
        const ltp = Number(tick.ltp || inst.fallbackPrice || 0);
        if (ltp <= 0) return null;
        const hist = priceHistoryRef?.current?.[inst.token] || [ltp];
        const ind = computeIndicators(hist, tick, ltp);
        const isMcx = String(inst.exchange || '').toUpperCase() === 'MCX' || /^(GOLD|SILVER|CRUDEOIL|NATURALGAS|COPPER|ZINC|ALUMINIUM|LEAD)/i.test(String(inst.symbol || ''));
        const minReq = isMcx ? minMcx : minNse;
        const sc = scoreTradeSetup({
          strategyType: strategyType === 'AI_AUTO_ADAPTIVE' ? 'VWAP_PULLBACK' : strategyType,
          productType,
          config: algoConfig,
          ind,
          tick,
          pos: null,
          canShort,
          niftyPct,
          aiBrain,
        });
        const priorityWeight = Math.abs(Number(tick.pctChange || 0)) * 10 + Math.abs(Number(tick.buySellImbalance || 0)) * 0.3;
        return {
          token: inst.token,
          symbol: inst.symbol,
          exchange: isMcx ? 'MCX' : (inst.exchange || 'NSE'),
          ltp,
          pctChange: Number(tick.pctChange || 0),
          imbalance: Number(tick.buySellImbalance || 0),
          rsi: ind.rsi14,
          vwapSpread: sc.vwapSpreadPct,
          score: sc.score,
          longScore: sc.longScore,
          shortScore: sc.shortScore,
          preferredSide: sc.preferredSide,
          reasons: sc.reasons,
          minReq,
          qualified: sc.score >= minReq && !sc.isDailyTrendExhausted,
          exhausted: sc.isDailyTrendExhausted,
          priorityWeight,
        };
      })
      .filter(Boolean)
      .sort((a, b) => (b.qualified - a.qualified) || (b.score - a.score) || (b.priorityWeight - a.priorityWeight))
      .slice(0, 25); const nowT=Date.now(); const curTop=new Set(ranked.slice(0,5).map(x=>String(x.token))); Object.keys(top5HoldMap).forEach(k=>{if(!curTop.has(k))delete top5HoldMap[k];}); ranked.slice(0,5).forEach(x=>{const k=String(x.token);if(!top5HoldMap[k])top5HoldMap[k]={since:nowT,hits:0};top5HoldMap[k].hits+=1;}); return ranked.map(x=>{const hInfo=top5HoldMap[String(x.token)];const holdSec=hInfo?Math.max(1,Math.round((nowT-hInfo.since)/1000)):0;return {...x,holdSec,holdHits:hInfo?hInfo.hits:0};}).sort((a,b)=>(b.qualified-a.qualified)||((b.score+Math.min(10,b.holdHits*2))-(a.score+Math.min(10,a.holdHits*2)))||(b.holdSec-a.holdSec));
  }, [instruments, liveTicks, priceHistoryRef, openPositions, algoConfig, productType, strategyType, niftyPct, aiBrain]);

  const maxOpen = Number(algoConfig.maxOpenPositions);
  const slotsOpen = Math.max(0, maxOpen - (openPositions || []).length);
  const top5 = rankedQueue.slice(0, 5);

  return h('div', null,
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, padding: 12, background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0' } },
      h('div', null,
        h('h3', { style: { margin: 0, fontSize: 16, color: '#0f172a' } }, 'Live AI Priority Queue (Next Stocks Lined Up)'),
        h('div', { style: { fontSize: 12, color: '#475569', marginTop: 2 } },
          'Active Slots: ', h('strong', null, (openPositions || []).length + ' / ' + maxOpen),
          ' · Free Slots Ready: ', h('strong', { style: { color: slotsOpen > 0 ? '#0f766e' : '#b45309' } }, slotsOpen),
          ' · Sorted live by Institutional Long/Short Score & Momentum'
        )
      ),
      h('div', { style: { fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 6, background: slotsOpen > 0 ? '#dcfce7' : '#fef3c7', color: slotsOpen > 0 ? '#166534' : '#92400e' } },
        slotsOpen > 0 ? 'READY TO ENTER NEXT' : 'WAITING FOR OPEN SLOT'
      )
    ),

    top5.length > 0 && h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginBottom: 16 } },
      top5.map((item, idx) =>
        h('div', {
          key: item.token,
          style: {
            padding: 10,
            borderRadius: 8,
            border: item.qualified ? '1.5px solid #0d9488' : '1px solid #cbd5e1',
            background: item.qualified ? '#f0fdfa' : '#ffffff',
          },
        },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 } },
            h('strong', { style: { fontSize: 14, color: '#0f172a' } }, '#' + (idx + 1) + ' ' + item.symbol),
            h('span', {
              style: {
                fontSize: 11,
                fontWeight: 700,
                padding: '2px 6px',
                borderRadius: 4,
                background: item.preferredSide === 'SHORT' ? '#fee2e2' : '#dcfce7',
                color: item.preferredSide === 'SHORT' ? '#991b1b' : '#166534',
              },
            }, item.preferredSide + ' · ' + item.score + '/100')
          ),
          h('div', { style: { fontSize: 12, color: '#334155' } },
            'LTP: ₹' + item.ltp.toFixed(2) + ' (',
            h('span', { style: { color: item.pctChange >= 0 ? '#0f766e' : '#c62828', fontWeight: 600 } }, (item.pctChange >= 0 ? '+' : '') + item.pctChange.toFixed(2) + '%'),
            ')'
          ),
          h('div', { style: { fontSize: 11, color: '#475569', marginTop: 3 } },
            'L:' + item.longScore + ' / S:' + item.shortScore + ' · Book: ' + (item.imbalance >= 0 ? '+' : '') + item.imbalance.toFixed(0) + '% · RSI: ' + item.rsi.toFixed(0)
          ),
          h('div', { style: { fontSize: 11, color: '#0f766e', marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } },
            (item.holdSec > 0 ? "Held Top 5: " + item.holdSec + "s · " : "") + item.reasons.slice(0, 2).join(' · ')
          )
        )
      )
    ),

    h('div', { style: { overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 8 } },
      h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12.5 } },
        h('thead', null,
          h('tr', { style: { background: '#f1f5f9', textAlign: 'left', borderBottom: '1px solid #cbd5e1' } },
            ['Rank', 'Symbol', 'Side', 'Score (L / S)', 'LTP', '% Chg', 'Order Book', 'RSI', 'Signals', 'Queue Status'].map((col) =>
              h('th', { key: col, style: { padding: '8px 10px', fontWeight: 600, color: '#334155' } }, col)
            )
          )
        ),
        h('tbody', null,
          rankedQueue.map((item, idx) =>
            h('tr', { key: item.token, style: { borderBottom: '1px solid #f1f5f9', background: item.qualified ? '#f8fffe' : '#fff' } },
              h('td', { style: { padding: '8px 10px', fontWeight: 700 } }, '#' + (idx + 1)),
              h('td', { style: { padding: '8px 10px', fontWeight: 700 } }, item.symbol, h('span', { style: { fontSize: 10, color: '#64748b', marginLeft: 4 } }, item.exchange)),
              h('td', { style: { padding: '8px 10px' } },
                h('span', { style: { padding: '2px 6px', borderRadius: 4, fontWeight: 700, fontSize: 11, background: item.preferredSide === 'SHORT' ? '#fee2e2' : '#dcfce7', color: item.preferredSide === 'SHORT' ? '#991b1b' : '#166534' } }, item.preferredSide)
              ),
              h('td', { style: { padding: '8px 10px', fontWeight: 700 } }, item.score + '/100 ', h('span', { style: { fontWeight: 400, color: '#64748b' } }, '(L:' + item.longScore + '/S:' + item.shortScore + ')')),
              h('td', { style: { padding: '8px 10px' } }, '₹' + item.ltp.toFixed(2)),
              h('td', { style: { padding: '8px 10px', color: item.pctChange >= 0 ? '#0f766e' : '#c62828', fontWeight: 600 } }, (item.pctChange >= 0 ? '+' : '') + item.pctChange.toFixed(2) + '%'),
              h('td', { style: { padding: '8px 10px', color: item.imbalance >= 0 ? '#0f766e' : '#c62828' } }, (item.imbalance >= 0 ? '+' : '') + item.imbalance.toFixed(0) + '%'),
              h('td', { style: { padding: '8px 10px' } }, item.rsi.toFixed(1)),
              h('td', { style: { padding: '8px 10px', color: '#475569' } }, item.reasons.slice(0, 3).join(', ')),
              h('td', { style: { padding: '8px 10px' } },
                item.exhausted
                  ? h('span', { style: { color: '#b45309', fontWeight: 600 } }, 'Trend Exhausted')
                  : item.qualified
                    ? h('span', { style: { color: '#0f766e', fontWeight: 700 } }, slotsOpen > 0 ? 'QUALIFIED · ENTERING' : 'QUALIFIED · QUEUED')
                    : h('span', { style: { color: '#64748b' } }, 'Below Min (' + item.minReq + ')')
              )
            )
          )
        )
      )
    )
  );
}
