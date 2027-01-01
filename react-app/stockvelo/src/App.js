import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import './App.css';
import { computeIndicators, evaluateStrategySignal, scoreTradeSetup } from './strategyEngine';
import { loadAiBrain, fetchCloudAiBrain, resetAiBrain, selectOptimalRegime, getAdaptedConfig, recordTradeOutcome, scoreMarketCondition } from './aiStrategyBrain';
import StrategyTab from './StrategyTab';
import QueueTab from './QueueTab';
import AiChatTab from './AiChatTab';
import { HomeTab, WatchlistTab, TradeTab, PositionsTab, BackupTab, HistoryTab } from './MarketTabs';

const h = React.createElement;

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

import { API_BASE, WS_BASE } from './config';
const PAGE_SIZE = 6;

function useWebSocket(url, isLive, onTick) {
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState('');
  const wsRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const pingIntervalRef = useRef(null);

  useEffect(() => {
    if (!isLive) {
      wsRef.current?.close();
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      setIsConnected(false);
      return;
    }

    let mounted = true;

    const connectWs = () => {
      fetch(API_BASE + '/api/market-feed/status')
        .then((res) => res.json())
        .then((data) => {
          if (!mounted) return;
          if (data.success && data.status === 'running') {
            const socket = new WebSocket(url);
            wsRef.current = socket;

            socket.onopen = () => {
              if (!mounted) return;
              setIsConnected(true);
              setError('');
              if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
              pingIntervalRef.current = setInterval(() => {
                if (socket.readyState === WebSocket.OPEN) {
                  try { socket.send(JSON.stringify({ type: 'ping' })); } catch (e) { console.error(e); }
                }
              }, 25000);
            };

            socket.onmessage = (e) => {
              try {
                const parsed = JSON.parse(e.data);
                if (parsed && parsed.type === 'pong') return;
                onTick(parsed);
              } catch (err) { console.error(err); }
            };

            socket.onerror = () => {
              if (!mounted) return;
              setIsConnected(false);
              setError('WebSocket error');
            };

            socket.onclose = () => {
              if (!mounted) return;
              setIsConnected(false);
              if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
              // Auto-reconnect on idle/drop when isLive is true
              if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
              reconnectTimeoutRef.current = setTimeout(() => {
                if (mounted && isLive) {
                  connectWs();
                }
              }, 3000);
            };
          } else {
            setError('Market feed is not running on server');
            if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = setTimeout(() => {
              if (mounted && isLive) connectWs();
            }, 5000);
          }
        })
        .catch(() => {
          if (!mounted) return;
          setError('Cannot reach backend server');
          if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
          reconnectTimeoutRef.current = setTimeout(() => {
            if (mounted && isLive) connectWs();
          }, 5000);
        });
    };

    connectWs();

    return () => {
      mounted = false;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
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
  const [orders, setOrders] = useState(new Array());
  const [isLive, setIsLive] = useState(false);
  const [liveTicks, setLiveTicks] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [liveFunds, setLiveFunds] = useState(null);
  const [angelAuthToken, setAngelAuthToken] = useState(() => sessionStorage.getItem("sv_angel_auth_token") || "");
  const [angelClientId, setAngelClientId] = useState(() => sessionStorage.getItem("sv_angel_client_id") || "");
  const [showAngelLoginModal, setShowAngelLoginModal] = useState(false);
  const [loginForm, setLoginForm] = useState({ clientId: "", mpin: "", otp: "" });
  const [loginBusy, setLoginBusy] = useState(false);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const scrollContainerRef = useRef(null);
  const sentinelRef = useRef(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(new Array());
  const [searching, setSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  const [selectedToken, setSelectedToken] = useState('3045');
  const [tradeQty, setTradeQty] = useState(1);
  const [orderType, setOrderType] = useState('MARKET');
  const [limitPrice, setLimitPrice] = useState('');

  const [algoEnabled, setAlgoEnabled] = useState(false);
  const [premarketBrief, setPremarketBrief] = useState(() => { try { return JSON.parse(sessionStorage.getItem('sv_premarket_brief') || 'null'); } catch { return null; } });
  const [autoScanEnabled, setAutoScanEnabled] = useState(true);
  const [strategyType, setStrategyType] = useState(() => localStorage.getItem('sv_strategy_type') || 'AI_AUTO_ADAPTIVE');
  const [marketSector, setMarketSector] = useState('MULTI_ASSET');
  const [algoConfig, setAlgoConfig] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("sv_algo_config") || "null");
      return saved ? { ...{
    rsiBuyThreshold: 55, rsiOversold: 30, adxTrendMin: 22, adxSidewaysMax: 20,
    minVolSpike: 1.5, minBuyImbalancePct: 5, atrMultiplier: 1.5,
    targetProfitPct: 1.5, hardStopLossPct: 1.0, maxCapitalPerTrade: 15000,
    portfolioProfitLock: 2500, allowShortSell: true, fnoShortOnly: true, fnoShortOnly: true, maxOpenPositions: 5, maxTotalCapital: 75000, selectedTokens: ['3045', '2885', '11536', '1594'],
    trendMinPctChange: 0.5, trendTargetPct: 1.0, trendTrailPct: 0.8, trendReEntryPct: 0.3, trendMaxPyramid: 1,
    maxDailyTrades: 20, maxConsecutiveLosses: 3,
    minWarmupBars: 15,
  }, ...saved } : {
    rsiBuyThreshold: 55, rsiOversold: 30, adxTrendMin: 22, adxSidewaysMax: 20,
    minVolSpike: 1.5, minBuyImbalancePct: 5, atrMultiplier: 1.5,
    targetProfitPct: 1.5, hardStopLossPct: 1.0, maxCapitalPerTrade: 15000,
    portfolioProfitLock: 2500, allowShortSell: true, maxOpenPositions: 5, maxTotalCapital: 75000, selectedTokens: ['3045', '2885', '11536', '1594'],
    trendMinPctChange: 0.5, trendTargetPct: 1.0, trendTrailPct: 0.8, trendReEntryPct: 0.3, trendMaxPyramid: 1,
  };
    } catch {
      return {
    rsiBuyThreshold: 55, rsiOversold: 30, adxTrendMin: 22, adxSidewaysMax: 20,
    minVolSpike: 1.5, minBuyImbalancePct: 5, atrMultiplier: 1.5,
    targetProfitPct: 1.5, hardStopLossPct: 1.0, maxCapitalPerTrade: 15000,
    portfolioProfitLock: 2500, allowShortSell: true, maxOpenPositions: 5, maxTotalCapital: 75000, selectedTokens: ['3045', '2885', '11536', '1594'],
    trendMinPctChange: 0.5, trendTargetPct: 1.0, trendTrailPct: 0.8, trendReEntryPct: 0.3, trendMaxPyramid: 1,
  };
    }
  });
  const [algoLogs, setAlgoLogs] = useState(new Array());
  const [aiBrain, setAiBrain] = useState(() => loadAiBrain());
  const activeRegimeByTokenRef = useRef({});

  const priceHistoryRef = useRef({});
  const peakPriceByTokenRef = useRef({});
  const cooldownUntilRef = useRef({});
  const inFlightTokensRef = useRef(new Set());
  const exitLockUntilRef = useRef({});
  const entryLockUntilRef = useRef({}); const eodSquareOffLockRef = useRef(0); const top5StreakRef = useRef({});
  const stoppedOutTodayRef = useRef(new Set());
  const pendingEntriesRef = useRef([]);
  const closingLockRef = useRef({});
  const fnoSymbolsRef = useRef(new Set());
  useEffect(() => { fetch(API_BASE + "/api/fno-symbols").then((r) => r.json()).then((d) => { if (d?.success && Array.isArray(d.symbols)) fnoSymbolsRef.current = new Set(d.symbols.map((s) => String(s).toUpperCase())); }).catch(() => {}); }, []);
  const pendingAutoOrdersRef = useRef(new Map());
  const openPositionsRef = useRef([]);
  const ordersHydratedRef = useRef(false);
  const aiRegimeRef = useRef({ lastCall: 0, regime: null, confidence: 0 });
  const lastLogByToken = useRef({}); // token -> last logged skip message (dedup)
  const dailyTradeCountRef = useRef(0);
  const isRunningCycleRef = useRef(false);
  const consecutiveLossRef = useRef(0);
  const lastConsecutiveLossAtRef = useRef(0);
  const lastTradeDateRef = useRef("");

  // Only log a skip message for a token if the reason changed (prevents log spam)
  function logSkip(token, symbol, msg, type = 'INFO') {
    const key = String(token);
    const last = lastLogByToken.current[key];
    if (last === msg) return; // same reason already logged — skip
    lastLogByToken.current[key] = msg;
    appendAlgoLog((symbol ? symbol + ' ' : '') + msg, type);
  }

  const instrumentByToken = useMemo(() => new Map(instruments.map((i) => [i.token, i])), [instruments]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, [tab]);

  useEffect(() => {
    if (tab !== 'home' && tab !== 'watchlist') return;
    const container = scrollContainerRef.current;
    const sentinel = sentinelRef.current;
    if (!container || !sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && visibleCount < instruments.length && !isLoadingMore) {
        setIsLoadingMore(true);
        setTimeout(() => { setVisibleCount((p) => Math.min(p + PAGE_SIZE, instruments.length)); setIsLoadingMore(false); }, 150);
      }
    }, { root: container, threshold: 0.1 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab, visibleCount, instruments.length, isLoadingMore]);

  const fetchOrders = useCallback(async (mode) => {
    try {
      const res = await fetch(API_BASE + '/api/orders?mode=' + mode);
      clearTimeout(ordTid); clearTimeout(ordTid); const data = await res.json();
      if (data.success) setOrders(data.orders);
    } catch (err) { console.error(err); }
  }, new Array());

  useEffect(() => {
    let active = true;
    const loadWithRetry = async () => {
      try {
        const res = await fetch(API_BASE + '/api/orders?mode=' + tradingMode);
        const data = await res.json();
        if (active && data.success && Array.isArray(data.orders)) {
          setOrders(data.orders);
          return;
        }
      } catch {}
      if (active) setTimeout(loadWithRetry, 2500);
    };
    loadWithRetry();
    return () => { active = false; };
  }, [tradingMode]);

  
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authToken = params.get("auth_token");
    const feedToken = params.get("feed_token");
    const refreshToken = params.get("refresh_token");
    if (authToken) {
      sessionStorage.setItem("sv_angel_auth_token", authToken);
      if (feedToken) sessionStorage.setItem("sv_angel_feed_token", feedToken);
      setAngelAuthToken(authToken);
      try {
        const claims = JSON.parse(atob(authToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        const extractedId = String(claims.sub || claims.clientcode || "").toUpperCase();
        if (extractedId) {
          sessionStorage.setItem("sv_angel_client_id", extractedId);
          setAngelClientId(extractedId);
        }
      } catch {}
      window.history.replaceState({}, document.title, window.location.pathname);

      fetch(API_BASE + "/api/auth/angel/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ authToken, feedToken, refreshToken }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d.success && d.funds) {
            setLiveFunds(d.funds);
            setTradingMode("LIVE");
          }
        })
        .catch(console.error);
    }
  }, new Array());

  const startAngelOAuthLogin = async () => {
    try {
      const res = await fetch(API_BASE + "/api/auth/angel/login-url");
      const data = await res.json();
      if (data.success && data.loginUrl) {
        window.location.href = data.loginUrl;
      } else {
        alert(data.message || "Unable to initialize Angel One OAuth login");
      }
    } catch (err) {
      alert("Backend unreachable: " + (err?.message || String(err)));
    }
  };

  const logoutAngelOAuth = () => {
    sessionStorage.removeItem("sv_angel_auth_token");
    sessionStorage.removeItem("sv_angel_feed_token");
    setAngelAuthToken("");
    setLiveFunds(null);
    fetch(API_BASE + "/api/auth/angel/logout", { method: "POST" }).catch(console.error);
  };

  
  const submitAngelDirectLogin = async (e) => {
    if (e) e.preventDefault();
    setLoginBusy(true);
    try {
      const res = await fetch(API_BASE + "/api/auth/angel/direct-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: loginForm.clientId,
          password: loginForm.mpin,
          totp: loginForm.otp,
        }),
      });
      const data = await res.json();
      if (!data.success) {
        alert(data.message || "Angel One login failed");
        return;
      }
      sessionStorage.setItem("sv_angel_auth_token", data.authToken);
      sessionStorage.setItem("sv_angel_client_id", data.clientId);
      setAngelAuthToken(data.authToken);
      setAngelClientId(data.clientId);
      if (data.funds) setLiveFunds(data.funds);
      setLoginForm({ clientId: "", mpin: "", otp: "" });
      setShowAngelLoginModal(false);
    } catch (err) {
      alert("Login error: " + (err?.message || String(err)));
    } finally {
      setLoginBusy(false);
    }
  };

  const fetchLiveFunds = useCallback(async () => {
    try {
      const res = await fetch(API_BASE + "/api/live/funds", { headers: angelAuthToken ? { "x-angel-token": angelAuthToken } : {} });
      const data = await res.json();
      if (data.success && data.funds) setLiveFunds(data.funds);
    } catch (err) {
      console.error("Live funds fetch error:", (err?.message || String(err)));
    }
  }, [angelAuthToken]);

  useEffect(() => {
    if (tradingMode === "LIVE") fetchLiveFunds();
  }, [tradingMode, fetchLiveFunds]);

  useEffect(() => { fetchCloudAiBrain().then((cloud) => { if (cloud) setAiBrain(cloud); }); }, new Array());

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) { setSearchResults(new Array()); setSearching(false); return; }
    const uq = q.toUpperCase();
    const localMatches = (instruments || [])
      .filter((x) => String(x.symbol || "").toUpperCase().includes(uq) || String(x.name || "").toUpperCase().includes(uq))
      .slice(0, 20);
    if (localMatches.length > 0) {
      setSearchResults(localMatches);
      setShowDropdown(true);
    }
    const ac = new AbortController();
    const tid = setTimeout(() => ac.abort(), 2500);
    const timer = setTimeout(() => {
      setSearching(localMatches.length === 0);
      fetch(API_BASE + '/api/instruments/search?sector=ALL&q=' + encodeURIComponent(q), { signal: ac.signal })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && Array.isArray(data.results)) {
            const seen = new Set(data.results.map((r) => String(r.token)));
            const merged = [...data.results, ...localMatches.filter((m) => !seen.has(String(m.token)))].slice(0, 30);
            setSearchResults(merged);
            setShowDropdown(true);
          }
        })
        .catch(() => {})
        .finally(() => { clearTimeout(tid); setSearching(false); });
    }, 100);
    return () => { clearTimeout(timer); clearTimeout(tid); ac.abort(); setSearching(false); };
  }, [searchQuery, instruments]);

    useEffect(() => {
    try { localStorage.setItem("sv_strategy_type", strategyType); } catch {}
  }, [strategyType]);
  useEffect(() => {
    try { localStorage.setItem("sv_algo_config", JSON.stringify(algoConfig)); } catch {}
  }, [algoConfig]);

  
  const handleTick = useCallback((data) => {
    const token = String(data.token).trim();
    const hist = priceHistoryRef.current[token] || new Array();
    if (hist[hist.length - 1] !== data.ltp) { priceHistoryRef.current[token] = [...hist.slice(-59), data.ltp]; }
    setLiveTicks((prev) => ({ ...prev, [token]: { ...data, timestamp: new Date().toLocaleTimeString() } }));
  }, new Array());

  const { isConnected: marketConnected, error: wsError } = useWebSocket(WS_BASE + '/api/market-feed/wsocket', isLive, handleTick);

  const syncWatchlistWithBackend = (updated) => {
    if (!Array.isArray(updated) || updated.length === 0) return;
    fetch(API_BASE + '/api/market-feed/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(angelAuthToken ? { 'x-angel-token': angelAuthToken } : {}), ...(angelProfile?.clientId || angelClientId ? { 'x-client-id': angelProfile?.clientId || angelClientId } : {}) },
      body: JSON.stringify({ tokens: Array.from(new Set([...updated.map((i) => String(i.token)), ...(openPositions || []).map((p) => String(p.token))])) }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.quotes)) {
          const ts = new Date().toLocaleTimeString();
          setLiveTicks((prev) => {
            const next = { ...prev };
            d.quotes.forEach((q) => {
              if (q && q.ltp > 0) next[String(q.token).trim()] = { ...q, timestamp: ts };
            });
            return next;
          });
        }
      })
      .catch(console.error);
  };

  const addSearchedInstrument = (item) => {
    if (!item) return;
    const existingItem = instrumentByToken.get(item.token);
    const pinnedItem = existingItem || { token: item.token, symbol: item.symbol, tradingSymbol: item.tradingSymbol, name: item.name, fallbackPrice: 0, tradable: item.tradable !== false };
    const updated = [pinnedItem, ...instruments.filter((i) => String(i.token) !== String(item.token))];
    setInstruments(updated);
    if (!existingItem) syncWatchlistWithBackend(updated);
    if (scrollContainerRef?.current) scrollContainerRef.current.scrollTop = 0;
    if (item.tradable !== false) setSelectedToken(item.token);
    setSearchQuery(''); setSearchResults(new Array()); setShowDropdown(false);
  };

  const removeInstrument = (token) => {
    const updated = instruments.filter((i) => i.token !== token);
    setInstruments(updated);
    syncWatchlistWithBackend(updated);
  };

  const startMarketFeed = () => {
    fetch(API_BASE + '/api/market-feed/start').then((r) => r.json()).then((d) => {
      if (d.success) { setIsLive(true); syncWatchlistWithBackend(instruments); }
      else alert('Start Feed Error: ' + d.message);
    }).catch(console.error);
  };

  const stopMarketFeed = () => {
    fetch(API_BASE + '/api/market-feed/stop').then((r) => r.json()).then((d) => { if (d.success) setIsLive(false); }).catch(console.error);
  };

  const lastOrderPriceByToken = useMemo(() => {
    const map = new Map();
    orders.forEach((o) => { if (!map.has(o.token) && o.executionPrice > 0) map.set(o.token, o.executionPrice); });
    return map;
  }, [orders]);

  const getStockPrice = useCallback((token) => {
    if (liveTicks[token]?.ltp > 0) return liveTicks[token].ltp;
    const fb = instrumentByToken.get(token)?.fallbackPrice;
    return fb > 0 ? fb : lastOrderPriceByToken.get(token) ?? 0;
  }, [liveTicks, instrumentByToken, lastOrderPriceByToken]);

  const appendAlgoLog = useCallback((message, type = 'INFO') => {
    if (String(message || "").includes("AI Confirm:") || String(message || "").startsWith("AI Signal Confirm:")) { try { const sym = (String(message).split("AI Signal Confirm:")[1] || String(message).split("AI Confirm:")[1])?.trim().split(/\s+/)[0]; if (sym) { const mKey = "stockvelo_last_ai_reason_v1"; const map = JSON.parse(localStorage.getItem(mKey) || "{}"); map[sym] = String(message).replace("AI Signal Confirm: " + sym + " ", ""); localStorage.setItem(mKey, JSON.stringify(map)); } } catch {} try { const k = "stockvelo_ai_audit_logs_v1"; const ex = JSON.parse(localStorage.getItem(k) || "[]"); localStorage.setItem(k, JSON.stringify([{ id: String(Date.now()) + "_ai", time: new Date().toLocaleTimeString(), type: "INFO", category: "EXEC_AI", message: String(message) }, ...ex].slice(0, 500))); } catch {} }
    setAlgoLogs((prev) => [{ id: String(Date.now()) + '_' + String(Math.random()), time: new Date().toLocaleTimeString(), type, message }, ...prev.slice(0, 120)]);
  }, new Array());

  const executeOrder = useCallback(async ({ token, side, quantity = 1, type = 'MARKET', product = productType, price = 0, isAuto = false, symbol: argSymbol, tradingSymbol: argTradingSymbol, exchange: argExchange, buyQty: argBuyQty, sellQty: argSellQty }) => {
    const pendingKey = String(token) + "_" + product;
    const fallbackOrder = orders.find((o) => o.token === token);
    const inst = instrumentByToken.get(String(token)) || (argSymbol ? { token: String(token), symbol: argSymbol, tradingSymbol: argTradingSymbol || argSymbol, exchange: argExchange || "NSE", tradable: true } : null) || (fallbackOrder ? {
      token,
      symbol: fallbackOrder.symbol,
      tradingSymbol: fallbackOrder.tradingSymbol || (fallbackOrder.symbol + "-EQ"),
      tradable: true,
    } : null);
    if (!inst || !inst.tradable || String(token) === "99926000") { if (isAuto) appendAlgoLog("Order skipped (instrument not in catalog): token=" + token, "WARN"); else alert("Index instruments cannot be traded directly."); return false; }
if (tradingMode === 'LIVE' && !isAuto && !window.confirm('LIVE ORDER: ' + side + ' ' + quantity + ' ' + inst.tradingSymbol + '. Proceed?')) return false;
if (!isAuto) setSubmitting(true);
try {
const currentLtp = Number(price) > 0 ? Number(price) : getStockPrice(token);
const orderNotional = (type === 'LIMIT' ? Number(price) : currentLtp) * Number(quantity);
const curOpen = openPositionsRef.current || [];
const existingPos = curOpen.find((p) => String(p.token) === String(token) && p.productType === product) || curOpen.find((p) => String(p.token) === String(token)); if (existingPos && !isAuto) product = existingPos.productType || product;
const isClosingOrder = Boolean(existingPos && ((existingPos.netQty > 0 && side === 'SELL') || (existingPos.netQty < 0 && side === 'BUY')));
if (isClosingOrder) { const ck = String(token) + "_" + product; if (isAuto && Date.now() - (closingLockRef.current[ck] || 0) < 12000) return false; closingLockRef.current[ck] = Date.now(); quantity = Math.min(Number(quantity), Math.abs(Number(existingPos.netQty))); if (quantity <= 0) return false; }
      if (!isClosingOrder && algoConfig.fnoShortOnly !== false && side === "SELL" && String(inst.exchange || "NSE").toUpperCase() === "NSE" && fnoSymbolsRef.current.size > 0 && !fnoSymbolsRef.current.has(String(inst.symbol || "").toUpperCase())) { if (isAuto) { appendAlgoLog("F&O Short Guard: blocked non-F&O short on " + inst.symbol, "INFO"); return false; } if (!window.confirm("F&O Short Warning (" + tradingMode + "): " + inst.symbol + " is cash-only (not in NSE F&O — high circuit-lock/auction risk). Continue short anyway?")) return false; }
if (product === "DELIVERY" && side === "SELL" && !isClosingOrder) {
  if (isAuto) appendAlgoLog("Blocked invalid DELIVERY SHORT on " + inst.symbol + " (switch Product to INTRADAY for shorting)", "WARN");
  else alert("Short selling is not allowed in DELIVERY mode. Switch Product to INTRADAY.");
  return false;
}
if (isAuto && !isClosingOrder) {
  const d=new Date(new Date().toLocaleString("en-US",{timeZone:"Asia/Kolkata"}));const m=d.getHours()*60+d.getMinutes();const M=new Set(["GOLD","GOLDM","GOLDTEN","SILVER","SILVERM","SILVERMIC","COPPER","ZINC","LEAD","ALUMINIUM","CRUDEOIL","NATURALGAS"]);const dow=d.getDay();const isMcxSym=String(inst.exchange||"").toUpperCase()==="MCX"||M.has(String(inst.symbol||"").toUpperCase());if(dow===0||dow===6){appendAlgoLog("Market Hours Gate: weekend (Sat/Sun) market closed for "+inst.symbol,"WARN");return false;}if(!isMcxSym&&(m<555||m>=912)){appendAlgoLog("Market Hours Gate: blocked after-hours NSE order on "+inst.symbol,"WARN");return false;}if(isMcxSym&&(m<540||m>=1395)){appendAlgoLog("Market Hours Gate: MCX closed outside 9:00 AM - 11:15 PM IST for "+inst.symbol,"WARN");return false;}
  const pendingEntries = pendingEntriesRef.current;
  const activeCount = curOpen.length + pendingEntries.length;
  const activeCap = curOpen.reduce((s, p) => s + Math.max(p.investedValue || 0, p.currentValue || 0), 0) + pendingEntries.reduce((s, v) => s + v, 0);
  const existingStockCap = existingPos ? Math.max(existingPos.investedValue || 0, existingPos.currentValue || 0) : 0;
  if (activeCount >= Number(algoConfig.maxOpenPositions || 8)) {
    appendAlgoLog("Cap Gate: max open positions (" + activeCount + "/" + (algoConfig.maxOpenPositions || 8) + ") reached for " + inst.symbol, "WARN");
    return false;
  }
  if (existingStockCap + orderNotional > Number(algoConfig.maxCapitalPerTrade || 15000) * 1.15) {
    appendAlgoLog("Cap Gate: per-stock limit (₹" + Math.round(existingStockCap + orderNotional) + ") exceeded for " + inst.symbol, "WARN");
    return false;
  }
  if (activeCap + orderNotional > Number(algoConfig.maxTotalCapital || 100000)) {
    const heldList = curOpen.map((p) => p.symbol + ":" + p.netQty + "(₹" + Math.round(Math.max(p.investedValue || 0, p.currentValue || 0)) + ")").join(", ") || "none";
    appendAlgoLog("Cap Gate: total capital cap (₹" + Math.round(activeCap + orderNotional) + " > ₹" + algoConfig.maxTotalCapital + " | open: " + heldList + ") reached", "WARN");
    return false;
  }
  
}
const _liveT = (typeof liveTicksRef !== "undefined" && liveTicksRef?.current?.[String(token)]) || liveTicks[String(token)] || {};
  if (!isClosingOrder && (argBuyQty !== undefined || argSellQty !== undefined || _liveT.totalBuyQty !== undefined || _liveT.totalSellQty !== undefined)) {
    const _bQ = Number(argBuyQty ?? _liveT.totalBuyQty ?? 0);
    const _sQ = Number(argSellQty ?? _liveT.totalSellQty ?? 0);
    if (side === "SELL" && _bQ === 0 && _sQ > 0) {
      const msg = "Lower Circuit Locked: " + inst.symbol + " has 0 buyers on the bid (100% sell queue) — short-sell cannot fill at the floor.";
      if (isAuto) appendAlgoLog(msg, "WARN"); else alert(msg);
      return false;
    }
    if (side === "BUY" && _sQ === 0 && _bQ > 0) {
      const msg = "Upper Circuit Locked: " + inst.symbol + " has 0 sellers on the ask (100% buy queue) — buy order cannot fill at the ceiling.";
      if (isAuto) appendAlgoLog(msg, "WARN"); else alert(msg);
      return false;
    }
  }
  const ordAc = new AbortController(); const ordTid = setTimeout(() => ordAc.abort("Order request timed out after 30s"), 30000); const res = await fetch(API_BASE + '/api/orders', { signal: ordAc.signal,
method: 'POST',
headers: { 'Content-Type': 'application/json' },
body: JSON.stringify({ mode: tradingMode, symbol: inst.symbol, exchange: inst.exchange || "NSE", tradingSymbol: inst.tradingSymbol || inst.symbol, token: String(inst.token), side, orderType: type, productType: product, quantity: Number(quantity), price: type === 'LIMIT' ? Number(price) : currentLtp, maxCapitalPerTrade: Number(algoConfig.maxCapitalPerStock || algoConfig.maxCapitalPerTrade || 25000), maxTotalCapital: Number(algoConfig.maxTotalCapital || 150000), maxOpenPositions: Number(algoConfig.maxOpenPositions || 6) }),
});
const data = await res.json();
if (data.success) {
    setOrders((prev) => [data.order, ...prev]);
    if (typeof setPositions === "function") {
      setPositions((prev) => {
        const list = Array.isArray(prev) ? [...prev] : [];
        const idx = list.findIndex((p) => String(p.token) === String(token) && (p.productType || "INTRADAY") === product);
        const signedQty = side.toUpperCase() === "BUY" ? Number(quantity) : -Number(quantity);
        if (idx >= 0) {
          const nextQty = Number(list[idx].netQty || 0) + signedQty;
          if (nextQty === 0) list.splice(idx, 1);
          else list[idx] = { ...list[idx], netQty: nextQty };
        } else if (signedQty !== 0) {
          list.unshift({ token: String(token), symbol: inst.symbol, tradingSymbol: inst.tradingSymbol || inst.symbol, exchange: inst.exchange || "NSE", productType: product, netQty: signedQty, avgPrice: currentLtp, ltp: currentLtp });
        }
        return list;
      });
    }
    let _aiTag = "";
      if (isAuto && !isClosingOrder) {
        try {
          const _map = JSON.parse(localStorage.getItem("stockvelo_last_ai_reason_v1") || "{}");
          if (_map[inst.symbol]) _aiTag = " | AI: " + _map[inst.symbol];
        } catch {}
      }
      appendAlgoLog("EXECUTED " + side + " " + quantity + " " + inst.symbol + " @ ₹" + currentLtp.toFixed(2) + " (" + product + ")" + _aiTag, side);
    return true;
  }
if (isAuto) appendAlgoLog('Rejected ' + side + ' ' + inst.symbol + ': ' + data.message, 'ERROR');
else alert('Order Rejected: ' + data.message);
return false;
} catch (err) {
if (isAuto) appendAlgoLog('Error ' + side + ' ' + inst.symbol + ': ' + (err?.message || String(err)), 'ERROR');
else alert('Order Error: ' + (err?.message || String(err)));
return false;
} finally {  if (!isAuto) setSubmitting(false); }
}, [instrumentByToken, orders, algoConfig.maxCapitalPerTrade, algoConfig.maxOpenPositions, algoConfig.maxTotalCapital, algoConfig.fnoShortOnly, tradingMode, productType, getStockPrice, appendAlgoLog]);
  // ===== Transaction Charges Calculator (Angel One Equity - matches backend) =====
