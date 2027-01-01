import fs from 'node:fs';
import path from 'node:path';
const SESSION_CACHE_FILE = path.resolve(process.cwd(), '.angel_session.json');

function readDiskSession() {
  try {
    if (!fs.existsSync(SESSION_CACHE_FILE)) return null;
    const saved = JSON.parse(fs.readFileSync(SESSION_CACHE_FILE, 'utf8'));
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (saved && saved.date === todayIST && saved.data?.jwtToken && saved.data?.feedToken) {
      return saved.data;
    }
  } catch {}
  return null;
}

function writeDiskSession(data) {
  try {
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    fs.writeFileSync(SESSION_CACHE_FILE, JSON.stringify({ date: todayIST, data }, null, 2));
  } catch {}
}
import crypto from 'node:crypto';
import axios from 'axios';
import WebSocket from 'ws';

// 1. Automated TOTP Generator
export function generateTOTP(base32Secret) {
  const cleaned = (base32Secret || '').replace(/[^A-Z2-7]/gi, '').toUpperCase();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of cleaned) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  const counter = BigInt(Math.floor(Math.floor(Date.now() / 1000) / 30));
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(counter);
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1000000;
  return code.toString().padStart(6, '0');
}

// 2. SmartAPI Login to Fetch jwtToken & feedToken
let _inFlightLogin = null;
let _lastLoginData = null;
let _lastLoginAt = 0;

async function getAngelSession(forceRefresh = false) {
  if (!forceRefresh && _lastLoginData && (Date.now() - _lastLoginAt) < 35000) {
    return _lastLoginData;
  }
  if (_inFlightLogin) return _inFlightLogin;
  _inFlightLogin = (async () => {
    try {
  const loginUrl =
    'https://' +
    'apiconnect.angelone.in' +
    '/rest/auth/angelbroking/user/v1/loginByPassword';

  const res = await axios.post(
    loginUrl,
    {
      clientcode: process.env.ANGEL_CLIENT_ID,
      password: process.env.ANGEL_MPIN,
      totp: generateTOTP(process.env.ANGEL_TOTP_SECRET),
    },
    {
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-UserType': 'USER',
        'X-SourceID': 'WEB',
        'X-ClientLocalIP': '127.0.0.1',
        'X-ClientPublicIP': process.env.ANGEL_PUBLIC_IP || '127.0.0.1',
        'X-MACAddress': '00:00:00:00:00:00',
        'X-PrivateKey': process.env.ANGEL_API_KEY,
      },
    }
  );

  if (!res.data?.status) {
    throw new Error(`Login failed: ${JSON.stringify(res.data)}`);
  }
  writeDiskSession(res.data.data);
  _lastLoginData = res.data.data;
  _lastLoginAt = Date.now();
  sharedRestSession = res.data.data;
  return res.data.data;
    } finally {
      _inFlightLogin = null;
    }
  })();
  return _inFlightLogin;
}

// 3. Little-Endian Binary Packet Parser (LTP, Quote, Snap Quote)
function parseBinaryTick(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 51) return null;

  const subscriptionMode = buffer.readInt8(0); // 1 = LTP, 2 = Quote, 3 = Snap Quote
  const exchangeType = buffer.readInt8(1);     // 1 = NSE_CM, 2 = NSE_FO, 3 = BSE_CM, 5 = MCX_FO
  const token = buffer.subarray(2, 27).toString('utf8').replace(/\0/g, '');
  const sequenceNumber = Number(buffer.readBigInt64LE(27));
  const exchangeTimestamp = Number(buffer.readBigInt64LE(35));
  const divisor = exchangeType === 13 ? 10000000 : 100;
  const ltp = Number(buffer.readBigInt64LE(43)) / divisor;

  const tick = {
    mode: subscriptionMode,
    exchangeType,
    token,
    sequenceNumber,
    exchangeTimestamp,
    ltp,
  };

  if (subscriptionMode >= 2 && buffer.length >= 123) {
    tick.lastTradedQty = Number(buffer.readBigInt64LE(51));
    tick.avgTradedPrice = Number(buffer.readBigInt64LE(59)) / divisor;
    tick.volume = Number(buffer.readBigInt64LE(67));
    tick.totalBuyQty = buffer.readDoubleLE(75);
    tick.totalSellQty = buffer.readDoubleLE(83);
    tick.open = Number(buffer.readBigInt64LE(91)) / divisor;
    tick.high = Number(buffer.readBigInt64LE(99)) / divisor;
    tick.low = Number(buffer.readBigInt64LE(107)) / divisor;
    tick.close = Number(buffer.readBigInt64LE(115)) / divisor;
  }

  if (subscriptionMode === 3 && buffer.length >= 147) {
    tick.lastTradedTimestamp = Number(buffer.readBigInt64LE(123));
    tick.openInterest = Number(buffer.readBigInt64LE(131));
    tick.openInterestChange = Number(buffer.readBigInt64LE(139));
  }

  return tick;
}

