Template guide: SMS OTP mode (Melipayamak OTP service)
=======================================================
Copy the updated files over the project and restart:

  cd /path/to/app
  nano .env     # make sure these lines exist (and remove MELIPAYAMAK_MODE=pattern / MELIPAYAMAK_PATTERN_ID if you added them):
                #   MELIPAYAMAK_MODE=otp
                #   MELIPAYAMAK_OTP_URL=https://console.melipayamak.com/api/send/otp/{token}
                #   MELIPAYAMAK_API_TOKEN=<your token>
  pm2 restart app --update-env
  pm2 logs app --lines 40 --nostream | grep otp

No npm install needed.
