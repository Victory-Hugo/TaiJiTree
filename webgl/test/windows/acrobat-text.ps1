param([string]$pdf, [string]$outTxt)
$ErrorActionPreference = "Stop"
function JS($obj, $name, $argv) { [System.__ComObject].InvokeMember($name, [Reflection.BindingFlags]::InvokeMethod, $null, $obj, $argv) }
$app = New-Object -ComObject AcroExch.App
$avdoc = New-Object -ComObject AcroExch.AVDoc
try {
  if (-not $avdoc.Open($pdf, "")) { throw "Acrobat cannot open the PDF" }
  $jso = $avdoc.GetPDDoc().GetJSObject()
  $n = JS $jso "getPageNumWords" @(0)
  $words = for ($i = 0; $i -lt $n; $i++) { JS $jso "getPageNthWord" @(0, $i, $false) }
  [IO.File]::WriteAllText($outTxt, ($words -join "`n"), [Text.UTF8Encoding]::new($false))
  "words=$n " + $app.GetNumAVDocs()
} finally {
  try { $avdoc.Close(1) | Out-Null } catch {}
  try { $app.Exit() | Out-Null } catch {}
}