// 4. Intraday Metrics Computation from Mode 2 Quote Data
function computeIntradayMetrics(tick) {
  const { ltp, close, open, high, low, avgTradedPrice, volume, totalBuyQty, totalSellQty } = tick;
  const change = ltp - (close || ltp);
  const pctChange = close && close !== 0 ? (change / close) * 100 : 0;
  const buySellPressure =
    totalBuyQty !== undefined && totalSellQty !== undefined ? totalBuyQty - totalSellQty : 0;
  const totalQty = (totalBuyQty || 0) + (totalSellQty || 0);

  return {
    ...tick,
    change,
    pctChange,
    open,
    high,
    low,
    vwap: avgTradedPrice,
    volume,
    buySellPressure,
    buySellImbalance: totalQty > 0 ? ((totalBuyQty - totalSellQty) / totalQty) * 100 : 0,
  };
}

// 5. Server Mode: Top 12 NSE Tokens + Dynamic Watchlist + Auto-Reconnect + Live Orders

let sharedRestSession = null;

const userOAuthSessions = new Map();

export function setUserOAuthSession(clientId, { authToken, feedToken, refreshToken }) {
  const key = String(clientId || "default").trim();
  const session = {
    clientId: key,
    jwtToken: authToken,
    feedToken: feedToken || "",
    refreshToken: refreshToken || "",
    updatedAt: Date.now(),
  };
  userOAuthSessions.set(key, session);
  sharedRestSession = session;
  return session;
}

export function getActiveUserSession(clientId) {
  if (clientId && userOAuthSessions.has(String(clientId))) {
    return userOAuthSessions.get(String(clientId));
  }
  return sharedRestSession;
}

export function clearUserOAuthSession(clientId) {
  if (clientId) userOAuthSessions.delete(String(clientId));
  sharedRestSession = null;
}


