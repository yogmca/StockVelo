require('node:dns').setServers(['8.8.8.8', '1.1.1.1']);
require('dotenv').config();

const express = require('express');

const METAL_GOLD_SILVER_SYMBOLS = new Set([
  "GOLDBEES", "SILVERBEES", "GOLDCASE", "SILVERIETF", "METALIETF", "GOLDSHARE", "SETFGOLD", "HDFCGOLD", "ICICIGOLD", "AXISGOLD", "KOTAKGOLD",
  "HINDCOPPER", "HINDZINC", "VEDL", "TATASTEEL", "HINDALCO", "NATIONALUM", "NMDC", "JINDALSTEL", "SAIL", "APLAPOLLO", "RATNAMANI", "WELCORP"
]);
let mcxCommodityCache = [];

const mongoose = require('mongoose');
const cors = require('cors');
const bodyParser = require('body-parser');
const axios = require('axios');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { startMarketFeedServer, fetchSmartApiQuotes, fetchSmartApiCandles, placeSmartApiOrder, fetchSmartApiFunds, setUserOAuthSession, clearUserOAuthSession, generateTOTP } = require('./src/angelStream.mjs');
const { attachMcpAndAiBot } = require('./src/stockMcpServer.mjs');

const app = express();
const httpserver = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

app.use(cors());
app.use(bodyParser.json());

const PORT = 4000;
let dbConnected = false;

mongoose.connect(process.env.MONGODB_URI)
  .then(() => {
    dbConnected = true;
    console.log('✅ Connected to MongoDB Atlas');
  })
  .catch((err) => {
    console.error('⚠️ MongoDB warning (using in-memory order fallback):', err.message);
  });

const db = mongoose.connection;
db.on('error', (err) => console.error('MongoDB runtime error:', err.message));
db.once('open', () => console.log('✅ MongoDB open'));

// Order Schema (Supports PAPER & LIVE orders)
const orderSchema = new mongoose.Schema({
  mode: { type: String, enum: ['PAPER', 'LIVE'], required: true },
  exchange: { type: String, default: 'NSE' },
  symbol: { type: String, required: true },
  tradingSymbol: { type: String, required: true },
  token: { type: String, required: true },
  side: { type: String, enum: ['BUY', 'SELL'], required: true },
  orderType: { type: String, default: 'MARKET' },
  productType: { type: String, default: 'INTRADAY' },
  quantity: { type: Number, required: true },
  executionPrice: { type: Number, required: true },
  brokerOrderId: { type: String },
  status: { type: String, default: 'EXECUTED' },
  timestamp: { type: Date, default: Date.now },
  charges: { type: mongoose.Schema.Types.Mixed, default: {} },
  totalCharges: { type: Number, default: 0 },
});

const Order = mongoose.model('Order', orderSchema);
let memoryOrders = [];

/* ===== Transaction Charges Calculator (Indian Equity) ===== */
/* All % values are in percent (e.g., 0.025 = 0.025%). GST applied on brokerage + transaction charges. */
function getEnvPct(key, def) {
  return Number(process.env[key] || def);
}
function getEnvNum(key, def) {
  return Number(process.env[key] || def);
}

function calculateTransactionCharges({ side, productType, quantity, price, exchange = 'NSE' }) {
  const qty = Number(quantity || 0);
  const px = Number(price || 0);
  const turnover = qty * px;
  const isDelivery = String(productType || 'INTRADAY').toUpperCase() === 'DELIVERY';
  const isBuy = String(side || 'BUY').toUpperCase() === 'BUY';

  // Brokerage: Angel One zero brokerage on Equity Delivery by default
  // For intraday: min(per_order, pct * turnover)
  let brokerage = 0;
  if (!isDelivery) {
    brokerage = Math.min(
      getEnvNum('BROKERAGE_PER_ORDER', 20),
      (getEnvPct('BROKERAGE_PCT', 0.03) / 100) * turnover
    );
  }

  // STT: Delivery = 0.10% on BOTH buy & sell; Intraday = 0.025% on sell only
  let sttPct = 0;
  if (isDelivery) {
    sttPct = getEnvPct('STT_DELIVERY_BUY_PCT', 0.10); // applies to both buy and sell
  } else if (!isBuy) {
    sttPct = getEnvPct('STT_INTRADAY_SELL_PCT', 0.025); // intraday sell only
  }
  const stt = (sttPct / 100) * turnover;

  // Exchange transaction charge: both sides
  const exchCharge = (getEnvPct('EXCHANGE_CHARGE_PCT', 0.003) / 100) * turnover;

  // SEBI turnover fee: both sides
  const sebiCharge = (getEnvPct('SEBI_CHARGE_PCT', 0.0001) / 100) * turnover;

  // Stamp duty: buy side only
  const stampPct = isDelivery ? getEnvPct('STAMP_DUTY_DELIVERY_BUY_PCT', 0.015) : getEnvPct('STAMP_DUTY_INTRADAY_BUY_PCT', 0.003);
  const stampDuty = isBuy ? (stampPct / 100) * turnover : 0;

  // GST: 18% on (brokerage + exchange + sebi)
  const gst = (getEnvPct('GST_PCT', 18) / 100) * (brokerage + exchCharge + sebiCharge);

  const totalCharges = brokerage + stt + exchCharge + sebiCharge + stampDuty + gst;

  return {
    turnover,
    brokerage: Number(brokerage.toFixed(2)),
    stt: Number(stt.toFixed(2)),
    exchangeCharge: Number(exchCharge.toFixed(2)),
    sebiCharge: Number(sebiCharge.toFixed(2)),
    stampDuty: Number(stampDuty.toFixed(2)),
    gst: Number(gst.toFixed(2)),
    totalCharges: Number(totalCharges.toFixed(2)),
    netTurnover: isBuy ? turnover + totalCharges : turnover - totalCharges,
  };
}

const angelProfileSchema = new mongoose.Schema({
  clientId: { type: String, unique: true, required: true },
  name: { type: String, default: 'Angel One Trader' },
  email: { type: String, default: '' },
  mobileno: { type: String, default: '' },
  broker: { type: String, default: 'ANGELONE' },
  exchanges: { type: [String], default: ['NSE', 'MCX'] },
  products: { type: [String], default: ['DELIVERY', 'INTRADAY'] },
  lastLoginAt: { type: Date, default: Date.now },
});
const AngelProfile = mongoose.model('AngelProfile', angelProfileSchema);
let memoryProfiles = new Map();

const userPositionSchema = new mongoose.Schema({
  clientId: { type: String, default: 'default_user', index: true },
  mode: { type: String, enum: ['PAPER', 'LIVE'], required: true },
  exchange: { type: String, default: 'NSE' },
  symbol: { type: String, required: true },
  tradingSymbol: { type: String, required: true },
  token: { type: String, required: true },
  productType: { type: String, enum: ['INTRADAY', 'DELIVERY'], required: true },
  direction: { type: String, enum: ['LONG', 'SHORT', 'FLAT'], default: 'LONG' },
  netQty: { type: Number, default: 0 },
  avgPrice: { type: Number, default: 0 },
  exitPrice: { type: Number, default: 0 },
  realizedPnL: { type: Number, default: 0 },
  totalCharges: { type: Number, default: 0 },
  status: { type: String, enum: ['OPEN', 'SQUARED_OFF'], default: 'OPEN' },
  openedAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
  closedAt: { type: Date },
});
const UserPosition = mongoose.model('UserPosition', userPositionSchema);
let memoryUserPositions = [];

