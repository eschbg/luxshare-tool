const fs = require('fs');
const path = require('path');
// Import hàm solveCaptcha từ file bạn vừa sửa
const { solveCaptcha } = require('./services/captcha-solver');

async function testAllImages() {
    // Danh sách các ảnh bạn muốn test (đảm bảo các ảnh này đang nằm ở thư mục gốc)
    const testImages = [
        'image_00.png',
        // 'image_01.png',
        // 'image_02.png',
        // 'image_03.png',
        // 'image_04.png',
        // 'image_05.png',
        // 'image_06.png',
        // 'image_07.png',
    ];

    console.log("=== BẮT ĐẦU TEST DETECT CHỮ BẰNG LOCAL OCR ===\n");

    for (const imageName of testImages) {
        const imagePath = path.join(__dirname, `./captcha-test/${imageName}`);

        if (fs.existsSync(imagePath)) {
            console.log(`> Đang đọc ảnh: ${imageName}...`);

            // 1. Chuyển ảnh thành định dạng Base64 (giống hệt cách website gửi về)
            const base64Image = fs.readFileSync(imagePath, { encoding: 'base64' });
            const rawBase64 = "data:image/jpeg;base64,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";
            console.log("🚀 ~ testAllImages ~ base64Image:", rawBase64)

            // 2. Gọi hàm giải mã (Không truyền Gemini API Key để ép nó chỉ dùng Tesseract Local)
            const result = await solveCaptcha(rawBase64);

            // 3. In ra kết quả Detect
            console.log(`=> KẾT QUẢ TỪ ẢNH [ ${imageName} ] LÀ: ---> "${result.text}" <---`);
            console.log("-".repeat(50));
        } else {
            console.log(`[Bỏ qua] Không tìm thấy file ảnh: ${imageName} tại thư mục gốc.\n`);
        }
    }

    console.log("=== HOÀN THÀNH ===");
}

// Khởi chạy test
testAllImages();