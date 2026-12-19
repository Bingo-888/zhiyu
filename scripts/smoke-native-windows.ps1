param(
    [Parameter(Mandatory)][string] $Executable,
    [string] $ArtifactDir = (Join-Path (Split-Path $PSScriptRoot -Parent) '.artifacts\native-windows')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Win32Click {
    public const int SW_MAXIMIZE = 3;
    public const int SW_RESTORE = 9;
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
'@
$Executable = (Resolve-Path -LiteralPath $Executable).Path
$ArtifactDir = [IO.Path]::GetFullPath($ArtifactDir)
$null = New-Item -ItemType Directory -Path $ArtifactDir -Force
$script:Results = [System.Collections.Generic.List[object]]::new()
$script:Matrix = [ordered]@{
    platform = 'windows'
    modes = [System.Collections.Generic.List[object]]::new()
    checks = $script:Results
    status = 'running'
}
$script:CurrentMode = [ordered]@{
    id = 'setup'
    width = $null
    style = $null
    theme = $null
    motion = $null
    fontScale = 1.0
}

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
            $element = $null
            try { $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition) } catch { $element = $null }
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
            $match = $null
            try {
                $controls = $window.FindAll(
                    [System.Windows.Automation.TreeScope]::Descendants,
                    [System.Windows.Automation.Condition]::TrueCondition)
                $match = $controls | Where-Object { $_.Current.Name -like $Pattern } | Select-Object -First 1
            } catch { $match = $null }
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
    try {
        $Control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    } catch {
        try {
            $current = $Control.Current
            $patterns = ($Control.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }) -join ', '
            Write-Host "[smoke-invoke] control='$($current.Name)' type=$($current.ControlType.ProgrammaticName) class='$($current.ClassName)' framework='$($current.FrameworkId)' offscreen=$($current.IsOffscreen) enabled=$($current.IsEnabled) patterns=[$patterns]"
        } catch {}
        throw
    }
}

function Expand-Control($Control) {
    $Control.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
}

function Toggle-Control($Control) {
    $Control.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle()
}

function Assert-Checked($Control) {
    $toggle = $Control.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($toggle.Current.ToggleState -ne [System.Windows.Automation.ToggleState]::On) {
        throw "未选中 $($Control.Current.Name)"
    }
}

function Assert-HitTarget($Control) {
    $rect = $Control.Current.BoundingRectangle
    if (-not (Test-UiRectFinite $rect)) {
        throw "控件边界无效：$($Control.Current.Name) $(Format-UiRect $rect)"
    }
    if ($rect.Width -lt 44 -or $rect.Height -lt 44) {
        throw "命中区不足 44x44：$($Control.Current.Name) $($rect.Width)x$($rect.Height)"
    }
}

function Save-Results {
    $json = $script:Matrix | ConvertTo-Json -Depth 12
    [IO.File]::WriteAllText((Join-Path $ArtifactDir 'results.json'), "$json`n", [Text.UTF8Encoding]::new($false))
}

function Assert-Check([string]$Name, [bool]$Condition, [string]$Detail) {
    $entry = [ordered]@{
        name = $Name
        passed = $Condition
        detail = $Detail
        context = $script:CurrentMode
    }
    $script:Results.Add($entry)
    Save-Results
    if (-not $Condition) { throw $Detail }
}

function Format-UiCoordinate([double]$Value) {
    if ([double]::IsNaN($Value)) { return 'NaN' }
    if ([double]::IsPositiveInfinity($Value)) { return '∞' }
    if ([double]::IsNegativeInfinity($Value)) { return '-∞' }
    return ([Math]::Round($Value, 2)).ToString(
        '0.##',
        [Globalization.CultureInfo]::InvariantCulture
    )
}

function Test-UiRectFinite($Rect) {
    foreach ($value in @($Rect.Left, $Rect.Top, $Rect.Width, $Rect.Height)) {
        $number = [double]$value
        if ([double]::IsNaN($number) -or [double]::IsInfinity($number)) { return $false }
    }
    return $true
}

