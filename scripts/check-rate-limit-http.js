'use strict';

// Regressione HTTP isolata: usa Express/CORS/rate limiter reali e le sezioni
// middleware di api-server.js, senza avviare API di produzione, DB o worker.
// Esecuzione: node scripts/check-rate-limit-http.js
// Il nome non entra nella suite storica di 60 test del release gate V4.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const express = require('express');
const cors = require('cors');

process.env.NODE_ENV = 'test';
// Nessun alert Telegram durante la prova di risposte 429.
const alertsPath = require.resolve('../alert-manager');
require.cache[alertsPath] = {
  id: alertsPath, filename: alertsPath, loaded: true,
  exports: { alertRateLimit() {} }
};
const security = require('../security-manager');

const app = express();
// Proxy simulato soltanto sul server effimero in loopback.
app.set('trust proxy', 1);
const source = fs.readFileSync(path.join(__dirname, '../api-server.js'), 'utf8');
const start = source.indexOf('// 1. HTTP Security Headers (Helmet)');
const end = source.indexOf('// 6. Request logger', start);
assert.ok(start >= 0 && end > start, 'Sezione middleware non trovata');
const origin = 'https://frontend.example.test';
vm.runInNewContext(source.slice(start, end), {
  app, express, cors, security,
  process: { env: { NODE_ENV: 'test', CORS_ORIGIN: origin } }
});

// Handler fittizi: non eseguono alcuna operazione di business.
const ok = (_req, res) => res.json({ success: true });
app.get('/api/donazioni/stato', ok);
app.get('/api/health', ok);
app.get('/api/account/test/posizioni', ok);
app.get('/api/admin/donazioni/stato', ok);
app.post('/api/donazioni/stato', ok);
app.post('/api/gift/smartbox/redeem', security.donationLimiter, ok);
app.post('/api/sistema/init', security.initLimiter, ok);

const STATUS = '/api/donazioni/stato';
const HEALTH = '/api/health';
const ACCOUNT = '/api/account/test/posizioni';
const REDEEM = '/api/gift/smartbox/redeem';
const INIT = '/api/sistema/init';

function checkCors429(res) {
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('access-control-allow-origin'), origin);
  assert.match(res.headers.get('access-control-expose-headers') || '', /retry-after/i);
  assert.ok(Number(res.headers.get('retry-after')) > 0, 'Retry-After assente');
}

async function main() {
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
    s.once('error', reject);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(url, ip, method = 'GET', extra = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { Origin: origin, 'X-Forwarded-For': ip, ...extra }
    });
    await res.arrayBuffer();
    return res;
  }
  async function exhaust(url, ip, count, method = 'GET') {
    for (let i = 0; i < count; i++) {
      const r = await request(url, ip, method);
      assert.equal(r.status, 200, url + ' richiesta ' + (i + 1));
    }
  }

  try {
    const a = '198.51.100.10';
    await exhaust(STATUS, a, 179);
    assert.equal((await request(STATUS, a, 'HEAD')).status, 200);
    checkCors429(await request(STATUS, a));
    const account = await request(ACCOUNT, a);
    assert.equal(account.status, 200);
    assert.equal(account.headers.get('ratelimit-remaining'), '99');
    await exhaust(HEALTH, a, 100);
    checkCors429(await request(HEALTH, a));
    assert.equal((await request(REDEEM, a, 'POST')).status, 200);
    console.log('PASS contatori stato/health separati dal generale e da redeem');

    const b = '198.51.100.11';
    await exhaust(ACCOUNT, b, 100);
    checkCors429(await request(ACCOUNT, b));
    checkCors429(await request(REDEEM, b, 'POST'));
    assert.equal((await request(STATUS, b)).status, 200);
    assert.equal((await request(HEALTH, b)).status, 200);
    checkCors429(await request(REDEEM, b, 'OPTIONS', {
      'Access-Control-Request-Method': 'POST'
    }));
    console.log('PASS limite generale e OPTIONS restano protetti');

    const c = '198.51.100.12';
    await exhaust(REDEEM, c, 10, 'POST');
    checkCors429(await request(REDEEM, c, 'POST'));
    await exhaust(INIT, c, 3, 'POST');
    checkCors429(await request(INIT, c, 'POST'));
    assert.equal((await request(STATUS, c)).status, 200);
    console.log('PASS limiti sensibili 10/5min e 3/10min');

    const d = '198.51.100.13';
    const preflight = await request(REDEEM, d, 'OPTIONS', {
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type'
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.match(preflight.headers.get('access-control-allow-methods') || '', /POST/);
    assert.equal(preflight.headers.get('ratelimit-remaining'), '99');
    const wrongMethod = await request(STATUS, d, 'POST');
    assert.equal(wrongMethod.headers.get('ratelimit-remaining'), '98');
    const adminRead = await request('/api/admin/donazioni/stato', d);
    assert.equal(adminRead.headers.get('ratelimit-remaining'), '97');
    const unauthorizedOrigin = await request(STATUS, d, 'GET', {
      Origin: 'https://other.example.test'
    });
    assert.equal(unauthorizedOrigin.headers.get('access-control-allow-origin'), null);
    console.log('PASS CORS, preflight, metodi e percorso admin non esentati');
    console.log('PASS rate-limit HTTP regression');
  } finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
