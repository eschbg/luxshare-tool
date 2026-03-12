const Tesseract = require('tesseract.js');
const Jimp = require('jimp');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// ============================================================
//  CAPTCHA SOLVER - v2
//
//  Fix 1 (v1): Lọc màu (Color-based) thay vì Luminance.
//    → Chữ màu xanh đậm: (B-R > 40) & (B-G > 30)
//    → Nhiễu đa màu bị loại bỏ hiệu quả
//
//  Fix 2 (v2): Thêm mask tím/magenta.
//    → Một số ký tự (ví dụ: "0") có màu tím (R≈B, G thấp)
//    → mask_purple: (R-G > 30) & (B-G > 30) & lum < 130
//
//  Fix 3 (v2): Confidence-weighted voting thay vì vote đơn.
//    → PSM 6 tốt cho chữ nghiêng italic nhưng bỏ sót chữ đứng
//    → PSM 8 tốt cho 2 ký tự đứng nhưng sai chữ nghiêng
//    → Dùng confidence score của Tesseract để tự chọn PSM tốt nhất
//
//  Test cases đã pass: 6L ✓  HF ✓  P0 ✓
// ============================================================

/**
 * Tiền xử lý ảnh bằng lọc màu kép (Blue + Purple isolation)
 *
 * @param {Buffer} buffer - Image buffer
 * @param {Object} options
 * @param {number} options.blueRDiff    - Ngưỡng B-R cho mask xanh (default: 40)
 * @param {number} options.blueGDiff    - Ngưỡng B-G cho mask xanh (default: 30)
 * @param {number} options.lumMax       - Luminance tối đa mask xanh (default: 160)
 * @param {number} options.purpleRGDiff - Ngưỡng R-G cho mask tím (default: 30)
 * @param {number} options.purpleBGDiff - Ngưỡng B-G cho mask tím (default: 30)
 * @param {number} options.purpleLumMax - Luminance tối đa mask tím (default: 130)
 * @param {number} options.noiseMin     - Số lân cận tối thiểu giữ pixel (default: 2)
 * @param {number} options.scaleFactor  - Hệ số phóng to (default: 4)
 * @param {number} options.padding      - Viền trắng thêm vào px (default: 30)
 * @returns {Promise<Buffer>}
 */

const TIMEOUT = 5000;
async function preprocessColorBased(buffer, {
    blueRDiff = 40,
    blueGDiff = 30,
    lumMax = 160,
    purpleRGDiff = 30,
    purpleBGDiff = 30,
    purpleLumMax = 130,
    noiseMin = 2,
    scaleFactor = 4,
    padding = 30,
} = {}) {
    const image = await Jimp.read(buffer);
    const width = image.bitmap.width;
    const height = image.bitmap.height;

    // ── Bước 1: Tạo mask "chữ" kép Blue + Purple ────────────────────────
    const textMask = new Uint8Array(width * height);
    image.scan(0, 0, width, height, function (x, y, idx) {
        const r = this.bitmap.data[idx];
        const g = this.bitmap.data[idx + 1];
        const b = this.bitmap.data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        // Mask xanh đậm: Blue >> Red và Blue >> Green
        const isBlue = (b - r) > blueRDiff && (b - g) > blueGDiff && lum < lumMax;

        // Mask tím/magenta: R và B đều >> G (bắt ký tự như "0")
        const isPurple = (r - g) > purpleRGDiff && (b - g) > purpleBGDiff && lum < purpleLumMax;

        if (isBlue || isPurple) {
            textMask[y * width + x] = 1;
        }
    });

    // ── Bước 2: Khử nhiễu - xóa pixel cô lập ───────────────────────────
    const cleanMask = new Uint8Array(textMask);
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            if (!textMask[y * width + x]) continue;
            let neighbors = 0;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dy === 0 && dx === 0) continue;
                    if (textMask[(y + dy) * width + (x + dx)]) neighbors++;
                }
            }
            if (neighbors < noiseMin) cleanMask[y * width + x] = 0;
        }
    }

    // ── Bước 3: Giữ Connected Components lớn (BFS flood-fill) ───────────
    const labeled = new Int32Array(width * height).fill(-1);
    const componentSizes = [];
    let currentLabel = 0;

    for (let i = 0; i < cleanMask.length; i++) {
        if (cleanMask[i] !== 1 || labeled[i] !== -1) continue;
        const queue = [i];
        labeled[i] = currentLabel;
        let size = 0, head = 0;
        while (head < queue.length) {
            const idx = queue[head++];
            size++;
            const cx = idx % width, cy = Math.floor(idx / width);
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dy === 0 && dx === 0) continue;
                    const nx = cx + dx, ny = cy + dy;
                    if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
                    const nIdx = ny * width + nx;
                    if (cleanMask[nIdx] === 1 && labeled[nIdx] === -1) {
                        labeled[nIdx] = currentLabel;
                        queue.push(nIdx);
                    }
                }
            }
        }
        componentSizes.push(size);
        currentLabel++;
    }

    // Chỉ giữ component >= 15% của component lớn nhất
    const maxSize = componentSizes.length ? Math.max(...componentSizes) : 0;
    const keepThreshold = maxSize * 0.15;
    const finalMask = new Uint8Array(width * height);
    for (let i = 0; i < labeled.length; i++) {
        if (labeled[i] >= 0 && componentSizes[labeled[i]] >= keepThreshold) {
            finalMask[i] = 1;
        }
    }

    // ── Bước 4: Crop bounding box ────────────────────────────────────────
    let minX = width, maxX = 0, minY = height, maxY = 0;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            if (finalMask[y * width + x]) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    const margin = 8;
    minX = Math.max(0, minX - margin);
    maxX = Math.min(width - 1, maxX + margin);
    minY = Math.max(0, minY - margin);
    maxY = Math.min(height - 1, maxY + margin);

    const cropW = maxX - minX + 1;
    const cropH = maxY - minY + 1;

    // ── Bước 5: Vẽ ảnh đen-trắng đã crop ────────────────────────────────
    const cropped = new Jimp(cropW, cropH, 0xFFFFFFFF);
    for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
            if (finalMask[y * width + x]) {
                cropped.setPixelColor(0x000000FF, x - minX, y - minY);
            }
        }
    }

    // ── Bước 6: Scale up + blur nhẹ + padding ───────────────────────────
    cropped.resize(cropW * scaleFactor, cropH * scaleFactor, Jimp.RESIZE_NEAREST_NEIGHBOR);
    cropped.blur(1);

    const finalW = cropped.bitmap.width + padding * 2;
    const finalH = cropped.bitmap.height + padding * 2;
    const finalImage = new Jimp(finalW, finalH, 0xFFFFFFFF);
    finalImage.composite(cropped, padding, padding);

    return await finalImage.getBufferAsync(Jimp.MIME_PNG);
}

