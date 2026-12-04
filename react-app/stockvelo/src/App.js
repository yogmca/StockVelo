import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import './App.css';

const initialInstruments = [
  { token: '99926000', symbol: 'NIFTY 50', tradingSymbol: 'NIFTY', name: 'Nifty 50 Index', fallbackPrice: 25698.90, tradable: false },
  { token: '3045', symbol: 'SBIN', tradingSymbol: 'SBIN-EQ', name: 'State Bank of India', fallbackPrice: 1126.90, tradable: true },
  { token: '2885', symbol: 'RELIANCE', tradingSymbol: 'RELIANCE-EQ', name: 'Reliance Industries', fallbackPrice: 1341.60, tradable: true },
  { token: '11536', symbol: 'TCS', tradingSymbol: 'TCS-EQ', name: 'Tata Consultancy Services', fallbackPrice: 0, tradable: true },
  { token: '1594', symbol: 'INFY', tradingSymbol: 'INFY-EQ', name: 'Infosys Ltd', fallbackPrice: 0, tradable: true },
  { token: '1333', symbol: 'HDFCBANK', tradingSymbol: 'HDFCBANK-EQ', name: 'HDFC Bank Ltd', fallbackPrice: 0, tradable: true },
  { token: '4963', symbol: 'ICICIBANK', tradingSymbol: 'ICICIBANK-EQ', name: 'ICICI Bank Ltd', fallbackPrice: 0, tradable: true },
  { token: '10604', symbol: 'BHARTIARTL', tradingSymbol: 'BHARTIARTL-EQ', name: 'Bharti Airtel Ltd', fallbackPrice: 0, tradable: true },
  { token: '1660', symbol: 'ITC', tradingSymbol: 'ITC-EQ', name: 'ITC Ltd', fallbackPrice: 0, tradable: true },
  { token: '11483', symbol: 'LT', tradingSymbol: 'LT-EQ', name: 'Larsen & Toubro Ltd', fallbackPrice: 0, tradable: true },
  { token: '5900', symbol: 'AXISBANK', tradingSymbol: 'AXISBANK-EQ', name: 'Axis Bank Ltd', fallbackPrice: 0, tradable: true },
  { token: '3456', symbol: 'TATAMOTORS', tradingSymbol: 'TATAMOTORS-EQ', name: 'Tata Motors Ltd', fallbackPrice: 0, tradable: true },
];

const API_BASE = 'http://localhost:4000';
const PAGE_SIZE = 5; // Number of items loaded per scroll batch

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

    let isMounted = true;

    fetch(`${API_BASE}/api/market-feed/status`)
      .then(res => res.json())
      .then(data => {
        if (!isMounted) return;
        if (data.success && data.status === 'running') {
          const socket = new WebSocket(url);
          wsRef.current = socket;

          socket.onopen = () => {
            setIsConnected(true);
            setError('');
          };

          socket.onmessage = (event) => {
            try {
              const parsed = JSON.parse(event.data);
              onTick(parsed);
            } catch (err) {
              console.error('Error parsing market data:', err);
            }
          };

          socket.onerror = () => {
            setIsConnected(false);
            setError('WebSocket connection error');
          };

          socket.onclose = () => {
            setIsConnected(false);
          };
        } else {
          setError('Market feed is not running on server');
        }
      })
      .catch(() => setError('Cannot reach backend server'));

    return () => {
      isMounted = false;
      wsRef.current?.close();
    };
  }, [url, isLive, onTick]);

  return { isConnected, error };
}

