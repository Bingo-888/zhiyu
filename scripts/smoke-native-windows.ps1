param([Parameter(Mandatory)][string] $Executable)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$Executable = (Resolve-Path -LiteralPath $Executable).Path

function Wait-Control($Process, $Name, $ControlType = $null) {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    $nameCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    $condition = $nameCondition
    if ($ControlType) {
        $typeCondition = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $ControlType)
        $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
    }

    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "知屿提前退出（$($Process.ExitCode)）" }
        if ($Process.MainWindowHandle -ne [IntPtr]::Zero) {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($Process.MainWindowHandle)
            $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -ne $element) { return $element }
        }
        Start-Sleep -Milliseconds 350
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($window) {
        $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        Write-Host ($controls | ForEach-Object { $_.Current.Name } | Join-String -Separator ' / ')
    }
    throw "找不到控件 $Name"
}

function Invoke-Control($Control) {
    $Control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Assert-Checked($Control) {
    $toggle = $Control.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($toggle.Current.ToggleState -ne [System.Windows.Automation.ToggleState]::On) {
        throw "未选中 $($Control.Current.Name)"
    }
}

function Open-Settings($Process, $ExpectedProject) {
    $null = Wait-Control $Process '新建项目' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $Process $ExpectedProject
    Invoke-Control (Wait-Control $Process '设置' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $Process '外观'
    $null = Wait-Control $Process '本地存储'
}

function Set-ProjectName($Process, $Title, $Action) {
    $inputControl = Wait-Control $Process '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    $inputControl.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Title)
    Start-Sleep -Milliseconds 300
    Invoke-Control (Wait-Control $Process $Action)
    $null = Wait-Control $Process "重命名 $Title"
}

$previousSmoke = $env:ZHIYU_STORAGE_SMOKE
$id = [guid]::NewGuid().ToString("N")
$parent = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Zhiyu\smoke'))
$root = Join-Path $parent $id
$options = @('MD3', '深色', '减弱动效')
$radio = [System.Windows.Automation.ControlType]::RadioButton
$app = $null
$null = New-Item -ItemType Directory -Path $root
try {
    $env:ZHIYU_STORAGE_SMOKE = $id
    foreach ($folder in 'sources', 'covers') {
        $null = New-Item -ItemType Directory -Path (Join-Path $root $folder)
        Set-Content -LiteralPath (Join-Path $root "$folder\orphan") -Value 'fixture'
    }
    $app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    Invoke-Control (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button))
    if (-not (Test-Path -LiteralPath "$root\zhiyu.db")) { throw '测试数据库未创建' }
    Set-ProjectName $app '代数' '创建'
    Invoke-Control (Wait-Control $app '重命名 代数')
    Set-ProjectName $app '线性代数' '保存'
    Open-Settings $app '线性代数'
    Invoke-Control (Wait-Control $app '清理残留')
    Invoke-Control (Wait-Control $app '清理')
    $null = Wait-Control $app '已清理 2 项残留数据'
    if ((Test-Path "$root\sources\orphan") -or (Test-Path "$root\covers\orphan")) {
        throw '资料或封面残留未删除'
    }
    foreach ($name in $options) {
        Invoke-Control (Wait-Control $app $name $radio)
        Start-Sleep -Milliseconds 300
        Assert-Checked (Wait-Control $app $name $radio)
    }

    if (-not $app.CloseMainWindow()) { throw '无法关闭知屿' }
    if (-not $app.WaitForExit(10000)) { throw '知屿未关闭' }
    $app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    Invoke-Control (Wait-Control $app '删除 线性代数')
    if ((Wait-Control $app '确认删除').Current.IsEnabled) { throw '未确认时不应允许删除' }
    Invoke-Control (Wait-Control $app '我已知晓，删除后无法恢复')
    Start-Sleep -Milliseconds 300
    Invoke-Control (Wait-Control $app '确认删除')
    Open-Settings $app '暂无项目'
    foreach ($name in $options) { Assert-Checked (Wait-Control $app $name $radio) }
} finally {
    $env:ZHIYU_STORAGE_SMOKE = $previousSmoke
    if ($app -and -not $app.HasExited) {
        Stop-Process -Id $app.Id
        $app.WaitForExit()
    }
    $resolved = (Resolve-Path -LiteralPath $root).Path
    if ((Split-Path $resolved) -eq $parent -and (Split-Path $resolved -Leaf) -eq $id) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
