@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -c "import fastapi, uvicorn" >nul 2>&1
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto failed
)
echo Store: http://127.0.0.1:8766/
echo Admin: http://127.0.0.1:8766/admin.html
".venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 8766
if not errorlevel 1 exit /b
:failed
pause
exit /b 1