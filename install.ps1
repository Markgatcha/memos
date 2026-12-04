<#
.SYNOPSIS
    Install the MemOS CLI (and optionally the Python server) on Windows.

.DESCRIPTION
    The Windows counterpart of setup.sh / scripts/install.sh. It:
      1. checks for Node.js >= 20 (with npm) and Python >= 3.11,
      2. installs the `memos` CLI with `npm install -g @mem-os/sdk`,
      3. installs the Python package (`mem-os-python`, provides `memos-server`)
         with `pip install --user`, unless -SkipPython is given,
      4. optionally runs `memos init` (`memos init --yes` with -Yes),
      5. prints the next command to run.

    No administrator rights are needed: npm's global prefix on Windows is
    %APPDATA%\npm and pip installs into your user site. The script never
    edits PATH; if an install directory is not on PATH it tells you the
    exact command to add it yourself.

.PARAMETER DryRun
    Run the checks, then print every install command instead of running it.

.PARAMETER Yes
    Do not prompt. Runs `memos init --yes` (accept all defaults) at the end.

.PARAMETER SkipPython
    Install only the CLI; do not check for or install Python.

.PARAMETER NoInit
    Do not run `memos init`, even with -Yes.

.PARAMETER Version
    @mem-os/sdk / mem-os-python version to install (default: latest).

.EXAMPLE
    .\install.ps1 -DryRun

.EXAMPLE
    .\install.ps1 -Yes

.EXAMPLE
    irm https://raw.githubusercontent.com/Markgatcha/memos/main/install.ps1 -OutFile install.ps1
    powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$Yes,
    [switch]$SkipPython,
    [switch]$NoInit,
    [string]$Version = ""
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$NodeMinMajor = 20
$PythonMin = [version]'3.11'
$NpmPackage = '@mem-os/sdk'
$PyPackage = 'mem-os-python'

