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

function Open-Settings($Process) {
    $null = Wait-Control $Process '暂无项目'
    Invoke-Control (Wait-Control $Process '设置' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $Process '外观'
}

$options = @('MD3', '深色', '减弱动效')
$radio = [System.Windows.Automation.ControlType]::RadioButton
$app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
try {
    Open-Settings $app
    foreach ($name in $options) {
        Invoke-Control (Wait-Control $app $name $radio)
        Start-Sleep -Milliseconds 300
        Assert-Checked (Wait-Control $app $name $radio)
    }

    if (-not $app.CloseMainWindow()) { throw '无法关闭知屿' }
    if (-not $app.WaitForExit(10000)) { throw '知屿未关闭' }
    $app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    Open-Settings $app
    foreach ($name in $options) { Assert-Checked (Wait-Control $app $name $radio) }
} finally {
    if (-not $app.HasExited) { Stop-Process -Id $app.Id }
}