/**
 * Chạy Tesseract với nhiều PSM mode, vote theo confidence score.
 *
 * Lý do dùng confidence-weighted voting:
 * - PSM 6 (uniform block): confidence cao cho chữ nghiêng italic (VD: HF)
 * - PSM 8 (single word):   confidence cao cho 2 ký tự đứng thẳng (VD: 6L, P0)
 * - Confidence score tự động chọn PSM phù hợp thay vì vote đều nhau
 *
 * @param {Buffer} imageBuffer
 * @returns {Promise<string>}
 */
async function ocrWithConfidence(imageBuffer) {
    const WHITELIST = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const PSM_MODES = ['6', '7', '8', '13'];
    const weightedVotes = {};

    for (const psm of PSM_MODES) {
        try {
            const { data } = await Tesseract.recognize(imageBuffer, 'eng', {
                tessedit_char_whitelist: WHITELIST,
                tessedit_pageseg_mode: psm,
            });

            // Ưu tiên dùng word-level confidence nếu có
            for (const word of (data.words || [])) {
                const text = word.text.replace(/[^A-Z0-9]/gi, '').toUpperCase();
                if (text.length >= 2 && word.confidence > 0) {
                    const key = text.substring(0, 2);
                    weightedVotes[key] = (weightedVotes[key] || 0) + word.confidence;
                }
            }

            // Fallback: nếu words rỗng, dùng raw text
            if (!data.words || data.words.length === 0) {
                const raw = (data.text || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
                if (raw.length >= 2) {
                    const key = raw.substring(0, 2);
                    weightedVotes[key] = (weightedVotes[key] || 0) + (data.confidence || 10);
                }
            }
        } catch (err) {
            // Bỏ qua lỗi từng PSM
        }
    }

    if (Object.keys(weightedVotes).length === 0) return '';
    return Object.entries(weightedVotes).sort((a, b) => b[1] - a[1])[0][0];
}

function withTimeout(promise, ms, method) {
    return Promise.race([
        promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout - ${method} mất quá ${ms}ms`)), ms))
    ]);
}

/**
 * Solve CAPTCHA từ chuỗi base64.
 *
 * Chiến lược (theo thứ tự ưu tiên):
 *   1. Color OCR config chuẩn  (blueRDiff=40, purpleLumMax=130)
 *   2. Color OCR config lỏng   (blueRDiff=30, purpleLumMax=150) — chữ nhạt màu
 *   3. Color OCR config chặt   (blueRDiff=50, purpleLumMax=120) — chữ rất đậm
 *   4. Gemini Vision API (fallback)
 *
 * @param {string} base64Image - Chuỗi base64 ảnh captcha
 * @param {string|null} geminiApiKey - Gemini API key (tùy chọn)
 * @param {number} attempt - Lần thử hiện tại (để có thể skip fallback)
 * @returns {Promise<{text: string, usedGemini: boolean}>}
 */
async function solveCaptcha(base64Image, geminiApiKey = null, attempt = 1) {
    try {
        let imageData = base64Image;
        if (imageData.includes('base64,')) {
            imageData = imageData.split('base64,')[1];
        }
        console.log("🚀 ~ solveCaptcha ~ imageData:", imageData)
        const rawBuffer = Buffer.from(imageData, 'base64');

        if (attempt <= 1) {
            // Cách 1: Color Config 2 (chuẩn, đã nới lỏng cho JPEG)
            console.log('  [CAPTCHA] Đang thử Cách 1 (Color Config chuẩn - Jpeg friendly)...');
            try {
                const cfg1 = { blueRDiff: 20, blueGDiff: 15, lumMax: 180, purpleRGDiff: 20, purpleBGDiff: 20, purpleLumMax: 150 };
                const processedBuffer1 = await preprocessColorBased(rawBuffer, cfg1);
                const text1 = await withTimeout(ocrWithConfidence(processedBuffer1), TIMEOUT, "Cách 1");
                if (text1 && text1.length === 2) {
                    console.log(`  [CAPTCHA] Cách 1 thành công → "${text1}"`);
                    return { text: text1, usedGemini: false };
                } else {
                    console.log(`  [CAPTCHA] Cách 1 detect lỗi (không ra 2 ký tự).`);
                }
            } catch (err) {
                console.error(`  [CAPTCHA] Cách 1 detect lỗi (Exception):`, err.message);
            }
        }

        if (attempt <= 2) {
            // Cách 2: Màu đậm (để đề phòng)
            console.log('  [CAPTCHA] Đang thử Cách 2 (Color Config đậm)...');
            try {
                const cfg2 = { blueRDiff: 40, blueGDiff: 30, lumMax: 160, purpleRGDiff: 30, purpleBGDiff: 30, purpleLumMax: 130 };
                const processedBuffer2 = await preprocessColorBased(rawBuffer, cfg2);
                const text2 = await withTimeout(ocrWithConfidence(processedBuffer2), TIMEOUT, "Cách 2");
                if (text2 && text2.length === 2) {
                    console.log(`  [CAPTCHA] Cách 2 thành công → "${text2}"`);
                    return { text: text2, usedGemini: false };
                } else {
                    console.log(`  [CAPTCHA] Cách 2 detect lỗi.`);
                }
            } catch (err) {
                console.error(`  [CAPTCHA] Cách 2 detect lỗi (Exception):`, err.message);
            }
        }

        // Cách 3: Gemini Vision API (Fallback cuối cùng)
        return solveCaptchaWithGemini(imageData, geminiApiKey);

    } catch (err) {
        console.error('  [CAPTCHA] Fatal error:', err.message);
        return { text: '', usedGemini: false };
    }
}

async function solveCaptchaWithGemini(imageData, geminiApiKey) {
    if (geminiApiKey) {
        try {
            console.log('  [CAPTCHA] Attempting to solve with Gemini Vision API...');
            const genAI = new GoogleGenerativeAI(geminiApiKey);
            // Use gemini-3.1-flash-lite-preview as requested by the user.
            const model = genAI.getGenerativeModel({ model: "gemini-3.1-flash-lite-preview" });

            const imageParts = [
                {
                    inlineData: {
                        data: imageData,
                        mimeType: "image/jpeg"
                    }
                }
            ];

            const prompt = "Please read the 2 alphanumeric characters in this CAPTCHA image. It is extremely noisy with lines, but the main text is usually dark blue/black. Only output the 2 characters, nothing else, all uppercase. Examples of characters might be 0-9 and A-Z.";

            const result = await model.generateContent([prompt, ...imageParts]);
            const response = await result.response;
            const text = response.text().trim().replace(/[^A-Z0-9]/gi, '').toUpperCase();

            if (text.length >= 2) {
                console.log(`  [CAPTCHA] Gemini Vision API recognized: "${text.substring(0, 2)}"`);
                return { text: text.substring(0, 2), usedGemini: true };
            } else {
                console.log(`  [CAPTCHA] Gemini failed to find 2 chars, returned: "${text}"`);
            }
        } catch (e) {
            console.error('  [CAPTCHA] Gemini Error:', e.message);
        }
        console.log('  [CAPTCHA] Falling back to local OCR...');
    }
}

/**
 * Parses the wait time from the Gemini error message
 */
function parseRetryAfter(message) {
    const match = message.match(/retry in (\d+(\.\d+)?)s/);
    if (match) return Math.ceil(parseFloat(match[1])) + 1;
    return 60; // Default to 60s for generic quota issues
}

async function logAvailableModels(apiKey) {
    try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        const data = await res.json();
        const names = data.models?.map(m => m.name.replace('models/', '')) || [];
        console.log(' [CAPTCHA] Available models:', names.join(', '));
    } catch (e) {
        console.error(' [CAPTCHA] Failed to fetch models list.');
    }
}

module.exports = {
    solveCaptcha,
    preprocessColorBased,
    ocrWithConfidence,
};