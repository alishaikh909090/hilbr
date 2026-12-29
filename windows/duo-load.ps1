# 100,000 payments on the chain of two laptops, slowly: about 1,000 each minute (started by duo-load.bat). duo-chain.bat has to run, and the friend's side.
# Enter stops it after the round it is in. Start it again to go on: what is done is counted in duo-chain\load-done.txt. Log: logs\duo-load.log
# Each payment is about 5.4 KB on the disk of each of the four nodes, and it has to go through the internet of both laptops.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path $Root 'logs\duo-load.log'
. (Join-Path $Root 'duo-common.ps1')
trap { Say ("SCRIPT ERROR: " + $_.Exception.Message + " (line " + $_.InvocationInfo.ScriptLineNumber + ")"); exit 1 }
KeepAwake
# (Q in duo-common.ps1 writes $script:Out, so nothing else here may have that name)
$Total = 100000; $Round = 1024; $Every = 60
$Exe = BuildQchain
$D = Join-Path $Root 'duo-chain'
$Net = Join-Path $D 'net'
$DoneFile = Join-Path $D 'load-done.txt'
$OutFile = Join-Path $D 'out\load.txt'
if ((Height 8720) -lt 1) { throw 'the chain does not run: open duo-chain.bat first' }
$done = 0; if (Test-Path $DoneFile) { $done = [int](Get-Content $DoneFile) }
Say "start: $done of $Total are done, block $(Height 8720). Press Enter to stop after a round."
$bad = 0; $stop = $false
while ($done -lt $Total -and -not $stop) {
    $begin = Get-Date
    $free = (Get-PSDrive ($Root.Substring(0, 1))).Free / 1GB
    if ($free -lt 5) { Say "less than 5 GB are free on the disk, stopping"; break }
    $null = Q $Exe "loadtest --dir `"$Net`" --node 127.0.0.1:9720 --from bob --txs $Round" $OutFile
    if ($script:Out -match 'FINALIZED (\d+)/(\d+) in ([^ ]+)' -and $Matches[1] -eq $Matches[2]) {
        $done += [int]$Matches[1]; $done | Set-Content -Encoding ascii $DoneFile; $bad = 0
        Say "$done of ${Total}: all final, this round $($Matches[1]) in $($Matches[3]), block $(Height 8720)"
    } else {
        $bad++
        Say "a round did not become final ($bad): $(@($script:Out -split "`n" | Where-Object { $_ })[-1])"
        if ($bad -ge 10) { Say 'ten rounds in a row, stopping'; break }
    }
    while (((Get-Date) - $begin).TotalSeconds -lt $Every -or $bad -and ((Get-Date) - $begin).TotalSeconds -lt 120) {
        if ([Console]::KeyAvailable) { if ([Console]::ReadKey($true).Key -eq 'Enter') { $stop = $true; break } }
        Start-Sleep -Milliseconds 500
    }
}
if ($done -ge $Total) { Say "DUO LOAD: ALL $done PAYMENTS FINAL, block $(Height 8720)" } else { Say "stopped at $done of $Total. Start duo-load.bat again to go on." }
