@echo off
setlocal
rem Run in a VS 2022 x64 developer shell. Never execute the video adapter here.
if "%~1"=="" exit /b 2
if not exist "%~1" mkdir "%~1" || exit /b 1
pushd "%~1" || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /permissive- "%~dp0test.cpp" /Fe:vision-test.exe || exit /b 1
vision-test.exe || exit /b 1
python "%~dp0lease_test.py" "%CD%\vision-test.exe" || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /permissive- /D_WIN32_WINNT=0x0A00 "%~dp0windows.cpp" /Fe:bunny-visual-windows.exe /link windowsapp.lib mfplat.lib mfsensorgroup.lib mfuuid.lib || exit /b 1
popd