// Delivery: STT 0.10% both sides, Brokerage ₹0, Stamp Duty 0.015% buy only
// Intraday: STT 0.025% sell only, Brokerage min(₹20, 0.03%), Stamp Duty 0.003% buy only
function calculateTransactionCharges(side, quantity, price, productType = 'DELIVERY') {
  const orderValue = quantity * price;
  const isDelivery = String(productType || 'DELIVERY').toUpperCase() === 'DELIVERY';
  const isBuy = String(side || 'BUY').toUpperCase() === 'BUY';

  // Brokerage: ₹0 on Equity Delivery; Intraday min(₹20, 0.03%)
  let brokerage = 0;
  if (!isDelivery) {
    brokerage = Math.min(20, orderValue * 0.0003);
  }

  // STT: Delivery 0.10% both sides; Intraday 0.025% sell only
  let sttPct = 0;
  if (isDelivery) {
    sttPct = 0.0010; // 0.10%
  } else if (!isBuy) {
    sttPct = 0.00025; // 0.025% sell only
  }
  const stt = orderValue * sttPct;

  // Exchange transaction charge: ~0.003% both sides
  const exchangeCharges = orderValue * 0.00003;

  // SEBI charges: ~0.0001% both sides
  const sebiCharges = orderValue * 0.000001;

  // Stamp Duty: buy side only; Delivery 0.015%, Intraday 0.003%
  let stampPct = 0;
  if (isBuy) {
    stampPct = isDelivery ? 0.00015 : 0.00003; // 0.015% or 0.003%
  }
  const stampDuty = orderValue * stampPct;

  // GST: 18% on (brokerage + exchange + sebi)
  const gst = (brokerage + exchangeCharges + sebiCharges) * 0.18;

  const total = brokerage + stt + exchangeCharges + sebiCharges + stampDuty + gst;
  return { brokerage, stt, exchange: exchangeCharges, sebi: sebiCharges, stampDuty, gst, total };
}

const [marginResetAt, setMarginResetAt] = useState(() => Number(localStorage.getItem("stockvelo_margin_reset_at") || 0));
  const resetMarginAndPnL = () => {
    if (!window.confirm("Reset active Margins & Total " + tradingMode + " P&L to ₹0.00? (History & Backup will be kept)")) return;
    const nowTs = Date.now();
    setMarginResetAt(nowTs);
    try { localStorage.setItem("stockvelo_margin_reset_at", String(nowTs)); } catch {}
    peakPriceByTokenRef.current = {};
  };
  const positions = useMemo(() => {
    const map = {};
[...orders].reverse().forEach((o) => {
      if (o.status !== "EXECUTED") return;
      if (marginResetAt > 0 && new Date(o.timestamp || 0).getTime() <= marginResetAt) return;
      const prod = (o.productType || "DELIVERY").toUpperCase();
      if (prod === "INTRADAY" && !o.timestamp) return;
      const _todayIst = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const _oDate = new Date(o.timestamp || Date.now()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      if (prod === "INTRADAY" && _oDate !== _todayIst) return;
      const key = o.token + "_" + prod + "_" + _oDate;
      const orderCharges = calculateTransactionCharges(o.side, o.quantity, o.executionPrice, o.productType);
      const cur = map[key] || {
        key,
        token: o.token,
        symbol: o.symbol,
        tradingSymbol: o.tradingSymbol,
        productType: prod,
        netQty: 0,
        avgPrice: 0,
        realizedPnL: 0,
        totalCharges: 0,
      };
      cur.totalCharges += orderCharges.total;
      if (o.side === "BUY") {
        if (cur.netQty >= 0) {
          const c = cur.netQty * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty += o.quantity;
          cur.avgPrice = cur.netQty > 0 ? c / cur.netQty : 0;
        } else {
          const cv = Math.min(Math.abs(cur.netQty), o.quantity);
          cur.realizedPnL += (cur.avgPrice - o.executionPrice) * cv;
          cur.netQty += o.quantity;
          if (cur.netQty > 0) cur.avgPrice = o.executionPrice;
        }
      } else {
        if (cur.netQty <= 0) {
          const c = Math.abs(cur.netQty) * cur.avgPrice + o.quantity * o.executionPrice;
          cur.netQty -= o.quantity;
          cur.avgPrice = cur.netQty < 0 ? c / Math.abs(cur.netQty) : 0;
        } else {
          const sl = Math.min(cur.netQty, o.quantity);
          cur.realizedPnL += (o.executionPrice - cur.avgPrice) * sl;
          cur.netQty -= o.quantity;
          if (cur.netQty < 0) cur.avgPrice = o.executionPrice;
        }
      }
      map[key] = cur;
    });
    return Object.values(map).map((pos) => {
      const ltp = getStockPrice(pos.token);
      const unrealizedPnL = pos.netQty > 0 ? (ltp - pos.avgPrice) * pos.netQty : pos.netQty < 0 ? (pos.avgPrice - ltp) * Math.abs(pos.netQty) : 0;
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
        totalCharges: pos.totalCharges || 0,
        totalPnL: pos.realizedPnL + unrealizedPnL - (pos.totalCharges || 0),
      };
    });
  }, [orders, getStockPrice, marginResetAt]);
