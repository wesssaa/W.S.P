# Zet een nieuwe versie van C.R.H op GitHub, zodat Obtainium hem oppikt.
# Gebruik:  .\release.ps1 -Notes "Wat er nieuw is"        (bouwt en brengt de versie uit die in AndroidManifest.xml staat)
#           .\release.ps1 -Bump -Notes "..."               (eerst het versienummer ophogen: 2.1.1 -> 2.1.2, 2.6.9 -> 2.7.0, 2.9.9 -> 3.0.0)
#           .\release.ps1 -NoBuild                         (de C.R.H.apk die er al ligt uitbrengen)
#           .\release.ps1 -Bump -Canary -Notes "..."       (canary: 2.6.0 -> 2.6.1-canary.1, daarna -canary.2; pre-release, alleen voor wie
#                                                           in de ontwikkelaarsopties "Canary-updates" aan heeft)
#           .\release.ps1 -Bump -Notes "..."  na een canary (maakt er de normale versie van: 2.6.1-canary.2 -> 2.6.1, voor iedereen)
# Eenmalig vooraf: gh auth login  (inloggen bij GitHub in je browser)
# Alleen de APK gaat naar GitHub; de broncode en de keystore blijven op deze pc.
param(
  [string]$Notes = '',
  [switch]$Bump,
  [switch]$NoBuild,
  [Alias('Canary')][switch]$Beta,
  [string]$Repo = 'W.S.P'
)
# alleen gewone letters in dit bestand: Windows PowerShell leest het niet als UTF-8, dus het lange streepje en de e met
# accent worden hier met hun code geschreven (anders kwam er rommel in de beschrijving op GitHub)
$Description = "C.R.H $([char]0x2014) je cijfers, rooster en huiswerk van school in $([char]0xE9)$([char]0xE9)n app, met cijfers unboxen. Onofficieel, Android."
# geen 'Stop': in PowerShell 5.1 wordt foutuitvoer van gh dan een crash; we kijken zelf naar $LASTEXITCODE
$ErrorActionPreference = 'Continue'
$root = $PSScriptRoot
$gh = 'C:\Program Files\GitHub CLI\gh.exe'
if (-not (Test-Path $gh)) { $gh = 'gh' }

& $gh auth status *> $null
if ($LASTEXITCODE) { throw 'Nog niet ingelogd bij GitHub. Voer eerst uit: gh auth login' }

$manifest = "$root\app\AndroidManifest.xml"
$xml = [IO.File]::ReadAllText($manifest)
$code = [int]([regex]::Match($xml, 'android:versionCode="(\d+)"').Groups[1].Value)
$name = [regex]::Match($xml, 'android:versionName="([^"]+)"').Groups[1].Value

if ($Bump) {
  # versie ophogen en de versiecode +1:
  #   normaal: 2.1.1 -> 2.1.2, en een beta wordt de echte versie: 2.1.2-beta.2 -> 2.1.2
  #   beta:    2.1.1 -> 2.1.2-beta.1, 2.1.2-beta.1 -> 2.1.2-beta.2
  $orig = $name
  $m = [regex]::Match($name, '^(.+?)-(?:beta|canary)\.(\d+)$')
  # nooit .10: na canary.9 komt de volgende versie, canary.1 (2.8.2-canary.9 -> 2.8.3-canary.1)
  if ($m.Success -and $Beta -and [int]$m.Groups[2].Value -ge 9) { $name = $m.Groups[1].Value; $m = [regex]::Match('', 'x') }
  if ($m.Success) {
    $newName = if ($Beta) { "$($m.Groups[1].Value)-canary.$([int]$m.Groups[2].Value + 1)" } else { $m.Groups[1].Value }
  } else {
    # elk deel gaat maar tot 9: 2.6.9 -> 2.7.0, 2.9.9 -> 3.0.0 (nooit 2.6.10 of 2.10.0)
    [int[]]$parts = $name.Split('.')
    if ($parts.Count -lt 3) { $parts += 0 }
    $i = $parts.Count - 1
    $parts[$i]++
    while ($i -gt 0 -and $parts[$i] -gt 9) { $parts[$i] = 0; $i--; $parts[$i]++ }
    $newName = ($parts -join '.') + $(if ($Beta) { '-canary.1' } else { '' })
  }
  $xml = $xml.Replace("android:versionCode=""$code""", "android:versionCode=""$($code + 1)""").Replace("android:versionName=""$orig""", "android:versionName=""$newName""")
  [IO.File]::WriteAllText($manifest, $xml, (New-Object Text.UTF8Encoding $false))
  $code++; $name = $newName
  "Versie opgehoogd naar $name ($code)"
}

