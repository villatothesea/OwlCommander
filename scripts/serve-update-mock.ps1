[CmdletBinding()]
param(
	[int]$Port = 8765,
	[string]$TagName = "v0.7.0"
)

$ErrorActionPreference = "Stop"
$body = (@{ tag_name = $TagName } | ConvertTo-Json -Compress)

$py = @"
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

BODY = json.dumps({'tag_name': '$TagName'}).encode('utf-8')

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(BODY)))
        self.end_headers()
        self.wfile.write(BODY)
    def log_message(self, fmt, *args):
        print(fmt % args)

print('Mock releases API on http://127.0.0.1:$Port/')
print('Body:', BODY.decode())
print('Set: `$env:OWL_UPDATE_API_URL = \"http://127.0.0.1:$Port/repos/owl/OwlCommander/releases/latest\"')
HTTPServer(('127.0.0.1', $Port), Handler).serve_forever()
"@

$tmp = Join-Path $env:TEMP "owl-update-mock.py"
Set-Content -LiteralPath $tmp -Value $py -Encoding UTF8
Write-Host "Starting Python mock server (port $Port, tag $TagName)..."
python $tmp
