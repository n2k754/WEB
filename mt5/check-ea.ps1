<#
.SYNOPSIS
    Etat de l'EA xau_fvg_ea.py en une commande : processus, terminal MT5, fraicheur du log, erreurs.
    Vert = OK, jaune = a surveiller, rouge = bloquant. Code de sortie 0 si OK, 1 si bloquant.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\check-ea.ps1
    powershell -ExecutionPolicy Bypass -File .\check-ea.ps1 -LogPath D:\ea\xau_fvg_ea.log -StaleMinutes 30
#>
[CmdletBinding()]
param(
    [string]$LogPath = '',
    [string]$EaScript = 'xau_fvg_ea.py',
    [int]$StaleMinutes = 20,
    [int]$Tail = 15
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $LogPath) { $LogPath = Join-Path $here 'xau_fvg_ea.log' }
$blocking = New-Object System.Collections.Generic.List[string]

function Show-Ok([string]$t)   { Write-Host "  [OK]   $t" -ForegroundColor Green }
function Show-Warn([string]$t) { Write-Host "  [ATTN] $t" -ForegroundColor Yellow }
function Show-Bad([string]$t)  { Write-Host "  [KO]   $t" -ForegroundColor Red; $script:blocking.Add($t) }
function Format-Span([TimeSpan]$s) {
    if ($s.TotalDays -ge 1) { return ('{0}j {1:00}h{2:00}' -f [int][Math]::Floor($s.TotalDays), $s.Hours, $s.Minutes) }
    return ('{0:00}h{1:00}m{2:00}s' -f $s.Hours, $s.Minutes, $s.Seconds)
}

Write-Host ''
Write-Host ("=== Etat de l'EA ({0}) ===" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -ForegroundColor White

# ---------------------------------------------------------------- processus Python
Write-Host ''
Write-Host 'Processus Python' -ForegroundColor Cyan
$py = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" -ErrorAction SilentlyContinue)
$ea = @($py | Where-Object { $_.CommandLine -and ($_.CommandLine -like "*$EaScript*") })
if ($ea.Count -eq 0) {
    Show-Bad "EA arrete : aucun processus Python n'execute $EaScript"
} else {
    foreach ($p in $ea) {
        $up = (Get-Date) - $p.CreationDate
        Show-Ok ("EA actif : PID {0}, en marche depuis {1} (lance le {2:yyyy-MM-dd HH:mm})" -f $p.ProcessId, (Format-Span $up), $p.CreationDate)
    }
    if ($ea.Count -gt 1) { Show-Bad ("{0} instances de l'EA en meme temps : risque d'ordres en double, arrete-en une" -f $ea.Count) }
}
if ($py.Count -gt 1) {
    Show-Warn ("{0} processus Python tournent :" -f $py.Count)
    foreach ($p in $py) {
        $cl = "$($p.CommandLine)"
        if ($cl.Length -gt 110) { $cl = $cl.Substring(0, 110) + '...' }
        Write-Host ("         PID {0,-7} {1}" -f $p.ProcessId, $cl) -ForegroundColor Yellow
    }
}

# ---------------------------------------------------------------- terminal MT5
Write-Host ''
Write-Host 'Terminal MetaTrader 5' -ForegroundColor Cyan
$term = @(Get-Process -Name terminal64 -ErrorAction SilentlyContinue)
if ($term.Count -eq 0) {
    Show-Bad 'terminal64.exe ne tourne pas (l''EA va tenter de le relancer, verifie le log)'
} else {
    foreach ($t in $term) {
        $since = ''
        try { $since = ', depuis ' + (Format-Span ((Get-Date) - $t.StartTime)) } catch { $since = '' }
        $path = ''
        try { $path = $t.Path } catch { $path = '' }
        Show-Ok ("terminal actif : PID {0}{1} {2}" -f $t.Id, $since, $path)
    }
}

# ---------------------------------------------------------------- log
Write-Host ''
Write-Host ("Journal : {0}" -f $LogPath) -ForegroundColor Cyan
if (-not (Test-Path -LiteralPath $LogPath)) {
    Show-Bad 'fichier de log introuvable (EA jamais lance dans ce dossier ?)'
} else {
    $item = Get-Item -LiteralPath $LogPath
    $age = (Get-Date) - $item.LastWriteTime
    $ageTxt = Format-Span $age
    if ($age.TotalMinutes -gt $StaleMinutes) {
        Show-Bad ("derniere ecriture il y a {0} (> {1} min) : l'EA ne donne plus signe de vie" -f $ageTxt, $StaleMinutes)
    } else {
        Show-Ok ("derniere ecriture il y a {0}" -f $ageTxt)
    }
    $alive = Select-String -LiteralPath $LogPath -Pattern '\| VIVANT \|' -ErrorAction SilentlyContinue | Select-Object -Last 1
    if ($alive) { Write-Host ("         derniere ligne de vie : {0}" -f $alive.Line.Trim()) }

    $errs = @(Select-String -LiteralPath $LogPath -Pattern '\| (ERROR|CRITICAL) ' -ErrorAction SilentlyContinue)
    $crit = @($errs | Where-Object { $_.Line -match '\| CRITICAL ' })
    if ($crit.Count -gt 0) { Show-Bad ("{0} erreurs dans le log, dont {1} critiques (derniere : {2})" -f $errs.Count, $crit.Count, $crit[-1].Line.Trim()) }
    elseif ($errs.Count -gt 0) { Show-Warn ("{0} erreurs dans le log complet (derniere : {1})" -f $errs.Count, $errs[-1].Line.Trim()) }
    else { Show-Ok '0 erreur dans le log complet' }

    Write-Host ''
    Write-Host ("{0} dernieres lignes :" -f $Tail) -ForegroundColor Cyan
    foreach ($l in @(Get-Content -LiteralPath $LogPath -Tail $Tail)) {
        $color = 'Gray'
        if ($l -match '\| (ERROR|CRITICAL) ') { $color = 'Red' }
        elseif ($l -match '\| WARNING ') { $color = 'Yellow' }
        elseif ($l -match '\| VIVANT \|') { $color = 'Green' }
        Write-Host "  $l" -ForegroundColor $color
    }
}

# ---------------------------------------------------------------- bilan
Write-Host ''
if ($blocking.Count -eq 0) {
    Write-Host '=== BILAN : OK ===' -ForegroundColor Green
    exit 0
}
Write-Host '=== BILAN : POINTS BLOQUANTS ===' -ForegroundColor Red
foreach ($b in $blocking) { Write-Host "  - $b" -ForegroundColor Red }
exit 1
