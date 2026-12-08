'use strict';
// اندازه‌گیری گلوگاه ورود (OTP و رمز) — درون‌پروسه، پیامک/ایمیل «فوری» (بدون تأخیر شبکه). فقط هزینه خود سرور اندازه‌گیری می‌شود.
// اجرا: node scripts/bench-auth.js [تعداد کاربر] [تعداد تکرار]
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const N_USERS = Number(process.argv[2] || 0); const REPS = Number(process.argv[3] || 30);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-bench-')); process.env.DATA_DIR = tmp; process.env.NODE_ENV = 'development'; process.env.SESSION_TTL_HOURS = ''; process.env.OTP_RESEND_COOLDOWN_SECONDS = '0'; process.env.OTP_ROUTE_LIMIT = '100000'; process.env.OTP_MAX_PER_TARGET_PER_HOUR = '100000'; process.env.OTP_MAX_PER_IP_PER_HOUR = '100000';
const db = require('../src/db'); const sms = require('../src/services/sms'); const { hashPassword } = require('../src/security');
let last = '';
sms.setProvider(async () => { last = '123456'; return { code: last }; });
const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
function call(port, method, url, body) { return new Promise((resolve) => { const d = JSON.stringify(body || {}); const t0 = process.hrtime.bigint(); const r = http.request({ hostname: '127.0.0.1', port, path: url, method, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d), 'X-Requested-With': 'fetch' } }, (res) => { res.resume(); res.on('end', () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: res.statusCode })); }); r.write(d); r.end(); }); }
(async () => {
  await db.init();
  const pw = await hashPassword('BenchPass123');
  await db.transaction(['users', 'audit_log', 'sessions'], (d) => {
    for (let i = 0; i < N_USERS; i++) d.users.push({ id: 'u_b' + i, name: 'کاربر ' + i, email: `b${i}@example.com`, phone: '0912' + String(1000000 + i), city: 'تهران', address: 'x'.repeat(60), postalCode: '1234567890', passwordHash: '', role: 'customer', active: true, emailVerified: true, phoneVerified: true, createdAt: new Date().toISOString(), lastLoginAt: new Date(Date.now() - 2 * 86400e3).toISOString() });
    d.users.push({ id: 'u_pw', name: 'pw', email: 'pw@example.com', phone: '', city: '', address: '', postalCode: '', passwordHash: pw, role: 'owner', active: true, emailVerified: true, createdAt: new Date().toISOString() });
    for (let i = 0; i < Math.min(N_USERS, 1500); i++) d.audit_log.push({ id: 'a' + i, at: new Date().toISOString(), action: 'auth.login_otp', actorId: 'u_b' + i, targetId: null, meta: {} });
  });
  const app = require('../src/app').buildApp(); const s = app.listen(0, '127.0.0.1'); await new Promise((r) => s.on('listening', r)); const port = s.address().port;
  const usersKB = Math.round(fs.statSync(path.join(tmp, 'users.json')).size / 1024); const auditKB = Math.round(fs.statSync(path.join(tmp, 'audit_log.json')).size / 1024);
  const reqT = []; const verT = []; const pwT = [];
  for (let i = 0; i < REPS; i++) {
    const id = N_USERS ? '0912' + String(1000000 + (i % N_USERS)) : '09121000000';
    reqT.push((await call(port, 'POST', '/api/auth/otp/request', { identifier: id })).ms);
    const v = await call(port, 'POST', '/api/auth/otp/verify', { identifier: id, code: last }); if (v.status > 201) throw new Error('verify ' + v.status); verT.push(v.ms);
    pwT.push((await call(port, 'POST', '/api/auth/login', { identifier: 'pw@example.com', password: 'BenchPass123' })).ms);
  }
  const bcryptT = []; for (let i = 0; i < 5; i++) { const t0 = process.hrtime.bigint(); await require('../src/security').verifyPassword('BenchPass123', pw); bcryptT.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  const dbT = []; for (let i = 0; i < 20; i++) { const t0 = process.hrtime.bigint(); await db.transaction(['users'], (d) => { d.users[0].updatedAt = new Date().toISOString(); }); dbT.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  const f = (a) => `p50 ${q(a, 0.5).toFixed(1)}ms  p95 ${q(a, 0.95).toFixed(1)}ms`;
  console.log(`کاربران: ${N_USERS} (users.json ${usersKB}KB, audit_log.json ${auditKB}KB) — ${REPS} تکرار`);
  console.log(`  otp/request : ${f(reqT)}`); console.log(`  otp/verify  : ${f(verT)}   (ورود + ساخت نشست)`); console.log(`  login(رمز)  : ${f(pwT)}`);
  console.log(`  فقط bcrypt  : ${f(bcryptT)}`); console.log(`  فقط یک تراکنش users: ${f(dbT)}`);
  s.close(); process.exit(0);
})();
