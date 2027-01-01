# Disposable Windows test device only. Never force-stop a tree or a process by name.
param([Parameter(Mandatory)][string]$Folder)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/phase7-automation.ps1"
Add-Type -AssemblyName System.Windows.Forms
$set = Get-Content -Raw "$Folder/matched.json" | ConvertFrom-Json
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$edge = Get-Item "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe" |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
$device = [ordered]@{
    os = (Get-CimInstance Win32_OperatingSystem).Version
    cores = [Environment]::ProcessorCount
    width = $screen.Width
    height = $screen.Height
    dpi = 0
    webview = $edge.VersionInfo.ProductVersion
}
function Get-StudioTree([int]$RootId) {
    # Take only the PID relationships of this application. Never collect command lines.
    $tree = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name |
        Where-Object { $_.Name -in 'Studio.Engine.exe','DataverseStudio.exe','msedgewebview2.exe' })
    $ids = @($RootId)
    do {
        $count = $ids.Count
        foreach ($node in $tree) {
            if ($node.ParentProcessId -in $ids -and $node.ProcessId -notin $ids) {
                $ids += $node.ProcessId
            }
        }
    } until ($ids.Count -eq $count)
    foreach ($id in $ids) {
        $p = [System.Diagnostics.Process]::GetProcessById($id)
        $null = $p.Handle
        $p
    }
}
Add-Type -AssemblyName System.Net.Http
# Only address the loopback listener belonging to our own tracked test engine.
function Test-PrivateListener($tree) {
    $engine = @($tree | Where-Object { $_.ProcessName -eq 'Studio.Engine' })
    if ($engine.Count -ne 1) { throw 'Expected one engine' }
    $listener = @(Get-NetTCPConnection -State Listen -OwningProcess $engine[0].Id)
    if ($listener.Count -ne 1 -or $listener[0].LocalAddress -ne '127.0.0.1') {
        throw 'Expected a private loopback listener'
    }
    $port = $listener[0].LocalPort
    $handler = [System.Net.Http.HttpClientHandler]::new()
    $handler.UseProxy = $false
    $handler.AllowAutoRedirect = $false
    $client = [System.Net.Http.HttpClient]::new($handler)
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(4)
        $response = $client.GetAsync("http://127.0.0.1:$port/api/v1/session").GetAwaiter().GetResult()
        if ([int]$response.StatusCode -ne 403 -or $response.Content.ReadAsByteArrayAsync().Result.Length) {
            throw 'Untrusted local client did not receive an empty denial'
        }
        $port
    } finally { $client.Dispose() }
}
function Confirm-ListenerClosed([int]$port) {
    $socket = [System.Net.Sockets.TcpClient]::new()
    try {
        $socket.Connect([System.Net.IPAddress]::Loopback, $port)
        throw 'Listener still reachable after shell exit'
    } catch [System.Net.Sockets.SocketException] {
        if ($_.Exception.SocketErrorCode -ne [System.Net.Sockets.SocketError]::ConnectionRefused) { throw }
    } finally { $socket.Dispose() }
}
function Measure-Studio([string]$edition, [int]$attempt) {
    $path = $set.apps.$edition
    $arguments = @{FilePath = $path; WorkingDirectory = (Split-Path $path); PassThru = $true}
    if ($edition -eq 'electron') { $arguments.ArgumentList = '--force-renderer-accessibility' }
    $close = if ($attempt -eq 4) { 'forced' } else { 'normal' }
    Write-Host "Launching $edition $attempt $close"
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $shell = Start-Process @arguments
    try {
        Wait-SampleWindow $shell
        $ready = $timer.ElapsedMilliseconds
        $dpi = [StudioChildWindows]::GetDpiForWindow($shell.MainWindowHandle)
        if ($device.dpi -and $device.dpi -ne $dpi) { throw 'Window DPI changed' }
        $device.dpi = $dpi
        Invoke-SampleControl '^Explore sample data$' | Out-Null
        Confirm-Sample @('Connect to Sales UAT')
        Start-Sleep -Milliseconds 1000
        $tree = @(Get-StudioTree $shell.Id)
        $before = @{}
        foreach ($p in $tree) { $before[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds }
        $timer.Restart()
        Start-Sleep -Milliseconds 1500
        while ($timer.ElapsedMilliseconds -lt 1500) { Start-Sleep -Milliseconds 10 }
        $idle = $timer.ElapsedMilliseconds
        $inventory = foreach ($p in $tree) {
            $p.Refresh()
            $role = if ($p.Id -eq $shell.Id) { 'shell' }
                    elseif ($p.ProcessName -eq 'Studio.Engine') { 'engine' }
                    else { 'renderer' }
            [ordered]@{
                role = $role
                name = $p.ProcessName
                workingSetBytes = $p.WorkingSet64
                cpuMs = $p.TotalProcessorTime.TotalMilliseconds - $before[$p.Id]
            }
        }
        $current = @(Get-StudioTree $shell.Id)
        if (Compare-Object $current.Id $tree.Id) { throw 'Process inventory changed during idle sample' }
        $childFilter = ($tree | ForEach-Object { "ParentProcessId=$($_.Id)" }) -join ' OR '
        $renderer = Get-CimInstance Win32_Process -Property ProcessId -Filter "($childFilter) AND CommandLine LIKE '%--type=renderer%'"
        if (!($renderer.ProcessId | Where-Object { $_ -in $tree.Id })) { throw 'No Chromium renderer' }
        if ($attempt -ge 3) { $port = Test-PrivateListener $tree }
        $timer.Restart()
        if ($close -eq 'forced') { $shell.Kill() }
        elseif (!$shell.CloseMainWindow()) { throw 'Normal close refused' }
        foreach ($p in $tree) {
            $remaining = [Math]::Max(0, [int](15000 - $timer.ElapsedMilliseconds))
            if (!$p.WaitForExit($remaining)) { throw "Shutdown timeout for $edition $($p.ProcessName)" }
        }
        $elapsed = $timer.ElapsedMilliseconds
        $left = @($tree | Where-Object { !$_.HasExited })
        if ($left.Count) { throw "Processes still running after $close close of $edition $($left.ProcessName)" }
        Start-Sleep -Milliseconds 400
        $late = Get-CimInstance Win32_Process -Property Name -Filter "($childFilter)" |
            Where-Object { $_.Name -in 'Studio.Engine.exe','DataverseStudio.exe','msedgewebview2.exe' }
        if ($late) { throw 'Unexpected late application process' }
        if ($attempt -ge 3) {
            Confirm-ListenerClosed $port
            Write-Host "T31 $edition $close private listener denied unrelated client and closed"
        }
        if ($close -eq 'normal' -and $shell.ExitCode -ne 0) { throw 'Abnormal exit' }
        [ordered]@{
            host = $edition
            attempt = $attempt
            close = $close
            readyMs = $ready
            shutdownMs = $elapsed
            idleMs = $idle
            survivors = $left.Count
            processes = @($inventory)
        }
    } finally {
        if (!$shell.HasExited) { $shell.Kill() }
    }
}
$editions = 'wpf','electron','avalonia'
$samples = foreach ($attempt in 1..4) {
    # Rotate first position across the three normal rounds.
    foreach ($offset in 0..2) {
        $result = Measure-Studio $editions[(($attempt - 1 + $offset) % 3)] $attempt
        Write-Host ('T30 sample ' + ($result | ConvertTo-Json -Depth 5 -Compress))
        $result
    }
}
Write-Host ('T30 device ' + ($device | ConvertTo-Json -Compress))
[ordered]@{device=$device; revision=$set.revision; run=$set.run; samples=$samples} |
    ConvertTo-Json -Depth 6 | Set-Content -Encoding UTF8 "$Folder/lifecycle.json"
