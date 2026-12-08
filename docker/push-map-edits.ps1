<#
Copies the map editor's saves from this PC (server\data\map-edits) to the tsps Docker
server, into its map-edits volume, then restarts the server so they load.

  powershell -ExecutionPolicy Bypass -File docker\push-map-edits.ps1 -Server user@server-ip

-NoRestart   copy only; load changed map squares in game with ::reloadmap <region ids>
             (object and NPC spawn changes still need a restart)
-RemoteDir   where the tsps checkout is on the server (default ~/tsps)
-IncludeWorldSettings
             also copy saves that change world.local.json (spawn point, zones, plugins);
             they replace the settings made on the server's world config page

Saves already on the server are kept: each save is its own folder, and the newest save of
a file wins, so copying the same edits twice changes nothing.
#>
param(
    [Parameter(Mandatory = $true)][string]$Server,
    [string]$RemoteDir = "~/tsps",
    [switch]$NoRestart,
    [switch]$IncludeWorldSettings
)
$ErrorActionPreference = "Stop"

$data = (Resolve-Path (Join-Path $PSScriptRoot "..\server\data")).Path
$edits = Join-Path $data "map-edits"
$saves = @(Get-ChildItem $edits -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path (Join-Path $_.FullName "manifest.json") })
if ($saves.Count -eq 0) {
    Write-Host "No map editor saves in $edits. Open http://localhost:3000/?edit, edit, then Save changes into server\data first."
    exit 1
}

$worldSaves = @($saves | Where-Object {
    (Get-Content (Join-Path $_.FullName "manifest.json") -Raw) -match '"definitions/world\.local\.json"' })
if ($worldSaves.Count -gt 0 -and -not $IncludeWorldSettings) {
    Write-Host "These saves change world.local.json and would replace the server's world config page settings:"
    $worldSaves | ForEach-Object { Write-Host "  $($_.Name)" }
    Write-Host "Run again with -IncludeWorldSettings to copy them anyway, or delete them from $edits."
    exit 1
}

$archive = Join-Path $env:TEMP "tsps-map-edits.tar"
& "$env:SystemRoot\System32\tar.exe" -cf $archive -C $data map-edits
if ($LASTEXITCODE -ne 0) { throw "Packing $edits failed." }

$restart = if ($NoRestart) { "" } else { " && docker compose restart tsps" }
$remote = "cd $RemoteDir && docker compose exec -T tsps tar -xf - --no-same-owner -C /app/server/data$restart"
Write-Host "Copying $($saves.Count) map editor saves to $Server..."
# cmd does the redirect: Windows PowerShell would corrupt a binary stream piped into ssh.
cmd /c "ssh $Server `"$remote`" < `"$archive`""
$code = $LASTEXITCODE
Remove-Item $archive -Force
if ($code -ne 0) { throw "Copying to $Server failed (is the tsps container running?)." }

if ($NoRestart) {
    Write-Host "Copied. Load changed map squares in game with ::reloadmap <region ids>, or restart for spawn changes."
} else {
    Write-Host "Copied, and the server is restarting. Give it a minute, then log in."
}
