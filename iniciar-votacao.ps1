param([switch]$Background)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$port = if ($env:PORT) { [int]$env:PORT } else { 8787 }
try {
    $current = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/status" -TimeoutSec 2
    if ($current.election_id -eq 'iba-melhores-do-ano-2026') {
        Write-Output "A votação já está em execução: http://localhost:$port/"
        return
    }
} catch { }
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
    $runtimePath = $nodeCommand.Source
} else {
    $runtimePath = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'
    if (-not (Test-Path -LiteralPath $runtimePath)) {
        throw 'Instale o Node.js 24 ou mais recente para iniciar a votação.'
    }
    $env:ELECTRON_RUN_AS_NODE = '1'
}
if ($Background) {
    $stateDirectory = Join-Path $PSScriptRoot '.data'
    New-Item -ItemType Directory -Path $stateDirectory -Force | Out-Null
    $serverPath = Join-Path $PSScriptRoot 'server.mjs'
    $process = Start-Process -FilePath $runtimePath -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $stateDirectory 'server.log') -RedirectStandardError (Join-Path $stateDirectory 'server-error.log') -PassThru
    Write-Output "Servidor iniciado em segundo plano. PID: $($process.Id)"
    Write-Output "Abra http://localhost:$port/ e http://localhost:$port/admin.html"
} else {
    & $runtimePath (Join-Path $PSScriptRoot 'server.mjs')
}
