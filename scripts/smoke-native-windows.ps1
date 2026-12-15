param([Parameter(Mandatory)][string] $Executable)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Win32Click { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam); }'
$Executable = (Resolve-Path -LiteralPath $Executable).Path

function Get-MainWindow($Process) {
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $pidCond = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $Process.Id)
    $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
    foreach ($win in $windows) {
        if ($win.Current.Name -eq '知屿') { return $win }
    }
    if ($Process.MainWindowHandle -ne [IntPtr]::Zero) {
        return [System.Windows.Automation.AutomationElement]::FromHandle($Process.MainWindowHandle)
    }
    return $null
}

function Wait-Control($Process, $Name, $ControlType = $null, [int]$TimeoutSeconds = 45) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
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
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -ne $element) { return $element }
        }
        Start-Sleep -Milliseconds 350
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($window) {
        $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        Write-Host (($controls | ForEach-Object { $_.Current.Name }) -join ' / ')
    }
    throw "找不到控件 $Name"
}

function Wait-ControlLike($Process, $Pattern, [int]$TimeoutSeconds = 45) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "知屿提前退出（$($Process.ExitCode)）" }
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            $controls = $window.FindAll(
                [System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition)
            $match = $controls | Where-Object { $_.Current.Name -like $Pattern } | Select-Object -First 1
            if ($null -ne $match) { return $match }
        }
        Start-Sleep -Milliseconds 350
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "找不到名称匹配 $Pattern 的控件"
}

function Wait-ProcessWindow($Process, [string]$TitleSubstring, [int]$TimeoutSeconds = 30) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $pidCond = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $Process.Id)
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "知屿提前退出（$($Process.ExitCode)）" }
        $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
        foreach ($win in $windows) {
            if ($win.Current.Name -like "*$TitleSubstring*") { return $win }
        }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
    Write-Host ("[smoke-windows] " + (($windows | ForEach-Object { "'$($_.Current.Name)'($($_.Current.ClassName))" }) -join ', '))
    throw "找不到窗口 $TitleSubstring"
}

function Wait-WindowGone($Process, [string]$TitleSubstring, [int]$TimeoutSeconds = 20) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $pidCond = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $Process.Id)
    do {
        $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidCond)
        $found = $false
        foreach ($win in $windows) {
            if ($win.Current.Name -like "*$TitleSubstring*") { $found = $true; break }
        }
        if (-not $found) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "窗口未关闭：$TitleSubstring"
}

function Wait-Descendant($RootElement, $Condition, [int]$TimeoutSeconds = 30) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $el = $RootElement.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $Condition)
        if ($null -ne $el) { return $el }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "找不到子控件"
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

function Assert-HitTarget($Control) {
    $rect = $Control.Current.BoundingRectangle
    if ($rect.Width -lt 44 -or $rect.Height -lt 44) {
        throw "命中区不足 44x44：$($Control.Current.Name) $($rect.Width)x$($rect.Height)"
    }
}

function Select-SettingsCategory($Process, $Name) {
    $window = Get-MainWindow $Process
    $backCondition = [System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::NameProperty, '返回设置分类'),
        [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button))
    $back = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $backCondition)
    if ($null -ne $back) {
        Invoke-Control $back
    }
    Invoke-Control (Wait-Control $Process $Name ([System.Windows.Automation.ControlType]::Button))
}

function Open-Settings($Process, $ExpectedProject) {
    $null = Wait-Control $Process '新建项目' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $Process $ExpectedProject
    Invoke-Control (Wait-Control $Process '设置' ([System.Windows.Automation.ControlType]::TabItem))
    Select-SettingsCategory $Process '外观'
    $null = Wait-Control $Process '当前生效结果'
}

function Set-ProjectName($Process, $Title, $Action) {
    $inputControl = Wait-Control $Process '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    $inputControl.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Title)
    Start-Sleep -Milliseconds 300
    Invoke-Control (Wait-Control $Process $Action)
    $null = Wait-Control $Process "重命名 $Title"
}

