require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bodyParser = require('body-parser');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { startMarketFeedServer } = require('./src/angelStream.mjs');

const app = express();
const httpserver = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

app.use(cors());
app.use(bodyParser.json());

const PORT = 4000;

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
app.get('/', (req, res) => {
  res.json({ message: 'Algo Trading System API is running', status: 'ok' });
});

app.get('/api/test', (req, res) => {
  res.json({ success: true, message: 'API is working' });
});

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

app.post('/api/trades', async (req, res) => {
  try {
    const { userId, stockId, type, quantity, price } = req.body;
    const total = quantity * price;
    const trade = new Trade({ userId, stockId, type, quantity, price, total });
    await trade.save();

    await Stock.findByIdAndUpdate(stockId, {
      price,
      lastUpdated: new Date()
    });

    res.status(201).json({ success: true, trade });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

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

let marketWs = null;
let marketFeedRunning = false;

app.get('/api/market-feed/start', async (req, res) => {
  try {
    if (marketWs && marketFeedRunning) {
      return res.json({ success: true, message: 'Market feed already running' });
    }

    console.log('Starting market feed WebSocket server...');
    marketWs = await startMarketFeedServer(
      (tick) => console.log('🔔 Received tick:', tick.token, tick.ltp),
      (tick) => {
        const message = JSON.stringify(tick);
        wss.clients.forEach((client) => {
          if (client.readyState === WebSocket.OPEN) {
            client.send(message);
          }
        });
      }
    );

    marketFeedRunning = true;
    res.json({ success: true, message: 'Market feed WebSocket started' });
  } catch (error) {
    console.error('❌ Failed to start market feed:', error.message);
    marketFeedRunning = false;
    res.status(500).json({ success: false, message: error.message });
  }
});

app.get('/api/market-feed/stop', (req, res) => {
  if (marketWs) {
    marketWs.close();
    marketWs = null;
    marketFeedRunning = false;
    res.json({ success: true, message: 'Market feed WebSocket stopped' });
  } else {
    marketFeedRunning = false;
    res.json({ success: true, message: 'Market feed not running' });
  }
});

app.get('/api/market-feed/status', (req, res) => {
  res.json({
    success: true,
    status: marketFeedRunning ? 'running' : 'stopped'
  });
});
app.post('/api/market-feed/watchlist', (req, res) => {
  const { tokens } = req.body;
  if (!Array.isArray(tokens)) {
    return res.status(400).json({ success: false, message: 'tokens array required' });
  }
  if (!marketWs || typeof marketWs.setWatchlist !== 'function') {
    return res.status(400).json({ success: false, message: 'Market feed is not running' });
  }
  const activeTokens = marketWs.setWatchlist(tokens);
  res.json({ success: true, watchlist: activeTokens });
});

// Frontend WebSocket endpoint for receiving live ticks
httpserver.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;

  if (pathname === '/api/market-feed/wsocket') {
    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
      console.log('✅ Frontend client connected via WebSocket upgrade');

      clientWs.on('error', console.error);
      clientWs.on('close', () => {
        console.log('🔌 Frontend client disconnected');
      });
    });
  } else {
    socket.destroy();
  }
});

httpserver.listen(PORT, () => {
  console.log('🚀 Server running on port ' + PORT);
  console.log('📡 API available at http://localhost:' + PORT);
  console.log('🗄️  MongoDB connected');
});
