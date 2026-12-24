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
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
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

function Wait-ButtonLike($Process, [string]$Pattern, [int]$TimeoutSeconds = 25) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button)
    do {
        $Process.Refresh()
        if ($Process.HasExited) { throw "知屿提前退出（$($Process.ExitCode)）" }
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            try {
                $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
                foreach ($button in $buttons) {
                    if ($button.Current.Name -like $Pattern -and $button.Current.IsEnabled -and -not $button.Current.IsOffscreen) {
                        return $button
                    }
                }
            } catch {}
        }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "找不到名称匹配 $Pattern 的可用按钮"
}

function Wait-ButtonLikeGone($Process, [string]$Pattern, [int]$TimeoutSeconds = 12) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Button)
    do {
        $window = Get-MainWindow $Process
        $found = $false
        if ($null -ne $window) {
            try {
                $buttons = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCondition)
                foreach ($button in $buttons) {
                    if ($button.Current.Name -like $Pattern -and (Test-UiElementVisible $button)) {
                        $found = $true
                        break
                    }
                }
            } catch {}
        }
        if (-not $found) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "匹配 $Pattern 的按钮仍存在"
}

function Wait-ControlLikeGone($Process, [string]$Pattern, [int]$TimeoutSeconds = 12) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $window = Get-MainWindow $Process
        $found = $false
        if ($null -ne $window) {
            try {
                $controls = $window.FindAll(
                    [System.Windows.Automation.TreeScope]::Descendants,
                    [System.Windows.Automation.Condition]::TrueCondition)
                foreach ($control in $controls) {
                    if ($control.Current.Name -like $Pattern -and (Test-UiElementVisible $control)) {
                        $found = $true
                        break
                    }
                }
            } catch {}
        }
        if (-not $found) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "匹配 $Pattern 的控件仍存在"
}

function Wait-ControlAny($Process, [string[]]$Names, [int]$TimeoutSeconds = 25) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $window = Get-MainWindow $Process
        if ($null -ne $window) {
            foreach ($name in $Names) {
                $condition = [System.Windows.Automation.PropertyCondition]::new(
                    [System.Windows.Automation.AutomationElement]::NameProperty, $name)
                try { $element = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition) } catch { $element = $null }
                if ($null -ne $element -and (Test-UiElementVisible $element)) { return $element }
            }
        }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "找不到任一控件：$($Names -join ' / ')"
}

function Get-VisibleControlCount($Process, [string]$Name) {
    $window = Get-MainWindow $Process
    if ($null -eq $window) { return 0 }
    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    $matches = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    $count = 0
    foreach ($element in $matches) {
        if (Test-UiElementVisible $element) { $count++ }
    }
    return $count
}

function New-SmokeProject($Process, [string]$Name) {
    Invoke-Control (Wait-Control $Process '新建项目' ([System.Windows.Automation.ControlType]::Button))
    Set-ProjectName $Process $Name '创建'
}

