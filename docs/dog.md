# Dog 接入与部署指南

在本机 DSH 左侧选择「Dog 助手」。首次发送文字、开始语音或点「本机部署」都会创建独立会话。已经设置过个人助理的用户可直接继续。用 `/dog bind` 把另一段 DSH 会话接入前，先在原会话断开消息渠道，以免新会话被发往原来的账号。旧指令 `/dot bind` 继续可用。

## 对话和通话

- 回车发送，Shift + 回车换行。输入法选字时按回车不会发送。上翻历史时，回复仍然继续，点向下箭头回到最新消息。
- 本机生成时可补充方向，也可以停止本轮。遇到审批或需要回答的问题，打开 DSH 原会话处理。活动面板显示近期任务和公开的工具进度。
- 点「实时语音」后才会请求麦克风。说完稍作停顿，Dog 会把转写文本发到当前会话，并逐句朗读回复。你可以开口打断、点停止、静音或挂断。使用耳机能减少扬声器回声触发误打断。挂断释放麦克风并停止朗读，已经送到模型的任务仍可以在文字页停止。
- 语音识别优先使用 DSH 已就绪的语音服务，选用该服务时音频按它的配置处理。Windows 也可使用系统中文语音识别。朗读使用浏览器本地中文声音或 Windows 系统语音库。如果提示未就绪，请检查 DSH 的语音设置或系统语言包。
- 通话分为语音检测、转写、模型流式回复和语音合成。切换到云端后仍由桌面负责录音和朗读，向云端 Dog 发送转写文字。未设置语音组件时仍可用文字。
- 点击左上角头像可以修改名字、毛色和偏好。活动面板列出最近 16 轮任务。开启计划任务的实例可以按运行时区安排一次或每天的提醒。触发提醒会调用当前模型。

## 墨渊文字记忆

在 Dog 顶栏点「记忆」。这里管理当前 Dog 的长期记忆。点击头像添加的固定偏好仍在「自定义」中，每轮都会提供给模型，原有 `/记住`、`/记忆` 和 `/忘记` 指令继续管理固定偏好。

| 模式 | 从新对话整理 | 在面板添加 | 回答前按话题回想 |
| --- | --- | --- | --- |
| 自动（核心版可用时默认） | 开 | 开 | 开 |
| 手动 | 关 | 开 | 开 |
| 暂停 | 关 | 关 | 关 |

核心版尚未安装或暂时不可用时，也可预先选择模式。暂停后仍可在面板中主动查找、清空已保存的记忆。

- 本机仅处理选作 Dog 的 DSH 会话。切换绑定后按会话分库，切回会恢复原来的记忆和模式。云端使用独立数据卷。装好后从新输入开始，不回填旧对话，不读取其他墨渊插件的数据。
- 已配对的微信、个人 QQ、QQ 官方机器人和自写前端都代表同一个人，共用当前 Dog。自写前端的聊天密钥不能直接调用管理接口，但可以通过对话回想记忆。请只连接本人的设备和账号。
- 只接收人发来的纯文字和语音转写文字。包含附件的整条消息、工具结果、助手回复和定时提醒会跳过。单条消息可以写成 `/不记 这条只聊一次`，本次输入就不会触发墨渊回想或写入。要连续聊几轮私人话题，请先选择「暂停」。两种方式都不会关闭 DSH 或云端的聊天记录。常见密钥和验证码会过滤，但无法保证识别全部敏感信息。
- 当前问题先用于回想，本轮结束后再交给墨渊整理。中断的回合也可以留下真人输入。原事件按消息标识去重，同渠道 120 秒内的相同文字也会合并。Dog 运行时按实例所在时区每天 02:00 后检查维护。核心版缺失、异常或本次回想超时，Dog 会继续回答。
- 最近记录在自动整理完成后更新。正在查看搜索结果时不会自动重复查询。「回想测试」会展示墨渊为这个问题找到的相关文字。默认按文字匹配，不配置外部语义模型。没有命中时，换用原话里的词再试。侧栏只显示回想正文，不显示内部回执，也不会把查询当作新偏好保存。
- 墨渊在实例所在机器运行，相关文字会随问题交给当前对话模型。清空需要在面板再次确认，范围仅限当前实例的当前助理。v0.1.1 的 `memory.forget` 会清空该身份的全部记忆，面板不提供单条删除。固定偏好、DSH 原始会话、云端对话历史和外部消息不会随之删除。暂停或清空后，以前的 DSH 上下文快照或回复仍可能包含当时的内容。

