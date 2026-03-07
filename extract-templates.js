const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ANSWERS = {
    'captcha_0_raw.png': '6T',
    'captcha_1_raw.png': 'TH',
    'captcha_2_raw.png': 'Z0',
    'captcha_3_raw.png': 'RR',
    'captcha_4_raw.png': 'B0',
    'captcha_5_raw.png': 'FJ',
    'captcha_6_raw.png': '6B',
    'captcha_7_raw.png': 'XH',
    'captcha_8_raw.png': 'XJ',
    'captcha_9_raw.png': '28',
};

async function createTemplates() {
    const dirPath = path.join(__dirname, 'captcha-tests');
    const templateDir = path.join(__dirname, 'templates');
    if (!fs.existsSync(templateDir)) fs.mkdirSync(templateDir);
    
    // Using our best preprocessor (V41: Crop48 + Red Channel + Median 5)
    // Wait, let's use the most reliable "dark pixel" isolator we have: PreprocessV35 style
    
    for (const [filename, answer] of Object.entries(ANSWERS)) {
        const filePath = path.join(dirPath, filename);
        if (!fs.existsSync(filePath)) continue;
        
        const buffer = fs.readFileSync(filePath);
        const metadata = await sharp(buffer).metadata();
        
        // 1. Isolate the text block (crop to left 48%)
        const cropWidth = Math.floor(metadata.width * 0.48);
        
        // Let's create a very clean binary image using the Blue channel (characters are distinct dark blue)
        // High threshold -> Negate to get Black chars on White bg
        const cleanBinary = await sharp(buffer)
            .extract({ left: 0, top: 0, width: cropWidth, height: metadata.height })
            .extractChannel('blue')
            .threshold(140)
            .negate()
            .median(5)
            .negate()
            .toBuffer();
            
        const Jimp = require('jimp');
        const image = await Jimp.read(cleanBinary);
        const w = image.bitmap.width;
        const h = image.bitmap.height;
        
        // Calculate vertical projection profile (Target BLACK text pixels r < 128)
        const profile = new Array(w).fill(0);
        for (let x = 0; x < w; x++) {
            for (let y = 0; y < h; y++) {
                const color = image.getPixelColor(x, y);
                const r = Jimp.intToRGBA(color).r;
                if (r < 128) profile[x]++; 
            }
        }
        
        // Find best split point in middle 40% (fewest text pixels)
        let bestSplitX = Math.floor(w / 2);
        let minSum = Infinity;
        for (let x = Math.floor(w * 0.3); x <= Math.floor(w * 0.7); x++) {
            if (profile[x] < minSum) {
                minSum = profile[x];
                bestSplitX = x;
            }
        }
        
        // Get tight bounding box of BLACK pixels
        function getBoundingBox(startX, endX) {
            let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
            let pixels = 0;
            for (let y = 0; y < h; y++) {
                for (let x = startX; x < endX; x++) {
                    const r = Jimp.intToRGBA(image.getPixelColor(x, y)).r;
                    if (r < 128) {
                        pixels++;
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > Math.max(-1, maxY)) maxY = y;
                    }
                }
            }
            if (pixels === 0) return null;
            return { left: minX, top: minY, width: (maxX - minX) + 1, height: (maxY - minY) + 1 };
        }
        
        const box1 = getBoundingBox(0, bestSplitX);
        const box2 = getBoundingBox(bestSplitX, w);

        console.log(`Extracting for ${filename}: Split at ${bestSplitX}`);

        let char1Buf = null, char2Buf = null;

        if (box1) {
            char1Buf = await sharp(cleanBinary)
                .extract(box1)
                .resize(20, 20, { fit: 'fill' }) // Standardize size
                .toBuffer();
        }
            
        if (box2) {
            char2Buf = await sharp(cleanBinary)
                .extract(box2)
                .resize(20, 20, { fit: 'fill' })
                .toBuffer();
        }
        if (char1Buf) fs.writeFileSync(path.join(templateDir, `${answer[0]}_${filename.replace('.png','')}_1.png`), char1Buf);
        if (char2Buf) fs.writeFileSync(path.join(templateDir, `${answer[1]}_${filename.replace('.png','')}_2.png`), char2Buf);
        
        console.log(`Saved templates for ${answer} from ${filename}`);
    }
}

createTemplates().catch(console.error);
