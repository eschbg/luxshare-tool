@echo off
title Build Khach Hang - Luxshare Tool
color 0E

echo ===================================================
echo     DONG GOI BAN KHACH HANG (MA HOA SOURCE CODE)
echo ===================================================
echo.

:: 1. Tao thu muc chay cho khach hang
set DIST_DIR=dist_khachhang
if exist "%DIST_DIR%" rmdir /S /Q "%DIST_DIR%"
mkdir "%DIST_DIR%"
mkdir "%DIST_DIR%\services"
mkdir "%DIST_DIR%\public"

:: 2. Copy file tinh & cau hinh co ban
echo [1/3] Dang copy file tinh...
copy /y "package.json" "%DIST_DIR%\" >nul
copy /y "Start_Luxshare_Tool.bat" "%DIST_DIR%\" >nul
copy /y "Luxshare_Tool.vbs" "%DIST_DIR%\" >nul
xcopy /E /I /Y "public" "%DIST_DIR%\public" >nul
:: Xóa file JS gốc trong public để obfuscate riêng sau
del /F /Q "%DIST_DIR%\public\app.js"

:: 3. Ma hoa (Obfuscate) Backend
echo [2/3] Dang ma hoa ma nguon Backend...
call javascript-obfuscator server.js --output "%DIST_DIR%\server.js" --compact true --control-flow-flattening true --dead-code-injection true
call javascript-obfuscator services\form-submitter.js --output "%DIST_DIR%\services\form-submitter.js" --compact true
call javascript-obfuscator services\captcha-solver.js --output "%DIST_DIR%\services\captcha-solver.js" --compact true
call javascript-obfuscator services\excel-parser.js --output "%DIST_DIR%\services\excel-parser.js" --compact true
call javascript-obfuscator services\logger.js --output "%DIST_DIR%\services\logger.js" --compact true

:: 4. Ma hoa (Obfuscate) Frontend Javascript
echo [3/3] Dang ma hoa ma nguon Frontend UI...
call javascript-obfuscator public\app.js --output "%DIST_DIR%\public\app.js" --compact true --control-flow-flattening true

echo.
color 0A
echo ===================================================
echo HOAN THANH! 
echo.
echo Thu muc thanh pham la: "dist_khachhang"
echo Ban chi viec ZIP toan bo noi dung trong dist_khachhang.
echo Day la ban ma hoa, khach hang khong the doc code!.
echo ===================================================
echo.
pause
