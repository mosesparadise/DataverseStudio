# Prepare Evergreen only for the packaged Windows rehearsal, as in phase7.yml.
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or $env:GITHUB_ACTIONS -ne 'true' -or $env:STUDIO_TEST_RUNNER -ne 'github-hosted') {
    throw 'WebView2 setup requires GitHub-hosted Windows CI'
}
$edge = "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe"
if (!(Test-Path $edge)) {
    $setup = Join-Path $env:RUNNER_TEMP 'phase8-webview.exe'
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $setup
    $sig = Get-AuthenticodeSignature $setup
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation,') {
        throw 'WebView2 bootstrapper signature check failed'
    }
    $installer = Start-Process $setup -ArgumentList '/silent','/install' -Wait -PassThru
    if ($installer.ExitCode -ne 0) { throw 'WebView2 installation failed' }
}
if (!(Test-Path $edge)) { throw 'WebView2 runtime missing' }
(Get-Item $edge).VersionInfo.ProductVersion
