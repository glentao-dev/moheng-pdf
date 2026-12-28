# 墨衡 PDF 6.4 · 可复现构建脚本（Windows PowerShell 5.1 / PowerShell 7 均可）
[CmdletBinding()]
param(
    [string]$RuntimeSource = '',
    [string]$ToolsSource = '',
    [switch]$SkipSign,
    [switch]$SkipZip
)
$ErrorActionPreference = 'Stop'
$v5 = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $v5
$v4Root = Join-Path $projectRoot 'release-v4\墨衡PDF4.0.0'
$releaseRoot = Join-Path $projectRoot 'release-v6.4'
$stage = Join-Path $releaseRoot '墨衡PDF6.4.0'
$buildDir = Join-Path $v5 '.build'
$compileDir = Join-Path $buildDir 'compile'
$cacheDir = Join-Path $v5 '.cache'
$sdkRoot = Join-Path $cacheDir 'webview2'
$libDir = Join-Path $v5 'desktop\lib'
$webView2Version = '1.0.3595.56'
$zipName = 'MohengPDF-6.4.0-Windows-x64.zip'
$zipPath = Join-Path $releaseRoot $zipName
$startedAt = Get-Date

foreach ($dir in @($buildDir, $compileDir, $libDir, $releaseRoot)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

function Invoke-RobocopyTree {
    param([string]$Source, [string]$Destination, [string[]]$ExcludeDirs = @(), [int]$Threads = 8)
    if (-not (Test-Path -LiteralPath $Source)) { throw "复制源不存在：$Source" }
    $roboArgs = @($Source, $Destination, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', "/MT:$Threads")
    if ($ExcludeDirs.Count -gt 0) { $roboArgs += '/XD'; $roboArgs += $ExcludeDirs }
    & robocopy.exe @roboArgs | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy 失败（exit $LASTEXITCODE）：$Source → $Destination" }
}

# 1. WebView2 SDK（优先复用缓存，离线也可重建）
$sdkCore = Join-Path $sdkRoot 'lib\net462\Microsoft.Web.WebView2.Core.dll'
$sdkWin = Join-Path $sdkRoot 'lib\net462\Microsoft.Web.WebView2.WinForms.dll'
$sdkLoader = Join-Path $sdkRoot 'runtimes\win-x64\native\WebView2Loader.dll'
if (-not ((Test-Path -LiteralPath $sdkCore) -and (Test-Path -LiteralPath $sdkWin) -and (Test-Path -LiteralPath $sdkLoader))) {
    New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
    $nupkg = Join-Path $cacheDir 'webview2.nupkg'
    $zip = Join-Path $cacheDir 'webview2.zip'
    Write-Host "[1/7] 下载 Microsoft.Web.WebView2 $webView2Version …"
    Invoke-WebRequest -Uri "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/$webView2Version" -OutFile $nupkg -TimeoutSec 90
    Copy-Item -LiteralPath $nupkg -Destination $zip -Force
    Expand-Archive -LiteralPath $zip -DestinationPath $sdkRoot -Force
}
Copy-Item -LiteralPath $sdkCore, $sdkWin, $sdkLoader -Destination $libDir -Force

# 2. 编译独立原生宿主
Write-Host '[2/7] 编译 NativeHost.cs（.NET Framework csc / x64）…'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw "找不到系统 C# 编译器：$csc" }
$exeOut = Join-Path $compileDir '墨衡PDF.exe'
$cscArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
    ('/win32icon:' + (Join-Path $v5 'desktop\app.ico')),
    ('/win32manifest:' + (Join-Path $v5 'desktop\app.manifest')),
    ('/out:' + $exeOut),
    '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
    ('/r:' + (Join-Path $libDir 'Microsoft.Web.WebView2.Core.dll')),
    ('/r:' + (Join-Path $libDir 'Microsoft.Web.WebView2.WinForms.dll')),
    (Join-Path $v5 'desktop\NativeHost.cs')
)
$compileLog = Join-Path $buildDir 'compile.log'
$compileOut = & $csc @cscArgs 2>&1
$compileOut | Set-Content -LiteralPath $compileLog -Encoding UTF8
if ($LASTEXITCODE -ne 0) { $compileOut | ForEach-Object { Write-Host $_ }; throw "C# 编译失败，详见 $compileLog" }
$versionInfo = [Diagnostics.FileVersionInfo]::GetVersionInfo($exeOut)

