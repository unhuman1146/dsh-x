$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Drawing
Add-Type -Path (Join-Path $PSScriptRoot 'DesktopNative.cs')
[void][DshDesktopNative]::SetThreadDpiAwarenessContext([IntPtr](-4))
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$blocked = @('dsh desktop beta','dsh desktop','codex','wechat','weixin','weixinapp','powershell','pwsh','cmd','conhost','windowsterminal','openconsole','consent','credentialuibroker','logonui','keepass','keepassxc','1password','bitwarden','taskmgr','regedit','mmc')

function Window-Info([IntPtr]$h) {
    if($h -eq [IntPtr]::Zero -or ![DshDesktopNative]::IsWindowVisible($h) -or [DshDesktopNative]::GetAncestor($h,2) -ne $h){return}
    $title = [DshDesktopNative]::Title($h)
    if(!$title -or $title -match '^(DSH 正在共享电脑|DSH 个人助理 · 电脑操作|Windows Security|Windows 安全中心|运行$|Run$|DevTools|开发者工具)' -or $title -match '(DSH Desktop|DeepSeek Harness)'){return}
    $class=[DshDesktopNative]::Class($h)
    if($class -in 'Progman','WorkerW','Shell_TrayWnd','Shell_SecondaryTrayWnd'){return}
    $ownerId=[DshDesktopNative]::Pid($h)
    try {
        $proc=[Diagnostics.Process]::GetProcessById($ownerId)
        if($blocked -contains $proc.ProcessName -or $proc.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId){return}
        return @{handle=$h.ToInt64().ToString();pid=[int]$ownerId;born=$proc.StartTime.ToUniversalTime().Ticks.ToString();app=$proc.ProcessName;title=$title}
    } catch {return}
}
function Checked-Window($w) {
    $h=[IntPtr]([long]$w.handle)
    $cur=Window-Info $h
    if(!$cur -or $cur.pid -ne $w.pid -or $cur.born -cne $w.born -or $cur.title -cne $w.title){throw 'window'}
    return $h
}
function Element-Info($e,$windowHandle) {
    $v=$e.Current
    $field=[IntPtr]$v.NativeWindowHandle
    if($v.IsPassword -or $v.IsOffscreen -or [DshDesktopNative]::PrivateEditor($windowHandle,$field)){return}
    $kind=$v.ControlType.ProgrammaticName.Replace('ControlType.','')
    $name=[string]$v.Name
    $auto=[string]$v.AutomationId
    $rid=$e.GetRuntimeId() -join '.'
    $ops=New-Object 'Collections.Generic.List[string]'
    $value=''
    $patterns=@($e.GetSupportedPatterns() | ForEach-Object {$_.Id})
    $invoke=[System.Windows.Automation.InvokePattern]::Pattern.Id
    $toggle=[System.Windows.Automation.TogglePattern]::Pattern.Id
    $select=[System.Windows.Automation.SelectionItemPattern]::Pattern.Id
    $expand=[System.Windows.Automation.ExpandCollapsePattern]::Pattern.Id
    $nativeEdit=[DshDesktopNative]::IsEditor($windowHandle,$field)
    $nativeButton=[DshDesktopNative]::IsButton($windowHandle,$field)
    if($kind -eq 'Pane' -and $nativeEdit){$kind='Edit'}
    if($kind -eq 'Pane' -and $nativeButton){$kind='Button'}
    if($v.IsEnabled -and $rid){
        if($v.IsKeyboardFocusable -or $nativeEdit -or $nativeButton){$ops.Add('key')}
        if($patterns -contains $invoke -or $patterns -contains $toggle -or $patterns -contains $select -or $patterns -contains $expand -or $nativeButton){$ops.Add('click')}
        if($patterns -contains [System.Windows.Automation.ScrollPattern]::Pattern.Id){
            $scroll=$e.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
            if($scroll.Current.VerticallyScrollable){$ops.Add('scroll')}
        }
    }
    if($patterns -contains [System.Windows.Automation.ValuePattern]::Pattern.Id){
        $pattern=$e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
        $value=[string]$pattern.Current.Value
        if($v.IsEnabled -and !$pattern.Current.IsReadOnly -and $rid -and $kind -in 'Edit','Document','ComboBox','Spinner','DataItem','Custom'){$ops.Add('set_text')}
    } elseif($nativeEdit) {
        $value=[DshDesktopNative]::EditorPreview($windowHandle,$field)
        if($v.IsEnabled -and $rid -and [DshDesktopNative]::WritableEditor($windowHandle,$field)){$ops.Add('set_text')}
    } elseif($kind -in 'Document','Edit' -and $patterns -contains [System.Windows.Automation.TextPattern]::Pattern.Id){
        $range=$e.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern).DocumentRange
        $value=[string]$range.GetText(180)
        $readOnly=$range.GetAttributeValue([System.Windows.Automation.TextPattern]::IsReadOnlyAttribute)
        if($v.IsEnabled -and $rid -and $readOnly -is [bool] -and !$readOnly -and [DshDesktopNative]::IsEditor($windowHandle,[IntPtr]$v.NativeWindowHandle)){$ops.Add('set_text')}
    }
    if(!$name -and !$value -and !$ops.Count){return}
    return @{rid=$rid;name=$name.Substring(0,[Math]::Min($name.Length,110));auto=$auto.Substring(0,[Math]::Min($auto.Length,150));type=$kind;actions=@($ops.ToArray());value=$value.Substring(0,[Math]::Min($value.Length,180))}
}
function Browse($root,$h,$wanted,[int]$offset) {
    $queue=New-Object 'Collections.Generic.Queue[System.Windows.Automation.AutomationElement]'
    $queue.Enqueue($root)
    $rows=New-Object 'Collections.Generic.List[object]'
    $visible=0
    $visited=0
    while($queue.Count -gt 0 -and $visited -lt 1200){
        $e=$queue.Dequeue()
        $visited++
        try{
            if($e.Current.IsPassword -or [DshDesktopNative]::PrivateEditor($h,[IntPtr]$e.Current.NativeWindowHandle)){continue}
            $child=$walker.GetFirstChild($e)
            while($child -and $visited+$queue.Count -lt 1200){$queue.Enqueue($child);$child=$walker.GetNextSibling($child)}
            if($wanted -and (($e.GetRuntimeId() -join '.') -cne $wanted.rid)){continue}
            $info=Element-Info $e $h
            if(!$info){continue}
            if($wanted){
                if($info.type -cne $wanted.type -or $info.name -cne $wanted.name -or $info.auto -cne $wanted.auto){throw 'stale'}
                return @{element=$e;info=$info}
            }
            if($visible -ge $offset){
                if($rows.Count -eq 36){return @{items=@($rows.ToArray());next=$visible;more=$true}}
                $rows.Add($info)
            }
            $visible++
        }catch [System.Windows.Automation.ElementNotAvailableException]{continue}
         catch [System.Windows.Automation.ElementNotEnabledException]{continue}
         catch [System.InvalidOperationException]{continue}
    }
    if($wanted){throw 'stale'}
    return @{items=@($rows.ToArray());next=$visible;more=$false}
}
function Click-Control($e,$h) {
    $p=$null
    if($e.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$p)){$p.Invoke();return}
    if($e.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$p)){$p.Toggle();return}
    if($e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$p)){$p.Select();return}
    if($e.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern,[ref]$p)){
        if($p.Current.ExpandCollapseState -eq 'Expanded'){$p.Collapse()}else{$p.Expand()};return
    }
    if([DshDesktopNative]::ClickButton($h,[IntPtr]$e.Current.NativeWindowHandle)){return}
    throw 'unsupported'
}
function Geometry([IntPtr]$h) {
    $rect=New-Object DshDesktopNative+Rect
    if(![DshDesktopNative]::GetWindowRect($h,[ref]$rect) -or [DshDesktopNative]::IsIconic($h)){throw 'foreground'}
    $w=$rect.Right-$rect.Left;$height=$rect.Bottom-$rect.Top
    if($w -lt 2 -or $height -lt 2 -or $w -gt 12000 -or $height -gt 12000 -or [long]$w*$height -gt 20000000){throw 'capture'}
    return @{left=$rect.Left;top=$rect.Top;width=$w;height=$height}
}
function Shot($h,$root) {
    if([DshDesktopNative]::HasPrivateEditor($h)){throw 'protected'}
    $condition=New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsPasswordProperty,$true)
    foreach($field in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)){
        if(!$field.Current.IsOffscreen){throw 'protected'}
    }
    $g=Geometry $h
    $bmp=New-Object Drawing.Bitmap($g.width,$g.height)
    try{
        $graphics=[Drawing.Graphics]::FromImage($bmp)
        try{
            $dc=$graphics.GetHdc()
            try {if(![DshDesktopNative]::PrintWindow($h,$dc,2)){throw 'capture'}}
            finally {$graphics.ReleaseHdc($dc)}
        }finally{$graphics.Dispose()}
        $anyVisible=$false
        for($iy=1;$iy -le 7 -and !$anyVisible;$iy++){
            for($ix=1;$ix -le 7;$ix++){
                $pixel=$bmp.GetPixel([int](($bmp.Width-1)*$ix/8),[int](($bmp.Height-1)*$iy/8))
                if($pixel.R+$pixel.G+$pixel.B -gt 12){$anyVisible=$true;break}
            }
        }
        if(!$anyVisible){throw 'capture'}
        $factor=[Math]::Min(1.0,1200.0/[Math]::Max($bmp.Width,$bmp.Height))
        $size=New-Object Drawing.Size([Math]::Max(1,[int]($bmp.Width*$factor)),[Math]::Max(1,[int]($bmp.Height*$factor)))
        $small=New-Object Drawing.Bitmap($bmp,$size)
        $stream=New-Object IO.MemoryStream
        try{
            $small.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
            return @{geometry=$g;jpeg=[Convert]::ToBase64String($stream.ToArray())}
        }finally{$stream.Dispose();$small.Dispose()}
    }finally{$bmp.Dispose()}
}
function Point-Info($h,$r) {
    $g=Geometry $h
    foreach($field in 'left','top','width','height'){if($g[$field] -ne $r.geometry.$field){throw 'stale'}}
    if($r.width -le 0 -or $r.height -le 0 -or $r.x -lt 0 -or $r.y -lt 0 -or $r.x -ge $r.width -or $r.y -ge $r.height){throw 'stale'}
    $px=$g.left+[int][Math]::Floor(($r.x+0.5)*$g.width/$r.width)
    $py=$g.top+[int][Math]::Floor(($r.y+0.5)*$g.height/$r.height)
    $p=New-Object DshDesktopNative+Point($px,$py)
    if([DshDesktopNative]::GetForegroundWindow() -ne $h -or [DshDesktopNative]::GetAncestor([DshDesktopNative]::WindowFromPoint($p),2) -ne $h){throw 'foreground'}
    $e=[System.Windows.Automation.AutomationElement]::FromPoint((New-Object Windows.Point($px,$py)))
    if(!$e -or $e.Current.IsPassword -or !$e.Current.IsEnabled){throw 'protected'}
    $parent=$e
    while($parent){
        if($parent.Current.IsPassword -or [DshDesktopNative]::PrivateEditor($h,[IntPtr]$parent.Current.NativeWindowHandle)){throw 'protected'}
        if($parent.Current.NativeWindowHandle -eq $h.ToInt64()){break}
        $parent=$walker.GetParent($parent)
    }
    if(!$parent){throw 'stale'}
    $name=[string]$e.Current.Name
    return @{x=$px;y=$py;rid=($e.GetRuntimeId() -join '.');name=$name.Substring(0,[Math]::Min(110,$name.Length));type=$e.Current.ControlType.ProgrammaticName}
}
function Open-Application([string]$app) {
    $apps=@{notepad='notepad.exe';calculator='calc.exe';explorer='explorer.exe';edge='msedge.exe';word='winword.exe';excel='excel.exe';powerpoint='powerpnt.exe';paint='mspaint.exe'}
    if(!$apps.ContainsKey($app)){throw 'unavailable'}
    $exe=$apps[$app]
    $candidates=@((Join-Path ([Environment]::SystemDirectory) $exe))
    if($app -eq 'explorer'){$candidates+=Join-Path $env:SystemRoot $exe}
    if($app -eq 'edge'){$candidates+=Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Microsoft\Edge\Application\msedge.exe'}
    foreach($base in 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths','Registry::HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths'){
        $k=Get-Item -LiteralPath ($base+'\'+$exe) -ErrorAction SilentlyContinue
        if($k){$candidates+=[string]$k.GetValue('')}
    }
    foreach($candidate in $candidates){
        if($candidate -and [IO.File]::Exists($candidate)){
            $start=New-Object Diagnostics.ProcessStartInfo
            $start.FileName=$candidate;$start.UseShellExecute=$false
            if($app -eq 'edge'){$start.Arguments='--new-window about:blank'}
            [void][Diagnostics.Process]::Start($start);return
        }
    }
    throw 'unavailable'
}
function Desktop-Operation($r) {
    if(![DshDesktopNative]::Interactive()){throw 'locked'}
    if($r.op -eq 'windows'){
        $rows=@(foreach($handle in [DshDesktopNative]::Windows()){$row=Window-Info $handle;if($row){$row}})
        return @{windows=@($rows | Select-Object -First 100)}
    }
    if($r.op -eq 'open_app'){Open-Application $r.app;return @{done=$true}}
    $h=Checked-Window $r.window
    $root=[System.Windows.Automation.AutomationElement]::FromHandle($h)
    if(!$root){throw 'window'}
    switch($r.op) {
        'inspect' {return Browse $root $h $null ([int]$r.offset)}
        'screenshot' {return Shot $h $root}
        'activate' {
            if([DshDesktopNative]::IsIconic($h)){[void][DshDesktopNative]::ShowWindowAsync($h,9)}
            if([DshDesktopNative]::GetForegroundWindow() -ne $h){
                [void][DshDesktopNative]::SetForegroundWindow($h)
                if([DshDesktopNative]::GetForegroundWindow() -ne $h){try{$root.SetFocus()}catch{}}
                if([DshDesktopNative]::GetForegroundWindow() -ne $h -and [DshDesktopNative]::ActivateVisibleCaption($h)){Start-Sleep -Milliseconds 120}
                if([DshDesktopNative]::GetForegroundWindow() -ne $h){throw 'foreground'}
            }
        }
        'point_target' {return Point-Info $h $r}
        'point' {
            $current=Point-Info $h $r
            foreach($k in 'rid','name','type','x','y'){if($current[$k] -cne $r.target.$k){throw 'stale'}}
            if(![DshDesktopNative]::ClickPoint($h,$current.x,$current.y)){throw 'foreground'}
        }
        default {
            $found=Browse $root $h $r.control 0
            if($found.info.actions -notcontains $r.op){throw 'unsupported'}
            if($null -ne $r.expected -and $found.info.value -cne $r.expected){throw 'stale'}
            [void](Checked-Window $r.window)
            if(![DshDesktopNative]::Interactive() -or $found.element.Current.IsPassword){throw 'protected'}
            $e=$found.element
            if($r.op -eq 'click'){Click-Control $e $h}
            elseif($r.op -eq 'set_text'){
                $p=$null
                if($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$p) -and !$p.Current.IsReadOnly){$p.SetValue([string]$r.text)}
                elseif(![DshDesktopNative]::FillEditor($h,[IntPtr]$e.Current.NativeWindowHandle,[string]$r.text)){throw 'unsupported'}
            }elseif($r.op -eq 'key'){
                if([DshDesktopNative]::GetForegroundWindow() -ne $h){throw 'foreground'}
                $fieldHandle=[IntPtr]$e.Current.NativeWindowHandle
                if(![DshDesktopNative]::FocusMatches($h,$fieldHandle)){
                    try{$e.SetFocus()}catch{[DshDesktopNative]::FocusDialogControl($h,$fieldHandle)}
                }
                if(![DshDesktopNative]::FocusMatches($h,$fieldHandle)){
                    $focused=[System.Windows.Automation.AutomationElement]::FocusedElement
                    if(!$focused -or $focused.Current.IsPassword -or ($focused.GetRuntimeId() -join '.') -cne $found.info.rid){throw 'stale'}
                }
                if(![DshDesktopNative]::Press($h,$r.key)){throw 'foreground'}
            }elseif($r.op -eq 'scroll'){
                $p=$e.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
                $direction=if($r.direction -eq 'up'){'LargeDecrement'}else{'LargeIncrement'}
                $p.Scroll('NoAmount',$direction)
            }else{throw 'unsupported'}
        }
    }
    return @{done=$true}
}
try{
    $request=[Console]::In.ReadToEnd() | ConvertFrom-Json
    $result=Desktop-Operation $request
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -Depth 8 -InputObject @{ok=$true;result=$result}))
}catch{
    $code=$_.Exception.Message
    if($code -notin 'locked','protected','window','stale','unsupported','foreground','unavailable','capture'){$code='failed'}
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject @{ok=$false;error=$code}))
    exit 1
}