function Write-Step([string]$Message) { Write-Host "-> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "OK $Message" -ForegroundColor Green }
function Write-Note([string]$Message) { Write-Host "!  $Message" -ForegroundColor Yellow }

# Throwing keeps one exit path: the trap below prints the message and
# exits 1 without a PowerShell stack trace.
trap {
    Write-Host ""
    Write-Host "memos-install: ERROR: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

function Invoke-Step {
    # Run an external command, or only print it under -DryRun. Fails on a
    # non-zero exit code (native commands do not throw on their own).
    param([string]$Description, [string]$FilePath, [string[]]$Arguments)
    $display = (@($FilePath) + $Arguments) -join ' '
    if ($DryRun) {
        Write-Host "   [dry-run] $display"
        return
    }
    Write-Step $Description
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "'$display' failed with exit code $LASTEXITCODE."
    }
}

function Test-OnPath([string]$Directory) {
    if (-not $Directory) { return $false }
    $target = $Directory.TrimEnd('\')
    foreach ($entry in ($env:PATH -split ';')) {
        if ($entry -and ($entry.TrimEnd('\') -ieq $target)) { return $true }
    }
    return $false
}

function Write-PathHint([string]$Directory, [string]$What) {
    if (Test-OnPath $Directory) { return }
    Write-Note "$What is installed in $Directory, which is not on your PATH."
    Write-Host "   This script does not change PATH. To add it for your user, run:"
    Write-Host "     [Environment]::SetEnvironmentVariable('Path', `"$Directory;`" + [Environment]::GetEnvironmentVariable('Path', 'User'), 'User')"
    Write-Host "   then open a new terminal."
}

function Get-NodeVersion {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        throw ("Node.js $NodeMinMajor+ is required but 'node' was not found on PATH. " +
            "Install the LTS from https://nodejs.org or run: winget install OpenJS.NodeJS.LTS")
    }
    $raw = (& $node.Source --version 2>$null | Out-String).Trim()
    if ($raw -notmatch '^v?(\d+)\.(\d+)\.(\d+)') {
        throw "Could not read the Node.js version from '$($node.Source) --version' (got '$raw')."
    }
    $found = [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"
    if ($found.Major -lt $NodeMinMajor) {
        throw ("Node.js $found is too old; MemOS needs Node.js $NodeMinMajor or newer. " +
            "Upgrade from https://nodejs.org or run: winget upgrade OpenJS.NodeJS.LTS")
    }
    return $found
}

function Find-Python {
    # Prefer the py launcher (python.org installs), then python / python3.
    # The Microsoft Store "python.exe" alias is a stub that prints nothing,
    # so a candidate only counts if it reports a version.
    $candidates = @(
        @{ Exe = 'py'; Args = @('-3') },
        @{ Exe = 'python'; Args = @() },
        @{ Exe = 'python3'; Args = @() }
    )
    $tooOld = $null
    foreach ($candidate in $candidates) {
        $cmd = Get-Command $candidate.Exe -ErrorAction SilentlyContinue
        if (-not $cmd) { continue }
        # No double quotes in -c code: Windows PowerShell 5.1 does not escape
        # them when passing arguments to native commands.
        $probe = @($candidate.Args) + @('-c', 'import sys; print(''.''.join(map(str, sys.version_info[:3])))')
        try {
            $raw = (& $cmd.Source @probe 2>$null | Out-String).Trim()
        } catch {
            continue
        }
        if ($LASTEXITCODE -ne 0 -or $raw -notmatch '^(\d+)\.(\d+)\.(\d+)$') { continue }
        $found = [version]$raw
        if ($found -ge $PythonMin) {
            return @{ Exe = $cmd.Source; Args = $candidate.Args; Version = $found }
        }
        if (-not $tooOld) { $tooOld = $found }
    }
    if ($tooOld) {
        throw ("Python $tooOld is too old; the MemOS server needs Python $PythonMin or newer. " +
            "Install it from https://www.python.org/downloads/windows/ or run: winget install Python.Python.3.13 " +
            "(or re-run with -SkipPython to install only the CLI).")
    }
    throw ("Python $PythonMin+ is required for the MemOS server but no working 'py', 'python' or 'python3' was found. " +
        "Install it from https://www.python.org/downloads/windows/ or run: winget install Python.Python.3.13 " +
        "(or re-run with -SkipPython to install only the CLI).")
}

# ---------------------------------------------------------------------------
# Checks (read-only; also run under -DryRun)
# ---------------------------------------------------------------------------

Write-Host ""
Write-Host "MemOS installer for Windows" -ForegroundColor White
if ($DryRun) { Write-Host "(dry run: nothing will be installed)" }
Write-Host ""

$nodeVersion = Get-NodeVersion
Write-Ok "Node.js $nodeVersion"

# Prefer npm.cmd: the npm.ps1 shim can be blocked by the execution policy.
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npm) {
    throw "Found Node.js but not npm. Reinstall Node.js from https://nodejs.org (npm ships with it)."
}
Write-Ok "npm $((& $npm.Source --version 2>$null | Out-String).Trim())"

$python = $null
if (-not $SkipPython) {
    $python = Find-Python
    Write-Ok "Python $($python.Version)"
}

# ---------------------------------------------------------------------------
# Install
# ---------------------------------------------------------------------------

$npmSpec = $NpmPackage
if ($Version) { $npmSpec = "$NpmPackage@$Version" }
Invoke-Step "Installing the memos CLI ($npmSpec) with npm" $npm.Source @('install', '--global', $npmSpec)

$npmPrefix = (& $npm.Source prefix --global 2>$null | Out-String).Trim()
if (-not $DryRun) { Write-Ok "memos CLI installed under $npmPrefix" }

if ($python) {
    $pySpec = $PyPackage
    if ($Version) { $pySpec = "$PyPackage==$Version" }
    # Inside a virtualenv pip refuses --user; outside one, --user keeps the
    # install out of Program Files so no admin prompt is needed.
    $pipArgs = @($python.Args) + @('-m', 'pip', 'install', '--upgrade')
    if (-not $env:VIRTUAL_ENV) { $pipArgs += '--user' }
    $pipArgs += $pySpec
    Invoke-Step "Installing the Python server ($pySpec) with pip" $python.Exe $pipArgs
    if (-not $DryRun) { Write-Ok "memos-server installed" }
}

if (-not $DryRun) {
    Write-PathHint $npmPrefix "The memos CLI"
    if ($python) {
        $scriptsProbe = @($python.Args) + @('-c', 'import os, sysconfig; print(sysconfig.get_path(''scripts'', os.name + ''_user''))')
        if ($env:VIRTUAL_ENV) {
            $scriptsProbe = @($python.Args) + @('-c', 'import sysconfig; print(sysconfig.get_path(''scripts''))')
        }
        $scriptsDir = (& $python.Exe @scriptsProbe 2>$null | Out-String).Trim()
        Write-PathHint $scriptsDir "memos-server"
    }
}

# ---------------------------------------------------------------------------
# memos init
# ---------------------------------------------------------------------------

$memosCmd = Join-Path $npmPrefix 'memos.cmd'
if (-not (Test-Path $memosCmd)) { $memosCmd = 'memos' }

$initArgs = $null
if (-not $NoInit) {
    if ($Yes) {
        $initArgs = @('init', '--yes')
    } elseif ([Environment]::UserInteractive -and -not $DryRun) {
        $answer = Read-Host "Run 'memos init' now to pick a database and embedding provider? [Y/n]"
        if ($answer -eq '' -or $answer -match '^[Yy]') { $initArgs = @('init') }
    }
}
if ($initArgs) {
    Invoke-Step "Running memos $($initArgs -join ' ')" $memosCmd $initArgs
} elseif ($DryRun -and $Yes -and -not $NoInit) {
    Write-Host "   [dry-run] memos init --yes"
}

# ---------------------------------------------------------------------------
# Next step
# ---------------------------------------------------------------------------

Write-Host ""
if ($DryRun) {
    Write-Ok "Dry run complete. Re-run without -DryRun to install."
} else {
    Write-Ok "MemOS is installed."
}
Write-Host ""
Write-Host "Next:" -ForegroundColor White
if (-not $initArgs) { Write-Host "  memos init                                  # pick a database + embedding provider" }
Write-Host "  memos store `"Prefers pnpm over npm`"        # remember something"
Write-Host "  memos search `"package manager`"             # recall it"
if ($python) { Write-Host "  memos-server                                # HTTP API on http://localhost:7400" }
Write-Host ""
