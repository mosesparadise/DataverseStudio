# Only expose process roles and known synthetic window states. Never print command
# lines, window contents, automation endpoints or authentication material.
param([int]$RootId)
$ErrorActionPreference = 'Stop'
$children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$RootId"
$engine = @($children | Where-Object Name -eq 'Studio.Engine.exe')
$web = @($children | Where-Object Name -eq 'msedgewebview2.exe')
$ported = @($web | Where-Object { $_.CommandLine -match '--remote-debugging-port' })
Write-Output "engine=$($engine.Count) webview=$($web.Count) automationFlag=$($ported.Count)"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$proc = Get-Process -Id $RootId
if (-not $proc.MainWindowHandle) { Write-Output "no-window"; exit }
$window = [Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
$nodes = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
Write-Output "controls=$($nodes.Count)"
foreach ($node in $nodes) {
  if ($node.Current.Name -match '^(Explore sample data|Install the Microsoft Edge|Extract the|The desktop|Opening your|Trace Explorer did not|Check the|The Windows workspace|Dataverse Studio workspace|WebView2 stopped|OK)') {
    Write-Output $Matches[0]
  }
}
