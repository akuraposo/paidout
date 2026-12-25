@echo off
cd /d "%~dp0"
echo Making the first screen so you can check the style...
python run_stitch_canvas.py --limit 1
if errorlevel 1 goto end
echo.
echo Open the project link above. If the style looks right, press a key to make the rest.
echo Close this window to stop here.
pause >nul
python run_stitch_canvas.py
:end
echo.
pause