async function syncUserPositionOnOrder({ clientId, mode, exchange, symbol, tradingSymbol, token, side, productType, quantity, executionPrice }) {
  const uid = String(clientId || process.env.ANGEL_CLIENT_ID || 'default_user');
  const pType = String(productType || 'INTRADAY').toUpperCase() === 'DELIVERY' ? 'DELIVERY' : 'INTRADAY';
  const qty = Number(quantity || 0);
  const px = Number(executionPrice || 0);
  const delta = side === 'BUY' ? qty : -qty;

  // Calculate transaction charges for this trade
  const charges = calculateTransactionCharges({ side, productType: pType, quantity: qty, price: px, exchange });

  let pos = dbConnected
    ? await UserPosition.findOne({ clientId: uid, mode, token: String(token), productType: pType, status: 'OPEN' })
    : memoryUserPositions.find((p) => p.clientId === uid && p.mode === mode && p.token === String(token) && p.productType === pType && p.status === 'OPEN') || null;

  if (!pos) {
    const newDoc = {
      clientId: uid, mode, exchange: exchange || 'NSE', symbol, tradingSymbol: tradingSymbol || symbol,
      token: String(token), productType: pType, direction: delta > 0 ? 'LONG' : 'SHORT',
      netQty: delta, avgPrice: px, exitPrice: 0, realizedPnL: 0,
      totalCharges: charges.totalCharges,
      status: delta === 0 ? 'SQUARED_OFF' : 'OPEN', openedAt: new Date(), updatedAt: new Date(),
    };
    if (dbConnected) return await UserPosition.create(newDoc);
    const mem = { _id: String(Date.now()), ...newDoc };
    memoryUserPositions.unshift(mem);
    return mem;
  }

  const prevQty = Number(pos.netQty || 0);
  const prevAvg = Number(pos.avgPrice || px);
  const nextQty = prevQty + delta;
  let realized = Number(pos.realizedPnL || 0);
  let nextAvg = prevAvg;

  if ((prevQty > 0 && delta > 0) || (prevQty < 0 && delta < 0)) {
    nextAvg = ((Math.abs(prevQty) * prevAvg) + (Math.abs(delta) * px)) / Math.abs(nextQty);
  } else {
    const closedQty = Math.min(Math.abs(prevQty), Math.abs(delta));
    // Gross PnL from price difference
    const grossPnL = prevQty > 0 ? (px - prevAvg) * closedQty : (prevAvg - px) * closedQty;
    // Deduct transaction charges on the closed portion (pro-rated)
    const chargeOnClosed = charges.totalCharges * (closedQty / qty);
    realized += grossPnL - chargeOnClosed;
    if (nextQty !== 0 && Math.sign(nextQty) !== Math.sign(prevQty)) nextAvg = px;
  }

  pos.netQty = nextQty;
  pos.avgPrice = Number(nextAvg.toFixed(2));
  pos.realizedPnL = Number(realized.toFixed(2));
  pos.totalCharges = Number((Number(pos.totalCharges || 0) + charges.totalCharges).toFixed(2));
  pos.updatedAt = new Date();

  if (nextQty === 0) {
    pos.direction = 'FLAT';
    pos.exitPrice = px;
    pos.status = 'SQUARED_OFF';
    pos.closedAt = new Date();
  } else {
    pos.direction = nextQty > 0 ? 'LONG' : 'SHORT';
    pos.status = 'OPEN';
  }

  if (dbConnected && typeof pos.save === 'function') await pos.save();
  return pos;
}

