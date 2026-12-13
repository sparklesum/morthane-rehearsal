# NEON DECK - what's playing (Spotify, YouTube in the browser, ...)
# Reads Windows' own "now playing" info once a second and prints it as one JSON line.
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch {}
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $t.Wait(3000); $t.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$mgr = Await ($mgrType::RequestAsync()) $mgrType
$last = ''
while ($true) {
  $o = @{ t = 'media'; title = ''; artist = ''; app = ''; playing = $false; pos = 0; len = 0 }
  try {
    $s = $mgr.GetCurrentSession()
    if ($s) {
      $p = Await ($s.TryGetMediaPropertiesAsync()) $propType
      $info = $s.GetPlaybackInfo()
      $tl = $s.GetTimelineProperties()
      $o.title = [string]$p.Title; $o.artist = [string]$p.Artist; $o.app = [string]$s.SourceAppUserModelId
      $o.playing = ([string]$info.PlaybackStatus -eq 'Playing')
      $o.pos = [math]::Round($tl.Position.TotalSeconds); $o.len = [math]::Round($tl.EndTime.TotalSeconds)
    }
  } catch {}
  $j = $o | ConvertTo-Json -Compress
  if ($j -ne $last) { [Console]::Out.WriteLine($j); [Console]::Out.Flush(); $last = $j }
  Start-Sleep -Milliseconds 1000
}
