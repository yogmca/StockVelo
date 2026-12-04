
import React, { useState, useEffect } from 'react';
import './App.css';

const stocks = [
  { symbol: 'AAPL', name: 'Apple Inc.', price: 185.42 },
  { symbol: 'TSLA', name: 'Tesla Inc.', price: 245.80 },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', price: 142.30 },
  { symbol: 'MSFT', name: 'Microsoft Corp.', price: 415.60 },
];

function App() {
  const [tab, setTab] = useState('home');
  const [watchlist, setWatchlist] = useState(['AAPL']);
  const [trades, setTrades] = useState([]);

  const [isLive, setIsLive] = useState(false);
  const [error, setError] = useState('');
  const [livePrices, setLivePrices] = useState({});

  useEffect(() => {
    const initSmartAPI = async () => {
      try {
        const response = await fetch('http://localhost:5000/api/get-feed-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: 'AACO646666',
            mpin: '2710',
            totp: 'DKF7NTNU5RP23XZXODCGYJA4GU'
          })
        });
        const data = await response.json();
        if (data.success && data.feedToken) {
          setIsLive(true);
          const ws = new WebSocket('wss://smartapi.nest.com/' + data.feedToken);
          ws.onopen = () => {
            ws.send(JSON.stringify({ a: 'sub', tok: ['123456', '789012', '246810', '13579'] }));
          };
          ws.onmessage = (event) => {
            const d = JSON.parse(event.data);
            setLivePrices(prev => ({ ...prev, [d.tk]: { price: d.lp, change: d.lpch } }));
          };
          ws.onerror = () => { setIsLive(false); setError('WS error'); };
          ws.onclose = () => { setIsLive(false); setTimeout(initSmartAPI, 5000); };
        } else {
          setError(data.error || 'Login failed');
          setIsLive(false);
        }
      } catch (err) {
        setError(err.message || 'Connection failed');
        setIsLive(false);
      }
    };

    initSmartAPI();
  }, []);

  const getStockPrice = (symbol) =>
    livePrices[symbol] ? livePrices[symbol].price : stocks.find(s => s.symbol === symbol)?.price || 0;

  const getStockChange = (symbol) =>
    livePrices[symbol] ? livePrices[symbol].change : stocks.find(s => s.symbol === symbol)?.change || 0;

  const buy = (s, q) => {
    const p = stocks.find(x => x.symbol === s)?.price || 0;
    setTrades(prev => [
      ...prev,
      { id: Date.now(), symbol: s, type: 'buy', quantity: q, price: p, total: q * p, date: new Date().toString() }
    ]);
    setWatchlist(prev => (prev.includes(s) ? prev : [...prev, s]));
    alert(`Bought ${q} shares of ${s} at $${p}`);
  };

  const sell = (s, q) => {
    const p = stocks.find(x => x.symbol === s)?.price || 0;
    setTrades(prev => [
      ...prev,
      { id: Date.now(), symbol: s, type: 'sell', quantity: q, price: p, total: q * p, date: new Date().toString() }
    ]);
    setWatchlist(prev => (prev.includes(s) ? prev.filter(s2 => s2 !== s) : prev));
    alert(`Sold ${q} shares of ${s} at $${p}`);
  };

  return (
    <div>
      <h1>StockVelo Trading System</h1>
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

      <div style={{ marginTop: 20, padding: 10, background: '#f0f0f0', borderRadius: 5 }}>
        {isLive && <p>🟡 Live data enabled</p>}
        {!isLive && <p>🟢 Simulated data</p>}
        {error && <p style={{ color: 'red' }}>{error}</p>}

        {tab === 'home' && (
          <div>
            <h3>Market Dashboard</h3>
            {stocks.map(s => (
              <div key={s.symbol} style={{ marginBottom: 10 }}>
                <span>{s.symbol}: ${getStockPrice(s.symbol).toFixed(2)}</span>
                <button onClick={() => buy(s.symbol, 1)} style={{ marginLeft: 10, marginRight: 5 }}>Buy</button>
                <button onClick={() => sell(s.symbol, 1)}>Sell</button>
              </div>
            ))}
          </div>
        )}

        {tab === 'watchlist' && <div>Watchlist: {watchlist.join(', ')}</div>}

        {tab === 'trade' && (
          <div>
            <select style={{ marginBottom: 5 }}>
              <option>AAPL</option>
              <option>TSLA</option>
            </select>
            <input type="number" placeholder="Qty" style={{ marginRight: 5 }} />
            <button onClick={() => buy('AAPL', 1)}>Buy</button>
            <button onClick={() => sell('AAPL', 1)}>Sell</button>
          </div>
        )}

        {tab === 'history' && <div>Trades recorded: {trades.length}</div>}
      </div>
    </div>
  );
}

export default App;
