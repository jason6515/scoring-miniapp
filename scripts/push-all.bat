@echo off
rem Sync push to GitHub + Gitee in one shot (Windows entry for scripts/push-all.sh).
rem Usage: scripts\push-all.bat [branch] [extra git push args...]
setlocal
cd /d "%~dp0.."

set "GITHUB_URL=https://github.com/jason6515/scoring-miniapp.git"
set "GITEE_URL=git@gitee.com:jasonzhong1996/scoring-miniapp.git"

rem Prefer Git for Windows bash so the same logic as push-all.sh is reused.
set "BASH="
if exist "%ProgramFiles%\Git\bin\bash.exe" set "BASH=%ProgramFiles%\Git\bin\bash.exe"
if not defined BASH if exist "%ProgramFiles(x86)%\Git\bin\bash.exe" set "BASH=%ProgramFiles(x86)%\Git\bin\bash.exe"
if not defined BASH if exist "%LOCALAPPDATA%\Programs\Git\bin\bash.exe" set "BASH=%LOCALAPPDATA%\Programs\Git\bin\bash.exe"
if defined BASH (
  "%BASH%" "%~dp0push-all.sh" %*
  exit /b %errorlevel%
)

rem Fallback: configure the remotes with plain git, then push to both.
git remote get-url origin >nul 2>nul || git remote add origin "%GITHUB_URL%"
git remote get-url gitee >nul 2>nul || git remote add gitee "%GITEE_URL%"
git remote get-url all >nul 2>nul || git remote add all "%GITHUB_URL%"
git config --unset-all remote.all.pushurl >nul 2>nul
git remote set-url --add --push all "%GITHUB_URL%"
git remote set-url --add --push all "%GITEE_URL%"
git push all %*
exit /b %errorlevel%
