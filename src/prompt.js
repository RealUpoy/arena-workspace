'use strict';
// دریافت رمز از ترمینال؛ به‌جای حروف، ستاره نمایش می‌دهد (بدون وابستگی به readline)
function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    let buf = '';
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData);
          process.stdout.write('\n');
          return resolve(buf);
        }
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(130); } // Ctrl+C
        if (c === '\u007f' || c === '\b') { if (buf.length) { buf = buf.slice(0, -1); process.stdout.write('\b \b'); } continue; }
        if (c < ' ') continue;
        buf += c; process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

function checkOwnerPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 64) return 'رمز owner باید ۱۰ تا ۶۴ کاراکتر باشد.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'رمز باید حداقل یک حرف انگلیسی و یک عدد داشته باشد.';
  if (Buffer.byteLength(pw) > 72) return 'رمز بیش از حد طولانی است.';
  return null;
}
module.exports = { askHidden, checkOwnerPassword };
