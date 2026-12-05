import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import './App.css';
import { computeIndicators, evaluateStrategySignal } from './strategyEngine';
import StrategyTab from './StrategyTab';
import SearchAutocomplete from './SearchAutocomplete';

const INITIAL_STOCKS = [
  { token: '99926000', symbol: 'NIFTY 50', tradingSymbol: 'NIFTY', name: 'Nifty 50 Index', fallbackPrice: 25698.90, tradable: false },
  { token: '3045', symbol: 'SBIN', tradingSymbol: 'SBIN-EQ', name: 'State Bank of India', fallbackPrice: 1126.90, tradable: true },
  { token: '2885', symbol: 'RELIANCE', tradingSymbol: 'RELIANCE-EQ', name: 'Reliance Industries', fallbackPrice: 1341.60, tradable: true },
  { token: '11536', symbol: 'TCS', tradingSymbol: 'TCS-EQ', name: 'Tata Consultancy Services', fallbackPrice: 3890.00, tradable: true },
  { token: '1594', symbol: 'INFY', tradingSymbol: 'INFY-EQ', name: 'Infosys Ltd', fallbackPrice: 1865.00, tradable: true },
  { token: '1333', symbol: 'HDFCBANK', tradingSymbol: 'HDFCBANK-EQ', name: 'HDFC Bank Ltd', fallbackPrice: 1740.00, tradable: true },
  { token: '4963', symbol: 'ICICIBANK', tradingSymbol: 'ICICIBANK-EQ', name: 'ICICI Bank Ltd', fallbackPrice: 1295.00, tradable: true },
  { token: '10604', symbol: 'BHARTIARTL', tradingSymbol: 'BHARTIARTL-EQ', name: 'Bharti Airtel Ltd', fallbackPrice: 1620.00, tradable: true },
  { token: '1660', symbol: 'ITC', tradingSymbol: 'ITC-EQ', name: 'ITC Ltd', fallbackPrice: 478.00, tradable: true },
  { token: '11483', symbol: 'LT', tradingSymbol: 'LT-EQ', name: 'Larsen & Toubro Ltd', fallbackPrice: 3680.00, tradable: true },
  { token: '5900', symbol: 'AXISBANK', tradingSymbol: 'AXISBANK-EQ', name: 'Axis Bank Ltd', fallbackPrice: 1165.00, tradable: true },
  { token: '3456', symbol: 'TATAMOTORS', tradingSymbol: 'TATAMOTORS-EQ', name: 'Tata Motors Ltd', fallbackPrice: 795.00, tradable: true },
];

const API_BASE = 'http://localhost:4000';
const PAGE_SIZE = 6;

function useWebSocket(url, isLive, onTick) {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState('');
  const wsRef = useRef(null);

  useEffect(() => {
    if (!isLive) {
      wsRef.current?.close();
      setIsConnected(false);
      return;
    }
    let mounted = true;
    fetch(API_BASE + '/api/market-feed/status')
      .then((res) => res.json())
      .then((data) => {
        if (!mounted) return;
        if (data.success && data.status === 'running') {
          const socket = new WebSocket(url);
          wsRef.current = socket;
          socket.onopen = () => {
            setIsConnected(true);
            setError('');
          };
          socket.onmessage = (e) => {
            try {
              onTick(JSON.parse(e.data));
            } catch (err) {
              console.error(err);
            }
          };
          socket.onerror = () => {
            setIsConnected(false);
            setError('WebSocket error');
          };
          socket.onclose = () => setIsConnected(false);
        } else {
          setError('Market feed is not running on server');
        }
      })
      .catch(() => setError('Cannot reach backend server'));

    return () => {
      mounted = false;
      wsRef.current?.close();
    };
  }, [url, isLive, onTick]);

  return { isConnected, error };
}

