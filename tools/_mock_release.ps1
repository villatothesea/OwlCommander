$mock = "$env:TEMP\owl-update-mock"
New-Item -ItemType Directory -Force -Path $mock | Out-Null
$exe = 'D:\MyWords\VibeCoding\DuckCommander\vendor\gpui-component\target\debug\OwlCommander.exe'
$asset = "$mock\OwlCommander-v9.9.9.exe"
Copy-Item $exe $asset -Force
$size = (Get-Item $asset).Length
$exeUrl = ($asset -replace '\\','/')
$json = '{"tag_name":"v9.9.9","assets":[{"name":"OwlCommander-v9.9.9.exe","browser_download_url":"file:///' + $exeUrl + '","size":' + $size + '}]}'
Set-Content -Path "$mock\latest.json" -Value $json -Encoding ascii
Write-Output "size=$size"
Get-Content "$mock\latest.json"
