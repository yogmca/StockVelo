import React from 'react';
import SearchAutocomplete from './SearchAutocomplete';

const h = React.createElement;

export function HomeTab({
  visibleInstruments, instruments, liveTicks, getStockPrice,
  submitting, executeOrder, scrollContainerRef, sentinelRef, isLoadingMore, searchProps,
}) {
  return h('div', null,
    h(SearchAutocomplete, { ...searchProps, placeholder: 'Search NSE stocks (e.g., WIPRO, ZOMATO)...' }),
    h('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: 8 } },
      h('h3', { style: { margin: 0 } }, 'NSE Market Dashboard'),
      h('small', { style: { color: '#555' } }, 'Showing ' + visibleInstruments.length + ' of ' + instruments.length)
    ),
    h('div', {
      ref: scrollContainerRef,
      style: { maxHeight: 460, overflowY: 'auto', background: '#fff', border: '1px solid #ddd', borderRadius: 6, padding: '4px 14px' }
    },
      visibleInstruments.map((inst) => {
        const tick = liveTicks[inst.token];
        const price = getStockPrice(inst.token);
        const change = tick?.change ?? 0;
        const pctChange = tick?.pctChange ?? 0;
        const isPos = change >= 0;
        const buyQty = tick?.totalBuyQty ?? 0;
        const sellQty = tick?.totalSellQty ?? 0;
        const totalBook = buyQty + sellQty;
        const buyPct = totalBook > 0 ? (buyQty / totalBook) * 100 : 50;

        return h('div', { key: inst.token, style: { padding: '12px 0', borderBottom: '1px solid #eee' } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
            h('div', null,
              h('strong', null, inst.symbol),
              ' (' + inst.token + '): ',
              h('span', { style: { fontWeight: 700, fontSize: 15 } }, '₹' + price.toFixed(2)),
              h('span', { style: { marginLeft: 8, color: isPos ? '#0f766e' : '#c62828', fontWeight: 600, fontSize: 13 } },
                (isPos ? '+' : '') + change.toFixed(2) + ' (' + (isPos ? '+' : '') + pctChange.toFixed(2) + '%)'
              )
            ),
            inst.tradable
              ? h('div', { style: { display: 'inline-flex', gap: 6 } },
                  h('button', { disabled: submitting, onClick: () => executeOrder({ token: inst.token, side: 'BUY', quantity: 1 }) }, 'Buy 1'),
                  h('button', { disabled: submitting, onClick: () => executeOrder({ token: inst.token, side: 'SELL', quantity: 1 }) }, 'Sell 1')
                )
              : h('span', { style: { fontSize: 12, color: '#888' } }, 'Index Only')
          ),
          h('div', { style: { marginTop: 6, fontSize: 12, color: '#555' } },
            'O: ₹' + (tick?.open ?? price).toFixed(2) +
            ' | H: ₹' + (tick?.high ?? price).toFixed(2) +
            ' | L: ₹' + (tick?.low ?? price).toFixed(2) +
            ' | VWAP: ₹' + (tick?.vwap ?? price).toFixed(2) +
            ' | Vol: ' + (tick?.volume ?? 0).toLocaleString('en-IN')
          ),
          inst.tradable && h('div', { style: { marginTop: 6 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 } },
              h('span', { style: { color: '#0f766e', fontWeight: 600 } }, 'Buy: ' + buyQty.toLocaleString('en-IN') + ' (' + buyPct.toFixed(1) + '%)'),
              h('span', { style: { color: '#666' } }, 'Imbalance: ' + ((tick?.buySellImbalance ?? 0) > 0 ? '+' : '') + (tick?.buySellImbalance ?? 0).toFixed(1) + '%'),
              h('span', { style: { color: '#c62828', fontWeight: 600 } }, 'Sell: ' + sellQty.toLocaleString('en-IN') + ' (' + (100 - buyPct).toFixed(1) + '%)')
            ),
            h('div', { style: { height: 6, width: '100%', background: '#c62828', borderRadius: 3, overflow: 'hidden' } },
              h('div', { style: { height: '100%', width: buyPct + '%', background: '#0f766e' } })
            )
          )
        );
      }),
      h('div', { ref: sentinelRef, style: { padding: 10, textAlign: 'center', color: '#666', fontSize: 12 } },
        isLoadingMore ? 'Loading...' : visibleInstruments.length < instruments.length ? 'Scroll for more' : 'All ' + instruments.length + ' loaded'
      )
    )
  );
}