### 核心版程序

适配目标为墨渊 Rust v0.1.1 Core。程序版本应显示 `moyuan 0.1.1+core`。使用独立进程和标准输入输出，不需要安装 Python、GitHub CLI 或另一个 DSH 记忆插件。Dog 不会自动下载模型。请保留核心版附带的许可文件。

已安装的桌面端在下次正常启动时加载新的后台。打开「Dog 助手 → 记忆」即可查看当前核心版本。可以先选择「手动」，添加「我住在杭州。」，再输入「我住在哪里？」做回想测试。查找本身不会保存新记忆。

从 [DSH·X v1.0.2 安装包](https://github.com/unhuman1146/dsh-x/releases/download/v1.0.2/dsh-x-1.0.2.tgz) 安装时，插件会优先使用包内 `runtime/moyuan-core/` 下匹配平台的程序，首次运行前校验其 SHA-256。Windows x64 和 Linux x64 均已内置。Git 源码不包含程序。

从源码运行且需要另行安装时，请先将 `DSH_HOME` 设为当前 DSH 使用的主目录，在 DSH·X 目录下执行 `node scripts/install-dog-core.js <程序包路径>`。安装器按[版本清单](../features/dog/core-release.js)离线核对程序包和程序本身的 SHA-256，随程序安装 LICENSE、NOTICE 和 THIRD-PARTY.md，已有的不同版本不会被覆盖。

- Windows x64 使用发行包内 `win32-x64/moyuan.exe`，附带 `windows-lock.patch`。它基于墨渊 v0.1.1 Core（`bf5ea39`），版本号仍显示 `0.1.1+core`。原版 `moyuan-core-windows-x86_64.zip` 在本机能启动，建库时会因追加模式的文件句柄无法加锁而报「拒绝访问」。兼容构建仅调整 Windows 数据库锁和审计日志锁。该程序与补丁一并随 DSH·X 发行。
- x64 云主机使用包内的 `linux-x64/moyuan`，与正式的 `moyuan-core-linux-x86_64-static.tar.gz` 一致。当前没有提供 Linux ARM64 的预置程序。

- 桌面端按 `DSH_HOME/dsh-x/runtime/moyuan-core/<平台>-<架构>/` 发现核心程序。Windows x64 文件为 `win32-x64/moyuan.exe`，其余平台程序名为 `moyuan`。可用服务端环境变量 `DSHX_MOYUAN_CORE` 指定本机可信程序的绝对路径。网页和聊天消息不能设置路径。记忆位于 `DSH_HOME/dsh-x/dog-memory/` 下独立目录。
- 新建云端容器时，如运行时目录中有对应的静态核心程序、校验文件和许可文件，会核对架构和校验值并通过 SSH 传输。v0.1.1 的 Linux 标准包提供 x64 架构。云端使用 `/app/moyuan-core` 和 `/data/dog-memory/`。现有容器重启不会自动更换镜像。部署不会打包本机记忆、密钥或历史。

使用 Git 源码时，可从发行包内的 `package/runtime/moyuan-core/` 将对应的平台目录完整复制到 `DSH_HOME/dsh-x/runtime/moyuan-core/`。需要备份程序时，可单独保留运行时目录中的 `win32-x64` 文件夹，包括校验文件、补丁和许可文件。记忆库和密钥不会随该文件夹复制。

在独立目录从 [v0.1.1 Core 源码](https://github.com/unhuman1146/dsh-x/releases/download/v1.0.2/moyuan-core-0.1.1-source.tar.gz)重建 Windows 程序时，先应用[文件锁补丁](../scripts/patches/moyuan-core-0.1.1-windows-lock.patch)。以下命令用于已准备好 Rust 1.100.0、Windows GNU 目标、MinGW 和锁定依赖的 Linux 构建环境。将 `DSHX_ROOT` 设为 DSH·X 项目根目录，从墨渊核心版源码根目录运行。编译时保留核心版的默认特性，沿用原始 `Cargo.lock`。自行编译的程序可通过 `DSHX_MOYUAN_CORE` 指定。

```sh
patch -p1 < "$DSHX_ROOT/scripts/patches/moyuan-core-0.1.1-windows-lock.patch"
export CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc
export AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="--remap-path-prefix=$(dirname "$PWD")=/build -C link-arg=-Wl,--no-insert-timestamp"
cargo build --frozen --release --target x86_64-pc-windows-gnu --bin moyuan -p moyuan
```

### 本地验证

在源码目录运行 `node --test features/dog/test/*.test.js` 即可检查对话、权限、渠道、记忆模式和故障处理。以下两项按环境启用。

- 将 `DSHX_TEST_APP` 设为 DSH Desktop 的 `resources/app` 绝对路径，测试会加载已有的 DSH 对话循环，使用内存会话和模拟模型检查当轮提示词。
- 将 `DSHX_MOYUAN_TEST_BIN` 设为当前系统可执行的可信核心版绝对路径，测试会在临时目录中运行墨渊，验证重启后回想、并发写入、隔离、清空及本地模拟的云端服务。未指定路径时，对应测试会标记为跳过。

## 连接应用

几个入口共用当前实例的会话上下文。只连接本人私聊或由你控制的程序。不要把接入密钥、配对码或管理凭据给其他人。

| 入口 | 第一次连接 | 收发范围 |
| --- | --- | --- |
| 微信 | 用本人微信扫码并确认，在机器人私聊中发第一条消息 | 后续会话回复同步到手机。本机可用已有的审批、目标和提醒指令 |
| 个人 QQ | 在运行 Dog 的主机启动自备的 [OneBot v11 正向 WebSocket](https://github.com/botuniverse/onebot-11/blob/master/communication/ws.md) 服务。填写通用端点和独立的 Access Token | 只处理配对好友的私聊文字 |
| QQ 官方机器人 | 在 [QQ 开放平台](https://q.qq.com/) 创建机器人，按平台要求配置单聊事件、网关和 IP 白名单。填写 AppID 与 AppSecret | 采用[官方 C2C 网关协议](https://github.com/tencent-connect/qqbot-nodejs/blob/main/USAGE.md)，只处理配对人的单聊 |
| 自写前端 | 填入本地监听端口，网页直连时再填写精确来源。启用后立即保存只显示一次的密钥 | 用 Bearer 密钥提交当前消息，支持普通回复和 SSE 增量 |

两个 QQ 入口都要在五分钟内把页面展示的 `/绑定 配对码` 发到相应私聊中。配对码过期后可以重新获取。不会处理群聊。OneBot 支持本机 `ws://127.0.0.1:6700/` 或远端 `wss://`，不要把令牌写进 URL。个人 QQ 需另有可用的 OneBot 适配服务。

QQ 和自写前端只接收自己发起的回答，不能直接批准 DSH 操作。微信启用后会同步这段会话后续的回答，因此也可能看到从其他入口发起的结果。微信授权过期后，选择「重新扫码连接」，确认前请留意待发微信消息和电脑访问授权的清理说明。

## 自写前端示例

默认地址为 `http://127.0.0.1:18789/v1`。可用 `GET /v1/models` 检查连接。聊天采用 Chat Completions 文本子集，模型名填 `dog`，只使用 `messages` 中最后一条用户文字，历史由当前 Dog 管理。每条最多 12000 字。一次只处理一个外部请求，收到 429 时请稍后再发。关闭客户端连接不会替你停止已经开始的模型任务。

下面的 Node.js 示例从环境变量读取密钥。不要在公开网页、网址、仓库或浏览器持久存储中保存密钥。给浏览器提供应用时，优先由自己的服务端代管密钥。

```js
const base = process.env.DOG_BASE_URL || 'http://127.0.0.1:18789/v1'
if (!process.env.DOG_TOKEN) throw new Error('请先配置 DOG_TOKEN')
const res = await fetch(base + '/chat/completions', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.DOG_TOKEN,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'dog', stream: true,
    messages: [{role: 'user', content: '你好，Dog'}],
  }),
})
if (!res.ok) throw new Error('Dog HTTP ' + res.status)
let pending = ''
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
  pending += chunk
  const events = pending.split('\n\n')
  pending = events.pop()
  for (const event of events) {
    if (!event.startsWith('data: ') || event === 'data: [DONE]') continue
    const item = JSON.parse(event.slice(6))
    if (item.error) throw new Error(item.error.message)
    process.stdout.write(item.choices[0].delta.content || '')
  }
}
```

如果只需要最终文本，把 `stream` 设为 `false`，从 `(await res.json()).choices[0].message.content` 读取回复。停用入口会关闭端口并撤销原密钥。

## 一键上云

1. 准备一台能运行 Docker 的 Linux 云主机。桌面需要 OpenSSH 客户端。先在本机按云主机提供的指纹核对服务器，配置系统 SSH 密钥登录，并确认该账号有运行 Docker 的权限。Dog 使用系统 SSH，不接收 SSH 密码或私钥内容。
2. 在「部署」填写服务器、SSH 用户和端口。NAT 环境填写提供商映射的外部 SSH 端口。例如公网端口 41222 映射到主机 22，页面填写 41222。云端管理端口默认 18788，只在服务器的回环地址监听，无需对公网开放。SSH 服务需允许到该地址的 TCP 转发。
3. 点「检查环境」验证 Linux 和 Docker。检查还会报告当前账号能否读写 `/dev/kvm`。NAT 解决端口访问，虚拟机支持还取决于硬件、宿主权限与服务商策略。此版本部署 Docker 容器，不会创建临时虚拟机。
4. 填写模型的 HTTPS 地址、模型 ID 与单独的 API Key。支持兼容 Chat Completions 的接口，或云主机回环地址上的 HTTP 服务。默认填写 [DeepSeek 接口](https://api-docs.deepseek.com/zh-cn/)，可修改。请核对接收密钥的服务地址和费用。
5. 点「一键上云」。Dog 通过 SSH 发送限定的运行时代码和单独的配置，在云主机构建镜像，创建独立卷和容器，再通过 SSH 检查服务。云主机要能获取 Node 镜像和 npm 依赖。检查通过会进入云端对话，之后可在「部署」切换回本机。

云端实例拥有独立的历史、偏好、提醒、密钥和渠道绑定。它可以在桌面关闭后继续提供文字对话和提醒，不会同步本机文件、DSH 历史、账号、工具授权、长期目标或电脑控制权。云端渠道需分别配对。模型调用、服务器和流量可能产生费用。

云端服务使用 Linux 主机网络，管理接口和可选的自写前端接口只监听回环地址。桌面利用 [OpenSSH 的标准输入输出转发](https://man.openbsd.org/ssh.1#W) 管理实例。需要从另一台自己的电脑调用云端前端接口时，在「自写前端」查看该实例对应的 SSH 转发命令。

云端配置、绑定和对话保存在独立的 [Docker 数据卷](https://docs.docker.com/engine/storage/volumes/) 中。配置文件使用受限文件权限。拥有主机管理员或 Docker 管理权限的人可以访问这些内容，请保护主机、磁盘和备份。模型密钥可以在「部署 → 更换模型或密钥」更新。

停止容器会暂停所有云端渠道和提醒，保留数据。重新启动后会处理到期的提醒，错过的每日提醒只补一次。「解除管理」只删除桌面保存的管理信息。务必先记录容器名、备份数据，按需停止服务。解除后容器和卷仍留在服务器上。
