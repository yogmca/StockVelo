import crypto from 'node:crypto';
import axios from 'axios';

function generateTOTP(base32Secret) {
  if (!base32Secret) throw new Error('ANGEL_TOTP_SECRET is missing');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = base32Secret.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = '';
  for (const char of cleaned) {
    const val = alphabet.indexOf(char);
    if (val === -1) throw new Error('Invalid Base32 character in TOTP secret');
    bits += val.toString(2).padStart(5, '0');
  }
  const bytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }

  const epoch = Math.floor(Date.now() / 1000);
  const counter = BigInt(Math.floor(epoch / 30));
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

const current6DigitOtp = generateTOTP(process.env.ANGEL_TOTP_SECRET);
console.log('Generated 6-digit OTP:', current6DigitOtp);

try {
  const loginUrl =
  'https://' +
  'apiconnect.angelone.in' +
  '/rest/auth/angelbroking/user/v1/loginByPassword';

console.log('Calling URL:', loginUrl);

  const res = await axios.post(
    loginUrl,
    {
      clientcode: process.env.ANGEL_CLIENT_ID,
      password: process.env.ANGEL_MPIN,
      totp: current6DigitOtp,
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
  console.log('Angel One Response:', res.data);
} catch (err) {
  console.error('Request Error:', err.response?.data || err.message);
}
