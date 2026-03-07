@echo off
title Luxshare Form Automation Tool
color 0B

echo ========================================================
echo     KHOI DONG LUXSHARE FORM AUTOMATION TOOL
echo ========================================================
echo.

:: 1. Kiem tra xem may tinh da cai dat Node.js chua
node -v >nul 2>&1
if %errorlevel% neq 0 (
    echo [LOI] Hien tai may tinh cua ban chua co Node.js!
    echo.
    echo Tool dang tu dong mo trang tai Node.js phien ban Moi Nhat.
    echo Vui long bam "Next" va cai dat nhu thuong, sau do chay lai file nay!
    echo.
    start https://nodejs.org/dist/v20.11.1/node-v20.11.1-x64.msi
    pause
    exit
)

:: 2. Tu dong Cài đặt Thu viện hieu suat cao NodeJS (Neu chua co node_modules)
if not exist "node_modules\" (
    echo [THONG BAO] Phat hien ban moi chay lan dau.
    echo Dang tai thu vien hieu suat cao xu ly CAPTCHA va Trinh duyet...
    echo (Vui long doi khoang 1-3 phut, chi dien ra 1 lan duy nhat)
    echo.
    call npm install >nul 2>&1
    if %errorlevel% neq 0 (
        color 0C
        echo.
        echo [LOI] Co loi xay ra khi tai thu vien.
        echo Vui long kiem tra ket noi mang va thu lai.
        pause
        exit
    )
    echo [THONG BAO] Da san sang!
    echo.
    timeout /t 2 /nobreak >nul
)

:: 3. Khoi dong Server ngam va mo Trinh duyet Web truc tiep
echo [THONG BAO] Dang khoi dong cong cu...
echo.

:: Mo cua so an danh server de nguoi dung khong lo tay tat
start "Luxshare Server" cmd /c "node server.js"

:: Cho doi server node chay len 3 giay
timeout /t 3 /nobreak >nul

:: Tu dong pop-up trinh duyet o localhost
echo [THONG BAO] Dang chuyen huong vao giao dien chinh...
start http://localhost:3000

echo.
echo ========================================================
echo   Tool dang hoat dong ! 
echo   De tat hoan toan tool, vui long dong cua so "Luxshare Server".
echo ========================================================
echo.
pause
