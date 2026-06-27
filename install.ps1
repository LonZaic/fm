# ════════════════════════════════════════════════════════════
# install.ps1 — FM CLI 一键安装脚本（PowerShell）
#
# 用法：
#   irm https://forgemeteor.dev/install.ps1 | iex
#   & ./install.ps1 -Version 1.2.3
#   & ./install.ps1 -NoModifyPath
#   & ./install.ps1 -Bundle .\fm-cli-1.0.0.tgz
#
# 适配 npm 包场景：装的是 fm-cli npm 包。
# ════════════════════════════════════════════════════════════
[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$Bundle = "",
    [switch]$NoModifyPath = $false,
    [switch]$DryRun = $false
)

$ErrorActionPreference = "Stop"
$App = "fm"

function Write-Info($msg) { Write-Host $msg -ForegroundColor Gray }
function Write-Ok($msg)   { Write-Host $msg -ForegroundColor Green }
function Write-Warn($msg) { Write-Host $msg -ForegroundColor Yellow }
function Write-Err($msg)  { Write-Host $msg -ForegroundColor Red }

# ─── 前置检查 ────────────────────────────────────────────
function Check-Node {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) {
        Write-Err "Node.js is required but not installed."
        Write-Info "Install from https://nodejs.org/ (need >= 20)"
        exit 1
    }
    $ver = (& node -p 'process.versions.node.split(".")[0]') -as [int]
    if ($ver -lt 20) {
        Write-Err "Node.js >= 20 required (you have $(node --version))"
        exit 1
    }
}

function Check-Npm {
    $npm = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npm) {
        Write-Err "npm is required but not installed."
        Write-Info "It ships with Node.js — see https://nodejs.org/"
        exit 1
    }
}

function Check-Existing {
    $existing = Get-Command $App -ErrorAction SilentlyContinue
    if (-not $existing) { return }
    $installed = (& $App --version 2>$null | Select-Object -First 1) -replace '[fmv ]',''
    if ($Version -and $installed -eq $Version) {
        Write-Info "Version $installed already installed"
        exit 0
    }
    if ($installed) {
        Write-Info "Existing install found: $installed. Upgrading..."
    }
}

# ─── 安装 ────────────────────────────────────────────────
function Install-FromRegistry {
    $spec = if ($Version) { "fm-cli@$Version" } else { "fm-cli" }
    Write-Info ""
    Write-Info "Installing fm-cli from npm: $spec"
    if ($DryRun) {
        Write-Warn "[dry-run] would run: npm install -g $spec"
        return
    }
    & npm install -g $spec
    if ($LASTEXITCODE -eq 0) {
        Write-Ok "✓ installed $spec"
    } else {
        Write-Err "npm install failed (exit $LASTEXITCODE)"
        Write-Info "Try with admin: Start-Process npm -ArgumentList 'install','-g','$spec' -Verb RunAs"
        exit 1
    }
}

function Install-FromBundle {
    if (-not (Test-Path $Bundle)) {
        Write-Err "File not found: $Bundle"
        exit 1
    }
    Write-Info ""
    Write-Info "Installing fm-cli from local bundle: $Bundle"
    if ($DryRun) {
        Write-Warn "[dry-run] would run: npm install -g $Bundle"
        return
    }
    & npm install -g $Bundle
    if ($LASTEXITCODE -eq 0) {
        Write-Ok "✓ installed from $Bundle"
    } else {
        Write-Err "npm install failed (exit $LASTEXITCODE)"
        exit 1
    }
}

# ─── PATH 修改（兜底，npm 全局通常已自动配置） ──────────
function Maybe-ModifyPath {
    if ($NoModifyPath) {
        Write-Info "Skipped PATH modification (-NoModifyPath)"
        return
    }
    $existing = Get-Command $App -ErrorAction SilentlyContinue
    if ($existing) { return }

    $npmPrefix = (& npm config get prefix 2>$null)
    if (-not $npmPrefix) { return }

    $userPath = [Environment]::GetEnvironmentVariable("PATH", "User")
    if ($userPath -notlike "*$npmPrefix*") {
        if ($DryRun) {
            Write-Warn "[dry-run] would add $npmPrefix to User PATH"
            return
        }
        [Environment]::SetEnvironmentVariable("PATH", "$userPath;$npmPrefix", "User")
        Write-Info "Added $npmPrefix to User PATH (restart your shell to take effect)"
    }
}

# ─── 主流程 ──────────────────────────────────────────────
Check-Node
Check-Npm
Check-Existing

if ($Bundle) {
    Install-FromBundle
} else {
    Install-FromRegistry
}

Maybe-ModifyPath

# ─── 成功横幅 ────────────────────────────────────────────
Write-Host ""
Write-Info "   ▄▄▄▄▄"
Write-Info "   █   █ █▀▀ █▀▀ █ █"
Write-Info "   █▄▄▄█ █▀▀ █   █▄█"
Write-Info "     █   ▀▀▀ ▀▀▀ ▀ ▀"
Write-Host ""
Write-Info "FM CLI installed. To start:"
Write-Host ""
Write-Info "  cd <your-project>  # go to your project"
Write-Info "  fm                 # launch the TUI"
Write-Host ""
Write-Info "First run? Try:"
Write-Info "  /setup   # configure provider & API key"
Write-Info "  /help    # list commands"
Write-Info "  /lang en # switch UI language"
Write-Host ""
