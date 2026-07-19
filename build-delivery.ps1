param(
  [string]$OutputRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"
$repoRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$outputRootFull = [IO.Path]::GetFullPath($OutputRoot)
$packageName = "白熊公司裁判辅助工具_v0.2_可直接使用"
$packagePath = [IO.Path]::GetFullPath((Join-Path $outputRootFull $packageName))
$zipPath = [IO.Path]::GetFullPath((Join-Path $outputRootFull "$packageName.zip"))

if ([IO.Path]::GetDirectoryName($packagePath) -ne $outputRootFull) {
  throw "交付目录不在指定输出根目录内，已停止。"
}
if ($packagePath -eq $repoRoot -or $repoRoot.StartsWith($packagePath + [IO.Path]::DirectorySeparatorChar)) {
  throw "交付目录与源码目录重叠，已停止。"
}

if (-not (Test-Path -LiteralPath $outputRootFull)) {
  New-Item -ItemType Directory -Path $outputRootFull | Out-Null
}
if (Test-Path -LiteralPath $packagePath) {
  Remove-Item -LiteralPath $packagePath -Recurse -Force
}
New-Item -ItemType Directory -Path $packagePath | Out-Null
New-Item -ItemType Directory -Path (Join-Path $packagePath "运行文件") | Out-Null
New-Item -ItemType Directory -Path (Join-Path $packagePath "规则资料") | Out-Null

Copy-Item -LiteralPath (Join-Path $repoRoot "packaging\launcher.html") -Destination (Join-Path $packagePath "▶ 双击启动【白熊公司裁判辅助工具】.html")
Copy-Item -LiteralPath (Join-Path $repoRoot "packaging\使用说明.txt") -Destination (Join-Path $packagePath "使用说明【裁判先看这里】.txt")
Copy-Item -LiteralPath (Join-Path $repoRoot "rule\白熊公司0.2.txt") -Destination (Join-Path $packagePath "规则资料\白熊公司0.2_游戏规则.txt")

$runtimeFiles = @("index.html", "styles.css", "rules-data.js", "rules-core.js", "workflow-guide.js", "history-store.js", "app.js")
foreach ($file in $runtimeFiles) {
  Copy-Item -LiteralPath (Join-Path $repoRoot $file) -Destination (Join-Path $packagePath "运行文件\$file")
}

$commit = (git -C $repoRoot rev-parse --short HEAD 2>$null)
if (-not $commit) { $commit = "未提交工作区" }
$dirty = (git -C $repoRoot status --porcelain 2>$null)
if ($dirty) { $commit = "$commit + 未提交修改" }
$lines = @(
  "白熊公司裁判辅助工具 0.2",
  "生成时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz')",
  "源码提交：$commit",
  "",
  "运行文件 SHA256："
)
foreach ($file in $runtimeFiles) {
  $hash = (Get-FileHash -LiteralPath (Join-Path $packagePath "运行文件\$file") -Algorithm SHA256).Hash
  $lines += "$hash  $file"
}
$lines | Set-Content -LiteralPath (Join-Path $packagePath "版本信息.txt") -Encoding UTF8

if (Test-Path -LiteralPath $zipPath) {
  Remove-Item -LiteralPath $zipPath -Force
}
Compress-Archive -LiteralPath $packagePath -DestinationPath $zipPath -CompressionLevel Optimal

Write-Output "交付目录：$packagePath"
Write-Output "压缩包：$zipPath"
