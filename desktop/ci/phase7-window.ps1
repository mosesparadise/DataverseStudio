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
    if ($proc.MainWindowHandle -ne [IntPtr]::Zero) { break }
    Start-Sleep -Milliseconds 125
} until ([datetime]::UtcNow -gt $deadline)
$window = [Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
function Get-Elements {
    $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
}
# Avalonia can expose the embedded WebView as a separate child HWND.
# Limit fallback discovery to descendants of the one process window.
function Find-SampleWindow {
    if ((Get-Elements | Where-Object { $_.Current.Name -eq 'Explore sample data' })) { return }
    Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class StudioChildWindows {
    delegate bool Callback(IntPtr handle, IntPtr context);
    [DllImport("user32.dll")]
    static extern bool EnumChildWindows(IntPtr parent, Callback callback, IntPtr context);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetClassName(IntPtr hwnd, StringBuilder name, int length);
    public static IntPtr[] Chrome(IntPtr parent) {
        var handles = new List<IntPtr>();
        EnumChildWindows(parent, (handle, context) => {
            var name = new StringBuilder(128);
            GetClassName(handle, name, name.Capacity);
            if (name.ToString().StartsWith("Chrome_")) handles.Add(handle);
            return true;
        }, IntPtr.Zero);
        return handles.ToArray();
    }
}
'@
    $main = $script:window
    $limit = [datetime]::UtcNow.AddSeconds(25)
    do {
        foreach ($handle in (@($proc.MainWindowHandle) + [StudioChildWindows]::Chrome($proc.MainWindowHandle))) {
            try {
                $script:window = [Windows.Automation.AutomationElement]::FromHandle($handle)
                if ((Get-Elements | Where-Object { $_.Current.Name -eq 'Explore sample data' })) { return }
            } catch [Windows.Automation.ElementNotAvailableException] { continue }
        }
        Start-Sleep -Milliseconds 250
    } until ([datetime]::UtcNow -gt $limit)
    $script:window = $main
    throw 'No sample entry in native window'
}
function Invoke-SampleControl([string]$pattern) {
    $limit = [datetime]::UtcNow.AddSeconds(15)
    do {
        foreach ($node in (Get-Elements)) {
            if ($node.Current.Name -notmatch $pattern -or !$node.Current.IsEnabled) { continue }
            $invocation = $null
            if ($node.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invocation)) {
                $invocation.Invoke()
            } elseif ($node.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$invocation)) {
                # aria-pressed is exposed as a UIA toggle, including result rows.
                $invocation.Toggle()
            } elseif ($node.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$invocation)) {
                $invocation.Select()
            } else { continue }
            Write-Output "Pressed $pattern"
            Start-Sleep -Milliseconds 350
            return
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
    Find-SampleWindow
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
    Confirm-Sample @($correlation, '1 original match', '1 context row', 'Wingtip') 'Warehouse\.ValidateAllocation'
    Invoke-SampleControl '^Disconnect$'
    Confirm-Sample @('Explore sample data')
    Write-Output 'T29 Windows UI Automation passed. Sales 4 / 3 / 225 ms. Exception 6 frames. Service 2.'
} catch {
    $nodes = @(Get-Elements)
    Write-Output "Accessible control count $($nodes.Count)"
    foreach ($node in $nodes) {
        if ($node.Current.Name -match '(Warehouse|Wingtip|Trace messages|Exception|No matching|No results|Trace results|An error|Unknown|Request failed|Search failed|request IDs|original match|context row|225 ms|Depth 3|Sample data|Next frame|Trace Explorer|Collapse|Expand|Environments|frames|CheckQuantity)') {
            Write-Output "$($Matches[0]) $($node.Current.ControlType.ProgrammaticName)"
        }
        if ($node.Current.Name -match '^(Explore sample data|Install the Microsoft Edge|Extract the|The desktop|Opening your|Trace Explorer did not|Check the|The Windows workspace|Dataverse Studio workspace|WebView2 stopped|OK|Starting Trace Explorer)') {
            Write-Output $Matches[0]
        }
    }
    throw
}
