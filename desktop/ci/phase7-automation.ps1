Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class StudioChildWindows {
    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr handle);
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
function Get-Elements {
    # Get a coherent snapshot in one call instead of racing a rerender on
    # every property read across the UI Automation process boundary.
    $cache = [Windows.Automation.CacheRequest]::new()
    $cache.Add([Windows.Automation.AutomationElement]::NameProperty)
    $cache.Add([Windows.Automation.AutomationElement]::IsEnabledProperty)
    $scope = $cache.Activate()
    try {
        $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    } finally { $scope.Dispose() }
}
# Avalonia can expose the embedded WebView as a separate child HWND.
# Limit fallback discovery to descendants of the one process window.

function Wait-SampleWindow([System.Diagnostics.Process]$proc) {
    $limit = [datetime]::UtcNow.AddSeconds(40)
    $entry = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Explore sample data')
    do {
        $proc.Refresh()
        if ($proc.HasExited) { throw 'The native host exited' }
        if ($proc.MainWindowHandle -ne [IntPtr]::Zero) {
            foreach ($handle in (@($proc.MainWindowHandle) + [StudioChildWindows]::Chrome($proc.MainWindowHandle))) {
                try {
                    $script:window = [Windows.Automation.AutomationElement]::FromHandle($handle)
                    $button = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $entry)
                    if ($button -and $button.Current.IsEnabled -and !$button.Current.IsOffscreen) { return }
                } catch [Windows.Automation.ElementNotAvailableException] { continue }
            }
        }
        Start-Sleep -Milliseconds 100
    } until ([datetime]::UtcNow -gt $limit)
    throw 'No usable sample entry in native window'
}
function Invoke-SampleControl([string]$pattern) {
    $limit = [datetime]::UtcNow.AddSeconds(15)
    do {
        try {
            foreach ($node in (Get-Elements)) {
                if ($node.Cached.Name -notmatch $pattern -or !$node.Cached.IsEnabled) { continue }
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
        } catch [Windows.Automation.ElementNotAvailableException], [Windows.Automation.ElementNotEnabledException] {
            # A paged result may be replaced while UIA is activating it.
            # Reacquire from the same window within the original deadline.
        }
        Start-Sleep -Milliseconds 200
    } until ([datetime]::UtcNow -gt $limit)
    throw "Missing action $pattern"
}
function Confirm-Sample([string[]]$patterns, [string]$absent = '') {
    $limit = [datetime]::UtcNow.AddSeconds(15)
    do {
        $text = ((Get-Elements | ForEach-Object { $_.Cached.Name }) -join ' ') -replace '\s+', ' '
        $missing = @($patterns | Where-Object { $text -notmatch $_ })
        if (!$missing.Count -and (!$absent -or $text -notmatch $absent)) { return }
        Start-Sleep -Milliseconds 250
    } until ([datetime]::UtcNow -gt $limit)
    throw "Missing expected sample state $missing or failed exclusion $absent"
}
