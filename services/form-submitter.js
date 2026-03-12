const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const { solveCaptcha } = require('./captcha-solver');
const logger = require('./logger');
const { ensureChromeInstalled } = require('./chrome-ensure');

const TIMEOUT = 12000;

class FormSubmitter {
    constructor() {
        this.browser = null;
        this.geminiApiKey = null;
        this.introducerName = 'Galaxy-2602';
        this.targetUrl = 'https://m.luxshare-ict.com/hr/idcardcollectforvnintroducer.html';
    }

    setGeminiApiKey(key) {
        this.geminiApiKey = key;
    }

    setIntroducerName(name) {
        this.introducerName = name;
    }

    setTargetUrl(url) {
        this.targetUrl = url || 'https://m.luxshare-ict.com/hr/idcardcollectforvnintroducer.html';
    }

    async init() {
        await ensureChromeInstalled(puppeteer);
        this.browser = await puppeteer.launch({
            headless: 'new',
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
        });
        console.log('  [Browser] Puppeteer launched');
    }

    async close() {
        if (this.browser) {
            await this.browser.close();
            this.browser = null;
        }
    }

    async submitRecord(record, maxCaptchaRetries = 3) {
        if (!this.browser) await this.init();

        const page = await this.browser.newPage();
        await page.setViewport({ width: 414, height: 896 });

        // Forward browser console logs to Node.js terminal for debugging
        page.on('console', msg => {
            const type = msg.type();
            const text = msg.text();
            if (text.startsWith('🚀')) {
                console.log(`  [Browser] ${text}`);
            } else if (type === 'error') {
                console.error(`  [Browser Error] ${text}`);
            }
        });

        let isGeminiUsedForThisRecord = false;

        try {
            console.log(`\n  [Submit] ========================================`);
            console.log(`  [Submit] Processing: ${record.name} (${record.idCode})`);
            logger.info(`========================================`);
            logger.info(`Bắt đầu xử lý: ${record.name} (${record.idCode})`);

            const base = this.targetUrl || 'https://m.luxshare-ict.com/hr/idcardcollectforvnintroducer.html';
            const separator = base.includes('?') ? '&' : '?';
            const formUrl = `${base}${separator}introducer=${encodeURIComponent(this.introducerName)}`;

            // Navigate to form
            // Use networkidle0 to ensure page is fully loaded, but reduce sleep
            await page.goto(formUrl, { waitUntil: 'domcontentloaded', timeout: TIMEOUT });
            await page.waitForSelector('.mui-input', { timeout: TIMEOUT });

            console.log(`  [Submit] Refreshing page once before filling to get a very fresh token...`);
            await page.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT });
            await page.waitForSelector('.mui-input', { timeout: TIMEOUT });
            await sleep(500);

            // Get all text inputs: [0]=Name, [1]=CCCD, [2]=Address, [3]=CAPTCHA
            const textInputs = await page.$$('input.mui-input-clear.mui-input');
            console.log(`  [Submit] Found ${textInputs.length} text inputs`);

            // === Fill Name (index 0) ===
            await this.clearAndType(textInputs[0], record.name);
            console.log(`  [Submit] ✓ Name: ${record.name}`);

            // === Fill CCCD (index 1) ===
            await this.clearAndType(textInputs[1], record.idCode);
            console.log(`  [Submit] ✓ CCCD: ${record.idCode}`);

