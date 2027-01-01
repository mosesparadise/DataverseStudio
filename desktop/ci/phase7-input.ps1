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
            $target = Get-ReaderControl $label
            if ($target -and $target.Current.HasKeyboardFocus -and (Test-ActiveShell)) {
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
    $before = (Get-ReaderControl 'Trace messages').Current.BoundingRectangle.Height
    if (Test-ActiveShell) {
        (Get-ReaderControl 'Trace messages').SetFocus()
        Wait-ReaderFocus 'Trace messages'
        foreach ($i in 1..10) { Send-ReaderKey '^{ADD}' }
    } else {
        if ($env:STUDIO_TEST_RUNNER -eq 'github-hosted') { throw 'No foreground for zoom input' }
        Write-Host 'T32 native zoom unverified. No interactive foreground.'
        return $false
    }
    Start-Sleep -Milliseconds 500
    $after = (Get-ReaderControl 'Trace messages').Current.BoundingRectangle.Height
    Write-Host "T32 $Edition trace button pixels $before to $after"
    if ($before -gt 0 -and [Math]::Abs(2 * $before - $after) -le 2) { return $true }
    throw 'Native zoom control did not double in height'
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