function App() {
  const [tab, setTab] = useState('home');
  const [tradingMode, setTradingMode] = useState('PAPER');
  const [productType, setProductType] = useState('DELIVERY');
  const [instruments, setInstruments] = useState(INITIAL_STOCKS);
  const [orders, setOrders] = useState([]);
  const [isLive, setIsLive] = useState(false);
  const [liveTicks, setLiveTicks] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const scrollContainerRef = useRef(null);
  const sentinelRef = useRef(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  const [selectedToken, setSelectedToken] = useState('3045');
  const [tradeQty, setTradeQty] = useState(1);
  const [orderType, setOrderType] = useState('MARKET');
  const [limitPrice, setLimitPrice] = useState('');

  const [algoEnabled, setAlgoEnabled] = useState(false);
  const [strategyType, setStrategyType] = useState('VWAP_PULLBACK');
  const [algoConfig, setAlgoConfig] = useState({
    rsiBuyThreshold: 55,
    rsiOversold: 30,
    adxTrendMin: 22,
    adxSidewaysMax: 20,
    minVolSpike: 1.5,
    minBuyImbalancePct: 5,
    atrMultiplier: 1.5,
    targetProfitPct: 1.5,
    hardStopLossPct: 1.0,
    maxCapitalPerTrade: 15000,
    portfolioProfitLock: 2500,
    selectedTokens: ['3045', '2885', '11536', '1594'],
  });
  const [algoLogs, setAlgoLogs] = useState([]);

  const priceHistoryRef = useRef({});
  const peakPriceByTokenRef = useRef({});
  const cooldownUntilRef = useRef({});
  const inFlightTokensRef = useRef(new Set());

  const instrumentByToken = useMemo(
    () => new Map(instruments.map((i) => [i.token, i])),
    [instruments]
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, [tab]);

  useEffect(() => {
    if (tab !== 'home' && tab !== 'watchlist') return;
    const container = scrollContainerRef.current;
    const sentinel = sentinelRef.current;
    if (!container || !sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && visibleCount < instruments.length && !isLoadingMore) {
          setIsLoadingMore(true);
          setTimeout(() => {
            setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, instruments.length));
            setIsLoadingMore(false);
          }, 150);
        }
      },
      { root: container, threshold: 0.1 }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, visibleCount, instruments.length, isLoadingMore]);

  const fetchOrders = useCallback(async (mode) => {
    try {
      const res = await fetch(API_BASE + '/api/orders?mode=' + mode);
      const data = await res.json();
      if (data.success) setOrders(data.orders);
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    fetchOrders(tradingMode);
  }, [tradingMode, fetchOrders]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      fetch(API_BASE + '/api/instruments/search?q=' + encodeURIComponent(q))
        .then((res) => res.json())
        .then((data) => {
          if (data.success) {
            setSearchResults(data.results);
            setShowDropdown(true);
          }
        })
        .catch(console.error)
        .finally(() => setSearching(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleTick = useCallback((data) => {
    const token = String(data.token).trim();
    const hist = priceHistoryRef.current[token] || [];
    priceHistoryRef.current[token] = [...hist.slice(-59), data.ltp];
    setLiveTicks((prev) => ({
      ...prev,
      [token]: { ...data, timestamp: new Date().toLocaleTimeString() },
    }));
  }, []);

  const { isConnected: marketConnected, error: wsError } = useWebSocket(
    'ws://localhost:4000/api/market-feed/wsocket',
    isLive,
    handleTick
  );

  const syncWatchlistWithBackend = (updated) => {
    if (!isLive) return;
    fetch(API_BASE + '/api/market-feed/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokens: updated.map((i) => i.token) }),
    }).catch(console.error);
  };

  const addSearchedInstrument = (item) => {
    if (!item) return;
    if (!instrumentByToken.has(item.token)) {
      const updated = [
        {
          token: item.token,
          symbol: item.symbol,
          tradingSymbol: item.tradingSymbol,
          name: item.name,
          fallbackPrice: 0,
          tradable: item.tradable !== false,
        },
        ...instruments,
      ];
      setInstruments(updated);
      syncWatchlistWithBackend(updated);
    }
    if (item.tradable !== false) setSelectedToken(item.token);
    setSearchQuery('');
    setSearchResults([]);
    setShowDropdown(false);
  };

  const removeInstrument = (token) => {
    const updated = instruments.filter((i) => i.token !== token);
    setInstruments(updated);
    syncWatchlistWithBackend(updated);
  };

  const startMarketFeed = () => {
    fetch(API_BASE + '/api/market-feed/start')
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setIsLive(true);
          syncWatchlistWithBackend(instruments);
        } else {
          alert('Start Feed Error: ' + data.message);
        }
      })
      .catch(console.error);
  };

  const stopMarketFeed = () => {
    fetch(API_BASE + '/api/market-feed/stop')
      .then((res) => res.json())
      .then((data) => {
        if (data.success) setIsLive(false);
      })
      .catch(console.error);
  };

  const lastOrderPriceByToken = useMemo(() => {
    const map = new Map();
    orders.forEach((o) => {
      if (!map.has(o.token) && o.executionPrice > 0) map.set(o.token, o.executionPrice);
    });
    return map;
  }, [orders]);

  const getStockPrice = useCallback((token) => {
    if (liveTicks[token]?.ltp > 0) return liveTicks[token].ltp;
    const fb = instrumentByToken.get(token)?.fallbackPrice;
    return fb > 0 ? fb : lastOrderPriceByToken.get(token) ?? 0;
  }, [liveTicks, instrumentByToken, lastOrderPriceByToken]);

  const appendAlgoLog = useCallback((message, type = 'INFO') => {
setAlgoLogs((prev) => [
{ id: String(Date.now()) + '_' + String(Math.random()), time: new Date().toLocaleTimeString(), type, message },
...prev.slice(0, 49),
]);
}, []);
const executeOrder = useCallback(async ({
token, side, quantity = 1, type = 'MARKET', product = productType, price = 0, isAuto = false,
}) => {
const inst = instrumentByToken.get(token);
if (!inst || !inst.tradable) {
if (!isAuto) alert('Index instruments cannot be traded directly.');
return false;
}
if (tradingMode === 'LIVE' && !isAuto) {
const ok = window.confirm('LIVE ORDER: ' + side + ' ' + quantity + ' ' + inst.tradingSymbol + '. Proceed?');
if (!ok) return false;
}
if (!isAuto) setSubmitting(true);
try {
const currentLtp = getStockPrice(token);
const res = await fetch(API_BASE + '/api/orders', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({
mode: tradingMode,
symbol: inst.symbol,
tradingSymbol: inst.tradingSymbol,
token: inst.token,
side,
orderType: type,
productType: product,
quantity: Number(quantity),
price: type === 'LIMIT' ? Number(price) : currentLtp,
}),
});
const data = await res.json();
if (data.success) {
setOrders((prev) => [data.order, ...prev]);
return true;
}
if (isAuto) appendAlgoLog('Rejected ' + side + ' ' + inst.symbol + ': ' + data.message, 'ERROR');
else alert('Order Rejected: ' + data.message);
return false;
} catch (err) {
if (isAuto) appendAlgoLog('Error ' + side + ' ' + inst.symbol + ': ' + err.message, 'ERROR');
else alert('Order Error: ' + err.message);
return false;
} finally {
if (!isAuto) setSubmitting(false);
}
}, [instrumentByToken, tradingMode, productType, getStockPrice, appendAlgoLog]);
const positions = useMemo(() => {
    const map = {};
    [...orders].reverse().forEach((o) => {
      if (o.status !== 'EXECUTED') return;
      const cur = map[o.token] || {
        token: o.token,
        symbol: o.symbol,
        tradingSymbol: o.tradingSymbol,
        netQty: 0,
        avgPrice: 0,
        realizedPnL: 0,
      };
      if (o.side === 'BUY') {
        if (cur.netQty >= 0) {
          const cost = cur.netQty * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty += o.quantity;
          cur.avgPrice = cur.netQty > 0 ? cost / cur.netQty : 0;
        } else {
          const cover = Math.min(Math.abs(cur.netQty), o.quantity);
          cur.realizedPnL += (cur.avgPrice - o.executionPrice) * cover;
          cur.netQty += o.quantity;
          if (cur.netQty > 0) cur.avgPrice = o.executionPrice;
        }
      } else {
        if (cur.netQty <= 0) {
          const cost = Math.abs(cur.netQty) * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty -= o.quantity;
          cur.avgPrice = cur.netQty < 0 ? cost / Math.abs(cur.netQty) : 0;
        } else {
          const sell = Math.min(cur.netQty, o.quantity);
          cur.realizedPnL += (o.executionPrice - cur.avgPrice) * sell;
          cur.netQty -= o.quantity;
          if (cur.netQty < 0) cur.avgPrice = o.executionPrice;
        }
      }
      map[o.token] = cur;
    });

    return Object.values(map).map((pos) => {
      const ltp = getStockPrice(pos.token);
      const unrealizedPnL = pos.netQty > 0
        ? (ltp - pos.avgPrice) * pos.netQty
        : pos.netQty < 0
        ? (pos.avgPrice - ltp) * Math.abs(pos.netQty)
        : 0;
      const investedValue = Math.abs(pos.netQty) * pos.avgPrice;
      const currentValue = Math.abs(pos.netQty) * ltp;
      const gainPct = investedValue > 0 ? (unrealizedPnL / investedValue) * 100 : 0;
      return {
        ...pos,
        ltp,
        investedValue,
        currentValue,
        unrealizedPnL,
        gainPct,
        totalPnL: pos.realizedPnL + unrealizedPnL,
      };
    });
  }, [orders, getStockPrice]);

  const openPositions = useMemo(() => positions.filter((p) => p.netQty !== 0), [positions]);
  const totalRealizedPnL = useMemo(() => positions.reduce((s, p) => s + p.realizedPnL, 0), [positions]);
  const totalUnrealizedPnL = useMemo(() => positions.reduce((s, p) => s + p.unrealizedPnL, 0), [positions]);
  const totalHoldingsCurrent = useMemo(() => openPositions.reduce((s, p) => s + p.currentValue, 0), [openPositions]);
  const totalPnL = totalRealizedPnL + totalUnrealizedPnL;

  const squareOffAll = useCallback(async (isAuto = false) => {
    if (openPositions.length === 0) return;
    if (!isAuto && !window.confirm('Square off all ' + openPositions.length + ' open ' + tradingMode + ' positions?')) return;
    for (const pos of openPositions) {
      await executeOrder({
        token: pos.token,
        side: pos.netQty > 0 ? 'SELL' : 'BUY',
        quantity: Math.abs(pos.netQty),
        isAuto,
      });
    }
  }, [openPositions, tradingMode, executeOrder]);

  useEffect(() => {
    if (!algoEnabled) return;
    const now = Date.now();
    const openByToken = new Map(openPositions.map((p) => [p.token, p]));

    if (algoConfig.portfolioProfitLock > 0 && openPositions.length > 0 && totalUnrealizedPnL >= algoConfig.portfolioProfitLock) {
      appendAlgoLog('Portfolio Profit Lock (+₹' + totalUnrealizedPnL.toFixed(2) + '). Squaring off all!', 'SELL');
      squareOffAll(true);
      return;
    }

    algoConfig.selectedTokens.forEach(async (token) => {
      if (inFlightTokensRef.current.has(token) || (cooldownUntilRef.current[token] || 0) > now) return;
      const inst = instrumentByToken.get(token);
      if (!inst || !inst.tradable) return;

      const tick = liveTicks[token];
      const ind = computeIndicators(priceHistoryRef.current[token] || [], tick, inst.fallbackPrice);
      if (!ind.ltp || ind.ltp <= 0) return;

      const pos = openByToken.get(token);
      const prevPeak = peakPriceByTokenRef.current[token] || pos?.avgPrice || ind.ltp;
      const peakPrice = pos ? Math.max(prevPeak, ind.ltp) : ind.ltp;
      if (pos) peakPriceByTokenRef.current[token] = peakPrice;

      const signal = evaluateStrategySignal({ strategyType, config: algoConfig, ind, tick, pos, peakPrice });
      if (!signal) return;

      const qty = signal.action === 'SELL' ? pos.netQty : Math.floor(algoConfig.maxCapitalPerTrade / ind.ltp);
      if (qty < 1) return;

      inFlightTokensRef.current.add(token);
      cooldownUntilRef.current[token] = Date.now() + 8000;
      appendAlgoLog(signal.action + ' ' + qty + ' ' + inst.symbol + ' @ ₹' + ind.ltp.toFixed(2) + ' — ' + signal.reason, signal.action);
      await executeOrder({ token, side: signal.action, quantity: qty, isAuto: true });
      if (signal.action === 'SELL') delete peakPriceByTokenRef.current[token];
      inFlightTokensRef.current.delete(token);
    });
  }, [algoEnabled, strategyType, algoConfig, liveTicks, openPositions, totalUnrealizedPnL, instrumentByToken, executeOrder, appendAlgoLog, squareOffAll]);

  const simulateRegimeTick = (mode) => {
    setLiveTicks((prev) => {
      const updated = { ...prev };
      instruments.forEach((inst) => {
        if (!inst.tradable) return;
        const base = prev[inst.token]?.ltp ?? inst.fallbackPrice ?? 1000;
        const step = mode === 'BREAKOUT' ? 1.008 : mode === 'PROFIT' ? 1.018 : 0.985;
        const nextLtp = Number((base * step).toFixed(2));
        const hist = priceHistoryRef.current[inst.token] || [base * 0.99, base * 0.995, base];
        const nextHist = mode === 'MEAN_REV'
          ? [...hist, base, base * 1.002, base * 0.999, nextLtp]
          : [...hist, base * 1.002, base * 1.005, nextLtp];
        priceHistoryRef.current[inst.token] = nextHist.slice(-60);

        updated[inst.token] = {
          ...(prev[inst.token] || {}),
          token: inst.token,
          ltp: nextLtp,
          vwap: prev[inst.token]?.vwap || base,
          orbHigh: base * 1.004,
          orbLow: base * 0.995,
          volRatio: 1.9,
          open: prev[inst.token]?.open || base,
          high: Math.max(prev[inst.token]?.high || nextLtp, nextLtp),
          low: Math.min(prev[inst.token]?.low || nextLtp, nextLtp),
          change: nextLtp - base,
          pctChange: (step - 1) * 100,
          totalBuyQty: mode === 'MEAN_REV' ? 40000 : 88000,
          totalSellQty: mode === 'MEAN_REV' ? 75000 : 38000,
          buySellImbalance: mode === 'MEAN_REV' ? -30 : 39.6,
          timestamp: new Date().toLocaleTimeString(),
        };
      });
      return updated;
    });
  };

  const clearPaperOrders = async () => {
    if (!window.confirm('Clear all Paper Trading orders and reset positions?')) return;
    await fetch(API_BASE + '/api/orders/paper', { method: 'DELETE' });
    peakPriceByTokenRef.current = {};
    setOrders([]);
  };

  const visibleInstruments = useMemo(() => instruments.slice(0, visibleCount), [instruments, visibleCount]);
  const tabs = [
    { id: 'home', label: 'Home' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'trade', label: 'Trade' },
    { id: 'positions', label: 'Positions (' + openPositions.length + ')' },
    { id: 'strategy', label: algoEnabled ? 'Auto Strategy [ON]' : 'Auto Strategy' },
    { id: 'history', label: 'History' },
  ];
  const searchProps = {
    searchQuery, setSearchQuery, searchResults, setSearchResults,
    searching, showDropdown, setShowDropdown, addSearchedInstrument,
    instrumentByToken, tab,
  };
  const btnStyle = (active, bg) => ({
    background: active ? bg : '#e5e7eb',
    color: active ? '#fff' : '#111',
    border: 'none',
    padding: '6px 10px',
    borderRadius: 4,
    fontWeight: 600,
    cursor: 'pointer',
  });

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: '0 auto', fontFamily: 'sans-serif', textAlign: 'left' }}>
      <h1 style={{ marginTop: 0 }}>StockVelo Trading System</h1>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 15 }}>
        <button onClick={startMarketFeed} disabled={isLive}>Start Live Feed</button>
        <button onClick={stopMarketFeed} disabled={!isLive}>Stop Live Feed</button>
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <strong>Product:</strong>
          <button onClick={() => setProductType('DELIVERY')} style={btnStyle(productType === 'DELIVERY', '#1d4ed8')}>DELIVERY</button>
          <button onClick={() => setProductType('INTRADAY')} style={btnStyle(productType === 'INTRADAY', '#7c3aed')}>INTRADAY</button>
          <strong style={{ marginLeft: 6 }}>Mode:</strong>
          <button onClick={() => setTradingMode('PAPER')} style={btnStyle(tradingMode === 'PAPER', '#0f766e')}>PAPER</button>
          <button onClick={() => setTradingMode('LIVE')} style={btnStyle(tradingMode === 'LIVE', '#c62828')}>LIVE</button>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '6px 12px',
              fontWeight: tab === t.id ? 700 : 400,
              background: tab === t.id ? '#1f2937' : '#fff',
              color: tab === t.id ? '#fff' : '#111',
              border: '1px solid #ccc',
              borderRadius: 4,
              cursor: 'pointer',
            }}
          >
            {tab === t.id ? t.label + ' *' : t.label}
          </button>
        ))}
      </div>

      <div style={{ marginTop: 20, padding: 15, background: '#f5f6f8', borderRadius: 6 }}>
