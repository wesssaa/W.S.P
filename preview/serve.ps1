# Kleine lokale webserver voor de preview: serveert de projectmap op http://localhost:8765/
# POST /save?f=naam.png schrijft een bestand naar app/art (gebruikt door icon.html om het app-icoon te maken)
param($root = (Split-Path $PSScriptRoot -Parent), $port = 8765)
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css'; '.png' = 'image/png'; '.svg' = 'image/svg+xml' }
# Windows PowerShell 5.1 gebruikt standaard een oude TLS; ntfy.sh wil minstens TLS 1.2
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$port/")
try { $l.Start() } catch { "Poort $port is bezet (draait de preview al?): $($_.Exception.Message)"; exit 1 }
"Preview op http://localhost:$port/preview/"
while ($true) {
  $c = $l.GetContext()
  $p = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath.TrimStart('/'))
  if ($c.Request.HttpMethod -eq 'POST' -and $p -eq 'save') {
    $name = $c.Request.QueryString['f']
    if ($name -match '^[a-z0-9_-]+\.png$') {
      $ms = New-Object IO.MemoryStream
      $c.Request.InputStream.CopyTo($ms)
      [IO.File]::WriteAllBytes((Join-Path $root "app\art\$name"), $ms.ToArray())
      $c.Response.StatusCode = 204
    } else { $c.Response.StatusCode = 400 }
    $c.Response.Close()
    continue
  }
  # POST /crashtest: "Simuleer crashmelding" in de preview stuurt een echte testmelding naar ntfy. Het geheime
  # onderwerp leest de server uit app\crash-topic.txt (staat niet op GitHub), zodat het nergens openbaar staat.
  if ($c.Request.HttpMethod -eq 'POST' -and $p -eq 'crashtest') {
    try {
      $topic = ([IO.File]::ReadAllText((Join-Path $root 'app\crash-topic.txt'))).Trim() -replace '[^A-Za-z0-9_-]', ''
      if (-not $topic) { throw 'app\crash-topic.txt is leeg' }
      $os = if ($c.Request.QueryString['os'] -eq 'ios') { 'iPhone' } else { 'Android' }
      $body = "TEST: gesimuleerde crash vanuit de preview ($os)`nDit is een testcrash vanuit het ontwikkelaarsscherm"
      $h = @{ Title = "[TEST] W.S.P $os preview crash"; Tags = 'test_tube'; Priority = 'default' }
      Invoke-RestMethod -Method Post -Uri "https://ntfy.sh/$topic" -Headers $h -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'text/plain; charset=utf-8' | Out-Null
      $c.Response.StatusCode = 204
    } catch { "crashtest mislukt: $($_.Exception.Message)"; $c.Response.StatusCode = 502 }
    $c.Response.Close()
    continue
  }
  # de preview opent op http://localhost:<poort>/: dan meteen door naar /preview/
  if ($p -eq '') { $c.Response.Redirect('/preview/'); $c.Response.Close(); continue }
  if ($p.EndsWith('/')) { $p += 'index.html' }
  $f = [IO.Path]::GetFullPath((Join-Path $root $p))
  if ($f.StartsWith($root) -and (Test-Path $f -PathType Leaf)) {
    $b = [IO.File]::ReadAllBytes($f)
    $ext = [IO.Path]::GetExtension($f)
    $c.Response.ContentType = if ($types[$ext]) { $types[$ext] } else { 'application/octet-stream' }
    $c.Response.Headers.Add('Cache-Control', 'no-store')
    $c.Response.OutputStream.Write($b, 0, $b.Length)
  } else { $c.Response.StatusCode = 404 }
  $c.Response.Close()
}
