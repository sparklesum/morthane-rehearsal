// electron-builder afterPack: on a Mac without a paid Apple certificate, sign the app "ad hoc" so Apple Silicon
// Macs open it (after "Open Anyway" once) instead of calling it damaged.
// A universal app (Intel + Apple Silicon) is built as two halves that are merged afterwards: only the merged app is signed.
const { execFileSync } = require('child_process');
const path = require('path');
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  if (/-temp$/.test(ctx.appOutDir)) return;                 // a half of the universal app: leave it alone
  const app = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.app');
  console.log('ad-hoc signing', app);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
