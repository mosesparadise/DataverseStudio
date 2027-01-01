# Read and invoke controls inside the specific test window. No desktop-wide
# keystrokes, screenshots or log dumps. Only use the pinned fictional builds.
param([int]$RootId)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$proc = Get-Process -Id $RootId
$deadline = [datetime]::UtcNow.AddSeconds(25)
do {
    $proc.Refresh()
    if ($proc.HasExited) { throw 'The native host exited' }
    if ($proc.MainWindowHandle) { break }
    Start-Sleep -Milliseconds 125
} until ([datetime]::UtcNow -gt $deadline)
$window = [Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
function Get-Elements {
    $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
}
function Invoke-SampleControl([string]$pattern) {
    $limit = [datetime]::UtcNow.AddSeconds(15)
    do {
        foreach ($node in (Get-Elements)) {
            if ($node.Current.Name -notmatch $pattern -or !$node.Current.IsEnabled) { continue }
            $invocation = $null
            if ($node.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invocation)) {
                $invocation.Invoke()
                Write-Output "Pressed $pattern"
                Start-Sleep -Milliseconds 300
                return
            }
        }
        Start-Sleep -Milliseconds 200
    } until ([datetime]::UtcNow -gt $limit)
    throw "Missing action $pattern"
}
function Confirm-Sample([string[]]$patterns, [string]$absent = '') {
    $limit = [datetime]::UtcNow.AddSeconds(15)
    do {
        $text = ((Get-Elements | ForEach-Object { $_.Current.Name }) -join ' ') -replace '\s+', ' '
        $missing = @($patterns | Where-Object { $text -notmatch $_ })
        if (!$missing.Count -and (!$absent -or $text -notmatch $absent)) { return }
        Start-Sleep -Milliseconds 250
    } until ([datetime]::UtcNow -gt $limit)
    throw "Missing expected sample state $missing or failed exclusion $absent"
}
try {
    Invoke-SampleControl '^Explore sample data$'
    Invoke-SampleControl '^Connect to Sales UAT$'
    Invoke-SampleControl '^Trace Explorer$'
    Invoke-SampleControl '^Run sample trace$'
    Invoke-SampleControl 'Warehouse\.ValidateAllocation'
    $correlation = 'c87dd1f8-2da3-4a71-a276-da5d1151a640'
    Confirm-Sample @($correlation, '1 original match', '3 context rows', '3 request IDs', 'Depth 3', '225 ms')
    Invoke-SampleControl '^Trace messages$'
    Confirm-Sample @('Requested units = 8')
    Invoke-SampleControl '^Expand$'
    Invoke-SampleControl '^Exception$'
    Confirm-Sample @('0x80040265', '6 frames', 'CheckQuantity')
    Invoke-SampleControl '^Next frame$'
    Invoke-SampleControl '^Collapse$'
    Invoke-SampleControl '^Environments$'
    Invoke-SampleControl '^Connect to Service QA$'
    Invoke-SampleControl '^Trace Explorer$'
    Invoke-SampleControl '^Run sample trace$'
    Invoke-SampleControl 'Wingtip\.IssueTicket'
    Confirm-Sample @($correlation, '1 original match', '1 context rows', 'Wingtip') 'Warehouse\.ValidateAllocation'
    Invoke-SampleControl '^Disconnect$'
    Confirm-Sample @('Explore sample data')
    Write-Output 'T29 Windows UI Automation passed. Sales 4 / 3 / 225 ms. Exception 6 frames. Service 2.'
} catch {
    $nodes = @(Get-Elements)
    Write-Output "Accessible control count $($nodes.Count)"
    foreach ($node in $nodes) {
        if ($node.Current.Name -match '^(Explore sample data|Install the Microsoft Edge|Extract the|The desktop|Opening your|Trace Explorer did not|Check the|The Windows workspace|Dataverse Studio workspace|WebView2 stopped|OK|Starting Trace Explorer)') {
            Write-Output $Matches[0]
        }
    }
    throw
}