function New-SmokePdf([string]$Path) {
    $objects = @(
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    )
    foreach ($line in @('Linear Algebra Page 1', 'Vector Space Page 2')) {
        $stream = "BT /F1 14 Tf 24 300 Td ($line) Tj ET"
        $objects += "<< /Length $([Text.Encoding]::ASCII.GetByteCount($stream)) >>`nstream`n$stream`nendstream"
    }
    $sb = [Text.StringBuilder]::new()
    [void]$sb.Append("%PDF-1.4`n")
    $offsets = @()
    for ($i = 0; $i -lt $objects.Count; $i++) {
        $offsets += $sb.Length
        [void]$sb.Append("$($i + 1) 0 obj`n$($objects[$i])`nendobj`n")
    }
    $start = $sb.Length
    [void]$sb.Append("xref`n0 $($objects.Count + 1)`n0000000000 65535 f `n")
    foreach ($off in $offsets) {
        [void]$sb.Append("$($off.ToString('D10')) 00000 n `n")
    }
    [void]$sb.Append("trailer`n<< /Size $($objects.Count + 1) /Root 1 0 R >>`nstartxref`n$start`n%%EOF")
    [IO.File]::WriteAllBytes($Path, [Text.Encoding]::ASCII.GetBytes($sb.ToString()))
}

