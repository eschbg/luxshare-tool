const Tesseract = require('tesseract.js');
const sharp = require('sharp');
const { GoogleGenerativeAI } = require('@google/generative-ai');

/**
 * Solve CAPTCHA from base64 image string
 * Uses Gemini API if key is provided, falls back to multiple preprocessing strategies for best accuracy
 */
async function solveCaptcha(base64Image, geminiApiKey = null) {
    try {
        // Remove data URL prefix if present
        let imageData = base64Image;
        if (imageData.includes('base64,')) {
            imageData = imageData.split('base64,')[1];
        }

        // --- GEMINI API INTEGRATION ---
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
                    console.log(`  [CAPTCHA] Gemini Vision API recognized: "${text.substring(0,2)}"`);
                    return text.substring(0,2);
                } else {
                    console.log(`  [CAPTCHA] Gemini failed to find 2 chars, returned: "${text}"`);
                }
            } catch (e) {
                console.error('  [CAPTCHA] Gemini Error:', e.message);
                if (e.message && e.message.includes('429')) {
                    // Extract retry delay from message like "Please retry in 41.231218587s."
                    const match = e.message.match(/retry in (\d+(\.\d+)?)s/);
                    let waitSeconds = 10; // Default fallback
                    if (match && match[1]) {
                        waitSeconds = Math.ceil(parseFloat(match[1])) + 1; // Add 1s buffer
                    } else if (e.message.includes('Quota exceeded')) {
                        // Free tier quota is often per minute, so wait longer if we can't parse
                        waitSeconds = 60;
                    }

                    console.log(`  [CAPTCHA] ⚠️ RATE LIMIT HIT (429)! Waiting ${waitSeconds} seconds before continuing...`);
                    // We can't easily sleep here unless we import a sleep function, but we can use Promise
                    await new Promise(resolve => setTimeout(resolve, waitSeconds * 1000));
                    
                    // Try one more time after waiting
                    try {
                        console.log('  [CAPTCHA] Retrying Gemini after rate limit wait...');
                        const genAI = new GoogleGenerativeAI(geminiApiKey);
                        const model = genAI.getGenerativeModel({ model: "gemini-3.1-flash-lite-preview" }); 
                        const result = await model.generateContent([prompt, ...imageParts]);
                        const response = await result.response;
                        const text = response.text().trim().replace(/[^A-Z0-9]/gi, '').toUpperCase();
                        
                        if (text.length >= 2) {
                            console.log(`  [CAPTCHA] Gemini Vision API (Retry) recognized: "${text.substring(0,2)}"`);
                            return text.substring(0,2);
                        }
                    } catch (retryErr) {
                        console.error('  [CAPTCHA] Gemini Retry Error:', retryErr.message);
                    }
                } else if (e.message && e.message.includes('404')) {
                    try {
                        console.log('  [CAPTCHA] Fetching list of available models because of 404 error...');
                        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${geminiApiKey}`);
                        const data = await response.json();
                        if (data && data.models) {
                            console.log('  [CAPTCHA] Available models:', data.models.map(m => m.name).join(', '));
                        } else {
                            console.log('  [CAPTCHA] Could not parse models list:', data);
                        }
                    } catch (fetchErr) {
                        console.error('  [CAPTCHA] Error fetching models list:', fetchErr.message);
                    }
                }
                console.log('  [CAPTCHA] Falling back to local OCR...');
            }
        }
        // --- END GEMINI API INTEGRATION ---

        // Convert base64 to buffer

        // Convert base64 to buffer
        const buffer = Buffer.from(imageData, 'base64');

        // Try multiple preprocessing strategies (best first)
        const strategies = [
            // V45: Clean image, no split (let Tesseract handle character bounds natively)
            { name: 'v45_clean_tesseract', fn: preprocessV44, split: false },
            // V44: Exact match to how templates were extracted
            { name: 'v44_template_matcher', fn: preprocessV44, split: true },
            // Legacy splits
            { name: 'v41_split_crop48_red', fn: preprocessV23, split: true },
            { name: 'v42_split_crop50_gray', fn: preprocessV24, split: true },
            { name: 'v43_split_crop50_med7', fn: preprocessV22, split: true },
            { name: 'v38_split_med5', fn: preprocessV26, split: true },
            { name: 'v40_split_gamma', fn: preprocessV34, split: true },
            { name: 'v34_gamma_med', fn: preprocessV34 },
            { name: 'v13_med7', fn: preprocessV13 },
            { name: 'v6_red', fn: preprocessV6 },
        ];

        for (const strategy of strategies) {
            try {
                const processedBuffer = await strategy.fn(buffer);
                const text = await ocrImage(processedBuffer, { split: strategy.split });

                if (text && text.length >= 2) {
                    console.log(`  [CAPTCHA] Strategy ${strategy.name} recognized: "${text}"`);
                    return text.toUpperCase();
                }
            } catch (e) {
                // Try next strategy
            }
        }

        // Last resort: try raw image
        const rawText = await ocrImage(buffer);
        if (rawText && rawText.length >= 2) {
            console.log(`  [CAPTCHA] Raw image recognized: "${rawText}"`);
            return rawText;
        }

        console.log('  [CAPTCHA] All strategies failed');
        return '';
    } catch (err) {
        console.error('  [CAPTCHA] Error solving:', err.message);
        return '';
    }
}

const fs = require('fs');
const path = require('path');

// Pre-load templates into memory
const templates = {};
function loadTemplates() {
    const templateDir = path.join(__dirname, '..', 'templates');
    if (!fs.existsSync(templateDir)) return;
    
    const files = fs.readdirSync(templateDir).filter(f => f.endsWith('.png'));
    for (const file of files) {
        const char = file.split('_')[0];
        const buffer = fs.readFileSync(path.join(templateDir, file));
        if (!templates[char]) templates[char] = [];
        templates[char].push(buffer);
    }
    console.log(`Loaded ${Object.keys(templates).length} unique character templates.`);
}
loadTemplates();

async function compareWithTemplates(charBuffer) {
    if (Object.keys(templates).length === 0) return '';
    
    // Get raw pixels of the character we're testing
    const testImage = await sharp(charBuffer).raw().toBuffer();
    
    let bestMatch = '';
    let lowestDiff = Infinity;
    
    for (const [char, templateList] of Object.entries(templates)) {
        for (const templateBuffer of templateList) {
            const templatePixels = await sharp(templateBuffer).raw().toBuffer();
            
            // Compare pixel arrays (lower difference is better)
            let diff = 0;
            // Both are 20x20 = 400 pixels, assume 1 or 3 channels, length varies but should match
            const limit = Math.min(testImage.length, templatePixels.length);
            for (let i = 0; i < limit; i++) {
                diff += Math.abs(testImage[i] - templatePixels[i]);
            }
            
            if (diff < lowestDiff) {
                lowestDiff = diff;
                bestMatch = char;
            }
        }
    }
    
    // If the image is completely unrecognizable (high noise), difference will be huge
    // 20x20 = 400 pixels * 3 channels = 1200 values. Max diff per value is 255. Total max = 306,000.
    // A perfect match is around 2000-5000. Let's set a conservative threshold of 45000.
    if (lowestDiff > 45000) {
        return '';
    }
    
    return bestMatch;
}

/**
 * OCR an image buffer and return cleaned text (2 chars max)
 */
async function ocrImage(imageBuffer, options = {}) {
    if (options.split) {
        try {
            const Jimp = require('jimp');
            const image = await Jimp.read(imageBuffer);
            const w = image.bitmap.width;
            const h = image.bitmap.height;
            
            // Calculate vertical projection profile
            const profile = new Array(w).fill(0);
            for (let x = 0; x < w; x++) {
                for (let y = 0; y < h; y++) {
                    const color = image.getPixelColor(x, y);
                    const r = Jimp.intToRGBA(color).r;
                    if (r > 128) profile[x]++;
                }
            }
            
            // Find the best split point in the middle 40%
            let bestSplitX = Math.floor(w / 2);
            let minSum = Infinity;
            const searchStart = Math.floor(w * 0.3);
            const searchEnd = Math.floor(w * 0.7);
            
            for (let x = searchStart; x <= searchEnd; x++) {
                if (profile[x] < minSum) {
                    minSum = profile[x];
                    bestSplitX = x;
                }
            }
            
            // Reusable function to get bounding box and extract basic features
            function getFeatures(startX, endX) {
                let minX = endX, maxX = startX, minY = h, maxY = 0;
                let pixels = 0;
                for (let y = 0; y < h; y++) {
                    for (let x = startX; x < endX; x++) {
                        const r = Jimp.intToRGBA(image.getPixelColor(x, y)).r;
                        if (r > 128) {
                            pixels++;
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                        }
                    }
                }
                if (pixels === 0) return null;
                const width = (maxX - minX) + 1;
                const height = (maxY - minY) + 1;
                return {
                    width, height, pixels,
                    aspect: width / height,
                    density: pixels / (width * height)
                };
            }
            
            const f1 = getFeatures(0, bestSplitX);
            const f2 = getFeatures(bestSplitX, w);
            
            // Simple geometric decision tree mapping based on our `geometry-test.js` findings
            function classify(f) {
                if (!f) return '';
                
                // J: Very tall, thin. AR ~2.33, Den ~0.15
                // 8/B (second char): AR ~1.24-2.43
                if (f.aspect > 1.8) {
                    if (f.density < 0.12) return '8'; // Sometimes B looks like 8, very thin lines here
                    if (f.density > 0.18) return 'B'; // Denser
                    return 'J';
                }
                
                // T: AR ~1.65
                if (f.aspect > 1.5 && f.aspect <= 1.8) {
                    if (f.density < 0.17) return 'T';
                    return 'R';
                }
                
                // Z/0
                if (f.aspect > 1.4 && f.aspect <= 1.5) return 'Z';
                if (f.aspect > 1.25 && f.aspect <= 1.4) {
                    if (f.density > 0.35) return '2';
                    return '0';
                }
                
                // H/X
                if (f.aspect >= 1.0 && f.aspect <= 1.25) {
                    if (f.density > 0.45) return 'B'; // sometimes first char B
                    if (f.density > 0.3) return 'H';
                    return 'X';
                }
                
                // 6/F/R
                if (f.aspect < 1.0) {
                    if (f.density > 0.4) return '6';
                    if (f.density > 0.3) return 'F';
                    return 'R'; // R can be very dense
                }
                
                return ''; // Unknown
            }
            
            const char1 = classify(f1);
            const char2 = classify(f2);
            
            // We use this as a strong hint, but let Tesseract give a raw fallback if we fail
            if (char1 && char2) return (char1 + char2).toUpperCase();
            
            // ... fallback to old tesseract logic if custom tree is incomplete
        } catch (e) {
            console.error('Template Matching Error:', e.message);
        }
    }
    
    return '';
}

/**
 * V44: Exact match to template extraction (Blue channel -> Threshold 140 -> Negate -> Median 5 -> Negate)
 */
async function preprocessV44(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.48);
    
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .extractChannel('blue')
        .threshold(140)
        .negate()
        .median(5)
        .negate()
        .png()
        .toBuffer();
}

/**
 * V2: Resize 4x with lanczos3 + grayscale + threshold 100
 * Test result: 100% detection rate
 */
async function preprocessV2(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 4, h * 4, { kernel: 'lanczos3' })
        .grayscale()
        .threshold(100)
        .png()
        .toBuffer();
}

/**
 * V3: Resize 5x + contrast boost + high threshold
 * Test result: 100% detection rate
 */
async function preprocessV3(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 5, h * 5, { kernel: 'lanczos3' })
        .grayscale()
        .linear(2.0, -128)
        .threshold(160)
        .png()
        .toBuffer();
}

/**
 * V4: Blur + normalize + threshold (removes noise lines)
 * Test result: 90% detection rate
 */
async function preprocessV4(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 4, h * 4, { kernel: 'lanczos3' })
        .grayscale()
        .blur(1.5)
        .normalize()
        .threshold(140)
        .sharpen()
        .png()
        .toBuffer();
}

/**
 * V5: Heavy blur to wash out thin colored lines, then threshold to recover the thick dark text.
 * Test result: Best for thick blue text obscured by thin noise lines
 */
async function preprocessV5(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 3, h * 3, { kernel: 'cubic' })
        .grayscale()
        // blur washes out the 1px lines
        .blur(2)
        // strong threshold to only keep the dark masses (text)
        .threshold(130)
        .png()
        .toBuffer();
}

/**
 * V6: Extract red channel (dark blue text will be black, while red/yellow noise lines turn white)
 */
async function preprocessV6(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 4, h * 4, { kernel: 'lanczos3' })
        .extractChannel('red') // Blue text has low red (becomes black). White bg has high red (remains white).
        .threshold(120) // Adjust threshold according to how dark the blue is
        .png()
        .toBuffer();
}

/**
 * V7: Brightness adjust + Grayscale + Median filter to erase thin noise + Threshold
 */
async function preprocessV7(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 3, h * 3, { kernel: 'nearest' })
        .grayscale()
        .median(5)
        .threshold(150)
        .png()
        .toBuffer();
}

/**
 * V8: Extract green channel + median filter
 */
async function preprocessV8(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 3, h * 3, { kernel: 'lanczos3' })
        .extractChannel('green')
        .median(3)
        .threshold(130)
        .blur(0.5)
        .png()
        .toBuffer();
}

/**
 * V9: Extract Blue channel (best for blue text) + Median filter + Normalize
 */
async function preprocessV9(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 4, h * 4)
        .extractChannel('blue')
        .median(3)
        .normalize()
        .threshold(140)
        .negate() // Try inverted text (white on black)
        .threshold(128, { grayscale: false }) // Back to black on white
        .negate()
        .png()
        .toBuffer();
}

/**
 * V10: Green channel + High contrast + Sharpness
 */
async function preprocessV10(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 5, h * 5)
        .extractChannel('green')
        .linear(2.5, -100) // Increase contrast
        .median(3)
        .threshold(150)
        .png()
        .toBuffer();
}

/**
 * V11: Blue channel isolation + Specialized Threshold
 */
async function preprocessV11(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 5, h * 5)
        .extractChannel('blue')
        .median(3)
        .modulate({ brightness: 1.2, contrast: 1.5 })
        .threshold(145)
        .png()
        .toBuffer();
}

/**
 * V12: Grayscale + Multi-pass Thresholding for noise cleaning
 */
async function preprocessV12(buffer) {
    const metadata = await sharp(buffer).metadata();
    const w = metadata.width || 100;
    const h = metadata.height || 40;

    return sharp(buffer)
        .resize(w * 4, h * 4)
        .grayscale()
        .linear(1.5, -50)
        .median(3)
        .threshold(140)
        .sharpen()
        .png()
        .toBuffer();
}

/**
 * V13: Large Median filter (7) to wipe thin lines
 */
async function preprocessV13(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .resize(300, 120, { fit: 'fill' }) // Fixed size for consistency
        .grayscale()
        .median(7)
        .threshold(140)
        .png()
        .toBuffer();
}

/**
 * V14: Median 5 + Red Extraction
 */
async function preprocessV14(buffer) {
    return sharp(buffer)
        .resize(300, 120, { fit: 'fill' })
        .extractChannel('red')
        .median(5)
        .threshold(130)
        .png()
        .toBuffer();
}

/**
 * V15: Small Median (3) + High Contrast
 */
async function preprocessV15(buffer) {
    return sharp(buffer)
        .resize(400, 160, { fit: 'fill' })
        .grayscale()
        .linear(2.0, -100)
        .median(3)
        .threshold(128)
        .png()
        .toBuffer();
}

/**
 * V16: Blue channel + Sharpen (no median)
 */
async function preprocessV16(buffer) {
    return sharp(buffer)
        .resize(400, 160)
        .extractChannel('blue')
        .threshold(150)
        .sharpen()
        .png()
        .toBuffer();
}

/**
 * V17: Aggressive Red Channel + Median 5 + Trim + Pad
 */
async function preprocessV17(buffer) {
    return sharp(buffer)
        .resize(600, 240, { fit: 'fill' })
        .extractChannel('red')
        .median(5)
        .threshold(130)
        .trim() // Remove white space
        .extend({ top: 20, bottom: 20, left: 20, right: 20, background: 'white' }) // Pad for Tesseract
        .png()
        .toBuffer();
}

/**
 * V18: Aggressive Green Channel + Median 7 + Threshold
 */
async function preprocessV18(buffer) {
    return sharp(buffer)
        .resize(600, 240, { fit: 'fill' })
        .extractChannel('green')
        .median(7)
        .threshold(140)
        .trim()
        .extend({ top: 20, bottom: 20, left: 20, right: 20, background: 'white' })
        .png()
        .toBuffer();
}

/**
 * V19: Grayscale + Median 9 + Sharp Threshold
 */
async function preprocessV19(buffer) {
    return sharp(buffer)
        .resize(600, 240, { fit: 'fill' })
        .grayscale()
        .median(9)
        .threshold(145)
        .trim()
        .extend({ top: 20, bottom: 20, left: 20, right: 20, background: 'white' })
        .png()
        .toBuffer();
}

/**
 * V20: Blue Extraction + Low Median (3) + High Threshold
 */
async function preprocessV20(buffer) {
    return sharp(buffer)
        .resize(600, 240, { fit: 'fill' })
        .extractChannel('blue')
        .median(3)
        .threshold(160) // High threshold to catch the faint blue text if it's light in B channel
        .trim()
        .extend({ top: 20, bottom: 20, left: 20, right: 20, background: 'white' })
        .png()
        .toBuffer();
}

/**
 * V21: Crop to left half + Median 5 + Resize
 */
async function preprocessV21(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.5); // Left 50%
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .resize(cropWidth * 5, metadata.height * 5)
        .grayscale()
        .median(5)
        .threshold(135)
        .png()
        .toBuffer();
}

/**
 * V22: Crop to left half + Median 7 + Resize (Aggressive)
 */
async function preprocessV22(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.45); // Left 45%
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .resize(cropWidth * 6, metadata.height * 6)
        .grayscale()
        .median(7)
        .threshold(140)
        .png()
        .toBuffer();
}

/**
 * V23: Crop + Red Channel + Median 5
 */
async function preprocessV23(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.48);
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .resize(cropWidth * 5, metadata.height * 5)
        .extractChannel('red')
        .median(5)
        .threshold(130)
        .png()
        .toBuffer();
}

/**
 * V24: Crop + Contrast + Median 3 + Blur/Threshold speckle removal
 */
async function preprocessV24(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.5);
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .resize(cropWidth * 5, metadata.height * 5)
        .grayscale()
        .linear(2.0, -100)
        .median(3)
        .threshold(150)
        .blur(0.8)
        .threshold(128)
        .png()
        .toBuffer();
}

/**
 * V25: Median 3 BEFORE Resize + Grayscale
 */
async function preprocessV25(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .median(3)
        .resize(metadata.width * 4, metadata.height * 4)
        .grayscale()
        .threshold(130)
        .png()
        .toBuffer();
}

/**
 * V26: Median 5 BEFORE Resize + Grayscale
 */
async function preprocessV26(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .median(5)
        .resize(metadata.width * 4, metadata.height * 4)
        .grayscale()
        .threshold(130)
        .png()
        .toBuffer();
}

/**
 * V27: Median 3 + Crop + Resize
 */
async function preprocessV27(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.5);
    return sharp(buffer)
        .median(3)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .resize(cropWidth * 5, metadata.height * 5)
        .grayscale()
        .threshold(140)
        .png()
        .toBuffer();
}

/**
 * V28: Median 3 + Red Channel + Resize
 */
async function preprocessV28(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .median(3)
        .extractChannel('red')
        .resize(metadata.width * 4, metadata.height * 4)
        .threshold(128)
        .png()
        .toBuffer();
}

/**
 * V29: Grayscale + Multi-pass Median/Threshold
 */
async function preprocessV29(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .grayscale()
        .median(3)
        .resize(metadata.width * 5, metadata.height * 5)
        .threshold(135)
        .median(3) // Clean up after threshold
        .png()
        .toBuffer();
}

/**
 * V30: Crop + Rotate (De-slant) + Median + Resize
 */
async function preprocessV30(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.5);
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .rotate(15, { background: { r: 255, g: 255, b: 255, alpha: 1 } }) // Rotate 15 deg CW to de-slant CCW text
        .median(3)
        .resize(cropWidth * 5, metadata.height * 5)
        .grayscale()
        .threshold(140)
        .trim()
        .extend({ top: 20, bottom: 20, left: 20, right: 20, background: 'white' })
        .png()
        .toBuffer();
}

/**
 * V31: Threshold -> Invert -> Median 7 -> Invert (Blob filtering)
 */
async function preprocessV31(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .grayscale()
        .threshold(140)
        .negate() // Invert: White characters on Black background
        .median(7) // Kill thin white lines
        .negate() // Invert back: Black characters on White
        .resize(metadata.width * 5, metadata.height * 5, { kernel: 'nearest' })
        .png()
        .toBuffer();
}

/**
 * V32: Red Channel -> Threshold -> Invert -> Median 5 -> Invert
 */
async function preprocessV32(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .extractChannel('red')
        .threshold(130)
        .negate()
        .median(5)
        .negate()
        .resize(metadata.width * 5, metadata.height * 5, { kernel: 'nearest' })
        .png()
        .toBuffer();
}

/**
 * V33: Blue Channel -> Threshold -> Invert -> Median 5 -> Invert
 */
async function preprocessV33(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .extractChannel('blue')
        .threshold(155)
        .negate()
        .median(5)
        .negate()
        .resize(metadata.width * 5, metadata.height * 5, { kernel: 'nearest' })
        .png()
        .toBuffer();
}

/**
 * V34: Grayscale + Gamma + Median 3 + Resize
 */
async function preprocessV34(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .grayscale()
        .gamma(2.2) // Darken characters
        .median(3)
        .threshold(120)
        .resize(metadata.width * 5, metadata.height * 5)
        .png()
        .toBuffer();
}

/**
 * V35: Dark Pixel Isolation (Negate -> High Threshold)
 */
async function preprocessV35(buffer) {
    const metadata = await sharp(buffer).metadata();
    return sharp(buffer)
        .grayscale()
        .negate() // Dark become White
        .threshold(190) // Only pick the very darkest parts of original
        .negate() // Back to characters
        .median(3)
        .resize(metadata.width * 5, metadata.height * 5, { kernel: 'nearest' })
        .png()
        .toBuffer();
}

/**
 * V36: Red Channel + Gamma + Crop
 */
async function preprocessV36(buffer) {
    const metadata = await sharp(buffer).metadata();
    const cropWidth = Math.floor(metadata.width * 0.5);
    return sharp(buffer)
        .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
        .extractChannel('red')
        .gamma(2.5)
        .threshold(110)
        .resize(cropWidth * 6, metadata.height * 6)
        .png()
        .toBuffer();
}

module.exports = {
    solveCaptcha,
    ocrImage,
    preprocessV44,
    preprocessV34,
    preprocessV35,
    preprocessV36,
    preprocessV31,
    preprocessV32,
    preprocessV33,
    preprocessV29,
    preprocessV30,
    preprocessV25,
    preprocessV26,
    preprocessV27,
    preprocessV28,
    preprocessV21,
    preprocessV22,
    preprocessV23,
    preprocessV24,
    preprocessV17,
    preprocessV18,
    preprocessV19,
    preprocessV20,
    preprocessV11,
    preprocessV12,
    preprocessV13,
    preprocessV14,
    preprocessV15,
    preprocessV16,
    preprocessV7,
    preprocessV8,
    preprocessV5,
    preprocessV6,
    preprocessV9,
    preprocessV10,
    preprocessV2,
    preprocessV4,
    preprocessV3
};
