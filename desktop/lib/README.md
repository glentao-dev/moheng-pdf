# WebView2 assemblies are not vendored in this source repository

`build.ps1` expects these Microsoft WebView2 SDK assemblies in this folder:

- `Microsoft.Web.WebView2.Core.dll`
- `Microsoft.Web.WebView2.WinForms.dll`
- `WebView2Loader.dll`

Install the Microsoft.Web.WebView2 NuGet package or copy them from a licensed WebView2 SDK / runtime installation. Their license is Microsoft's and they are excluded from this Apache-2.0 source repository.