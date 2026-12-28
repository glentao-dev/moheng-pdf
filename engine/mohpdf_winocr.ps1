# MohPDF local OCR layout helper. Uses Windows.Media.Ocr; no network or API key.
param(
    [Parameter(Mandatory = $true)][string]$Image,
    [Parameter(Mandatory = $true)][string]$Out,
    [string]$Lang = ""
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
function Await-WinRt($op, [Type]$ResultType) {
    if ($null -eq $op) { return $null }
    $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    if ($null -eq $asTask) { throw "WinRT AsTask bridge not available" }
    $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($op))
    if (-not $task.Wait(30000)) { throw "WinRT OCR timed out" }
    return $task.Result
}
try {
    [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
    [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
    $full = [System.IO.Path]::GetFullPath($Image)
    if (-not (Test-Path -LiteralPath $full)) { throw "image not found" }
    $eng = $null
    $available = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
    if ($Lang) {
        foreach ($l in $available) { if ($l.LanguageTag -eq $Lang) { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); break } }
    }
    if ($null -eq $eng) {
        foreach ($prefer in @("zh-Hans-CN", "zh-Hans", "zh-CN", "en-US")) {
            foreach ($l in $available) {
                if ($l.LanguageTag -like "$prefer*") { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l); break }
            }
            if ($null -ne $eng) { break }
        }
    }
    if ($null -eq $eng) { $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if ($null -eq $eng) { throw "No Windows OCR recognizer installed. Add a language OCR feature in Windows Settings." }
    $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($full)) ([Windows.Storage.StorageFile])
    $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        try {
            $result = Await-WinRt ($eng.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            $lines = @()
            foreach ($ln in $result.Lines) {
                $xs = @(); $ys = @(); $words = @()
                foreach ($w in $ln.Words) {
                    $r = $w.BoundingRect
                    $xs += [double]$r.X; $xs += [double]($r.X + $r.Width)
                    $ys += [double]$r.Y; $ys += [double]($r.Y + $r.Height)
                    $words += $w.Text
                }
                if ($words.Count -gt 0) {
                    $x0 = [double](($xs | Measure-Object -Minimum).Minimum)
                    $x1 = [double](($xs | Measure-Object -Maximum).Maximum)
                    $y0 = [double](($ys | Measure-Object -Minimum).Minimum)
                    $y1 = [double](($ys | Measure-Object -Maximum).Maximum)
                    $lines += [ordered]@{ text = ($words -join " "); bbox = @([math]::Round($x0, 2), [math]::Round($y0, 2), [math]::Round($x1, 2), [math]::Round($y1, 2)) }
                }
            }
            $payload = [ordered]@{ ok = $true; engine = $eng.RecognizerLanguage.LanguageTag; width = [int]$decoder.PixelWidth; height = [int]$decoder.PixelHeight; lines = $lines }
        } finally { if ($null -ne $bitmap) { $bitmap.Dispose() } }
    } finally { if ($null -ne $stream) { $stream.Dispose() } }
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    [System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false)))
    exit 0
} catch {
    $payload = [ordered]@{ ok = $false; error = [string]$_.Exception.Message; lines = @() }
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    if ($Out) { [System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false))) }
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
