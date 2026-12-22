param(
    [Parameter(Mandatory)][string]$Executable,
    [Parameter(Mandatory)][string]$Output,
    [string]$WixDir
)
$ErrorActionPreference = 'Stop'
$app = Split-Path $PSScriptRoot -Parent
$exe = (Resolve-Path -LiteralPath $Executable).Path
$dest = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (Test-Path -LiteralPath $dest) { throw "Output already exists: $dest" }
$version = (Select-String -Path "$app\Cargo.toml" -Pattern '^version = "(\d+\.\d+\.\d+)"$' |
    Select-Object -First 1).Matches[0].Groups[1].Value
if (!$version) { throw 'Missing desktop version' }
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP "memos-msi-$([guid]::NewGuid())")
if (!$WixDir) {
    $zip = Join-Path $work 'wix314-binaries.zip'
    Invoke-WebRequest 'https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip' -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne '6ac824e1642d6f7277d0ed7ea09411a508f6116ba6fae0aa5f2c7daa2ff43d31') {
        throw 'Unexpected WiX 3.14.1 archive hash'
    }
    $WixDir = Join-Path $work 'wix'
    Expand-Archive -Path $zip -DestinationPath $WixDir
}
$obj = Join-Path $work 'main.wixobj'
& "$WixDir\candle.exe" -nologo -arch x64 "-dVersion=$version" "-dExecutable=$exe" `
    "-dIcon=$app\assets\memos-icon.ico" -out $obj "$app\wix\main.wxs"
if ($LASTEXITCODE) { throw 'WiX compilation failed' }
& "$WixDir\light.exe" -nologo -spdb -out $dest $obj
if ($LASTEXITCODE -or !(Test-Path -LiteralPath $dest)) { throw 'WiX linking failed' }

# Inspect the MSI itself; a successful ZIP build must never mask a broken installer.
$installer = New-Object -ComObject WindowsInstaller.Installer
$db = $installer.OpenDatabase($dest, 0)
$view = $db.OpenView('SELECT `FileName` FROM `File`')
$view.Execute()
$row = $view.Fetch()
if (!$row -or ($row.StringData(1).Split('|')[-1] -ne 'memos-desktop.exe') -or $view.Fetch()) {
    throw 'The MSI must install only memos-desktop.exe'
}
Write-Host "Verified MemOS Desktop $version MSI: $dest"
