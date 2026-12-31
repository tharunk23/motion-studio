# Motion Studio — Unified Local Launcher
# Starts FastAPI Backend (:8000), Vite Frontend (:5173+), and MemeLab Server (:5050)
# Usage:  .\start.ps1

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Ensure WinGet FFmpeg is available in this session even if installed recently
$WinGetFfmpeg = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Filter "ffmpeg.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if ($WinGetFfmpeg) {
    $env:PATH = "$($WinGetFfmpeg.DirectoryName);$env:PATH"
}

Write-Host "Starting Motion Studio from $Root ..." -ForegroundColor Cyan

# 1. FastAPI Backend (:8000)
$BackendPy = Join-Path $Root "backend\.venv\Scripts\uvicorn.exe"
if (-not (Test-Path $BackendPy)) {
    Write-Warning "backend\.venv not found. Create it with: cd backend; py -3.12 -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt"
} else {
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\backend'; `$env:PATH='$env:PATH'; & '.\.venv\Scripts\uvicorn.exe' main:app --host 127.0.0.1 --port 8000 --reload" -WindowStyle Normal
    Write-Host "  [OK] Backend starting at http://127.0.0.1:8000" -ForegroundColor Green
}

# 2. MemeLab Localhost Server (:5050)
$MemeLabPkg = Join-Path $Root "memelab-server\package.json"
if (Test-Path $MemeLabPkg) {
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\memelab-server'; `$env:PATH='$env:PATH'; npm start" -WindowStyle Normal
    Write-Host "  [OK] MemeLab starting at http://127.0.0.1:5050" -ForegroundColor Green
}

# 3. Vite Frontend (:5173)
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\frontend'; npm run dev" -WindowStyle Normal
Write-Host "  [OK] Frontend starting at http://localhost:5173" -ForegroundColor Green
Write-Host "`nAll services launched! Close each PowerShell window to stop." -ForegroundColor Yellow
