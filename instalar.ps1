# Instala (ou atualiza) o CRM Captacao e cria o atalho na area de trabalho.
# Os dados existentes (pasta "dados") nunca sao sobrescritos.
#
# Instala em %USERPROFILE%\CRM-Captacao (e NAO em AppData): quando este script roda
# a partir de um app da Microsoft Store, o Windows redireciona gravacoes em AppData
# para uma pasta privada do app, invisivel para o atalho da area de trabalho.
$ErrorActionPreference = 'Stop'

$origem  = Join-Path $PSScriptRoot 'crm'
$destino = Join-Path $env:USERPROFILE 'CRM-Captacao'

# Pergunta ao proprio Python onde ele esta. (Em Windows sem Python, "python.exe" pode ser
# apenas um atalho para a Microsoft Store, que nao responde.)
$pythonw = $null
foreach ($cmd in 'py', 'python', 'python3') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { continue }
    $exe = $null
    try { $exe = & $cmd -c "import sys; print(sys.executable if sys.version_info >= (3, 10) else '')" 2>$null } catch {}
    if ($exe) {
        $candidato = Join-Path (Split-Path $exe) 'pythonw.exe'
        if (Test-Path $candidato) { $pythonw = $candidato; break }
    }
}
if (-not $pythonw) {
    Write-Host "Python 3.10 ou mais novo nao encontrado." -ForegroundColor Red
    Write-Host "Instale em https://www.python.org/downloads/ (marque 'Add python.exe to PATH') e rode de novo."
    exit 1
}

New-Item -ItemType Directory -Force $destino | Out-Null
robocopy $origem $destino /E /XD dados __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar arquivos (robocopy $LASTEXITCODE)" }

# Traz o banco da instalacao antiga (AppData), se existir e se ainda nao houver banco no destino.
$bancoAntigo = Join-Path $env:LOCALAPPDATA 'CRM-Captacao\dados\crm.db'
$dadosNovos  = Join-Path $destino 'dados'
if ((Test-Path $bancoAntigo) -and -not (Test-Path (Join-Path $dadosNovos 'crm.db'))) {
    New-Item -ItemType Directory -Force $dadosNovos | Out-Null
    Get-ChildItem (Split-Path $bancoAntigo) -Filter 'crm.db*' | Copy-Item -Destination $dadosNovos
    Write-Host "Dados da instalacao anterior copiados."
}

$desktop = [Environment]::GetFolderPath('Desktop')
# Remove o atalho com o nome antigo
Remove-Item (Join-Path $desktop "CRM Capta$([char]0x00E7)$([char]0x00E3)o.lnk") -ErrorAction SilentlyContinue

# --- Icone do atalho -------------------------------------------------------
# O Windows guarda os icones em cache pelo CAMINHO do arquivo. Se o conteudo de um
# .ico muda mas o nome continua igual, o atalho pode voltar a mostrar a imagem antiga.
# Por isso o icone do atalho tem um nome derivado do proprio conteudo:
# mesma arte -> mesmo nome (nada muda); arte nova -> nome novo (sem cache antigo).
$pastaIcones = Join-Path $destino 'icones'
New-Item -ItemType Directory -Force $pastaIcones | Out-Null
$hash  = (Get-FileHash (Join-Path $origem 'crm.ico') -Algorithm SHA256).Hash.Substring(0, 10).ToLower()
$icone = Join-Path $pastaIcones "eclyra-$hash.ico"
if (-not (Test-Path $icone)) { Copy-Item (Join-Path $origem 'crm.ico') $icone }
Get-ChildItem $pastaIcones -Filter 'eclyra-*.ico' | Where-Object FullName -ne $icone | Remove-Item -ErrorAction SilentlyContinue

# --- Atalho: so e regravado se algo realmente mudou -------------------------
$nome   = 'ECLYRA Technologies'
$caminhoAtalho = Join-Path $desktop "$nome.lnk"
$desejado = @{
    TargetPath       = $pythonw
    Arguments        = '"' + (Join-Path $destino 'server.py') + '"'
    WorkingDirectory = $destino
    IconLocation     = "$icone,0"
    Description      = 'ECLYRA Technologies - CRM de captacao de clientes'
}
$ws     = New-Object -ComObject WScript.Shell
$atalho = $ws.CreateShortcut($caminhoAtalho)
$mudou  = -not (Test-Path $caminhoAtalho)
foreach ($k in $desejado.Keys) {
    if ($atalho.$k -ne $desejado[$k]) { $atalho.$k = $desejado[$k]; $mudou = $true }
}
if ($mudou) {
    $atalho.Save()
    # Avisa o Windows para redesenhar os icones (SHCNE_ASSOCCHANGED)
    Add-Type -Namespace Win -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, IntPtr a, IntPtr b);'
    [Win.Shell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    Write-Host "Atalho atualizado na area de trabalho: $nome"
} else {
    Write-Host "Atalho ja estava correto (nao foi alterado): $nome"
}

Write-Host "Instalado em: $destino"
exit 0