<div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
{isLive ? 'Live Stream (' + (marketConnected ? 'Connected' : 'Connecting...') + ')' : 'Cached Snapshot'}
<div style={{ display: 'flex', gap: 16 }}>
Holdings: ₹{totalHoldingsCurrent.toFixed(2)}

Total {tradingMode} P&L:{' '}
= 0 ? '#0f766e' : '#c62828' }}>
{totalPnL >= 0 ? '+' : ''}₹{totalPnL.toFixed(2)}




{wsError && <p style={{ color: 'red' }}>{wsError}}
{openPositions.length > 0 && tab !== 'positions' && (
<div onClick={() => setTab('positions')} style={{ marginBottom: 14, padding: 10, background: '#eef6ff', borderRadius: 6, border: '1px solid #b6d4fe', cursor: 'pointer', fontSize: 13 }}>
Active {tradingMode} Positions ({openPositions.length}):
{openPositions.map((pos) => (
<span key={pos.token} style={{ marginLeft: 10 }}>
{pos.symbol}: {pos.netQty} @ ₹{pos.avgPrice.toFixed(2)} (
= 0 ? '#0f766e' : '#c62828', fontWeight: 600 }}>
{pos.unrealizedPnL >= 0 ? '+' : ''}₹{pos.unrealizedPnL.toFixed(2)}
)

))}

)}
{(tab === 'home' || tab === 'watchlist') && (
<SearchAutocomplete {...searchProps} placeholder="Search NSE stocks (e.g., WIPRO, ZOMATO, TATAPOWER)..." />
)}
{tab === 'home' && (

<div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
<h3 style={{ margin: 0 }}>NSE Market Dashboard
<small style={{ color: '#555' }}>Showing {visibleInstruments.length} of {instruments.length}

<div ref={scrollContainerRef} style={{ maxHeight: 460, overflowY: 'auto', background: '#fff', border: '1px solid #ddd', borderRadius: 6, padding: '4px 14px' }}>
{visibleInstruments.map((inst) => {
const tick = liveTicks[inst.token];
const price = getStockPrice(inst.token);
const change = tick?.change ?? 0;
const pctChange = tick?.pctChange ?? 0;
const isPos = change >= 0;
const buyQty = tick?.totalBuyQty ?? 0;
const sellQty = tick?.totalSellQty ?? 0;
const totalBook = buyQty + sellQty;
const buyPct = totalBook > 0 ? (buyQty / totalBook) * 100 : 50;
return (
<div key={inst.token} style={{ padding: '12px 0', borderBottom: '1px solid #eee' }}>
<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>

{inst.symbol} ({inst.token}): <span style={{ fontWeight: 700, fontSize: 15 }}>₹{price.toFixed(2)}
<span style={{ marginLeft: 8, color: isPos ? '#0f766e' : '#c62828', fontWeight: 600, fontSize: 13 }}>
{isPos ? '+' : ''}{change.toFixed(2)} ({isPos ? '+' : ''}{pctChange.toFixed(2)}%)


{inst.tradable ? (
<div style={{ display: 'inline-flex', gap: 6 }}>
<button disabled={submitting} onClick={() => executeOrder({ token: inst.token, side: 'BUY', quantity: 1 })}>Buy 1
<button disabled={submitting} onClick={() => executeOrder({ token: inst.token, side: 'SELL', quantity: 1 })}>Sell 1

) : (
<span style={{ fontSize: 12, color: '#888' }}>Index Only
)}

<div style={{ marginTop: 6, fontSize: 12, color: '#555' }}>
O: ₹{(tick?.open ?? price).toFixed(2)} | H: ₹{(tick?.high ?? price).toFixed(2)} | L: ₹{(tick?.low ?? price).toFixed(2)} | VWAP: ₹{(tick?.vwap ?? price).toFixed(2)} | Vol: {(tick?.volume ?? 0).toLocaleString('en-IN')}

{inst.tradable && (
<div style={{ marginTop: 6 }}>
<div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
<span style={{ color: '#0f766e', fontWeight: 600 }}>Buy: {buyQty.toLocaleString('en-IN')} ({buyPct.toFixed(1)}%)
<span style={{ color: '#666' }}>Imbalance: {(tick?.buySellImbalance ?? 0) > 0 ? '+' : ''}{(tick?.buySellImbalance ?? 0).toFixed(1)}%
<span style={{ color: '#c62828', fontWeight: 600 }}>Sell: {sellQty.toLocaleString('en-IN')} ({(100 - buyPct).toFixed(1)}%)

<div style={{ height: 6, width: '100%', background: '#c62828', borderRadius: 3, overflow: 'hidden' }}>
<div style={{ height: '100%', width: buyPct + '%', background: '#0f766e' }} />


)}

);
})}
<div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 12 }}>
{isLoadingMore ? 'Loading...' : visibleCount < instruments.length ? 'Scroll for more' : 'All ' + instruments.length + ' loaded'}



)}
{tab === 'watchlist' && (

<h3 style={{ marginTop: 0 }}>Subscribed Watchlist ({instruments.length})
<div ref={scrollContainerRef} style={{ maxHeight: 420, overflowY: 'auto', border: '1px solid #ddd', borderRadius: 6, background: '#fff', padding: '0 12px' }}>
{visibleInstruments.map((inst) => (
<div key={inst.token} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #eee' }}>
{inst.symbol} ({inst.name}) — ₹{getStockPrice(inst.token).toFixed(2)}
<button onClick={() => removeInstrument(inst.token)}>Unsubscribe

))}
<div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 12 }}>
{visibleCount < instruments.length ? 'Scroll for more' : 'End of list'}



)}
{tab === 'trade' && (

<h3 style={{ marginTop: 0 }}>{tradingMode} Order Ticket ({productType})
<SearchAutocomplete {...searchProps} placeholder="Search & select any NSE stock to trade..." />
<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
<select value={selectedToken} onChange={(e) => setSelectedToken(e.target.value)} style={{ padding: 6 }}>
{instruments.filter((i) => i.tradable).map((i) => (
{i.symbol} (₹{getStockPrice(i.token).toFixed(2)})
))}

<select value={orderType} onChange={(e) => setOrderType(e.target.value)} style={{ padding: 6 }}>
MARKET
LIMIT

<select value={productType} onChange={(e) => setProductType(e.target.value)} style={{ padding: 6 }}>
DELIVERY
INTRADAY

<input type="number" min="1" value={tradeQty} onChange={(e) => setTradeQty(Number(e.target.value))} style={{ width: 70, padding: 6 }} />
{orderType === 'LIMIT' && (
<input type="number" step="0.05" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} placeholder="Limit Price" style={{ width: 100, padding: 6 }} />
)}
<button disabled={submitting} onClick={() => executeOrder({ token: selectedToken, side: 'BUY', quantity: tradeQty, type: orderType, product: productType, price: limitPrice })} style={btnStyle(true, '#0f766e')}>Buy ({tradingMode})
<button disabled={submitting} onClick={() => executeOrder({ token: selectedToken, side: 'SELL', quantity: tradeQty, type: orderType, product: productType, price: limitPrice })} style={btnStyle(true, '#c62828')}>Sell ({tradingMode})


)}
{tab === 'positions' && (

<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
<h3 style={{ margin: 0 }}>{tradingMode} Positions ({openPositions.length} Open)
{openPositions.length > 0 && <button onClick={() => squareOffAll(false)} style={btnStyle(true, '#c62828')}>Square Off All}

<div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 16 }}>
<div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}><div style={{ fontSize: 12, color: '#666' }}>Holdings₹{totalHoldingsCurrent.toFixed(2)}
<div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}><div style={{ fontSize: 12, color: '#666' }}>Unrealized= 0 ? '#0f766e' : '#c62828' }}>₹{totalUnrealizedPnL.toFixed(2)}
<div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}><div style={{ fontSize: 12, color: '#666' }}>Realized= 0 ? '#0f766e' : '#c62828' }}>₹{totalRealizedPnL.toFixed(2)}
<div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}><div style={{ fontSize: 12, color: '#666' }}>Net P&L= 0 ? '#0f766e' : '#c62828' }}>₹{totalPnL.toFixed(2)}

