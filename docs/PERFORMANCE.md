# Performance notes - login

Method: `scripts/bench-auth.js [users] [reps]` runs the real Express app in-process with an instant fake SMS provider (so only server cost is measured; the real Melipayamak/SMTP network time is NOT included and is very likely the dominant real-world cost).

## Findings (p50, same machine, 25 reps)
| Case | Before | After |
|---|---|---|
| OTP verify, 0 users | 4.7 ms | 2.9 ms |
| OTP verify, 2,000 users | 29 ms | 2.8 ms |
| OTP verify, 20,000 users (users.json 9 MB) | **281 ms** | **3.1 ms** |
| OTP request (any size) | ~3 ms | ~3 ms |
| Password login (owner/legacy) | ~355-395 ms | ~360-375 ms |

* **Bottleneck 1 (fixed):** every login rewrote the whole `users.json` (to set `lastLoginAt`) and `audit_log.json`; cost grows linearly with data size. Now an existing verified user's login writes only `sessions.json`. "Last login" is derived from session creation time (admin view); routine logins are no longer written to `audit_log` (registration, password changes, admin actions still are).
* **Bottleneck 2 (kept on purpose):** password login is ~360 ms because of bcrypt (cost factor intentionally high). This is the security cost; only owner/legacy accounts use it. Not weakened.
* **Remaining O(n) cost:** any other write to `users` (profile edit, wallet/order flows touching users) still clones/serializes and rewrites the whole file (~260 ms at 20,000 users). This is inherent to the JSON store; the real fix is SQL (see DEPLOYMENT.md roadmap).
* Unmeasured: OTP provider latency, SMTP latency, session-cookie/refresh overhead in browsers, first-load asset sizes.
