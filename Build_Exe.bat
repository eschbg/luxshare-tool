@echo off
title Build Executable for Luxshare Tool
color 0E

echo ===================================================
echo     DONG GOI PHAN MEM LUXSHARE TOOL THAM FILE .EXE
echo ===================================================
echo.

:: 1. Build Executable with pkg
echo [1/3] Dang bien dich ma nguon JS sang ma may ^(Exe^)...
call npx pkg . --targets node18-win-x64 --output dist/LuxshareTool.exe
if %errorlevel% neq 0 (
    color 0C
    echo [LOI] Qua trinh bien dich that bai!
    pause
    exit
)

:: 2. Copy Chromium Browser Binaries
echo [2/3] Dang copy loi trinh duyet Chromium ^(Puppeteer^)...
if not exist "dist\puppeteer" mkdir "dist\puppeteer"
xcopy /E /I /Y "node_modules\puppeteer\.local-chromium" "dist\puppeteer\.local-chromium" >nul

echo.
color 0A
echo ===================================================
echo HOAN THANH! 
echo Toan bo phan mem da duoc dong goi vao thu muc:
echo T:\path\to\luxshare-form-tool\dist\
echo 
echo Ban chi can copy thu muc "dist" do cho khach hang.
echo Khach hang chi can click chup vao "LuxshareTool.exe" la dung.
echo ===================================================
echo.
pause