function Format-UiRect($Rect) {
    return '{0},{1},{2},{3}' -f (
        (Format-UiCoordinate ([double]$Rect.Left)),
        (Format-UiCoordinate ([double]$Rect.Top)),
        (Format-UiCoordinate ([double]$Rect.Width)),
        (Format-UiCoordinate ([double]$Rect.Height))
    )
}

function ConvertTo-SmokeMetric([double]$Value) {
    if ([double]::IsNaN($Value) -or [double]::IsInfinity($Value) -or
        [Math]::Abs($Value) -gt [int]::MaxValue) {
        return Format-UiCoordinate $Value
    }
    return [int][Math]::Round($Value)
}

function Save-WindowTree($Window, [string]$Name) {
    if ($null -eq $Window) { return }
    $controls = $Window.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition)
    $lines = foreach ($control in $controls) {
        $rect = $control.Current.BoundingRectangle
        "{0}`t{1}`t{2}`t{3}`toffscreen={4}" -f (
            $control.Current.ControlType.ProgrammaticName,
            $control.Current.Name,
            $control.Current.AutomationId,
            (Format-UiRect $rect),
            $control.Current.IsOffscreen
        )
    }
    [IO.File]::WriteAllLines((Join-Path $ArtifactDir "$Name.txt"), $lines, [Text.UTF8Encoding]::new($false))
}

function Save-WindowScreenshot($Process, [string]$Name) {
    $window = Get-MainWindow $Process
    if ($null -eq $window) { throw "无法截图：主窗口不存在 ($Name)" }
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    $rect = [Win32Click+RECT]::new()
    if (-not [Win32Click]::GetWindowRect($hwnd, [ref]$rect)) {
        throw "GetWindowRect 失败：$Name"
    }
    $width = [Math]::Max(1, $rect.Right - $rect.Left)
    $height = [Math]::Max(1, $rect.Bottom - $rect.Top)
    $bitmap = [System.Drawing.Bitmap]::new($width, $height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $hdc = $graphics.GetHdc()
    $captured = $false
    try {
        $captured = [Win32Click]::PrintWindow($hwnd, $hdc, 2)
    } finally {
        $graphics.ReleaseHdc($hdc)
    }
    if (-not $captured) {
        $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, [System.Drawing.Size]::new($width, $height))
    }
    $path = Join-Path $ArtifactDir "$Name.png"
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
    Save-WindowTree $window $Name
    return $path
}

function Record-Mode(
    $Process,
    [string]$Id,
    [int]$Width,
    [string]$Style,
    [string]$Theme,
    [string]$Motion,
    [double]$FontScale = 1.0
) {
    $window = Get-MainWindow $Process
    $actualWidth = ConvertTo-SmokeMetric ([double]$window.Current.BoundingRectangle.Width)
    $shot = Save-WindowScreenshot $Process $Id
    $mode = [ordered]@{
        id = $Id
        width = $Width
        actualWidth = $actualWidth
        style = $Style
        theme = $Theme
        motion = $Motion
        fontScale = $FontScale
        screenshot = (Split-Path $shot -Leaf)
    }
    $script:Matrix.modes.Add($mode)
    $script:CurrentMode = $mode
    Save-Results
}

