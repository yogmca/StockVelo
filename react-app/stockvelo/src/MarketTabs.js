import React, { useState } from 'react';
import SearchAutocomplete from './SearchAutocomplete';

const h = React.createElement;


function SectorQuickBar({ marketSector, setMarketSector, loadSectorPresets }) {
  const active = marketSector || "ALL_NSE";
  const pill = (id, label) => h("button", {
    type: "button",
    onClick: () => { if (setMarketSector) setMarketSector(id); if (loadSectorPresets) loadSectorPresets(id); },
    style: {
      padding: "5px 10px",
      borderRadius: 4,
      border: "1px solid #d97706",
      background: active === id ? "#b45309" : "#fffbeb",
      color: active === id ? "#fff" : "#92400e",
      fontWeight: 600,
      fontSize: 12,
      cursor: "pointer",
    }
  }, label);
  return h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10, alignItems: "center" } },
    h("span", { style: { fontSize: 12, fontWeight: 700, color: "#78350f" } }, "Segment:"),
    pill("ALL_NSE", "All NSE Equities"),
    pill("METALS_GOLD_SILVER", "Gold, Silver & Metals"),
    pill("MCX_COMMODITIES", "MCX Commodities (Gold/Silver/Copper)")
  );
}

export function HomeTab({ visibleInstruments, instruments, liveTicks, getStockPrice, submitting, executeOrder, scrollContainerRef, sentinelRef, isLoadingMore, searchProps, marketSector, setMarketSector, loadSectorPresets }) {
  const [homeQtyMap, setHomeQtyMap] = React.useState({});
  const getHomeQty = (tok) => { const v = Number(homeQtyMap[tok]); return Number.isFinite(v) && v >= 1 ? Math.floor(v) : 1; };
  const _q = String(searchProps?.searchQuery || searchProps?.searchTerm || searchProps?.query || searchProps?.value || "").trim().toUpperCase();
  const _displayList = _q ? [...instruments.filter((x) => String(x.symbol || "").toUpperCase().includes(_q))].sort((a, b) => { const sa = String(a.symbol || "").toUpperCase(), sb = String(b.symbol || "").toUpperCase(); if (sa === _q && sb !== _q) return -1; if (sb === _q && sa !== _q) return 1; if (sa.startsWith(_q) && !sb.startsWith(_q)) return -1; if (sb.startsWith(_q) && !sa.startsWith(_q)) return 1; return sa.localeCompare(sb); }).slice(0, 30) : visibleInstruments;
  return h('div', null,
    h(SectorQuickBar, { marketSector, setMarketSector, loadSectorPresets }),
    h(SearchAutocomplete, { ...searchProps, placeholder: marketSector === 'MCX_COMMODITIES' ? 'Search MCX Commodities (GOLD, SILVER, COPPER)...' : marketSector === 'METALS_GOLD_SILVER' ? 'Search Gold, Silver & Metals (GOLDBEES, SILVERBEES, HINDCOPPER)...' : 'Search NSE stocks (e.g., WIPRO, ZOMATO)...' }),
    h('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: 8 } },
      h('h3', { style: { margin: 0 } }, 'NSE Market Dashboard'),
      h('small', { style: { color: '#555' } }, 'Showing ' + visibleInstruments.length + ' of ' + instruments.length)
    ),
    h('div', {
      ref: scrollContainerRef,
      style: { maxHeight: 460, overflowY: 'auto', background: '#fff', border: '1px solid #ddd', borderRadius: 6, padding: '4px 14px' }
    },
      _displayList.map((inst) => {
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
              ? h('div', { onClick: (e) => e.stopPropagation(), style: { display: 'inline-flex', alignItems: 'center', gap: 6, position: 'relative', zIndex: 5 } },
                  h('input', {
                    type: 'text',
                    inputMode: 'numeric',
                    pattern: '[0-9]*',
                    title: 'Order Quantity',
                    value: homeQtyMap[inst.token] ?? 1,
                    onClick: (e) => e.stopPropagation(),
                    onFocus: (e) => e.target.select(),
                    onChange: (e) => { const digits = String(e.target.value || '').replace(/[^0-9]/g, ''); setHomeQtyMap((prev) => ({ ...prev, [inst.token]: digits })); },
                    style: { width: 58, padding: '4px 6px', border: '1px solid #94a3b8', borderRadius: 4, fontSize: 12, textAlign: 'center', fontWeight: 600, background: '#fff', color: '#0f172a' }
                  }),
                  h('button', {
                    type: 'button',
                    onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.preventDefault(); e.stopPropagation(); executeOrder({ token: inst.token, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol || inst.symbol, exchange: inst.exchange || 'NSE', price, buyQty, sellQty, side: 'BUY', quantity: getHomeQty(inst.token) }); },
                    style: { padding: '4px 10px', borderRadius: 4, border: '1px solid #0f766e', background: '#0f766e', color: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' }
                  }, 'Buy ' + getHomeQty(inst.token)),
                  h('button', {
                    type: 'button',
                    onMouseDown: (e) => e.stopPropagation(), onClick: (e) => { e.preventDefault(); e.stopPropagation(); executeOrder({ token: inst.token, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol || inst.symbol, exchange: inst.exchange || 'NSE', price, buyQty, sellQty, side: 'SELL', quantity: getHomeQty(inst.token) }); },
                    style: { padding: '4px 10px', borderRadius: 4, border: '1px solid #c62828', background: '#c62828', color: '#fff', fontWeight: 600, fontSize: 12, cursor: 'pointer' }
                  }, 'Sell ' + getHomeQty(inst.token))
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

export function TradeTab({ tradingMode, productType, setProductType, instruments, getStockPrice, selectedToken, setSelectedToken, orderType, setOrderType, tradeQty, setTradeQty, limitPrice, setLimitPrice, submitting, executeOrder, searchProps, marketSector, setMarketSector, loadSectorPresets }) {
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
  totalHoldingsCurrent, totalIntradayExposure, totalUnrealizedPnL, totalRealizedPnL, totalPnL,
}) {
  const [squaringTokenMap, setSquaringTokenMap] = React.useState({});
  const [filterProduct, setFilterProduct] = useState("ALL");

  const filteredPositions = openPositions.filter((p) =>
    filterProduct === "ALL" ? true : p.productType === filterProduct
  );
  const filteredOpen = openPositions.filter((p) =>
    filterProduct === "ALL" ? true : p.productType === filterProduct
  );

  const card = (label, val, color) => h("div", { style: { padding: 12, background: "#fff", borderRadius: 6, border: "1px solid #ddd" } },
    h("div", { style: { fontSize: 12, color: "#666" } }, label),
    h("strong", { style: color ? { color } : undefined }, val)
  );

  const pill = (mode, label) => h("button", {
    onClick: () => setFilterProduct(mode),
    style: {
      padding: "5px 12px",
      borderRadius: 4,
      border: "1px solid #ccc",
      fontWeight: filterProduct === mode ? 700 : 400,
      background: filterProduct === mode ? "#1f2937" : "#fff",
      color: filterProduct === mode ? "#fff" : "#111",
      cursor: "pointer",
      fontSize: 12,
    },
  }, label);

  return h("div", null,
    h("div", { style: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 } },
      h("h3", { style: { margin: 0 } }, tradingMode + " Positions (" + filteredOpen.length + " Open)"),
      h("div", { style: { display: "flex", gap: 6, alignItems: "center" } },
        pill("ALL", "All (" + openPositions.length + ")"),
        pill("DELIVERY", "Delivery (" + openPositions.filter((p) => p.productType === "DELIVERY").length + ")"),
        pill("INTRADAY", "Intraday (" + openPositions.filter((p) => p.productType === "INTRADAY").length + ")"),
        openPositions.length > 0 && h("button", {
          onClick: () => squareOffAll(false),
          style: { background: "#c62828", color: "#fff", border: "none", padding: "6px 12px", borderRadius: 4, marginLeft: 6, cursor: "pointer" }
        }, "Square Off All")
      )
    ),
    (() => {
      const delivList = positions.filter((p) => p.productType === "DELIVERY");
      const intraList = positions.filter((p) => p.productType === "INTRADAY");
      const delivReal = delivList.reduce((s, p) => s + (p.realizedPnL || 0), 0);
      const delivUnreal = delivList.reduce((s, p) => s + (p.unrealizedPnL || 0), 0);
      const delivNet = delivReal + delivUnreal;
      const intraReal = intraList.reduce((s, p) => s + (p.realizedPnL || 0), 0);
      const intraUnreal = intraList.reduce((s, p) => s + (p.unrealizedPnL || 0), 0);
      const intraNet = intraReal + intraUnreal;
      const fmt = (v) => (v >= 0 ? "+₹" : "-₹") + Math.abs(v).toFixed(2);
      const col = (v) => (v >= 0 ? "#0f766e" : "#c62828");
      return h("div", { style: { display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 } },
        h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 } },
          card("Holdings (Delivery)", "₹" + totalHoldingsCurrent.toFixed(2), "#1d4ed8"),
          card("Delivery Realized P&L", fmt(delivReal), col(delivReal)),
          card("Delivery Unrealized P&L", fmt(delivUnreal), col(delivUnreal)),
          card("Delivery Net P&L", fmt(delivNet), col(delivNet))
        ),
        h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 } },
          card("Intraday Margin", "₹" + (totalIntradayExposure || 0).toFixed(2), "#7c3aed"),
          card("Intraday Realized P&L", fmt(intraReal), col(intraReal)),
          card("Intraday Unrealized P&L", fmt(intraUnreal), col(intraUnreal)),
          card("Intraday Net P&L", fmt(intraNet), col(intraNet))
        ),
        (() => {
          const estCharges = Math.max(0, (totalRealizedPnL + totalUnrealizedPnL) - totalPnL);
          return h("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 } },
            card("Total Unrealized P&L", fmt(totalUnrealizedPnL), col(totalUnrealizedPnL)),
            card("Total Realized P&L", fmt(totalRealizedPnL), col(totalRealizedPnL)),
            card("Est. Angel One Charges", "-₹" + estCharges.toFixed(2), "#b45309"),
            card("Total Combined Net P&L", fmt(totalPnL), col(totalPnL))
          );
        })()
      );
    })(),
    filteredPositions.length === 0
      ? h("p", { style: { color: "#666" } }, "No " + (filterProduct === "ALL" ? "" : filterProduct + " ") + "positions found.")
      : filteredPositions.map((pos) => {
          const isIntraday = pos.productType === "INTRADAY";
          return h("div", {
            key: pos.key || pos.token,
            style: { padding: 12, background: pos.netQty !== 0 ? "#fff" : "#f1f3f5", marginBottom: 8, borderRadius: 6, border: "1px solid #ddd", display: "flex", justifyContent: "space-between", alignItems: "center" }
          },
            h("div", null,
              h("strong", null, pos.symbol),
              " ",
              h("span", {
                style: {
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "2px 6px",
                  borderRadius: 4,
                  background: isIntraday ? "#ede9fe" : "#dbeafe",
                  color: isIntraday ? "#6d28d9" : "#1d4ed8",
                  marginRight: 6,
                }
              }, pos.productType),
              "(" + (pos.netQty > 0 ? "LONG " + pos.netQty : pos.netQty < 0 ? "SHORT " + Math.abs(pos.netQty) : "CLOSED") + ")",
              h("div", { style: { fontSize: 12, color: "#555", marginTop: 4 } },
                "Avg: ₹" + pos.avgPrice.toFixed(2) + " | LTP: ₹" + pos.ltp.toFixed(2) + " | Value: ₹" + pos.currentValue.toFixed(2) + " | P&L: ",
                h("strong", { style: { color: pos.totalPnL >= 0 ? "#0f766e" : "#c62828" } },
                  "₹" + pos.totalPnL.toFixed(2) + (pos.netQty === 0 ? " (Realized)" : " (" + (pos.investedValue > 0 ? ((pos.totalPnL / pos.investedValue) * 100).toFixed(2) : "0.00") + "%)")
                )
              )
            ),
            pos.netQty !== 0 && h("button", {
              disabled: Boolean(squaringTokenMap[pos.token]), onClick: async () => { if (squaringTokenMap[pos.token]) return; setSquaringTokenMap((m) => ({ ...m, [pos.token]: true })); try { await executeOrder({ token: pos.token, side: pos.netQty > 0 ? "SELL" : "BUY", quantity: Math.abs(pos.netQty), product: pos.productType }); } finally { setSquaringTokenMap((m) => ({ ...m, [pos.token]: false })); } }
            }, squaringTokenMap[pos.token] ? "Squaring Off..." : "Square Off")
          );
        })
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


