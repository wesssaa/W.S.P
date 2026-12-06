# Bouwt Ichthus+.apk zonder Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner
# -AppJs pad: een ander app.js meebouwen (om te testen), in plaats van assets\app.js
# -Version 2.7.8 -Code 80: het versienummer zetten (anders dat uit AndroidManifest.xml)
param([string]$AppJs = '', [string]$Version = '', [int]$Code = 0)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\Android\Sdk" }
$bt = "$sdk\build-tools\35.0.0"
$jar = "$sdk\platforms\android-35\android.jar"
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-25.0.4.1'
$jdk = "$env:JAVA_HOME\bin"
$out = "$root\build"

Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$out\res", "$out\gen", "$out\classes", "$out\dex" | Out-Null

# iconen en opstartlogo: C.R.H in ronde letters, in alle maten gemaakt uit app/art/crh-letters-*.png
# (die maak je met preview/icons-crh.html). make-icons.ps1 haalt ook oude iconen uit res weg.
if (-not (Test-Path "$root\art\crh-letters-wit.png")) { throw 'app\art\crh-letters-*.png ontbreken: open preview/icons-crh.html om het logo te maken' }
& "$root\art\make-icons.ps1" | Out-Null

$assets = "$root\assets"
if ($AppJs) { Copy-Item $assets "$out\assets" -Recurse; Copy-Item $AppJs "$out\assets\app.js" -Force; $assets = "$out\assets" }

# controle: de Music Edition zet zijn muziekcode alleen in zijn eigen kopie, nooit hier (Play Protect, 8-11-2026)
$bad = 'CijferMusic|musicSearch|MusicHook|MusicBridge|__cpMusic|Metrolist|openPlayer|moveTaskToBack|Class\.forName'
$hits = @(Get-ChildItem "$root\src" -Recurse -Filter *.java) + (Get-Item "$assets\app.js") | Select-String -Pattern $bad
if ($hits) { throw "Verboden code in de gewone W.S.P: $($hits[0].Filename):$($hits[0].LineNumber) $($hits[0].Matches[0].Value)" }

& "$bt\aapt2.exe" compile --dir "$root\res" -o "$out\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 compile mislukt' }
$linkExtra = @()
if ($Version) { $linkExtra += @('--version-name', $Version, '--replace-version') }
if ($Code) { $linkExtra += @('--version-code', "$Code", '--replace-version') }
& "$bt\aapt2.exe" link -o "$out\unsigned.apk" -I $jar --manifest "$root\AndroidManifest.xml" -A $assets --java "$out\gen" --min-sdk-version 24 --target-sdk-version 34 @linkExtra "$out\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 link mislukt' }

# geheim ntfy-onderwerp voor foutmeldingen: uit app\crash-topic.txt (staat niet op GitHub). Ontbreekt hij, dan stuurt de app niks
$topicFile = "$root\crash-topic.txt"
$topic = if (Test-Path $topicFile) { (Get-Content $topicFile -Raw).Trim() -replace '[^A-Za-z0-9_-]', '' } else { '' }
if (-not $topic) { Write-Warning 'app\crash-topic.txt ontbreekt: foutmeldingen worden niet verstuurd' }
New-Item -ItemType Directory -Force "$out\gen\nl\cijferpacks\app" | Out-Null
[IO.File]::WriteAllText("$out\gen\nl\cijferpacks\app\CrashTopic.java", "package nl.cijferpacks.app;`nfinal class CrashTopic { static final String VALUE = `"$topic`"; }`n")

$srcs = @(Get-ChildItem -Recurse "$root\src", "$out\gen" -Filter *.java | ForEach-Object { $_.FullName })
& "$jdk\javac.exe" --release 11 -nowarn -encoding UTF-8 -cp $jar -d "$out\classes" @srcs
if ($LASTEXITCODE) { throw 'javac mislukt' }

$classes = @(Get-ChildItem -Recurse "$out\classes" -Filter *.class | ForEach-Object { $_.FullName })
& "$bt\d8.bat" --min-api 24 --lib $jar --output "$out\dex" @classes
if ($LASTEXITCODE) { throw 'd8 mislukt' }

# classes.dex in de apk zetten
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$out\unsigned.apk", 'Update')
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$out\dex\classes.dex", 'classes.dex') | Out-Null
# aapt2 op Windows zet submappen in assets met een backslash in de naam (assets/themes\x.jpg); Android verwacht een /
foreach ($e in @($zip.Entries | Where-Object { $_.FullName.Contains('\') })) {
  $fixed = $zip.CreateEntry($e.FullName.Replace('\', '/'), [System.IO.Compression.CompressionLevel]::Optimal)
  $src = $e.Open(); $dst = $fixed.Open(); $src.CopyTo($dst); $dst.Dispose(); $src.Dispose()
  $e.Delete()
}
$zip.Dispose()

& "$bt\zipalign.exe" -f -p 4 "$out\unsigned.apk" "$out\aligned.apk"
if ($LASTEXITCODE) { throw 'zipalign mislukt' }

# sleutelwissel (8-11-2026): Google Play Protect wantrouwde elk nieuw bestand met de oude sleutel. Vanaf Android 9
# tekent de nieuwe sleutel (wsp-2026.keystore), met een bewijs van de oude sleutel (wsp-lineage.bin), zodat een update
# gewoon over de oude versie heen gaat. Android 7 en 8 krijgen nog de oude handtekening.
# BEWAAR app\wsp-2026.keystore, app\cijferpacks.keystore en app\wsp-lineage.bin GOED: zonder kun je nooit meer updaten.
# Ontbreekt er één, dan stopt de build: nooit meer alleen met de oude sleutel tekenen.
$ks = "$root\cijferpacks.keystore"; $ks2 = "$root\wsp-2026.keystore"; $lineage = "$root\wsp-lineage.bin"
# het wachtwoord van de sleutels staat in app\keystore-pass.txt (staat niet op GitHub, zie .gitignore)
$pw = "$root\keystore-pass.txt"
foreach ($f in $ks, $ks2, $lineage, $pw) { if (-not (Test-Path $f)) { throw "Sleutelbestand ontbreekt: $f (haal hem uit je reservekopie)" } }
& "$bt\apksigner.bat" sign --ks $ks --ks-pass "file:$pw" --key-pass "file:$pw" `
  --next-signer --ks $ks2 --ks-pass "file:$pw" --key-pass "file:$pw" `
  --lineage $lineage --rotation-min-sdk-version 28 --out "$root\..\Ichthus+.apk" "$out\aligned.apk"
if ($LASTEXITCODE) { throw 'apksigner mislukt' }
& "$bt\apksigner.bat" verify "$root\..\Ichthus+.apk"
if ($LASTEXITCODE) { throw 'verify mislukt' }
"OK: " + (Get-Item "$root\..\Ichthus+.apk").Length + " bytes"