{positions.map((pos) => (
<div key={pos.token} style={{ padding: 12, background: pos.netQty !== 0 ? '#fff' : '#f1f3f5', marginBottom: 8, borderRadius: 6, border: '1px solid #ddd', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>

{pos.symbol} ({pos.netQty > 0 ? 'LONG ' + pos.netQty : pos.netQty < 0 ? 'SHORT ' + Math.abs(pos.netQty) : 'CLOSED'})
<div style={{ fontSize: 12, color: '#555' }}>
Avg: ₹{pos.avgPrice.toFixed(2)} | LTP: ₹{pos.ltp.toFixed(2)} | P&L:{' '}
= 0 ? '#0f766e' : '#c62828' }}>
₹{pos.unrealizedPnL.toFixed(2)} ({pos.gainPct.toFixed(2)}%)



{pos.netQty !== 0 && (
<button onClick={() => executeOrder({ token: pos.token, side: pos.netQty > 0 ? 'SELL' : 'BUY', quantity: Math.abs(pos.netQty) })}>Square Off
)}

))}

)}
{tab === 'strategy' && (

)}
{tab === 'history' && (

<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
<h3 style={{ margin: 0 }}>{tradingMode} Order History ({orders.length})
{tradingMode === 'PAPER' && orders.length > 0 && Reset Paper Orders}

<div style={{ maxHeight: 400, overflowY: 'auto' }}>
{orders.length === 0 ? (
No {tradingMode} orders recorded yet.
) : (
orders.map((o) => (
<div key={o._id} style={{ padding: '8px 0', borderBottom: '1px solid #ddd' }}>
[{o.mode}] {new Date(o.timestamp).toLocaleString()} — {o.side} {o.quantity} {o.symbol} @ ₹{o.executionPrice.toFixed(2)} ({o.orderType} / {o.productType}) — {o.status}

))
)}


)}


);
}
export default App;
