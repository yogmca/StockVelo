require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bodyParser = require('body-parser');
const { startMarketFeedServer } = require('./src/angelStream.mjs');

const app = express();

app.use(cors());
app.use(bodyParser.json());

const PORT = process.env.PORT || 8080;

mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    console.log('✅ Connected to MongoDB Atlas');
  })
  .catch((err) => {
    console.error('❌ MongoDB connection error:', err);
    process.exit(1);
  });

const db = mongoose.connection;
db.on('error', (err) => console.error('MongoDB connection error:', err));
db.once('open', () => console.log('✅ MongoDB connected'));

// Define schemas and models
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

const stockSchema = new mongoose.Schema({
  symbol: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  price: { type: Number, required: true },
  change: { type: Number },
  changePercent: { type: Number },
  lastUpdated: { type: Date, default: Date.now }
});

const tradeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  stockId: { type: mongoose.Schema.Types.ObjectId, ref: 'Stock', required: true },
  type: { type: String, enum: ['buy', 'sell'], required: true },
  quantity: { type: Number, required: true },
  price: { type: Number, required: true },
  total: { type: Number, required: true },
  timestamp: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const Stock = mongoose.model('Stock', stockSchema);
const Trade = mongoose.model('Trade', tradeSchema);

// API Routes

// Health check
app.get('/', (req, res) => {
  res.json({ message: 'Algo Trading System API is running', status: 'ok' });
});

// Test route
app.get('/api/test', (req, res) => {
  res.json({ success: true, message: 'API is working' });
});

// Stock routes
app.get('/api/stocks', async (req, res) => {
  try {
    const stocks = await Stock.find().sort({ lastUpdated: -1 });
    res.json({ success: true, stocks });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/api/stocks', async (req, res) => {
  try {
    const { symbol, name, price, change, changePercent } = req.body;
    const stock = new Stock({ symbol, name, price, change, changePercent });
    await stock.save();
    res.status(201).json({ success: true, stock });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Trade routes
app.post('/api/trades', async (req, res) => {
  try {
    const { userId, stockId, type, quantity, price } = req.body;
    const total = quantity * price;
    const trade = new Trade({ userId, stockId, type, quantity, price, total });
    await trade.save();
    
    // Update stock price
    await Stock.findByIdAndUpdate(stockId, { 
      price, 
      lastUpdated: new Date() 
    });
    
    res.status(201).json({ success: true, trade });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get user's trade history
app.get('/api/trades/:userId', async (req, res) => {
  try {
    const trades = await Trade.find({ userId: req.params.userId })
      .populate('stockId', 'symbol name price change')
      .sort({ timestamp: -1 });
    res.json({ success: true, trades });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ===== Live Market Feed WebSocket Endpoints =====

// Start the market feed WebSocket server
let marketWs = null;

app.get('/api/market-feed/start', (req, res) => {
  try {
    console.log('Starting market feed WebSocket server...');
    marketWs = startMarketFeedServer(
      (tick) => console.log('🔔 Received tick:', tick),
      (tick) => console.log('📡 Broadcast tick:', tick)
    );
    res.json({ success: true, message: 'Market feed WebSocket started' });
  } catch (error) {
    console.error('❌ Failed to start market feed:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Stop the market feed WebSocket
app.get('/api/market-feed/stop', (req, res) => {
  if (marketWs) {
    marketWs.close();
    marketWs = null;
    res.json({ success: true, message: 'Market feed WebSocket stopped' });
  } else {
    res.json({ success: true, message: 'Market feed not running' });
  }
});

// Get market feed status
app.get('/api/market-feed/status', (req, res) => {
  if (marketWs && marketWs.readyState === WebSocket.OPEN) {
    res.json({ success: true, status: 'running' });
  } else {
    res.json({ success: true, status: 'stopped' });
  }
});

// Frontend WebSocket endpoint for receiving live ticks
const http = require('http');
const httpserver = http.createServer(app);
const { Server: WebSocketServer } = require('ws');
const wss = new WebSocketServer({ noServer: true });

httpserver.on('upgrade', (request, socket, head) => {
  const url = require('url').parse(request.url).pathname;
  if (url === '/api/market-feed/wsocket') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.on('error', console.error);
      ws.on('open', () => {
        console.log('Frontend client connected via WebSocket upgrade');
      });
      ws.on('close', () => {
        console.log('Frontend client disconnected');
      });
    });
  } else {
    socket.destroy();
  }
});

wss.broadcast = (data) => {
  const message = typeof data === 'object' ? JSON.stringify(data) : data;
  wss.clients.forEach((client) => {
    if (client.readyState === ws.OPEN) {
      client.send(message);
    }
  });
};

httpserver.listen(PORT, () => {
  console.log('🚀 Server running on port ' + PORT);
  console.log('📡 API available at http://localhost:' + PORT);
  console.log('🗄️  MongoDB connected');
});