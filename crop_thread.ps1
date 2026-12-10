# 스레드용 카드 사진: 위아래 단색 띠(머니선배 초록 띠)를 줄여요 (2026-12-11 사용자 요청
# "스레드에서는 위아래 초록색 공백이 너무 커. 인스타에서는 좋은데").
# 맨 윗줄 색과 같은 줄이 위·아래로 이어지는 만큼을 띠로 보고, 글·그림 쪽으로 $Margin 픽셀만 남겨요.
# 띠가 없으면(이슈판 사진 카드 등) 그대로 복사해요. 인스타용 원본은 건드리지 않아요.
param([string]$In, [string]$Out, [int]$Margin = 40)
Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile($In)
try {
  $w = $bmp.Width; $h = $bmp.Height
  $bg = $bmp.GetPixel(2, 2)
  # 머니선배 초록 띠(#1F6B4F 근처)일 때만 잘라요. 검은 사진 배경 등은 그대로 둬요.
  $isGreen = ([math]::Abs($bg.R - 31) + [math]::Abs($bg.G - 107) + [math]::Abs($bg.B - 79)) -lt 45
  function Test-Band([int]$y) {
    for ($x = 0; $x -lt $w; $x += 12) {
      $c = $bmp.GetPixel($x, $y)
      if ([math]::Abs($c.R - $bg.R) + [math]::Abs($c.G - $bg.G) + [math]::Abs($c.B - $bg.B) -gt 24) { return $false }
    }
    return $true
  }
  $top = 0; while ($top -lt $h - 1 -and (Test-Band $top)) { $top++ }
  $bot = $h - 1; while ($bot -gt $top -and (Test-Band $bot)) { $bot-- }
  $y0 = [math]::Max(0, $top - $Margin); $y1 = [math]::Min($h - 1, $bot + $Margin)
  if ((-not $isGreen) -or (($top -lt 60) -and (($h - 1 - $bot) -lt 60))) { $bmp.Dispose(); $bmp = $null; Copy-Item -LiteralPath $In -Destination $Out -Force; "copy $w x $h"; exit 0 }
  $rect = New-Object System.Drawing.Rectangle 0, $y0, $w, ($y1 - $y0 + 1)
  $crop = $bmp.Clone($rect, $bmp.PixelFormat)
  $bmp.Dispose(); $bmp = $null
  $crop.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $crop.Dispose()
  "crop $w x $($y1 - $y0 + 1) (y $y0-$y1)"
} finally { if ($bmp) { $bmp.Dispose() } }
