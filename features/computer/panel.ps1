param([int]$HostProcessId)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'DesktopNative.cs')
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object System.Windows.Forms.Form
$form.Text = 'DSH 个人助理 · 电脑操作'
$form.StartPosition = 'Manual'
$form.FormBorderStyle = 'FixedToolWindow'
$form.TopMost = $true
$form.AutoScaleMode = 'Dpi'
$form.ClientSize = New-Object Drawing.Size(344,166)
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 9)
$area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$form.Location = New-Object Drawing.Point(($area.Right-$form.Width-16),($area.Bottom-$form.Height-18))
$note = New-Object Windows.Forms.Label
$note.SetBounds(14,10,316,91)
$note.Text = "允许个人助理操作整台电脑？窗口标题和控件文字将提供给这段 DSH 对话的模型。截图、打开应用、点击和输入会单独向你确认。"
$form.Controls.Add($note)
$allow = New-Object Windows.Forms.Button
$allow.Text = '允许整机操作'
$allow.SetBounds(14,108,151,38)
$cancel = New-Object Windows.Forms.Button
$cancel.Text = '取消'
$cancel.SetBounds(179,108,150,38)
$form.Controls.AddRange(@($allow,$cancel))
$form.CancelButton = $cancel
$hostProcess=[Diagnostics.Process]::GetProcessById($HostProcessId)
$hostTimer=New-Object Windows.Forms.Timer
$hostTimer.Interval=1000
$hostTimer.Add_Tick({if($hostProcess.HasExited){$form.Close()}})
$hostTimer.Start()
$showTimer=New-Object Windows.Forms.Timer
$showTimer.Interval=150
$showTimer.Add_Tick({
  $showTimer.Stop()
  [void][DshDesktopNative]::ShowWindowAsync($form.Handle,5)
  $form.Activate()
})
$showTimer.Start()
$cancel.Add_Click({$form.Close()})
$allow.Add_Click({
  $allow.Enabled = $false
  $allow.Visible = $false
  $form.Text = 'DSH 正在共享电脑'
  $note.Text = '个人助理可以查看和操作此电脑。'
  $note.SetBounds(10,9,268,24)
  $cancel.Text = '停止电脑操作'
  $cancel.SetBounds(10,36,154,34)
  $form.ClientSize = New-Object Drawing.Size(280,80)
  $form.Location = New-Object Drawing.Point(($area.Right-$form.Width-16),($area.Bottom-$form.Height-18))
  $cancel.Focus()
  [Console]::Out.WriteLine('granted')
  [Console]::Out.Flush()
})
$form.Add_FormClosed({[Console]::Out.WriteLine('closed');[Console]::Out.Flush()})
[void]$form.ShowDialog()
$showTimer.Dispose()
$hostTimer.Dispose()
$hostProcess.Dispose()
$form.Dispose()
