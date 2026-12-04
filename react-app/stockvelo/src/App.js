import React, { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';

const initialStocks = [
  { token: '99926000', symbol: 'NIFTY 50', name: 'Nifty 50 Index', price: 25698.90 },
  { token: '3045', symbol: 'SBIN', name: 'State Bank of India', price: 1126.90 },
  { token: '2885', symbol: 'RELIANCE', name: 'Reliance Industries', price: 1341.60 },
];

const API_BASE = 'http://localhost:4000';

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
              onTick(JSON.parse(event.data));
            } catch (err) {
              console.error('Error parsing market data:', err);
            }
          };

          socket.onerror = () => {
            setIsConnected(false);
            setError('WebSocket connection error');
          };

          socket.onclose = () => setIsConnected(false);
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
  const [stocks, setStocks] = useState(initialStocks);
  const [newToken, setNewToken] = useState('');
  const [newSymbol, setNewSymbol] = useState('');
  const [trades, setTrades] = useState([]);
  const [isLive, setIsLive] = useState(false);
  const [livePrices, setLivePrices] = useState({});
  const [selectedToken, setSelectedToken] = useState('2885');
  const [tradeQty, setTradeQty] = useState(1);

  const handleTick = useCallback((data) => {
    const token = String(data.token).trim();
    setLivePrices(prev => ({
      ...prev,
      [token]: {
        price: data.ltp,
        change: data.change ?? 0,
        pctChange: data.pctChange ?? 0,
        open: data.open,
        high: data.high,
        low: data.low,
        vwap: data.vwap,
        volume: data.volume,
        totalBuyQty: data.totalBuyQty ?? 0,
        totalSellQty: data.totalSellQty ?? 0,
        buySellPressure: data.buySellPressure ?? 0,
        buySellImbalance: data.buySellImbalance ?? 0,
        timestamp: new Date().toLocaleTimeString(),
      }
    }));
  }, []);

  const { isConnected: marketConnected, error: wsError } = useWebSocket(
    'ws://localhost:4000/api/market-feed/wsocket',
    isLive,
    handleTick
  );

  const syncBackendWatchlist = (updatedStocks) => {
    if (!isLive) return;
    fetch(`${API_BASE}/api/market-feed/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokens: updatedStocks.map(s => s.token) }),
    }).catch(err => console.error('Watchlist sync error:', err));
  };

  const addSymbolToWatchlist = (e) => {
    e.preventDefault();
    const cleanToken = newToken.trim();
    const cleanSymbol = newSymbol.trim().toUpperCase();
    if (!cleanToken || !cleanSymbol) return;
    if (stocks.some(s => s.token === cleanToken)) return alert('Token already in watchlist');

    const updated = [...stocks, { token: cleanToken, symbol: cleanSymbol, name: cleanSymbol, price: 0 }];
    setStocks(updated);
    syncBackendWatchlist(updated);
    setNewToken('');
    setNewSymbol('');
  };

  const removeSymbolFromWatchlist = (token) => {
    const updated = stocks.filter(s => s.token !== token);
    setStocks(updated);
    syncBackendWatchlist(updated);
  };

  const startMarketFeed = () => {
    fetch(`${API_BASE}/api/market-feed/start`)
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          setIsLive(true);
          syncBackendWatchlist(stocks);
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

  const getStockPrice = (token) =>
    livePrices[token]?.price ?? stocks.find(s => s.token === token)?.price ?? 0;

  const executePaperTrade = (token, q, type) => {
    const stock = stocks.find(s => s.token === token);
    if (!stock || q <= 0) return;
    const p = getStockPrice(token);
    setTrades(prev => [
      {
        id: Date.now(),
        token,
        symbol: stock.symbol,
        type,
        quantity: q,
        entryPrice: p,
        total: q * p,
        date: new Date().toLocaleString(),
      },
      ...prev,
    ]);
  };

  // Compute live Paper Trading Positions & Unrealized P&L from incoming ticks
  const positions = Object.values(
    trades.reduce((acc, t) => {
      if (!acc[t.token]) {
        acc[t.token] = { token: t.token, symbol: t.symbol, netQty: 0, netCost: 0 };
      }
      if (t.type === 'buy') {
        acc[t.token].netQty += t.quantity;
        acc[t.token].netCost += t.quantity * t.entryPrice;
      } else {
        acc[t.token].netQty -= t.quantity;
        acc[t.token].netCost -= t.quantity * t.entryPrice;
      }
      return acc;
    }, {})
  ).filter(pos => pos.netQty !== 0);

  const totalUnrealizedPnL = positions.reduce((sum, pos) => {
    const ltp = getStockPrice(pos.token);
    return sum + (ltp * pos.netQty - pos.netCost);
  }, 0);

  return (
    <div style={{ padding: 20, maxWidth: 900, margin: '0 auto', fontFamily: 'sans-serif' }}>
      <h1>StockVelo Trading System</h1>

      <div style={{ marginBottom: 15 }}>
        <button onClick={startMarketFeed} disabled={isLive} style={{ marginRight: 10, cursor: 'pointer' }}>
          Start Live Feed
        </button>
        <button onClick={stopMarketFeed} disabled={!isLive} style={{ cursor: 'pointer' }}>
          Stop Live Feed
        </button>
      </div>

      {['home', 'watchlist', 'trade', 'history'].map(t => (
        <button
          key={t}
          onClick={() => setTab(t)}
          style={{ marginRight: 10, cursor: 'pointer', textTransform: 'capitalize' }}
        >
          {tab === t ? `${t} ✓` : t}
        </button>
      ))}

      <div style={{ marginTop: 20, padding: 15, background: '#f5f6f8', borderRadius: 6 }}>
        {isLive ? (
          <p>🟡 Live data enabled ({marketConnected ? 'WebSocket Connected' : 'Connecting...'})</p>
        ) : (
          <p>🟢 Simulated / Last Cached Snapshot</p>
        )}
        {wsError && <p style={{ color: 'red' }}>{wsError}</p>}

        {/* 1. HOME: Mode 2 Quote Metrics + Buy/Sell Order Pressure Bar */}
        {tab === 'home' && (
          <div>
            <h3>NSE Market Dashboard</h3>
            {stocks.map(s => {
              const live = livePrices[s.token];
              const price = getStockPrice(s.token);
              const isPos = (live?.change || 0) >= 0;
              const totalBook = (live?.totalBuyQty || 0) + (live?.totalSellQty || 0);
              const buyPct = totalBook > 0 ? (live.totalBuyQty / totalBook) * 100 : 50;

              return (
                <div key={s.token} style={{ marginBottom: 12, padding: 14, background: '#fff', borderRadius: 6, border: '1px solid #ddd' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <strong>{s.symbol}</strong> ({s.token}):
                    <span style={{ fontSize: 16, fontWeight: 'bold' }}>₹{price.toFixed(2)}</span>
                    {live && (
                      <span style={{ color: isPos ? '#0f766e' : '#c62828', fontWeight: 600 }}>
                        {isPos ? '+' : ''}{live.change.toFixed(2)} ({isPos ? '+' : ''}{live.pctChange.toFixed(2)}%)
                      </span>
                    )}
                    <button onClick={() => executePaperTrade(s.token, 1, 'buy')} style={{ marginLeft: 'auto', marginRight: 5 }}>Buy</button>
                    <button onClick={() => executePaperTrade(s.token, 1, 'sell')}>Sell</button>
                  </div>

                  {live && (
                    <>
                      <div style={{ marginTop: 8, fontSize: 12, color: '#444' }}>
                        <strong>O:</strong> ₹{live.open?.toFixed(2)} | <strong>H:</strong> ₹{live.high?.toFixed(2)} |{' '}
                        <strong>L:</strong> ₹{live.low?.toFixed(2)} | <strong>VWAP:</strong> ₹{live.vwap?.toFixed(2)} |{' '}
                        <strong>Vol:</strong> {live.volume?.toLocaleString('en-IN')}
                        <span style={{ marginLeft: 8, color: '#888' }}>(Updated: {live.timestamp})</span>
                      </div>

                      <div style={{ marginTop: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 }}>
                          <span style={{ color: '#0f766e', fontWeight: 600 }}>
                            Buy: {live.totalBuyQty.toLocaleString('en-IN')} ({buyPct.toFixed(1)}%)
                          </span>
                          <span style={{ color: '#555' }}>
                            Imbalance: {live.buySellImbalance > 0 ? '+' : ''}{live.buySellImbalance.toFixed(1)}%
                          </span>
                          <span style={{ color: '#c62828', fontWeight: 600 }}>
                            Sell: {live.totalSellQty.toLocaleString('en-IN')} ({(100 - buyPct).toFixed(1)}%)
                          </span>
                        </div>
                        <div style={{ height: 7, width: '100%', background: '#c62828', borderRadius: 4, overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${buyPct}%`, background: '#0f766e', transition: 'width 0.3s ease' }} />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 2. WATCHLIST: Add / Remove NSE Tokens Dynamically */}
        {tab === 'watchlist' && (
          <div>
            <h3>Dynamic NSE Watchlist</h3>
            <form onSubmit={addSymbolToWatchlist} style={{ marginBottom: 12 }}>
              <input
                value={newSymbol}
                onChange={e => setNewSymbol(e.target.value)}
                placeholder="Symbol (e.g., INFY)"
                style={{ marginRight: 6 }}
              />
              <input
                value={newToken}
                onChange={e => setNewToken(e.target.value)}
                placeholder="NSE Token (e.g., 1594)"
                style={{ marginRight: 6 }}
              />
              <button type="submit">Add & Subscribe</button>
            </form>
            {stocks.map(s => (
              <div key={s.token} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid #ddd' }}>
                <span><strong>{s.symbol}</strong> (Token: {s.token}) — ₹{getStockPrice(s.token).toFixed(2)}</span>
                <button onClick={() => removeSymbolFromWatchlist(s.token)}>Unsubscribe</button>
              </div>
            ))}
          </div>
        )}

        {/* 3. TRADE: Paper Trading Order Ticket + Live Unrealized P&L */}
        {tab === 'trade' && (
          <div>
            <h3>Paper Trading Desk</h3>
            <div style={{ marginBottom: 15 }}>
              <select value={selectedToken} onChange={e => setSelectedToken(e.target.value)} style={{ marginRight: 6 }}>
                {stocks.map(s => (
                  <option key={s.token} value={s.token}>{s.symbol} (₹{getStockPrice(s.token).toFixed(2)})</option>
                ))}
              </select>
              <input
                type="number"
                min="1"
                value={tradeQty}
                onChange={e => setTradeQty(Number(e.target.value))}
                style={{ marginRight: 6, width: 70 }}
              />
              <button onClick={() => executePaperTrade(selectedToken, tradeQty, 'buy')} style={{ marginRight: 6 }}>Buy</button>
              <button onClick={() => executePaperTrade(selectedToken, tradeQty, 'sell')}>Sell</button>
            </div>

            <h4>
              Open Positions — Total Unrealized P&L:{' '}
              <span style={{ color: totalUnrealizedPnL >= 0 ? '#0f766e' : '#c62828' }}>
                {totalUnrealizedPnL >= 0 ? '+' : ''}₹{totalUnrealizedPnL.toFixed(2)}
              </span>
            </h4>
            {positions.length === 0 ? (
              <p>No open paper positions.</p>
            ) : (
              positions.map(pos => {
                const ltp = getStockPrice(pos.token);
                const avgPrice = Math.abs(pos.netCost / pos.netQty);
                const pnl = ltp * pos.netQty - pos.netCost;
                return (
                  <div key={pos.token} style={{ padding: 8, background: '#fff', marginBottom: 6, borderRadius: 4 }}>
                    <strong>{pos.symbol}</strong> | Net Qty: {pos.netQty} | Avg: ₹{avgPrice.toFixed(2)} | LTP: ₹{ltp.toFixed(2)} |{' '}
                    <strong style={{ color: pnl >= 0 ? '#0f766e' : '#c62828' }}>
                      P&L: {pnl >= 0 ? '+' : ''}₹{pnl.toFixed(2)}
                    </strong>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* 4. HISTORY: Executed Paper Trades Log */}
        {tab === 'history' && (
          <div>
            <h3>Paper Trade History ({trades.length})</h3>
            {trades.length === 0 ? (
              <p>No trades executed yet.</p>
            ) : (
              trades.map(t => (
                <div key={t.id} style={{ padding: '6px 0', borderBottom: '1px solid #ddd' }}>
                  {t.date} — <strong>{t.type.toUpperCase()}</strong> {t.quantity} {t.symbol} @ ₹{t.entryPrice.toFixed(2)} (Total: ₹{t.total.toFixed(2)})
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
