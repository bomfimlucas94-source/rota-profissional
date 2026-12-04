<#
 criar-visita-teste.ps1  -  cria / lista / limpa uma VISITA DE TESTE no SimpliRoute.

 O token do SimpliRoute fica SOMENTE no seu computador:
   - ou na variavel de ambiente SR_TOKEN desta janela do PowerShell:   $env:SR_TOKEN = "SEU_TOKEN"
   - ou o script pergunta (digitacao oculta). O token nunca e gravado em arquivo nem exibido.

 USO (nesta ordem):
   1) .\criar-visita-teste.ps1 -Listar
        mostra os IDs de motoristas e veiculos (so id e nome).
   2) .\criar-visita-teste.ps1 -MotoristaId 123 -VeiculoId 456
        SIMULACAO: mostra o que seria enviado. Nao cria nada.
   3) .\criar-visita-teste.ps1 -MotoristaId 123 -VeiculoId 456 -Executar
        cria o plano de hoje com 1 rota e 1 visita "TESTE FOTO - NAO ATENDER" para esse motorista.
   4) .\criar-visita-teste.ps1 -Limpar
        apaga as visitas de teste (titulo comecando com "TESTE FOTO") do dia, com confirmacao.
        A ROTA de teste nao tem endpoint de exclusao documentado: apague-a na tela do SimpliRoute.

 Observacoes:
   - visit_type NAO e gravavel na criacao pela API. Para testar uma ENTREGA, ajuste o tipo na tela do SimpliRoute.
   - A visita de teste usa o endereco de partida do veiculo (a base). Nao e um paciente.