# 3. 全新组装发行目录
Write-Host '[3/7] 组装 app 与便携文档引擎 …'
if (Test-Path -LiteralPath $stage) {
    $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
    $resolvedRelease = (Resolve-Path -LiteralPath $releaseRoot).Path
    if (-not $resolvedStage.StartsWith($resolvedRelease + '\', [StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedStage) -ne '墨衡PDF6.4.0') {
        throw "拒绝清理非预期发行路径：$resolvedStage"
    }
    Remove-Item -LiteralPath $resolvedStage -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $stage, (Join-Path $stage 'app') | Out-Null
Copy-Item -LiteralPath $exeOut, (Join-Path $libDir 'Microsoft.Web.WebView2.Core.dll'), (Join-Path $libDir 'Microsoft.Web.WebView2.WinForms.dll'), (Join-Path $libDir 'WebView2Loader.dll') -Destination $stage -Force
Invoke-RobocopyTree -Source (Join-Path $v5 'ui') -Destination (Join-Path $stage 'app\ui') -Threads 4
Invoke-RobocopyTree -Source (Join-Path $v5 'backend') -Destination (Join-Path $stage 'app\backend') -ExcludeDirs @('__pycache__') -Threads 4
Invoke-RobocopyTree -Source (Join-Path $v5 'engine') -Destination (Join-Path $stage 'app\engine') -ExcludeDirs @('__pycache__') -Threads 4
if (Test-Path -LiteralPath (Join-Path $v5 'extensions')) { Invoke-RobocopyTree -Source (Join-Path $v5 'extensions') -Destination (Join-Path $stage 'app\extensions') -Threads 4 }
Invoke-RobocopyTree -Source (Join-Path $v5 'samples') -Destination (Join-Path $stage 'app\samples') -Threads 4
Invoke-RobocopyTree -Source (Join-Path $v5 'samples') -Destination (Join-Path $stage 'samples') -Threads 4
if (-not $RuntimeSource) { $RuntimeSource = Join-Path $v4Root 'app\runtime' }
if (-not (Test-Path -LiteralPath (Join-Path $RuntimeSource 'python\python.exe'))) { throw "未找到便携 Python 运行时：$RuntimeSource（可用 -RuntimeSource 指定）" }
Invoke-RobocopyTree -Source $RuntimeSource -Destination (Join-Path $stage 'app\runtime') -Threads 8
$vendorSource = Join-Path $v4Root 'app\vendor'
if (Test-Path -LiteralPath $vendorSource) { Invoke-RobocopyTree -Source $vendorSource -Destination (Join-Path $stage 'app\vendor') -Threads 4 }
if (Test-Path -LiteralPath (Join-Path $v5 'vendor\libredwg')) { Invoke-RobocopyTree -Source (Join-Path $v5 'vendor\libredwg') -Destination (Join-Path $stage 'app\vendor\libredwg') -Threads 4 }
if (Test-Path -LiteralPath (Join-Path $v5 'vendor\libredwg-write')) { Invoke-RobocopyTree -Source (Join-Path $v5 'vendor\libredwg-write') -Destination (Join-Path $stage 'app\vendor\libredwg-write') -Threads 4 }
Copy-Item -LiteralPath (Join-Path $v5 'README.md'), (Join-Path $v5 'LICENSE'), (Join-Path $v5 'THIRD_PARTY_NOTICES.md') -Destination $stage -Force
if (Test-Path -LiteralPath (Join-Path $v4Root 'MohengPDF-CodeSigning.cer')) { Copy-Item -LiteralPath (Join-Path $v4Root 'MohengPDF-CodeSigning.cer') -Destination $stage -Force }
if (Test-Path -LiteralPath (Join-Path $v5 'docs')) { Invoke-RobocopyTree -Source (Join-Path $v5 'docs') -Destination (Join-Path $stage 'docs') -Threads 4 }
if (Test-Path -LiteralPath (Join-Path $v4Root 'licenses')) { Invoke-RobocopyTree -Source (Join-Path $v4Root 'licenses') -Destination (Join-Path $stage 'licenses') -Threads 4 }
if (Test-Path -LiteralPath (Join-Path $v5 'licenses')) { Invoke-RobocopyTree -Source (Join-Path $v5 'licenses') -Destination (Join-Path $stage 'licenses') -Threads 4 }

# 3b. 可选随包工具：Ghostscript（PDF/A、有损压缩）与 Tesseract（本地 OCR）
if (-not $ToolsSource) { $ToolsSource = $env:MOHPDF_TOOLS_SOURCE }
$bundledGs = ''
$bundledTess = ''
if ($ToolsSource -and (Test-Path -LiteralPath $ToolsSource)) {
    $toolsStage = Join-Path $stage 'app\vendor\tools'
    $gsSrc = Join-Path $ToolsSource 'gs'
    $tessSrc = Join-Path $ToolsSource 'tesseract'
    if (Test-Path -LiteralPath (Join-Path $gsSrc 'bin\gswin64c.exe')) {
        $gsDst = Join-Path $toolsStage 'gs'
        foreach ($sub in @('bin', 'lib', 'Resource', 'iccprofiles')) {
            $from = Join-Path $gsSrc $sub
            if (Test-Path -LiteralPath $from) { Invoke-RobocopyTree -Source $from -Destination (Join-Path $gsDst $sub) -Threads 4 }
        }
        if (Test-Path -LiteralPath (Join-Path $gsSrc 'doc\COPYING')) {
            New-Item -ItemType Directory -Force -Path (Join-Path $gsDst 'doc') | Out-Null
            Copy-Item -LiteralPath (Join-Path $gsSrc 'doc\COPYING') -Destination (Join-Path $gsDst 'doc\COPYING') -Force
            New-Item -ItemType Directory -Force -Path (Join-Path $stage 'licenses') | Out-Null
            Copy-Item -LiteralPath (Join-Path $gsSrc 'doc\COPYING') -Destination (Join-Path $stage 'licenses\Ghostscript-COPYING.txt') -Force
        }
        $bundledGs = (Get-ChildItem -LiteralPath $gsDst -Recurse -File | Measure-Object Length -Sum).Sum
    }
    if (Test-Path -LiteralPath (Join-Path $tessSrc 'tesseract.exe')) {
        $tessDst = Join-Path $toolsStage 'tesseract'
        $tessDataDst = Join-Path $tessDst 'tessdata'
        New-Item -ItemType Directory -Force -Path $tessDataDst | Out-Null
        Copy-Item -LiteralPath (Join-Path $tessSrc 'tesseract.exe') -Destination (Join-Path $tessDst 'tesseract.exe') -Force
        Get-ChildItem -LiteralPath $tessSrc -File -Filter '*.dll' | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $tessDst $_.Name) -Force }
        Get-ChildItem -LiteralPath (Join-Path $tessSrc 'tessdata') -File -Filter '*.traineddata' | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $tessDataDst $_.Name) -Force }
        foreach ($sub in @('configs', 'tessconfigs')) {
            $from = Join-Path $tessSrc ('tessdata\' + $sub)
            if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination (Join-Path $tessDataDst $sub) -Recurse -Force }
        }
        $bundledTess = (Get-ChildItem -LiteralPath $tessDst -Recurse -File | Measure-Object Length -Sum).Sum
    }
    if ($bundledGs -or $bundledTess) { Write-Host ("[3b/7] 随包工具已就绪：Ghostscript {0:N1} MB，Tesseract {1:N1} MB" -f ($bundledGs / 1MB), ($bundledTess / 1MB)) }
} else {
    Write-Host '[3b/7] 未指定 -ToolsSource，跳过随包 Ghostscript / Tesseract（可继续使用系统 PATH 或环境变量）'
}