            // === Set Gender via JS ===
            await page.evaluate((genderVal) => {
                const input = document.querySelector('input.gender');
                if (input) {
                    input.value = genderVal;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, record.gender);
            console.log(`  [Submit] ✓ Gender: ${record.gender}`);
            await sleep(50); // reduced from 200

            // === Set Birthday via JS ===
            await page.evaluate((val) => {
                const input = document.querySelector('input.date');
                if (input) {
                    input.value = val;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, record.birthday);
            console.log(`  [Submit] ✓ Birthday: ${record.birthday}`);
            await sleep(50); // reduced from 200

            // === Fill Address (index 2) ===
            await this.clearAndType(textInputs[2], record.address);
            console.log(`  [Submit] ✓ Address: ${record.address}`);

            // === Set Start Date via JS ===
            await page.evaluate((val) => {
                const input = document.querySelector('input.datestart');
                if (input) {
                    input.value = val;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, record.effectiveStartDate);
            console.log(`  [Submit] ✓ Start Date: ${record.effectiveStartDate}`);
            await sleep(50); // reduced from 200

            // === Set End Date via JS ===
            await page.evaluate((val) => {
                const input = document.querySelector('input.dateend');
                if (input) {
                    input.value = val;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, record.effectiveEndDate);
            console.log(`  [Submit] ✓ End Date: ${record.effectiveEndDate}`);
            await sleep(50); // reduced from 200

            // === CAPTCHA Solving with retries ===
            let submitResult = null;

            for (let attempt = 1; attempt <= maxCaptchaRetries; attempt++) {
                console.log(`  [CAPTCHA] Attempt ${attempt}/${maxCaptchaRetries}`);

                // Force refresh CAPTCHA right before reading it to prevent expiration
                console.log(`  [CAPTCHA] Requesting fresh image...`);
                const oldSrc = await page.evaluate(() => {
                    const img = document.querySelector('#imgCode');
                    if (img && img.src) return img.src;
                    // Fallback
                    const imgs = document.querySelectorAll('img');
                    for (const i of imgs) {
                        if (i.src && i.src.startsWith('data:image')) return i.src;
                    }
                    return null;
                });
                await this.refreshCaptcha(page);
                let captchaBase64 = null;
                try {
                    console.log(`  [CAPTCHA] Đang chờ ảnh mới tải xong hoàn toàn...`);
                    // CHÚ Ý: console.log bên trong waitForFunction là chạy ngầm trong DevTools của Chrome ẩn (headless), NodeJS không in ra được.
                    await page.waitForFunction(
                        (previousSrc) => {
                            console.log("🚀 ~ FormSubmitter ~ submitRecord ~ START FUNCTION:", previousSrc)

                            let img = document.querySelector('#imgCode');
                            if (!img) {
                                const imgs = document.querySelectorAll('img');
                                for (const i of imgs) {
                                    if (i.src && i.src.startsWith('data:image')) {
                                        img = i;
                                        break;
                                    }
                                }
                            }
                            if (!img) return false;

                            // Điều kiện: Ảnh tồn tại, khác ảnh cũ, và đã load thành công (complete)
                            // naturalWidth > 0 đôi khi bị trễ với ảnh base64/SVG inline, nên có thể bỏ qua nếu ảnh có data:image
                            const isBase64 = img.src.startsWith('data:image');
                            const isLoaded = isBase64 ? img.src.length > 100 : (img.complete && img.naturalWidth > 0);

                            console.log("🚀 ~ FormSubmitter ~ submitRecord ~ img.src !== previousSrc && isLoaded:", img.src)
                            return img.src !== previousSrc && isLoaded;
                        },
                        { timeout: 5000 },
                        oldSrc
                    );

                    // Lấy lại ảnh sau khi đợi xong
                    captchaBase64 = await page.evaluate(() => {
                        const img = document.querySelector('#imgCode');
                        if (img && img.src) return img.src;
                        // Fallback
                        const imgs = document.querySelectorAll('img');
                        for (const i of imgs) {
                            if (i.src && i.src.startsWith('data:image')) return i.src;
                        }
                        return null;
                    });
                    console.log(`  [CAPTCHA] Ảnh mới đã tải xong hoàn toàn.`);
                } catch (e) {
                    console.log(`  [CAPTCHA] Mạng lag, timeout khi chờ ảnh mới. Lấy đại ảnh hiện tại...`);
                    captchaBase64 = await page.evaluate(() => {
                        const img = document.querySelector('#imgCode');
                        if (img && img.src) return img.src;
                        const imgs = document.querySelectorAll('img');
                        for (const i of imgs) {
                            if (i.src && i.src.startsWith('data:image')) return i.src;
                        }
                        return null;
                    });
                }

                if (!captchaBase64) {
                    console.log(`  [CAPTCHA] No image found, refreshing...`);
                    await sleep(1000);
                    continue;
                }

                // Captcha caching removed for production.

                console.log("🚀 ~ FormSubmitter ~ submitRecord ~ captchaBase64:", captchaBase64)
                const captchaResponse = await solveCaptcha(captchaBase64, this.geminiApiKey, attempt);
                const code = captchaResponse.text;

                if (captchaResponse.usedGemini) {
                    isGeminiUsedForThisRecord = true;
                }

                if (!code || code.length < 2) {
                    console.log(`  [CAPTCHA] OCR failed ("${code}"), refreshing...`);
                    continue;
                }

                // Fill CAPTCHA code - re-query inputs to be safe
                const currentInputs = await page.$$('input.mui-input-clear.mui-input');
                const captchaInput = currentInputs[currentInputs.length - 1]; // last one
                if (captchaInput) {
                    await this.clearAndType(captchaInput, code);
                    console.log(`  [CAPTCHA] ✓ Entered: "${code}"`);
                }

                await sleep(500);

                // Try submitting
                submitResult = await this.clickSubmit(page, record);

                // Check if CAPTCHA was wrong (form returns specific error)
                if (submitResult.success) {
                    console.log(`  [Submit] ✅ SUCCESS: ${submitResult.message}`);
                    logger.success(`Đã nộp thành công: ${record.name} (${record.idCode})`, submitResult.message);
                    return submitResult;
                }

                // Check if it's a CAPTCHA error specifically or token/session error
                const msg = (submitResult.message || '').toLowerCase();
                const isCaptchaRelatd = msg.includes('验证码') || msg.includes('captcha') || msg.includes('mã xác minh') ||
                    msg.includes('verification') || msg.includes('code');
                const isTokenExpired = msg.includes('hết hạn') || msg.includes('đã nộp') || msg.includes('submitted') || msg.includes('expired');
                const isTimeout = msg.includes('timeout') || msg.includes('không nhận được response');

                if (isCaptchaRelatd || isTokenExpired || isTimeout) {
                    console.log(`  [Submit] Retrying due to error: ${submitResult.message} (Chuyển sang cách tiếp theo nếu có)`);
                    await sleep(500);
                    // Force a full reload to get fresh tokens and a clean state
                    const base = this.targetUrl || 'https://m.luxshare-ict.com/hr/idcardcollectforvnintroducer.html';
                    const separator = base.includes('?') ? '&' : '?';
                    const formUrl = `${base}${separator}introducer=${encodeURIComponent(this.introducerName)}`;
                    await page.goto(formUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
                    await page.waitForSelector('.mui-input', { timeout: 10000 });

                    console.log(`  [Submit] Refreshing page again to ensure fresh token before re-fill...`);
                    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
                    await page.waitForSelector('.mui-input', { timeout: 10000 });
                    await sleep(500);

                    // Re-fill all fields
                    const refillInputs = await page.$$('input.mui-input-clear.mui-input');
                    await this.clearAndType(refillInputs[0], record.name);
                    await this.clearAndType(refillInputs[1], record.idCode);
                    await page.evaluate((g) => {
                        const inp = document.querySelector('input.gender');
                        if (inp) { inp.value = g; inp.dispatchEvent(new Event('change', { bubbles: true })); }
                    }, record.gender);
                    await page.evaluate((v) => {
                        const inp = document.querySelector('input.date');
                        if (inp) { inp.value = v; inp.dispatchEvent(new Event('change', { bubbles: true })); }
                    }, record.birthday);
                    await this.clearAndType(refillInputs[2], record.address);
                    await page.evaluate((v) => {
                        const inp = document.querySelector('input.datestart');
                        if (inp) { inp.value = v; inp.dispatchEvent(new Event('change', { bubbles: true })); }
                    }, record.effectiveStartDate);
                    await page.evaluate((v) => {
                        const inp = document.querySelector('input.dateend');
                        if (inp) { inp.value = v; inp.dispatchEvent(new Event('change', { bubbles: true })); }
                    }, record.effectiveEndDate);
                    continue;
                }

                // Not a captcha error - return the result as-is
                console.log(`  [Submit] ❌ FAILED: ${submitResult.message}`);
                logger.error(`Nộp thất bại: ${record.name} (${record.idCode})`, submitResult.message);
                return submitResult;
            }

            // All captcha attempts exhausted
            return submitResult || { success: false, message: 'Không giải được CAPTCHA sau nhiều lần thử' };

        } catch (err) {
            console.error(`  [Submit] ❌ Error for ${record.name}: ${err.message}`);
            logger.error(`Lỗi hệ thống khi nộp: ${record.name} (${record.idCode})`, err.message);
            return { success: false, message: err.message };
        } finally {
            await page.close();
            // Gemini Free Tier limit is 15 req/min (4 seconds per req)
            // Sleep for 4.5 seconds to ensure we don't hit the rate limit when submitting a batch
            if (this.geminiApiKey && isGeminiUsedForThisRecord) {
                console.log(`  [Rate Limit] Đã phải dùng Gemini API. Đợi 4.5s để tránh lỗi 429...`);
                await sleep(4500);
            } else if (!isGeminiUsedForThisRecord) {
                // Nếu dùng Local OCR hoặc thất bại mà không gọi Gemini
                console.log(`  [Speed] Xử lý bằng Local OCR. Chạy tiếp ngay lập tức ⚡`);
            }
        }
    }

    /**
     * Clear an input field and type new value
     */
    async clearAndType(inputElement, value) {
        if (!inputElement || !value) return;
        await inputElement.click({ clickCount: 3 });
        await inputElement.press('Backspace');
        await inputElement.type(value, { delay: 0 });
    }

    /**
     * Refresh the CAPTCHA image
     */
    async refreshCaptcha(page) {
        await page.evaluate(() => {
            const refreshBtn = document.querySelector('button.refresh-btn');
            if (refreshBtn) {
                refreshBtn.click();
                return;
            }
            const buttons = document.querySelectorAll('button');
            for (const btn of buttons) {
                if (btn.textContent.includes('Làm mới') || btn.textContent.includes('刷新')) {
                    btn.click();
                    return;
                }
            }
        });
        await sleep(1000);
    }

    /**
     * Click submit and capture the API response
     */
    async clickSubmit(page, record) {
        return new Promise(async (resolve) => {
            const timeout = setTimeout(() => {
                resolve({ success: false, message: 'Timeout - không nhận được response từ server' });
            }, TIMEOUT);

            // Listen for dialog (alert) - this is usually how the form shows results
            const dialogHandler = async (dialog) => {
                clearTimeout(timeout);
                const msg = dialog.message();
                console.log(`  [Dialog] "${msg}"`);
                await dialog.accept();

                // Determine success/failure from dialog message
                const lowerMsg = msg.toLowerCase();
                const isSuccess = lowerMsg.includes('thành công') || lowerMsg.includes('success') ||
                    lowerMsg.includes('成功') || lowerMsg.includes('đã nộp') ||
                    lowerMsg.includes('submitted');
                const isCaptchaError = lowerMsg.includes('验证码') || lowerMsg.includes('captcha') ||
                    lowerMsg.includes('mã xác minh') || lowerMsg.includes('verification');

                resolve({
                    success: isSuccess,
                    message: msg,
                    isCaptchaError
                });
            };
            page.once('dialog', dialogHandler);

            // Also listen for API request to log payload immediately
            const requestHandler = (request) => {
                try {
                    const url = request.url();
                    if (url.includes('/api/HR/IDCardCollection') && request.method() === 'POST') {
                        const postData = request.postData();
                        console.log(`\n  [API Request MỚI] Gửi lên lúc: ${new Date().toLocaleTimeString('vi-VN')}`);

                        // Parse URL-encoded string into JSON object for easy reading
                        try {
                            const params = new URLSearchParams(postData);
                            const payloadObj = Object.fromEntries(params.entries());
                            console.log(`  [API Payload JSON] \n${JSON.stringify(payloadObj, null, 2)}\n`);
                            logger.info(`API Request Payload [${record.name}]`, payloadObj);
                        } catch (parseErr) {
                            console.log(`  [API Payload Raw] ${postData}`);
                            logger.info(`API Request Raw [${record.name}]`, postData);
                        }
                    }
                } catch (e) { /* ignore */ }
            };
            page.on('request', requestHandler);

            // Also listen for API response
            const responseHandler = async (response) => {
                try {
                    const url = response.url();
                    if (url.includes('/api/HR/IDCardCollection') && response.request().method() === 'POST') {
                        clearTimeout(timeout);
                        page.removeListener('dialog', dialogHandler);
                        page.removeListener('request', requestHandler);

                        const body = await response.json().catch(() => null);
                        let payloadStr = null;
                        // Get payload again for saving
                        try {
                            payloadStr = response.request().postData();
                        } catch (e) {
                            /* log read failure silently */
                        }
                        console.log(`  [API Response] ${JSON.stringify(body)}`);
                        logger.info(`API Response [${record.name}]`, body || 'HTTP ' + response.status());

                        if (body) {
                            let success = body.Code === 0 || body.code === 0 ||
                                body.IsSuccess === true || body.isSuccess === true ||
                                body.Success === true || body.success === true;
                            const message = body.Message || body.message || body.Msg || body.msg ||
                                body.ErrMsg || body.errMsg || (success ? 'Thành công' : 'Thất bại');

                            resolve({ success, message, payload: payloadStr });
                        } else {
                            resolve({
                                success: response.status() === 200,
                                message: `HTTP ${response.status()}`,
                                payload: payloadStr
                            });
                        }
                    }
                } catch (e) { /* ignore */ }
            };
            page.on('response', responseHandler);

            // Click the submit button
            try {
                const submitBtn = await page.$('#btnOK');
                if (submitBtn) {
                    await submitBtn.click();
                } else {
                    await page.evaluate(() => {
                        const btn = document.querySelector('#btnOK');
                        if (btn) btn.click();
                    });
                }
            } catch (err) {
                clearTimeout(timeout);
                resolve({ success: false, message: `Click error: ${err.message}` });
            }
        });
    }
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { FormSubmitter };
