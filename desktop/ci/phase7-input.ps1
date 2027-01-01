# The native keyboard probe only runs in a disposable Windows comparison job.
# Do not synthesize global keys on developer desktops.
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class StudioFocus {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
}
'@
function Select-ReaderDocument {
    # NativeControlHost can expose many aliases for the same Chromium
    # subtree. Only drive the document containing the verified sample entry.
    $type = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,
        [Windows.Automation.ControlType]::Document)
    $doc = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $type)
    if ($doc) {
        $entry = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Explore sample data')
        if ($doc.FindFirst([Windows.Automation.TreeScope]::Descendants, $entry)) {
            $script:window = $doc
        }
    }
}
function Get-ReaderControl([string]$label) {
    $entry = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $label)
    $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $entry)
}
function Test-ActiveShell {
    $env:GITHUB_ACTIONS -eq 'true' -and $env:STUDIO_TEST_RUNNER -eq 'github-hosted' -and
        !$shell.HasExited -and $shell.MainWindowHandle -ne [IntPtr]::Zero -and
        [StudioFocus]::GetForegroundWindow() -eq $shell.MainWindowHandle
}
# UI Automation focus can arrive after both the DOM change and the key-up.
# Require the expected focus to persist across two samples. Never resend a
# key or move focus to the expected result to make a failed action pass.
function Wait-ReaderFocus([string]$label) {
    $limit = [datetime]::UtcNow.AddSeconds(8)
    $stable = 0
    do {
        try {
            # Find the focused button within the verified document. Looking up
            # the first matching name can select a non-focused UIA alias.
            $focused = [Windows.Automation.PropertyCondition]::new(
                [Windows.Automation.AutomationElement]::HasKeyboardFocusProperty, $true)
            $target = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $focused)
            if ($target -and $target.Current.Name -ceq $label -and
                $target.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and
                $target.Current.HasKeyboardFocus -and (Test-ActiveShell)) {
                $stable++
                if ($stable -eq 2) { return }
            } else { $stable = 0 }
        } catch [Windows.Automation.ElementNotAvailableException] { $stable = 0 }
        Start-Sleep -Milliseconds 250
    } until ([datetime]::UtcNow -gt $limit)
    throw "Expected stable keyboard focus on $label"
}
function Send-ReaderKey([ValidateSet('{TAB}','{ESC}','^{ADD}')][string]$Key) {
    if (!(Test-ActiveShell)) { throw 'Keyboard input requires the foreground test window' }
    [System.Windows.Forms.SendKeys]::SendWait($Key)
    Start-Sleep -Milliseconds 200
}
function Set-ReaderZoom {
    if (!(Test-ActiveShell)) {
        if ($env:STUDIO_TEST_RUNNER -eq 'github-hosted') { throw 'No foreground for zoom input' }
        Write-Host 'T32 native zoom unverified. No interactive foreground.'
        return $false
    }
    # Keep focus on the visible reader instead of an offscreen inspector in
    # a long results page. The native host and WebView resize asynchronously.
    Invoke-SampleControl '^Expand$' | Out-Null
    Wait-ReaderFocus 'Collapse'
    # detail.css holds the search field at 32 CSS pixels at every breakpoint.
    # Dialog header buttons shrink from 35 to 30 CSS pixels on shorter screens.
    $before = (Get-ReaderControl 'Find in text').Current.BoundingRectangle.Height
    if ([Math]::Abs(32 - $before) -gt 2) { throw 'Expected the unscaled reader search field at 96 DPI' }
    foreach ($i in 1..10) {
        Send-ReaderKey '^{ADD}'
        Start-Sleep -Milliseconds 200
    }
    $deadline = [datetime]::UtcNow.AddSeconds(12)
    $stable = 0
    do {
        Start-Sleep -Milliseconds 300
        $after = (Get-ReaderControl 'Find in text').Current.BoundingRectangle.Height
        if ([Math]::Abs(2 * $before - $after) -le 2) { $stable++ } else { $stable = 0 }
    } until ($stable -eq 2 -or [datetime]::UtcNow -gt $deadline)
    Write-Host "T32 $Edition reader search field pixels $before to $after"
    if ($stable -lt 2) { throw 'Native zoom control did not double in height' }
    Invoke-SampleControl '^Collapse$' | Out-Null
    Wait-ReaderFocus 'Expand'
    return $true
}
function Test-NativeReader([int]$scale) {
    Invoke-SampleControl '^Trace messages$'
    Confirm-Sample @('Requested units = 8')
    Invoke-SampleControl '^Expand$'
    if (Test-ActiveShell) {
        Wait-ReaderFocus 'Collapse'
        Send-ReaderKey '{TAB}'
        Wait-ReaderFocus 'Hide details'
    } elseif ($env:STUDIO_TEST_RUNNER -eq 'github-hosted') { throw 'No foreground for Tab' }
    Invoke-SampleControl '^Exception$'
    Confirm-Sample @('0x80040265', '6 frames', 'CheckQuantity')
    $search = Get-ReaderControl 'Find in text'
    $search.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('CheckQuantity')
    Confirm-Sample @('1 of 1')
    Invoke-SampleControl '^Next frame$'
    Invoke-SampleControl '^Bottom$'
    Invoke-SampleControl '^Top$'
    if (Test-ActiveShell) {
        (Get-ReaderControl 'Top').SetFocus()
        Wait-ReaderFocus 'Top'
        Send-ReaderKey '{ESC}'
        Confirm-Sample @('Expand') 'Collapse'
        Wait-ReaderFocus 'Expand'
        Write-Host "T32 $Edition $scale percent native Tab and Escape passed"
    } else {
        if ($env:STUDIO_TEST_RUNNER -eq 'github-hosted') { throw 'No foreground for Escape' }
        Invoke-SampleControl '^Collapse$'
        Write-Host "T32 $Edition $scale percent native keyboard unverified. No interactive foreground."
    }
    Write-Host "T32 $Edition $scale percent native expansion and search passed, invoked Next frame, Bottom and Top"
}
