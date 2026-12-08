Zenithx update: SMS OTP mode (Melipayamak OTP service)
=======================================================
Changed files only (no secrets, no .env). Copy over the running project and restart:

  cd /root/app
  unzip -o Zenithx-Update-SMS-OTP.zip
  nano .env     # make sure these lines exist (and remove MELIPAYAMAK_MODE=pattern / MELIPAYAMAK_PATTERN_ID if you added them):
                #   MELIPAYAMAK_MODE=otp
                #   MELIPAYAMAK_OTP_URL=https://console.melipayamak.com/api/send/otp/{token}
                #   MELIPAYAMAK_API_TOKEN=<your token>
  pm2 restart zenithx --update-env
  pm2 logs zenithx --lines 40 --nostream | grep otp

No npm install needed.
