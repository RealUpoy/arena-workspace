'use strict';
const bcrypt = require('bcryptjs');

const COST = 12;
// برای یکسان‌سازی زمان پاسخ وقتی کاربری وجود ندارد (جلوگیری از شناسایی حساب‌ها از روی زمان)
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-1', COST);

const hashPassword = (pw) => bcrypt.hash(pw, COST);
const verifyPassword = (pw, hash) => bcrypt.compare(pw, hash);

module.exports = { hashPassword, verifyPassword, DUMMY_HASH };