$isBeta = $name -match '-(beta|canary)\.\d+$'
if ($Beta -and -not $isBeta) { throw "Versie $name is geen canary. Gebruik -Canary samen met -Bump." }
if (-not $Beta -and $isBeta) { throw "Versie $name is een canary. Gebruik -Canary, of -Bump om er een normale versie van te maken." }

if (-not $NoBuild) { & "$root\app\build.ps1" }
$apk = "$root\C.R.H.apk"
if (-not (Test-Path $apk)) { throw 'C.R.H.apk niet gevonden' }

$login = (& $gh api user --jq .login).Trim()
$full = "$login/$Repo"
& $gh repo view $full *> $null
if ($LASTEXITCODE) {
  "Project $full bestaat nog niet, wordt aangemaakt (openbaar)..."
  & $gh repo create $Repo --public --add-readme --description $Description
  if ($LASTEXITCODE) { throw 'Project aanmaken mislukt' }
} else {
  & $gh repo edit $full --description $Description *> $null
}

# README.md (de beschrijving op de projectpagina) bijwerken als die op deze pc veranderd is
$readme = "$root\README.md"
if (Test-Path $readme) {
  $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($readme))
  # onthouden welke versie al online staat, zodat we niet bij elke release een lege wijziging maken
  $last = if (Test-Path "$root\.readme-online") { [IO.File]::ReadAllText("$root\.readme-online") } else { '' }
  if ($last -ne "$full $b64".GetHashCode()) {
    $sha = (& $gh api "repos/$full/contents/README.md" --jq .sha 2>$null)
    $args2 = @('api', '-X', 'PUT', "repos/$full/contents/README.md", '-f', 'message=README bijwerken', '-f', "content=$b64")
    if ($sha) { $args2 += @('-f', "sha=$("$sha".Trim())") }
    & $gh @args2 *> $null
    if ($LASTEXITCODE) { 'Let op: README bijwerken mislukt (de release gaat wel door)' }
    else { [IO.File]::WriteAllText("$root\.readme-online", [string]"$full $b64".GetHashCode()); 'README bijgewerkt' }
  }
}

$tag = "v$name"
& $gh release view $tag --repo $full *> $null
if (-not $LASTEXITCODE) { throw "Release $tag bestaat al. Gebruik -Bump voor een nieuw versienummer." }

if (-not $Notes) { $Notes = "C.R.H $name" }
$extra = @()
# een beta wordt een "pre-release": Obtainium slaat die over, behalve als "Include prereleases" aan staat
if ($isBeta) { $extra = @('--prerelease') } else { $extra = @('--latest') }
# de APK heet op GitHub C.R.H-v<versie>.apk (de app rekent op precies deze naam: C.R.H-<tag>.apk);
# op de releasepagina staat hij als "C.R.H (v<versie>).apk".
$named = Join-Path $env:TEMP "C.R.H-$tag.apk"
Copy-Item $apk $named -Force
$files = @("$named#C.R.H ($tag).apk")
& $gh release create $tag @files --repo $full --title "C.R.H $name" --notes $Notes @extra
$rc = $LASTEXITCODE
Remove-Item $named -ErrorAction SilentlyContinue
if ($rc) { throw 'Release maken mislukt' }
# klopt de naam op GitHub precies? (anders vindt de app hem niet)
$names = & $gh release view $tag --repo $full --json assets --jq '.assets[].name'
if ($names -notcontains "C.R.H-$tag.apk") { "Let op: de APK heet op GitHub '$($names -join ', ')' in plaats van C.R.H-$tag.apk" }

""
"Klaar: C.R.H $name staat op https://github.com/$full/releases"
"Gebruikers krijgen hem via de update-knop in de app (op wifi)"
