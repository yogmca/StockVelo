const express = require('express');
const { SmartAPI } = require('smartapi-javascript');
const { authenticator } = require('otplib');

const app = express();
app.use(express.json());
app.use(require('cors')());  // Add CORS support

const API_KEY = 'FLbKANLJ';
const CLIENT_ID = 'AACO646666';
const MPIN = '2710';
const TOTP_SECRET = 'DKF7NTNU5RP23XZXODCGYJA4GU';

app.post('/api/get-feed-token', async (req, res) => {
  try {
    const smartApi = new SmartAPI({ api_key: API_KEY });
    const totpCode = authenticator.generate(TOTP_SECRET);
    const session = await smartApi.generateSession(CLIENT_ID, MPIN, totpCode);

    if (session.status && session.data) {
      const { jwtToken, feedToken } = session.data;
      res.json({ success: true, jwtToken, feedToken, clientcode: CLIENT_ID });
    } else {
      res.json({ success: false, error: session.message || 'Login failed' });
    }
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

app.listen(5000, () => {
  console.log('🚀 SmartAPI Server running on port 5000');
  console.log('📡 Endpoint: POST http://localhost:5000/api/get-feed-token');
});