# 4. 完整性标签：避免低完整性继承让 Python/LibreOffice 写 TEMP 失败
Write-Host '[4/7] 设置发行文件为 Medium 完整性标签 …'
& icacls.exe $stage /setintegritylevel '(OI)(CI)M' /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "icacls 设置完整性标签失败（exit $LASTEXITCODE）" }

# 5. Authenticode 签名（当前用户证书存储中的项目证书）
$signStatus = 'NotSigned'
$signMessage = '已跳过签名（-SkipSign）'
if (-not $SkipSign) {
    Write-Host '[5/7] 以项目证书做 SHA-256 + RFC3161 时间戳签名 …'
    $cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object { $_.Subject -like '*Moheng PDF*' -and $_.HasPrivateKey } | Select-Object -First 1
    if (-not $cert) { throw '当前用户证书存储中没有 Moheng PDF 代码签名证书；请安装证书或使用 -SkipSign。' }
    $sig = Set-AuthenticodeSignature -LiteralPath (Join-Path $stage '墨衡PDF.exe') -Certificate $cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com' -ErrorAction Stop
    if ($sig.Status -ne 'Valid') {
        $sig = Set-AuthenticodeSignature -LiteralPath (Join-Path $stage '墨衡PDF.exe') -Certificate $cert -HashAlgorithm SHA256 -ErrorAction Stop
    }
    if ($sig.Status -ne 'Valid') { throw "代码签名无效：$($sig.Status) $($sig.StatusMessage)" }
    $signStatus = [string]$sig.Status
    $signMessage = $sig.StatusMessage
} else {
    Write-Host '[5/7] 跳过签名'
}