#>
param(
  [switch]$Listar,
  [string]$MotoristaId,
  [string]$VeiculoId,
  [switch]$Executar,
  [switch]$Limpar,
  [string]$Data
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$SR = "https://api.simpliroute.com"
if (-not $Data) { $Data = (Get-Date).ToString("yyyy-MM-dd") }
if ($Data -notmatch '^\d{4}-\d{2}-\d{2}$') { throw "Data invalida. Use AAAA-MM-DD." }
$PREFIXO = "TESTE FOTO"

# ---- token (nunca exibido nem gravado) ----
$tok = $env:SR_TOKEN
if (-not $tok) {
  $sec = Read-Host "Token do SimpliRoute (digitacao oculta)" -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $tok = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if (-not $tok) { throw "Sem token." }
$H = @{ Authorization = "Token $tok" }

function Chama($metodo, $caminho, $corpo) {
  $args2 = @{ Method = $metodo; Uri = ($SR + $caminho); Headers = $H }
  if ($null -ne $corpo) {
    $json = $corpo | ConvertTo-Json -Depth 12
    $args2.ContentType = "application/json; charset=utf-8"
    $args2.Body = [Text.Encoding]::UTF8.GetBytes($json)
  }
  try { return Invoke-RestMethod @args2 }
  catch {
    $st = $null; try { $st = [int]$_.Exception.Response.StatusCode } catch {}
    throw ("SimpliRoute respondeu erro " + $st + " em " + $metodo + " " + $caminho)
  }
}
function Lista($x) { if ($x -is [array]) { return $x } elseif ($x.results) { return $x.results } else { return @($x) } }

# ---------------- LISTAR ----------------
if ($Listar) {
  Write-Host "`nMOTORISTAS (id / nome):"
  Lista (Chama "GET" "/v1/accounts/drivers/" $null) | Where-Object { $_.is_driver } | ForEach-Object { "{0,10}  {1}" -f $_.id, $_.name }
  Write-Host "`nVEICULOS (id / nome / placa):"
  Lista (Chama "GET" "/v1/routes/vehicles/" $null) | Where-Object { -not $_.deleted } | ForEach-Object { "{0,10}  {1}  {2}" -f $_.id, $_.name, $_.license_plate }
  Write-Host "`nUse os IDs em -MotoristaId e -VeiculoId."
  return
}

# ---------------- LIMPAR ----------------
if ($Limpar) {
  $vs = @(); $prox = "/v1/routes/visits/paginated/?planned_date=$Data&page_size=500"
  for ($i = 0; $prox -and $i -lt 20; $i++) {
    $p = Chama "GET" $prox $null
    $vs += @($p.results); $prox = $null
    if ($p.next) { $u = [Uri]$p.next; $prox = $u.PathAndQuery }
  }
  $alvo = @($vs | Where-Object { $_.title -and $_.title.StartsWith($PREFIXO) })
  if (-not $alvo.Count) { Write-Host "Nenhuma visita de teste em $Data."; return }
  Write-Host "Visitas de teste de $Data que serao APAGADAS:"
  $alvo | ForEach-Object { "{0,12}  {1}" -f $_.id, $_.title }
  if ((Read-Host "Digite APAGAR para confirmar") -ne "APAGAR") { Write-Host "Cancelado."; return }
  foreach ($v in $alvo) { Chama "DELETE" ("/v1/routes/visits/" + $v.id + "/") $null | Out-Null; Write-Host "apagada $($v.id)" }
  Write-Host "Pronto. Apague tambem a ROTA de teste na tela do SimpliRoute."
  return
}

# ---------------- CRIAR ----------------
if ($MotoristaId -notmatch '^\d+$' -or $VeiculoId -notmatch '^\d+$') { throw "Informe -MotoristaId e -VeiculoId numericos (veja com -Listar)." }
$veic = Lista (Chama "GET" "/v1/routes/vehicles/" $null) | Where-Object { [string]$_.id -eq $VeiculoId } | Select-Object -First 1
if (-not $veic) { throw "Veiculo $VeiculoId nao encontrado." }
$mot = Lista (Chama "GET" "/v1/accounts/drivers/" $null) | Where-Object { [string]$_.id -eq $MotoristaId } | Select-Object -First 1
if (-not $mot) { throw "Motorista $MotoristaId nao encontrado." }
if (-not $veic.location_start_latitude -or -not $veic.location_start_longitude) { throw "O veiculo nao tem endereco de partida cadastrado; escolha outro." }

$lat = [double]::Parse([string]$veic.location_start_latitude, [Globalization.CultureInfo]::InvariantCulture)
$lng = [double]::Parse([string]$veic.location_start_longitude, [Globalization.CultureInfo]::InvariantCulture)
$endIni = [string]$veic.location_start_address
$nome = "$PREFIXO " + (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")

$visita = [ordered]@{
  title = "$PREFIXO - NAO ATENDER"; address = $endIni; latitude = $lat; longitude = $lng
  order = 1; load = 0; window_start = "08:00:00"; window_end = "20:00:00"; duration = "00:05:00"
  contact_name = "TESTE"; contact_email = ""; reference = "TESTE-FOTO"
  notes = "Visita de teste do app Minha Rota. Pode apagar."
  planned_date = $Data; estimated_time_arrival = "08:30"; estimated_time_departure = "08:35"; request_status = "created"
}
$rota = [ordered]@{
  driver = [string]$MotoristaId; vehicle = [string]$VeiculoId; planned_date = $Data
  total_distance = "0"; total_duration = "00:05:00"
  total_load = 0; total_load_percentage = 0; total_load_2 = 0; total_load_2_percentage = 0; total_load_3 = 0; total_load_3_percentage = 0
  estimated_time_start = "08:00:00"; estimated_time_end = "20:00:00"; request_status = "created"; comment = $null
  location_start_address = $endIni; location_start_latitude = $lat; location_start_longitude = $lng
  location_end_address = $endIni; location_end_latitude = $lat; location_end_longitude = $lng
  visits = @($visita)
}
$plano = [ordered]@{ name = $nome; start_date = $Data; end_date = $Data; routes = @($rota) }

Write-Host "`nMotorista: $($mot.name) ($MotoristaId)   Veiculo: $($veic.name) ($VeiculoId)   Data: $Data"
Write-Host "Visita de teste no endereco de partida do veiculo: $endIni"
if (-not $Executar) {
  Write-Host "`nSIMULACAO (nada foi criado). Corpo que seria enviado a /v1/plans/create-plan/:`n"
  $plano | ConvertTo-Json -Depth 12
  Write-Host "`nPara criar de verdade, repita o comando com -Executar."
  return
}
if ((Read-Host "Criar o plano de teste AGORA no SimpliRoute de producao? (digite SIM)") -ne "SIM") { Write-Host "Cancelado."; return }
$r = Chama "POST" "/v1/plans/create-plan/" $plano
Write-Host "`nPlano criado: $($r.id)  ($($r.name))"
Write-Host "Agora: abra o app Minha Rota com o motorista de teste, toque em 'Iniciar rota' e finalize a visita com foto."
Write-Host "Depois rode:  .\criar-visita-teste.ps1 -Limpar   e apague a rota de teste na tela do SimpliRoute."
