import React, { useState, useEffect, useRef } from 'react';
import './App.css';

// ============ CONFIGURATION ============
// Backend server URL (running locally or on deployed server)
const BACKEND_URL = 'http://localhost:4000';
// =======================================

const stocks = [
  { symbol: 'AAPL', name: 'Apple Inc.', sector: 'Technology' },
  { symbol: 'TSLA', name: 'Tesla Inc.', sector: 'Automotive' },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', sector: 'Technology' },
  { symbol: 'MSFT', name: 'Microsoft Corp.', sector: 'Technology' },
];

let tab = 'home';
const [watchlist, setWatchlist] = useState(['AAPL', 'MSFT']);
const [trades, setTrades] = useState([]);
const [livePrices, setLivePrices] = useState({});
const [wsConnected, setWsConnected] = useState(false);

// WebSocket ref for proper cleanup and reconnection
const socketRef = useRef(null);

useEffect(() => {
  // 1. Login to get feed token
  fetch('https://api.smartapi.io/api/v1/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: USER_ID,
      client_code: CLIENT_CODE,
      password: 'YOUR_PASSWORD',
      totp: 'YOUR_TOTP'  // Generated from Angel One app
    })
  })
  .then(res => res.json())
  .then(loginData => {
    if (loginData.status === 'OK') {
      // Get feed token
      return fetch('https://api.smartapi.io/api/v1/user/getFeedToken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_code: CLIENT_CODE,
          user_id: USER_ID
        })
      });
    })
    .then(res => res.json())
    .then(feedData => {
      if (feedData.status === 'OK' && feedData.data && feedData.data.feedtoken) {
        // 3. Connect WebSocket with feed token
        const ws = new WebSocket(`wss://smartapi.nest.com/${feedData.data.feedtoken}`);
        
        socket.onopen = () => {
          console.log('✅ Connected to SmartAPI WebSocket');
          
          // Subscribe to tokens for our stocks
          // You need to know the specific tokens for each stock
          // Format: exchange:token (e.g., "123456" for NSE)
          socket.send(JSON.stringify({
            a: "sub",
            tok: ["123456", "789012", "246810", "13579"]  // Replace with actual tokens
          }));
        };
        
        socket.onmessage = (event) => {
          const data = JSON.parse(event.data);
          
          // Update live prices in state
          setLivePrices(prev => ({
            ...prev,
            [data.tk]: {
              price: data.lp,
              change: data.lpch,
              timestamp: new Date().toLocaleTimeString()
            }
          }));
        };
        
        socket.onerror = (err) => console.error('❌ WebSocket Error:', err);
        socket.onclose = () => console.log('🔌 Disconnected, will reconnect');
      }
    })
    .catch(err => console.error('❌ Feed Token Error:', err));
  })
  .catch(err => console.error('❌ Login Error:', err));

  // Cleanup on unmount
  return () => socket?.close();
}, [API_KEY, CLIENT_CODE, USER_ID]);

// ============ HELPER FUNCTIONS ============
const buy = (s, q) => {
  const p = stocks.find(x => x.symbol === s)?.price || 0;
  setTrades(prev => [...prev, { id: Date.now(), symbol: s, type: 'buy', quantity: q, price: p, total: q * p, date: new Date().toString() }]);
  setWatchlist(prev => prev.includes(s) ? prev : [...prev, s]);
  alert(`Bought ${q} shares of ${s} at $${p}`);
};

const sell = (s, q) => {
  const p = stocks.find(x => x.symbol === s)?.price || 0;
  setTrades(prev => [...prev, { id: Date.now(), symbol: s, type: 'sell', quantity: q, price: p, total: q * p, date: new Date().toString() }]);
  setWatchlist(prev => prev.includes(s) ? prev.filter(s2 => s2 !== s) : prev);
  alert(`Sold ${q} shares of ${s} at $${p}`);
};

// ============ UI COMPONENTS ============

const HomeSection = () => (
  <section>
    <h2>Market Dashboard</h2>
    <div className="stock-grid">
      {stocks.map(s => (
        <div key={s.symbol} className="stock-card">
          <div className="stock-header">
            <span className="symbol">{s.symbol}</span>
            <span className="name">{s.name}</span>
            <span className="sector">{s.sector}</span>
          </div>
          <div className="price">$ {s.price.toFixed(2)}</div>
          <div className="change live-change" style={{color: livePrices[s.symbol] && livePrices[s.symbol].change >= 0 ? 'green' : 'red'}}>
            {livePrices[s.symbol] ? `${livePrices[s.symbol].change >= 0 ? '+' : ''}${livePrices[s.symbol].change} ({livePrices[s.symbol].changePercent || 0}%)` : '0% (0%)'}
          </div>
        </div>
      ))}
    </div>
    <div className="actions">
      <button className="btn-add-watchlist" onClick={() => setTab('watchlist')}>Add to Watchlist</button>
    </div>
  </section>
);

const WatchlistSection = () => (
  // ... same as before
);

const TradeSection = () => (
  // ... same as before
);

const HistorySection = () => (
  // ... same as before
);

const App = () => {
  return (
    <div className="app">
      <header>
        <div className="header-content">
          <h1>📈 Algo Trading System</h1>
          <p>StockVelo - Algorithmic Trading Platform</p>
        </div>
      </header>
      <nav>
        <div className="tabs">
          <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>🏠 Home</button>
          <button className={tab === 'watchlist' ? 'active' : ''} onClick={() => setTab('watchlist')}>👁️ Watchlist</button>
          <button className={tab === 'trade' ? 'active' : ''} onClick={() => setTab('trade')}>📈 Trade</button>
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>📜 History</button>
        </div>
      </nav>
      <main className="content">
        {tab === 'home' && <HomeSection />}
        {tab === 'watchlist' && <WatchlistSection />}
        {tab === 'trade' && <TradeSection />}
        {tab === 'history' && <HistorySection />}
      </main>
    </div>
  );
};

export default App;