const openPositions = useMemo(() => positions.filter((p) => p.netQty !== 0), [positions]);
const totalRealizedPnL = useMemo(() => positions.reduce((s, p) => s + p.realizedPnL, 0), [positions]);
const totalUnrealizedPnL = useMemo(() => positions.reduce((s, p) => s + p.unrealizedPnL, 0), [positions]);
const totalHoldingsCurrent = useMemo(() => openPositions.filter((p) => p.productType === "DELIVERY").reduce((s, p) => s + p.currentValue, 0), [openPositions]);
  const totalIntradayExposure = useMemo(() => openPositions.filter((p) => p.productType === "INTRADAY").reduce((s, p) => s + p.currentValue, 0), [openPositions]);
const totalPnL = totalRealizedPnL + totalUnrealizedPnL - positions.reduce((s, p) => s + (p.totalCharges || 0), 0);
const squaringOffRef = useRef(false);
const squareOffAll = useCallback(async (isAuto = false) => {
if (squaringOffRef.current || openPositions.length === 0) return;
if (!isAuto && !window.confirm('Square off all ' + openPositions.length + ' open ' + tradingMode + ' positions?')) return;
squaringOffRef.current = true;
try {
  const snapshot = [...openPositions];
  for (const pos of snapshot) {
    await executeOrder({ token: pos.token, side: pos.netQty > 0 ? 'SELL' : 'BUY', quantity: Math.abs(pos.netQty), product: pos.productType, isAuto: true });
    await new Promise((r) => setTimeout(r, 60));
  }
} finally {
  squaringOffRef.current = false;
}
}, [openPositions, tradingMode, executeOrder]);
useEffect(() => {
  (async () => {
    if (!algoEnabled || squaringOffRef.current) return;
    const _wkIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    if (_wkIst.getDay() === 0 || _wkIst.getDay() === 6) {
      if (lastLogByToken.current["WEEKEND_PAUSE"] !== "1") {
        lastLogByToken.current["WEEKEND_PAUSE"] = "1";
        appendAlgoLog("Weekend pause (Sat/Sun) — strategy & AI evaluation paused until Monday 9:00 AM IST", "INFO");
      }
      return;
    }
    delete lastLogByToken.current["WEEKEND_PAUSE"];

    // ===== Multi-Asset Intraday Cutoff: 3:12 PM IST for NSE, 11:15 PM IST for MCX =====
    if (productType === 'INTRADAY' && openPositions.length > 0) {
      const istNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
      const istMinutes = istNow.getHours() * 60 + istNow.getMinutes();
      const MCX_SET = new Set(["GOLD", "GOLDM", "GOLDTEN", "SILVER", "SILVERM", "SILVERMIC", "COPPER", "ZINC", "LEAD", "ALUMINIUM", "CRUDEOIL", "NATURALGAS"]);
      const isMcx = (p) => (instrumentByToken.get(String(p.token))?.exchange === "MCX") || MCX_SET.has(String(p.symbol || "").toUpperCase());
      if (istMinutes >= 23 * 60 + 15) {
        appendAlgoLog('11:15 PM IST MCX Cutoff — squaring off all intraday positions', 'SELL');
        squareOffAll(true);
        return;
      }
      if (istMinutes >= 15 * 60 + 12 && istMinutes <= 15 * 60 + 30 && openPositions.some((p) => !isMcx(p))) {
        const nsePos = openPositions.filter((p) => !isMcx(p));
        for (const p of nsePos) {
          await executeOrder({ token: p.token, side: p.netQty > 0 ? 'SELL' : 'BUY', quantity: Math.abs(p.netQty), product: 'INTRADAY', isAuto: true });
        }
      }
    }

const now = Date.now();
const openByToken = new Map(openPositions.filter((p) => p.productType === productType).map((p) => [p.token, p]));
const maxDailyLoss = Number(algoConfig.maxDailyLoss || 5000);
if (totalPnL <= -maxDailyLoss && openPositions.length > 0) {
      appendAlgoLog("Daily Max Loss Guard (-₹" + maxDailyLoss + ") hit. Squaring off & pausing strategy!", "SELL");
      squareOffAll(true);
      setAlgoEnabled(false);
      return;
    }
    if (algoConfig.portfolioProfitLock > 0 && openPositions.length > 0 && totalUnrealizedPnL >= algoConfig.portfolioProfitLock) {
appendAlgoLog('Portfolio Profit Lock (+₹' + totalUnrealizedPnL.toFixed(2) + '). Squaring off all!', 'SELL');
squareOffAll(true);
return;
}
let reservedOpenCount = openPositions.length;
  let reservedCapital = openPositions.reduce((sum, p) => sum + p.investedValue, 0);

  // ===== Professional: Sector exposure tracker for diversification =====
  const sectorExposure = {};
  openPositions.forEach((p) => {
    const sec = (instrumentByToken.get(p.token) || {}).exchange || 'NSE';
    sectorExposure[sec] = (sectorExposure[sec] || 0) + p.investedValue;
  });

  // ===== AI: Regime recommendation — called once per loop cycle (max once per minute) ====
  const liveNiftyPct = Number(liveTicks['99926000']?.pctChange || 0);
  const liveNiftyLtp = Number(liveTicks['99926000']?.ltp || 0);
  const _istR=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Kolkata'}));const _mR=_istR.getHours()*60+_istR.getMinutes();const _mcxTicks=(_mR>=930&&_mR<=1405)?Object.entries(liveTicks).filter(([tk,x])=>tk!=='99926000'&&tk!=='99926009'&&Number(x?.ltp)>0&&x?.pctChange!=null).map(([,x])=>x):[];const _effPct=_mcxTicks.length>0?(_mcxTicks.reduce((s,x)=>s+Number(x.pctChange||0),0)/_mcxTicks.length):liveNiftyPct;const liveMarketRegime = (_mcxTicks.length===0&&liveNiftyLtp<=0) ? 'SIDEWAYS' : _effPct >= 0.2 ? 'BULLISH' : _effPct <= -0.2 ? 'BEARISH' : 'SIDEWAYS';
  
  // Compute NIFTY indicators for AI regime recommendation
  const niftyInd = computeIndicators(priceHistoryRef.current['99926000'] || new Array(), liveTicks['99926000'] || {}, liveNiftyLtp || 0);
  
  let aiRecommendedRegime = strategyType;
  if (strategyType === "AI_AUTO_ADAPTIVE" && Date.now() - aiRegimeRef.current.lastCall > 60000) {
    try {
      aiRegimeRef.current.lastCall = Date.now(); // sync lock
      const regimeRes = await fetch(API_BASE + "/api/ai/regime-recommendation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketRegime: liveMarketRegime,
          adx14: niftyInd.adx14 || 0,
          niftyPct: liveNiftyPct,
          currentRegime: strategyType,
          regimeStats: aiBrain?.regimeStats || {},
        }),
      });
      const regimeData = await regimeRes.json();
      if (regimeData.success && regimeData.recommendation && regimeData.recommendation.confidence >= 70) {
        aiRegimeRef.current.lastCall = Date.now();
        aiRegimeRef.current.regime = regimeData.recommendation.recommendedRegime;
        aiRegimeRef.current.confidence = regimeData.recommendation.confidence;
        appendAlgoLog("AI Regime: " + regimeData.recommendation.recommendedRegime + " (confidence " + regimeData.recommendation.confidence + "%) — " + regimeData.recommendation.reasoning, "INFO");
      }
    } catch (err) {
      console.error("AI regime recommendation error:", (err?.message || String(err)));
    }
  }
  aiRecommendedRegime = aiRegimeRef.current.regime || strategyType;

  // Always evaluate ALL openPositions FIRST (so stop-loss/exits run even if removed from selectedTokens), followed by selectedTokens
  const openTokenIds = openPositions.map((p) => String(p.token));
  const istClean=new Date(new Date().toLocaleString("en-US",{timeZone:"Asia/Kolkata"}));const mClean=istClean.getHours()*60+istClean.getMinutes();const isMcxOnlyWin=mClean>=930&&mClean<=1405;const MCX_KEEP=new Set(["GOLD","GOLDM","GOLDTEN","SILVER","SILVERM","SILVERMIC","COPPER","ZINC","LEAD","ALUMINIUM","CRUDEOIL","NATURALGAS"]);const _baseSelected = isMcxOnlyWin ? Array.from(new Set([...instruments.filter((x)=>x?.exchange==="MCX"||MCX_KEEP.has(String(x?.symbol||"").toUpperCase())).map((x)=>String(x.token)), ...algoConfig.selectedTokens.map(String)])) : algoConfig.selectedTokens;
    const selectedValidIds = _baseSelected.filter((t)=>{if(!isMcxOnlyWin)return true;const info=instrumentByToken.get(String(t));return info?.exchange==="MCX"||MCX_KEEP.has(String(info?.symbol||"").toUpperCase());})
    .map((t) => String(t))
    .filter((t) => instrumentByToken.has(t) && instrumentByToken.get(t)?.tradable !== false);
  const _rankScore=(t)=>{const tk=liveTicks[t]||{},lp=Number(tk.ltp||0);if(lp<=0)return 0;return scoreTradeSetup({strategyType:strategyType==="AI_AUTO_ADAPTIVE"?"VWAP_PULLBACK":strategyType,productType,ind:computeIndicators(priceHistoryRef.current[t]||[lp],tk,lp),tick:tk,pos:null,canShort:Boolean(algoConfig.allowShortSell)&&productType==="INTRADAY",niftyPct:liveNiftyPct,aiBrain}).score;};selectedValidIds.sort((a,b)=>_rankScore(b)-_rankScore(a)); const _curT5=new Set(selectedValidIds.slice(0,5)); Object.keys(top5StreakRef.current).forEach(k=>{if(!_curT5.has(k))delete top5StreakRef.current[k];}); selectedValidIds.slice(0,5).forEach(k=>{top5StreakRef.current[k]=(top5StreakRef.current[k]||0)+1;}); selectedValidIds.sort((a,b)=>(_rankScore(b)+Math.min(10,(top5StreakRef.current[b]||0)*2))-(_rankScore(a)+Math.min(10,(top5StreakRef.current[a]||0)*2)));
    const tradableTokens = Array.from(new Set([...openTokenIds, ...selectedValidIds]));

  const evaluateTokenWorker = async (token) => {
    try {
    const pos = openByToken.get(token);
    if (!pos) {
      if (!window.__svLastTokenEval) window.__svLastTokenEval = {};
      const _nowEval = Date.now();
      if (_nowEval - (window.__svLastTokenEval[token] || 0) < 3000) return;
      window.__svLastTokenEval[token] = _nowEval;
    }

    if (!pos && (stoppedOutTodayRef.current.has(token) || inFlightTokensRef.current.has(token) || (cooldownUntilRef.current[token] || 0) > now)) { return; }
    const inst = instrumentByToken.get(token) || (pos ? { token, symbol: pos.symbol, fallbackPrice: pos.ltp || pos.avgPrice, tradable: true } : null);
    if (!liveTicks[token] || Number(liveTicks[token].ltp || 0) <= 0) { return; }
    if (!inst || !inst.tradable) { logSkip(token, null, "not in instrument list or not tradable"); return; }
    const tick = liveTicks[token];
    const ind = computeIndicators(priceHistoryRef.current[token] || new Array(), tick, inst.fallbackPrice);
      if (!pos) {
        const _hLen = (priceHistoryRef.current[token] || []).length;
        if (_hLen < Number(algoConfig.minWarmupBars)) {
          // silent warm-up wait until 15 bars ready
          return;
        }
      }
    if (!ind.ltp || ind.ltp <= 0) { logSkip(token, inst.symbol, "no live price data (add to watchlist)"); return; }
    const prevPeak = peakPriceByTokenRef.current[token] || pos?.avgPrice || ind.ltp;
    const peakPrice = pos ? Math.max(prevPeak, ind.ltp) : ind.ltp;
    if (pos) peakPriceByTokenRef.current[token] = peakPrice;

    // Unconditional Emergency Hard Stop-Loss for ANY open position (bypasses entry filters/cooldowns)
    const checkLtp = Number(liveTicks[token]?.ltp || pos?.ltp || ind.ltp || 0);
    if (pos && pos.netQty !== 0 && pos.avgPrice > 0 && checkLtp > 0) {
      const hardSlPct = Number(algoConfig.hardStopLossPct || 0.75);
      const gainPct = pos.netQty > 0
        ? ((checkLtp - pos.avgPrice) / pos.avgPrice) * 100
        : ((pos.avgPrice - checkLtp) / pos.avgPrice) * 100;
      const hardTpPct = Number(algoConfig.takeProfitPct);
      if (hardTpPct > 0 && gainPct >= hardTpPct && !inFlightTokensRef.current.has(token)) {
        const _tpTok = String(pos.token);
        if (inFlightTokensRef.current.has(_tpTok) || (exitLockUntilRef.current[_tpTok] || 0) > Date.now()) {
          return;
        }
        inFlightTokensRef.current.add(_tpTok);
        exitLockUntilRef.current[_tpTok] = Date.now() + 15000;
        inFlightTokensRef.current.add(token);
        const exitSide = pos.netQty > 0 ? "SELL" : "BUY";
        const exitQty = Math.abs(pos.netQty);
        appendAlgoLog("TAKE-PROFIT TARGET HIT: " + exitSide + " " + exitQty + " " + inst.symbol + " @ ₹" + checkLtp.toFixed(2) + " (gain +" + gainPct.toFixed(2) + "% >= " + hardTpPct + "%)", exitSide);
        try {
          const execOk = await executeOrder({ token, side: exitSide, quantity: exitQty, price: checkLtp, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol, exchange: inst.exchange || "NSE", product: pos.productType || productType, isExit: true, isAuto: true });
          inFlightTokensRef.current.delete(_tpTok);
          if (execOk) {
            const realized = pos.netQty > 0 ? (checkLtp - pos.avgPrice) * exitQty : (pos.avgPrice - checkLtp) * exitQty;
            consecutiveLossRef.current = 0;
            setAiBrain((prevBrain) => recordTradeOutcome(prevBrain, { strategyMode: strategyType, symbol: inst.symbol, regime: activeRegimeByTokenRef.current[token] || strategyType, realizedPnL: realized, reason: "Hard Take-Profit Target" }));
            delete peakPriceByTokenRef.current[token];
          } else {
            cooldownUntilRef.current[token] = Date.now() + 15000;
          }
        } finally {
          inFlightTokensRef.current.delete(token);
        }
        return;
      }
      const lossPct = pos.netQty > 0
        ? ((pos.avgPrice - checkLtp) / pos.avgPrice) * 100
        : ((checkLtp - pos.avgPrice) / pos.avgPrice) * 100;
      if (lossPct >= hardSlPct && !inFlightTokensRef.current.has(token)) {
        const _slTok = String(pos.token);
        if (inFlightTokensRef.current.has(_slTok) || (exitLockUntilRef.current[_slTok] || 0) > Date.now()) {
          return;
        }
        inFlightTokensRef.current.add(_slTok);
        exitLockUntilRef.current[_slTok] = Date.now() + 15000;
        stoppedOutTodayRef.current.add(_slTok);
        inFlightTokensRef.current.add(token);
        const exitSide = pos.netQty > 0 ? "SELL" : "BUY";
        const exitQty = Math.abs(pos.netQty);
        appendAlgoLog("EMERGENCY STOP-LOSS: " + exitSide + " " + exitQty + " " + inst.symbol + " @ ₹" + checkLtp.toFixed(2) + " (loss -" + lossPct.toFixed(2) + "% >= " + hardSlPct + "%)", exitSide);
        try {
          const execOk = await executeOrder({ token, side: exitSide, quantity: exitQty, price: checkLtp, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol, exchange: inst.exchange || "NSE", product: pos.productType || productType, isExit: true, isAuto: true });
        inFlightTokensRef.current.delete(_slTok);
          if (execOk) {
            const realized = pos.netQty > 0 ? (ind.ltp - pos.avgPrice) * exitQty : (pos.avgPrice - ind.ltp) * exitQty;
            if (realized < 0) { consecutiveLossRef.current += 1; lastConsecutiveLossAtRef.current = Date.now(); }
            else consecutiveLossRef.current = 0;
            setAiBrain((prevBrain) => recordTradeOutcome(prevBrain, { strategyMode: strategyType, symbol: inst.symbol, regime: activeRegimeByTokenRef.current[token] || strategyType, realizedPnL: realized, reason: "Emergency Hard Stop-Loss" }));
            delete peakPriceByTokenRef.current[token];
          } else {
            cooldownUntilRef.current[token] = Date.now() + 15000;
          }
        } finally {
          inFlightTokensRef.current.delete(token);
        }
        return;
      }
    }

    const liveNiftyPct = Number(liveTicks['99926000']?.pctChange || 0);
    const liveNiftyLtp = Number(liveTicks['99926000']?.ltp || 0);
    const _istR=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Kolkata'}));const _mR=_istR.getHours()*60+_istR.getMinutes();const _mcxTicks=(_mR>=930&&_mR<=1405)?Object.values(liveTicks).filter((x)=>Number(x?.ltp)>0&&x?.pctChange!=null):[];const _effPct=_mcxTicks.length>0?(_mcxTicks.reduce((s,x)=>s+Number(x.pctChange||0),0)/_mcxTicks.length):liveNiftyPct;const liveMarketRegime = (_mcxTicks.length===0&&liveNiftyLtp<=0) ? 'SIDEWAYS' : _effPct >= 0.2 ? 'BULLISH' : _effPct <= -0.2 ? 'BEARISH' : 'SIDEWAYS';
    const marketContext = { marketRegime: liveMarketRegime, niftyPct: liveNiftyPct, productType };

    // ===== Professional: Market condition scoring — skip trading in poor conditions =====
    const niftyInd = computeIndicators(priceHistoryRef.current['99926000'] || new Array(), liveTicks['99926000'], liveTicks['99926000']?.ltp || 0);
    const marketScore = scoreMarketCondition(aiBrain, marketContext, niftyInd);
    if (!marketScore.tradeable && openPositions.length === 0) {
      const guardMsg = 'Market guard: ' + marketScore.reasons.join(', ') + ' — caution: low-probability entries';
      const last = lastLogByToken.current['MARKET_GUARD'];
      if (last !== guardMsg) {
        lastLogByToken.current['MARKET_GUARD'] = guardMsg;
        appendAlgoLog(guardMsg, 'WARN');
      }
      // Do NOT return — let individual stocks be evaluated anyway
    }

    // ===== Daily trade limit & consecutive loss cooldown =====
    if (consecutiveLossRef.current > 0 && lastConsecutiveLossAtRef.current > 0 && (Date.now() - lastConsecutiveLossAtRef.current) >= 5 * 60 * 1000) { consecutiveLossRef.current = 0; delete lastLogByToken.current["LOSS_PAUSE"]; }
      const maxConsecutiveLosses = Number(algoConfig.maxConsecutiveLosses);
    if (consecutiveLossRef.current >= maxConsecutiveLosses) {
      const lossMsg = 'Consecutive loss pause (' + consecutiveLossRef.current + ' losses) — pausing new entries';
      const last = lastLogByToken.current['LOSS_PAUSE'];
      if (last !== lossMsg) {
        lastLogByToken.current['LOSS_PAUSE'] = lossMsg;
        appendAlgoLog(lossMsg, 'WARN');
      }
    } else {
      // ===== Professional: Stock scoring — skip low-quality setups =====
    const effectiveConfig = strategyType === "AI_AUTO_ADAPTIVE" ? getAdaptedConfig(algoConfig, aiBrain, marketContext) : algoConfig;
      const chosenRegime = strategyType === "AI_AUTO_ADAPTIVE" ? (aiRegimeRef.current.regime && Date.now() - aiRegimeRef.current.lastCall < 60000 ? aiRegimeRef.current.regime : (pos && activeRegimeByTokenRef.current[token] ? activeRegimeByTokenRef.current[token] : selectOptimalRegime(aiBrain, ind, marketContext))) : strategyType;
      const tradeScore = scoreTradeSetup({
      strategyType: strategyType === "AI_AUTO_ADAPTIVE" ? chosenRegime : strategyType, productType, config: effectiveConfig, ind, tick: { ...tick, symbol: inst.symbol, exchange: inst.exchange },
      pos,
      marketRegime: liveMarketRegime,
      canShort: Boolean(algoConfig.allowShortSell) && productType === 'INTRADAY',
      niftyPct: liveNiftyPct,
      aiBrain,
    });
    const _isMcxInst = String(inst?.exchange || "").toUpperCase() === "MCX";
      const _istPre = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const _preMins = _istPre.getHours() * 60 + _istPre.getMinutes();
      if (!pos && !_isMcxInst && (_preMins < 555 || _preMins >= 914)) { return; }
      if (!pos && _isMcxInst && (_preMins < 930 || _preMins >= 1394)) { return; }
      const _minRequiredScore = String(inst?.exchange || "").toUpperCase() === "MCX" ? Number(algoConfig.minMcxScore ?? 42) : Number(algoConfig.minNseScore ?? 50);
      if (!pos && productType==="INTRADAY" && tradeScore.isDailyTrendExhausted){
        cooldownUntilRef.current[token]=now+60000;
        const pct = Number(tick?.pctChange || 0);
        const _extThresh = Number(algoConfig.extremeMoverPct ?? 3);
      if (Number.isFinite(_extThresh) && _extThresh > 0 && Math.abs(pct) >= _extThresh) {
        const ltpVal = Number(tick?.ltp || 0);
        const vwapVal = Number(ind?.vwap || 0);
        const biasTag = pct > 0 ? (ltpVal > vwapVal ? "SURGE LONG WATCH (Above VWAP)" : "EXTREME SPIKE PULLBACK WATCH") : (ltpVal < vwapVal ? "CRASH SHORT WATCH (Below VWAP)" : "OVERSOLD BOUNCE WATCH");
        const _segTag = String(inst.exchange || "NSE").toUpperCase() === "MCX" ? " [MCX]" : (fnoSymbolsRef.current.has(String(inst.symbol || "").toUpperCase()) ? " [F&O]" : " [CASH-ONLY]");
        const extMsg = "EXTREME MOVER: " + inst.symbol + " (" + (pct >= 0 ? "+" : "") + pct.toFixed(2) + "% | LTP ₹" + ltpVal.toFixed(2) + " | VWAP ₹" + vwapVal.toFixed(2) + ") -> " + biasTag + _segTag;
        try {
          const key = "stockvelo_ai_audit_logs_v1";
          const existing = JSON.parse(localStorage.getItem(key) || "[]");
          const recentSame = existing.find((x) => x.category === "EXTREME" && x.symbol === inst.symbol && (now - Number(x.ts || 0)) < 300000);
          if (!recentSame) {
            const extEntry = { id: String(now) + "_" + inst.symbol, time: new Date().toLocaleTimeString(), ts: now, type: pct > 0 ? "BUY" : "SELL", category: "EXTREME", symbol: inst.symbol, message: extMsg };
            localStorage.setItem(key, JSON.stringify([extEntry, ...existing].slice(0, 500)));
            appendAlgoLog(extMsg, "INFO");
              const minVwapGap = Number(algoConfig.hardStopLossPct || 0.95);
              const minSurgeScore = Number(algoConfig.minNseScore || 70);
              const maxSurgeCap = Number(algoConfig.maxNseTrendPct || 4) * 2.5;
              const vwapGapNow = vwapVal > 0 ? ((ltpVal - vwapVal) / vwapVal) * 100 : 0;
              const bookImbNow = Number(tick?.buySellImbalance || 0);
              if (algoConfig.autoBuyEarlySurge !== false && !_isMcxInst && pct > 0 && ltpVal > vwapVal && vwapGapNow >= minVwapGap && pct <= maxSurgeCap && (Number(tradeScore.longScore || tradeScore.score || 0) + (tradeScore.isDailyTrendExhausted ? 25 : 0)) >= minSurgeScore && bookImbNow > 0 && !pos) {
                const surgeQty = Math.floor(Number(algoConfig.maxCapitalPerTrade || 30000) / ltpVal);
                if (surgeQty >= 1) {
                  const sRes = await fetch(API_BASE + "/api/ai/strategy-signal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol: inst.symbol, regime: "MOMENTUM_BREAKOUT", side: "BUY", ltp: ltpVal, marketRegime: liveMarketRegime, rsi14: ind?.rsi14, adx14: ind?.adx14, buySellImbalance: bookImbNow, algoConfig }) });
                  const sData = await sRes.json();
                  const sAiSc = Number(sData?.signal?.score ?? 0);
                  const uiMinAi = Number(algoConfig.minAiSignalScore);
                  if (!sData?.success || !sData?.signal || sData.signal.action === "NO_TRADE" || sData.signal.confidence === "LOW" || sAiSc < uiMinAi) {
                    appendAlgoLog("AI Score Reject (Early Surge): " + inst.symbol + " (AI score=" + sAiSc + " < Min AI Score " + uiMinAi + ")", "INFO");
                  } else {
                    const vNote = sData.signal.llmVeto ? " | " + sData.signal.llmVeto.provider + ": " + sData.signal.llmVeto.reason : "";
                    try { const mk = "stockvelo_last_ai_reason_v1"; const mp = JSON.parse(localStorage.getItem(mk) || "{}"); mp[inst.symbol] = "score=" + sAiSc + " conf=" + sData.signal.confidence + vNote; localStorage.setItem(mk, JSON.stringify(mp)); } catch {}
                    appendAlgoLog("Auto-Buy Early Surge Mover: " + inst.symbol + " (Score " + (tradeScore.longScore || tradeScore.score) + " | +" + pct.toFixed(2) + "% | VWAP Gap +" + vwapGapNow.toFixed(2) + "% | Book +" + Math.round(bookImbNow) + "%)", "BUY");
                    executeOrder({ token, side: "BUY", quantity: surgeQty, type: "MARKET", price: ltpVal, isAuto: true, product: productType, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol || inst.symbol, exchange: inst.exchange || "NSE" });
                  }
                }
              }
          }
        } catch {}
      }
      const ltpVal = Number(tick?.ltp || 0);
        const vwapVal = Number(ind?.vwap || 0);
        const biasTag = pct > 0 ? (ltpVal > vwapVal ? "SURGE LONG WATCH (Above VWAP)" : "EXTREME SPIKE PULLBACK WATCH") : (ltpVal < vwapVal ? "CRASH SHORT WATCH (Below VWAP)" : "OVERSOLD BOUNCE WATCH");
        try {
          const key = "stockvelo_ai_audit_logs_v1";
          const existing = JSON.parse(localStorage.getItem(key) || "[]");
          const recentSame = existing.find((x) => x.category === "EXTREME" && x.symbol === inst.symbol && (now - Number(x.ts || 0)) < 300000);
          if (!recentSame) {
            const extEntry = { id: String(now) + "_" + inst.symbol, time: new Date().toLocaleTimeString(), ts: now, type: pct > 0 ? "BUY" : "SELL", category: "EXTREME", symbol: inst.symbol, message: "EXTREME MOVER: " + inst.symbol + " (" + (pct >= 0 ? "+" : "") + pct.toFixed(2) + "% | LTP ₹" + ltpVal.toFixed(2) + " | VWAP ₹" + vwapVal.toFixed(2) + ") -> " + biasTag + _segTag };
            localStorage.setItem(key, JSON.stringify([extEntry, ...existing].slice(0, 500)));
          }
        } catch {}
        logSkip(token,inst.symbol,"daily max trend exhausted ("+pct.toFixed(2)+"%)");
        return;
      }
        if (!pos && Number(tradeScore.score) < _minRequiredScore) { logSkip(token, inst.symbol, "trade score reject (" + tradeScore.reason + ")"); return; }
    const signal = evaluateStrategySignal({ strategyType: strategyType === "AI_AUTO_ADAPTIVE" ? chosenRegime : strategyType, productType, config: effectiveConfig, ind, tick, pos, peakPrice });
      let _synSig = signal; if (!_synSig && !pos && Number(tradeScore.score) >= _minRequiredScore) { const _imb = Number(tick?.buySellImbalance || 0); if (tradeScore.preferredSide === "LONG" && ind.ltp > ind.vwap && _imb >= 0) _synSig = { action: "BUY", isExit: false, reason: "Momentum Continuation (Score " + tradeScore.score + " | >VWAP | Book +" + Math.round(_imb) + "%)" }; else if (tradeScore.preferredSide === "SHORT" && Boolean(algoConfig.allowShortSell) && productType === "INTRADAY" && ind.ltp < ind.vwap && _imb <= 0) _synSig = { action: "SELL", isExit: false, reason: "Breakdown Continuation (Score " + tradeScore.score + " | <VWAP | Book " + Math.round(_imb) + "%)" }; }
    const _minRangePct = Number(algoConfig.stopLossPct);
      const _dayH = Number(tick?.high || 0), _dayL = Number(tick?.low || 0), _curP = Number(tick?.ltp || ind?.ltp || 0);
      if (!_synSig?.isExit && !pos && _minRangePct > 0 && _dayH > _dayL && _curP > 0) {
        const _dayRangePct = ((_dayH - _dayL) / _curP) * 100;
        if (_dayRangePct < _minRangePct) { logSkip(token, inst.symbol, "low intraday range chop (day range " + _dayRangePct.toFixed(2) + "% < UI Hard Stop " + _minRangePct.toFixed(2) + "%)"); return; }
      }
      const finalSig = _synSig; if (!finalSig) { logSkip(token, inst.symbol, "no strategy signal"); return; }
      if (finalSig.isExit && pos && String(pos.productType || productType).toUpperCase() === "DELIVERY" && pos.avgPrice > 0) {
        const _delivPnlPct = pos.netQty > 0
          ? ((ind.ltp - pos.avgPrice) / pos.avgPrice) * 100
          : ((pos.avgPrice - ind.ltp) / pos.avgPrice) * 100;
        if (_delivPnlPct > -0.50 && _delivPnlPct < 0.65) {
          logSkip(token, inst.symbol, "holding DELIVERY position (P&L " + (_delivPnlPct >= 0 ? "+" : "") + _delivPnlPct.toFixed(2) + "% inside swing buffer -0.50%..+0.65%)");
          return;
        }
      }
      if (!finalSig.isExit && !pos) {
        if ((entryLockUntilRef.current[token] || 0) > Date.now()) { return; }
        if (finalSig.action === "BUY" && Number(tradeScore.longScore) < _minRequiredScore) { logSkip(token, inst.symbol, "long institutional score reject (L:" + tradeScore.longScore + " < " + _minRequiredScore + ")"); return; }
        if (finalSig.action === "SELL" && Number(tradeScore.shortScore) < _minRequiredScore) { logSkip(token, inst.symbol, "short institutional score reject (S:" + tradeScore.shortScore + " < " + _minRequiredScore + ")"); return; }
      }

    // ===== Set in-flight & cooldown BEFORE async AI calls to block concurrent ticks ====
    inFlightTokensRef.current.add(token);
    cooldownUntilRef.current[token] = Date.now() + 8000;

    // ===== AI: Strategy signal confirmation — skip if AI says NO_TRADE ====
        if (finalSig.action && finalSig.action !== "EXIT") {
      try {
        const histLen = (priceHistoryRef.current[token] || []).length;
        // Always evaluate Ollama AI Signal gate on every entry regardless of candle warmup count
        const isBearishLongBlocked = (() => {
          if (productType !== "INTRADAY" || liveMarketRegime !== "BEARISH" || finalSig.action !== "BUY" || finalSig.isExit) return false;
          const stkPct = Number(tick?.pctChange ?? (ind.vwap > 0 ? ((ind.ltp - ind.vwap) / ind.vwap) * 100 : 0));
          const stkImb = Number(tick?.buySellImbalance ?? 0);
          const hasRelativeStrength =
            stkPct >= 0.75 &&
            ind.ltp > ind.vwap * 1.002 &&
            ind.ltp > ind.ema20 &&
            ind.ema20 > ind.ema50 &&
            ind.adx14 >= 22 &&
            stkImb >= 10;
          return !hasRelativeStrength;
        })();
        if (isBearishLongBlocked) {
          logSkip(token, inst.symbol, "blocked weak LONG in BEARISH market (needs >=+0.75%, >VWAP, EMA20>50, ADX>=22)");
          return;
        }
        if ((window.__svActiveAiCalls || 0) >= 3) {
        inFlightTokensRef.current.delete(token);
        cooldownUntilRef.current[token] = Date.now() + 4000;
        return;
      }
      window.__svActiveAiCalls = (window.__svActiveAiCalls || 0) + 1;
      const signalRes = await fetch(API_BASE + "/api/ai/strategy-signal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: inst.symbol,
            regime: chosenRegime,
            side: finalSig.action,
            ltp: ind.ltp,
            marketRegime: liveMarketRegime,
            vwap: ind.vwap,
            ema20: ind.ema20,
            ema50: ind.ema50,
            clientScore: tradeScore.score,
            rsi14: ind.rsi14,
            adx14: ind.adx14,
            buySellImbalance: tick?.buySellImbalance,
            algoConfig,
            currentPositions: JSON.stringify(openPositions.map((p) => ({ token: p.token, side: p.netQty > 0 ? "BUY" : "SELL", qty: Math.abs(p.netQty), ltp: p.ltp }))),
          }),
        });
        const signalData = await signalRes.json();
        window.__svActiveAiCalls = Math.max(0, (window.__svActiveAiCalls || 1) - 1);
        if (signalData.success && signalData.signal) {
          const _aiSc = Number(signalData.signal.score ?? 0);
            const _minAiSc = Number(algoConfig.minAiSignalScore ?? 75);
            if (signalData.signal.action === "NO_TRADE" || signalData.signal.confidence === "LOW" || _aiSc < _minAiSc) {
              if (_aiSc < _minAiSc && signalData.signal.action !== "NO_TRADE" && signalData.signal.confidence !== "LOW") {
                appendAlgoLog("AI Score Reject: " + inst.symbol + " (AI score=" + _aiSc + " < Min AI Score " + _minAiSc + ")", "INFO");
                entryLockUntilRef.current[token] = 0; cooldownUntilRef.current[token] = Date.now() + 30000;
                return;
              }
            appendAlgoLog("AI Signal Reject: " + inst.symbol + " — " + (signalData.signal.reasons || []).join(", "), "INFO");
            entryLockUntilRef.current[token] = 0; cooldownUntilRef.current[token] = Date.now() + 30000;
            return;
          }
          if (signalData.signal.action && String(signalData.signal.action).toUpperCase() !== String(finalSig.action).toUpperCase()) {
              appendAlgoLog("AI Direction Reject: " + inst.symbol + " — AI action (" + signalData.signal.action + ") disagrees with strategy (" + finalSig.action + ")", "INFO");
              entryLockUntilRef.current[token] = 0; cooldownUntilRef.current[token] = Date.now() + 30000;
              return;
            }
            const vetoNote = signalData.signal.llmVeto ? " | " + signalData.signal.llmVeto.provider + ": " + signalData.signal.llmVeto.reason : "";
          const confirmMsg = "AI Signal Confirm: " + inst.symbol + " score=" + signalData.signal.score + " conf=" + signalData.signal.confidence + vetoNote;
            try { const mKey = "stockvelo_last_ai_reason_v1"; const map = JSON.parse(localStorage.getItem(mKey) || "{}"); map[inst.symbol] = "score=" + signalData.signal.score + " conf=" + signalData.signal.confidence + vetoNote; localStorage.setItem(mKey, JSON.stringify(map)); } catch {}
          cooldownUntilRef.current[token] = Date.now() + 60000;
          if (!window.__lastAiConfirmMap) window.__lastAiConfirmMap = {};
          const prevConfirm = window.__lastAiConfirmMap[token];
          if (!prevConfirm || prevConfirm.msg !== confirmMsg || (Date.now() - prevConfirm.ts) >= 300000) {
            window.__lastAiConfirmMap[token] = { msg: confirmMsg, ts: Date.now() };
            appendAlgoLog(confirmMsg, "INFO");
          }
        }
      } catch (err) {
        window.__svActiveAiCalls = Math.max(0, (window.__svActiveAiCalls || 1) - 1);
        console.error("AI strategy signal error:", (err?.message || String(err)));
        console.warn("AI Signal Gate transient error (" + inst.symbol + "):", (err?.message || String(err))); return;
      }
    }

    if (!finalSig.isExit) {
      if (ind.ltp < 20) { logSkip(token, inst.symbol, "LTP < ₹20"); return; }
      if (chosenRegime !== 'TREND_FOLLOWER' && openPositions.some((p) => String(p.token) === String(token))) { logSkip(token, inst.symbol, "already in position for non-trend regime"); return; }
      const _maxSlots=Number(algoConfig.maxOpenPositions||8)+(Number(tradeScore.score)>=85?2:0);if(openPositions.some(p=>String(p.token)===String(token)))return;if (reservedOpenCount >= _maxSlots) {
          const stagMins = Number(algoConfig.stagnantExitMins ?? 45);
          const minRotHold = stagMins > 0 ? Math.max(10, Math.round(stagMins / 3)) : 15;
          const rotMaxMove = Number(algoConfig.hardStopLossPct || 0.95) * 0.25;
          if (Number(tradeScore.score) >= Math.min(98, Number(algoConfig.minNseScore || 90) + 5)) {
            const laggard = openPositions.find((op) => {
              if (!op.netQty || !op.avgPrice) return false;
              const opLtp = Number(getStockPrice(op.token) || op.ltp || 0);
              const opMove = op.netQty > 0 ? ((opLtp - op.avgPrice) / op.avgPrice) * 100 : ((op.avgPrice - opLtp) / op.avgPrice) * 100;
              const opHeld = (Date.now() - Number((window.__svEntryTsByTok || {})[String(op.token)] || Date.now())) / 60000;
              return opHeld >= minRotHold && opMove < rotMaxMove;
            });
            if (laggard) {
              const lSide = laggard.netQty > 0 ? "SELL" : "BUY";
              const lQty = Math.abs(Number(laggard.netQty));
              appendAlgoLog("Smart Slot Rotation: evicting flat laggard " + laggard.symbol + " for high-conviction " + inst.symbol + " (Score " + tradeScore.score + ")", "INFO");
              executeOrder({ token: laggard.token, side: lSide, quantity: lQty, type: "MARKET", product: laggard.productType || "INTRADAY", price: 0, isAuto: true, symbol: laggard.symbol, tradingSymbol: laggard.tradingSymbol || laggard.symbol, exchange: laggard.exchange || "NSE" });
            }
          }
          logSkip(token, inst.symbol, "max open positions (" + algoConfig.maxOpenPositions + ") reached");
          return;
        }
      const deployedCapital = reservedCapital;
      if (deployedCapital + algoConfig.maxCapitalPerTrade > (algoConfig.maxTotalCapital || 75000)) { logSkip(token, inst.symbol, "capital cap exceeded"); return; }

        // Sector diversification — group by true sector/symbol (never treat all of NSE as 1 sector)
        const instSector = inst.sector || inst.industry || inst.symbol || token;
        const sectorCapital = sectorExposure[instSector] || 0;
        const sectorCapRatio = Math.max((tradeScore?.score >= 80 ? 0.6 : 0.4), (algoConfig.maxCapitalPerTrade || 0) / Math.max(1, algoConfig.maxTotalCapital || 1));
        if (sectorCapital + algoConfig.maxCapitalPerTrade > (algoConfig.maxTotalCapital || 75000) * sectorCapRatio) {
          logSkip(token, inst.symbol, "sector exposure limit reached");
          return;
        }
      }

    let qty = finalSig.isExit ? Math.abs(pos.netQty) : Math.floor(algoConfig.maxCapitalPerTrade / ind.ltp);
    // ===== AI: Position sizing — ATR-based risk model ====
    if (!finalSig.isExit) {
      try {
        const sizeRes = await fetch(API_BASE + "/api/ai/position-size", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: inst.symbol,
            ltp: ind.ltp,
            totalCapital: algoConfig.maxTotalCapital || 75000,
            maxCapitalPerTrade: algoConfig.maxCapitalPerTrade || 15000,
            riskPerTradePct: 1.0,
            atrPct: ind.atr14 > 0 && ind.ltp > 0 ? (ind.atr14 / ind.ltp) * 100 : undefined,
            openPositions: openPositions.map((p) => ({ token: p.token, investedValue: p.investedValue })),
          }),
        });
        const sizeData = await sizeRes.json();
        if (sizeData.success && sizeData.sizing && sizeData.sizing.recommendedQty > 0) {
          qty = sizeData.sizing.recommendedQty;
          appendAlgoLog("AI Size: " + inst.symbol + " qty=" + qty + " capital=₹" + sizeData.sizing.recommendedCapital, "INFO");
        }
      } catch (err) {
        console.error("AI position size error:", (err?.message || String(err)));
      }
    }
    if (qty < 1) { logSkip(token, inst.symbol, "qty < 1 (calculated qty=" + qty + ")"); return; }
    if (finalSig.isExit) {
      if ((exitLockUntilRef.current[token] || 0) > Date.now()) {
        inFlightTokensRef.current.delete(token);
        return;
      }
      const _dynLockMs = Number(algoConfig.stagnantExitMins || algoConfig.minWarmupBars || 10) * 60000; exitLockUntilRef.current[token] = Date.now() + _dynLockMs; entryLockUntilRef.current[token] = Date.now() + _dynLockMs;
    } else {
      reservedOpenCount += 1;
      reservedCapital += qty * ind.ltp;
    }

    appendAlgoLog(finalSig.action + ' ' + qty + ' ' + inst.symbol + ' @ ₹' + ind.ltp.toFixed(2) + ' — ' + finalSig.reason + ' [Score: ' + tradeScore.score + '/' + tradeScore.confidence + ']', finalSig.action);
    entryLockUntilRef.current[token] = Date.now() + 60000;
      entryLockUntilRef.current[token] = Date.now() + (Number(algoConfig.stagnantExitMins || algoConfig.minWarmupBars || 10) * 60000);
      const orderResult = await executeOrder({ token, side: finalSig.action, quantity: qty, price: ind.ltp, symbol: inst.symbol, tradingSymbol: inst.tradingSymbol, exchange: inst.exchange || "NSE", isAuto: true });
    if (orderResult) {
      dailyTradeCountRef.current += 1;
    } else {
      appendAlgoLog("Order REJECTED: " + inst.symbol + " qty=" + qty, "ERROR");
      inFlightTokensRef.current.delete(token);
      return;
    }

    if (!finalSig.isExit) {
      activeRegimeByTokenRef.current[token] = chosenRegime;
    }

      if (finalSig.isExit) {
        const realized = pos.netQty > 0 ? (ind.ltp - pos.avgPrice) * Math.abs(pos.netQty) : (pos.avgPrice - ind.ltp) * Math.abs(pos.netQty);
        setAiBrain((prevBrain) => recordTradeOutcome(prevBrain, { symbol: inst.symbol, regime: chosenRegime, realizedPnL: realized, reason: finalSig.reason, marketContext }));
        if (realized < 0) {
          consecutiveLossRef.current += 1; lastConsecutiveLossAtRef.current = Date.now();
          appendAlgoLog("Loss #" + consecutiveLossRef.current + " on " + inst.symbol + " (₹" + realized.toFixed(2) + ")", "WARN");
        } else {
          consecutiveLossRef.current = 0;
        }
        delete peakPriceByTokenRef.current[token];
      if (false && signal.reverseTo && productType === "INTRADAY") {
        const revQty = Math.floor(algoConfig.maxCapitalPerTrade / ind.ltp);
        if (revQty >= 1) {
          appendAlgoLog("REVERSAL FLIP -> " + signal.reverseTo + " " + revQty + " " + inst.symbol + " @ ₹" + ind.ltp.toFixed(2), signal.reverseTo);
          // ===== AI: Position sizing for reversal flip ====
          try {
            const sizeRes = await fetch(API_BASE + "/api/ai/position-size", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                symbol: inst.symbol,
                ltp: ind.ltp,
                totalCapital: algoConfig.maxTotalCapital || 75000,
                maxCapitalPerTrade: algoConfig.maxCapitalPerTrade || 15000,
                riskPerTradePct: 1.0,
                atrPct: ind.atr14 > 0 && ind.ltp > 0 ? (ind.atr14 / ind.ltp) * 100 : undefined,
                openPositions: openPositions.map((p) => ({ token: p.token, investedValue: p.investedValue })),
              }),
            });
            const sizeData = await sizeRes.json();
            if (sizeData.success && sizeData.sizing && sizeData.sizing.recommendedQty > 0) {
              revQty = sizeData.sizing.recommendedQty;
              appendAlgoLog("AI Size: " + inst.symbol + " rev qty=" + revQty + " capital=₹" + sizeData.sizing.recommendedCapital, "INFO");
            }
          } catch (err) {
            console.error("AI position size error:", (err?.message || String(err)));
          }
          await executeOrder({ token, side: signal.reverseTo, quantity: revQty, isAuto: true });
        }
      }
    }

    } // end of else (daily trade limit & loss cooldown check)

    } finally {
      inFlightTokensRef.current.delete(token);
    }
  };

  // Run up to 8 stock evaluations concurrently in parallel
  const CONCURRENCY = Math.max(1, Number(algoConfig.parallelWorkers || 8));
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, tradableTokens.length) }, async () => {
    while (cursor < tradableTokens.length) {
      const idx = cursor++;
      await evaluateTokenWorker(tradableTokens[idx]);
    }
  });
  await Promise.all(workers);
  isRunningCycleRef.current = false;
    })();
  }, [algoEnabled, strategyType, algoConfig, liveTicks, openPositions, totalUnrealizedPnL, instrumentByToken, executeOrder, appendAlgoLog, squareOffAll]);

  useEffect(() => {
    if (!algoEnabled) return;
    cooldownUntilRef.current = {};
  }, [algoConfig.maxOpenPositions, algoConfig.minNseScore, algoConfig.minMcxScore, algoConfig.maxNseTrendPct, algoConfig.maxMcxTrendPct, algoConfig.parallelWorkers, algoConfig.maxCapitalPerStock, algoConfig.maxTotalCapital, algoConfig.stopLossPct, algoConfig.takeProfitPct, algoConfig.atrMultiplier, algoEnabled]);

  useEffect(() => {
    if (!algoEnabled) return;
    const scanLogsForImprovisations = async () => {
      try {
        const saved = JSON.parse(localStorage.getItem("stockvelo_ai_audit_logs_v1") || "[]");
        const missed = saved.filter((x) => x.category === "MISSED" || x.category === "BOTH");
        const execs = saved.filter((x) => x.category === "EXEC_AI" || x.category === "BOTH");
        const vetoCounts = {};
        missed.forEach((m) => { const r = String(m.message || "").split("—")[1]?.trim() || "Veto"; vetoCounts[r] = (vetoCounts[r] || 0) + 1; });
        const topVetoes = Object.entries(vetoCounts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => k + " (" + v + "x)").join("; ") || "None";
        const posSummary = (openPositions || []).map((p) => p.symbol + " " + (p.netQty > 0 ? "LONG" : "SHORT") + " " + Math.abs(p.netQty) + " @ ₹" + Number(p.avgPrice || 0).toFixed(2)).join(", ") || "None";
        const liveCounts = {}; (typeof algoLogs !== "undefined" ? algoLogs : []).forEach((l) => { const m = String(l.message || ""); const k = m.includes("trade score reject") ? "Score < Min" : m.includes("no strategy signal") ? "No Signal" : m.includes("daily max trend exhausted") ? "Max Trend Exhausted" : m.includes("AI Signal Reject:") ? ("LLM Veto: " + (m.split("—")[1]?.trim() || "Other")) : m.includes("AI Signal Confirm:") ? "LLM Confirm" : null; if (k) liveCounts[k] = (liveCounts[k] || 0) + 1; }); const activeLogSummary = Object.entries(liveCounts).sort((a,b) => b[1]-a[1]).map(([k,v]) => k + " (" + v + "x)").join(", ") || "None";
        const recentFills = "Active Stream (" + (typeof algoLogs !== "undefined" ? algoLogs : []).length + " ticks): " + activeLogSummary + "\n" + (execs.filter((x) => x.type === "BUY" || x.type === "SELL").slice(0, 8).map((x) => "[" + x.time + "] " + x.message).join("\n") || "None") + "\nOpen Positions: " + posSummary;
        const brainStats = Object.entries(aiBrain?.strategies || {}).map(([k, s]) => k + ": " + (s.trades || 0) + " trades, Net ₹" + Number(s.netPnL || 0).toFixed(0)).join(" | ");
        const r = await fetch(API_BASE + "/api/ai/strategy-audit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brainStats, topVetoes, recentFills }) });
        const d = await r.json();
        const txt = d?.answer || d?.reply || d?.response;
        if (txt) {
          const prov = d.source || "AI Auditor";
          const hKey = "stockvelo_ai_improviser_history_v1";
          const prevH = JSON.parse(localStorage.getItem(hKey) || "[]");
          const normTxt = String(txt || "").trim(); if (!prevH.some((h) => String(h.text || "").split("Active Stream")[0].trim() === normTxt.split("Active Stream")[0].trim())) { localStorage.setItem(hKey, JSON.stringify([{ id: Date.now(), time: new Date().toLocaleTimeString(), provider: prov, text: normTxt }, ...prevH].slice(0, 30))); }
        }
      } catch {}
    };
    const iv = setInterval(scanLogsForImprovisations, 120000);
    return () => clearInterval(iv);
  }, [algoEnabled, openPositions, aiBrain, algoLogs]);

  
  useEffect(() => {
    const enforceMcxOnlyWindow = () => {
      const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const mins = ist.getHours() * 60 + ist.getMinutes();
      if (mins >= 930 && mins <= 1405) {
        setInstruments((prev) => {
          const mcxInsts = prev.filter((i) => String(i?.exchange || "").toUpperCase() === "MCX");
          return mcxInsts.length > 0 && mcxInsts.length !== prev.length ? mcxInsts : prev;
        });
        setAlgoConfig((prev) => {
          const filtered = (prev.selectedTokens || []).filter((t) => {
            const info = instrumentByToken.get(String(t));
            return String(info?.exchange || "").toUpperCase() === "MCX";
          });
          if (filtered.length !== (prev.selectedTokens || []).length) {
            return { ...prev, selectedTokens: filtered };
          }
          return prev;
        });
      }
    };
    enforceMcxOnlyWindow();
    const id = setInterval(enforceMcxOnlyWindow, 5000);
    return () => clearInterval(id);
  }, [instrumentByToken]);

  useEffect(() => {
    const M = new Set(["GOLD","GOLDM","GOLDTEN","SILVER","SILVERM","SILVERMIC","COPPER","ZINC","LEAD","ALUMINIUM","CRUDEOIL","NATURALGAS"]);
    const id = setInterval(() => {
      if (Date.now() - eodSquareOffLockRef.current < 8000) return;
      const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const dow = d.getDay();
      if (dow === 0 || dow === 6) return;
      const mins = d.getHours() * 60 + d.getMinutes();
      const curOpen = openPositionsRef.current || [];
      if (!curOpen.length) return;
      const due = curOpen.filter((p) => {
        if (String(p.productType || "").toUpperCase() !== "INTRADAY" || !p.netQty) return false;
        const isMcx = String(p.exchange || "").toUpperCase() === "MCX" || M.has(String(p.symbol || "").toUpperCase());
        return (!isMcx && mins >= 910) || (isMcx && mins >= 1395);
      });
      if (!due.length) return;
      eodSquareOffLockRef.current = Date.now();
      due.forEach((p) => {
        const inst = instrumentByToken.get(String(p.token)) || { token: p.token, symbol: p.symbol, tradingSymbol: p.tradingSymbol || p.symbol, exchange: p.exchange || "NSE" };
        const closeSide = p.netQty > 0 ? "SELL" : "BUY";
        const closeQty = Math.abs(Number(p.netQty));
        appendAlgoLog("EOD RMS Square-Off (3:10 PM IST Buffer): closing " + p.symbol + " (" + closeSide + " " + closeQty + ")", "WARN");
        executeOrder({ token: p.token, side: closeSide, quantity: closeQty, type: "MARKET", product: "INTRADAY", price: 0, isAuto: true, symbol: p.symbol, tradingSymbol: p.tradingSymbol || p.symbol, exchange: p.exchange || "NSE" });
      });
    }, 3000);
    return () => clearInterval(id);
  }, [instrumentByToken, executeOrder, appendAlgoLog]);

  const earlyMoverLoadedRef = useRef(new Set());
  useEffect(() => {
    const id = setInterval(() => {
      const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const dow = ist.getDay();
      if (dow === 0 || dow === 6) return;
      const mins = ist.getHours() * 60 + ist.getMinutes();
      if (mins < 555 || mins > 585) return;
      const maxTrend = Number(algoConfig.maxDayTrendPct || 3.2);
      const earlyHits = [];
      Object.entries(liveTicks || {}).forEach(([tok, tk]) => {
        if (earlyMoverLoadedRef.current.has(String(tok))) return;
        const info = instrumentByToken.get(String(tok));
        if (!info || String(info.exchange || "").toUpperCase() !== "NSE") return;
        const ltp = Number(tk?.ltp || 0);
        const open = Number(tk?.open || 0);
        const vwap = Number(tk?.vwap || 0);
        const pct = Number(tk?.pctChange || 0);
        const imb = Number(tk?.buySellImbalance || 0);
        const effOpen = open > 0 ? open : Number(tk?.prevClose || 0); const isBullEarly = ltp > effOpen && (vwap <= 0 || ltp > vwap) && pct >= 0.5 && pct <= maxTrend; const isBearEarly = ltp < effOpen && (vwap <= 0 || ltp < vwap) && pct <= -0.5 && pct >= -maxTrend; if (ltp >= 40 && effOpen > 0 && (isBullEarly || isBearEarly)) {
          earlyMoverLoadedRef.current.add(String(tok));
          earlyHits.push({ token: String(tok), symbol: info.symbol, pct });
        }
      });
      if (earlyHits.length > 0) {
        setAlgoConfig((prev) => ({
          ...prev,
          selectedTokens: [...new Set([...(prev.selectedTokens || []).map(String), ...earlyHits.map((h) => h.token)])].slice(-45),
        }));
        appendAlgoLog("9:15 AM Early-Mover Watchlist Added: " + earlyHits.map((h) => h.symbol + " (" + (h.pct >= 0 ? "+" : "") + h.pct.toFixed(2) + "% vs Open/VWAP)").join(", "), "BUY");
      }
    }, 5000);
    return () => clearInterval(id);
  }, [liveTicks, instrumentByToken, algoConfig.maxDayTrendPct, appendAlgoLog]);

  useEffect(() => {
    const id = setInterval(() => {
      const slPct = Number(algoConfig.hardStopLossPct);
      if (!Number.isFinite(slPct) || slPct <= 0) return;
      const curOpen = openPositionsRef.current || [];
      curOpen.forEach((p) => {
        if (!p.netQty || !p.avgPrice) return;
        const ltp = Number(getStockPrice(p.token) || 0);
        if (ltp <= 0) return;
        const movePct = p.netQty > 0 ? ((ltp - p.avgPrice) / p.avgPrice) * 100 : ((p.avgPrice - ltp) / p.avgPrice) * 100;
        if (!window.__svPeakMoveByTok) window.__svPeakMoveByTok = {};
        if (!window.__svEntryTsByTok) window.__svEntryTsByTok = {};
        const tokKey = String(p.token);
        if (!window.__svEntryTsByTok[tokKey]) {
          const ordMatch = (orders || []).find((o) => String(o.token) === tokKey && (o.status === "EXECUTED" || o.executionPrice > 0));
          window.__svEntryTsByTok[tokKey] = ordMatch?.timestamp ? new Date(ordMatch.timestamp).getTime() : Date.now();
        }
        window.__svPeakMoveByTok[tokKey] = Math.max(Number(window.__svPeakMoveByTok[tokKey] || 0), movePct);
        const peakPct = Number(window.__svPeakMoveByTok[tokKey] || 0);
        const heldMins = (Date.now() - Number(window.__svEntryTsByTok[tokKey] || Date.now())) / 60000;
        const stagLimitMins = Number(algoConfig.stagnantExitMins ?? 45);
        const stagBandPct = slPct * 0.30;
        const beTriggerPct = slPct * 0.65;
        const beFloorPct = Number((slPct * 0.13).toFixed(2));
        const closeSide = p.netQty > 0 ? "SELL" : "BUY";
        const closeQty = Math.abs(Number(p.netQty));
        if (movePct <= -slPct) {
          delete window.__svPeakMoveByTok[tokKey]; delete window.__svEntryTsByTok[tokKey];
          appendAlgoLog("Global Stop-Loss Guard (" + movePct.toFixed(2) + "% <= -" + slPct + "%): closing " + p.symbol + " (" + closeSide + " " + closeQty + ")", "WARN");
          executeOrder({ token: p.token, side: closeSide, quantity: closeQty, type: "MARKET", product: p.productType || "INTRADAY", price: 0, isAuto: true, symbol: p.symbol, tradingSymbol: p.tradingSymbol || p.symbol, exchange: p.exchange || "NSE" });
        } else if (peakPct >= beTriggerPct && movePct <= beFloorPct) {
          delete window.__svPeakMoveByTok[tokKey]; delete window.__svEntryTsByTok[tokKey];
          appendAlgoLog("Breakeven Profit Lock (peaked +" + peakPct.toFixed(2) + "%, locked +" + movePct.toFixed(2) + "%): closing " + p.symbol, "INFO");
          executeOrder({ token: p.token, side: closeSide, quantity: closeQty, type: "MARKET", product: p.productType || "INTRADAY", price: 0, isAuto: true, symbol: p.symbol, tradingSymbol: p.tradingSymbol || p.symbol, exchange: p.exchange || "NSE" });
        } else if (stagLimitMins > 0 && heldMins >= stagLimitMins && Math.abs(movePct) <= stagBandPct) {
          delete window.__svPeakMoveByTok[tokKey]; delete window.__svEntryTsByTok[tokKey];
          appendAlgoLog("Time-Stop Stagnant Exit (" + p.symbol + " held " + Math.round(heldMins) + "m >= " + stagLimitMins + "m within ±" + stagBandPct.toFixed(2) + "%): freeing capital", "INFO");
          executeOrder({ token: p.token, side: closeSide, quantity: closeQty, type: "MARKET", product: p.productType || "INTRADAY", price: 0, isAuto: true, symbol: p.symbol, tradingSymbol: p.tradingSymbol || p.symbol, exchange: p.exchange || "NSE" });
        }
      });
    }, 2000);
    return () => clearInterval(id);
  }, [algoConfig.hardStopLossPct, getStockPrice, executeOrder, appendAlgoLog]);

  const nseOpeningFetchedRef = useRef("");
  useEffect(() => {
    const id = setInterval(async () => {
      const ist = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      if (ist.getDay() === 0 || ist.getDay() === 6) return;
      const mins = ist.getHours() * 60 + ist.getMinutes();
      if (mins < 555 || mins > 580) return;
      const todayKey = ist.toLocaleDateString("en-CA") + "_" + Math.floor(mins / 5);
      if (nseOpeningFetchedRef.current === todayKey) return;
      nseOpeningFetchedRef.current = todayKey;
      try {
        const res = await fetch(API_BASE + "/api/nse-opening-movers");
        const data = await res.json();
        const maxT = Number(algoConfig.maxDayTrendPct || algoConfig.maxNseTrendPct || 5);
        const picks = (data?.movers || []).filter((m) => Number(m.pctChange || 0) >= 0.8 && Number(m.pctChange || 0) <= maxT);
        if (picks.length > 0) {
          setInstruments((prev) => { const seen = new Set(prev.map((p) => String(p.token))); const add = picks.filter((p) => !seen.has(String(p.token))).map((p) => ({ ...p, fallbackPrice: p.ltp || 0 })); return [...add, ...prev]; });
          setAlgoConfig((prev) => ({ ...prev, selectedTokens: [...new Set([...picks.map((p) => String(p.token)), ...(prev.selectedTokens || []).map(String)])].slice(0, 45) }));
          appendAlgoLog("9:15 AM Early-Mover Watchlist Added (NSE Opening Gainers): " + picks.map((p) => p.symbol + " (+" + Number(p.pctChange).toFixed(2) + "%)").join(", "), "BUY");
        }
      } catch {}
    }, 10000);
    return () => clearInterval(id);
  }, [algoConfig.maxDayTrendPct, algoConfig.maxNseTrendPct, appendAlgoLog]);

  const seededTokensRef = useRef(new Set());
  const seedAttemptsRef = useRef({});
  const seedHistoricalCandles = useCallback(async (tokensToSeed) => {
    const unseeded = [...new Set(tokensToSeed.map(String))]
      .filter((t) => t !== "99926000" && t !== "99926009" && !seededTokensRef.current.has(t) && (seedAttemptsRef.current[t] || 0) < 2)
      .slice(-15);
    if (!unseeded.length) return;
    const exchangeByToken = {};
    unseeded.forEach((t) => {
      seedAttemptsRef.current[t] = (seedAttemptsRef.current[t] || 0) + 1;
      const info = instrumentByToken.get(t);
      if (info?.exchange) exchangeByToken[t] = info.exchange;
    });
    try {
      if (window.__svSeedingCandles) return;
    window.__svSeedingCandles = true;
    const res = await fetch(API_BASE + "/api/market/candles/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(angelAuthToken ? { "x-angel-token": angelAuthToken } : {}) },
        body: JSON.stringify({ tokens: unseeded, exchangeByToken }),
      });
      const data = await res.json();
      if (data.success && data.historyMap) {
        Object.entries(data.historyMap).forEach(([tok, closes]) => {
          seededTokensRef.current.add(String(tok));
          if (Array.isArray(closes) && closes.length > 0) {
            const existing = priceHistoryRef.current[tok] || [];
            priceHistoryRef.current[tok] = [...closes, ...existing].slice(-50);
          }
        });
        setLiveTicks((prev) => ({ ...prev }));
        appendAlgoLog("Warmed up 50-bar 5m historical candles for " + data.seededCount + " stocks (EMA/RSI/ADX ready)", "INFO");
      }
    } catch (err) {
      console.error("Candle seed error:", (err?.message || String(err)));
    } finally {
      window.__svSeedingCandles = false;
    }
  }, [angelAuthToken, appendAlgoLog, instrumentByToken]);

  useEffect(() => {
    const _istPrune = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    const _pruneMins = _istPrune.getHours() * 60 + _istPrune.getMinutes();
    if (_pruneMins >= 930 && _pruneMins <= 1405 && algoConfig.selectedTokens.length > 0) {
      const mcxOnly = algoConfig.selectedTokens.filter((t) => {
        const info = instrumentByToken.get(String(t));
        return String(info?.exchange || "").toUpperCase() === "MCX";
      });
      if (mcxOnly.length > 0 && mcxOnly.length !== algoConfig.selectedTokens.length) {
        setAlgoConfig((prev) => ({ ...prev, selectedTokens: mcxOnly }));
      }
    }
    if (algoEnabled && algoConfig.selectedTokens.length > 0) {
      seedHistoricalCandles(algoConfig.selectedTokens);
    }
  }, [algoEnabled, algoConfig.selectedTokens, seedHistoricalCandles]);

  
  const loadSectorPresets = useCallback(async (nextSector) => {
    try {
      const _istClosed = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const _closedMins = _istClosed.getHours() * 60 + _istClosed.getMinutes();
      const _isWeekend = _istClosed.getDay() === 0 || _istClosed.getDay() === 6;
      if (_isWeekend || _closedMins < 535 || _closedMins > 1410) return;
        const _istScan = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
        const _scanMins = _istScan.getHours() * 60 + _istScan.getMinutes();
        const _isPostNseMcxWindow = _scanMins >= 930 && _scanMins <= 1405; // 3:30 PM - 11:25 PM IST

      const res = await fetch(API_BASE + "/api/strategy/scan?strategy=" + encodeURIComponent(strategyType) + "&sector=" + encodeURIComponent((_isPostNseMcxWindow ? "MCX_COMMODITIES" : nextSector)) + "&limit=40");
      const data = await res.json();
      if (!data.success || !Array.isArray(data.candidates)) return;
      setInstruments((prev) => {
        const existing = new Set(prev.map((i) => i.token));
        const added = data.candidates
          .filter((c) => !existing.has(c.token))
          .map((c) => ({
            token: c.token,
            exchange: c.exchange || "NSE",
            symbol: c.symbol,
            tradingSymbol: c.tradingSymbol,
            name: c.name,
            tradable: true,
            fallbackPrice: c.quote?.ltp || 0,
          }));
        const seedTicks = {};
        (data.candidates || []).forEach((c) => {
          if (c.token && Number(c.quote?.ltp || 0) > 0) {
            seedTicks[String(c.token)] = { ltp: Number(c.quote.ltp), pctChange: Number(c.quote.pctChange || 0), volume: Number(c.quote.volume || 0), open: Number(c.quote.open || c.quote.ltp), high: Number(c.quote.high || c.quote.ltp), low: Number(c.quote.low || c.quote.ltp), close: Number(c.quote.close || c.quote.ltp) };
            if (!priceHistoryRef.current[String(c.token)]) priceHistoryRef.current[String(c.token)] = [];
            priceHistoryRef.current[String(c.token)].push(Number(c.quote.ltp));
            if (priceHistoryRef.current[String(c.token)].length > 120) priceHistoryRef.current[String(c.token)].shift();
          }
        });
        if (Object.keys(seedTicks).length > 0) {
          setLiveTicks((prev) => ({ ...prev, ...seedTicks }));
        }
        setAlgoConfig((prev) => {
          const allTokens = new Set([...prev.selectedTokens, ...added.map((c) => c.token)]);
          return { ...prev, selectedTokens: Array.from(allTokens) };
        });
        return [...added, ...prev].slice(0, 120);
      });
      setLiveTicks((prev) => {
        const next = { ...prev };
        data.candidates.forEach((c) => {
          if (c.quote && c.quote.ltp > 0) {
            next[c.token] = { ...(prev[c.token] || {}), ...c.quote, timestamp: new Date().toLocaleTimeString() };
          }
        });
        return next;
      });
    } catch (err) {
      console.error("Sector preset load error:", (err?.message || String(err)));
    }
  }, [strategyType]);

  const runAutoMarketScan = useCallback(async () => {
    const _scanIst = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    if (_scanIst.getDay() === 0 || _scanIst.getDay() === 6) return;
    try {
      const res = await fetch(API_BASE + "/api/strategy/scan?strategy=" + strategyType + "&sector=" + encodeURIComponent(marketSector || "MULTI_ASSET") + "&limit=10");
      const data = await res.json();
      if (!data.success || !Array.isArray(data.candidates)) return;

      setInstruments((prev) => {
        const existing = new Map(prev.map((i) => [i.token, i]));
        const added = new Array();
        data.candidates.forEach((c) => {
          if (!existing.has(c.token)) {
            added.push({
              token: c.token,
              exchange: c.exchange || "NSE",
              symbol: c.symbol,
              tradingSymbol: c.tradingSymbol,
              name: c.name,
              fallbackPrice: c.quote?.ltp || 0,
              tradable: true,
            });
          }
        });
        const merged = [...added, ...prev];
        if (added.length > 0) syncWatchlistWithBackend(merged);
        setAlgoConfig((prev) => {
          const allTokens = new Set([...prev.selectedTokens, ...added.map((c) => c.token)]);
          return { ...prev, selectedTokens: Array.from(allTokens) };
        });
        return merged;
      });

      setLiveTicks((prev) => {
        const next = { ...prev };
        data.candidates.forEach((c) => {
          if (c.quote && c.quote.ltp > 0) {
            const q = c.quote;
            priceHistoryRef.current[c.token] = [q.open || q.ltp, q.vwap || q.ltp, q.ltp];
            next[c.token] = {
              ...q,
              orbHigh: q.high || q.ltp * 1.004,
              orbLow: q.low || q.ltp * 0.996,
              timestamp: new Date().toLocaleTimeString(),
            };
          }
        });
        return next;
      });

      const sorted = strategyType === "TOP_RISING_REVERSAL" ? [...data.candidates].sort((a, b) => (b.quote?.pctChange ?? 0) - (a.quote?.pctChange ?? 0)) : data.candidates;
      const scannedTokens = sorted.map((c) => c.token);
      seedHistoricalCandles(scannedTokens);
      setAlgoConfig((prev) => ({
        ...prev,
        selectedTokens: Array.from(new Set([...scannedTokens, ...prev.selectedTokens])).slice(0, 120),
      }));
      appendAlgoLog("SmartAPI Scanner loaded: " + data.candidates.map((c) => c.symbol + (c.quote?.ltp ? " (₹" + c.quote.ltp + ")" : "")).join(", "), "INFO");
    } catch (err) {
      appendAlgoLog("Scanner error: " + (err?.message || String(err)), "ERROR");
    }
  }, [strategyType, marketSector, isLive, appendAlgoLog]);

  useEffect(() => {
    if (!algoEnabled || !autoScanEnabled) return;
    runAutoMarketScan();
    const timer = setInterval(runAutoMarketScan, 30000);
    return () => clearInterval(timer);
  }, [algoEnabled, autoScanEnabled, runAutoMarketScan]);

  
    // Evening MCX-only token sync: drop known NSE tokens after 3:30 PM IST and seed MCX contracts if empty
  useEffect(() => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    const m = d.getHours() * 60 + d.getMinutes();
    if (m >= 930 && m <= 1405) {
      const M = new Set(["GOLD","GOLDM","GOLDTEN","SILVER","SILVERM","SILVERMIC","COPPER","ZINC","LEAD","ALUMINIUM","CRUDEOIL","NATURALGAS"]);
      const mcxList = instruments.filter((i) => i.exchange === "MCX" || M.has(String(i.symbol || "").toUpperCase())).map((i) => String(i.token));
      setAlgoConfig((prev) => {
        const kept = (prev.selectedTokens || []).filter((t) => {
          const info = instrumentByToken.get(String(t));
          if (!info) return true;
          return info.exchange === "MCX" || M.has(String(info.symbol || "").toUpperCase());
        });
        const next = kept.length > 0 ? kept : (mcxList.length > 0 ? mcxList : prev.selectedTokens);
        return JSON.stringify(next) === JSON.stringify(prev.selectedTokens) ? prev : { ...prev, selectedTokens: next };
      });
    }
  }, [instruments, instrumentByToken]);

  const allActiveTokenKey = Array.from(
    new Set([
      ...openPositions.map((p) => String(p.token)),
      ...(algoConfig.selectedTokens || []).map((t) => String(t)),
      ...instruments.map((i) => String(i.token)),
    ].filter(Boolean))
  ).slice(0, 450).sort().join(",");

  useEffect(() => {
    if (!allActiveTokenKey || !isLive) return;
    fetch(API_BASE + "/api/market-feed/watchlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tokens: allActiveTokenKey.split(",") }),
    }).catch(() => {});
  }, [allActiveTokenKey, isLive]);

  // Continuous 5s Emergency Hard Stop-Loss Watchdog across ALL openPositions
  useEffect(() => {
    if (!algoEnabled || !openPositions.length) return;
    const hardSlPct = Number(algoConfig.hardStopLossPct || 0.75);
    const watchdog = setInterval(() => {
      openPositions.forEach((pos) => {
        if (!pos || pos.netQty === 0 || pos.avgPrice <= 0) return;
        const tok = String(pos.token);
        if (inFlightTokensRef.current.has(tok)) return;
        const curLtp = Number(liveTicks[tok]?.ltp || pos.ltp || 0);
        if (curLtp <= 0) return;
        const lossPct = pos.netQty > 0
          ? ((pos.avgPrice - curLtp) / pos.avgPrice) * 100
          : ((curLtp - pos.avgPrice) / pos.avgPrice) * 100;
        if (lossPct >= hardSlPct) {
          if ((exitLockUntilRef.current[tok] || 0) > Date.now()) return; const _wdLock = Number(algoConfig.stagnantExitMins || algoConfig.minWarmupBars || 10) * 60000; exitLockUntilRef.current[tok] = Date.now() + _wdLock; entryLockUntilRef.current[tok] = Date.now() + _wdLock; inFlightTokensRef.current.add(tok);
          const exitSide = pos.netQty > 0 ? "SELL" : "BUY";
          const exitQty = Math.abs(pos.netQty);
          appendAlgoLog("WATCHDOG HARD STOP-LOSS: " + exitSide + " " + exitQty + " " + pos.symbol + " @ ₹" + curLtp.toFixed(2) + " (-" + lossPct.toFixed(2) + "% >= " + hardSlPct + "%)", exitSide);
          executeOrder({ token: tok, side: exitSide, quantity: exitQty, price: curLtp, symbol: pos.symbol, product: pos.productType || productType, isAuto: true })
            .then((ok) => {
              if (ok) {
                const realized = pos.netQty > 0 ? (curLtp - pos.avgPrice) * exitQty : (pos.avgPrice - curLtp) * exitQty;
                const usedRegime = activeRegimeByTokenRef.current[tok] || strategyType;
                setAiBrain((prevBrain) => recordTradeOutcome(prevBrain, { symbol: pos.symbol, regime: usedRegime, strategyMode: strategyType, realizedPnL: realized, reason: "Watchdog Hard Stop-Loss" }));
                consecutiveLossRef.current += 1; lastConsecutiveLossAtRef.current = Date.now();
                delete peakPriceByTokenRef.current[tok];
                appendAlgoLog("AI Brain Learned Loss: " + pos.symbol + " (" + usedRegime + ") ₹" + realized.toFixed(2) + " — streak #" + consecutiveLossRef.current, "WARN");
              }
            })
            .finally(() => { inFlightTokensRef.current.delete(tok); });
        }
      });
    }, 5000);
    return () => clearInterval(watchdog);
  }, [algoEnabled, openPositions, liveTicks, algoConfig.hardStopLossPct, productType, executeOrder, appendAlgoLog]);

  // 3:12 PM IST (NSE) & 11:15 PM IST (MCX Evening) Automatic Intraday Square-Off Safeguards
  const squaredOffDateRef = useRef("");
  const mcxSquaredOffDateRef = useRef("");
  useEffect(() => {
    const MCX_SET = new Set(["GOLD", "GOLDM", "GOLDTEN", "SILVER", "SILVERM", "SILVERMIC", "COPPER", "ZINC", "LEAD", "ALUMINIUM", "CRUDEOIL", "NATURALGAS"]);
    const isMcxPos = (p) => {
      const inst = instrumentByToken.get(String(p.token));
      return inst?.exchange === "MCX" || MCX_SET.has(String(p.symbol || "").toUpperCase());
    };
    const timer = setInterval(() => {
      const intradayOpen = openPositions.filter((p) => p.productType === "INTRADAY");
      if (!intradayOpen.length) return;
      const istNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const hh = istNow.getHours();
      const mm = istNow.getMinutes();
      const dayKey = istNow.toDateString();

      if ((hh === 15 && mm >= 12 && mm <= 25) && squaredOffDateRef.current !== dayKey) {
        const nseOpen = intradayOpen.filter((p) => !isMcxPos(p));
        if (nseOpen.length > 0) {
          squaredOffDateRef.current = dayKey;
          appendAlgoLog("3:12 PM IST NSE Intraday Cutoff — Squaring off " + nseOpen.length + " NSE INTRADAY positions!", "SELL");
          nseOpen.forEach((pos) => {
            executeOrder({
              token: pos.token,
              side: pos.netQty > 0 ? "SELL" : "BUY",
              quantity: Math.abs(pos.netQty),
              product: "INTRADAY",
              isAuto: true,
            });
          });
        }
      }

      if ((hh === 23 && mm >= 15 && mm <= 28) && mcxSquaredOffDateRef.current !== dayKey) {
        const mcxOpen = intradayOpen.filter((p) => isMcxPos(p));
        if (mcxOpen.length > 0) {
          mcxSquaredOffDateRef.current = dayKey;
          appendAlgoLog("11:15 PM IST MCX Evening Cutoff — Squaring off " + mcxOpen.length + " MCX INTRADAY positions!", "SELL");
          mcxOpen.forEach((pos) => {
            executeOrder({
              token: pos.token,
              side: pos.netQty > 0 ? "SELL" : "BUY",
              quantity: Math.abs(pos.netQty),
              product: "INTRADAY",
              isAuto: true,
            });
          });
        }
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [openPositions, executeOrder, appendAlgoLog, instrumentByToken]);

  const simulateRegimeTick = (mode) => {
    const tradableTokens = instruments.filter((i) => i.tradable && i.token !== "99926000").slice(0, 8).map((i) => i.token);
    if (tradableTokens.length > 0 && (!algoConfig.selectedTokens || algoConfig.selectedTokens.length === 0)) {
      setAlgoConfig((prev) => ({ ...prev, selectedTokens: tradableTokens }));
    }
    setLiveTicks((prev) => {
      const updated = { ...prev };
      const targetTokens = Array.from(new Set([...(algoConfig.selectedTokens || []), ...instruments.filter((i) => i.tradable).map((i) => i.token)]));
      targetTokens.forEach((tok) => {
        const inst = instrumentByToken.get(tok);
        if (!inst || !inst.tradable) return;
        const base = prev[inst.token]?.ltp ?? inst.fallbackPrice ?? 1000;
        const isUp = mode === 'BREAKOUT' || mode === 'PROFIT';
        const step = mode === 'BREAKOUT' ? 1.012 : mode === 'PROFIT' ? 1.022 : 0.982;
        const nextLtp = Number((base * step).toFixed(2));
        const ramp = Array.from({ length: 55 }, (_, idx) => {
          const frac = (idx - 54) / 55;
          const mult = isUp ? (1 + frac * 0.03) : (1 - frac * 0.03);
          return Number((base * mult).toFixed(2));
        });
        const nextHist = [...ramp, nextLtp];
        priceHistoryRef.current[inst.token] = nextHist.slice(-60);
        updated[inst.token] = {
          ...(prev[inst.token] || {}),
          token: inst.token,
          ltp: nextLtp,
          vwap: Number((isUp ? nextLtp * 0.992 : nextLtp * 1.008).toFixed(2)),
          orbHigh: Number((base * 1.004).toFixed(2)),
          orbLow: Number((base * 0.995).toFixed(2)),
          volRatio: 2.1,
          open: prev[inst.token]?.open || base,
          high: Math.max(prev[inst.token]?.high || nextLtp, nextLtp),
          low: Math.min(prev[inst.token]?.low || nextLtp, nextLtp),
          change: nextLtp - base,
          pctChange: (step - 1) * 100,
          totalBuyQty: isUp ? 92000 : 35000,
          totalSellQty: isUp ? 36000 : 91000,
          buySellImbalance: isUp ? 42.5 : -42.5,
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
setOrders(new Array());
};
  useEffect(() => {
    if (!Array.isArray(openPositions) || openPositions.length === 0) return;
    const t = setTimeout(() => {
      syncWatchlistWithBackend(openPositions.map((p) => ({ token: p.token })));
    }, 800);
    return () => clearTimeout(t);
  }, [openPositions.length]);
  useEffect(() => {
    syncWatchlistWithBackend([{ token: "99926000" }, { token: "99926009" }]);
  }, []);
    const [angelProfile, setAngelProfile] = useState(null);
  useEffect(() => {
    fetch(API_BASE + '/api/user/profile', {
      headers: {
        ...(angelAuthToken ? { 'x-angel-token': angelAuthToken } : {}),
        ...(angelClientId ? { 'x-client-id': angelClientId } : {}),
      },
    })
      .then((r) => r.json())
      .then((d) => { if (d && d.success && d.profile) setAngelProfile(d.profile); })
      .catch(() => {}).finally(() => { ordersHydratedRef.current = true; });
  }, [angelAuthToken, angelClientId]);
  const [liveHoldings, setLiveHoldings] = useState([]);
  const [holdingsLoading, setHoldingsLoading] = useState(false);
  const refreshLiveHoldings = useCallback(async () => {
    setHoldingsLoading(true);
    try {
      const res = await fetch(API_BASE + "/api/live/holdings", {
        headers: angelAuthToken ? { "x-angel-token": angelAuthToken } : {},
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.holdings)) {
        setLiveHoldings(data.holdings);
      }
    } catch {} finally {
      setHoldingsLoading(false);
    }
  }, [angelAuthToken]);
  useEffect(() => { refreshLiveHoldings(); }, [refreshLiveHoldings]);
  const dedupArchiveList = (arr) => { const m = new Map(); (arr || []).forEach((it) => { const dk = String(it.token) + "_" + String(it.productType) + "_" + String(it.closedDate) + "_" + Math.round(Number(it.realizedPnL || 0) * 100); const prev = m.get(dk); if (!prev || (Number(it.avgPrice) !== Number(it.exitPrice) && Number(prev.avgPrice) === Number(prev.exitPrice))) m.set(dk, it); }); return Array.from(m.values()).sort((a,b)=>new Date(b.closedAt||0).getTime()-new Date(a.closedAt||0).getTime()); };
  const [closedArchive, setClosedArchive] = useState([]);
  useEffect(() => {
    let active = true;
    const loadArchive = () => {
      fetch(API_BASE + "/api/closed-positions?mode=" + tradingMode)
        .then((r) => r.json())
        .then((d) => { if (active && d && d.success && Array.isArray(d.items)) { const dedup = new Map(); d.items.forEach((it) => { const dk = String(it.token) + "_" + String(it.productType) + "_" + String(it.closedDate) + "_" + Math.round(Number(it.realizedPnL || 0) * 100); const prev = dedup.get(dk); if (!prev || (Number(it.avgPrice) !== Number(it.exitPrice) && Number(prev.avgPrice) === Number(prev.exitPrice))) dedup.set(dk, it); }); setClosedArchive(Array.from(dedup.values())); } })
        .catch(() => { if (active) setTimeout(loadArchive, 2500); });
    };
    loadArchive();
    return () => { active = false; };
  }, [tradingMode]);

  useEffect(() => {
    if (!Array.isArray(orders) || orders.length === 0) return;
    const histMap = {};
    [...orders].reverse().forEach((o) => {
      if (o.status !== "EXECUTED") return;
      const prod = (o.productType || "DELIVERY").toUpperCase();
      const _oDate = new Date(o.timestamp || Date.now()).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const key = o.token + "_" + prod + "_" + _oDate;
      const cur = histMap[key] || { key, token: o.token, symbol: o.symbol, productType: prod, netQty: 0, avgPrice: 0, entryAvgPrice: 0, exitPrice: 0, realizedPnL: 0, lastTs: o.timestamp, lastTimeStr: o.time || "" };
      const qty = Number(o.quantity);
      const price = Number(o.executionPrice);
      cur.lastTs = o.timestamp || cur.lastTs;
      if (o.time) cur.lastTimeStr = o.time;
      if (o.side === "BUY") {
        if (cur.netQty >= 0) {
          const totalCost = cur.netQty * cur.avgPrice + qty * price;
          cur.netQty += qty;
          cur.avgPrice = cur.netQty > 0 ? totalCost / cur.netQty : 0;
        } else {
          const closeQty = Math.min(qty, Math.abs(cur.netQty));
          cur.entryAvgPrice = cur.avgPrice;
          cur.realizedPnL += (cur.avgPrice - price) * closeQty;
          cur.exitPrice = price;
          cur.netQty += qty;
          if (cur.netQty > 0) cur.avgPrice = price;
          else if (cur.netQty === 0) cur.avgPrice = 0;
        }
      } else {
        if (cur.netQty <= 0) {
          const totalProceeds = Math.abs(cur.netQty) * cur.avgPrice + qty * price;
          cur.netQty -= qty;
          cur.avgPrice = Math.abs(cur.netQty) > 0 ? totalProceeds / Math.abs(cur.netQty) : 0;
        } else {
          const closeQty = Math.min(qty, cur.netQty);
          cur.entryAvgPrice = cur.avgPrice;
          cur.realizedPnL += (price - cur.avgPrice) * closeQty;
          cur.exitPrice = price;
          cur.netQty -= qty;
          if (cur.netQty < 0) cur.avgPrice = price;
          else if (cur.netQty === 0) cur.avgPrice = 0;
        }
      }
      histMap[key] = cur;
    });
    const closedFromOrders = Object.values(histMap).filter((p) => p.netQty === 0 && Math.abs(p.realizedPnL || 0) > 0);
    if (closedFromOrders.length > 0) {
      setClosedArchive((prev) => {
        const seen = new Set(prev.map((x) => x.archiveKey)); const seenSymDate = new Set(prev.map((x) => x.tradingMode+"_"+x.productType+"_"+x.token+"_"+x.closedDate));
        const additions = [];
        closedFromOrders.forEach((p) => {
          const _rawTs = p.lastTs || (p.lastTimeStr ? new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})+" "+p.lastTimeStr : Date.now()); const dt = isNaN(new Date(_rawTs).getTime()) ? new Date() : new Date(_rawTs);
          const dStr = dt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
          const tStr = p.lastTimeStr || dt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
          const archiveKey = String(p.token) + "_" + p.productType + "_" + dStr + "_" + Math.round(p.realizedPnL * 100);
          if (!seen.has(archiveKey) && !seenSymDate.has(tradingMode+"_"+p.productType+"_"+p.token+"_"+dStr)) {
            seen.add(archiveKey);
            additions.push({
              archiveKey,
              mode: tradingMode,
              productType: p.productType,
              symbol: p.symbol,
              token: String(p.token),
              avgPrice: Number(p.exitPrice || p.avgPrice || 0),
              exitPrice: Number(p.exitPrice || p.avgPrice || 0),
              realizedPnL: Number(p.realizedPnL || 0),
              closedDate: dStr,
              closedTime: tStr,
            });
          }
        });
        return additions.length > 0 ? dedupArchiveList([...additions, ...prev]) : prev;
      });
    }
  }, [orders, tradingMode]);

  useEffect(() => {
    const closedNow = positions.filter((p) => p.netQty === 0 && (Math.abs(p.realizedPnL || 0) > 0 || p.avgPrice > 0));
    if (!closedNow.length) return;
    const istDate = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const istTime = new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" });
    const toSync = [];
    setClosedArchive((prev) => {
      const seen = new Set(prev.map((x) => x.archiveKey));
      let next = prev;
      closedNow.forEach((p) => {
        const key = tradingMode + "_" + p.productType + "_" + p.token + "_" + istDate;
        if (!seen.has(key)) {
          seen.add(key);
          const rec = {
            archiveKey: key,
            mode: tradingMode,
            productType: p.productType,
            symbol: p.symbol,
            token: String(p.token),
            avgPrice: Number(p.avgPrice || 0),
            exitPrice: Number((orders.filter((o)=>String(o.token)===String(p.token)&&(o.productType||"INTRADAY")===p.productType&&o.status==="EXECUTED").slice(-1)[0]?.executionPrice) || p.exitPrice || p.avgPrice || 0),
            realizedPnL: Number(p.realizedPnL || 0),
            closedDate: istDate,
            closedTime: istTime,
          };
          toSync.push(rec);
          next = [rec, ...next];
        }
      });
      return dedupArchiveList(next);
    });
    if (toSync.length > 0) {
      fetch(API_BASE + "/api/closed-positions/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: toSync }),
      }).catch(() => {});
    }
  }, [positions, tradingMode]);
openPositionsRef.current = openPositions;
const visibleInstruments = useMemo(() => instruments.slice(0, visibleCount), [instruments, visibleCount]);
const tabs = [
{ id: 'home', label: 'Home' }, { id: 'watchlist', label: 'Watchlist' }, { id: 'trade', label: 'Trade' },
{ id: 'positions', label: 'Positions (' + openPositions.length + ')' },
{ id: 'backup', label: 'Backup (' + closedArchive.length + ')' },
{ id: 'strategy', label: algoEnabled ? 'Auto Strategy [ON]' : 'Auto Strategy' },
{ id: 'queue', label: 'Queue (Top 25)' },
{ id: 'ai', label: 'AI Assistant' },
    { id: 'history', label: 'History' },
];
const searchProps = { searchQuery, setSearchQuery, searchResults, setSearchResults, searching, showDropdown, setShowDropdown, addSearchedInstrument, instrumentByToken, tab };
const btnStyle = (active, bg) => ({ background: active ? bg : '#e5e7eb', color: active ? '#fff' : '#111', border: 'none', padding: '6px 10px', borderRadius: 4, fontWeight: 600, cursor: 'pointer' });
const niftyTick = liveTicks['99926000'] || {};
const bankNiftyTick = liveTicks['99926009'] || {};
const niftyLtp = Number(niftyTick.ltp || 0);
const niftyPct = Number(niftyTick.pctChange || 0);
const bankNiftyLtp = Number(bankNiftyTick.ltp || 0);
const bankNiftyPct = Number(bankNiftyTick.pctChange || 0);
const marketRegimeLabel = niftyLtp <= 0 ? 'AWAITING FEED' : niftyPct >= 0.2 ? 'BULLISH' : niftyPct <= -0.2 ? 'BEARISH' : 'SIDEWAYS';
const marketRegimeStyle = marketRegimeLabel === 'BULLISH'
  ? { background: '#dcfce7', color: '#166534', border: '1px solid #86efac' }
  : marketRegimeLabel === 'BEARISH'
  ? { background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }
  : { background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' };
return h('div', { style: { padding: 20, maxWidth: 1000, margin: '0 auto', fontFamily: 'sans-serif', textAlign: 'left' } },
h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 10 } },
  h('h1', { style: { margin: 0 } }, 'StockVelo Trading System'),
  h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '6px 12px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 12 } },
    h('span', null, h('strong', null, 'NIFTY 50: '), niftyLtp > 0 ? '₹' + niftyLtp.toFixed(2) + ' (' + (niftyPct >= 0 ? '+' : '') + niftyPct.toFixed(2) + '%)' : '—'),
    h('span', { style: { color: '#94a3b8' } }, '|'),
    h('span', null, h('strong', null, 'BANK NIFTY: '), bankNiftyLtp > 0 ? '₹' + bankNiftyLtp.toFixed(2) + ' (' + (bankNiftyPct >= 0 ? '+' : '') + bankNiftyPct.toFixed(2) + '%)' : '—'),
    h('span', { style: { ...marketRegimeStyle, padding: '2px 8px', borderRadius: 999, fontWeight: 700, fontSize: 11 } }, marketRegimeLabel)
  )
),
h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 15 } },
h('button', { onClick: startMarketFeed, disabled: isLive }, 'Start Live Feed'),
h('button', { onClick: stopMarketFeed, disabled: !isLive }, 'Stop Live Feed'),
        angelAuthToken
          ? h('button', { onClick: logoutAngelOAuth, style: { background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7', padding: '6px 10px', borderRadius: 4, fontWeight: 600, cursor: 'pointer' } }, (angelProfile?.name ? angelProfile.name + ' (' + angelProfile.clientId + ') ✓ (Logout)' : 'Angel Connected ✓ (Logout)'))
          : h('button', { onClick: () => setShowAngelLoginModal(true), style: { background: '#ea580c', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: 4, fontWeight: 700, cursor: 'pointer' } }, 'Login with Angel One'),
h('div', { style: { marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
h('strong', null, 'Product:'),
h('button', { onClick: () => setProductType('DELIVERY'), style: btnStyle(productType === 'DELIVERY', '#1d4ed8') }, 'DELIVERY'),
h('button', { onClick: () => setProductType('INTRADAY'), style: btnStyle(productType === 'INTRADAY', '#7c3aed') }, 'INTRADAY'),
h('strong', { style: { marginLeft: 6 } }, 'Mode:'),
h('button', { onClick: () => setTradingMode('PAPER'), style: btnStyle(tradingMode === 'PAPER', '#0f766e') }, 'PAPER'),
h('button', { onClick: () => { if (algoEnabled && !window.confirm('Auto Strategy is ON! Switching to LIVE will place real-money orders. Continue?')) return; setTradingMode('LIVE'); }, style: btnStyle(tradingMode === 'LIVE', '#c62828') }, 'LIVE')
)
),
h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
tabs.map((t) =>
h('button', {
key: t.id,
onClick: () => setTab(t.id),
style: { padding: '6px 12px', fontWeight: tab === t.id ? 700 : 400, background: tab === t.id ? '#1f2937' : '#fff', color: tab === t.id ? '#fff' : '#111', border: '1px solid #ccc', borderRadius: 4, cursor: 'pointer' }
}, tab === t.id ? t.label + ' *' : t.label)
)
),
h('div', { style: { marginTop: 20, padding: 15, background: '#f5f6f8', borderRadius: 6 } },
h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, marginBottom: 10 } },
h('span', null, isLive ? 'Live Stream (' + (marketConnected ? 'Connected' : 'Connecting...') + ')' : 'Cached Snapshot'),
h('div', { style: { display: 'flex', gap: 16 } },
h('span', null, 'Holdings: ', h('strong', null, '₹' + totalHoldingsCurrent.toFixed(2))),
          h('span', null, 'Intraday Margin: ', h('strong', { style: { color: '#7c3aed' } }, '₹' + totalIntradayExposure.toFixed(2))),
          tradingMode === 'LIVE' && h('span', { style: { background: '#fef2f2', border: '1px solid #fecaca', padding: '2px 8px', borderRadius: 4 } },
            'Angel Cash: ',
            h('strong', { style: { color: '#b91c1c' } }, liveFunds ? '₹' + liveFunds.availableCash.toFixed(2) : 'Loading...'),
            ' ',
            h('button', { onClick: fetchLiveFunds, style: { fontSize: 10, padding: '1px 5px', cursor: 'pointer' } }, '↻')
          ),
h('strong', null, 'Total ' + tradingMode + ' P&L: ',
h('span', { style: { color: totalPnL >= 0 ? '#0f766e' : '#c62828' } }, (totalPnL >= 0 ? '+' : '') + '₹' + totalPnL.toFixed(2))
),
h('button', { onClick: resetMarginAndPnL, title: 'Reset active Margin & P&L to ₹0 without deleting History or Backup', style: { padding: '2px 8px', fontSize: 11, fontWeight: 600, background: '#fff', color: '#475569', border: '1px solid #cbd5e1', borderRadius: 4, cursor: 'pointer' } }, 'Reset Margin & P&L')
)
),
wsError && h('p', { style: { color: 'red' } }, wsError),
openPositions.length > 0 && tab !== 'positions' && h('div', {
onClick: () => setTab('positions'),
style: { marginBottom: 14, padding: 10, background: '#eef6ff', borderRadius: 6, border: '1px solid #b6d4fe', cursor: 'pointer', fontSize: 13 }
},
h('strong', null, 'Active ' + tradingMode + ' Positions (' + openPositions.length + '):'),
openPositions.map((pos) =>
h('span', { key: pos.key || pos.token, style: { marginLeft: 10 } },
pos.symbol + ': ', h('strong', null, pos.netQty), ' @ ₹' + pos.avgPrice.toFixed(2) + ' (',
h('span', { style: { color: pos.unrealizedPnL >= 0 ? '#0f766e' : '#c62828', fontWeight: 600 } },
(pos.unrealizedPnL >= 0 ? '+' : '') + '₹' + pos.unrealizedPnL.toFixed(2)
),
')'
)
)
),
tab === 'home' && h(HomeTab, { visibleInstruments, instruments, liveTicks, getStockPrice, submitting, executeOrder, scrollContainerRef, sentinelRef, isLoadingMore, searchProps, marketSector, setMarketSector, loadSectorPresets }),
tab === 'watchlist' && h(WatchlistTab, { visibleInstruments, instruments, getStockPrice, removeInstrument, scrollContainerRef, sentinelRef, searchProps }),
tab === 'trade' && h(TradeTab, { tradingMode, productType, setProductType, instruments, getStockPrice, selectedToken, setSelectedToken, orderType, setOrderType, tradeQty, setTradeQty, limitPrice, setLimitPrice, submitting, executeOrder, searchProps, marketSector, setMarketSector, loadSectorPresets, liveHoldings, holdingsLoading, refreshLiveHoldings, liveTicks }),
tab === 'positions' && h(PositionsTab, { tradingMode, positions, openPositions, squareOffAll, executeOrder, totalHoldingsCurrent, totalIntradayExposure, totalUnrealizedPnL, totalRealizedPnL, totalPnL }),
tab === 'backup' && h(BackupTab, { tradingMode, closedArchive, liveSessionGross: totalRealizedPnL, liveSessionCharges: Math.max(0, (totalRealizedPnL + totalUnrealizedPnL) - totalPnL) }),
tab === 'strategy' && h(StrategyTab, { orders, marketSector, setMarketSector, tradingMode, productType, algoEnabled, setAlgoEnabled, strategyType, setStrategyType, algoConfig, setAlgoConfig, instruments, instrumentByToken, priceHistoryRef, liveTicks, algoLogs, setAlgoLogs, appendAlgoLog, simulateRegimeTick, autoScanEnabled, setAutoScanEnabled, runAutoMarketScan, premarketBrief, setPremarketBrief: (val) => { setPremarketBrief(val); try { sessionStorage.setItem('sv_premarket_brief', JSON.stringify(val)); } catch {} }, aiBrain, onResetAiBrain: () => setAiBrain(resetAiBrain()), onLoadCatalystStocks: (cats) => { const valid = (cats || []).filter((c) => c && c.token); if (!valid.length) return; setInstruments((prev) => { const seen = new Set(prev.map((p) => String(p.token))); const add = valid.filter((c) => !seen.has(String(c.token))).map((c) => ({ ...c, fallbackPrice: c.quote?.ltp || 0 })); return [...add, ...prev]; }); setAlgoConfig((prev) => ({ ...prev, selectedTokens: Array.from(new Set([...valid.map((c) => String(c.token)), ...(prev.selectedTokens || [])])).slice(0, 20) })); syncWatchlistWithBackend(valid); appendAlgoLog('Loaded ' + valid.length + ' Pre-Market Catalyst stocks into Auto Strategy watchlist!', 'INFO'); }, squareOffAll, openPositions }),
tab === 'queue' && h(QueueTab, { instruments, liveTicks, priceHistoryRef, openPositions, algoConfig, productType, strategyType, aiBrain }),
tab === 'ai' && h(AiChatTab, { apiBase: API_BASE, tradingMode, angelClientId }),
        tab === 'history' && h(HistoryTab, { tradingMode, orders, clearPaperOrders })
),
      showAngelLoginModal && h("div", {
        style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }
      },
        h("form", {
          onSubmit: submitAngelDirectLogin,
          style: { background: "#fff", padding: 20, borderRadius: 8, width: 320, boxShadow: "0 10px 25px rgba(0,0,0,0.25)" }
        },
          h("h3", { style: { marginTop: 0, marginBottom: 8 } }, "Connect Angel One Account"),
          h("button", {
            type: "button",
            onClick: startAngelOAuthLogin,
            style: { width: "100%", background: "#1d4ed8", color: "#fff", border: "none", padding: "9px 12px", borderRadius: 5, fontWeight: 700, cursor: "pointer", marginBottom: 8 }
          }, "Continue with Angel One OAuth (Production)"),
          h("div", { style: { textAlign: "center", fontSize: 11, color: "#666", marginBottom: 8 } }, "— OR Direct Login (Client ID + MPIN + OTP) —"),
          h("input", {
            required: true,
            placeholder: "Angel One Client ID (e.g. A123456)",
            value: loginForm.clientId,
            onChange: (e) => setLoginForm((p) => ({ ...p, clientId: e.target.value })),
            style: { width: "100%", padding: 8, marginBottom: 8, boxSizing: "border-box" }
          }),
          h("input", {
            required: true,
            type: "password",
            maxLength: 6,
            placeholder: "4-Digit MPIN",
            value: loginForm.mpin,
            onChange: (e) => setLoginForm((p) => ({ ...p, mpin: e.target.value })),
            style: { width: "100%", padding: 8, marginBottom: 8, boxSizing: "border-box" }
          }),
          h("input", {
            required: true,
            maxLength: 6,
            placeholder: "6-Digit Authenticator OTP",
            value: loginForm.otp,
            onChange: (e) => setLoginForm((p) => ({ ...p, otp: e.target.value })),
            style: { width: "100%", padding: 8, marginBottom: 12, boxSizing: "border-box" }
          }),
          h("div", { style: { display: "flex", justifyContent: "flex-end", gap: 8 } },
            h("button", { type: "button", onClick: () => setShowAngelLoginModal(false), style: { padding: "6px 12px" } }, "Cancel"),
            h("button", {
              type: "submit",
              disabled: loginBusy,
              style: { background: "#ea580c", color: "#fff", border: "none", padding: "8px 14px", borderRadius: 4, fontWeight: 700, cursor: "pointer" }
            }, loginBusy ? "Connecting..." : "Connect Account")
          )
        )
      )
);
}
export default App;