function Open-UndoProject($Process, [string]$Name) {
    Invoke-Control (Wait-Control $Process $Name ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process '目录' ([System.Windows.Automation.ControlType]::Button)
}

function New-SmokeDeckTask($Process, [string]$Deck, [string]$Chapter) {
    Invoke-Control (Wait-Control $Process '目录' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process '新建章节' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control (Wait-Control $Process '新建章节' ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $Process '章节名称' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Chapter)
    Start-Sleep -Milliseconds 250
    Invoke-Control (Wait-Control $Process '创建' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process $Chapter
    Invoke-Control (Wait-Control $Process '添加任务点' ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $Process '牌组名称' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Deck)
    Start-Sleep -Milliseconds 250
    Invoke-Control (Wait-Control $Process '创建' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process $Deck
    Start-Sleep -Milliseconds 300
}

function Open-SmokeCards($Process, [bool]$HasCards) {
    Invoke-Control (Wait-Control $Process '更多' ([System.Windows.Automation.ControlType]::Button))
    $action = if ($HasCards) { '查看卡片' } else { '查看牌组' }
    Invoke-Control (Wait-Control $Process $action ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process '按牌组整理，再专注复习'
}

function Add-SmokeCard($Process, [string]$Deck, [string]$Front, [string]$Back, [bool]$First) {
    $trigger = if ($First) { '新增卡片' } else { "在牌组「$Deck」中新增卡片" }
    Invoke-Control (Wait-Control $Process $trigger ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $Process '正面' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Front)
    Start-Sleep -Milliseconds 200
    (Wait-Control $Process '背面' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Back)
    Start-Sleep -Milliseconds 250
    Invoke-Control (Wait-Control $Process '新增' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process $Front
    Start-Sleep -Milliseconds 300
}

function Show-SmokeAnswer($Process, [string]$Back) {
    Invoke-Control (Wait-Control $Process '显示答案' ([System.Windows.Automation.ControlType]::Button))
    # 普通卡的可访问名称是「答案：…」；带真实摘录依据的卡还附带「。依据：…」。
    $null = Wait-ControlLike $Process "答案：$Back*"
}

function Invoke-GoodRating($Process) {
    Invoke-Control (Wait-ButtonLike $Process '良好（*')
}

# ---------------------------------------------------------------------------
# 0.12 原生卡片出处回查：真实 UI 导入自造 PDF、鼠标拖选文字高亮、摘录本转卡，
# 再验证卡片列表 / 项目专注 / 跨项目 Today。不写库、不改 Release 逻辑。
# 0.12 UI 合同：testID card-provenance-root / card-provenance-action /
# card-provenance-unavailable / card-provenance-error，按钮名「查看原文」。
# ---------------------------------------------------------------------------
function Wait-ButtonCount($Process, [string]$Name, [int]$Expected, [int]$TimeoutSeconds = 15) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $window = Get-MainWindow $Process
        $count = 0
        if ($null -ne $window) {
            $buttonCondition = [System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::Button)
            $nameCondition = [System.Windows.Automation.PropertyCondition]::new(
                [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
            $condition = [System.Windows.Automation.AndCondition]::new($buttonCondition, $nameCondition)
            $matches = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
            $count = $matches.Count
        }
        if ($count -eq $Expected) { return }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "可见按钮「$Name」数量应为 $Expected，实际 $count"
}

function New-ProvenancePdf([string]$Path, [string]$Anchor, [string]$Second) {
    $objects = @(
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    )
    foreach ($line in @($Anchor, $Second)) {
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

function Import-ProvenancePdf($Process, [string]$PdfPath, [string]$FileTitle) {
    Invoke-Control (Wait-Control $Process '更多' ([System.Windows.Automation.ControlType]::Button))
    $entry = Wait-Control $Process '导入资料' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control $entry
    $null = Wait-Control $Process '导入第一份资料' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control (Wait-Control $Process '导入资料' ([System.Windows.Automation.ControlType]::Button))
    $appScope = [System.Windows.Automation.AutomationElement]::RootElement
    $pidCond = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $Process.Id)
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
    if ($null -eq $dialogWin) { throw '出处流程找不到文件选择对话框' }
    $fileEdit = Wait-Descendant $dialogWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1148')
    )) 10
    $fileEdit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($PdfPath)
    Start-Sleep -Milliseconds 300
    $openBtn = Wait-Descendant $dialogWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
    )) 10
    $btnHwnd = [IntPtr]$openBtn.Current.NativeWindowHandle
    if ($btnHwnd -ne [IntPtr]::Zero) {
        [void][Win32Click]::PostMessage($btnHwnd, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
    } else {
        Invoke-Control $openBtn
    }
    $null = Wait-Control $Process $FileTitle $null 40
}

function Select-ReaderPdfText($Process, $ReaderWin, [string]$Anchor) {
    $textNode = Wait-Descendant $ReaderWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Anchor)) 30
    $rect = $textNode.Current.BoundingRectangle
    if (-not (Test-UiRectFinite $rect) -or $rect.Width -lt 4 -or $rect.Height -lt 4) {
        throw "无法定位 PDF 原文文字「$Anchor」：$(Format-UiRect $rect)"
    }
    $hwnd = [IntPtr]$ReaderWin.Current.NativeWindowHandle
    [void][Win32Click]::ShowWindow($hwnd, [Win32Click]::SW_RESTORE)
    [void][Win32Click]::SetForegroundWindow($hwnd)
    Start-Sleep -Milliseconds 300
    $y = [int]($rect.Top + $rect.Height / 2)
    $x1 = [int]($rect.Left + [Math]::Min(4, $rect.Width / 4))
    $x2 = [int]($rect.Right - [Math]::Min(4, $rect.Width / 4))
    [void][Win32Click]::SetCursorPos($x1, $y)
    Start-Sleep -Milliseconds 100
    [Win32Click]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    for ($step = 1; $step -le 12; $step++) {
        $x = [int]($x1 + ($x2 - $x1) * $step / 12)
        [void][Win32Click]::SetCursorPos($x, $y)
        Start-Sleep -Milliseconds 25
    }
    [Win32Click]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 300
    $highlight = Wait-Descendant $ReaderWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '高亮黄色')
    )) 15
    Invoke-Control $highlight
    $null = Wait-Descendant $ReaderWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, '已添加高亮')) 15
}

function Close-ReaderWindow($Process, $ReaderWin) {
    try {
        $ReaderWin.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close()
    } catch {
        $hwnd = [IntPtr]$ReaderWin.Current.NativeWindowHandle
        if ($hwnd -ne [IntPtr]::Zero) { [void][Win32Click]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }
    }
    Wait-WindowGone $Process '知屿阅读' 20
}

function Import-Annotate-Close-ProvenancePdf($Process, [string]$PdfPath, [string]$FileTitle, [string]$Anchor) {
    Import-ProvenancePdf $Process $PdfPath $FileTitle
    Invoke-Control (Wait-Control $Process "阅读《$FileTitle》" ([System.Windows.Automation.ControlType]::Button))
    $readerWin = Wait-ProcessWindow $Process '知屿阅读' 30
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Anchor)) 30
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, '第 1 / 2 页')) 15
    Select-ReaderPdfText $Process $readerWin $Anchor
    $next = Wait-Descendant $readerWin ([System.Windows.Automation.AndCondition]::new(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button),
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, '下一页')
    )) 15
    Invoke-Control $next
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, '第 2 / 2 页')) 15
    Close-ReaderWindow $Process $readerWin
}