export function WatchlistTab({ visibleInstruments, instruments, getStockPrice, removeInstrument, scrollContainerRef, sentinelRef, searchProps }) {
  return h('div', null,
    h(SearchAutocomplete, { ...searchProps, placeholder: 'Search NSE stocks to add...' }),
    h('h3', { style: { marginTop: 0 } }, 'Subscribed Watchlist (' + instruments.length + ')'),
    h('div', { ref: scrollContainerRef, style: { maxHeight: 420, overflowY: 'auto', border: '1px solid #ddd', borderRadius: 6, background: '#fff', padding: '0 12px' } },
      visibleInstruments.map((inst) =>
        h('div', { key: inst.token, style: { display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #eee' } },
          h('span', null, h('strong', null, inst.symbol), ' (' + inst.name + ') — ₹' + getStockPrice(inst.token).toFixed(2)),
          h('button', { onClick: () => removeInstrument(inst.token) }, 'Unsubscribe')
        )
      ),
      h('div', { ref: sentinelRef, style: { padding: 10, textAlign: 'center', color: '#666', fontSize: 12 } },
        visibleInstruments.length < instruments.length ? 'Scroll for more' : 'End of list'
      )
    )
  );
}

export function TradeTab({
  tradingMode, productType, setProductType, instruments, getStockPrice,
  selectedToken, setSelectedToken, orderType, setOrderType,
  tradeQty, setTradeQty, limitPrice, setLimitPrice,
  submitting, executeOrder, searchProps,
}) {
  return h('div', null,
    h('h3', { style: { marginTop: 0 } }, tradingMode + ' Order Ticket (' + productType + ')'),
    h(SearchAutocomplete, { ...searchProps, placeholder: 'Search & select any NSE stock to trade...' }),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' } },
      h('select', { value: selectedToken, onChange: (e) => setSelectedToken(e.target.value), style: { padding: 6 } },
        instruments.filter((i) => i.tradable).map((i) =>
          h('option', { key: i.token, value: i.token }, i.symbol + ' (₹' + getStockPrice(i.token).toFixed(2) + ')')
        )
      ),
      h('select', { value: orderType, onChange: (e) => setOrderType(e.target.value), style: { padding: 6 } },
        h('option', { value: 'MARKET' }, 'MARKET'),
        h('option', { value: 'LIMIT' }, 'LIMIT')
      ),
      h('select', { value: productType, onChange: (e) => setProductType(e.target.value), style: { padding: 6 } },
        h('option', { value: 'DELIVERY' }, 'DELIVERY'),
        h('option', { value: 'INTRADAY' }, 'INTRADAY')
      ),
      h('input', { type: 'number', min: '1', value: tradeQty, onChange: (e) => setTradeQty(Number(e.target.value)), style: { width: 70, padding: 6 } }),
      orderType === 'LIMIT' && h('input', { type: 'number', step: '0.05', value: limitPrice, onChange: (e) => setLimitPrice(e.target.value), placeholder: 'Limit Price', style: { width: 100, padding: 6 } }),
      h('button', {
        disabled: submitting,
        onClick: () => executeOrder({ token: selectedToken, side: 'BUY', quantity: tradeQty, type: orderType, product: productType, price: limitPrice }),
        style: { background: '#0f766e', color: '#fff', border: 'none', padding: '7px 14px', borderRadius: 4, fontWeight: 600 }
      }, 'Buy (' + tradingMode + ')'),
      h('button', {
        disabled: submitting,
        onClick: () => executeOrder({ token: selectedToken, side: 'SELL', quantity: tradeQty, type: orderType, product: productType, price: limitPrice }),
        style: { background: '#c62828', color: '#fff', border: 'none', padding: '7px 14px', borderRadius: 4, fontWeight: 600 }
      }, 'Sell (' + tradingMode + ')')
    )
  );
}

export function PositionsTab({
  tradingMode, positions, openPositions, squareOffAll, executeOrder,
  totalHoldingsCurrent, totalUnrealizedPnL, totalRealizedPnL, totalPnL,
}) {
  const card = (label, val, color) => h('div', { style: { padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' } },
    h('div', { style: { fontSize: 12, color: '#666' } }, label),
    h('strong', { style: color ? { color } : undefined }, val)
  );

  return h('div', null,
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 } },
      h('h3', { style: { margin: 0 } }, tradingMode + ' Positions (' + openPositions.length + ' Open)'),
      openPositions.length > 0 && h('button', { onClick: () => squareOffAll(false), style: { background: '#c62828', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: 4 } }, 'Square Off All')
    ),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 16 } },
      card('Holdings', '₹' + totalHoldingsCurrent.toFixed(2)),
      card('Unrealized', '₹' + totalUnrealizedPnL.toFixed(2), totalUnrealizedPnL >= 0 ? '#0f766e' : '#c62828'),
      card('Realized', '₹' + totalRealizedPnL.toFixed(2), totalRealizedPnL >= 0 ? '#0f766e' : '#c62828'),
      card('Net P&L', '₹' + totalPnL.toFixed(2), totalPnL >= 0 ? '#0f766e' : '#c62828')
    ),
    positions.map((pos) =>
      h('div', {
        key: pos.token,
        style: { padding: 12, background: pos.netQty !== 0 ? '#fff' : '#f1f3f5', marginBottom: 8, borderRadius: 6, border: '1px solid #ddd', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }
      },
        h('div', null,
          h('strong', null, pos.symbol),
          ' (' + (pos.netQty > 0 ? 'LONG ' + pos.netQty : pos.netQty < 0 ? 'SHORT ' + Math.abs(pos.netQty) : 'CLOSED') + ')',
          h('div', { style: { fontSize: 12, color: '#555' } },
            'Avg: ₹' + pos.avgPrice.toFixed(2) + ' | LTP: ₹' + pos.ltp.toFixed(2) + ' | P&L: ',
h('strong', { style: { color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828' } },
'₹' + pos.unrealizedPnL.toFixed(2) + ' (' + pos.gainPct.toFixed(2) + '%)'
)
)
),
pos.netQty !== 0 && h('button', { onClick: () => executeOrder({ token: pos.token, side: pos.netQty > 0 ? 'SELL' : 'BUY', quantity: Math.abs(pos.netQty) }) }, 'Square Off')
)
)
);
}
export function HistoryTab({ tradingMode, orders, clearPaperOrders }) {
return h('div', null,
h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } },
h('h3', { style: { margin: 0 } }, tradingMode + ' Order History (' + orders.length + ')'),
tradingMode === 'PAPER' && orders.length > 0 && h('button', { onClick: clearPaperOrders }, 'Reset Paper Orders')
),
h('div', { style: { maxHeight: 400, overflowY: 'auto' } },
orders.length === 0
? h('p', null, 'No ' + tradingMode + ' orders recorded yet.')
: orders.map((o) =>
h('div', { key: o._id, style: { padding: '8px 0', borderBottom: '1px solid #ddd' } },
'[' + o.mode + '] ' + new Date(o.timestamp).toLocaleString() + ' — ',
h('strong', null, o.side),
' ' + o.quantity + ' ' + o.symbol + ' @ ₹' + o.executionPrice.toFixed(2) + ' (' + o.orderType + ' / ' + o.productType + ') — ',
h('em', null, o.status)
)
)
)
);
}
