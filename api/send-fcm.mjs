import crypto from 'node:crypto';

let cachedAccessToken = null;
let cachedTokenExpiry = 0;

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (raw && raw.trim()) {
    return JSON.parse(raw);
  }
  const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (b64 && b64.trim()) {
    return JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  }
  return null;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getGoogleAccessToken(sa) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedTokenExpiry - 120 > nowSec) {
    return cachedAccessToken;
  }

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const privateKey = String(sa.private_key || '').replace(/\\n/g, '\n');
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(privateKey, 'base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const jwt = `${signingInput}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed (${tokenRes.status})`);
  }

  const tokenJson = await tokenRes.json();
  cachedAccessToken = tokenJson.access_token;
  cachedTokenExpiry = nowSec + (Number(tokenJson.expires_in) || 3600);
  return cachedAccessToken;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const sa = getServiceAccount();
    if (!sa || !sa.project_id || !sa.client_email || !sa.private_key) {
      return res.status(200).json({
        success: false,
        configured: false,
        message: 'FCM service account env var not configured yet',
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const tokens = Array.isArray(body.tokens)
      ? Array.from(
          new Set(
            body.tokens
              .filter((t) => typeof t === 'string' && t.trim().length > 10)
              .map((t) => t.trim())
          )
        ).slice(0, 50)
      : [];

    if (tokens.length === 0) {
      return res.status(200).json({ success: true, sent: 0, message: 'No target tokens' });
    }

    const senderName = String(body.senderName || 'KabiTech Solution SMS').slice(0, 100);
    const messageText = String(body.messageText || 'नया मैसेज आया है').slice(0, 400);
    const chatId = String(body.chatId || '').slice(0, 120);
    const category = String(body.category || 'chat').slice(0, 40);
    const totalUnread = String(Math.max(1, Number(body.totalUnread) || 1));

    const accessToken = await getGoogleAccessToken(sa);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      sa.project_id
    )}/messages:send`;

    const results = await Promise.allSettled(
      tokens.map((token) =>
        fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              // High-priority data-only payload always invokes KabiFcmMessagingService.onMessageReceived()
              // on Android (even when killed or locked) so loud ringtone & mute settings always apply!
              data: {
                senderName,
                messageText,
                chatId,
                category,
                totalUnread,
              },
              android: {
                priority: 'HIGH',
                ttl: '86400s',
              },
            },
          }),
        }).then((r) => r.ok)
      )
    );

    const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
    return res.status(200).json({ success: true, configured: true, sent, total: tokens.length });
  } catch (err) {
    console.error('FCM send error:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Push dispatch failed' });
  }
}