export function BackupTab({ tradingMode, closedArchive, liveSessionGross, liveSessionCharges }) {
  const [filterProduct, setFilterProduct] = useState("ALL");
  const [filterDate, setFilterDate] = useState("ALL");
  const [currentOnly, setCurrentOnly] = useState(true);

  const toSortableStamp = (row) => {
    const raw = (String(row.closedDate || "") + " " + String(row.closedAt || "")).replace(/[^0-9a-zA-Z:-]/g, " ");
    const dm = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
    const tm = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (!dm || !tm) return 0;
    let hr = Number(tm[1]);
    const ap = (tm[4] || "").toLowerCase();
    if (ap === "pm" && hr < 12) hr += 12;
    if (ap === "am" && hr === 12) hr = 0;
    return Number(dm[1] + dm[2] + dm[3]) * 1000000 + hr * 10000 + Number(tm[2]) * 100 + Number(tm[3] || 0);
  };

  const resetStamp = (() => {
    const saved = Number(localStorage.getItem("sv_paper_reset_stamp") || 0);
    return saved > 0 ? saved : 20261230110000;
  })();

  const _todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const _dedupedArchive = (() => {
    const out = [];
    const seenClose = new Map();
    for (const row of (closedArchive || [])) {
      const stamp = toSortableStamp(row);
      const _rowDay = String(row.closedDate || "").slice(0, 10);
        if (tradingMode === "PAPER" && currentOnly && _rowDay && _rowDay !== _todayIst) continue;
      const key = String(row.symbol || "") + "_" + String(row.productType || "INTRADAY") + "_" + String(row.closedDate || "");
      const prev = seenClose.get(key);
      if (prev && stamp > 0 && Math.abs(stamp - prev.stamp) <= 500 && Math.abs(Number(row.avgPrice || 0) - prev.avgPrice) <= 2.5) {
        continue;
      }
      seenClose.set(key, { stamp, avgPrice: Number(row.avgPrice || 0) });
      out.push(row);
    }
    return out;
  })();
  const dates = Array.from(new Set(_dedupedArchive.map((c) => c.closedDate).filter(Boolean))).sort().reverse();
  const filtered = _dedupedArchive.filter((c) =>
    (filterProduct === "ALL" || c.productType === filterProduct) &&
    (filterDate === "ALL" || c.closedDate === filterDate)
  );
  const _normalizedFiltered = (() => {
    const chrono = [...filtered].sort((a, b) => toSortableStamp(a) - toSortableStamp(b));
    const cumBySym = new Map();
    const mapped = chrono.map((row) => {
      const symKey = String(row.symbol || "") + "_" + String(row.productType || "INTRADAY") + "_" + String(row.closedDate || "");
      const val = Number(row.realizedPnL || 0);
      const prev = cumBySym.get(symKey);
      const isCumSnapshot = prev !== undefined && Math.abs((val % 1) - (prev % 1)) < 0.005 && Math.abs(val - prev) > 1;
      const delta = isCumSnapshot ? Number((val - prev).toFixed(2)) : val;
      cumBySym.set(symKey, val);
      return { ...row, _tradePnL: delta };
    });
    return mapped.reverse();
  })();
  const _dayScopedList = _normalizedFiltered;
  const _rawSum = _dayScopedList.reduce((s, c) => s + Number(c._tradePnL ?? c.realizedPnL ?? 0), 0);
  const _isTodayView = tradingMode === "PAPER" && filterProduct === "ALL" && (currentOnly || filterDate === _todayIst);
  const totalArchivedPnL = (_isTodayView && Number.isFinite(Number(liveSessionGross))) ? Number(liveSessionGross) : _rawSum;

  const pill = (active, onClick, label) => h("button", {
    onClick,
    style: {
      padding: "5px 12px",
      borderRadius: 4,
      border: "1px solid #ccc",
      fontWeight: active ? 700 : 400,
      background: active ? "#1f2937" : "#fff",
      color: active ? "#fff" : "#111",
      cursor: "pointer",
      fontSize: 12,
    },
  }, label);

  return h("div", null,
    h("div", { style: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 } },
      h("h3", { style: { margin: 0 } }, tradingMode + " Closed & Squared-Off Backup (" + filtered.length + ")"),
      h("div", { style: { display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" } },
        pill(filterProduct === "ALL", () => setFilterProduct("ALL"), "All (" + (closedArchive || []).length + ")"),
        pill(filterProduct === "DELIVERY", () => setFilterProduct("DELIVERY"), "Delivery (" + (closedArchive || []).filter((c) => c.productType === "DELIVERY").length + ")"),
        pill(filterProduct === "INTRADAY", () => setFilterProduct("INTRADAY"), "Intraday (" + (closedArchive || []).filter((c) => c.productType === "INTRADAY").length + ")"),
        tradingMode === "PAPER" && pill(currentOnly, () => setCurrentOnly((v) => !v), currentOnly ? "Current Session Only ✓" : "Include Pre-Reset"),
        h("select", {
          value: filterDate,
          onChange: (e) => setFilterDate(e.target.value),
          style: { padding: "5px 8px", borderRadius: 4, border: "1px solid #ccc", fontSize: 12 }
        },
          h("option", { value: "ALL" }, "All Dates"),
          dates.map((d) => h("option", { key: d, value: d }, d))
        )
      )
    ),
    (() => {
      const calcAngelRoundTrip = (pos) => {
        if (Number(pos.totalCharges) > 0) return Number(pos.totalCharges);
        if (Number(pos.charges) > 0) return Number(pos.charges);
        const priceDiff = Math.abs(Number(pos.exitPrice || pos.ltp || 0) - Number(pos.avgPrice || 0));
        const qty = Math.abs(Number(pos.qty || pos.quantity || pos.closedQty || pos.netQty || (priceDiff > 0.005 ? Math.round(Math.abs(Number(pos.realizedPnL || 0)) / priceDiff) : 0)));
        const buyVal = Number(pos.avgPrice || 0) * qty;
        const sellVal = Number(pos.exitPrice || pos.ltp || pos.avgPrice || 0) * qty;
        const turnover = buyVal + sellVal;
        if (turnover <= 0) return pos.productType === "INTRADAY" ? 65.5 : 110;
        const isDeliv = String(pos.productType || "INTRADAY").toUpperCase() === "DELIVERY";
        const brok = isDeliv ? 0 : (Math.min(20, buyVal * 0.0003) + Math.min(20, sellVal * 0.0003));
        const stt = isDeliv ? (turnover * 0.001) : (sellVal * 0.00025);
        const exch = turnover * 0.0000325;
        const sebi = turnover * 0.000001;
        const stamp = buyVal * (isDeliv ? 0.00015 : 0.00003);
        const gst = (brok + exch + sebi) * 0.18;
        return Number((brok + stt + exch + sebi + stamp + gst).toFixed(2));
      };
      const estCharges = (tradingMode === "PAPER" && currentOnly && filterProduct === "ALL" && Number(liveSessionCharges) > 0)
        ? Number(liveSessionCharges)
        : filtered.reduce((s, pos) => s + calcAngelRoundTrip(pos), 0);
      const netArchivedPnL = totalArchivedPnL - estCharges;
      return h("div", { style: { padding: 12, background: "#fff", borderRadius: 6, border: "1px solid #ddd", marginBottom: 12, display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 } },
        h("div", null,
          h("div", { style: { fontSize: 12, color: "#6b7280" } }, "Gross Realized P&L (" + (filterDate === "ALL" ? "All Dates" : filterDate) + ")"),
          h("strong", { style: { fontSize: 14, color: totalArchivedPnL >= 0 ? "#0f766e" : "#c62828" } }, (totalArchivedPnL >= 0 ? "+₹" : "-₹") + Math.abs(totalArchivedPnL).toFixed(2))
        ),
        h("div", null,
          h("div", { style: { fontSize: 12, color: "#6b7280" } }, "Est. Angel One Charges (" + filtered.length + " trades)"),
          h("strong", { style: { fontSize: 14, color: "#b45309" } }, "-₹" + estCharges.toFixed(2))
        ),
        h("div", null,
          h("div", { style: { fontSize: 12, color: "#6b7280" } }, "Net Realized P&L (After Fees)"),
          h("strong", { style: { fontSize: 16, color: netArchivedPnL >= 0 ? "#0f766e" : "#c62828" } }, (netArchivedPnL >= 0 ? "+₹" : "-₹") + Math.abs(netArchivedPnL).toFixed(2))
        )
      );
    })(),
    filtered.length === 0
      ? h("p", { style: { color: "#666" } }, "No closed or squared-off positions archived for this filter yet.")
      : _dayScopedList.map((pos, idx) => {
          const isIntraday = pos.productType === "INTRADAY";
          const pnl = Number(pos.realizedPnL || 0);
          return h("div", {
            key: pos.archiveKey || idx,
            style: { padding: 12, background: "#fff", marginBottom: 8, borderRadius: 6, border: "1px solid #ddd", display: "flex", justifyContent: "space-between", alignItems: "center" }
          },
            h("div", null,
              h("strong", null, pos.symbol),
              " ",
              h("span", {
                style: {
                  fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4,
                  background: isIntraday ? "#ede9fe" : "#dbeafe",
                  color: isIntraday ? "#6d28d9" : "#1d4ed8",
                  marginRight: 6,
                }
              }, pos.productType),
              h("span", { style: { fontSize: 11, color: "#6b7280" } }, "Closed: " + pos.closedDate + (pos.closedTime ? " " + pos.closedTime : "")),
              h("div", { style: { fontSize: 12, color: "#555", marginTop: 4 } },
                "Avg Entry: ₹" + Number(pos.avgPrice || 0).toFixed(2) + " | Exit LTP: ₹" + Number(pos.exitPrice || 0).toFixed(2) + " | Realized P&L: ",
                h("strong", { style: { color: pnl >= 0 ? "#0f766e" : "#c62828" } },
                  (pnl >= 0 ? "+₹" : "-₹") + Math.abs(pnl).toFixed(2)
                )
              )
            ),
            h("span", { style: { fontSize: 11, fontWeight: 600, color: "#4b5563", background: "#f3f4f6", padding: "4px 8px", borderRadius: 4 } }, "DB SAVED ✓")
          );
        })
  );
}