function Convert-ProvenanceExcerpt($Process, $Spec) {
    Invoke-Control (Wait-Control $Process '更多' ([System.Windows.Automation.ControlType]::Button))
    Invoke-Control (Wait-Control $Process '查看摘录' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process '摘录本'
    $null = Wait-Control $Process $Spec.Anchor
    Invoke-Control (Wait-Control $Process '转为卡片' ([System.Windows.Automation.ControlType]::Button))
    (Wait-Control $Process '正面' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Spec.Front)
    Start-Sleep -Milliseconds 200
    (Wait-Control $Process '背面' ([System.Windows.Automation.ControlType]::Edit)).GetCurrentPattern(
        [System.Windows.Automation.ValuePattern]::Pattern).SetValue($Spec.Back)
    Start-Sleep -Milliseconds 250
    Invoke-Control (Wait-Control $Process '加入牌组' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process "已加入牌组「$($Spec.Deck)」"
    Invoke-Control (Wait-Control $Process '查看卡片' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $Process '按牌组整理，再专注复习'
    $null = Wait-Control $Process $Spec.Front
    Start-Sleep -Milliseconds 300
}

function Seed-ProvenanceLinkedCard($Process, $Spec, [string]$PdfPath) {
    New-ProvenancePdf $PdfPath $Spec.Anchor $Spec.Second
    Import-Annotate-Close-ProvenancePdf $Process $PdfPath $Spec.File $Spec.Anchor
    Convert-ProvenanceExcerpt $Process $Spec
}

function Open-ProvenanceReader($Process, $Spec, $Other = $null) {
    Wait-ButtonCount $Process '查看原文' 1 15
    $trigger = Wait-Control $Process '查看原文' ([System.Windows.Automation.ControlType]::Button)
    Assert-HitTarget $trigger
    Invoke-Control $trigger
    $readerWin = Wait-ProcessWindow $Process '知屿阅读' 30
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Spec.File)) 20
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, '第 1 / 2 页')) 20
    $null = Wait-Descendant $readerWin ([System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Spec.Anchor)) 20
    if ($null -ne $Other) {
        $wrong = $readerWin.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $Other.Anchor))
        if ($null -ne $wrong) { throw "打开 $($Spec.Project) 出处时出现另一项目原文 $($Other.Anchor)" }
    }
    return $readerWin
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

    # ===== 9. 原生单步评分撤回：真实 UI 播种 + 项目专注 / Today 跨项目 =====
    Write-Host '[smoke] review undo: reset appearance and seed real cards'
    Select-SettingsCategory $app '外观'
    Set-SystemTextScale 100
    $app = Restart-SmokeApp $app '新建项目'
    $null = Maximize-AppWindow $app 1008
    Open-Settings $app '暂无项目'
    Select-Appearance $app @('圆润', '浅色', '减弱动效')
    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $app '暂无项目'
    Record-Mode $app 'windows-review-undo-reset' 1008 '圆润' '浅色' '减弱动效' 1.0

    New-SmokeProject $app 'UndoFocus'
    Open-UndoProject $app 'UndoFocus'
    New-SmokeDeckTask $app 'UndoDeck' 'UndoChapter'
    Open-SmokeCards $app $false
    Add-SmokeCard $app 'UndoDeck' 'UndoFocus-FrontA' 'UndoFocus-BackA' $true
    Add-SmokeCard $app 'UndoDeck' 'UndoFocus-FrontB' 'UndoFocus-BackB' $false
    Invoke-Control (Wait-Control $app '开始复习牌组「UndoDeck」，2 张' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $app '已完成 0 / 2'
    $null = Wait-Control $app 'UndoFocus-FrontA'
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app '答案：UndoFocus-BackA' $null 3
    Assert-Check 'windows-review-undo-initial-no-undo' $true '项目专注首张未揭晓：显示答案、已完成 0 / 2、无撤回按钮'

    Show-SmokeAnswer $app 'UndoFocus-BackA'
    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $undoButton = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $app 'UndoFocus-FrontB'
    Wait-ControlGone $app 'UndoFocus-FrontA' $null 15
    Assert-HitTarget $undoButton
    Assert-ClickablesInBounds $app 'windows-review-undo-clickables-in-bounds'
    $null = Save-WindowScreenshot $app 'windows-review-undo-before-undo'
    Assert-Check 'windows-review-undo-appears-on-second-card' $true '评分第一张后第二张正面出现，撤回按钮命中区≥44 且所有按钮在窗口内'

    Invoke-Control $undoButton
    $null = Wait-Control $app '已完成 0 / 2'
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 15
    $null = Wait-Control $app 'UndoFocus-FrontA'
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '答案：UndoFocus-BackA' $null 12
    Wait-ControlGone $app 'UndoFocus-FrontB' $null 12
    Wait-ButtonLikeGone $app '良好（*' 8
    $null = Save-WindowScreenshot $app 'windows-review-undo-restored-first-card'
    Assert-Check 'windows-review-undo-restores-unrevealed-card' $true '第二张撤回后回到第一张正面未揭晓：答案与评分按钮消失、显示答案回来、已完成 0 / 2、撤回按钮消失'

    Show-SmokeAnswer $app 'UndoFocus-BackA'
    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app 'UndoFocus-FrontB'
    Wait-ControlGone $app 'UndoFocus-FrontA' $null 12
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Show-SmokeAnswer $app 'UndoFocus-BackB'
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮复习完成'
    $null = Wait-Control $app '2 / 2'
    $focusNotice = '「UndoDeck」牌组任务点已完成'
    $null = Wait-Control $app $focusNotice
    $undoButton = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $app '返回卡片页' ([System.Windows.Automation.ControlType]::Button)
    Assert-HitTarget $undoButton
    Assert-ClickablesInBounds $app 'windows-review-undo-complete-clickables-in-bounds'
    $noticeCount = Get-VisibleControlCount $app $focusNotice
    if ($noticeCount -ne 1) { throw "项目完成页任务点提示应恰好出现一次：$noticeCount" }
    $null = Save-WindowScreenshot $app 'windows-review-undo-project-completed'
    Assert-Check 'windows-review-undo-rerate-completes-deck' $true '撤回后重评第一张并评完第二张：完成页、任务点提示恰好一次、完成页可撤回'

    Invoke-Control $undoButton
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app 'UndoFocus-FrontB'
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '本轮复习完成' $null 12
    Wait-ControlGone $app $focusNotice $null 12
    Wait-ControlGone $app '答案：UndoFocus-BackB' $null 12
    Wait-ButtonLikeGone $app '良好（*' 8
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 15
    $null = Save-WindowScreenshot $app 'windows-review-undo-completion-restored'
    Assert-Check 'windows-review-undo-completion-restores-task' $true '完成页撤回最后一张：回到第二张正面未揭晓，完成标题与任务点完成提示消失，已完成 1 / 2'

    Show-SmokeAnswer $app 'UndoFocus-BackB'
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮复习完成'
    $null = Wait-Control $app $focusNotice
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    $noticeCount = Get-VisibleControlCount $app $focusNotice
    if ($noticeCount -ne 1) { throw "重评完成后任务点提示重复或缺失：$noticeCount" }
    $null = Save-WindowScreenshot $app 'windows-review-undo-recompleted'
    Assert-Check 'windows-review-undo-recomplete-single-notice' $true '完成页撤回后重评第二张：完成页恢复，任务点完成提示只出现一次'

    Invoke-Control (Wait-Control $app '返回卡片页' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '待复习 0 · 已复习 2 · 已暂停 0'
    $null = Wait-ControlLike $app '共 1 个牌组、2 张卡片*当前没有到期卡片*'
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 5
    $null = Save-WindowScreenshot $app 'windows-review-undo-persisted-cards'
    Assert-Check 'windows-review-undo-persisted-cards-state' $true '返回卡片页显示待复习 0、已复习 2、当前没有到期卡片，撤回/重评真实落盘'

    Add-SmokeCard $app 'UndoDeck' 'UndoFocus-FrontC' 'UndoFocus-BackC' $false
    $null = Wait-ControlLike $app '待复习 1*'
    $app = Restart-SmokeApp $app '新建项目'
    $null = Maximize-AppWindow $app 1008
    Open-UndoProject $app 'UndoFocus'
    Invoke-Control (Wait-Control $app '更多' ([System.Windows.Automation.ControlType]::Button))
    Invoke-Control (Wait-Control $app '查看卡片' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '按牌组整理，再专注复习'
    Invoke-Control (Wait-Control $app '开始复习牌组「UndoDeck」，1 张' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '已完成 0 / 1'
    $null = Wait-Control $app 'UndoFocus-FrontC'
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app 'UndoFocus-FrontB' $null 8
    $null = Save-WindowScreenshot $app 'windows-review-undo-cleared-after-relaunch'
    Assert-Check 'windows-review-undo-cleared-after-relaunch' $true '上轮评分后退出并重启：新会话只含新到期卡，未恢复旧撤回按钮'
    Show-SmokeAnswer $app 'UndoFocus-BackC'
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮复习完成'
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control (Wait-Control $app '返回卡片页' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '待复习 0 · 已复习 3 · 已暂停 0'
    Assert-Check 'windows-review-undo-followup-card-completed' $true '重启后的新到期卡独立完成，卡片页恢复无到期状态'

    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
    $todaySpecs = @(
        [ordered]@{ Project = 'UndoTodayA'; Chapter = 'TodayChapterA'; Deck = 'DeckTodayA'; Front = 'TodayA-Front'; Back = 'TodayA-Back' },
        [ordered]@{ Project = 'UndoTodayB'; Chapter = 'TodayChapterB'; Deck = 'DeckTodayB'; Front = 'TodayB-Front'; Back = 'TodayB-Back' }
    )
    foreach ($spec in $todaySpecs) {
        $specProject = [string]$spec['Project']
        New-SmokeProject $app $specProject
        Open-UndoProject $app $specProject
        New-SmokeDeckTask $app ([string]$spec['Deck']) ([string]$spec['Chapter'])
        Open-SmokeCards $app $false
        Add-SmokeCard $app ([string]$spec['Deck']) ([string]$spec['Front']) ([string]$spec['Back']) $true
        Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
        $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
        $null = Wait-Control $app $specProject ([System.Windows.Automation.ControlType]::Button)
    }

    Write-Host '[smoke] review undo: cross-project Today flow'
    $todayButton = Wait-Control $app '开始今日复习' ([System.Windows.Automation.ControlType]::Button) 45
    $null = Wait-Control $app '有 2 张卡片等你复习'
    Assert-HitTarget $todayButton
    Invoke-Control $todayButton
    $firstElement = Wait-ControlAny $app @('TodayA-Front', 'TodayB-Front')
    if ($firstElement.Current.Name -eq 'TodayA-Front') {
        $first = $todaySpecs[0]
        $second = $todaySpecs[1]
    } else {
        $first = $todaySpecs[1]
        $second = $todaySpecs[0]
    }
    $firstFront = [string]$first['Front']
    $firstBack = [string]$first['Back']
    $firstProject = [string]$first['Project']
    $firstDeck = [string]$first['Deck']
    $secondFront = [string]$second['Front']
    $secondBack = [string]$second['Back']
    $secondProject = [string]$second['Project']
    $secondDeck = [string]$second['Deck']
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $app '已完成 0 / 2'
    $null = Wait-Control $app "来自项目「$firstProject」· 牌组「$firstDeck」"
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app "答案：$firstBack" $null 3
    Assert-Check 'windows-today-undo-initial' $true "Today 跨项目队列首张来自 $firstProject，已完成 0 / 2，无撤回按钮"

    Show-SmokeAnswer $app $firstBack
    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app $secondFront
    $null = Wait-Control $app "来自项目「$secondProject」· 牌组「$secondDeck」"
    Wait-ControlGone $app $firstFront $null 12
    $undoButton = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Assert-HitTarget $undoButton
    $null = Save-WindowScreenshot $app 'windows-today-undo-before-undo'
    Assert-Check 'windows-today-undo-cross-project-next-card' $true "评分 $firstProject 后进入 $secondProject 的下一张，撤回按钮出现"

    Invoke-Control $undoButton
    $null = Wait-Control $app '已完成 0 / 2'
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 15
    $null = Wait-Control $app $firstFront
    $null = Wait-Control $app "来自项目「$firstProject」· 牌组「$firstDeck」"
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app "答案：$firstBack" $null 12
    Wait-ControlGone $app $secondFront $null 12
    Wait-ButtonLikeGone $app '良好（*' 8
    $null = Save-WindowScreenshot $app 'windows-today-undo-restored-first-card'
    Assert-Check 'windows-today-undo-returns-correct-card' $true "Today 撤回上一张后回到 $firstProject 的正确卡片正面未揭晓，已完成 0 / 2，撤回消失"

    Show-SmokeAnswer $app $firstBack
    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app $secondFront
    Wait-ControlGone $app $firstFront $null 12
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Show-SmokeAnswer $app $secondBack
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮今日复习完成'
    $null = Wait-Control $app '已完成 2 / 2'
    $null = Wait-ControlLike $app '本轮完成 2 张卡片*来自 2 个项目*'
    $bothDeckLine = Wait-ControlLike $app '已完成牌组任务点：*'
    $bothDeckText = $bothDeckLine.Current.Name
    if (-not $bothDeckText.Contains("「$firstDeck」") -or -not $bothDeckText.Contains("「$secondDeck」")) {
        throw "Today 完成页任务点提示缺少部分牌组：$bothDeckText"
    }
    $undoButton = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Assert-HitTarget $undoButton
    $bothCount = Get-VisibleControlCount $app $bothDeckLine.Current.Name
    if ($bothCount -ne 1) { throw "Today 完成页任务点提示应恰好出现一次：$bothCount" }
    $null = Save-WindowScreenshot $app 'windows-today-undo-completed'
    Assert-Check 'windows-today-undo-recompleted-completion' $true 'Today 撤回后重评并完成两张：汇总 2 张、2 个项目，两个牌组任务点按顺序各一次'

    Invoke-Control $undoButton
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app $secondFront
    $null = Wait-Control $app "来自项目「$secondProject」· 牌组「$secondDeck」"
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '本轮今日复习完成' $null 12
    Wait-ControlLikeGone $app '本轮完成 2 张卡片*' 12
    Wait-ControlGone $app "答案：$secondBack" $null 12
    # Completion notices belong to the completion view; returning to the
    # re-opened question removes that view. Re-completing below proves that
    # both decks are still listed exactly once rather than duplicating the restored one.
    Wait-ControlLikeGone $app '已完成牌组任务点：*' 12
    Wait-ButtonLikeGone $app '良好（*' 8
    $null = Save-WindowScreenshot $app 'windows-today-undo-completion-restored'
    Assert-Check 'windows-today-undo-completion-restores-last-only' $true 'Today 完成页撤回最后一张：回到第二张正面未揭晓、完成页汇总与牌组完成提示消失，重新完成后两牌组仍各一次'

    Show-SmokeAnswer $app $secondBack
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮今日复习完成'
    $null = Wait-Control $app '已完成 2 / 2'
    $null = Wait-ControlLike $app '本轮完成 2 张卡片*来自 2 个项目*'
    $reBothLine = Wait-ControlLike $app '已完成牌组任务点：*'
    $reBothText = $reBothLine.Current.Name
    if (-not $reBothText.Contains("「$firstDeck」") -or -not $reBothText.Contains("「$secondDeck」")) {
        throw "Today 重评完成后牌组提示不正确：$reBothText"
    }
    $reBothCount = Get-VisibleControlCount $app $reBothLine.Current.Name
    if ($reBothCount -ne 1) { throw "Today 重评完成后任务点提示重复或缺失：$reBothCount" }
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    $null = Save-WindowScreenshot $app 'windows-today-undo-recompleted'
    Assert-Check 'windows-today-undo-rerate-deduplicates' $true 'Today 完成页撤回后重评第二张：完成页恢复，两个牌组任务点各出现一次'

    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app '本轮今日复习完成' $null 12
    # 其他牌组的新卡可能真实到期；若入口仍可用，重新进入应为全新 0 起点会话，不能复活旧能力。
    $reopen = $null
    try {
        $reopen = Wait-Control $app '开始今日复习' ([System.Windows.Automation.ControlType]::Button) 3
    } catch { $reopen = $null }
    if ($null -ne $reopen) {
        Invoke-Control $reopen
        $null = Wait-ControlLike $app '已完成 0 /*'
        Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
        $null = Save-WindowScreenshot $app 'windows-today-undo-fresh-reentry'
        Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))
        $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
        $exitDetail = '返回项目后 Today 可重新进入全新 0 起点会话，无旧撤回按钮'
    } else {
        $null = Wait-Control $app '今天没有到期卡片'
        Wait-ControlGone $app '开始今日复习' ([System.Windows.Automation.ControlType]::Button) 25
        $exitDetail = '返回项目后 Today 为无到期卡，无开始按钮与旧撤回'
    }
    Assert-Check 'windows-today-undo-exit-clears-queue' $true $exitDetail

    $app = Restart-SmokeApp $app '新建项目'
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app '本轮今日复习完成' $null 12
    $null = Save-WindowScreenshot $app 'windows-today-undo-persisted-clear'
    Assert-Check 'windows-today-undo-persisted-clear-after-restart' $true '重启后根页无旧撤回/完成会话残留，新会话从真实到期数据重新开始'

    # ===== 10. 原生卡片出处回查：真实 PDF 拖选高亮→摘录本转卡→三入口查看原文 =====
    Write-Host '[smoke] card provenance: seed real PDF excerpts through UI'
    $app = Restart-SmokeApp $app '新建项目'
    $null = Maximize-AppWindow $app 1008
    $provFocus = [ordered]@{
        Project = 'ProvFocus'
        Chapter = 'ProvFocusChapter'
        Deck = 'ProvFocusDeck'
        File = 'ProvenanceFocus.pdf'
        Anchor = 'ProvFocusAnchor'
        Second = 'Second Focus Page'
        Front = 'ProvLink-Front'
        Back = 'ProvLink-Back'
    }
    $provToday = @(
        [ordered]@{
            Project = 'ProvTodayA'; Chapter = 'ProvTodayChapterA'; Deck = 'ProvTodayDeckA'
            File = 'SharedBook.pdf'; Anchor = 'ProvAlphaAnchor'; Second = 'Second Alpha Page'
            Front = 'ProvAlphaLink-Front'; Back = 'ProvAlphaLink-Back'
        },
        [ordered]@{
            Project = 'ProvTodayB'; Chapter = 'ProvTodayChapterB'; Deck = 'ProvTodayDeckB'
            File = 'SharedBook.pdf'; Anchor = 'ProvBetaAnchor'; Second = 'Second Beta Page'
            Front = 'ProvBetaLink-Front'; Back = 'ProvBetaLink-Back'
        }
    )

    New-SmokeProject $app $provFocus.Project
    Open-UndoProject $app $provFocus.Project
    New-SmokeDeckTask $app $provFocus.Deck $provFocus.Chapter
    Open-SmokeCards $app $false
    Add-SmokeCard $app $provFocus.Deck 'ProvOrd-Front' 'ProvOrd-Back' $true
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    Assert-Check 'windows-provenance-ordinary-card-no-entry' $true '普通手写卡片在卡片列表中不显示查看原文'

    Seed-ProvenanceLinkedCard $app $provFocus (Join-Path $root $provFocus.File)
    Wait-ButtonCount $app '查看原文' 1 15
    $null = Wait-ControlLike $app '待复习 2*'
    $null = Save-WindowScreenshot $app 'windows-provenance-cards-linked-row'
    Assert-Check 'windows-provenance-cards-one-linked-entry' $true '同一牌组普通卡+真实摘录关联卡：仅关联卡出现一个「查看原文」'

    $provReader = Open-ProvenanceReader $app $provFocus
    Close-ReaderWindow $app $provReader
    Wait-ButtonCount $app '查看原文' 1 15
    $null = Wait-ControlLike $app '待复习 2*'
    $null = Save-WindowScreenshot $app 'windows-provenance-cards-reader-return'
    Assert-Check 'windows-provenance-cards-open-jumps-and-preserves-state' $true '卡片列表查看原文打开正确 PDF 并定位第 1 页摘录（保存位置原为第 2 页），关闭后卡片仍待复习 2'

    Invoke-Control (Wait-Control $app "开始复习牌组「$($provFocus.Deck)」，2 张" ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app 'ProvOrd-Front'
    $null = Wait-Control $app '已完成 0 / 2'
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    Show-SmokeAnswer $app 'ProvOrd-Back'
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    Assert-Check 'windows-provenance-focus-ordinary-never-entry' $true '项目专注的普通卡无论未揭晓还是揭晓后都不显示查看原文'
    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app $provFocus.Front
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    $null = Save-WindowScreenshot $app 'windows-provenance-focus-linked-unrevealed'
    Assert-Check 'windows-provenance-focus-hidden-before-reveal' $true '项目专注关联卡答案揭晓前不渲染查看原文，避免提示答案'

    Show-SmokeAnswer $app $provFocus.Back
    Wait-ButtonCount $app '查看原文' 1 15
    $null = Save-WindowScreenshot $app 'windows-provenance-focus-linked-revealed'
    $provReader = Open-ProvenanceReader $app $provFocus
    Close-ReaderWindow $app $provReader
    $null = Wait-Control $app $provFocus.Front
    # 有关联依据的答案节点可访问名称包含「答案：…。依据：…」；按真实完整可访问名称取前缀。
    $null = Wait-ControlLike $app "答案：$($provFocus.Back)*"
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '显示答案' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app '本轮复习完成' $null 3
    Wait-ControlGone $app '答案：ProvOrd-Back' $null 3
    $null = Save-WindowScreenshot $app 'windows-provenance-focus-reader-return'
    Assert-Check 'windows-provenance-focus-open-close-keeps-answer-progress' $true '项目专注揭晓后查看原文定位正确摘录；关闭后同卡正面、答案、已完成 1 / 2 与上一张撤回入口保留，未提前完成评分'
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮复习完成'
    $null = Wait-Control $app '2 / 2'
    $null = Wait-Control $app "「$($provFocus.Deck)」牌组任务点已完成"
    $null = Save-WindowScreenshot $app 'windows-provenance-focus-completed-after-real-score'
    Assert-Check 'windows-provenance-focus-scores-normally-after-return' $true '关闭出处阅读器后点击良好才进入本轮复习完成 2 / 2 并完成任务点'
    Invoke-Control (Wait-Control $app '返回卡片页' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '待复习 0 · 已复习 2 · 已暂停 0'

    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
    foreach ($spec in $provToday) {
        New-SmokeProject $app $spec.Project
        Open-UndoProject $app $spec.Project
        New-SmokeDeckTask $app $spec.Deck $spec.Chapter
        Seed-ProvenanceLinkedCard $app $spec (Join-Path $root $spec.File)
        Wait-ButtonCount $app '查看原文' 1 15
        $null = Save-WindowScreenshot $app "windows-provenance-$($spec.Project)-cards-linked"
        Assert-Check "windows-provenance-$($spec.Project)-linked-card" $true "$($spec.Project) 通过真实 PDF 摘录转为关联卡，卡片列表出现查看原文"
        Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
        $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
        $null = Wait-Control $app $spec.Project ([System.Windows.Automation.ControlType]::Button)
    }

    $null = Wait-Control $app '有 2 张卡片等你复习' $null 30
    Invoke-Control (Wait-Control $app '开始今日复习' ([System.Windows.Automation.ControlType]::Button))
    $firstElement = Wait-ControlAny $app @($provToday[0].Front, $provToday[1].Front)
    if ($firstElement.Current.Name -eq $provToday[0].Front) {
        $first = $provToday[0]; $second = $provToday[1]
    } else {
        $first = $provToday[1]; $second = $provToday[0]
    }
    $null = Wait-Control $app '显示答案' ([System.Windows.Automation.ControlType]::Button)
    $null = Wait-Control $app '已完成 0 / 2'
    $null = Wait-Control $app "来自项目「$($first.Project)」· 牌组「$($first.Deck)」"
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    Assert-Check 'windows-provenance-today-hidden-before-reveal' $true "Today 首张 $($first.Project) 关联卡揭晓前无查看原文"
    Show-SmokeAnswer $app $first.Back
    Wait-ButtonCount $app '查看原文' 1 15
    $provReader = Open-ProvenanceReader $app $first $second
    Close-ReaderWindow $app $provReader
    $null = Wait-Control $app $first.Front
    $null = Wait-ControlLike $app "答案：$($first.Back)*"
    $null = Wait-Control $app '已完成 0 / 2'
    Wait-ControlGone $app $second.Front $null 3
    Wait-ControlGone $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button) 3
    Wait-ControlGone $app '本轮今日复习完成' $null 3
    Wait-ButtonCount $app '查看原文' 1 15
    $null = Save-WindowScreenshot $app 'windows-provenance-today-first-reader-return'
    Assert-Check 'windows-provenance-today-first-project-reader' $true "Today 按真实 projectId 打开 $($first.Project) 同名资料并定位其自身锚点；未揭晓负例与关闭后原答案/进度保留"

    Invoke-GoodRating $app
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app $second.Front
    $null = Wait-Control $app "来自项目「$($second.Project)」· 牌组「$($second.Deck)」"
    Wait-ControlGone $app $first.Front $null 12
    Wait-ControlGone $app '查看原文' ([System.Windows.Automation.ControlType]::Button) 3
    Show-SmokeAnswer $app $second.Back
    Wait-ButtonCount $app '查看原文' 1 15
    $provReader = Open-ProvenanceReader $app $second $first
    Close-ReaderWindow $app $provReader
    $null = Wait-Control $app $second.Front
    $null = Wait-ControlLike $app "答案：$($second.Back)*"
    $null = Wait-Control $app '已完成 1 / 2'
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    Wait-ControlGone $app '本轮今日复习完成' $null 3
    $null = Save-WindowScreenshot $app 'windows-provenance-today-second-reader-return'
    Assert-Check 'windows-provenance-today-second-project-reader' $true "Today 第二张按真实 projectId 打开 $($second.Project) 同名资料且不串第一项目内容；关闭后答案、已完成 1 / 2 与撤回入口保留"
    Invoke-GoodRating $app
    $null = Wait-Control $app '本轮今日复习完成'
    $null = Wait-Control $app '已完成 2 / 2'
    $null = Wait-ControlLike $app '本轮完成 2 张卡片*来自 2 个项目*'
    $null = Wait-Control $app '撤回上一张评分' ([System.Windows.Automation.ControlType]::Button)
    $null = Save-WindowScreenshot $app 'windows-provenance-today-completed-after-real-score'
    Assert-Check 'windows-provenance-today-scores-normally-after-return' $true 'Today 关闭两处出处阅读器后逐张真实评分，最终才进入本轮今日复习完成 2 / 2'

    # ===== 11. 原生统一检索抵达卡片与回查会话 =====
    Write-Host '[smoke] search arrival: seed a real card and use the unified search entry'
    $app = Restart-SmokeApp $app '新建项目'
    $null = Maximize-AppWindow $app 1008
    New-SmokeProject $app 'SearchProject'
    Open-UndoProject $app 'SearchProject'
    New-SmokeDeckTask $app 'SearchDeck' 'SearchChapter'
    Open-SmokeCards $app $false
    Add-SmokeCard $app 'SearchDeck' 'SearchFiller1' 'FillerBack1' $true
    Add-SmokeCard $app 'SearchDeck' 'SearchFiller2' 'FillerBack2' $false
    Add-SmokeCard $app 'SearchDeck' 'SearchFiller3' 'FillerBack3' $false
    Add-SmokeCard $app 'SearchDeck' 'SearchFiller4' 'FillerBack4' $false
    Add-SmokeCard $app 'SearchDeck' 'SearchFiller5' 'FillerBack5' $false
    Add-SmokeCard $app 'SearchDeck' 'SearchTargetCard' 'TargetBack' $false

    # 侧栏「项目」是显式离开：回根项目页，不进入任何检索来源。
    Invoke-Control (Wait-Control $app '项目' ([System.Windows.Automation.ControlType]::TabItem))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button)
    Invoke-Control (Wait-Control $app '查找学习内容' ([System.Windows.Automation.ControlType]::Button))
    $searchInput = Wait-Control $app '搜索学习内容' ([System.Windows.Automation.ControlType]::Edit)
    $searchInput.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('SearchTargetCard')
    Start-Sleep -Milliseconds 500
    $resultLabel = '定位到卡片：项目「SearchProject」的结果「SearchTargetCard」'
    $resultButton = Wait-Control $app $resultLabel ([System.Windows.Automation.ControlType]::Button) 30
    Invoke-Control $resultButton
    $null = Wait-Control $app '按牌组整理，再专注复习' $null 30
    $null = Wait-Control $app '已定位到卡片' $null 20
    $targetCard = Wait-Control $app 'SearchTargetCard' $null 20
    # 串接后是否真的把键盘/UIA 焦点放到卡片正面：仅看到 live 提示不算通过。
    Wait-ElementFocused $targetCard 8
    $targetWindow = Get-MainWindow $app
    $targetRect = $targetCard.Current.BoundingRectangle
    $targetWindowRect = $targetWindow.Current.BoundingRectangle
    $targetVisible = ($targetRect.Height -gt 0) -and (-not $targetCard.Current.IsOffscreen) -and
        ($targetRect.Top -ge $targetWindowRect.Top) -and ($targetRect.Bottom -le $targetWindowRect.Bottom)
    Assert-Check 'windows-search-arrival-card-in-view' $targetVisible "卡片抵达后目标行应在窗口可视区：$($targetRect.Top)-$($targetRect.Bottom) / $($targetWindowRect.Top)-$($targetWindowRect.Bottom)"
    Wait-ControlGone $app '显示答案' ([System.Windows.Automation.ControlType]::Button) 2
    Wait-ControlGone $app '正面' ([System.Windows.Automation.ControlType]::Edit) 2
    $null = Save-WindowScreenshot $app 'windows-search-arrival-card'
    Assert-Check 'windows-search-arrival-card' $true '统一检索卡片结果进入卡片页：滚入可视区并聚焦真实卡片行，不自动打开编辑或复习'

    # 到达页顶层返回：卡片返回上一级到更多，再点「返回项目」经 Workspace.back 回搜索。
    Invoke-Control (Wait-Control $app '返回上一级' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '资料、抽认卡和测验各自保存真实内容，也可以从当前进度继续下一步。' $null 20
    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))
    $restoredInput = Wait-Control $app '搜索学习内容' ([System.Windows.Automation.ControlType]::Edit) 30
    $restoredValue = $restoredInput.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($restoredValue -ne 'SearchTargetCard') {
        throw "返回搜索后查询未保留：$restoredValue"
    }
    $restoredResult = Wait-Control $app $resultLabel ([System.Windows.Automation.ControlType]::Button) 30
    Wait-ElementFocused $restoredResult 8
    $restoredWindow = Get-MainWindow $app
    $restoredRect = $restoredResult.Current.BoundingRectangle
    $restoredWindowRect = $restoredWindow.Current.BoundingRectangle
    $restoredVisible = ($restoredRect.Height -gt 0) -and (-not $restoredResult.Current.IsOffscreen) -and
        ($restoredRect.Top -ge $restoredWindowRect.Top) -and ($restoredRect.Bottom -le $restoredWindowRect.Bottom)
    Assert-Check 'windows-search-return-restored-result-visible' $restoredVisible "返回搜索后原结果按钮应在窗口可视区：$($restoredRect.Top)-$($restoredRect.Bottom) / $($restoredWindowRect.Top)-$($restoredWindowRect.Bottom)"
    $null = Save-WindowScreenshot $app 'windows-search-return-restored'
    Assert-Check 'windows-search-return-restores-session' $true '顶层返回搜索：查询保留，重新读取语料后恢复原结果滚动位置并回到仍存在的原结果按钮'

    # 搜索页自己的返回按钮回项目列表并清来源；普通项目顶层返回也不得误返搜索。
    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button) 20
    Wait-ControlGone $app '搜索学习内容' ([System.Windows.Automation.ControlType]::Edit) 5
    Invoke-Control (Wait-Control $app 'SearchProject' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '最近活动' $null 20
    Invoke-Control (Wait-Control $app '返回项目' ([System.Windows.Automation.ControlType]::Button))
    $null = Wait-Control $app '新建项目' ([System.Windows.Automation.ControlType]::Button) 20
    Wait-ControlGone $app '搜索学习内容' ([System.Windows.Automation.ControlType]::Edit) 3
    Assert-Check 'windows-search-explicit-leave-clears-origin' $true '搜索页返回与普通项目顶层返回都回项目列表，不误返搜索'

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