function formatIstDateTime(dateObj) {
  const ist = new Date(dateObj.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const pad = (n) => String(n).padStart(2, "0");
  return (
    ist.getFullYear() + "-" +
    pad(ist.getMonth() + 1) + "-" +
    pad(ist.getDate()) + " " +
    pad(ist.getHours()) + ":" +
    pad(ist.getMinutes())
  );
}

export async function fetchSmartApiCandles(symbolToken, interval = "FIVE_MINUTE", maxBars = 50, explicitAuthToken = null, exchange = "NSE") {
  let activeToken = explicitAuthToken || sharedRestSession?.jwtToken;
  if (!activeToken) {
    sharedRestSession = await getAngelSession();
    activeToken = sharedRestSession.jwtToken;
  }

  const now = new Date();
  const fromDate = new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000); // 5 days back covers weekends/holidays
  const candleUrl =
    "https://" +
    "apiconnect.angelone.in" +
    "/rest/secure/angelbroking/historical/v1/getCandleData";

  const payload = {
    exchange: String(exchange || "NSE").toUpperCase(),
    symboltoken: String(symbolToken),
    interval,
    fromdate: formatIstDateTime(fromDate),
    todate: formatIstDateTime(now),
  };

  let res;
  for (let candleAttempt = 0; candleAttempt < 2; candleAttempt++) {
    try {
      res = await axios.post(candleUrl, payload, {
    headers: {
      Authorization: `Bearer ${activeToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-UserType": "USER",
      "X-SourceID": "WEB",
      "X-ClientLocalIP": "127.0.0.1",
      "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
      "X-MACAddress": "00:00:00:00:00:00",
      "X-PrivateKey": process.env.ANGEL_API_KEY,
    },
  });

      if (res?.data?.status === false && candleAttempt === 0) {
        console.warn("[AngelCandles] Refreshing session after API response:", res.data.errorcode, res.data.message);
        sharedRestSession = await getAngelSession(true);
        activeToken = sharedRestSession.jwtToken;
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      break;
    } catch (cErr) {
      if (candleAttempt === 0 && !explicitAuthToken && (cErr.response?.status === 401 || cErr.response?.status === 403)) {
        sharedRestSession = await getAngelSession(true);
        activeToken = sharedRestSession.jwtToken;
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      throw cErr;
    }
  }
  const rows = Array.isArray(res?.data?.data) ? res.data.data : [];
  // Each row: [timestamp, open, high, low, close, volume]
  return rows.slice(-maxBars).map((r) => ({
    timestamp: r[0],
    open: Number(r[1]),
    high: Number(r[2]),
    low: Number(r[3]),
    close: Number(r[4]),
    volume: Number(r[5] || 0),
  }));
}

export async function fetchSmartApiQuotes(tokens, defaultExchange = "NSE", explicitAuthToken = null) {
  const cleaned = [...new Set(tokens.map((t) => String(t).trim()).filter(Boolean))].slice(0, 50);
  if (!cleaned.length) return [];
  let activeToken = explicitAuthToken || sharedRestSession?.jwtToken;
  if (!activeToken) {
    sharedRestSession = await getAngelSession();
    activeToken = sharedRestSession.jwtToken;
  }

  const quoteUrl =
    "https://" +
    "apiconnect.angelone.in" +
    "/rest/secure/angelbroking/market/v1/quote/";

  let res;
  try {
    res = await axios.post(
      quoteUrl,
      { mode: "FULL", exchangeTokens: { [String(defaultExchange || "NSE").toUpperCase()]: cleaned } },
      {
        headers: {
          Authorization: `Bearer ${activeToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-UserType": "USER",
          "X-SourceID": "WEB",
          "X-ClientLocalIP": "127.0.0.1",
          "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
          "X-MACAddress": "00:00:00:00:00:00",
          "X-PrivateKey": process.env.ANGEL_API_KEY,
        },
      }
    );
  } catch (err) {
    // Refresh session once if token expired
    sharedRestSession = await getAngelSession();
    res = await axios.post(
      quoteUrl,
      { mode: "FULL", exchangeTokens: { [String(defaultExchange || "NSE").toUpperCase()]: cleaned } },
      {
        headers: {
          Authorization: `Bearer ${sharedRestSession.jwtToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-UserType": "USER",
          "X-SourceID": "WEB",
          "X-ClientLocalIP": "127.0.0.1",
          "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
          "X-MACAddress": "00:00:00:00:00:00",
          "X-PrivateKey": process.env.ANGEL_API_KEY,
        },
      }
    );
  }

  const fetched = res.data?.data?.fetched || [];
  return fetched.map((q) => {
    const ltp = Number(q.ltp || 0);
    const close = Number(q.close || ltp);
    const open = Number(q.open || ltp);
    const high = Number(q.high || ltp);
    const low = Number(q.low || ltp);
    const vwap = Number(q.avgPrice || ltp);
    const volume = Number(q.tradeVolume || 0);
    const totalBuyQty = Number(q.totBuyQuan || 0);
    const totalSellQty = Number(q.totSellQuan || 0);
    const totalBook = totalBuyQty + totalSellQty;
    const change = ltp - close;
    const pctChange = close > 0 ? (change / close) * 100 : 0;

    return {
      token: String(q.symbolToken),
      exchange: String(q.exchange || defaultExchange || "NSE").toUpperCase(),
      ltp,
      open,
      high,
      low,
      close,
      vwap,
      volume,
      change,
      pctChange,
      totalBuyQty,
      totalSellQty,
      buySellImbalance: totalBook > 0 ? ((totalBuyQty - totalSellQty) / totalBook) * 100 : 0,
    };
  });
}


export async function fetchSmartApiFunds(explicitAuthToken) {
  const tokenToUse = explicitAuthToken || sharedRestSession?.jwtToken;
  let activeOrderToken = authToken || sharedRestSession?.jwtToken;
  if (!activeOrderToken) {
    sharedRestSession = await getAngelSession();
    activeOrderToken = sharedRestSession.jwtToken;
  }
  const rmsUrl = "https://" + "apiconnect.angelone.in" + "/rest/secure/angelbroking/user/v1/getRMS";
  const res = await axios.get(rmsUrl, {
    headers: {
      Authorization: `Bearer ${sharedRestSession.jwtToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-UserType": "USER",
      "X-SourceID": "WEB",
      "X-ClientLocalIP": "127.0.0.1",
      "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
      "X-MACAddress": "00:00:00:00:00:00",
      "X-PrivateKey": process.env.ANGEL_API_KEY,
    },
  });
  if (!res.data?.status) {
    throw new Error(res.data?.message || "Failed to fetch Angel One funds");
  }
  const d = res.data.data || {};
  return {
    availableCash: Number(d.availablecash || 0),
    netMargin: Number(d.net || 0),
    utilizedMargin: Number(d.utiliseddebits || 0),
  };
}

export async function placeSmartApiOrder({
  tradingSymbol,
  symbolToken,
  transactionType,
  quantity,
  price = 0,
  orderType = "MARKET",
  productType = "INTRADAY",
  exchange = "NSE",
  authToken = null,
}) {
  if (!sharedRestSession?.jwtToken) {
    sharedRestSession = await getAngelSession();
  }

  // Map UI productType to Angel One SmartAPI codes (CNC = Delivery, MIS = Intraday)
  const rawProd = String(productType || "INTRADAY").toUpperCase();
  const exch = String(exchange || "NSE").toUpperCase();
  const brokerProduct = rawProd === "INTRADAY" || rawProd === "MIS" ? "MIS" : (exch === "MCX" ? "NRML" : "CNC");
  const cleanTradingSymbol = exch === "NSE" && !String(tradingSymbol).endsWith("-EQ") ? tradingSymbol + "-EQ" : String(tradingSymbol);

  const orderUrl = "https://" + "apiconnect.angelone.in" + "/rest/secure/angelbroking/order/v1/placeOrder";
  const payload = {
    variety: "NORMAL",
    tradingsymbol: cleanTradingSymbol,
    symboltoken: String(symbolToken),
    transactiontype: String(transactionType).toUpperCase(),
    exchange: exch,
    ordertype: String(orderType).toUpperCase(),
    producttype: brokerProduct,
    duration: "DAY",
    price: String(orderType).toUpperCase() === "LIMIT" ? String(price) : "0",
    squareoff: "0",
    stoploss: "0",
    quantity: String(quantity),
  };

  const res = await axios.post(orderUrl, payload, {
    headers: {
      Authorization: `Bearer ${activeOrderToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-UserType": "USER",
      "X-SourceID": "WEB",
      "X-ClientLocalIP": "127.0.0.1",
      "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
      "X-MACAddress": "00:00:00:00:00:00",
      "X-PrivateKey": process.env.ANGEL_API_KEY,
    },
  });

  if (!res.data?.status || !res.data?.data?.orderid) {
    throw new Error(res.data?.message || "Live order rejected by Angel One SmartAPI");
  }
  return res.data.data;
}

export async function startMarketFeedServer(onTickCallback, broadcastCallback) {
  const wsUrl = 'wss://smartapisocket.angelone.in/smart-stream';
  let ws = null;
  let currentSession = null;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let reconnectDelay = 2000;
  const savedDynamicNse = new Set();
  const savedDynamicMcx = new Set();
  const maxReconnectDelay = 30000;
  let isManuallyClosed = false;

  // Top 12 NSE Instruments
  let watchlistTokens = [
    '99926000', // NIFTY 50
    '3045',     // SBIN-EQ
    '2885',     // RELIANCE-EQ
    '11536',    // TCS-EQ
    '1594',     // INFY-EQ
    '1333',     // HDFCBANK-EQ
    '4963',     // ICICIBANK-EQ
    '10604',    // BHARTIARTL-EQ
    '1660',     // ITC-EQ
    '11483',    // LT-EQ
    '5900',     // AXISBANK-EQ
    '3456',     // TATAMOTORS-EQ
  ];

  function subscribeTokens(tokens, action = 1, mode = 2, exchangeType = 1) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        correlationID: `stockvelo_${Date.now()}`,
        action,
        params: {
          mode,
          tokenList: [{ exchangeType, tokens }],
        },
      })
    );
  }

  function setWatchlist(newTokens, mode = 2, exchangeType = 1) {
    const cleaned = [...new Set(newTokens.map((t) => String(t).trim()).filter(Boolean))];
    const toUnsubscribe = watchlistTokens.filter((t) => !cleaned.includes(t));
    const toSubscribe = cleaned.filter((t) => !watchlistTokens.includes(t));

    if (toUnsubscribe.length > 0) subscribeTokens(toUnsubscribe, 0, mode, exchangeType);
    if (toSubscribe.length > 0) subscribeTokens(toSubscribe, 1, mode, exchangeType);

    watchlistTokens = cleaned;
    return watchlistTokens;
  }

  function stopAutoReconnect() {
    isManuallyClosed = true;
    clearTimeout(reconnectTimer);
  }

  async function placeLiveOrder({
    tradingSymbol,
    symbolToken,
    transactionType,
    quantity,
    price = 0,
    orderType = 'MARKET',
    productType = 'INTRADAY',
  }) {
    if (!currentSession?.jwtToken) {
      throw new Error('SmartAPI session not active. Start Live Feed first.');
    }

    const orderUrl =
      'https://' +
      'apiconnect.angelone.in' +
      '/rest/secure/angelbroking/order/v1/placeOrder';

    const payload = {
      variety: 'NORMAL',
      tradingsymbol: tradingSymbol,
      symboltoken: String(symbolToken),
      transactiontype: transactionType.toUpperCase(),
      exchange: 'NSE',
      ordertype: orderType,
      producttype: productType,
      duration: 'DAY',
      price: orderType === 'LIMIT' ? String(price) : '0',
      squareoff: '0',
      stoploss: '0',
      quantity: String(quantity),
    };

    const res = await axios.post(orderUrl, payload, {
      headers: {
        Authorization: `Bearer ${currentSession.jwtToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-UserType': 'USER',
        'X-SourceID': 'WEB',
        'X-ClientLocalIP': '127.0.0.1',
        'X-ClientPublicIP': process.env.ANGEL_PUBLIC_IP || '127.0.0.1',
        'X-MACAddress': '00:00:00:00:00:00',
        'X-PrivateKey': process.env.ANGEL_API_KEY,
      },
    });

    if (!res.data?.status) {
      throw new Error(res.data?.message || 'Live order rejected by Angel One');
    }
    return res.data.data;
  }


  async function fetchMarketQuotes(tokens) {
    const cleaned = [...new Set(tokens.map((t) => String(t).trim()).filter(Boolean))].slice(0, 50);
    if (!cleaned.length) return [];
    if (!currentSession?.jwtToken) {
      currentSession = await getAngelSession();
    }

    const quoteUrl =
      "https://" +
      "apiconnect.angelone.in" +
      "/rest/secure/angelbroking/market/v1/quote/";

    const res = await axios.post(
      quoteUrl,
      { mode: "FULL", exchangeTokens: { [String(defaultExchange || "NSE").toUpperCase()]: cleaned } },
      {
        headers: {
          Authorization: `Bearer ${currentSession.jwtToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-UserType": "USER",
          "X-SourceID": "WEB",
          "X-ClientLocalIP": "127.0.0.1",
          "X-ClientPublicIP": process.env.ANGEL_PUBLIC_IP || "127.0.0.1",
          "X-MACAddress": "00:00:00:00:00:00",
          "X-PrivateKey": process.env.ANGEL_API_KEY,
        },
      }
    );

    const fetched = res.data?.data?.fetched || [];
    return fetched.map((q) => {
      const ltp = Number(q.ltp || 0);
      const close = Number(q.close || ltp);
      const open = Number(q.open || ltp);
      const high = Number(q.high || ltp);
      const low = Number(q.low || ltp);
      const vwap = Number(q.avgPrice || ltp);
      const volume = Number(q.tradeVolume || 0);
      const totalBuyQty = Number(q.totBuyQuan || 0);
      const totalSellQty = Number(q.totSellQuan || 0);
      const totalBook = totalBuyQty + totalSellQty;
      const change = ltp - close;
      const pctChange = close > 0 ? (change / close) * 100 : 0;

      return {
        token: String(q.symbolToken),
        ltp,
        open,
        high,
        low,
        close,
        vwap,
        volume,
        change,
        pctChange,
        totalBuyQty,
        totalSellQty,
        buySellImbalance: totalBook > 0 ? ((totalBuyQty - totalSellQty) / totalBook) * 100 : 0,
      };
    });
  }

  async function connect() {
    const session = await getAngelSession();
    currentSession = session;

    ws = new WebSocket(wsUrl, {
      headers: {
        Authorization: `Bearer ${session.jwtToken}`,
        'x-api-key': process.env.ANGEL_API_KEY,
        'x-client-code': process.env.ANGEL_CLIENT_ID,
        'x-feed-token': session.feedToken,
      },
    });

    ws.on('open', () => {
      console.log('Connected to SmartAPI WebSocket v2');
      reconnectDelay = 2000;

      heartbeatTimer = setInterval(() => {
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send('ping');
        }
      }, 25000);

      subscribeTokens(watchlistTokens, 1);
      if (savedDynamicNse.size > 0) subscribeTokens([...savedDynamicNse], 1);
      if (savedDynamicMcx.size > 0) subscribeTokens([...savedDynamicMcx], 1, 2, 5);
      // Auto-subscribe active MCX commodity futures immediately on exchangeType 5 (MCX_FO)
        (async () => {
          try {
            const scripUrl = ["https://margincalculator","angelbroking.com"].join(".")+"/OpenAPI_File/files/OpenAPIScripMaster.json";
            const { data: allScrips } = await axios.get(scripUrl, { timeout: 20000 });
            const CORE_MCX = new Set(["GOLD", "GOLDM", "GOLDTEN", "SILVER", "SILVERM", "SILVERMIC", "COPPER", "ZINC", "LEAD", "ALUMINIUM", "CRUDEOIL", "NATURALGAS"]);
            const nowMs = Date.now() - 86400000;
            const byName = new Map();
            (Array.isArray(allScrips) ? allScrips : []).forEach((s) => {
              if (String(s.exch_seg || "").toUpperCase() !== "MCX") return;
              if (String(s.instrumenttype || "").toUpperCase() !== "FUTCOM") return;
              const nm = String(s.name || "").toUpperCase();
              if (!CORE_MCX.has(nm)) return;
              const expMs = Date.parse(s.expiry || "");
              if (!Number.isFinite(expMs) || expMs < nowMs) return;
              if (!byName.has(nm)) byName.set(nm, []);
              byName.get(nm).push({ token: String(s.token), symbol: s.symbol, expMs });
            });
            const mcxTokens = [];
            for (const list of byName.values()) {
              list.sort((a, b) => a.expMs - b.expMs);
              list.slice(0, 2).forEach((item) => mcxTokens.push(item.token));
            }
            if (mcxTokens.length > 0) {
              mcxTokens.forEach((t) => savedDynamicMcx.add(t));
              subscribeTokens(mcxTokens, 1, 2, 5);
              console.log("📡 Auto-subscribed " + mcxTokens.length + " live MCX futures tokens (exchangeType=5):", mcxTokens.slice(0, 10).join(", "));
            }
          } catch (mcxErr) {
            console.error("MCX auto-subscribe warning:", mcxErr.message);
          }
        })();
    });

    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        const text = data.toString();
        if (text !== 'pong') console.log('Control message:', text);
        return;
      }

      const parsed = parseBinaryTick(data);
      if (parsed) {
        const enriched = computeIntradayMetrics(parsed);
        if (onTickCallback) onTickCallback(enriched);
        if (broadcastCallback) broadcastCallback(enriched);
      }
    });

    ws.on('close', (code, reason) => {
      clearInterval(heartbeatTimer);
      console.log(`WebSocket closed (${code}): ${reason.toString()}`);

      if (!isManuallyClosed) {
        clearTimeout(reconnectTimer);
        console.log(`Reconnecting in ${reconnectDelay / 1000}s...`);
        reconnectTimer = setTimeout(() => {
          reconnectDelay = Math.min(reconnectDelay * 2, maxReconnectDelay);
          connect().catch((err) => console.error('Reconnect error:', err.message));
        }, reconnectDelay);
      }
    });

    ws.on('error', (err) => {
      console.error('WebSocket error:', err.message);
    });
  }

  await connect();

  return {
    subscribeTokens,
    setWatchlist,
    stopAutoReconnect,
    placeLiveOrder,
    acceptClient: () => {},
    close() {
      stopAutoReconnect();
      clearInterval(heartbeatTimer);
      if (ws) {
        ws.close();
        ws = null;
      }
    },
  };
}
