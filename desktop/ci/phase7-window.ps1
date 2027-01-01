# Read and invoke controls inside the specific test window. No desktop-wide
# keystrokes, screenshots or log dumps. Only use the pinned fictional builds.
param([int]$RootId)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/phase7-automation.ps1"
Wait-SampleWindow (Get-Process -Id $RootId)
try {
    Invoke-SampleControl '^Explore sample data$'
    Invoke-SampleControl '^Connect to Sales UAT$'
    Confirm-Sample @('Change account for Sales UAT')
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
    # Navigation belongs to the newly committed session, never the previous scope.
    Confirm-Sample @('Change account for Service QA') 'Change account for Sales UAT'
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
