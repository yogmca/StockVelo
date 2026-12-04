import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import './App.css';

const initialInstruments = [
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
  const [tab, setTab] = useState('home');
  const [tradingMode, setTradingMode] = useState('PAPER');
  const [productType, setProductType] = useState('DELIVERY');
  const [instruments, setInstruments] = useState(initialInstruments);
  const [orders, setOrders] = useState([]);
  const [isLive, setIsLive] = useState(false);
  const [liveTicks, setLiveTicks] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // Dynamic Scroller State
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const scrollContainerRef = useRef(null);
  const sentinelRef = useRef(null);

  // NSE Scrip Master Autocomplete State (Home, Watchlist & Trade)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);

  // Manual Order Ticket State
  const [selectedToken, setSelectedToken] = useState('3045');
  const [tradeQty, setTradeQty] = useState(1);
  const [orderType, setOrderType] = useState('MARKET');
  const [limitPrice, setLimitPrice] = useState('');

  // Automated Strategy Engine State
  const [algoEnabled, setAlgoEnabled] = useState(false);
  const [algoConfig, setAlgoConfig] = useState({
    entryRule: 'VWAP_BREAKOUT',
    entryThresholdPct: 0.25,
    minBuyImbalancePct: 5,
    targetProfitPct: 1.5,
    trailingStopPct: 0.75,
    hardStopLossPct: 1.0,
    maxCapitalPerTrade: 15000,
    portfolioProfitLock: 2500,
    selectedTokens: ['3045', '2885', '11536', '1594'],
  });
  const [algoLogs, setAlgoLogs] = useState([]);

  const peakPriceByTokenRef = useRef({});
  const cooldownUntilRef = useRef({});
  const inFlightTokensRef = useRef(new Set());

  const instrumentByToken = useMemo(
    () => new Map(instruments.map(i => [i.token, i])),
    [instruments]
  );

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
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
    if (item.tradable !== false) {
      setSelectedToken(item.token);
    }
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

  const lastOrderPriceByToken = useMemo(() => {
    const map = new Map();
    orders.forEach(o => {
      if (!map.has(o.token) && o.executionPrice > 0) {
        map.set(o.token, o.executionPrice);
      }
    });
    return map;
  }, [orders]);

  const getStockPrice = useCallback((token) => {
    if (liveTicks[token]?.ltp > 0) return liveTicks[token].ltp;
    const fallback = instrumentByToken.get(token)?.fallbackPrice;
    if (fallback > 0) return fallback;
    return lastOrderPriceByToken.get(token) ?? 0;
  }, [liveTicks, instrumentByToken, lastOrderPriceByToken]);

  const appendAlgoLog = useCallback((message, type = 'INFO') => {
    setAlgoLogs(prev => [
      { id: `${Date.now()}_${Math.random()}`, time: new Date().toLocaleTimeString(), type, message },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const executeOrder = useCallback(async ({
    token,
    side,
    quantity = 1,
    type = 'MARKET',
    product = productType,
    price = 0,
    isAuto = false,
  }) => {
    const inst = instrumentByToken.get(token);
    if (!inst || !inst.tradable) {
      if (!isAuto) alert('Index instruments cannot be traded directly.');
      return false;
    }

    if (tradingMode === 'LIVE' && !isAuto) {
      const ok = window.confirm(
        `⚠️ LIVE REAL-MONEY ORDER\n\nAction: ${side} ${quantity} ${inst.tradingSymbol}\nType: ${type} (${product})\n\nSend live order to Angel One?`
      );
      if (!ok) return false;
    }

    if (!isAuto) setSubmitting(true);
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
        return true;
      } else {
        if (isAuto) appendAlgoLog(`Rejected ${side} ${inst.symbol}: ${data.message}`, 'ERROR');
        else alert(`Order Rejected: ${data.message}`);
        return false;
      }
    } catch (err) {
      if (isAuto) appendAlgoLog(`Error ${side} ${inst.symbol}: ${err.message}`, 'ERROR');
      else alert(`Order Error: ${err.message}`);
      return false;
    } finally {
      if (!isAuto) setSubmitting(false);
    }
  }, [instrumentByToken, tradingMode, productType, getStockPrice, appendAlgoLog]);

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

  const openPositions = useMemo(
    () => positions.filter(p => p.netQty !== 0),
    [positions]
  );

  const totalRealizedPnL = useMemo(
    () => positions.reduce((sum, p) => sum + p.realizedPnL, 0),
    [positions]
  );

  const totalUnrealizedPnL = useMemo(
    () => positions.reduce((sum, p) => sum + p.unrealizedPnL, 0),
    [positions]
  );

  const totalHoldingsInvested = useMemo(
    () => openPositions.reduce((sum, p) => sum + p.investedValue, 0),
    [openPositions]
  );

  const totalHoldingsCurrent = useMemo(
    () => openPositions.reduce((sum, p) => sum + p.currentValue, 0),
    [openPositions]
  );

  const totalPnL = totalRealizedPnL + totalUnrealizedPnL;

  const squareOffAll = useCallback(async (isAuto = false) => {
    if (openPositions.length === 0) return;
    if (!isAuto && !window.confirm(`Square off all ${openPositions.length} open ${tradingMode} positions?`)) return;
    for (const pos of openPositions) {
      await executeOrder({
        token: pos.token,
        side: pos.netQty > 0 ? 'SELL' : 'BUY',
        quantity: Math.abs(pos.netQty),
        isAuto,
      });
    }
  }, [openPositions, tradingMode, executeOrder]);

  // Automated Strategy Loop
  useEffect(() => {
    if (!algoEnabled) return;

    const now = Date.now();
    const openByToken = new Map(openPositions.map(p => [p.token, p]));

    if (
      algoConfig.portfolioProfitLock > 0 &&
      openPositions.length > 0 &&
      totalUnrealizedPnL >= algoConfig.portfolioProfitLock
    ) {
      appendAlgoLog(
        `🎯 Portfolio Profit Lock triggered (+₹${totalUnrealizedPnL.toFixed(2)} >= ₹${algoConfig.portfolioProfitLock}). Booking all profits!`,
        'SELL'
      );
      squareOffAll(true);
      return;
    }

    algoConfig.selectedTokens.forEach(async (token) => {
      if (inFlightTokensRef.current.has(token)) return;
      if ((cooldownUntilRef.current[token] || 0) > now) return;

      const inst = instrumentByToken.get(token);
      if (!inst || !inst.tradable) return;

      const tick = liveTicks[token];
      const ltp = tick?.ltp ?? inst.fallbackPrice ?? 0;
      if (!ltp || ltp <= 0) return;

      const pos = openByToken.get(token);

      if (pos && pos.netQty > 0) {
        const prevPeak = peakPriceByTokenRef.current[token] || pos.avgPrice;
        const newPeak = Math.max(prevPeak, ltp);
        peakPriceByTokenRef.current[token] = newPeak;

        const profitPct = ((ltp - pos.avgPrice) / pos.avgPrice) * 100;
        const drawdownFromPeakPct = ((newPeak - ltp) / newPeak) * 100;

        let exitReason = null;
        if (profitPct >= algoConfig.targetProfitPct) {
          exitReason = `Target Profit Hit (+${profitPct.toFixed(2)}% >= +${algoConfig.targetProfitPct}%)`;
        } else if (newPeak > pos.avgPrice && drawdownFromPeakPct >= algoConfig.trailingStopPct) {
          exitReason = `Trailing Stop Hit (-${drawdownFromPeakPct.toFixed(2)}% from peak ₹${newPeak.toFixed(2)})`;
        } else if (profitPct <= -algoConfig.hardStopLossPct) {
          exitReason = `Hard Stop-Loss Hit (${profitPct.toFixed(2)}% <= -${algoConfig.hardStopLossPct}%)`;
        }

        if (exitReason) {
          inFlightTokensRef.current.add(token);
          cooldownUntilRef.current[token] = Date.now() + 10000;
          appendAlgoLog(`SELL ${pos.netQty} ${inst.symbol} @ ₹${ltp.toFixed(2)} — ${exitReason}`, 'SELL');
          await executeOrder({ token, side: 'SELL', quantity: pos.netQty, isAuto: true });
          delete peakPriceByTokenRef.current[token];
          inFlightTokensRef.current.delete(token);
        }
        return;
      }

      if (!pos || pos.netQty === 0) {
        const vwap = tick?.vwap && tick.vwap > 0 ? tick.vwap : tick?.open || ltp;
        const imbalance = tick?.buySellImbalance ?? 0;
        const diffFromVwapPct = ((ltp - vwap) / vwap) * 100;

        const momentumMatch =
          algoConfig.entryRule === 'VWAP_BREAKOUT' &&
          diffFromVwapPct >= algoConfig.entryThresholdPct &&
          imbalance >= algoConfig.minBuyImbalancePct;

        const dipMatch =
          algoConfig.entryRule === 'DIP_BUY' &&
          diffFromVwapPct <= -algoConfig.entryThresholdPct &&
          imbalance >= algoConfig.minBuyImbalancePct;

        if (momentumMatch || dipMatch) {
          const qty = Math.floor(algoConfig.maxCapitalPerTrade / ltp);
          if (qty < 1) return;

          inFlightTokensRef.current.add(token);
          cooldownUntilRef.current[token] = Date.now() + 10000;
          peakPriceByTokenRef.current[token] = ltp;

          const reason = momentumMatch
            ? `Breakout +${diffFromVwapPct.toFixed(2)}% vs VWAP (₹${vwap.toFixed(2)}), Buy Imbalance +${imbalance.toFixed(1)}%`
            : `Dip ${diffFromVwapPct.toFixed(2)}% vs VWAP (₹${vwap.toFixed(2)}), Buy Imbalance +${imbalance.toFixed(1)}%`;

          appendAlgoLog(`BUY ${qty} ${inst.symbol} @ ₹${ltp.toFixed(2)} — ${reason}`, 'BUY');
          await executeOrder({ token, side: 'BUY', quantity: qty, isAuto: true });
          inFlightTokensRef.current.delete(token);
        }
      }
    });
  }, [
    algoEnabled,
    algoConfig,
    liveTicks,
    openPositions,
    totalUnrealizedPnL,
    instrumentByToken,
    executeOrder,
    appendAlgoLog,
    squareOffAll,
  ]);

  const simulateAlgoTickPulse = (deltaPct) => {
    setLiveTicks(prev => {
      const updated = { ...prev };
      instruments.forEach(inst => {
        if (!inst.tradable) return;
        const base = prev[inst.token]?.ltp ?? inst.fallbackPrice ?? 1000;
        const nextLtp = Number((base * (1 + deltaPct / 100)).toFixed(2));
        const vwap = prev[inst.token]?.vwap || base;
        updated[inst.token] = {
          ...(prev[inst.token] || {}),
          token: inst.token,
          ltp: nextLtp,
          vwap,
          open: prev[inst.token]?.open || base,
          high: Math.max(prev[inst.token]?.high || nextLtp, nextLtp),
          low: Math.min(prev[inst.token]?.low || nextLtp, nextLtp),
          change: nextLtp - base,
          pctChange: deltaPct,
          totalBuyQty: 85000,
          totalSellQty: 40000,
          buySellImbalance: 36.0,
          timestamp: new Date().toLocaleTimeString(),
        };
      });
      return updated;
    });
  };

  const clearPaperOrders = async () => {
    if (!window.confirm('Clear all Paper Trading orders and reset positions?')) return;
    await fetch(`${API_BASE}/api/orders/paper`, { method: 'DELETE' });
    peakPriceByTokenRef.current = {};
    setOrders([]);
  };

  const toggleAlgoToken = (token) => {
    setAlgoConfig(prev => {
      const exists = prev.selectedTokens.includes(token);
      return {
        ...prev,
        selectedTokens: exists
          ? prev.selectedTokens.filter(t => t !== token)
          : [...prev.selectedTokens, token],
      };
    });
  };

  const visibleInstruments = useMemo(
    () => instruments.slice(0, visibleCount),
    [instruments, visibleCount]
  );

  const renderSearchAutocomplete = (placeholderText) => (
    <div style={{ position: 'relative', marginBottom: 14 }}>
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
          placeholder={placeholderText}
          style={{ width: '100%', padding: 9, borderRadius: 6, border: '1px solid #bbb', boxSizing: 'border-box' }}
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
                <span style={{ color: alreadyAdded ? '#1d4ed8' : '#0f766e', fontWeight: 600, fontSize: 12 }}>
                  {tab === 'trade'
                    ? `Select for Trade (${item.token})`
                    : alreadyAdded
                    ? '✓ In List'
                    : `+ Add & Subscribe (${item.token})`}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const tabs = [
    { id: 'home', label: 'Home' },
    { id: 'watchlist', label: 'Watchlist' },
    { id: 'trade', label: 'Trade' },
    { id: 'positions', label: `Positions (${openPositions.length})` },
    { id: 'strategy', label: algoEnabled ? 'Auto Strategy 🟢' : 'Auto Strategy' },
    { id: 'history', label: 'History' },
  ];

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: '0 auto', fontFamily: 'sans-serif', textAlign: 'left' }}>
      <h1 style={{ marginTop: 0 }}>StockVelo Trading System</h1>

      {/* Feed Controls, Product Type & Paper/Live Switch */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 15 }}>
        <button onClick={startMarketFeed} disabled={isLive} style={{ cursor: 'pointer' }}>
          Start Live Feed
        </button>
        <button onClick={stopMarketFeed} disabled={!isLive} style={{ cursor: 'pointer' }}>
          Stop Live Feed
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <strong>Product:</strong>
          <button
            onClick={() => setProductType('DELIVERY')}
            style={{
              background: productType === 'DELIVERY' ? '#1d4ed8' : '#e5e7eb',
              color: productType === 'DELIVERY' ? '#fff' : '#111',
              border: 'none', padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontWeight: 600,
            }}
          >
            DELIVERY
          </button>
          <button
            onClick={() => setProductType('INTRADAY')}
            style={{
              background: productType === 'INTRADAY' ? '#7c3aed' : '#e5e7eb',
              color: productType === 'INTRADAY' ? '#fff' : '#111',
              border: 'none', padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontWeight: 600,
            }}
          >
            INTRADAY
          </button>

          <strong style={{ marginLeft: 6 }}>Mode:</strong>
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

      {/* Navigation Tabs */}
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
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <span>
            {isLive
              ? `🟡 Live Stream (${marketConnected ? 'Connected' : 'Connecting...'})`
              : '🟢 Simulated / Cached Snapshot'}
          </span>

          <div style={{ display: 'flex', gap: 16 }}>
            <span>
              Holdings: <strong>₹{totalHoldingsCurrent.toFixed(2)}</strong>
            </span>
            <strong>
              Total {tradingMode} P&L:{' '}
              <span style={{ color: totalPnL >= 0 ? '#0f766e' : '#c62828' }}>
                {totalPnL >= 0 ? '+' : ''}₹{totalPnL.toFixed(2)}
              </span>
            </strong>
          </div>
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
              fontSize: 13,
            }}
          >
            <strong>Active {tradingMode} Positions ({openPositions.length}):</strong>
            {openPositions.map(pos => (
              <span key={pos.token} style={{ marginLeft: 10 }}>
                {pos.symbol}: <strong>{pos.netQty} qty</strong> @ ₹{pos.avgPrice.toFixed(2)} (
                <span style={{ color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828', fontWeight: 600 }}>
                  {pos.unrealizedPnL >= 0 ? '+' : ''}₹{pos.unrealizedPnL.toFixed(2)}
                </span>)
              </span>
            ))}
          </div>
        )}

        {/* Global NSE Scrip Master Autocomplete Search Bar (Home & Watchlist) */}
        {(tab === 'home' || tab === 'watchlist') &&
          renderSearchAutocomplete('🔍 Type to autocomplete NSE stocks (e.g., WIPRO, ZOMATO, TATAPOWER, BAJFINANCE)...')}

        {/* 1. HOME TAB */}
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
                maxHeight: 460,
                overflowY: 'auto',
                background: '#fff',
                border: '1px solid #ddd',
                borderRadius: 6,
                padding: '4px 14px',
              }}
            >
              {visibleInstruments.map(inst => {
                const tick = liveTicks[inst.token];
                const price = getStockPrice(inst.token);
                const change = tick?.change ?? 0;
                const pctChange = tick?.pctChange ?? 0;
                const isPos = change >= 0;

                const openVal = tick?.open ?? price;
                const highVal = tick?.high ?? price;
                const lowVal = tick?.low ?? price;
                const vwapVal = tick?.vwap ?? price;
                const volVal = tick?.volume ?? 0;

                const buyQty = tick?.totalBuyQty ?? 0;
                const sellQty = tick?.totalSellQty ?? 0;
                const totalBook = buyQty + sellQty;
                const buyPct = totalBook > 0 ? (buyQty / totalBook) * 100 : 50;

                return (
                  <div
                    key={inst.token}
                    style={{
                      padding: '12px 0',
                      borderBottom: '1px solid #eee',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'nowrap',
                        gap: 12,
                      }}
                    >
                      <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        <strong>{inst.symbol}</strong> ({inst.token}):{' '}
                        <span style={{ fontWeight: 700, fontSize: 15 }}>₹{price.toFixed(2)}</span>
                        <span style={{ marginLeft: 8, color: isPos ? '#0f766e' : '#c62828', fontWeight: 600, fontSize: 13 }}>
                          {isPos ? '+' : ''}{change.toFixed(2)} ({isPos ? '+' : ''}{pctChange.toFixed(2)}%)
                        </span>
                      </div>

                      {inst.tradable ? (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          <button
                            disabled={submitting}
                            onClick={() => executeOrder({ token: inst.token, side: 'BUY', quantity: 1 })}
                            style={{ cursor: 'pointer', whiteSpace: 'nowrap', padding: '4px 10px' }}
                          >
                            Buy 1
                          </button>
                          <button
                            disabled={submitting}
                            onClick={() => executeOrder({ token: inst.token, side: 'SELL', quantity: 1 })}
                            style={{ cursor: 'pointer', whiteSpace: 'nowrap', padding: '4px 10px' }}
                          >
                            Sell 1
                          </button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: '#888', whiteSpace: 'nowrap', flexShrink: 0 }}>
                          Index Only
                        </span>
                      )}
                    </div>

                    <div style={{ marginTop: 6, fontSize: 12, color: '#555' }}>
                      O: ₹{openVal.toFixed(2)} | H: ₹{highVal.toFixed(2)} | L: ₹{lowVal.toFixed(2)} |{' '}
                      VWAP: ₹{vwapVal.toFixed(2)} | Vol: {volVal.toLocaleString('en-IN')}
                      {tick?.timestamp ? ` | Updated: ${tick.timestamp}` : ''}
                    </div>

                    {inst.tradable && (
                      <div style={{ marginTop: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
                          <span style={{ color: '#0f766e', fontWeight: 600 }}>
                            Buy: {buyQty.toLocaleString('en-IN')} ({buyPct.toFixed(1)}%)
                          </span>
                          <span style={{ color: '#666' }}>
                            Imbalance: {(tick?.buySellImbalance ?? 0) > 0 ? '+' : ''}{(tick?.buySellImbalance ?? 0).toFixed(1)}%
                          </span>
                          <span style={{ color: '#c62828', fontWeight: 600 }}>
                            Sell: {sellQty.toLocaleString('en-IN')} ({(100 - buyPct).toFixed(1)}%)
                          </span>
                        </div>
                        <div style={{ height: 6, width: '100%', background: '#c62828', borderRadius: 3, overflow: 'hidden' }}>
                          <div
                            style={{
                              height: '100%',
                              width: `${buyPct}%`,
                              background: '#0f766e',
                              transition: 'width 0.3s ease',
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              <div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 12 }}>
                {isLoadingMore
                  ? '⏳ Loading more instruments...'
                  : visibleCount < instruments.length
                  ? '↓ Scroll down to load more instruments'
                  : `✓ All ${instruments.length} instruments loaded`}
              </div>
            </div>
          </div>
        )}

        {/* 2. WATCHLIST TAB */}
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
                <div key={inst.token} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px solid #eee' }}>
                  <span>
                    <strong>{inst.symbol}</strong> ({inst.name}) — Token: {inst.token} — ₹{getStockPrice(inst.token).toFixed(2)}
                  </span>
                  <button onClick={() => removeInstrument(inst.token)} style={{ cursor: 'pointer' }}>Unsubscribe</button>
                </div>
              ))}

              <div ref={sentinelRef} style={{ padding: 10, textAlign: 'center', color: '#666', fontSize: 12 }}>
                {isLoadingMore
                  ? '⏳ Loading more...'
                  : visibleCount < instruments.length
                  ? '↓ Scroll down to load more'
                  : '✓ End of watchlist'}
              </div>
            </div>
          </div>
        )}

        {/* 3. TRADE TAB WITH AUTOCOMPLETE SEARCH */}
        {tab === 'trade' && (
          <div>
            <h3 style={{ marginTop: 0 }}>{tradingMode} Order Ticket ({productType})</h3>

            {renderSearchAutocomplete('🔍 Search & select any NSE stock to trade (e.g., WIPRO, ZOMATO, TATAPOWER, BAJFINANCE)...')}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
              <select
                value={selectedToken}
                onChange={e => setSelectedToken(e.target.value)}
                style={{ padding: 6 }}
              >
                {instruments.filter(i => i.tradable).map(i => (
                  <option key={i.token} value={i.token}>
                    {i.symbol} (₹{getStockPrice(i.token).toFixed(2)})
                  </option>
                ))}
              </select>

              <select value={orderType} onChange={e => setOrderType(e.target.value)} style={{ padding: 6 }}>
                <option value="MARKET">MARKET</option>
                <option value="LIMIT">LIMIT</option>
              </select>

              <select value={productType} onChange={e => setProductType(e.target.value)} style={{ padding: 6 }}>
                <option value="DELIVERY">DELIVERY</option>
                <option value="INTRADAY">INTRADAY</option>
              </select>

              <input
                type="number"
                min="1"
                value={tradeQty}
                onChange={e => setTradeQty(Number(e.target.value))}
                placeholder="Qty"
                style={{ width: 70, padding: 6 }}
              />

              {orderType === 'LIMIT' && (
                <input
                  type="number"
                  step="0.05"
                  value={limitPrice}
                  onChange={e => setLimitPrice(e.target.value)}
                  placeholder="Limit Price"
                  style={{ width: 100, padding: 6 }}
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
                style={{ background: '#0f766e', color: '#fff', border: 'none', padding: '7px 14px', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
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
                style={{ background: '#c62828', color: '#fff', border: 'none', padding: '7px 14px', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
              >
                Sell ({tradingMode})
              </button>
            </div>
          </div>
        )}

        {/* 4. POSITIONS TAB */}
        {tab === 'positions' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{tradingMode} Positions ({openPositions.length} Open)</h3>
              {openPositions.length > 0 && (
                <button
                  disabled={submitting}
                  onClick={() => squareOffAll(false)}
                  style={{ background: '#c62828', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: 4, cursor: 'pointer' }}
                >
                  Square Off All
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 16 }}>
              <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                <div style={{ fontSize: 12, color: '#666' }}>Holdings Value</div>
                <strong style={{ fontSize: 16 }}>₹{totalHoldingsCurrent.toFixed(2)}</strong>
              </div>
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
              <p>No {tradingMode} positions yet. Place a Buy or Sell order or enable Auto Strategy.</p>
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
                          Value: ₹{pos.currentValue.toFixed(2)} |{' '}
                          Unrealized: <strong style={{ color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828' }}>
                            {pos.unrealizedPnL >= 0 ? '+' : ''}₹{pos.unrealizedPnL.toFixed(2)} ({pos.gainPct >= 0 ? '+' : ''}{pos.gainPct.toFixed(2)}%)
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

        {/* 5. AUTOMATED STRATEGY TAB */}
        {tab === 'strategy' && (
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div>
                <h3 style={{ margin: 0 }}>Automated Profit-Target & Trailing-Stop Strategy</h3>
                <small style={{ color: '#555' }}>
                  Executes automatically on live ticks in <strong>{tradingMode}</strong> ({productType}) mode.
                </small>
              </div>

              <button
                onClick={() => {
                  const next = !algoEnabled;
                  setAlgoEnabled(next);
                  appendAlgoLog(
                    next
                      ? `🚀 Auto Strategy STARTED (${tradingMode} / ${productType}) monitoring ${algoConfig.selectedTokens.length} stocks`
                      : '🛑 Auto Strategy STOPPED',
                    'INFO'
                  );
                }}
                style={{
                  background: algoEnabled ? '#c62828' : '#0f766e',
                  color: '#fff',
                  border: 'none',
                  padding: '8px 16px',
                  borderRadius: 6,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {algoEnabled ? 'Stop Auto Strategy' : 'Start Auto Strategy'}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12, padding: 14, background: '#fff', borderRadius: 6, border: '1px solid #ddd', marginBottom: 16 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Entry Trigger Rule</label>
                <select
                  value={algoConfig.entryRule}
                  onChange={e => setAlgoConfig(p => ({ ...p, entryRule: e.target.value }))}
                  style={{ width: '100%', padding: 6 }}
                >
                  <option value="VWAP_BREAKOUT">VWAP Momentum Breakout (+%)</option>
                  <option value="DIP_BUY">VWAP Mean-Reversion Dip (-%)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>VWAP Entry Threshold (%)</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.05"
                  value={algoConfig.entryThresholdPct}
                  onChange={e => setAlgoConfig(p => ({ ...p, entryThresholdPct: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Min Buy Order Imbalance (%)</label>
                <input
                  type="number"
                  step="1"
                  value={algoConfig.minBuyImbalancePct}
                  onChange={e => setAlgoConfig(p => ({ ...p, minBuyImbalancePct: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: '#0f766e' }}>
                  Take-Profit Target (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={algoConfig.targetProfitPct}
                  onChange={e => setAlgoConfig(p => ({ ...p, targetProfitPct: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: '#0f766e' }}>
                  Trailing Profit Stop (%)
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="0.05"
                  value={algoConfig.trailingStopPct}
                  onChange={e => setAlgoConfig(p => ({ ...p, trailingStopPct: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: '#c62828' }}>
                  Hard Stop-Loss (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={algoConfig.hardStopLossPct}
                  onChange={e => setAlgoConfig(p => ({ ...p, hardStopLossPct: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Max Capital / Stock (₹)</label>
                <input
                  type="number"
                  step="1000"
                  min="500"
                  value={algoConfig.maxCapitalPerTrade}
                  onChange={e => setAlgoConfig(p => ({ ...p, maxCapitalPerTrade: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4, color: '#0f766e' }}>
                  Portfolio Profit Lock (₹)
                </label>
                <input
                  type="number"
                  step="250"
                  min="0"
                  value={algoConfig.portfolioProfitLock}
                  onChange={e => setAlgoConfig(p => ({ ...p, portfolioProfitLock: Number(e.target.value) }))}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>
            </div>

            <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd', marginBottom: 16 }}>
              <strong style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
                Stocks Monitored by Strategy ({algoConfig.selectedTokens.length} selected):
              </strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {instruments.filter(i => i.tradable).map(inst => {
                  const active = algoConfig.selectedTokens.includes(inst.token);
                  return (
                    <button
                      key={inst.token}
                      type="button"
                      onClick={() => toggleAlgoToken(inst.token)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 4,
                        border: active ? '1px solid #0f766e' : '1px solid #ccc',
                        background: active ? '#d1fae5' : '#f9fafb',
                        color: active ? '#065f46' : '#333',
                        fontWeight: active ? 600 : 400,
                        cursor: 'pointer',
                        fontSize: 12,
                      }}
                    >
                      {active ? '✓ ' : '+ '}{inst.symbol}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ padding: 12, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <strong>Strategy Execution Log ({algoLogs.length})</strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => simulateAlgoTickPulse(0.6)} style={{ fontSize: 12, cursor: 'pointer' }}>
                    Test +0.6% Tick
                  </button>
                  <button type="button" onClick={() => simulateAlgoTickPulse(1.8)} style={{ fontSize: 12, cursor: 'pointer' }}>
                    Test +1.8% Tick
                  </button>
                  <button type="button" onClick={() => setAlgoLogs([])} style={{ fontSize: 12, cursor: 'pointer' }}>
                    Clear Log
                  </button>
                </div>
              </div>

              {algoLogs.length === 0 ? (
                <p style={{ fontSize: 13, color: '#666', margin: 0 }}>
                  Click <strong>Start Auto Strategy</strong> above. During live NSE market hours, incoming ticks will trigger buys and profit-target sells automatically.
                </p>
              ) : (
                <div style={{ maxHeight: 220, overflowY: 'auto', fontSize: 13 }}>
                  {algoLogs.map(log => (
                    <div
                      key={log.id}
                      style={{
                        padding: '6px 8px',
                        borderBottom: '1px solid #eee',
                        color: log.type === 'BUY' ? '#0f766e' : log.type === 'SELL' ? '#b45309' : log.type === 'ERROR' ? '#c62828' : '#333',
                        fontWeight: log.type === 'BUY' || log.type === 'SELL' ? 600 : 400,
                      }}
                    >
                      [{log.time}] {log.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6. HISTORY TAB */}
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
