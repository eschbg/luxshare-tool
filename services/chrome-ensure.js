const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/**
 * Kiểm tra Chrome/Chromium đã được Puppeteer cài chưa (theo executablePath).
 * Nếu chưa thì chạy cài đặt (node puppeteer/install.mjs) và đợi xong.
 * Có thể chạy "ngầm" (không chặn server) bằng cách gọi ensureChromeInstalled() trước khi submit.
 */
async function ensureChromeInstalled(puppeteer) {
  let executablePath;
  try {
    executablePath = puppeteer.executablePath();
  } catch (e) {
    // executablePath() có thể throw nếu chưa cài
    executablePath = '';
  }

  if (executablePath && fs.existsSync(executablePath)) {
    return;
  }

  const installScript = path.join(process.cwd(), 'node_modules', 'puppeteer', 'install.mjs');
  if (!fs.existsSync(installScript)) {
    throw new Error(
      'Chrome chưa được cài và không tìm thấy script cài đặt Puppeteer. Chạy: npx puppeteer browsers install chrome'
    );
  }

  console.log('  [Chrome] Chưa tìm thấy Chrome. Đang cài đặt (chạy ngầm)...');
  console.log('  [Chrome] Có thể mất vài phút lần đầu. Vui lòng đợi.\n');

  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [installScript], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      process.stderr.write(chunk);
    });
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) {
        console.log('  [Chrome] Cài đặt xong.\n');
        resolve();
      } else {
        reject(new Error(`Puppeteer install exited with code ${code}. ${stderr || ''}`));
      }
    });
  });

  // Kiểm tra lại sau khi cài
  try {
    executablePath = puppeteer.executablePath();
  } catch (e) {
    executablePath = '';
  }
  if (!executablePath || !fs.existsSync(executablePath)) {
    throw new Error(
      'Cài đặt Chrome đã chạy xong nhưng vẫn không tìm thấy Chrome. Thử chạy thủ công: npx puppeteer browsers install chrome'
    );
  }
}

module.exports = { ensureChromeInstalled };