function Resize-AppWindow($Process, [int]$Width, [int]$Height = 820, [int]$MinAcceptedWidth = 0) {
    $window = Get-MainWindow $Process
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    if ([Win32Click]::IsZoomed($hwnd)) {
        [void][Win32Click]::ShowWindow($hwnd, [Win32Click]::SW_RESTORE)
        $restoreDeadline = [DateTime]::UtcNow.AddSeconds(5)
        $restored = $false
        do {
            Start-Sleep -Milliseconds 150
            $window = Get-MainWindow $Process
            $hwnd = [IntPtr]$window.Current.NativeWindowHandle
            $restored = -not [Win32Click]::IsZoomed($hwnd)
        } while (-not $restored -and [DateTime]::UtcNow -lt $restoreDeadline)
        if (-not $restored) { throw "无法在调整窗口前恢复普通状态到 ${Width}px" }
    }
    $rect = $window.Current.BoundingRectangle
    if (-not (Test-UiRectFinite $rect)) {
        throw "无法调整窗口：当前边界无效 $(Format-UiRect $rect)"
    }
    if (-not [Win32Click]::MoveWindow($hwnd, [int]$rect.Left, [int]$rect.Top, $Width, $Height, $true)) {
        throw "无法调整窗口到 ${Width}x${Height}"
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(8)
    $actual = $null
    $clampedCandidate = $null
    do {
        Start-Sleep -Milliseconds 250
        $window = Get-MainWindow $Process
        $currentRect = $window.Current.BoundingRectangle
        $actual = $currentRect.Width
        if (Test-UiRectFinite $currentRect) {
            $rounded = [int][Math]::Round($actual)
            if ([Math]::Abs($rounded - $Width) -le 20) { return $rounded }
            if ($MinAcceptedWidth -gt 0 -and
                $rounded -ge $MinAcceptedWidth -and
                $rounded -lt ($Width - 20)) {
                if ($null -ne $clampedCandidate -and
                    [Math]::Abs($rounded - $clampedCandidate) -le 1) {
                    return $rounded
                }
                $clampedCandidate = $rounded
            } else {
                $clampedCandidate = $null
            }
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "窗口未调整到 ${Width}px：实际 $(ConvertTo-SmokeMetric ([double]$actual))px"
}

function Maximize-AppWindow($Process, [int]$MinAcceptedWidth = 1008, [int]$TimeoutSeconds = 10) {
    $window = Get-MainWindow $Process
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    if ($hwnd -eq [IntPtr]::Zero) { throw '无法最大化窗口：窗口句柄无效' }
    [void][Win32Click]::ShowWindow($hwnd, [Win32Click]::SW_MAXIMIZE)
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $actual = $null
    $stableWidth = $null
    do {
        Start-Sleep -Milliseconds 250
        $window = Get-MainWindow $Process
        $currentHwnd = [IntPtr]$window.Current.NativeWindowHandle
        $currentRect = $window.Current.BoundingRectangle
        $actual = $currentRect.Width
        if ((Test-UiRectFinite $currentRect) -and [Win32Click]::IsZoomed($currentHwnd)) {
            $rounded = [int][Math]::Round($actual)
            if ($rounded -ge $MinAcceptedWidth) {
                if ($null -ne $stableWidth -and [Math]::Abs($rounded - $stableWidth) -le 1) {
                    return $rounded
                }
                $stableWidth = $rounded
            } else {
                $stableWidth = $null
            }
        } else {
            $stableWidth = $null
        }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "最大化后窗口宽度不足 ${MinAcceptedWidth}px：实际 $(ConvertTo-SmokeMetric ([double]$actual))px"
}

function Assert-NavigationMode(
    $Process,
    [ValidateSet('compactRail', 'expandedSidebar')][string]$Expected,
    [int]$TimeoutSeconds = 10
) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $nameCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, '设置')
    $typeCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::TabItem)
    $condition = [System.Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
    $ok = $false
    $detail = '尚未找到设置导航项'
    do {
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            $settings = $window.FindFirst(
                [System.Windows.Automation.TreeScope]::Descendants,
                $condition)
            if ($null -ne $settings) {
                $windowRect = $window.Current.BoundingRectangle
                $rect = $settings.Current.BoundingRectangle
                if ((Test-UiRectFinite $windowRect) -and (Test-UiRectFinite $rect)) {
                    if ($Expected -eq 'compactRail') {
                        $ok = $rect.Width -le 100 -and ($rect.Left - $windowRect.Left) -le 48
                        $detail = "compact rail tab width=$($rect.Width), leftOffset=$($rect.Left - $windowRect.Left), window=$($windowRect.Width)"
                    } else {
                        $ok = $rect.Width -ge 150
                        $detail = "expanded tab width=$($rect.Width), window=$($windowRect.Width)"
                    }
                } else {
                    $detail = "无法判断导航布局：window=$(Format-UiRect $windowRect), tab=$(Format-UiRect $rect)"
                }
            }
        }
        if (-not $ok) { Start-Sleep -Milliseconds 250 }
    } while (-not $ok -and [DateTime]::UtcNow -lt $deadline)
    if (-not $ok) {
        $detail = "$detail（等待 ${TimeoutSeconds} 秒后仍未达到 $Expected）"
    }
    Assert-Check "windows-$Expected-layout" $ok $detail
}

function Set-CompactAppWindow($Process) {
    $null = Resize-AppWindow $Process 800 820
    Assert-NavigationMode $Process 'compactRail'
}

function Assert-ClickablesInBounds($Process, [string]$Label) {
    # 系统字号/窗口宽度切换后，UIA 的边框缓存可能短暂保留旧布局坐标。
    # 在有界时间内重读真实控件矩形，直到布局稳定；超限仍逐控件失败，不放宽边界。
    $deadline = [DateTime]::UtcNow.AddSeconds(6)
    do {
        Start-Sleep -Milliseconds 250
        $window = Get-MainWindow $Process
        $windowRect = $window.Current.BoundingRectangle
        if (-not (Test-UiRectFinite $windowRect)) {
            throw "无法检查可点击控件：窗口边界无效 $(Format-UiRect $windowRect)"
        }
        $controls = $window.FindAll(
            [System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        $outside = [System.Collections.Generic.List[string]]::new()
        foreach ($control in $controls) {
            $type = $control.Current.ControlType
            if ($type -ne [System.Windows.Automation.ControlType]::Button -and
                $type -ne [System.Windows.Automation.ControlType]::TabItem) {
                continue
            }
            if ($control.Current.IsOffscreen) { continue }
            $rect = $control.Current.BoundingRectangle
            if (-not (Test-UiRectFinite $rect)) { continue }
            if ($rect.Width -le 0 -or $rect.Height -le 0) { continue }
            if ($rect.Left -lt ($windowRect.Left - 2) -or
                $rect.Right -gt ($windowRect.Right + 2) -or
                $rect.Top -lt ($windowRect.Top - 2) -or
                $rect.Bottom -gt ($windowRect.Bottom + 2)) {
                $outside.Add("$($control.Current.Name)=$(Format-UiRect $rect)")
            }
        }
    } while ($outside.Count -gt 0 -and [DateTime]::UtcNow -lt $deadline)
    Assert-Check $Label ($outside.Count -eq 0) (
        "超出窗口 $(ConvertTo-SmokeMetric ([double]$windowRect.Width))x$(ConvertTo-SmokeMetric ([double]$windowRect.Height)) 的控件：$($outside -join '; ')"
    )
}

function Get-SystemTextScale {
    $value = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Accessibility' -Name 'TextScaleFactor' -ErrorAction SilentlyContinue).TextScaleFactor
    if ($null -eq $value) { return 100 }
    return [int]$value
}

function Set-SystemTextScale([int]$Percent) {
    $path = 'HKCU:\Software\Microsoft\Accessibility'
    if (-not (Test-Path -LiteralPath $path)) { $null = New-Item -Path $path -Force }
    New-ItemProperty -Path $path -Name 'TextScaleFactor' -Value $Percent -PropertyType DWord -Force | Out-Null
    $result = [UIntPtr]::Zero
    [void][Win32Click]::SendMessageTimeout(
        [IntPtr]0xffff, [uint32]0x001A, [UIntPtr]::Zero, 'Accessibility',
        [uint32]2, [uint32]1000, [ref]$result)
}

function Send-AppKeys($Process, [string]$Keys, $Target = $null) {
    $window = $null
    if ($null -ne $Target) {
        $window = Get-UiOwnerWindow $Target
    } else {
        $window = Get-MainWindow $Process
    }
    if ($null -eq $window) { throw "无法定位按键目标窗口：$Keys" }
    $hwnd = [IntPtr]$window.Current.NativeWindowHandle
    if ($hwnd -eq [IntPtr]::Zero) { throw "按键目标窗口没有有效句柄：$Keys" }
    [void][Win32Click]::SetForegroundWindow($hwnd)
    if ($null -ne $Target) {
        $Target.SetFocus()
    } else {
        $window.SetFocus()
    }
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.SendKeys]::SendWait($Keys)
}

function Wait-ElementFocused($Control, [int]$TimeoutSeconds = 8) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        if ($Control.Current.HasKeyboardFocus) { return }
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "控件未获得键盘焦点：$($Control.Current.Name)"
}

function Get-UiOwnerWindow($Element) {
    $cursor = $Element
    while ($null -ne $cursor) {
        try {
            if ($cursor.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window) {
                return $cursor
            }
            $cursor = [System.Windows.Automation.TreeWalker]::RawViewWalker.GetParent($cursor)
        } catch {
            return $null
        }
    }
    return $null
}

function Test-UiElementVisible($Element) {
    if ($null -eq $Element) { return $false }
    try {
        if ($Element.Current.IsOffscreen) { return $false }
        $ownerWindow = Get-UiOwnerWindow $Element
        if ($null -eq $ownerWindow) { return $false }
        $handle = [IntPtr]$ownerWindow.Current.NativeWindowHandle
        if ($handle -eq [IntPtr]::Zero) { return $false }
        return [Win32Click]::IsWindowVisible($handle)
    } catch {
        return $false
    }
}

function Wait-ControlGone($Process, [string]$Name, $ControlType = $null, [int]$TimeoutSeconds = 12) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            $condition = [System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
            if ($ControlType) {
                $condition = [System.Windows.Automation.AndCondition]::new(
                    $condition,
                    [System.Windows.Automation.PropertyCondition]::new(
                        [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $ControlType))
            }
            $el = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
            if ($null -eq $el -or -not (Test-UiElementVisible $el)) { return }
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "控件未消失：$Name"
}

function Restart-SmokeApp($Process, [string]$Expected) {
    $window = Get-MainWindow $Process
    if ($null -ne $window) {
        $window.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
    } elseif (-not $Process.CloseMainWindow()) {
        throw '无法关闭知屿'
    }
    if (-not $Process.WaitForExit(10000)) { throw '知屿未关闭' }
    $next = Start-Process $Executable -WorkingDirectory (Split-Path $Executable) -PassThru
    $null = Wait-Control $next $Expected
    return $next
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

function Select-Appearance($Process, [string[]]$Options) {
    foreach ($name in $Options) {
        Invoke-Control (Wait-Control $Process $name ([System.Windows.Automation.ControlType]::RadioButton))
        Start-Sleep -Milliseconds 250
        Assert-Checked (Wait-Control $Process $name ([System.Windows.Automation.ControlType]::RadioButton))
    }
}

function Capture-SettingsCategorySurface(
    $Process,
    [string]$StyleKey,
    [string]$ThemeKey,
    [string]$Suffix = ''
) {
    $prefix = "windows-settings-wide-$StyleKey-$ThemeKey$Suffix"
    $null = Wait-Control $Process '当前生效结果'
    $null = Save-WindowScreenshot $Process "$prefix-appearance"
    Select-SettingsCategory $Process '模型接口'
    $null = Wait-ControlLike $Process '尚未配置模型接口*'
    $null = Save-WindowScreenshot $Process "$prefix-models"
    Select-SettingsCategory $Process '外观'
    $null = Wait-Control $Process '当前生效结果'
    Assert-Check "settings-wide-$StyleKey-$ThemeKey$Suffix" $true '已记录外观与模型接口的选中分类宽布局截图'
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
$previousTextScale = Get-SystemTextScale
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
    Set-CompactAppWindow $app
    $null = Save-WindowScreenshot $app 'windows-compact-rail-empty'
    $dialogWindow = Get-MainWindow $app
    $dialogWindowRect = $dialogWindow.Current.BoundingRectangle
    $dialogInput = Wait-Control $app '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    Wait-ElementFocused $dialogInput
    $dialogInputRect = $dialogInput.Current.BoundingRectangle
    if (-not (Test-UiRectFinite $dialogWindowRect) -or -not (Test-UiRectFinite $dialogInputRect)) {
        throw "无法判断对话框位置：window=$(Format-UiRect $dialogWindowRect), input=$(Format-UiRect $dialogInputRect)"
    }
    if ($dialogInputRect.Top -lt ($dialogWindowRect.Top + $dialogWindowRect.Height * 0.15) -or
        $dialogInputRect.Bottom -gt ($dialogWindowRect.Bottom - $dialogWindowRect.Height * 0.15)) {
        throw "居中对话框的输入框应位于窗口中段：$($dialogInputRect.Top)-$($dialogInputRect.Bottom) / $($dialogWindowRect.Top)-$($dialogWindowRect.Bottom)"
    }
    Invoke-Control (Wait-Control $app '创建' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '请输入项目名称'
    $null = Wait-Control $app '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    $null = Save-WindowScreenshot $app 'windows-compact-rail-validation'
    Assert-Check 'windows-validation-error-keeps-dialog' $true '空项目名显示真实错误且弹窗保持打开'
    Send-AppKeys $app '{ESC}' $dialogInput
    Wait-ControlGone $app '项目名称' ([System.Windows.Automation.ControlType]::Edit)
    Assert-Check 'windows-escape-closes-dialog' $true 'Escape 键盘路径关闭项目弹窗'
    Invoke-Control (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button))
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
    Select-Appearance $app @('圆润', '浅色', '标准动效')
    Record-Mode $app 'windows-compact-rail' 800 '圆润' '浅色' '标准动效' 1.0
    $app = Restart-SmokeApp $app '新建项目'
    Set-CompactAppWindow $app
    Open-Settings $app '线性代数'
    foreach ($name in @('圆润', '浅色', '标准动效')) { Assert-Checked (Wait-Control $app $name $radio) }
    Assert-Check 'windows-appearance-persist-light' $true '圆润/浅色/标准动效重启后保持'

    Select-Appearance $app @('紧凑', '深色', '减弱动效')
    $expandedWidth = Maximize-AppWindow $app 1008
    Assert-NavigationMode $app 'expandedSidebar'
    Record-Mode $app 'windows-expanded-sidebar' $expandedWidth '紧凑' '深色' '减弱动效' 1.0
    $app = Restart-SmokeApp $app '新建项目'
    $restartedExpandedWidth = Maximize-AppWindow $app 1008
    Assert-NavigationMode $app 'expandedSidebar'
    Assert-Check 'windows-expanded-sidebar-width' (
        $restartedExpandedWidth -ge 1008
    ) "重启后展开侧栏实际宽度=${restartedExpandedWidth}px"
    Open-Settings $app '线性代数'
    foreach ($name in @('紧凑', '深色', '减弱动效')) { Assert-Checked (Wait-Control $app $name $radio) }
    Assert-Check 'windows-appearance-persist-dark' $true '紧凑/深色/减弱动效重启后保持'

    # 系统字号放大：记录按钮尺寸变化，并验证关键控件仍在窗口内。
    Select-Appearance $app @('圆润', '深色', '减弱动效')
    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    Set-CompactAppWindow $app
    $baselineButtonRect = (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)).Current.BoundingRectangle
    Set-SystemTextScale 150
    $app = Restart-SmokeApp $app '新建项目'
    Set-CompactAppWindow $app
    $scaledButtonRect = (Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)).Current.BoundingRectangle
    Assert-ClickablesInBounds $app 'windows-font-scale-clickables-in-bounds'
    Record-Mode $app 'windows-font-scale-150' 800 '圆润' '深色' '减弱动效' 1.5
    Assert-Check 'windows-system-font-scale-applied' (
        ($scaledButtonRect.Width + $scaledButtonRect.Height) -gt ($baselineButtonRect.Width + $baselineButtonRect.Height)
    ) (
        "按钮尺寸未随系统字号放大：baseline=$(ConvertTo-SmokeMetric ([double]$baselineButtonRect.Width))x$(ConvertTo-SmokeMetric ([double]$baselineButtonRect.Height)), scaled=$(ConvertTo-SmokeMetric ([double]$scaledButtonRect.Width))x$(ConvertTo-SmokeMetric ([double]$scaledButtonRect.Height))"
    )
    Set-SystemTextScale $previousTextScale
    $app = Restart-SmokeApp $app '新建项目'
    Set-CompactAppWindow $app

    # 宽布局截图：展开侧栏 + 设置 master-detail，覆盖两风格、两主题和选中非首项。
    Write-Host '[smoke] capturing wide settings categories'
    $null = Maximize-AppWindow $app 1008
    Open-Settings $app '线性代数'
    foreach ($combo in @(
        @{ Style = '圆润'; StyleKey = 'md3'; Theme = '浅色'; ThemeKey = 'light' },
        @{ Style = '圆润'; StyleKey = 'md3'; Theme = '深色'; ThemeKey = 'dark' },
        @{ Style = '紧凑'; StyleKey = 'winui'; Theme = '浅色'; ThemeKey = 'light' },
        @{ Style = '紧凑'; StyleKey = 'winui'; Theme = '深色'; ThemeKey = 'dark' }
    )) {
        Select-Appearance $app @($combo.Style, $combo.Theme, '标准动效')
        Capture-SettingsCategorySurface $app $combo.StyleKey $combo.ThemeKey
    }

    # 150% 系统字号下分类标题与摘要仍完整留在描边内。
    Select-Appearance $app @('圆润', '浅色', '标准动效')
    Set-SystemTextScale 150
    $app = Restart-SmokeApp $app '新建项目'
    $null = Maximize-AppWindow $app 1008
    Open-Settings $app '线性代数'
    Capture-SettingsCategorySurface $app 'md3' 'light' '-font150'
    Select-Appearance $app @('紧凑', '浅色', '标准动效')
    Capture-SettingsCategorySurface $app 'winui' 'light' '-font150'
    # 宽布局取证临时切换了外观，恢复后续既有断言使用的初始组合。
    Select-Appearance $app @('圆润', '深色', '减弱动效')
    Set-SystemTextScale $previousTextScale
    $app = Restart-SmokeApp $app '新建项目'
    Set-CompactAppWindow $app

    Open-Settings $app '线性代数'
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
    # 首页、更多和资料页都有同名按钮；先确认新页面已挂载，避免调用刚卸载的控件。
    $null = Wait-Control $app '查看牌组' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control (Wait-Control $app '导入资料' ([System.Windows.Automation.ControlType]::Button))
    Write-Host '[smoke] clicking import'
    $null = Wait-Control $app '导入第一份资料' ([System.Windows.Automation.ControlType]::Button)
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
    $null = Wait-Control $app '最近活动'
    $null = Wait-Control $app '已完成 0 / 1 个任务点'
    Invoke-Control (Wait-Control $app '开始阅读' ([System.Windows.Automation.ControlType]::Button))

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
    $null = Save-WindowScreenshot $app 'windows-reader-main'
    $navBtn = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '阅读导航')
    )) 15
    Assert-HitTarget $navBtn
    # WebView2 按 ARIA 语义把 aria-expanded/aria-pressed 按钮暴露为
    # ExpandCollapse/Toggle 模式；它们不提供 Invoke，应走对应的无障碍动作。
    Expand-Control $navBtn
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
    Toggle-Control $fullscreenBtn
    $exitFullscreen = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '退出全屏')
    )) 15
    Toggle-Control $exitFullscreen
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
    $null = Wait-Control $app '已完成 1 / 1 个任务点' $null 90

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
    Record-Mode $app 'windows-ai-unconfigured' 800 '圆润' '深色' '减弱动效' 1.0
    Invoke-Control (Wait-Control $app '关闭 AI 助手' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '已完成 1 / 1 个任务点' $null 90
    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))

    $app = Restart-SmokeApp $app '已完成 1 / 1 个任务点'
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
    Assert-Check 'windows-final-state-persisted' $true '删除后外观与阅读偏好仍保持'
    $script:Matrix.status = 'passed'
    Save-Results
} catch {
    try {
        if ($app -and -not $app.HasExited) {
            $null = Save-WindowScreenshot $app 'failure'
        }
    } catch {}
    $script:Results.Add([ordered]@{
        name = 'windows-smoke'
        passed = $false
        detail = $_.Exception.Message
        context = $script:CurrentMode
    })
    $script:Matrix.status = 'failed'
    Save-Results
    Write-Host "[smoke-error] $($_.Exception.Message)"
    throw
} finally {
    Set-SystemTextScale $previousTextScale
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
