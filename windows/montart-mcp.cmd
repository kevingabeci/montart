@echo off
rem Joins an agent that speaks MCP to the open Montart. Turn on Other Agents under Accounts first.
setlocal
set "ELECTRON_RUN_AS_NODE=1"
if exist "%~dp0Montart.exe" goto here
if exist "%~dp0..\Montart.exe" goto above
"%~dp0node_modules\electron\dist\electron.exe" "%~dp0src\main\mcp.js" %*
exit /b %ERRORLEVEL%
:here
"%~dp0Montart.exe" "%~dp0resources\app.asar\src\main\mcp.js" %*
exit /b %ERRORLEVEL%
:above
"%~dp0..\Montart.exe" "%~dp0app.asar\src\main\mcp.js" %*
exit /b %ERRORLEVEL%