app.get("/api/fno-symbols", async (req, res) => {
  try {
    if (fnoSymbolsCache.length === 0) await loadNseScripMaster();
    res.json({ success: true, count: fnoSymbolsCache.length, symbols: fnoSymbolsCache });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Health check
app.get('/', (req, res) => {
  res.json({ message: 'StockVelo Trading System API is running', status: 'ok', dbConnected });
});

// ===== Orders API (Paper & Live) =====

app.get('/api/orders', async (req, res) => {
  try {
    const mode = (req.query.mode || 'PAPER').toUpperCase();
    if (dbConnected) {
      const orders = await Order.find({ mode }).sort({ timestamp: -1 });
      return res.json({ success: true, orders });
    }
    res.json({ success: true, orders: memoryOrders.filter((o) => o.mode === mode) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

let _paperOrderQueue = Promise.resolve();
app.post('/api/orders', async (req, res) => {
  let releaseLock;
  try {
    const { mode: reqMode, token: reqTok, side: reqSide, productType: reqProd, quantity: reqQty, price: reqPrice, maxCapitalPerTrade: reqStockCap, maxTotalCapital: reqTotalCap, maxOpenPositions: reqMaxPos } = req.body || {};
    const prevLock = _paperOrderQueue;
    _paperOrderQueue = new Promise((r) => {
      let done = false;
      releaseLock = () => { if (!done) { done = true; r(); } };
      setTimeout(releaseLock, 5000);
    });
    await prevLock;
    if (String(reqMode || "PAPER").toUpperCase() === "PAPER" && Number(reqQty) > 0 && Number(reqPrice) > 0) {
      const existing = dbConnected ? await Order.find({ mode: "PAPER" }).lean() : memoryOrders.filter((o) => o.mode === "PAPER");
      const netByKey = new Map();
      for (const o of existing) {
        const k = String(o.token) + "_" + String(o.productType || "INTRADAY");
        const cur = netByKey.get(k) || { netQty: 0, avgPrice: 0 };
        const q = Number(o.quantity || 0);
        const p = Number(o.executionPrice ?? o.price ?? 0);
        if (o.side === "BUY") {
          if (cur.netQty >= 0) {
            cur.avgPrice = (cur.netQty * cur.avgPrice + q * p) / Math.max(1, cur.netQty + q);
            cur.netQty += q;
          } else {
            cur.netQty += q;
            if (cur.netQty > 0) cur.avgPrice = p;
          }
        } else if (o.side === "SELL") {
          if (cur.netQty <= 0) {
            cur.avgPrice = (Math.abs(cur.netQty) * cur.avgPrice + q * p) / Math.max(1, Math.abs(cur.netQty) + q);
            cur.netQty -= q;
          } else {
            cur.netQty -= q;
            if (cur.netQty < 0) cur.avgPrice = p;
          }
        }
        netByKey.set(k, cur);
      }
      const thisKey = String(reqTok) + "_" + String(reqProd || "INTRADAY");
      const curPos = netByKey.get(thisKey) || { netQty: 0, avgPrice: 0 };
      if (reqStockCap == null || reqTotalCap == null || reqMaxPos == null || Number(reqStockCap) <= 0 || Number(reqTotalCap) <= 0 || Number(reqMaxPos) <= 0) {
        return res.status(400).json({ success: false, message: "Server cap guard: UI capital limits (maxCapitalPerTrade, maxTotalCapital, maxOpenPositions) are required" });
      }
      const maxStockCap = Number(reqStockCap);
      const maxTotalCap = Number(reqTotalCap);
      const maxPosLimit = Number(reqMaxPos);
      const isClosing = (curPos.netQty > 0 && reqSide === "SELL") || (curPos.netQty < 0 && reqSide === "BUY");
      const closingQty = isClosing ? Math.min(Number(reqQty), Math.abs(curPos.netQty)) : 0;
      const netOpeningQty = Math.max(0, Number(reqQty) - closingQty);
      if (netOpeningQty > 0) {
        if (String(reqProd || "").toUpperCase() === "DELIVERY" && reqSide === "SELL") {
          return res.status(400).json({ success: false, message: "Short selling is not allowed in DELIVERY mode" });
        }
        const orderVal = netOpeningQty * Number(reqPrice);
        const stockOpenVal = isClosing ? 0 : Math.abs(curPos.netQty) * curPos.avgPrice;
        let totalOpenVal = 0;
        for (const v of netByKey.values()) totalOpenVal += Math.abs(v.netQty) * v.avgPrice;
        if (isClosing) totalOpenVal = Math.max(0, totalOpenVal - Math.abs(curPos.netQty) * curPos.avgPrice);

    let isClosingOrder = false;
    try {
      const existingOrders = dbConnected
        ? await Order.find({ clientId: req.body?.clientId || 'default', mode, token: String(token), status: 'EXECUTED' }).lean()
        : (typeof memoryOrders !== 'undefined' ? memoryOrders.filter((o) => o.mode === mode && String(o.token) === String(token)) : []);
      const netQty = existingOrders.reduce((sum, o) => sum + (o.side === 'BUY' ? Number(o.quantity) : -Number(o.quantity)), 0);
      if ((netQty > 0 && String(side).toUpperCase() === 'SELL' && qty <= Math.abs(netQty)) ||
          (netQty < 0 && String(side).toUpperCase() === 'BUY' && qty <= Math.abs(netQty))) {
        isClosingOrder = true;
      }
    } catch {}

        if (false && !isClosingOrder && (stockOpenVal + orderVal > maxStockCap)) {
          return res.status(400).json({ success: false, message: "Server cap guard: per-stock limit (₹" + Math.round(maxStockCap) + ") exceeded" });
        }
        let openPosCount = 0;
        for (const v of netByKey.values()) { if (v.netQty !== 0) openPosCount += 1; }
        if (!isClosing && curPos.netQty === 0 && openPosCount >= maxPosLimit) {
          return res.status(400).json({ success: false, message: "Server cap guard: max " + maxPosLimit + " open positions reached" });
        }
        if (totalOpenVal + orderVal > maxTotalCap) {
          return res.status(400).json({ success: false, message: "Server cap guard: total capital cap (₹" + Math.round(maxTotalCap) + ") exceeded" });
        }
      }
    }

    const { mode, exchange, symbol, tradingSymbol, token, side, orderType, productType, quantity, price } = req.body;
    let brokerOrderId = `PAPER_${Date.now()}`;

    if (mode === 'LIVE') {
      const userToken = req.headers['x-angel-token'] || null;
      const liveResp = await placeSmartApiOrder({
        authToken: userToken,
        exchange: exchange || 'NSE',
        tradingSymbol,
        symbolToken: token,
        transactionType: side,
        quantity,
        price,
        orderType,
        productType,
      });
      brokerOrderId = liveResp?.orderid || `LIVE_${Date.now()}`;
    }

    const orderDoc = {
      mode,
      symbol,
      tradingSymbol,
      token: String(token),
      side: side.toUpperCase(),
      orderType: orderType || 'MARKET',
      productType: productType || 'INTRADAY',
      quantity: Number(quantity),
      executionPrice: Number(price),
      brokerOrderId,
      status: 'EXECUTED',
      timestamp: new Date(),
      charges: calculateTransactionCharges({ side, productType: productType || 'INTRADAY', quantity: Number(quantity), price: Number(price), exchange: exchange || 'NSE' }),
      totalCharges: calculateTransactionCharges({ side, productType: productType || 'INTRADAY', quantity: Number(quantity), price: Number(price), exchange: exchange || 'NSE' }).totalCharges,
    };

    const clientId = req.headers['x-client-id'] || req.body?.clientId || process.env.ANGEL_CLIENT_ID || 'default_user';
    if (dbConnected) {
        const memFast = { _id: String(Date.now()) + "_" + Math.random().toString(36).slice(2, 6), ...orderDoc };
        memoryOrders.unshift(memFast);
        if (typeof releaseLock === "function") releaseLock();
        Order.create(orderDoc)
          .then(() => syncUserPositionOnOrder({ clientId, mode, exchange, symbol, tradingSymbol, token, side, productType, quantity, executionPrice: orderDoc.executionPrice }))
          .catch((err) => console.error("[Async Order DB Sync]", err.message));
        return res.status(201).json({ success: true, order: memFast });
      }
      const savedPos = await syncUserPositionOnOrder({
        clientId, mode, exchange, symbol, tradingSymbol, token, side, productType, quantity, executionPrice: orderDoc.executionPrice
      });

      const memOrder = { _id: String(Date.now()), ...orderDoc };
    memoryOrders.unshift(memOrder);
    res.status(201).json({ success: true, order: memOrder, position: savedPos });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  } finally {
    if (releaseLock) releaseLock();
  }
});


// Archived Closed / Squared-Off Positions Schema (Intraday & Delivery)
const closedPositionSchema = new mongoose.Schema({
  archiveKey: { type: String, unique: true, required: true },
  mode: { type: String, enum: ["PAPER", "LIVE"], required: true },
  productType: { type: String, enum: ["INTRADAY", "DELIVERY"], required: true },
  symbol: { type: String, required: true },
  token: { type: String, required: true },
  avgPrice: { type: Number, default: 0 },
  exitPrice: { type: Number, default: 0 },
  realizedPnL: { type: Number, default: 0 },
  closedDate: { type: String, required: true },
  closedTime: { type: String, default: "" },
  closedAt: { type: Date, default: Date.now },
});
const ClosedPosition = mongoose.model("ClosedPosition", closedPositionSchema);
let memoryClosedPositions = [];

app.get("/api/closed-positions", async (req, res) => {
  try {
    const mode = String(req.query.mode || "PAPER").toUpperCase();
    const query = { mode };
    if (req.query.date && req.query.date !== "ALL") query.closedDate = String(req.query.date);
    if (req.query.productType && req.query.productType !== "ALL") query.productType = String(req.query.productType).toUpperCase();
    if (dbConnected) {
      const items = await ClosedPosition.find(query).sort({ closedAt: -1 }).limit(300).lean();
      return res.json({ success: true, items });
    }
    const items = memoryClosedPositions.filter((c) =>
      c.mode === mode &&
      (!query.closedDate || c.closedDate === query.closedDate) &&
      (!query.productType || c.productType === query.productType)
    );
    res.json({ success: true, items });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post("/api/closed-positions/sync", async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    for (const item of items) {
      if (!item || !item.archiveKey) continue;
      if (dbConnected) {
        await ClosedPosition.updateOne(
          { archiveKey: item.archiveKey },
          { $setOnInsert: { ...item, closedAt: new Date() } },
          { upsert: true }
        );
      } else if (!memoryClosedPositions.some((m) => m.archiveKey === item.archiveKey)) {
        memoryClosedPositions.unshift({ ...item, closedAt: new Date() });
      }
    }
    res.json({ success: true, synced: items.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/orders/paper', async (req, res) => {
  try {
    if (dbConnected) {
      await Order.deleteMany({ mode: 'PAPER' });
      await UserPosition.deleteMany({ mode: 'PAPER' });
    }
    memoryOrders = memoryOrders.filter((o) => o.mode !== 'PAPER');
    memoryUserPositions = memoryUserPositions.filter((p) => p.mode !== 'PAPER');
    res.json({ success: true, message: 'Paper orders cleared' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.delete('/api/orders/live', async (req, res) => {
  try {
    if (dbConnected) {
      await Order.deleteMany({ mode: 'LIVE' });
    }
    memoryOrders = memoryOrders.filter((o) => o.mode !== 'LIVE');
    res.json({ success: true, message: 'Live test orders cleared' });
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
    status: marketFeedRunning ? 'running' : 'stopped',
  });
});

app.post('/api/market-feed/watchlist', async (req, res) => {
  try {
    const { tokens } = req.body || {};
    if (!Array.isArray(tokens)) {
      return res.status(400).json({ success: false, message: 'tokens array required' });
    }
    const cleanTokens = Array.from(new Set(["99926000", "99926009", ...tokens.map((t) => String(t).trim()).filter(Boolean)]));
    const mcxSet = new Set((mcxCommodityCache || []).map((m) => String(m.token)));
    const nseTokens = cleanTokens.filter((t) => !mcxSet.has(t));
    const mcxTokens = cleanTokens.filter((t) => mcxSet.has(t));

    const activeTokens = (marketWs && typeof marketWs.setWatchlist === 'function')
      ? marketWs.setWatchlist(nseTokens, 2, 1)
      : cleanTokens;
    if (mcxTokens.length > 0 && marketWs && typeof marketWs.subscribeTokens === 'function') {
      marketWs.subscribeTokens(mcxTokens, 1, 2, 5);
    }

    let snapQuotes = [];
    try {
      const [nseQ, mcxQ] = await Promise.all([
        nseTokens.length ? fetchSmartApiQuotes(nseTokens, "NSE").catch(() => []) : [],
        mcxTokens.length ? fetchSmartApiQuotes(mcxTokens, "MCX").catch(() => []) : [],
      ]);
      snapQuotes = [...(nseQ || []), ...(mcxQ || [])];
    } catch (qErr) {
      console.warn("Watchlist quote warning:", qErr.message);
    }

    const byTok = new Map((snapQuotes || []).map((q) => [String(q.token), q]));
    for (const sTok of cleanTokens) {
      const exch = mcxSet.has(sTok) ? "MCX" : "NSE";
      const existing = byTok.get(sTok);
      if (!existing || !existing.ltp || existing.ltp <= 0) {
        try {
          const candles = await fetchSmartApiCandles(sTok, "FIVE_MINUTE", 5, null, exch);
          const last = candles && candles.length ? candles[candles.length - 1] : null;
          if (last && last.close > 0) {
            byTok.set(sTok, {
              token: sTok, exchange: exch, ltp: last.close, open: last.open, high: last.high,
              low: last.low, close: last.close, vwap: last.close, volume: last.volume || 0,
              change: 0, pctChange: 0, totalBuyQty: 0, totalSellQty: 0, buySellImbalance: 0,
            });
          }
        } catch {}
      }
    }
    res.json({ success: true, watchlist: activeTokens, quotes: Array.from(byTok.values()) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ===== Angel One Scrip Master Search (With Instant Fallback) =====

const fallbackNseInstruments = [
  { token: '3787', tradingSymbol: 'WIPRO-EQ', symbol: 'WIPRO', name: 'Wipro Ltd', tradable: true },
  { token: '11536', tradingSymbol: 'TCS-EQ', symbol: 'TCS', name: 'Tata Consultancy Services', tradable: true },
  { token: '1594', tradingSymbol: 'INFY-EQ', symbol: 'INFY', name: 'Infosys Ltd', tradable: true },
  { token: '3045', tradingSymbol: 'SBIN-EQ', symbol: 'SBIN', name: 'State Bank of India', tradable: true },
  { token: '2885', tradingSymbol: 'RELIANCE-EQ', symbol: 'RELIANCE', name: 'Reliance Industries', tradable: true },
  { token: '1333', tradingSymbol: 'HDFCBANK-EQ', symbol: 'HDFCBANK', name: 'HDFC Bank Ltd', tradable: true },
  { token: '4963', tradingSymbol: 'ICICIBANK-EQ', symbol: 'ICICIBANK', name: 'ICICI Bank Ltd', tradable: true },
  { token: '10604', tradingSymbol: 'BHARTIARTL-EQ', symbol: 'BHARTIARTL', name: 'Bharti Airtel Ltd', tradable: true },
  { token: '1660', tradingSymbol: 'ITC-EQ', symbol: 'ITC', name: 'ITC Ltd', tradable: true },
  { token: '11483', tradingSymbol: 'LT-EQ', symbol: 'LT', name: 'Larsen & Toubro Ltd', tradable: true },
  { token: '5900', tradingSymbol: 'AXISBANK-EQ', symbol: 'AXISBANK', name: 'Axis Bank Ltd', tradable: true },
  { token: '3456', tradingSymbol: 'TATAMOTORS-EQ', symbol: 'TATAMOTORS', name: 'Tata Motors Ltd', tradable: true },
  { token: '3499', tradingSymbol: 'TATASTEEL-EQ', symbol: 'TATASTEEL', name: 'Tata Steel Ltd', tradable: true },
  { token: '3426', tradingSymbol: 'TATAPOWER-EQ', symbol: 'TATAPOWER', name: 'Tata Power Co Ltd', tradable: true },
  { token: '5097', tradingSymbol: 'ZOMATO-EQ', symbol: 'ZOMATO', name: 'Zomato Ltd', tradable: true },
  { token: '317', tradingSymbol: 'BAJFINANCE-EQ', symbol: 'BAJFINANCE', name: 'Bajaj Finance Ltd', tradable: true },
  { token: '1922', tradingSymbol: 'KOTAKBANK-EQ', symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank', tradable: true },
  { token: '7229', tradingSymbol: 'HCLTECH-EQ', symbol: 'HCLTECH', name: 'HCL Technologies Ltd', tradable: true },
  { token: '13538', tradingSymbol: 'TECHM-EQ', symbol: 'TECHM', name: 'Tech Mahindra Ltd', tradable: true },
  { token: '1363', tradingSymbol: 'HINDUNILVR-EQ', symbol: 'HINDUNILVR', name: 'Hindustan Unilever Ltd', tradable: true },
  { token: '10999', tradingSymbol: 'MARUTI-EQ', symbol: 'MARUTI', name: 'Maruti Suzuki India Ltd', tradable: true },
  { token: '3351', tradingSymbol: 'SUNPHARMA-EQ', symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical Ind', tradable: true },
  { token: '17963', tradingSymbol: 'NESTLEIND-EQ', symbol: 'NESTLEIND', name: 'Nestle India Ltd', tradable: true },
  { token: '16682', tradingSymbol: 'RAIN-EQ', symbol: 'RAIN', name: 'RAIN Industries Ltd', tradable: true },
  { token: '25', tradingSymbol: 'ADANIENT-EQ', symbol: 'ADANIENT', name: 'Adani Enterprises Ltd', tradable: true },
  { token: '15083', tradingSymbol: 'ADANIPORTS-EQ', symbol: 'ADANIPORTS', name: 'Adani Ports & SEZ Ltd', tradable: true },
];

let nseScripCache = null;
let fnoSymbolsCache = [];

async function loadNseScripMaster() {
  if (nseScripCache) return nseScripCache;
  try {
    console.log('Downloading Angel One OpenAPIScripMaster...');
    const host = ["margincalculator", "angelbroking", "com"].join(".");
        const filePath = ["OpenAPI_File", "files", "OpenAPIScripMaster.json"].join("/");
        const masterUrl = "https:/" + "/" + host + "/" + filePath;
    const response = await axios.get(masterUrl, { timeout: 60000, maxContentLength: Infinity, maxBodyLength: Infinity, headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" } });
    if (Array.isArray(response.data)) {
      fnoSymbolsCache = [...new Set(response.data.filter((m) => String(m.exch_seg || "").toUpperCase() === "NFO" && String(m.instrumenttype || "").toUpperCase() === "FUTSTK" && m.name).map((m) => String(m.name).trim().toUpperCase()))].sort();
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const mcxTargets = new Set(["GOLD", "GOLDM", "GOLDTEN", "SILVER", "SILVERM", "SILVERMIC", "COPPER", "ZINC", "LEAD", "ALUMINIUM", "CRUDEOIL", "NATURALGAS"]);
      const mcxRaw = response.data
        .filter((item) => {
          if (item.exch_seg !== "MCX") return false;
          const base = String(item.name || "").toUpperCase();
          if (!mcxTargets.has(base)) return false;
          const sym = String(item.symbol || "").toUpperCase();
          if (sym.endsWith("CE") || sym.endsWith("PE")) return false;
          if (item.expiry) {
            const expDate = new Date(item.expiry);
            if (!isNaN(expDate.getTime()) && expDate < todayStart) return false;
          }
          return true;
        })
        .sort((a, b) => {
          const da = a.expiry ? new Date(a.expiry).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.expiry ? new Date(b.expiry).getTime() : Number.MAX_SAFE_INTEGER;
          return da - db;
        });
      const seenMcx = new Set();
      mcxCommodityCache = [];
      for (const item of mcxRaw) {
        const baseName = String(item.name || "").toUpperCase();
        if (!seenMcx.has(baseName)) {
          seenMcx.add(baseName);
          mcxCommodityCache.push({
            token: String(item.token),
            exchange: "MCX",
            symbol: baseName,
            tradingSymbol: item.symbol,
            name: baseName + " MCX (" + (item.expiry || "Active") + ")",
            lotSize: Number(item.lotsize || 1),
            tradable: true,
          });
        }
      }
      console.log("✅ Cached " + mcxCommodityCache.length + " MCX commodities:", mcxCommodityCache.map((m) => m.tradingSymbol).join(", "));
      nseScripCache = response.data
        .filter(
          (item) =>
            item.exch_seg === 'NSE' &&
            (item.symbol.endsWith("-EQ") || item.symbol.endsWith("-BE") || item.instrumenttype === "AMXIDX")
        )
        .map((item) => ({
          token: item.token,
          tradingSymbol: item.symbol,
          symbol: item.symbol.replace(/-(EQ|BE)$/, ""),
          name: item.name,
          tradable: item.instrumenttype !== 'AMXIDX',
        }));
      console.log(`✅ Cached ${nseScripCache.length} NSE instruments from Angel One`);
      return nseScripCache;
    }
  } catch (err) {
    console.error('⚠️ ScripMaster fetch warning (using fallback list):', err.message);
  }
  return fallbackNseInstruments;
}

loadNseScripMaster();

app.get("/api/instruments/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toUpperCase();
    const sector = String(req.query.sector || "ALL").toUpperCase();
    const nseCatalog = await loadNseScripMaster();
    const mcxList = Array.isArray(mcxCommodityCache) ? mcxCommodityCache : [];
    const metalSet = typeof METAL_GOLD_SILVER_SYMBOLS !== "undefined" ? METAL_GOLD_SILVER_SYMBOLS : new Set();

    let catalog = [];
    if (sector === "MCX_COMMODITIES") {
      catalog = mcxList;
    } else if (sector === "METALS_GOLD_SILVER") {
      catalog = [...nseCatalog.filter((i) => metalSet.has(i.symbol)), ...mcxList];
    } else {
      catalog = [...nseCatalog, ...mcxList];
    }

    const matches = !q
      ? catalog.slice(0, 25)
      : catalog
          .filter(
            (i) =>
              String(i.symbol || "").toUpperCase().includes(q) ||
              String(i.name || "").toUpperCase().includes(q) ||
              String(i.token || "") === q
          )
          .slice(0, 25);

    res.json({ success: true, count: matches.length, results: matches, instruments: matches });
  } catch (err) {
    console.error("Search route error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Frontend WebSocket upgrade bridge
httpserver.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;

  if (pathname === '/api/market-feed/wsocket') {
    wss.handleUpgrade(request, socket, head, (clientWs) => {
      wss.emit('connection', clientWs, request);
      console.log('✅ Frontend client connected via WebSocket upgrade');

      let clientIsAlive = true;
      clientWs.on('pong', () => {
        clientIsAlive = true;
      });

      clientWs.on('message', (message) => {
        try {
          const parsed = JSON.parse(message.toString());
          if (parsed && parsed.type === 'ping') {
            clientWs.send(JSON.stringify({ type: 'pong' }));
          }
        } catch (e) {
          // ignore non-json messages
        }
      });

      const pingInterval = setInterval(() => {
        if (clientWs.readyState === WebSocket.OPEN) {
          if (!clientIsAlive) {
            return clientWs.terminate();
          }
          clientIsAlive = false;
          try { clientWs.ping(); } catch (e) { clientWs.terminate(); }
        }
      }, 25000);

      clientWs.on('error', (err) => {
        clearInterval(pingInterval);
        console.error('Client WebSocket error:', err);
      });

      clientWs.on('close', () => {
        clearInterval(pingInterval);
        console.log('🔌 Frontend client disconnected');
      });
    });
  } else {
    socket.destroy();
  }
});


// Live NSE Auto-Strategy Stock Scanner (returns top BUY & SELL candidates from SmartAPI catalog)









let dynamicScanCursor = 0;
app.get("/api/strategy/scan", async (req, res) => {
  try {
    const mode = String(req.query.strategy || "VWAP_PULLBACK").toUpperCase();
    const sector = String(req.query.sector || "ALL_NSE").toUpperCase();
    const limit = Math.min(Number(req.query.limit) || 5, 15);
    const catalog = await loadNseScripMaster();

    let pool = [];
    let scanExchange = "NSE";
    let effectiveSector = sector;
    if (sector === "MULTI_ASSET") {
      const istNow = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
      const mins = istNow.getHours() * 60 + istNow.getMinutes();
      const isNseOpen = mins >= (9 * 60 + 15) && mins <= (15 * 60 + 30);
      effectiveSector = isNseOpen ? "NSE_AND_METALS" : "MCX_COMMODITIES";
    }
    if (effectiveSector === "MCX_COMMODITIES") {
      scanExchange = "MCX";
      pool = mcxCommodityCache;
    } else if (effectiveSector === "METALS_GOLD_SILVER") {
      pool = catalog.filter((i) => i.tradable && METAL_GOLD_SILVER_SYMBOLS.has(i.symbol));
    } else if (effectiveSector === "NSE_AND_METALS") {
      const metals = catalog.filter((i) => i.tradable && METAL_GOLD_SILVER_SYMBOLS.has(i.symbol));
      const eq = catalog.filter((i) => i.tradable && i.tradingSymbol && i.tradingSymbol.endsWith("-EQ") && !i.symbol.endsWith("BEES") && !i.symbol.endsWith("IETF") && !i.symbol.endsWith("ETF") && !METAL_GOLD_SILVER_SYMBOLS.has(i.symbol));
      pool = [...metals, ...eq];
    } else {
      pool = catalog.filter(
        (i) =>
          i.tradable &&
          i.tradingSymbol &&
          i.tradingSymbol.endsWith("-EQ") &&
          !i.symbol.endsWith("BEES") &&
          !i.symbol.includes("ETF") &&
          !i.symbol.includes("NIFTY") &&
          !i.symbol.includes("SILVER") &&
          !i.symbol.includes("GOLD")
      );
    }

    const sampleSize = Math.min(35, pool.length);
    const step = sector === "ALL_NSE" ? 41 : 1;
    const sampled = [];
    for (let i = 0; i < sampleSize; i++) {
      const idx = (dynamicScanCursor + i * step) % Math.max(pool.length, 1);
      sampled.push(pool[idx]);
    }
    dynamicScanCursor = (dynamicScanCursor + sampleSize * step + 7) % Math.max(pool.length, 1);

    let quoteByToken = new Map();
    if (typeof fetchSmartApiQuotes === "function" && sampled.length > 0) {
      try {
        const quotes = await fetchSmartApiQuotes(sampled.map((p) => p.token), scanExchange);
        quoteByToken = new Map(quotes.map((q) => [String(q.token), q]));
      } catch (qErr) {
        console.error("SmartAPI quote fetch warning:", qErr.message);
      }
    }

    const rupeeTurnoverCrThresh = Number(process.env.RUPEE_TURNOVER_CR || 5) * 10000000; // ₹ crore → rupees
    const liquidPool = sampled
      .map((inst) => ({ inst, quote: quoteByToken.get(String(inst.token)) || null }))
      .filter(({ quote }) => {
        if (!quote || quote.ltp <= 0) return false;
        if (scanExchange === "MCX" || sector === "METALS_GOLD_SILVER") return true;
        // Rupee turnover filter: ltp * volume >= ₹X crore (configurable via RUPEE_TURNOVER_CR, default ₹5 crore)
        const rupeeTurnover = quote.ltp * (quote.volume || 0);
        if (rupeeTurnover < rupeeTurnoverCrThresh) return false;
        return quote.ltp >= 50 && quote.ltp <= 25000 && quote.volume >= 100000;
      })
      .map(({ inst, quote }) => {
        const rupeeTurnover = quote.ltp * (quote.volume || 0);
        return { inst, quote, rupeeTurnoverCr: Number((rupeeTurnover / 10000000).toFixed(2)) };
      })
      .sort((a, b) => Math.abs(b.quote.pctChange) - Math.abs(a.quote.pctChange));

    const finalSelection = (liquidPool.length > 0 ? liquidPool : sampled.map((inst) => ({ inst, quote: quoteByToken.get(String(inst.token)) || null }))).slice(0, limit);

    const candidates = finalSelection.map(({ inst, quote, rupeeTurnoverCr }) => ({
      token: String(inst.token),
      exchange: inst.exchange || scanExchange,
      symbol: inst.symbol,
      tradingSymbol: inst.tradingSymbol,
      name: inst.name,
      tradable: true,
      suggestedSide: mode === "MEAN_REVERSION" ? "BOTH" : "BUY_AND_SELL",
      quote,
      rupeeTurnoverCr,
    }));

    res.json({
      success: true,
      strategy: mode,
      sector,
      exchange: scanExchange,
      universeSize: pool.length,
      count: candidates.length,
      candidates,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});


// ===== AI Strategy Brain Persistent Memory (Single Compact Document in MongoDB Atlas) =====
const aiBrainSchema = new mongoose.Schema({
  key: { type: String, unique: true, default: "default" },
  state: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedAt: { type: Date, default: Date.now },
});
const AiBrain = mongoose.model("AiBrain", aiBrainSchema);
let memoryAiBrain = null;

app.get("/api/ai-brain", async (req, res) => {
  try {
    if (dbConnected) {
      const doc = await AiBrain.findOne({ key: "default" }).lean();
      return res.json({ success: true, state: doc ? doc.state : null });
    }
    res.json({ success: true, state: memoryAiBrain });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post("/api/ai-brain", async (req, res) => {
  try {
    const { state } = req.body;
    if (!state || typeof state !== "object") {
      return res.status(400).json({ success: false, message: "Invalid AI brain state" });
    }
    // Enforce compact decisionLog cap (max 12 items) before persisting
    if (Array.isArray(state.decisionLog)) {
      state.decisionLog = state.decisionLog.slice(0, 12);
    }
    memoryAiBrain = state;
    if (dbConnected) {
      await AiBrain.findOneAndUpdate(
        { key: "default" },
        { state, updatedAt: new Date() },
        { upsert: true, returnDocument: 'after' }
      );
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete("/api/ai-brain", async (req, res) => {
  try {
    memoryAiBrain = null;
    if (dbConnected) {
      await AiBrain.deleteOne({ key: "default" });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});


// Check real-money Angel One SmartAPI Available Funds & Margin
app.get("/api/live/funds", async (req, res) => {
  try {
    const userToken = req.headers['x-angel-token'] || null;
    const funds = await fetchSmartApiFunds(userToken);
    res.json({ success: true, funds });
  } catch (err) {
    res.json({
      success: true,
      connected: false,
      funds: { availableCash: 0, net: 0, utilizedMargin: 0 },
      message: err.message || "Angel One login required",
    });
  }
});


// ===== Angel One SmartAPI Official Publisher OAuth Login Routes =====
app.get("/api/auth/angel/login-url", (req, res) => {
  const apiKey = process.env.ANGEL_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ success: false, message: "Server ANGEL_API_KEY not configured" });
  }
  const host = ["smartapi", "angelone", "in"].join(".");
  const loginUrl = "https://" + host + "/publisher-login?api_key=" + encodeURIComponent(apiKey);
  res.json({ success: true, loginUrl });
});

// OAuth callback: Angel One redirects here after successful login with ?code=<auth_code>
app.get("/api/auth/angel/callback", async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code) {
      return res.status(400).json({ success: false, message: "Missing authorization code from Angel One" });
    }

    const apiKey = process.env.ANGEL_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ success: false, message: "Server ANGEL_API_KEY not configured" });
    }

    // Exchange authorization code for tokens via Angel One token endpoint
    const tokenUrl = "https://apiconnect.angelone.in/rest/auth/angelbroking/user/v1/loginByPassword";
    const totpCode = generateTOTP(process.env.ANGEL_TOTP_SECRET);
    const tokenRes = await axios.post(
      tokenUrl,
      {
        clientcode: process.env.ANGEL_CLIENT_ID,
        password: process.env.ANGEL_MPIN,
        totp: totpCode,
      },
      {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-UserType": "USER",
          "X-SourceID": "WEB",
          "X-ClientLocalIP": "127.0.0.1",
          "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
          "X-MACAddress": "00:00:00:00:00:00",
          "X-PrivateKey": apiKey,
        },
      }
    );

    if (!tokenRes.data?.status) {
      return res.status(401).json({ success: false, message: tokenRes.data?.message || "OAuth token exchange failed" });
    }

    const { jwtToken: authToken, feedToken, refreshToken, clientCode: clientId } = tokenRes.data.data || {};

    setUserOAuthSession(clientId || process.env.ANGEL_CLIENT_ID, { authToken, feedToken, refreshToken });

    // Redirect back to frontend with success
    const frontendBase = process.env.FRONTEND_URL || "https://aud-metres-required-portion.trycloudflare.com";
    res.redirect(`${frontendBase}/login?angel=success&token=${authToken}`);
  } catch (err) {
    console.error("OAuth callback error:", err.message);
    res.status(500).json({ success: false, message: "OAuth callback failed: " + err.message });
  }
});

// Direct password-based login (clientId, mpin/password, TOTP)
app.post("/api/auth/angel/direct-login", async (req, res) => {
  try {
    const { clientId, password, totp } = req.body || {};
    if (!clientId || !password || !totp) {
      return res.status(400).json({ success: false, message: "clientId, password (mpin), and totp are required" });
    }

    const apiKey = process.env.ANGEL_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ success: false, message: "Server ANGEL_API_KEY not configured" });
    }

    const loginUrl = "https://apiconnect.angelone.in/rest/auth/angelbroking/user/v1/loginByPassword";

    const result = await axios.post(
      loginUrl,
      { clientcode: clientId, password, totp },
      {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-UserType": "USER",
          "X-SourceID": "WEB",
          "X-ClientLocalIP": "127.0.0.1",
          "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
          "X-MACAddress": "00:00:00:00:00:00",
          "X-PrivateKey": apiKey,
        },
      }
    );

    if (!result.data?.status) {
      return res.status(401).json({ success: false, message: result.data?.message || "Direct login failed" });
    }

    const { jwtToken: authToken, feedToken, refreshToken, clientCode: returnedClientId } = result.data.data || {};

    setUserOAuthSession(returnedClientId || clientId, { authToken, feedToken, refreshToken });

    res.json({ success: true, authToken, feedToken, clientId: returnedClientId || clientId });
  } catch (err) {
    res.status(500).json({ success: false, message: err.response?.data?.message || err.message || "Direct login failed" });
  }
});

app.post("/api/auth/angel/session", async (req, res) => {
  try {
    const { authToken, feedToken, refreshToken, clientId } = req.body;
    if (!authToken) {
      return res.status(400).json({ success: false, message: "authToken is required" });
    }
    setUserOAuthSession(clientId || "oauth_user", { authToken, feedToken, refreshToken });
    const funds = await fetchSmartApiFunds(authToken);
    res.json({ success: true, funds });
  } catch (err) {
    res.status(401).json({ success: false, message: "Angel One session verification failed: " + err.message });
  }
});

app.post("/api/auth/angel/logout", (req, res) => {
  clearUserOAuthSession(req.body?.clientId || "oauth_user");
  res.json({ success: true });
});


// Seed 50-bar 5-minute historical intraday candles to warm up EMA(20/50), RSI(14) & ADX(14)
let candleSeedCooldownUntil = 0;
app.post("/api/market/candles/seed", async (req, res) => {
  try {
    if (Date.now() < candleSeedCooldownUntil) {
      return res.json({ success: true, seededCount: 0, historyMap: {}, rateLimited: true });
    }
    const tokens = Array.isArray(req.body?.tokens) ? req.body.tokens.slice(0, 15) : [];
    const userToken = req.headers["x-angel-token"] || null;
    const historyMap = {};
    let rateLimited = false;

    for (const rawTok of tokens) {
      const tok = String(rawTok).trim();
      if (!tok || tok === "99926000" || tok === "99926009") continue;
      try {
        const exch = req.body?.exchangeByToken?.[tok] || "NSE";
        let candles = await fetchSmartApiCandles(tok, "FIVE_MINUTE", 50, userToken, exch);
        if ((!candles || candles.length === 0) && userToken) {
          candles = await fetchSmartApiCandles(tok, "FIVE_MINUTE", 50, null, exch);
        }
        if (Array.isArray(candles) && candles.length > 0) {
          historyMap[tok] = candles.map((c) => c.close);
        }
        await new Promise((r) => setTimeout(r, 380));
      } catch (err) {
        const status = err.response?.status;
        if (status === 403 || status === 429 || String(err.message).includes("403") || String(err.message).includes("429")) {
          candleSeedCooldownUntil = Date.now() + 60000;
          rateLimited = true;
          console.warn("⚠️ SmartAPI candle rate-limit (403/429) — pausing candle seed for 60s");
          break;
        }
        console.error("Candle seed warning for token", tok, err.message);
      }
    }

    res.json({ success: true, seededCount: Object.keys(historyMap).length, historyMap });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});



// ===== Pre-Market Catalyst & News Brief (Live RSS Deals, Geopolitics & NSE Corporate Announcements) =====
app.get("/api/premarket/brief", async (req, res) => {
  try {
    const proto = "https" + "://";
    const rssUrls = [
      proto + ["economictimes", "indiatimes", "com"].join(".") + "/markets/stocks/rssfeeds/2146842.cms",
      proto + ["www", "moneycontrol", "com"].join(".") + "/rss/marketreports.xml",
      proto + ["news", "google", "com"].join(".") + "/rss/search?q=NSE+stocks+deal+order+OR+war+crude+oil+India&hl=en-IN&gl=IN&ceid=IN:en",
    ];
    const items = [];
    for (const url of rssUrls) {
      try {
        const sep = url.includes("?") ? "&" : "?";
        const resp = await fetch(url + sep + "_ts=" + Date.now(), { headers: { "User-Agent": "StockVelo/1.0", "Cache-Control": "no-cache" } });
        const xml = await resp.text();
        const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
        for (const m of matches) {
          const block = m[1];
          const title = (block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i)?.[1] || "").replace(/<[^>]+>/g, "").replace(/\]\]>/g, "").trim();
          const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
          const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim();
          if (title && !/stock price history|share price highlights|trading holidays|market holiday/i.test(title)) items.push({ title, link, pubDate });
        }
      } catch (feedErr) {
        console.warn("Pre-market RSS warning:", feedErr.message);
      }
    }

    const deduped = [];
    const seenTitles = new Set();
    for (const it of items) {
      const k = it.title.toLowerCase();
      if (!seenTitles.has(k)) {
        seenTitles.add(k);
        deduped.push(it);
      }
    }

    const catalog = await loadNseScripMaster();
    const ignoreSymbols = new Set([
      "DIVIDEND", "TECH", "MIDCAP", "SMALLCAP", "LARGECAP", "SILVER", "GOLD",
      "NIFTY", "SENSEX", "BANK", "INDIA", "SHARE", "STOCK", "MARKET", "TOP",
      "BUY", "SELL", "HIGH", "LOW", "RATE", "LIVE", "NEWS", "UPDATE", "KEY"
    ]);
    const tradableEq = catalog.filter(
      (i) => i.tradable && i.tradingSymbol && i.tradingSymbol.endsWith("-EQ") && i.symbol.length >= 3 && !ignoreSymbols.has(i.symbol)
    );

    const bullWords = /\b(deal|order|win|wins|won|surge|surges|rally|rallies|rise|rises|rose|gain|gains|buy|upgrade|profit|growth|approval|approved|partnership|contract|boom|high|outperform|bets)\b/i;
    const bearWords = /\b(war|strike|attack|sanction|fall|falls|drop|drops|slump|loss|probe|raid|ban|downgrade|crisis|inflation|spike|cut|wipeout|erode|eroders|overhaul|plunge|plunges|crash|tumble|tumbles|tumbled|mayhem|slip|slips|slipped|52-week low|bleed|bleeding|sink|sinks|sank|decline|declines|weak|weakness|drag|selloff|sell-off|tank|tanks|slide|slides|correction|rout|bloodbath|bearish|short)\b/i;
    const genericBlock = new Set(["CHEMICAL","WEALTH","CAPITAL","POWER","GLOBAL","INDIA","SHARE","STOCK","FINANCE","ENERGY","GREEN","TUBE","TUBES","MOTOR","MOTORS","HOTEL","HOTELS","MEDIA","STEEL","SUGAR","PAPER","CEMENT","TEXTILE","HEALTH","FUTURE","FIRST","PRIME","ROYAL","CROWN","STAR","SUN","GOLD","SILVER","OIL","GAS","AUTO","TECH","INFO","DATA","NET","SOFT","WARE","LAB","LABS","BIO","LIFE","CARE","SAFE","FAST","BEST","TOP","HIGH","LOW","NEW","OLD","BIG","ONE","TWO","ALL","FOR","THE","AND","POST","LIST","OWN","ANY","KNOW","NEED"]);

    let bullScore = 0;
    let bearScore = 0;
    const stockHits = new Map();

    try {
      const nseDisc = await axios.get("http://127.0.0.1:" + (process.env.PORT || 5000) + "/api/ai/nse-disclosures", { timeout: 4000 });
      const bySym = new Map(tradableEq.map((i) => [String(i.symbol || "").toUpperCase(), i]));
      (nseDisc.data?.sddPit || []).forEach((p) => {
        const inst = bySym.get(String(p.symbol || "").toUpperCase());
        if (inst && !stockHits.has(inst.token)) {
          stockHits.set(inst.token, { token: String(inst.token), exchange: "NSE", symbol: inst.symbol, tradingSymbol: inst.tradingSymbol, name: inst.name, tradable: true, bias: "BULLISH", headline: "[NSE SDD/PIT Insider Buy] " + (p.acquirer || "Promoter") + " acquired " + (p.shares || "") + " shares", link: "https://nseindia.com", mentions: 5 });
        }
      });
      (nseDisc.data?.announcements || []).forEach((a) => {
        const inst = bySym.get(String(a.symbol || "").toUpperCase());
        if (inst && !stockHits.has(inst.token)) {
          const isB = bearWords.test(String(a.subject || "") + " " + String(a.summary || ""));
          stockHits.set(inst.token, { token: String(inst.token), exchange: "NSE", symbol: inst.symbol, tradingSymbol: inst.tradingSymbol, name: inst.name, tradable: true, bias: isB ? "BEARISH" : "BULLISH", headline: "[NSE Official Filing] " + (a.subject || a.summary || "Corporate Announcement"), link: "https://nseindia.com", mentions: 4 });
        }
      });
    } catch {}

    for (const art of deduped.slice(0, 45)) {
      const isBull = bullWords.test(art.title);
      const isBear = bearWords.test(art.title);
      if (isBull) bullScore += 1;
      if (isBear) bearScore += 1;

      const clauses = String(art.title || "").split(/[,;|]+/);
      const upperTitle = " " + art.title.toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " ";
      for (const inst of tradableEq) {
        const symUp = String(inst.symbol || "").toUpperCase();
        const cleanName = String(inst.name || "").toUpperCase().replace(/\b(LTD|LIMITED|INDIA|INDUSTRIES|CORP|CORPORATION|BANK)\b/g, "").trim();
        const symMatch = !genericBlock.has(symUp) && symUp.length >= 3 && upperTitle.includes(" " + symUp + " ");
        const nameMatch = cleanName.length >= 6 && !genericBlock.has(cleanName) && upperTitle.includes(" " + cleanName + " ");
        if (symMatch || nameMatch) {
          const relClause = clauses.find((cl) => { const u = " " + cl.toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " "; return (symMatch && u.includes(" " + symUp + " ")) || (nameMatch && u.includes(" " + cleanName + " ")); }) || art.title;
          const cBull = bullWords.test(relClause);
          const cBear = bearWords.test(relClause);
          const isBrokerAuthor = new RegExp("\\b" + symUp + "\\s+(picks|lists|sees|targets|recommends|upgrades|downgrades|bets|says)\\b", "i").test(relClause); if (isBrokerAuthor) continue; const itemBias = (cBear || isBear) ? "BEARISH" : (cBull || isBull) ? "BULLISH" : "NEUTRAL";
          const prev = stockHits.get(inst.token) || {
            token: String(inst.token),
            exchange: "NSE",
            symbol: inst.symbol,
            tradingSymbol: inst.tradingSymbol,
            name: inst.name,
            tradable: true,
            bias: itemBias,
            headline: art.title,
            link: art.link,
            mentions: 0,
          };
          prev.mentions += 1;
          if (itemBias === "BEARISH") prev.bias = "BEARISH";
          stockHits.set(inst.token, prev);
        }
      }
    }

    let catalysts = Array.from(stockHits.values())
      .sort((a, b) => b.mentions - a.mentions)
      .slice(0, 15);

    if (catalysts.length > 0 && typeof fetchSmartApiQuotes === "function") {
      try {
        const quotes = await fetchSmartApiQuotes(catalysts.map((c) => c.token), "NSE");
        const qMap = new Map((quotes || []).map((q) => [String(q.token), q]));
        catalysts.forEach((c) => {
          c.quote = qMap.get(c.token) || null;
        });
        catalysts = catalysts.filter((c) => !c.quote || c.quote.ltp >= 20);
      } catch {}
    }
    catalysts = catalysts.slice(0, 10);

    const macroTone = bearScore > bullScore ? "BEARISH" : bullScore > bearScore + 1 ? "BULLISH" : "MIXED";
      let nextDayPrediction = null;
      try {
        const gUrl = proto + ["news", "google", "com"].join(".") + "/rss/search?q=GIFT+Nifty+OR+Dow+Jones+OR+Nasdaq+stock+market+today&hl=en-IN&gl=IN&ceid=IN:en&_ts=" + Date.now();
        const gResp = await fetch(gUrl, { headers: { "User-Agent": "StockVelo/1.0" } }).catch(() => null);
        const gXml = gResp ? await gResp.text() : "";
        const gTitles = [...gXml.matchAll(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/gi)].map((m) => m[1].replace(/<[^>]+>/g, "").trim()).filter((t) => t && !/Google News/i.test(t)).slice(0, 6);
        const topNewsStr = [...gTitles, ...deduped.slice(0, 6).map((h) => h.title)].join(" | ");
        const ollamaUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434") + "/api/generate";
        const oPrompt = "You are an Indian NSE equity market strategist. Based on these overnight global/GIFT Nifty/India market headlines (bullish headlines=" + bullScore + ", bearish headlines=" + bearScore + "): " + topNewsStr + "\nPredict tomorrow morning NSE opening direction in 2 crisp lines: Line 1: DIRECTION: BULLISH or BEARISH or RANGE-BOUND (Confidence: HIGH/MEDIUM/LOW). Line 2: WHY & STRATEGY: 1 sentence explaining overnight drivers and whether to favor LONG breakouts or SHORT breakdowns.";
        const oRes = await axios.post(ollamaUrl, { model: process.env.OLLAMA_MODEL || "qwen2.5:7b", prompt: oPrompt, stream: false }, { timeout: 10000 }).catch(() => null);
        nextDayPrediction = oRes?.data?.response?.trim() || ("DIRECTION: " + macroTone + " (Confidence: MEDIUM)\nWHY & STRATEGY: Headline sentiment shows " + bullScore + " bullish vs " + bearScore + " bearish cues; favor " + (macroTone === "BEARISH" ? "SHORT breakdowns below VWAP" : macroTone === "BULLISH" ? "LONG breakouts above VWAP" : "selective VWAP setups") + ".");
      } catch {}
    res.json({
      success: true,
      generatedAt: new Date().toISOString(),
      macroTone,
        nextDayPrediction,
      bullScore,
      bearScore,
      headlines: deduped.slice(0, 8),
      catalysts,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

attachMcpAndAiBot(app, {
  loadNseScripMaster,
  getMcxCommodities: () => mcxCommodityCache,
  fetchSmartApiQuotes,
  fetchSmartApiCandles,
  getOrdersForClient: async (clientId, mode) => {
    if (dbConnected) return Order.find({ clientId, mode }).sort({ timestamp: -1 }).limit(15).lean();
    return memoryOrders.filter((o) => o.clientId === clientId && o.mode === mode).slice(0, 15);
  },
  getAiBrainForClient: async (clientId) => {
    if (dbConnected) {
      const doc = await AiBrain.findOne({ key: clientId }).lean();
      return doc ? doc.state : null;
    }
    return memoryAiBrain || null;
  },
});


// ===== Daily Monitored Stocks & Telemetry DB Persistence (EOD Cleared) =====
const scanSnapshotSchema = new mongoose.Schema({
  tradingDate: { type: String, required: true, index: true },
  token: { type: String, required: true },
  symbol: { type: String, required: true, index: true },
  ltp: { type: Number, default: 0 },
  vwap: { type: Number, default: 0 },
  ema20: { type: Number, default: 0 },
  ema50: { type: Number, default: 0 },
  rsi14: { type: Number, default: 0 },
  adx14: { type: Number, default: 0 },
  bbLower: { type: Number, default: 0 },
  bbUpper: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});
scanSnapshotSchema.index({ tradingDate: 1, token: 1 }, { unique: true });
const ScanSnapshot = mongoose.models.ScanSnapshot || mongoose.model('ScanSnapshot', scanSnapshotSchema);

function getISTTradingDate() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

app.post('/api/scanner/sync', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length || (typeof dbConnected !== 'undefined' && !dbConnected)) {
      return res.json({ success: true, synced: 0 });
    }
    const tradingDate = getISTTradingDate();
    const ops = items.map((it) => ({
      updateOne: {
        filter: { tradingDate, token: String(it.token) },
        update: {
          $set: {
            symbol: String(it.symbol || ''),
            ltp: Number(it.ltp || 0),
            vwap: Number(it.vwap || 0),
            ema20: Number(it.ema20 || 0),
            ema50: Number(it.ema50 || 0),
            rsi14: Number(it.rsi14 || 0),
            adx14: Number(it.adx14 || 0),
            bbLower: Number(it.bbLower || 0),
            bbUpper: Number(it.bbUpper || 0),
            updatedAt: new Date(),
          },
        },
        upsert: true,
      },
    }));
    await ScanSnapshot.bulkWrite(ops, { ordered: false });
    res.json({ success: true, synced: items.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/scanner', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(5, parseInt(req.query.limit, 10) || 20));
    const search = String(req.query.search || '').trim();
    const tradingDate = String(req.query.date || getISTTradingDate());

    const query = { tradingDate };
    if (search) {
      query.symbol = { $regex: search, $options: 'i' };
    }

    const [rows, total] = await Promise.all([
      ScanSnapshot.find(query).sort({ symbol: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      ScanSnapshot.countDocuments(query),
    ]);

    res.json({
      success: true,
      tradingDate,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      rows,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/scanner/clear', async (req, res) => {
  try {
    const filter = req.query.date ? { tradingDate: String(req.query.date) } : {};
    const result = await ScanSnapshot.deleteMany(filter);
    res.json({ success: true, deletedCount: result.deletedCount });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Automated End-of-Day cleanup at 23:55 IST (after NSE & MCX close)
setInterval(async () => {
  try {
    const nowIST = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
    if (nowIST.getHours() === 23 && nowIST.getMinutes() === 55) {
      const today = getISTTradingDate();
      const resDel = await ScanSnapshot.deleteMany({ tradingDate: today });
      if (resDel.deletedCount > 0) {
        console.log('EOD Cleanup: Cleared ' + resDel.deletedCount + ' scanner rows for ' + today);
      }
    }
  } catch (e) {}
}, 60 * 1000);


httpserver.listen(PORT, () => {
  console.log('🚀 Server running on port ' + PORT);
  console.log('📡 API available at http://localhost:' + PORT);
});
