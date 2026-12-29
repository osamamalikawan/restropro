npm run build:desktop

Remove-Item bundle-1.0.4.zip -ErrorAction SilentlyContinue
Compress-Archive -Path out\* -DestinationPath bundle-1.0.4.zip -Force
(Get-FileHash bundle-1.0.4.zip -Algorithm SHA256).Hash.ToLower()

npm run dev -- --port 3001

winget install GitHub.cli
gh auth login

Only Use This for update
powershell -ExecutionPolicy Bypass -File C:\dev\Restropro\restropro-web\scripts\publish-web.ps1 -Notes "Update" -Push