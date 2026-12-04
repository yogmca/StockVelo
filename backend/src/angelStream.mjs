import crypto from 'node:crypto';
import axios from 'axios';
import WebSocket from 'ws';

// 1. Automated TOTP Generator
function generateTOTP(base32Secret) {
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
async function getAngelSession() {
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
  return res.data.data;
}

// 3. Little-Endian Binary Packet Parser (LTP, Quote, Snap Quote)
function parseBinaryTick(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 51) return null;

  const subscriptionMode = buffer.readInt8(0); // 1 = LTP, 2 = Quote, 3 = Snap Quote
  const exchangeType = buffer.readInt8(1);     // 1 = NSE_CM, 2 = NSE_FO, 3 = BSE_CM, 5 = MCX_FO
  const token = buffer.subarray(2, 27).toString('utf8').replace(/\0/g, '');
  const sequenceNumber = Number(buffer.readBigInt64LE(27));
  const exchangeTimestamp = Number(buffer.readBigInt64LE(35));
  // Prices are sent in paise (divide by 100 for INR; divide by 10000000 for CDS)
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

  // Mode 2 (Quote) & Mode 3 (Snap Quote) include volume, OHLC, and OI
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

// 4. Connect to SmartAPI WebSocket v2
export async function startMarketFeed(onTickCallback) {
  const session = await getAngelSession();
  const wsUrl = 'wss://smartapisocket.angelone.in/smart-stream';

  const ws = new WebSocket(wsUrl, {
    headers: {
      Authorization: `Bearer ${session.jwtToken}`,
      'x-api-key': process.env.ANGEL_API_KEY,
      'x-client-code': process.env.ANGEL_CLIENT_ID,
      'x-feed-token': session.feedToken,
    },
  });

  let heartbeatTimer = null;

  ws.on('open', () => {
    console.log('Connected to SmartAPI WebSocket v2');

    // Heartbeat required every 30s to keep connection alive
    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
      }
    }, 25000);

    // Subscribe to NSE Cash instruments (e.g., NIFTY 50 = "99926000", SBIN = "3045", RELIANCE = "2885")
    const subscribePayload = {
      correlationID: 'stockvelo_feed_1',
      action: 1, // 1 = subscribe, 0 = unsubscribe
      params: {
        mode: 2, // 1 = LTP, 2 = Quote, 3 = Snap Quote
        tokenList: [
          {
            exchangeType: 1, // 1 = NSE_CM, 2 = NSE_FO, 3 = BSE_CM, 5 = MCX_FO
            tokens: ['99926000', '3045', '2885'],
          },
        ],
      },
    };

    ws.send(JSON.stringify(subscribePayload));
  });

  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      const text = data.toString();
      if (text !== 'pong') console.log('Control message:', text);
      return;
    }

    const parsed = parseBinaryTick(data);
    if (parsed) {
      if (onTickCallback) onTickCallback(parsed);
      else console.log('Tick:', parsed);
    }
  });

  ws.on('close', (code, reason) => {
    clearInterval(heartbeatTimer);
    console.log(`WebSocket closed (${code}): ${reason.toString()}`);
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err.message);
  });

  return ws;
}

// Run standalone test if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  startMarketFeed();
}

// 5. Server mode: Start market feed with WebSocket client broadcasting
export async function startMarketFeedServer(onTickCallback, broadcastCallback) {
  const session = await getAngelSession();
  const wsUrl = 'wss://smartapisocket.angelone.in/smart-stream';

  const ws = new WebSocket(wsUrl, {
    headers: {
      Authorization: `Bearer ${session.jwtToken}`,
      'x-api-key': process.env.ANGEL_API_KEY,
      'x-client-code': process.env.ANGEL_CLIENT_ID,
      'x-feed-token': session.feedToken,
    },
  });

  let heartbeatTimer = null;
  const connectedClients = new Set();

  // Broadcast tick to all connected frontend WebSocket clients
  const broadcastTick = (tick) => {
    const message = JSON.stringify(tick);
    connectedClients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(message);
      }
    });
    if (broadcastCallback) broadcastCallback(tick);
  };

  ws.on('open', () => {
    console.log('Connected to SmartAPI WebSocket v2 (Server Mode)');

    heartbeatTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
      }
    }, 25000);

    // Subscribe to NSE Cash instruments
    const subscribePayload = {
      correlationID: 'stockvelo_feed_1',
      action: 1,
      params: {
        mode: 2,
        tokenList: [
          {
            exchangeType: 1,
            tokens: ['99926000', '3045', '2885'],
          },
        ],
      },
    };

    ws.send(JSON.stringify(subscribePayload));
  });

  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      const text = data.toString();
      if (text !== 'pong') console.log('Control message:', text);
      return;
    }

    const parsed = parseBinaryTick(data);
    if (parsed) {
      if (onTickCallback) onTickCallback(parsed);
      broadcastTick(parsed);
    }
  });

  ws.on('close', (code, reason) => {
    clearInterval(heartbeatTimer);
    console.log(`WebSocket closed (${code}): ${reason.toString()}`);
    connectedClients.clear();
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err.message);
  });

  // Accept a client WebSocket connection for receiving broadcasts
  ws.acceptClient = (clientWs) => {
    connectedClients.add(clientWs);
    console.log(`Client connected. Total clients: ${connectedClients.size}`);

    clientWs.on('close', () => {
      connectedClients.delete(clientWs);
      console.log(`Client disconnected. Total clients: ${connectedClients.size}`);
    });
  };

  // Broadcast method for external use
  ws.broadcast = broadcastTick;

  return ws;
}
