# Maakt alle app-iconen, opstartlogo's en logo's in de app van C.R.H (Cijfers, Rooster, Huiswerk) uit de letters in app\art\crh-letters-<kleur>.png
# (1024x1024, doorzichtig, de letters over de hele breedte). Die maak je met preview/icons-crh.html (in de preview openen).
# Vier iconen: zwart met witte letters (standaard), wit met zwarte letters, goud op zwart en goud op wit.
# Gebruik:  .\app\art\make-icons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$art = $PSScriptRoot
$app = Split-Path $art -Parent
$L = @{}
foreach ($k in 'wit', 'zwart', 'goud', 'gouddonker') { $L[$k] = [System.Drawing.Image]::FromFile((Join-Path $art "crh-letters-$k.png")) }
$BLACK = [System.Drawing.Color]::FromArgb(255, 0x0B, 0x0B, 0x0D)
$WHITE = [System.Drawing.Color]::White

function RoundRect([single]$x, [single]$y, [single]$w, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $w - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $w - $d, $d, $d, 90, 90)
  $p.CloseFigure(); $p
}

# size x size: achtergrond (vol, of als afgerond vierkant van tileFrac), en de letters lettersFrac breed in het midden
function Render([int]$size, $bg, [double]$tileFrac, $letters, [double]$lettersFrac, [string]$out) {
  $b = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'HighQuality'; $g.PixelOffsetMode = 'HighQuality'; $g.CompositingQuality = 'HighQuality'
  $g.Clear([System.Drawing.Color]::Transparent)
  if ($bg) {
    if ($tileFrac -ge 1) { $g.Clear($bg) }
    else {
      $w = $size * $tileFrac
      $path = RoundRect (($size - $w) / 2) (($size - $w) / 2) $w ($w * 0.225)
      $g.FillPath((New-Object System.Drawing.SolidBrush $bg), $path)
    }
  }
  if ($letters) {
    $d = $size * $lettersFrac
    $g.DrawImage($letters, [single](($size - $d) / 2), [single](($size - $d) / 2), [single]$d, [single]$d)
  }
  $g.Dispose()
  New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
  $b.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $b.Dispose()
}

# de vier iconen: naam -> achtergrond, lettersoort
$ICONS = [ordered]@{
  zwart     = @($BLACK, 'wit')        # standaard
  wit       = @($WHITE, 'zwart')
  goudzwart = @($BLACK, 'goud')
  goudwit   = @($WHITE, 'gouddonker')
}

# ---------- Android ----------
# Nieuwe namen per verandering van het logo: Android en launchers bewaren iconen per naam. Oude bestanden gaan weg.
$dens = [ordered]@{ mdpi = 1; hdpi = 1.5; xhdpi = 2; xxhdpi = 3; xxxhdpi = 4 }
foreach ($d in $dens.Keys) {
  $s = $dens[$d]
  $res = Join-Path $app "res\mipmap-$d"
  Get-ChildItem $res -Filter 'ic_*.png' -ErrorAction SilentlyContinue | Remove-Item
  foreach ($k in 'wit', 'zwart', 'goud', 'gouddonker') {
    # adaptief icoon (108 dp): de letters 52 dp breed, binnen het veilige midden; achtergrond is een kleur (ic_crh_*.xml)
    Render ([int](108 * $s)) $null 0 $L[$k] (52 / 108) "$res\ic_crh_fg_$k.png"
  }
  foreach ($n in $ICONS.Keys) {
    # oud icoon (48 dp, Android 7): afgerond vierkant met de letters
    Render ([int](48 * $s)) $ICONS[$n][0] 0.92 $L[$ICONS[$n][1]] 0.58 "$res\ic_crh_$n.png"
  }
  # opstartscherm (288 dp, net als het opstartscherm van Android 12+ zelf): afgerond vierkant van 120 dp met de letters.
  # Licht thema: zwart vierkant met witte letters; donker thema: wit vierkant met zwarte letters
  $dr = Join-Path $app "res\drawable-$d"
  Get-ChildItem $dr -Filter 'splash_*.png' -ErrorAction SilentlyContinue | Remove-Item
  Render ([int](288 * $s)) $BLACK (120 / 288) $L['wit'] (120 / 288 * 0.62) "$dr\splash_crh_licht.png"
  Render ([int](288 * $s)) $WHITE (120 / 288) $L['zwart'] (120 / 288 * 0.62) "$dr\splash_crh_donker.png"
}

# ---------- in de app ----------
# het logo bovenin en in de voorwaarden (zwart vierkant, en wit vierkant voor het donkere thema), en de icoonkeuze
$th = Join-Path $app 'assets\themes'
Remove-Item "$th\mark*.png", "$th\icon-*.png" -ErrorAction SilentlyContinue
Render 256 $BLACK 1 $L['wit'] 0.62 "$th\mark.png"
Render 256 $WHITE 1 $L['zwart'] 0.62 "$th\mark-wit.png"
Render 192 $BLACK 1 $L['wit'] 0.62 "$th\icon-zwartkaal.png"
Render 192 $WHITE 1 $L['zwart'] 0.62 "$th\icon-kaal.png"
Render 192 $BLACK 1 $L['goud'] 0.62 "$th\icon-zwart.png"
Render 192 $WHITE 1 $L['gouddonker'] 0.62 "$th\icon-wit.png"

# ---------- iPhone (iphone\sync.ps1 neemt deze over) ----------
foreach ($n in $ICONS.Keys) { Render 1024 $ICONS[$n][0] 1 $L[$ICONS[$n][1]] 0.62 "$art\crh-ios-$n.png" }
# opstartscherm: zwart afgerond vierkant met witte letters (640 px = 213 pt op 3x)
Render 640 $BLACK 0.56 $L['wit'] (0.56 * 0.62) "$art\crh-launch.png"

foreach ($i in $L.Values) { $i.Dispose() }
'Klaar: C.R.H-iconen gemaakt'
