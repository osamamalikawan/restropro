npm run build:desktop

Remove-Item bundle-1.0.4.zip -ErrorAction SilentlyContinue
Compress-Archive -Path out\* -DestinationPath bundle-1.0.4.zip -Force
(Get-FileHash bundle-1.0.4.zip -Algorithm SHA256).Hash.ToLower()

npm run dev -- --port 3001