function App() {
  const [tab, setTab] = useState('home'); // 'home' | 'watchlist' | 'trade' | 'positions' | 'history'
  const [tradingMode, setTradingMode] = useState('PAPER'); // 'PAPER' | 'LIVE'
  const [instruments, setInstruments] = useState(initialInstruments);
  const [orders, setOrders] = useState([]);
  const [isLive, setIsLive] = useState(false);
  const [liveTicks, setLiveTicks] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // Dynamic Scroller State (renders in chunks as user scrolls down)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const scrollContainerRef = useRef(null);
  const sentinelRef = useRef(null);

  // NSE Scrip Master Autocomplete State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);

  // Order Ticket State
  const [selectedToken, setSelectedToken] = useState('3045');
  const [tradeQty, setTradeQty] = useState(1);
  const [orderType, setOrderType] = useState('MARKET');
  const [productType, setProductType] = useState('INTRADAY');
  const [limitPrice, setLimitPrice] = useState('');

  const instrumentByToken = useMemo(
    () => new Map(instruments.map(i => [i.token, i])),
    [instruments]
  );

  // Reset scroller chunk size when switching between home/watchlist
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [tab]);

  // IntersectionObserver for smooth dynamic loading inside the scroller
  useEffect(() => {
    if (tab !== 'home' && tab !== 'watchlist') return;
    const container = scrollContainerRef.current;
    const sentinel = sentinelRef.current;
    if (!container || !sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0];
        if (first.isIntersecting && visibleCount < instruments.length && !isLoadingMore) {
          setIsLoadingMore(true);
          setTimeout(() => {
            setVisibleCount(prev => Math.min(prev + PAGE_SIZE, instruments.length));
            setIsLoadingMore(false);
          }, 180);
        }
      },
      { root: container, threshold: 0.1 }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, visibleCount, instruments.length, isLoadingMore]);

  // Load persisted orders whenever tradingMode switches
  const fetchOrders = useCallback(async (mode) => {
    try {
      const res = await fetch(`${API_BASE}/api/orders?mode=${mode}`);
      const data = await res.json();
      if (data.success) setOrders(data.orders);
    } catch (err) {
      console.error('Failed to fetch orders:', err);
    }
  }, []);

  useEffect(() => {
    fetchOrders(tradingMode);
  }, [tradingMode, fetchOrders]);

  // Instant Debounced Autocomplete Search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      fetch(`${API_BASE}/api/instruments/search?q=${encodeURIComponent(q)}`)
        .then(res => res.json())
        .then(data => {
          if (data.success) {
            setSearchResults(data.results);
            setHighlightIndex(0);
            setShowDropdown(true);
          }
        })
        .catch(err => console.error('Search error:', err))
        .finally(() => setSearching(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleTick = useCallback((data) => {
    const token = String(data.token).trim();
    setLiveTicks(prev => ({
      ...prev,
      [token]: {
        ...data,
        timestamp: new Date().toLocaleTimeString(),
      },
    }));
  }, []);

  const { isConnected: marketConnected, error: wsError } = useWebSocket(
    'ws://localhost:4000/api/market-feed/wsocket',
    isLive,
    handleTick
  );

  const syncWatchlistWithBackend = (updatedInstruments) => {
    if (!isLive) return;
    fetch(`${API_BASE}/api/market-feed/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokens: updatedInstruments.map(i => i.token) }),
    }).catch(err => console.error('Watchlist sync error:', err));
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
    const updated = instruments.filter(i => i.token !== token);
    setInstruments(updated);
    syncWatchlistWithBackend(updated);
  };

  const startMarketFeed = () => {
    fetch(`${API_BASE}/api/market-feed/start`)
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          setIsLive(true);
          syncWatchlistWithBackend(instruments);
        } else {
          alert(`Start Feed Error: ${data.message}`);
        }
      })
      .catch(err => console.error('Start feed error:', err));
  };

  const stopMarketFeed = () => {
    fetch(`${API_BASE}/api/market-feed/stop`)
      .then(res => res.json())
      .then(data => {
        if (data.success) setIsLive(false);
      })
      .catch(err => console.error('Stop feed error:', err));
  };

  const getStockPrice = useCallback((token) => {
    return liveTicks[token]?.ltp ?? instrumentByToken.get(token)?.fallbackPrice ?? 0;
  }, [liveTicks, instrumentByToken]);

  // Unified Order Execution (PAPER & LIVE)
  const executeOrder = async ({ token, side, quantity = 1, type = 'MARKET', product = 'INTRADAY', price = 0 }) => {
    const inst = instrumentByToken.get(token);
    if (!inst || !inst.tradable) {
      alert('Index instruments cannot be traded directly.');
      return;
    }

    if (tradingMode === 'LIVE') {
      const ok = window.confirm(
        `⚠️ LIVE REAL-MONEY ORDER\n\nAction: ${side} ${quantity} ${inst.tradingSymbol}\nType: ${type} (${product})\n\nSend live order to Angel One?`
      );
      if (!ok) return;
    }

    setSubmitting(true);
    try {
      const currentLtp = getStockPrice(token);
      const res = await fetch(`${API_BASE}/api/orders`, {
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
        setOrders(prev => [data.order, ...prev]);
      } else {
        alert(`Order Rejected: ${data.message}`);
      }
    } catch (err) {
      alert(`Order Error: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const squareOffAll = async () => {
    if (openPositions.length === 0) return;
    if (!window.confirm(`Square off all ${openPositions.length} open ${tradingMode} positions?`)) return;
    for (const pos of openPositions) {
      await executeOrder({
        token: pos.token,
        side: pos.netQty > 0 ? 'SELL' : 'BUY',
        quantity: Math.abs(pos.netQty),
      });
    }
  };

  const clearPaperOrders = async () => {
    if (!window.confirm('Clear all Paper Trading orders and reset positions?')) return;
    await fetch(`${API_BASE}/api/orders/paper`, { method: 'DELETE' });
    setOrders([]);
  };

  // Compute Net Open & Closed Positions + Realized & Unrealized P&L
  const positions = useMemo(() => {
    const map = {};
    [...orders].reverse().forEach(o => {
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
          const totalCost = cur.netQty * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty += o.quantity;
          cur.avgPrice = cur.netQty > 0 ? totalCost / cur.netQty : 0;
        } else {
          const coverQty = Math.min(Math.abs(cur.netQty), o.quantity);
          cur.realizedPnL += (cur.avgPrice - o.executionPrice) * coverQty;
          cur.netQty += o.quantity;
          if (cur.netQty > 0) cur.avgPrice = o.executionPrice;
        }
      } else {
        if (cur.netQty <= 0) {
          const totalCost = Math.abs(cur.netQty) * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty -= o.quantity;
          cur.avgPrice = cur.netQty < 0 ? totalCost / Math.abs(cur.netQty) : 0;
        } else {
          const sellQty = Math.min(cur.netQty, o.quantity);
          cur.realizedPnL += (o.executionPrice - cur.avgPrice) * sellQty;
          cur.netQty -= o.quantity;
          if (cur.netQty < 0) cur.avgPrice = o.executionPrice;
        }
      }
      map[o.token] = cur;
    });

    return Object.values(map).map(pos => {
      const ltp = getStockPrice(pos.token);
      const unrealizedPnL =
        pos.netQty > 0
          ? (ltp - pos.avgPrice) * pos.netQty
          : pos.netQty < 0
          ? (pos.avgPrice - ltp) * Math.abs(pos.netQty)
          : 0;
      const investedValue = Math.abs(pos.netQty) * pos.avgPrice;
      const currentValue = Math.abs(pos.netQty) * ltp;
      return {
        ...pos,
        ltp,
        investedValue,
        currentValue,
        unrealizedPnL,
        totalPnL: pos.realizedPnL + unrealizedPnL,
      };
    });
  }, [orders, getStockPrice]);

  const totalRealizedPnL = useMemo(
    () => positions.reduce((sum, p) => sum + p.realizedPnL, 0),
    [positions]
  );

  const totalUnrealizedPnL = useMemo(
    () => positions.reduce((sum, p) => sum + p.unrealizedPnL, 0),
    [positions]
  );

  const totalPnL = totalRealizedPnL + totalUnrealizedPnL;

  const openPositions = useMemo(
    () => positions.filter(p => p.netQty !== 0),
    [positions]
  );

  const visibleInstruments = useMemo(
    () => instruments.slice(0, visibleCount),
    [instruments, visibleCount]
  );

  const tabs = [
    { id: 'home', label: 'Home' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'trade', label: 'Trade' },
    { id: 'positions', label: `Positions (${openPositions.length})` },
    { id: 'history', label: 'History' },
  ];

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: '0 auto', fontFamily: 'sans-serif' }}>
      <h1>StockVelo Trading System</h1>

      {/* Feed Controls & Paper/Live Switch */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 15 }}>
        <button onClick={startMarketFeed} disabled={isLive} style={{ cursor: 'pointer' }}>
          Start Live Feed
        </button>
        <button onClick={stopMarketFeed} disabled={!isLive} style={{ cursor: 'pointer' }}>
          Stop Live Feed
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong>Mode:</strong>
          <button
            onClick={() => setTradingMode('PAPER')}
            style={{
              background: tradingMode === 'PAPER' ? '#0f766e' : '#e5e7eb',
              color: tradingMode === 'PAPER' ? '#fff' : '#111',
              border: 'none', padding: '6px 12px', borderRadius: 4, cursor: 'pointer', fontWeight: 600,
            }}
          >
            PAPER
          </button>
          <button
            onClick={() => setTradingMode('LIVE')}
            style={{
              background: tradingMode === 'LIVE' ? '#c62828' : '#e5e7eb',
              color: tradingMode === 'LIVE' ? '#fff' : '#111',
              border: 'none', padding: '6px 12px', borderRadius: 4, cursor: 'pointer', fontWeight: 600,
            }}
          >
            LIVE (Real Money)
          </button>
        </div>
      </div>

      {/* Navigation Tabs (Including Restored Positions Tab) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              cursor: 'pointer',
              padding: '6px 12px',
              fontWeight: tab === t.id ? 700 : 400,
              background: tab === t.id ? '#1f2937' : '#fff',
              color: tab === t.id ? '#fff' : '#111',
              border: '1px solid #ccc',
              borderRadius: 4,
            }}
          >
            {tab === t.id ? `${t.label} ✓` : t.label}
          </button>
        ))}
      </div>

      <div style={{ marginTop: 20, padding: 15, background: '#f5f6f8', borderRadius: 6 }}>
        {/* Status & Total P&L Bar */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <span>
            {isLive
              ? `🟡 Live Stream (${marketConnected ? 'Connected' : 'Connecting...'})`
              : '🟢 Simulated / Cached Snapshot'}
          </span>
          <strong>
            Total {tradingMode} P&L:{' '}
            <span style={{ color: totalPnL >= 0 ? '#0f766e' : '#c62828' }}>
              {totalPnL >= 0 ? '+' : ''}₹{totalPnL.toFixed(2)}
            </span>
          </strong>
        </div>
        {wsError && <p style={{ color: 'red' }}>{wsError}</p>}

        {/* Active Holdings Summary Strip */}
        {openPositions.length > 0 && tab !== 'positions' && (
          <div
            onClick={() => setTab('positions')}
            title="Click to open Positions tab"
            style={{
              marginBottom: 14,
              padding: 10,
              background: '#eef6ff',
              borderRadius: 6,
              border: '1px solid #b6d4fe',
              cursor: 'pointer',
            }}
          >
            <strong>Active {tradingMode} Positions ({openPositions.length}):</strong>
            {openPositions.map(pos => (
              <span key={pos.token} style={{ marginLeft: 12 }}>
                {pos.symbol}: <strong>{pos.netQty} qty</strong> @ ₹{pos.avgPrice.toFixed(2)} (
                <span style={{ color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828', fontWeight: 600 }}>
                  {pos.unrealizedPnL >= 0 ? '+' : ''}₹{pos.unrealizedPnL.toFixed(2)}
                </span>)
              </span>
            ))}
          </div>
        )}

        {/* Global NSE Scrip Master Autocomplete Search Bar (Home & Watchlist) */}
        {(tab === 'home' || tab === 'watchlist') && (
          <div style={{ position: 'relative', marginBottom: 16 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={searchQuery}
                onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
                onBlur={() => setTimeout(() => setShowDropdown(false), 180)}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => {
                  if (!showDropdown || searchResults.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlightIndex(i => (i + 1) % searchResults.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlightIndex(i => (i - 1 + searchResults.length) % searchResults.length);
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    addSearchedInstrument(searchResults[highlightIndex]);
                  } else if (e.key === 'Escape') {
                    setShowDropdown(false);
                  }
                }}
                placeholder="🔍 Type to autocomplete NSE stocks (e.g., WIPRO, ZOMATO, TATAPOWER, BAJFINANCE)..."
                style={{ width: '100%', padding: 10, borderRadius: 6, border: '1px solid #bbb', boxSizing: 'border-box' }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchResults([]);
                    setShowDropdown(false);
                  }}
                  style={{ padding: '0 12px', cursor: 'pointer' }}
                >
                  Clear
                </button>
              )}
            </div>

            {searching && <small style={{ color: '#666' }}>Searching NSE catalog...</small>}

            {showDropdown && searchResults.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  zIndex: 30,
                  background: '#fff',
                  border: '1px solid #ccc',
                  borderRadius: 6,
                  maxHeight: 260,
                  overflowY: 'auto',
                  boxShadow: '0 6px 16px rgba(0,0,0,0.12)',
                }}
              >
                {searchResults.map((item, idx) => {
                  const alreadyAdded = instrumentByToken.has(item.token);
                  const isHighlighted = idx === highlightIndex;
                  return (
                    <div
                      key={item.token}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onMouseDown={() => addSearchedInstrument(item)}
                      style={{
                        padding: '9px 12px',
                        borderBottom: '1px solid #eee',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        background: isHighlighted ? '#eef6ff' : '#fff',
                      }}
                    >
                      <span>
                        <strong>{item.symbol}</strong> <small style={{ color: '#666' }}>({item.tradingSymbol})</small> — {item.name}
                      </span>
                      <span style={{ color: alreadyAdded ? '#666' : '#0f766e', fontWeight: 600, fontSize: 12 }}>
                        {alreadyAdded ? '✓ In List' : `+ Add & Subscribe (${item.token})`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* HOME TAB WITH DYNAMIC LAZY SCROLLER */}
        {tab === 'home' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>NSE Market Dashboard</h3>
              <small style={{ color: '#555' }}>
                Showing {visibleInstruments.length} of {instruments.length} instruments (scroll for more)
              </small>
            </div>

            <div
              ref={scrollContainerRef}
              style={{
                maxHeight: 480,
                overflowY: 'auto',
                paddingRight: 6,
                border: '1px solid #e0e0e0',
                borderRadius: 6,
                background: '#fafafa',
                padding: 10,
              }}
            >
              {visibleInstruments.map(inst => {
                const tick = liveTicks[inst.token];
                const price = getStockPrice(inst.token);
                const change = tick?.change ?? 0;
                const pctChange = tick?.pctChange ?? 0;
                const isPos = change >= 0;
                const totalBook = (tick?.totalBuyQty || 0) + (tick?.totalSellQty || 0);
                const buyPct = totalBook > 0 ? (tick.totalBuyQty / totalBook) * 100 : 50;

                return (
                  <div key={inst.token} style={{ marginBottom: 12, padding: 14, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <strong>{inst.symbol}</strong> <small>({inst.token})</small>:
                      <span style={{ fontSize: 16, fontWeight: 'bold' }}>₹{price.toFixed(2)}</span>
                      {tick && (
                        <span style={{ color: isPos ? '#0f766e' : '#c62828', fontWeight: 600 }}>
                          {isPos ? '+' : ''}{change.toFixed(2)} ({isPos ? '+' : ''}{pctChange.toFixed(2)}%)
                        </span>
                      )}
                      {inst.tradable ? (
                        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                          <button
                            disabled={submitting}
                            onClick={() => executeOrder({ token: inst.token, side: 'BUY', quantity: 1 })}
                          >
                            Buy 1
                          </button>
                          <button
                            disabled={submitting}
                            onClick={() => executeOrder({ token: inst.token, side: 'SELL', quantity: 1 })}
                          >
                            Sell 1
                          </button>
                        </div>
                      ) : (
                        <span style={{ marginLeft: 'auto', fontSize: 12, color: '#888' }}>Index Only</span>
                      )}
                    </div>

                    {tick && (
                      <>
                        <div style={{ marginTop: 8, fontSize: 12, color: '#444' }}>
                          <strong>O:</strong> ₹{tick.open?.toFixed(2)} | <strong>H:</strong> ₹{tick.high?.toFixed(2)} |{' '}
                          <strong>L:</strong> ₹{tick.low?.toFixed(2)} | <strong>VWAP:</strong> ₹{tick.vwap?.toFixed(2)} |{' '}
                          <strong>Vol:</strong> {tick.volume?.toLocaleString('en-IN')}
                          <span style={{ marginLeft: 8, color: '#888' }}>(Updated: {tick.timestamp})</span>
                        </div>

                        {inst.tradable && (
                          <div style={{ marginTop: 8 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
                              <span style={{ color: '#0f766e', fontWeight: 600 }}>
                                Buy: {(tick.totalBuyQty || 0).toLocaleString('en-IN')} ({buyPct.toFixed(1)}%)
                              </span>
                              <span style={{ color: '#555' }}>
                                Imbalance: {(tick.buySellImbalance || 0) > 0 ? '+' : ''}{(tick.buySellImbalance || 0).toFixed(1)}%
                              </span>
                              <span style={{ color: '#c62828', fontWeight: 600 }}>
                                Sell: {(tick.totalSellQty || 0).toLocaleString('en-IN')} ({(100 - buyPct).toFixed(1)}%)
                              </span>
                            </div>
                            <div style={{ height: 6, width: '100%', background: '#c62828', borderRadius: 4, overflow: 'hidden' }}>
                              <div style={{ height: '100%', width: `${buyPct}%`, background: '#0f766e', transition: 'width 0.3s ease' }} />
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}

              {/* Scroll Sentinel for Dynamic Loading */}
              <div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 13 }}>
                {isLoadingMore
                  ? '⏳ Loading more instruments...'
                  : visibleCount < instruments.length
                  ? '↓ Scroll down to load more instruments'
                  : `✓ All ${instruments.length} instruments loaded`}
              </div>
            </div>
          </div>
        )}

        {/* WATCHLIST TAB WITH DYNAMIC SCROLLER */}
        {tab === 'watchlist' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>Active Subscribed Instruments ({instruments.length})</h3>
              <small style={{ color: '#555' }}>
                Showing {visibleInstruments.length} of {instruments.length}
              </small>
            </div>

            <div
              ref={scrollContainerRef}
              style={{
                maxHeight: 420,
                overflowY: 'auto',
                border: '1px solid #e0e0e0',
                borderRadius: 6,
                background: '#fff',
                padding: '0 12px',
              }}
            >
              {visibleInstruments.map(inst => (
                <div key={inst.token} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #eee' }}>
                  <span>
                    <strong>{inst.symbol}</strong> ({inst.name}) — Token: {inst.token} — ₹{getStockPrice(inst.token).toFixed(2)}
                  </span>
                  <button onClick={() => removeInstrument(inst.token)}>Unsubscribe</button>
                </div>
              ))}

              <div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 13 }}>
                {isLoadingMore
                  ? '⏳ Loading more...'
                  : visibleCount < instruments.length
                  ? '↓ Scroll down to load more'
                  : '✓ End of watchlist'}
              </div>
            </div>
          </div>
        )}

        {/* TRADE TAB */}
        {tab === 'trade' && (
          <div>
            <h3>{tradingMode} Order Ticket</h3>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 15 }}>
              <select value={selectedToken} onChange={e => setSelectedToken(e.target.value)}>
                {instruments.filter(i => i.tradable).map(i => (
                  <option key={i.token} value={i.token}>
                    {i.symbol} (₹{getStockPrice(i.token).toFixed(2)})
                  </option>
                ))}
              </select>

              <select value={orderType} onChange={e => setOrderType(e.target.value)}>
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
              </select>

              <select value={productType} onChange={e => setProductType(e.target.value)}>
                <option value="INTRADAY">INTRADAY</option>
                <option value="DELIVERY">DELIVERY</option>
              </select>

              <input
                type="number"
                min="1"
                value={tradeQty}
                onChange={e => setTradeQty(Number(e.target.value))}
                placeholder="Qty"
                style={{ width: 70 }}
              />

              {orderType === 'LIMIT' && (
                <input
                  type="number"
                  step="0.05"
                  value={limitPrice}
                  onChange={e => setLimitPrice(e.target.value)}
                  placeholder="Limit Price"
                  style={{ width: 100 }}
                />
              )}

              <button
                disabled={submitting}
                onClick={() => executeOrder({
                  token: selectedToken,
                  side: 'BUY',
                  quantity: tradeQty,
                  type: orderType,
                  product: productType,
                  price: limitPrice,
                })}
              >
                Buy ({tradingMode})
              </button>

              <button
                disabled={submitting}
                onClick={() => executeOrder({
                  token: selectedToken,
                  side: 'SELL',
                  quantity: tradeQty,
                  type: orderType,
                  product: productType,
                  price: limitPrice,
                })}
              >
                Sell ({tradingMode})
              </button>
            </div>
          </div>
        )}

        {/* DEDICATED POSITIONS TAB */}
        {tab === 'positions' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{tradingMode} Positions ({openPositions.length} Open)</h3>
              {openPositions.length > 0 && (
                <button
                  disabled={submitting}
                  onClick={squareOffAll}
                  style={{ background: '#c62828', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: 4, cursor: 'pointer' }}
                >
                  Square Off All
                </button>
              )}
            </div>

            {/* P&L Summary Cards */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 16 }}>
              <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                <div style={{ fontSize: 12, color: '#666' }}>Unrealized MTM P&L</div>
                <strong style={{ fontSize: 16, color: totalUnrealizedPnL >= 0 ? '#0f766e' : '#c62828' }}>
                  {totalUnrealizedPnL >= 0 ? '+' : ''}₹{totalUnrealizedPnL.toFixed(2)}
                </strong>
              </div>
              <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                <div style={{ fontSize: 12, color: '#666' }}>Realized P&L</div>
                <strong style={{ fontSize: 16, color: totalRealizedPnL >= 0 ? '#0f766e' : '#c62828' }}>
                  {totalRealizedPnL >= 0 ? '+' : ''}₹{totalRealizedPnL.toFixed(2)}
                </strong>
              </div>
              <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                <div style={{ fontSize: 12, color: '#666' }}>Net {tradingMode} P&L</div>
                <strong style={{ fontSize: 16, color: totalPnL >= 0 ? '#0f766e' : '#c62828' }}>
                  {totalPnL >= 0 ? '+' : ''}₹{totalPnL.toFixed(2)}
                </strong>
              </div>
            </div>

            {positions.length === 0 ? (
              <p>No {tradingMode} positions yet. Place a Buy or Sell order from Home or Trade.</p>
            ) : (
              <div style={{ maxHeight: 400, overflowY: 'auto' }}>
                {positions.map(pos => {
                  const isOpen = pos.netQty !== 0;
                  return (
                    <div
                      key={pos.token}
                      style={{
                        padding: 12,
                        background: isOpen ? '#fff' : '#f1f3f5',
                        marginBottom: 8,
                        borderRadius: 6,
                        border: '1px solid #ddd',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div>
                          <strong>{pos.symbol}</strong>{' '}
                          <span
                            style={{
                              fontSize: 11,
                              padding: '2px 6px',
                              borderRadius: 4,
                              background: pos.netQty > 0 ? '#d1fae5' : pos.netQty < 0 ? '#fee2e2' : '#e5e7eb',
                              color: pos.netQty > 0 ? '#065f46' : pos.netQty < 0 ? '#991b1b' : '#374151',
                              fontWeight: 600,
                            }}
                          >
                            {pos.netQty > 0 ? `LONG ${pos.netQty}` : pos.netQty < 0 ? `SHORT ${Math.abs(pos.netQty)}` : 'CLOSED'}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: '#555', marginTop: 4 }}>
                          Avg: ₹{pos.avgPrice.toFixed(2)} | LTP: ₹{pos.ltp.toFixed(2)} |{' '}
                          Realized: <span style={{ color: pos.realizedPnL >= 0 ? '#0f766e' : '#c62828' }}>₹{pos.realizedPnL.toFixed(2)}</span> |{' '}
                          Unrealized: <strong style={{ color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828' }}>
                            {pos.unrealizedPnL >= 0 ? '+' : ''}₹{pos.unrealizedPnL.toFixed(2)}
                          </strong>
                        </div>
                      </div>

                      {isOpen && (
                        <button
                          disabled={submitting}
                          onClick={() => executeOrder({
                            token: pos.token,
                            side: pos.netQty > 0 ? 'SELL' : 'BUY',
                            quantity: Math.abs(pos.netQty),
                          })}
                        >
                          Square Off
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* HISTORY TAB */}
        {tab === 'history' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>{tradingMode} Order History ({orders.length})</h3>
              {tradingMode === 'PAPER' && orders.length > 0 && (
                <button onClick={clearPaperOrders}>Reset Paper Orders</button>
              )}
            </div>
            {orders.length === 0 ? (
              <p>No {tradingMode} orders recorded yet.</p>
            ) : (
              <div style={{ maxHeight: 400, overflowY: 'auto' }}>
                {orders.map(o => (
                  <div key={o._id} style={{ padding: '8px 0', borderBottom: '1px solid #ddd' }}>
                    [{o.mode}] {new Date(o.timestamp).toLocaleString()} —{' '}
                    <strong>{o.side}</strong> {o.quantity} {o.symbol} @ ₹{o.executionPrice.toFixed(2)}{' '}
                    ({o.orderType} / {o.productType}) — <em>{o.status}</em>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