# 6. 压缩并生成哈希
$zipHash = ''
$zipBytes = 0
if (-not $SkipZip) {
    Write-Host '[6/7] 生成 ZIP 与 SHA-256 …'
    if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipPath, [IO.Compression.CompressionLevel]::Optimal, $true)
    $zipHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    $zipBytes = (Get-Item -LiteralPath $zipPath).Length
    $sidecar = Join-Path $releaseRoot 'MohengPDF-6.4.0-Windows-x64.sha256.txt'
    [IO.File]::WriteAllText($sidecar, ($zipHash + '  ' + $zipName + "`r`n"), (New-Object Text.UTF8Encoding($false)))
} else {
    Write-Host '[6/7] 跳过 ZIP'
}

# 7. 构建报告
$stageFiles = Get-ChildItem -LiteralPath $stage -Recurse -File | Measure-Object Length -Sum
$exeInfo = Get-Item -LiteralPath (Join-Path $stage '墨衡PDF.exe')
$exeHash = (Get-FileHash -LiteralPath $exeInfo.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$report = [ordered]@{
    product = '墨衡 PDF 6.4 · 松烟纸房'
    version = '6.4.0'
    built_at = $startedAt.ToString('yyyy-MM-ddTHH:mm:ssK')
    build_seconds = [Math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
    host = 'Native WinForms + WebView2 independent window (no default browser)'
    compiler = $csc
    compiler_output = @($compileOut | ForEach-Object { [string]$_ })
    exe = [ordered]@{ file = '墨衡PDF.exe'; bytes = $exeInfo.Length; sha256 = $exeHash; file_version = $versionInfo.FileVersion; product_version = $versionInfo.ProductVersion; description = $versionInfo.FileDescription; signature = $signStatus; signature_message = $signMessage }
    staging = [ordered]@{ directory = $stage; files = $stageFiles.Count; bytes = $stageFiles.Sum }
    zip = [ordered]@{ file = $zipName; bytes = $zipBytes; sha256 = $zipHash }
    webview2_sdk = $webView2Version
    runtime_source = $RuntimeSource
    bundled_tools = [ordered]@{ source = $ToolsSource; ghostscript_bytes = [int64]$bundledGs; tesseract_bytes = [int64]$bundledTess }
}
$reportPath = Join-Path $releaseRoot 'BUILD_REPORT.json'
$json = $report | ConvertTo-Json -Depth 6
[IO.File]::WriteAllText($reportPath, $json, (New-Object Text.UTF8Encoding($false)))
Write-Host ("[7/7] 完成：{0}（{1:N1} MB，{2} 个文件）" -f $stage, ($stageFiles.Sum / 1MB), $stageFiles.Count)
Write-Host ("EXE SHA256：{0}" -f $exeHash)
if (-not $SkipZip) { Write-Host ("ZIP SHA256：{0}  ({1:N1} MB)" -f $zipHash, ($zipBytes / 1MB)) }
Write-Host ("报告：{0}" -f $reportPath)
