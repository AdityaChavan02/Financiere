# Makes a folder of test speech from phrases-en.txt with the voices Windows ships (16 kHz, 16-bit, mono), two voices,
# files p001.wav .. p040.wav in phrase order (the second voice repeats the list).  Usage: powershell -File make-test-speech.ps1 <output folder>
param([Parameter(Mandatory = $true)][string]$Out)
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $Out | Out-Null
$lines = Get-Content (Join-Path $PSScriptRoot "phrases-en.txt")
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$i = 0
foreach ($voice in @("Microsoft David Desktop", "Microsoft Zira Desktop")) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice($voice)
  foreach ($l in $lines) {
    $i++
    $s.SetOutputToWaveFile((Join-Path $Out ("p{0:000}.wav" -f $i)), $fmt)
    $s.Speak($l)
    $s.SetOutputToNull()
  }
}
"made $i files in $Out"