$previousSmoke = $env:ZHIYU_STORAGE_SMOKE
$id = [guid]::NewGuid().ToString("N")
$parent = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Zhiyu\smoke'))
$root = Join-Path $parent $id
$options = @('圆润', '深色', '减弱动效')
$radio = [System.Windows.Automation.ControlType]::RadioButton
$app = $null
$null = New-Item -ItemType Directory -Path $root
try {
    $env:ZHIYU_STORAGE_SMOKE = $id
    foreach ($folder in 'sources', 'covers') {
        $null = New-Item -ItemType Directory -Path (Join-Path $root $folder)
        Set-Content -LiteralPath (Join-Path $root "$folder\orphan") -Value 'fixture'
    }
    $pdfFixture = Join-Path $root 'smoke-book.pdf'
    New-SmokePdf $pdfFixture

    $app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    Invoke-Control (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button))
    if (-not (Test-Path -LiteralPath "$root\zhiyu.db")) { throw '测试数据库未创建' }
    $dialogWindow = Get-MainWindow $app
    $dialogWindowRect = $dialogWindow.Current.BoundingRectangle
    $dialogInput = Wait-Control $app '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    $dialogInputRect = $dialogInput.Current.BoundingRectangle
    if ($dialogInputRect.Top -lt ($dialogWindowRect.Top + $dialogWindowRect.Height * 0.15) -or
        $dialogInputRect.Bottom -gt ($dialogWindowRect.Bottom - $dialogWindowRect.Height * 0.15)) {
        throw "居中对话框的输入框应位于窗口中段：$($dialogInputRect.Top)-$($dialogInputRect.Bottom) / $($dialogWindowRect.Top)-$($dialogWindowRect.Bottom)"
    }
    Set-ProjectName $app '代数' '创建'
    $null = Wait-Control $app '已完成 0 / 0 个任务点'
    $null = Wait-Control $app '资料 0'
    $null = Wait-Control $app '章节 0'
    $null = Wait-Control $app '到期卡片 0'
    Assert-HitTarget (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button))
    Assert-HitTarget (Wait-Control $app '代数' ([System.Windows.Automation.ControlType]::Button))
    Assert-HitTarget (Wait-Control $app '重命名 代数')
    Assert-HitTarget (Wait-Control $app '删除 代数')
    Invoke-Control (Wait-Control $app '重命名 代数')
    Set-ProjectName $app '线性代数' '保存'
    Assert-HitTarget (Wait-Control $app '重命名 线性代数')
    Assert-HitTarget (Wait-Control $app '删除 线性代数')
    Open-Settings $app '线性代数'
    Select-SettingsCategory $app '本地存储'
    Invoke-Control (Wait-Control $app '清理残留')
    Invoke-Control (Wait-Control $app '清理')
    $null = Wait-Control $app '已清理 2 项残留数据'
    if ((Test-Path "$root\sources\orphan") -or (Test-Path "$root\covers\orphan")) {
        throw '资料或封面残留未删除'
    }
    Select-SettingsCategory $app '外观'
    foreach ($name in $options) {
        Invoke-Control (Wait-Control $app $name $radio)
        Start-Sleep -Milliseconds 300
        Assert-Checked (Wait-Control $app $name $radio)
    }
    Select-SettingsCategory $app '阅读偏好'
    Invoke-Control (Wait-Control $app '黑体' $radio)
    Start-Sleep -Milliseconds 300
    Assert-Checked (Wait-Control $app '黑体' $radio)
    Write-Host '[smoke] opening project'

    # 打开项目并导入 PDF、建任务点，验证 Windows 独立阅读窗口与实时任务点同步
    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    Invoke-Control (Wait-Control $app '线性代数' ([System.Windows.Automation.ControlType]::Button))
    Write-Host '[smoke] opening sources tab'
    Invoke-Control (Wait-Control $app '更多' ([System.Windows.Automation.ControlType]::Button))
    Invoke-Control (Wait-Control $app '导入资料' ([System.Windows.Automation.ControlType]::Button))
    Write-Host '[smoke] clicking import'
    Invoke-Control (Wait-Control $app '导入资料' ([System.Windows.Automation.ControlType]::Button))

    $appScope = [System.Windows.Automation.AutomationElement]::RootElement
    $pidCond = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $app.Id)
    $dialogWin = $null
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    while ([DateTime]::UtcNow -lt $deadline -and $null -eq $dialogWin) {
        $wins = $appScope.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.AndCondition]::new(
            $pidCond,
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
        ))
        foreach ($w in $wins) {
            if ($w.Current.Name -and $w.Current.Name -ne '知屿') {
                $editCheck = $w.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.AndCondition]::new(
                    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit),
                    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1148')
                ))
                if ($null -ne $editCheck) { $dialogWin = $w; break }
            }
        }
        if ($null -eq $dialogWin) { Start-Sleep -Milliseconds 250 }
    }
    if ($null -eq $dialogWin) { throw '找不到文件选择对话框' }
    $fileEdit = Wait-Descendant $dialogWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1148')
    )) 10
    Write-Host '[smoke] filling file dialog'
    $fileEdit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($pdfFixture)
    Start-Sleep -Milliseconds 300
    Write-Host '[smoke] confirming file dialog'
    $openBtn = Wait-Descendant $dialogWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
    )) 10
    Write-Host "[smoke] openBtn: name=$($openBtn.Current.Name) enabled=$($openBtn.Current.IsEnabled)"
    $btnHwnd = [IntPtr]$openBtn.Current.NativeWindowHandle
    if ($btnHwnd -ne [IntPtr]::Zero) {
        [void][Win32Click]::PostMessage($btnHwnd, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
    } else {
        Invoke-Control $openBtn
    }

    Write-Host '[smoke] waiting pdf meta'
    $null = Wait-Control $app 'smoke-book.pdf'
    $null = Wait-ControlLike $app '2 页*'
    Invoke-Control (Wait-Control $app '目录' ([System.Windows.Automation.ControlType]::Button))
    Assert-HitTarget (Wait-Control $app '新建章节' ([System.Windows.Automation.ControlType]::Button))
    Invoke-Control (Wait-Control $app '新建章节' ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $app '章节名称' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('第一章')
    Start-Sleep -Milliseconds 200
    Invoke-Control (Wait-Control $app '创建' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '第一章'
    $null = Wait-Control $app '已完成 0 / 0 个任务点'

    Invoke-Control (Wait-Control $app '添加任务点' ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $app '资料任务名称' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('读完讲义')
    (Wait-Control $app '学习范围' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('1-2')
    Start-Sleep -Milliseconds 200
    Invoke-Control (Wait-Control $app '创建' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '读完讲义'
    $null = Wait-Control $app '已完成 0 / 1 个任务点'
    Assert-HitTarget (Wait-Control $app '收起章节「第一章」' ([System.Windows.Automation.ControlType]::Button))
    Assert-HitTarget (Wait-Control $app '章节「第一章」的更多操作' ([System.Windows.Automation.ControlType]::Button))

    Write-Host '[smoke] opening reader window'
    Invoke-Control (Wait-Control $app '首页' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '已完成 0 / 1'
    Invoke-Control (Wait-Control $app '阅读' ([System.Windows.Automation.ControlType]::Button))

    $readerWin = Wait-ProcessWindow $app '知屿阅读' 30
    $mainUiWin = Get-MainWindow $app
    if ($null -ne $mainUiWin -and $readerWin.Current.NativeWindowHandle -eq $mainUiWin.Current.NativeWindowHandle) {
        throw '阅读器未在独立窗口打开'
    }
    Write-Host '[smoke] reader window found, waiting for document load'
    # 等到阅读器完成 PDF 加载并启用工具栏按钮（此时 engine.stepPage 已就绪，避免过早点击变成空操作）。
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.AndCondition]::new(
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '用 AI 学习本页'),
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::IsEnabledProperty, $true)
        )
    )) 30
    Write-Host '[smoke] checking reader panels, fullscreen and live appearance shell'
    $navBtn = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '阅读导航')
    )) 15
    Assert-HitTarget $navBtn
    Invoke-Control $navBtn
    $closeNav = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '关闭阅读导航')
    )) 15
    Invoke-Control $closeNav
    Start-Sleep -Milliseconds 350
    $fullscreenBtn = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '全屏')
    )) 15
    Assert-HitTarget $fullscreenBtn
    Invoke-Control $fullscreenBtn
    $exitFullscreen = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '退出全屏')
    )) 15
    Invoke-Control $exitFullscreen
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '全屏')
    )) 15
    $nextBtn = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '下一页')
    )) 30
    Invoke-Control $nextBtn

    # 独立阅读窗口保持开启时，主窗口实时同步进度与任务点完成状态。
    # 同步依赖主窗口重载：先把主窗口带到前台触发焦点同步，慢速 runner 上给足等待。
    Write-Host '[smoke] checking live sync on main window'
    try { $mainUiWin.SetFocus() } catch {}
    $null = Wait-Control $app '已完成 1 / 1' $null 90

    # 从独立阅读窗口把当前页送入所属项目助手，不配置模型也应显示草稿。
    Write-Host '[smoke] sending PDF page to project assistant'
    $studyBtn = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '用 AI 学习本页')
    )) 15
    Invoke-Control $studyBtn
    Wait-WindowGone $app '知屿阅读' 20
    $composer = Wait-Control $app '给 AI 助手发消息' ([System.Windows.Automation.ControlType]::Edit)
    $draft = $composer.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($draft -notmatch 'smoke-book\.pdf' -or $draft -notmatch '第 2 页' -or $draft -notmatch 'Vector Space Page 2') {
        throw "AI 草稿没有包含第二页摘录：$draft"
    }
    $null = Wait-Control $app '逐次确认'
    $null = Wait-Control $app '模型未配置'
    Invoke-Control (Wait-Control $app '关闭 AI 助手' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '已完成 1 / 1' $null 90
    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))

    $mainClose = Get-MainWindow $app
    if ($null -ne $mainClose) {
        $mainClose.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
    } elseif (-not $app.CloseMainWindow()) {
        throw '无法关闭知屿'
    }
    if (-not $app.WaitForExit(10000)) { throw '知屿未关闭' }
    $app = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    $null = Wait-Control $app '已完成 1 / 1 个任务点'
    $null = Wait-Control $app '资料 1'
    $null = Wait-Control $app '章节 1'
    $null = Wait-Control $app '到期卡片 0'
    Invoke-Control (Wait-Control $app '删除 线性代数')
    if ((Wait-Control $app '确认删除').Current.IsEnabled) { throw '未确认时不应允许删除' }
    $null = Wait-Control $app '资料 1 份（含本地文件与封面）'
    $null = Wait-Control $app '章节 1 个 · 任务点 1 个'
    Invoke-Control (Wait-Control $app '我已知晓，删除后无法恢复')
    Start-Sleep -Milliseconds 300
    Invoke-Control (Wait-Control $app '确认删除')
    Open-Settings $app '暂无项目'
    foreach ($name in $options) { Assert-Checked (Wait-Control $app $name $radio) }
    Select-SettingsCategory $app '阅读偏好'
    Assert-Checked (Wait-Control $app '黑体' $radio)
} catch {
    Write-Host "[smoke-error] $($_.Exception.Message)"
    throw
} finally {
    $env:ZHIYU_STORAGE_SMOKE = $previousSmoke
    if ($app -and -not $app.HasExited) {
        Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
        $app.WaitForExit()
    }
    $resolved = (Resolve-Path -LiteralPath $root -ErrorAction SilentlyContinue).Path
    if ($resolved -and (Split-Path $resolved) -eq $parent -and (Split-Path $resolved -Leaf) -eq $id) {
        for ($retry = 0; $retry -lt 10; $retry++) {
            Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction SilentlyContinue
            if (-not (Test-Path -LiteralPath $resolved)) { break }
            Start-Sleep -Milliseconds 400
        }
    }
}
