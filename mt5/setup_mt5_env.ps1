<#
.SYNOPSIS
    Prepare un environnement Python 3.10 64-bit pour l'API MetaTrader5.
    Relancable sans risque : chaque etape verifie avant d'agir.

.DESCRIPTION
    Ordre d'execution :
      A. Detection du terminal MetaTrader 5 (terminal64.exe) : registre + disque.
         Absent -> arret AVANT toute installation (le script n'installe jamais MT5).
      1. Python 3.10 64-bit : detecte, sinon telecharge et installe en silencieux
         dans le profil utilisateur (sans droits admin). Le 32-bit est refuse.
      2. pip : verifie, repare via ensurepip si casse, puis met a jour.
      3. Paquets : MetaTrader5, numpy, pandas, scipy, pytz (installes si absents).
      4. (option -TestMT5) connexion au terminal et symbole XAUUSD.
      5. Resume final avec les points bloquants.

.PARAMETER CheckOnly
    Audit seul : ne telecharge, n'installe et ne modifie rien.

.PARAMETER TestMT5
    Teste la connexion au terminal MT5 et le symbole XAUUSD (le terminal doit
    etre ouvert et connecte a un compte, sinon il est lance par l'API).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\setup_mt5_env.ps1
    powershell -ExecutionPolicy Bypass -File .\setup_mt5_env.ps1 -CheckOnly
    powershell -ExecutionPolicy Bypass -File .\setup_mt5_env.ps1 -TestMT5
#>
[CmdletBinding()]
param(
    [switch]$CheckOnly,
    [switch]$TestMT5
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

# ---------------------------------------------------------------- parametres
$PyVersion   = '3.10.11'                       # derniere version 3.10 avec installeur Windows officiel
$PyInstaller = "python-$PyVersion-amd64.exe"
$PyUrl       = "https://www.python.org/ftp/python/$PyVersion/$PyInstaller"
$Packages    = @('MetaTrader5', 'numpy', 'pandas', 'scipy', 'pytz')
$ScriptDir   = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogFile     = Join-Path $ScriptDir 'setup_mt5_env.log'
$TempDir     = Join-Path $env:TEMP 'mt5_env_setup'

$Blockers = New-Object System.Collections.Generic.List[string]
$Warnings = New-Object System.Collections.Generic.List[string]
$State = @{
    Python    = $null      # chemin de python.exe 3.10 64-bit
    PyVer     = $null
    Py32      = @()
    Pip       = $null
    Pkgs      = [ordered]@{}
    Terminals = @()
    MT5Test   = $null
}

# ---------------------------------------------------------------- affichage
function Write-Step([string]$Tag, [string]$Text) {
    Write-Host ''
    Write-Host ("[{0}] {1}" -f $Tag, $Text) -ForegroundColor Cyan
}
function Write-Ok([string]$Text)   { Write-Host "  [OK]    $Text" -ForegroundColor Green }
function Write-Info([string]$Text) { Write-Host "          $Text" }
function Write-Warn2([string]$Text) {
    Write-Host "  [ATTN]  $Text" -ForegroundColor Yellow
    $script:Warnings.Add($Text)
}
function Write-Fail([string]$Text) {
    Write-Host "  [BLOQ]  $Text" -ForegroundColor Red
    $script:Blockers.Add($Text)
}

# Lance un executable sans que la sortie d'erreur ne declenche d'exception (PowerShell 5.1).
function Invoke-Native {
    param([string]$Exe, [string[]]$Arguments = @())
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $out = @()
    $code = -1
    try {
        $out = & $Exe @Arguments 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
        if ($null -eq $code) { $code = 0 }
    } catch {
        $out = @("$_")
        $code = -1
    } finally {
        $ErrorActionPreference = $old
    }
    [pscustomobject]@{ Code = $code; Output = (@($out) -join "`n") }
}

# ---------------------------------------------------------------- petits scripts Python (fichiers : pas de guillemets a echapper)
function Initialize-Helpers {
    New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
    Set-Content -Path (Join-Path $TempDir 'probe.py') -Encoding ASCII -Value @'
import struct, sys
print("PROBE|%d.%d.%d|%d|%s" % (sys.version_info[0], sys.version_info[1], sys.version_info[2], struct.calcsize("P") * 8, sys.executable))
'@
    Set-Content -Path (Join-Path $TempDir 'pkgs.py') -Encoding ASCII -Value @'
import sys
from importlib import metadata
for name in sys.argv[1:]:
    try:
        print("PKG|%s|%s" % (name, metadata.version(name)))
    except metadata.PackageNotFoundError:
        print("PKG|%s|" % name)
'@
    Set-Content -Path (Join-Path $TempDir 'imports.py') -Encoding ASCII -Value @'
import MetaTrader5, numpy, pandas, scipy, pytz
print("IMPORT_OK|MetaTrader5 %s|numpy %s|pandas %s|scipy %s|pytz %s" % (MetaTrader5.__version__, numpy.__version__, pandas.__version__, scipy.__version__, pytz.__version__))
'@
    Set-Content -Path (Join-Path $TempDir 'test_mt5.py') -Encoding ASCII -Value @'
import sys, time
try:
    import MetaTrader5 as mt5
except Exception as e:
    print("FAIL|import MetaTrader5 impossible : %s" % e)
    sys.exit(2)
path = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else None
ok = mt5.initialize(path, timeout=60000) if path else mt5.initialize(timeout=60000)
if not ok:
    print("FAIL|initialize() a echoue : %s" % (mt5.last_error(),))
    sys.exit(3)
try:
    ti = mt5.terminal_info()
    print("INFO|terminal %s, build %s, connecte au serveur : %s, AlgoTrading : %s" % (ti.name, ti.build, "oui" if ti.connected else "non", "actif" if ti.trade_allowed else "INACTIF"))
    if not ti.trade_allowed:
        print("WARN|AlgoTrading inactif : clique sur le bouton 'Algo Trading' du terminal avant de lancer un EA")
    ai = mt5.account_info()
    if ai is None:
        print("FAIL|aucun compte connecte dans le terminal : connecte-toi a ton compte broker (Fichier > Connexion au compte)")
        sys.exit(4)
    mode = {0: "DEMO", 1: "CONCOURS", 2: "REEL"}.get(ai.trade_mode, str(ai.trade_mode))
    print("INFO|compte %s sur %s (%s), devise %s" % (ai.login, ai.server, mode, ai.currency))
    names = [s.name for s in (mt5.symbols_get("*XAU*") or ())]
    cand = [n for n in names if n.upper().startswith("XAUUSD")] or [n for n in names if "XAUUSD" in n.upper()]
    if not cand:
        cand = [s.name for s in (mt5.symbols_get("*GOLD*") or ())]
    if not cand:
        print("FAIL|symbole XAUUSD introuvable chez ce broker")
        sys.exit(5)
    name = sorted(cand, key=len)[0]
    if not mt5.symbol_select(name, True):
        print("FAIL|impossible d'ajouter %s au Market Watch : %s" % (name, mt5.last_error(),))
        sys.exit(6)
    tick = None
    for _ in range(20):
        tick = mt5.symbol_info_tick(name)
        if tick is not None and tick.bid > 0:
            break
        time.sleep(0.5)
    info = mt5.symbol_info(name)
    if tick is None or tick.bid <= 0:
        print("WARN|%s trouve mais aucun prix recu (marche ferme ?)" % name)
    else:
        print("OK|%s : bid %.2f ask %.2f spread %.2f USD, %d decimales, lot min %s" % (name, tick.bid, tick.ask, tick.ask - tick.bid, info.digits, info.volume_min))
    sys.exit(0)
finally:
    mt5.shutdown()
'@
}

# ---------------------------------------------------------------- A. terminal MT5
function Get-TerminalFromString([string]$Value) {
    if (-not $Value) { return $null }
    $s = ($Value -replace '"', '').Trim()
    if ($s -match '(?i)^(.*?\.exe)') { $s = Split-Path -Parent $Matches[1] }
    $s = $s -replace ',\d+$', ''
    if (-not $s) { return $null }
    $exe = Join-Path $s 'terminal64.exe'
    if (Test-Path -LiteralPath $exe) { return (Resolve-Path -LiteralPath $exe).Path }
    return $null
}

function Find-MT5Terminals {
    $found = New-Object System.Collections.Generic.List[string]
    # 1) registre (programmes installes, machine et utilisateur)
    $keys = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($k in $keys) {
        foreach ($item in @(Get-ItemProperty -Path $k -ErrorAction SilentlyContinue)) {
            $dn  = $item.PSObject.Properties['DisplayName']
            $pub = $item.PSObject.Properties['Publisher']
            $isMt5 = ($dn -and ("$($dn.Value)" -match 'MetaTrader 5')) -or ($pub -and ("$($pub.Value)" -match 'MetaQuotes'))
            if (-not $isMt5) { continue }
            foreach ($prop in @('InstallLocation', 'DisplayIcon', 'UninstallString')) {
                $p = $item.PSObject.Properties[$prop]
                if ($p -and $p.Value) {
                    $exe = Get-TerminalFromString "$($p.Value)"
                    if ($exe) { $found.Add($exe) }
                }
            }
        }
    }
    # 2) disque : dossiers d'installation habituels
    $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    foreach ($r in $roots) {
        foreach ($d in @(Get-ChildItem -LiteralPath $r -Directory -ErrorAction SilentlyContinue)) {
            $exe = Join-Path $d.FullName 'terminal64.exe'
            if (Test-Path -LiteralPath $exe) { $found.Add($exe) }
        }
    }
    # 3) dossiers de donnees : un terminal deja lance une fois y ecrit origin.txt (= son dossier d'installation)
    $launched = New-Object System.Collections.Generic.List[string]
    $dataRoot = Join-Path $env:APPDATA 'MetaQuotes\Terminal'
    if (Test-Path -LiteralPath $dataRoot) {
        foreach ($d in @(Get-ChildItem -LiteralPath $dataRoot -Directory -ErrorAction SilentlyContinue)) {
            $origin = Join-Path $d.FullName 'origin.txt'
            if (Test-Path -LiteralPath $origin) {
                $txt = ''
                try { $txt = (Get-Content -LiteralPath $origin -Raw -ErrorAction Stop) } catch { $txt = '' }
                $txt = ("$txt" -replace "`0", '').Trim()
                $exe = Get-TerminalFromString $txt
                if ($exe) { $found.Add($exe); $launched.Add($exe.ToLowerInvariant()) }
            }
        }
    }
    $list = @()
    foreach ($exe in @($found | Sort-Object -Unique)) {
        $dir = Split-Path -Parent $exe
        $portable = Test-Path -LiteralPath (Join-Path $dir 'MQL5\Logs')
        $list += [pscustomobject]@{
            Path     = $exe
            Launched = ($launched.Contains($exe.ToLowerInvariant()) -or $portable)
        }
    }
    return $list
}

# ---------------------------------------------------------------- 1. Python 3.10 64-bit
function Get-PythonCandidates {
    $c = New-Object System.Collections.Generic.List[object]
    $py = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($py) {
        $c.Add(@{ Exe = $py.Source; Pre = @('-3.10-64') })
        $c.Add(@{ Exe = $py.Source; Pre = @('-3.10-32') })
    }
    $regs = @(
        'HKCU:\Software\Python\PythonCore\3.10\InstallPath',
        'HKLM:\Software\Python\PythonCore\3.10\InstallPath',
        'HKCU:\Software\Python\PythonCore\3.10-32\InstallPath',
        'HKLM:\Software\WOW6432Node\Python\PythonCore\3.10-32\InstallPath',
        'HKLM:\Software\WOW6432Node\Python\PythonCore\3.10\InstallPath'
    )
    foreach ($k in $regs) {
        if (-not (Test-Path -LiteralPath $k)) { continue }
        $p = Get-ItemProperty -LiteralPath $k -ErrorAction SilentlyContinue
        if (-not $p) { continue }
        $exe = $null
        $ep = $p.PSObject.Properties['ExecutablePath']
        $dp = $p.PSObject.Properties['(default)']
        if ($ep -and $ep.Value) { $exe = "$($ep.Value)" }
        elseif ($dp -and $dp.Value) { $exe = Join-Path "$($dp.Value)" 'python.exe' }
        if ($exe -and (Test-Path -LiteralPath $exe)) { $c.Add(@{ Exe = $exe; Pre = @() }) }
    }
    $paths = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python310\python.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python310-32\python.exe'),
        (Join-Path $env:ProgramFiles 'Python310\python.exe')
    )
    foreach ($exe in $paths) { if (Test-Path -LiteralPath $exe) { $c.Add(@{ Exe = $exe; Pre = @() }) } }
    foreach ($cmd in @(Get-Command python.exe -All -ErrorAction SilentlyContinue)) {
        if ($cmd.Source -and ($cmd.Source -notlike '*\WindowsApps\*')) { $c.Add(@{ Exe = $cmd.Source; Pre = @() }) }
    }
    return $c
}

function Find-Python310 {
    $probe = Join-Path $TempDir 'probe.py'
    $x64 = $null
    $x32 = New-Object System.Collections.Generic.List[string]
    foreach ($cand in (Get-PythonCandidates)) {
        $r = Invoke-Native -Exe $cand.Exe -Arguments (@($cand.Pre) + @($probe))
        if ($r.Code -ne 0) { continue }
        $line = @($r.Output -split "`n" | Where-Object { $_ -like 'PROBE|*' }) | Select-Object -First 1
        if (-not $line) { continue }
        $parts = $line.Trim() -split '\|', 4
        $ver = $parts[1]; $bits = [int]$parts[2]; $path = $parts[3]
        if ($ver -notlike '3.10.*') { continue }
        if ($bits -eq 64) {
            if (-not $x64) { $x64 = [pscustomobject]@{ Version = $ver; Path = $path } }
        } elseif (-not $x32.Contains($path)) {
            $x32.Add($path)
        }
    }
    [pscustomobject]@{ X64 = $x64; X32 = @($x32) }
}

function Install-Python310 {
    New-Item -ItemType Directory -Force -Path $TempDir | Out-Null
    $dest = Join-Path $TempDir $PyInstaller
    if (-not (Test-Path -LiteralPath $dest)) {
        Write-Info "Telechargement de $PyUrl"
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $oldProgress = $ProgressPreference
        $ProgressPreference = 'SilentlyContinue'
        try {
            Invoke-WebRequest -Uri $PyUrl -OutFile "$dest.part" -UseBasicParsing
        } finally {
            $ProgressPreference = $oldProgress
        }
        Move-Item -LiteralPath "$dest.part" -Destination $dest -Force
    }
    # Verification de la signature numerique avant execution
    $sig = Get-AuthenticodeSignature -FilePath $dest
    $subject = ''
    if ($sig.SignerCertificate) { $subject = $sig.SignerCertificate.Subject }
    if ($sig.Status -ne 'Valid' -or $subject -notmatch 'Python Software Foundation') {
        Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
        throw "signature de l'installeur invalide ($($sig.Status)) : fichier supprime, installation annulee"
    }
    Write-Info 'Signature verifiee (Python Software Foundation). Installation silencieuse dans le profil utilisateur...'
    $instArgs = @(
        '/quiet', 'InstallAllUsers=0', 'PrependPath=0', 'Include_launcher=0',
        'Include_test=0', 'Include_doc=0', 'Include_tcltk=0', 'Include_pip=1',
        'Shortcuts=0', 'AssociateFiles=0'
    )
    $p = Start-Process -FilePath $dest -ArgumentList $instArgs -Wait -PassThru
    if (@(0, 3010, 1638) -notcontains $p.ExitCode) {
        throw "l'installeur Python a renvoye le code $($p.ExitCode) (voir %TEMP%\Python *.log)"
    }
}

# ---------------------------------------------------------------- 2. pip
function Get-PipVersion([string]$Py) {
    $r = Invoke-Native -Exe $Py -Arguments @('-m', 'pip', '--version', '--disable-pip-version-check')
    if ($r.Code -eq 0 -and $r.Output -match 'pip (\S+)') { return $Matches[1] }
    return $null
}

# ---------------------------------------------------------------- 3. paquets
function Get-PackageVersions([string]$Py) {
    $res = [ordered]@{}
    foreach ($n in $Packages) { $res[$n] = $null }
    $r = Invoke-Native -Exe $Py -Arguments (@((Join-Path $TempDir 'pkgs.py')) + $Packages)
    foreach ($line in ($r.Output -split "`n")) {
        if ($line -like 'PKG|*') {
            $parts = $line.Trim() -split '\|', 3
            if ($parts.Count -ge 3 -and $parts[2]) { $res[$parts[1]] = $parts[2] }
        }
    }
    return $res
}

function Test-Imports([string]$Py) {
    Invoke-Native -Exe $Py -Arguments @((Join-Path $TempDir 'imports.py'))
}

# ================================================================ PROGRAMME
$transcript = $false
try { Start-Transcript -Path $LogFile -Append | Out-Null; $transcript = $true } catch { $transcript = $false }

try {
    Write-Host ''
    Write-Host '=== Preparation Python 3.10 64-bit pour MetaTrader5 ===' -ForegroundColor White
    if ($CheckOnly) { Write-Host 'Mode AUDIT (-CheckOnly) : aucune installation, aucune modification.' -ForegroundColor Yellow }
    if (-not [Environment]::Is64BitOperatingSystem) {
        Write-Fail 'Windows 32-bit detecte : MetaTrader5 pour Python exige Windows 64-bit.'
        throw 'STOP'
    }
    Initialize-Helpers

    # ---------- A. terminal MT5 (verifie AVANT toute installation)
    Write-Step 'A' 'Terminal MetaTrader 5 (terminal64.exe) - registre et disque'
    $State.Terminals = @(Find-MT5Terminals)
    if ($State.Terminals.Count -eq 0) {
        Write-Fail 'Aucun terminal MetaTrader 5 64-bit trouve (terminal64.exe).'
        Write-Info 'Ce script n''installe PAS MetaTrader 5. A faire :'
        Write-Info '  1. Telecharge le terminal MT5 depuis le site de TON broker (son installeur'
        Write-Info '     regle deja le bon serveur) et installe-le.'
        Write-Info '  2. Lance-le une fois et connecte-toi a ton compte (demo pour commencer).'
        Write-Info '  3. Relance ce script.'
        if (-not $CheckOnly) {
            Write-Info 'Arret avant les autres installations : rien n''a ete modifie.'
            throw 'STOP'
        }
    } else {
        foreach ($t in $State.Terminals) {
            if ($t.Launched) { Write-Ok "$($t.Path) (deja lance au moins une fois)" }
            else { Write-Warn2 "$($t.Path) : jamais lance. Ouvre-le une fois et connecte-toi a ton compte." }
        }
        if (@($State.Terminals | Where-Object { $_.Launched }).Count -eq 0) {
            Write-Fail 'Aucun terminal MT5 n''a encore ete lance : ouvre-le une fois et connecte-toi a ton compte.'
        }
    }

    # ---------- 1. Python
    Write-Step '1' "Python 3.10 64-bit"
    $py = Find-Python310
    $State.Py32 = $py.X32
    foreach ($p32 in $py.X32) { Write-Warn2 "Python 3.10 32-bit ignore (refuse) : $p32" }
    if (-not $py.X64) {
        if ($CheckOnly) {
            Write-Fail 'Python 3.10 64-bit absent (sera installe en lancant le script sans -CheckOnly).'
        } else {
            Write-Info 'Python 3.10 64-bit absent : installation.'
            try {
                Install-Python310
            } catch {
                Write-Fail "Installation de Python impossible : $($_.Exception.Message)"
            }
            $py = Find-Python310
            if (-not $py.X64) { Write-Fail 'Python 3.10 64-bit introuvable apres installation.' }
        }
    }
    if ($py.X64) {
        $State.Python = $py.X64.Path
        $State.PyVer = $py.X64.Version
        Write-Ok "Python $($py.X64.Version) 64-bit : $($py.X64.Path)"
    }

    # ---------- 2. pip
    if ($State.Python) {
        Write-Step '2' 'pip'
        $pipVer = Get-PipVersion $State.Python
        if (-not $pipVer) {
            if ($CheckOnly) {
                Write-Fail 'pip absent ou casse (sera repare via ensurepip sans -CheckOnly).'
            } else {
                Write-Warn2 'pip absent ou casse : reparation via ensurepip.'
                $r = Invoke-Native -Exe $State.Python -Arguments @('-m', 'ensurepip', '--upgrade', '--default-pip')
                if ($r.Code -ne 0) { Write-Info ($r.Output -split "`n" | Select-Object -Last 3) }
                $pipVer = Get-PipVersion $State.Python
                if (-not $pipVer) { Write-Fail 'pip toujours inutilisable apres ensurepip.' }
            }
        }
        if ($pipVer -and -not $CheckOnly) {
            $r = Invoke-Native -Exe $State.Python -Arguments @('-m', 'pip', 'install', '--upgrade', 'pip', '--disable-pip-version-check', '--no-warn-script-location')
            if ($r.Code -ne 0) { Write-Warn2 'Mise a jour de pip impossible (reseau ?) : la version actuelle est conservee.' }
            $pipVer = Get-PipVersion $State.Python
        }
        if ($pipVer) { $State.Pip = $pipVer; Write-Ok "pip $pipVer" }
    }

    # ---------- 3. paquets
    if ($State.Python -and $State.Pip) {
        Write-Step '3' ('Paquets : ' + ($Packages -join ', '))
        $vers = Get-PackageVersions $State.Python
        $missing = @($Packages | Where-Object { -not $vers[$_] })
        if ($missing.Count -gt 0) {
            if ($CheckOnly) {
                Write-Fail ('Paquets manquants : ' + ($missing -join ', '))
            } else {
                # Un paquet a la fois (MetaTrader5 en premier) : un echec n'empeche pas les autres
                foreach ($pkg in $missing) {
                    Write-Info "Installation de $pkg..."
                    $r = Invoke-Native -Exe $State.Python -Arguments @('-m', 'pip', 'install', '--disable-pip-version-check', '--no-warn-script-location', $pkg)
                    if ($r.Code -ne 0) { Write-Info (($r.Output -split "`n" | Select-Object -Last 2) -join ' ') }
                }
                $vers = Get-PackageVersions $State.Python
            }
        }
        # Import reel des 5 modules ensemble (detecte un numpy incompatible avec MetaTrader5)
        if (@($Packages | Where-Object { -not $vers[$_] }).Count -eq 0) {
            $imp = Test-Imports $State.Python
            if ($imp.Output -notmatch 'IMPORT_OK' -and -not $CheckOnly -and $imp.Output -match '(?i)numpy') {
                Write-Warn2 'MetaTrader5 refuse cette version de numpy : retour a numpy 1.x.'
                $null = Invoke-Native -Exe $State.Python -Arguments @('-m', 'pip', 'install', '--disable-pip-version-check', 'numpy<2')
                $vers = Get-PackageVersions $State.Python
                $imp = Test-Imports $State.Python
            }
            if ($imp.Output -match 'IMPORT_OK') { Write-Ok 'Import de MetaTrader5, numpy, pandas, scipy, pytz : OK' }
            else { Write-Fail ('Import en echec : ' + (($imp.Output -split "`n" | Select-Object -Last 2) -join ' ')) }
        }
        foreach ($n in $Packages) {
            if ($vers[$n]) { Write-Ok ("{0,-12} {1}" -f $n, $vers[$n]) }
            elseif (-not $CheckOnly) { Write-Fail "$n non installe" }
        }
        $State.Pkgs = $vers
    }

    # ---------- 4. test de connexion (option)
    if ($TestMT5) {
        Write-Step '4' 'Test de connexion au terminal MT5 et du symbole XAUUSD'
        $term = @($State.Terminals | Where-Object { $_.Launched } | Select-Object -First 1)
        if ($term.Count -eq 0) { $term = @($State.Terminals | Select-Object -First 1) }
        if (-not $State.Python -or -not $State.Pkgs['MetaTrader5']) {
            Write-Fail 'Test impossible : Python ou MetaTrader5 manquant.'
        } elseif ($term.Count -eq 0) {
            Write-Fail 'Test impossible : aucun terminal MT5.'
        } else {
            Write-Info "Terminal : $($term[0].Path)"
            $r = Invoke-Native -Exe $State.Python -Arguments @((Join-Path $TempDir 'test_mt5.py'), $term[0].Path)
            foreach ($line in ($r.Output -split "`n")) {
                $l = $line.Trim()
                if ($l -like 'OK|*') { Write-Ok $l.Substring(3); $State.MT5Test = 'OK' }
                elseif ($l -like 'INFO|*') { Write-Info $l.Substring(5) }
                elseif ($l -like 'WARN|*') { Write-Warn2 $l.Substring(5) }
                elseif ($l -like 'FAIL|*') { Write-Fail $l.Substring(5) }
            }
            if ($r.Code -ne 0 -and -not $State.MT5Test -and $Blockers.Count -eq 0) { Write-Fail "Test MT5 en echec (code $($r.Code))." }
        }
    }
} catch {
    if ("$_" -ne 'STOP') { Write-Fail "Erreur inattendue : $($_.Exception.Message)" }
} finally {
    # ---------- 5. resume
    Write-Host ''
    Write-Host '=== RESUME ===' -ForegroundColor White
    $termTxt = 'aucun'
    if (@($State.Terminals).Count -gt 0) { $termTxt = (@($State.Terminals) | ForEach-Object { $_.Path }) -join ' ; ' }
    $pyTxt = 'absent'
    if ($State.Python) { $pyTxt = "$($State.PyVer) 64-bit ($($State.Python))" }
    $pipTxt = 'absent'
    if ($State.Pip) { $pipTxt = $State.Pip }
    Write-Host ("  Terminal MT5 : {0}" -f $termTxt)
    Write-Host ("  Python       : {0}" -f $pyTxt)
    Write-Host ("  pip          : {0}" -f $pipTxt)
    foreach ($n in $Packages) {
        $v = $null
        if ($State.Pkgs.Contains($n)) { $v = $State.Pkgs[$n] }
        if (-not $v) { $v = 'absent' }
        Write-Host ("  {0,-12} : {1}" -f $n, $v)
    }
    if ($TestMT5) {
        $t = 'echec'
        if ($State.MT5Test) { $t = 'OK' }
        Write-Host ("  Test MT5     : {0}" -f $t)
    }
    if ($Warnings.Count -gt 0) {
        Write-Host ''
        Write-Host '  A surveiller :' -ForegroundColor Yellow
        foreach ($w in $Warnings) { Write-Host "   - $w" -ForegroundColor Yellow }
    }
    Write-Host ''
    if ($Blockers.Count -gt 0) {
        Write-Host '  POINTS BLOQUANTS :' -ForegroundColor Red
        foreach ($b in $Blockers) { Write-Host "   - $b" -ForegroundColor Red }
        $exitCode = 1
    } else {
        Write-Host '  Tout est pret.' -ForegroundColor Green
        if ($State.Python) {
            Write-Host '  Pour lancer un script Python avec cet environnement :' -ForegroundColor Green
            Write-Host ("    & '{0}' mt5_check.py" -f $State.Python) -ForegroundColor Green
        }
        $exitCode = 0
    }
    Write-Host ("  Journal : {0}" -f $LogFile)
    if ($transcript) { try { Stop-Transcript | Out-Null } catch { } }
}
exit $exitCode
