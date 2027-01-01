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
function Send-ReaderKey([ValidateSet('{TAB}','{ESC}','^{ADD}')][string]$Key) {
    if (!(Test-ActiveShell)) { throw 'Keyboard input requires the foreground test window' }
    [System.Windows.Forms.SendKeys]::SendWait($Key)
    Start-Sleep -Milliseconds 200
}
function Set-ReaderZoom {
    $before = (Get-ReaderControl 'Trace messages').Current.BoundingRectangle.Height
    if ($Edition -eq 'avalonia') {
        $top = [Windows.Automation.AutomationElement]::FromHandle($shell.MainWindowHandle)
        $zoom = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, 'Zoom in')
        $button = $top.FindFirst([Windows.Automation.TreeScope]::Descendants, $zoom)
        if (!$button) { Write-Host 'T32 native zoom unverified. No toolbar in accessibility tree.'; return $false }
        $click = $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
        foreach ($i in 1..10) { $click.Invoke(); Start-Sleep -Milliseconds 150 }
    } elseif (Test-ActiveShell) {
        (Get-ReaderControl 'Trace messages').SetFocus()
        foreach ($i in 1..10) { Send-ReaderKey '^{ADD}' }
    } else {
        Write-Host 'T32 native zoom unverified. No interactive foreground.'
        return $false
    }
    Start-Sleep -Milliseconds 500
    $after = (Get-ReaderControl 'Trace messages').Current.BoundingRectangle.Height
    Write-Host "T32 $Edition trace button pixels $before to $after"
    if ($before -gt 0 -and [Math]::Abs(2 * $before - $after) -le 2) { return $true }
    Write-Host 'T32 native zoom unverified. Control did not double in height.'
    return $false
}
function Test-NativeReader([int]$scale) {
    Invoke-SampleControl '^Trace messages$'
    Confirm-Sample @('Requested units = 8')
    Invoke-SampleControl '^Expand$'
    Invoke-SampleControl '^Exception$'
    Confirm-Sample @('0x80040265', '6 frames', 'CheckQuantity')
    $search = Get-ReaderControl 'Find in text'
    $search.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('CheckQuantity')
    Confirm-Sample @('1 of 1')
    Invoke-SampleControl '^Next frame$'
    Invoke-SampleControl '^Bottom$'
    Invoke-SampleControl '^Top$'
    if (Test-ActiveShell) {
        (Get-ReaderControl 'Collapse').SetFocus()
        Start-Sleep -Milliseconds 200
        Send-ReaderKey '{TAB}'
        if (!(Get-ReaderControl 'Hide details').Current.HasKeyboardFocus) { throw 'Unexpected reader Tab order' }
        Send-ReaderKey '{ESC}'
        Confirm-Sample @('Expand') 'Collapse'
        if (!(Get-ReaderControl 'Expand').Current.HasKeyboardFocus) { throw 'Reader did not return focus' }
        Write-Host "T32 $Edition $scale percent native Tab and Escape passed"
    } else {
        Invoke-SampleControl '^Collapse$'
        Write-Host "T32 $Edition $scale percent native keyboard unverified. No interactive foreground."
    }
    Write-Host "T32 $Edition $scale percent native expansion, search and navigation passed"
}
