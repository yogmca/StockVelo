import React, { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';

// Matched to the tokens subscribed in your backend angelStream.js
const stocks = [
  { token: '99926000', symbol: 'NIFTY 50', name: 'Nifty 50 Index', price: 24200.00 },
  { token: '3045', symbol: 'SBIN', name: 'State Bank of India', price: 820.50 },
  { token: '2885', symbol: 'RELIANCE', name: 'Reliance Industries', price: 1295.00 },
];

const stockMapByToken = new Map(stocks.map(s => [s.token, s]));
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
              const parsed = JSON.parse(event.data);
              onTick(parsed);
            } catch (err) {
              console.error('Error parsing market data:', err);
            }
          };

          socket.onerror = (err) => {
            console.error('WebSocket Error:', err);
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
      .catch(err => {
        console.error('Status check error:', err);
        setError('Cannot reach backend server');
      });

    return () => {
      isMounted = false;
      wsRef.current?.close();
    };
  }, [url, isLive, onTick]);

  return { isConnected, error };
}

function App() {
  const [tab, setTab] = useState('home');
  const [watchlist, setWatchlist] = useState(['RELIANCE']);
  const [trades, setTrades] = useState([]);
  const [isLive, setIsLive] = useState(false);
  const [livePrices, setLivePrices] = useState({});
  const [selectedToken, setSelectedToken] = useState('2885');
  const [tradeQty, setTradeQty] = useState(1);

  const handleTick = useCallback((data) => {
    // Clean token just in case of whitespace
    const token = String(data.token).trim();
    setLivePrices(prev => ({
      ...prev,
      [token]: {
        price: data.ltp,
        change: data.close ? data.ltp - data.close : data.ltp - (prev[token]?.price || data.ltp),
        timestamp: new Date().toLocaleTimeString(),
        exchangeType: data.exchangeType,
        mode: data.mode,
      }
    }));
  }, []);

  const { isConnected: marketConnected, error: wsError } = useWebSocket(
    'ws://localhost:4000/api/market-feed/wsocket',
    isLive,
    handleTick
  );

  const startMarketFeed = () => {
    fetch(`${API_BASE}/api/market-feed/start`)
      .then(res => res.json())
      .then(data => {
        console.log(data.message);
        if (data.success) setIsLive(true);
      })
      .catch(err => console.error('Start feed error:', err));
  };

  const stopMarketFeed = () => {
    fetch(`${API_BASE}/api/market-feed/stop`)
      .then(res => res.json())
      .then(data => {
        console.log(data.message);
        if (data.success) setIsLive(false);
      })
      .catch(err => console.error('Stop feed error:', err));
  };

  const getStockPrice = (token) =>
    livePrices[token] ? livePrices[token].price : stockMapByToken.get(token)?.price || 0;

  const buy = (token, q) => {
    const stock = stockMapByToken.get(token);
    if (!stock) return;
    const p = getStockPrice(token);
    setTrades(prev => [
      ...prev,
      { id: Date.now(), symbol: stock.symbol, type: 'buy', quantity: q, price: p, total: q * p, date: new Date().toLocaleString() }
    ]);
    setWatchlist(prev => (prev.includes(stock.symbol) ? prev : [...prev, stock.symbol]));
    alert(`Bought ${q} shares of ${stock.symbol} at ₹${p.toFixed(2)}`);
  };

  const sell = (token, q) => {
    const stock = stockMapByToken.get(token);
    if (!stock) return;
    const p = getStockPrice(token);
    setTrades(prev => [
      ...prev,
      { id: Date.now(), symbol: stock.symbol, type: 'sell', quantity: q, price: p, total: q * p, date: new Date().toLocaleString() }
    ]);
    setWatchlist(prev => prev.filter(s => s !== stock.symbol));
    alert(`Sold ${q} shares of ${stock.symbol} at ₹${p.toFixed(2)}`);
  };

  return (
    <div style={{ padding: 20 }}>
      <h1>StockVelo Trading System</h1>

      <div style={{ marginBottom: 15 }}>
        <button onClick={startMarketFeed} disabled={isLive} style={{ marginRight: 10, cursor: 'pointer' }}>
          Start Live Feed
        </button>
        <button onClick={stopMarketFeed} disabled={!isLive} style={{ cursor: 'pointer' }}>
          Stop Live Feed
        </button>
      </div>

      <button onClick={() => setTab('home')} style={{ marginRight: 10, cursor: 'pointer' }}>
        {tab === 'home' ? 'Home ✓' : 'Home'}
      </button>
      <button onClick={() => setTab('watchlist')} style={{ marginRight: 10, cursor: 'pointer' }}>
        {tab === 'watchlist' ? 'Watchlist ✓' : 'Watchlist'}
      </button>
      <button onClick={() => setTab('trade')} style={{ marginRight: 10, cursor: 'pointer' }}>
        {tab === 'trade' ? 'Trade ✓' : 'Trade'}
      </button>
      <button onClick={() => setTab('history')} style={{ cursor: 'pointer' }}>
        {tab === 'history' ? 'History ✓' : 'History'}
      </button>

      <div style={{ marginTop: 20, padding: 15, background: '#f0f0f0', borderRadius: 5 }}>
        {isLive ? (
          <p>🟡 Live data enabled ({marketConnected ? 'WebSocket Connected' : 'Connecting...'})</p>
        ) : (
          <p>🟢 Simulated data</p>
        )}
        {wsError && <p style={{ color: 'red' }}>{wsError}</p>}

        {tab === 'home' && (
          <div>
            <h3>NSE Market Dashboard</h3>
            {stocks.map(s => (
              <div key={s.token} style={{ marginBottom: 10 }}>
                <strong>{s.symbol}</strong> ({s.token}): ₹{getStockPrice(s.token).toFixed(2)}
                {livePrices[s.token]?.timestamp && (
                  <small style={{ marginLeft: 8, color: '#666' }}>
                    (Updated: {livePrices[s.token].timestamp})
                  </small>
                )}
                <button onClick={() => buy(s.token, 1)} style={{ marginLeft: 10, marginRight: 5 }}>Buy</button>
                <button onClick={() => sell(s.token, 1)}>Sell</button>
              </div>
            ))}
          </div>
        )}

        {tab === 'watchlist' && <div>Watchlist: {watchlist.join(', ') || 'Empty'}</div>}

        {tab === 'trade' && (
          <div>
            <select
              value={selectedToken}
              onChange={(e) => setSelectedToken(e.target.value)}
              style={{ marginRight: 5 }}
            >
              {stocks.map(s => (
                <option key={s.token} value={s.token}>{s.symbol}</option>
              ))}
            </select>
            <input
              type="number"
              min="1"
              value={tradeQty}
              onChange={(e) => setTradeQty(Number(e.target.value))}
              placeholder="Qty"
              style={{ marginRight: 5, width: 60 }}
            />
            <button onClick={() => buy(selectedToken, tradeQty)} style={{ marginRight: 5 }}>Buy</button>
            <button onClick={() => sell(selectedToken, tradeQty)}>Sell</button>
          </div>
        )}

        {tab === 'history' && (
          <div>
            <h3>Trades Recorded ({trades.length})</h3>
            {trades.map(t => (
              <div key={t.id}>
                {t.date} — {t.type.toUpperCase()} {t.quantity} {t.symbol} @ ₹{t.price.toFixed(2)}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
