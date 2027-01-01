// Verified against v0.1.1 Core (bf5ea39), review/metrics/packages.json
// and review/logs/core-SHA256SUMS. Standard builds except for the local Windows lock fix.
// The original Windows archive starts, but cannot lock an append-only file.
export const originalWindowsPackage='230388f827fd58141f1f5252e953eff0e5088017135b6c7fb19087585a0f5830'
export const originalWindowsSize=8507684
export const windowsPatchDigest='40435818ade01dd80af213cd838eeaaa57be161e550ac82d364a349d40799556'
export const coreRelease='0.1.1'
export const corePackages=[
  {
    platform:'linux-x64',file:'moyuan-core-linux-x86_64-static.tar.gz',size:6904526,
    sha256:'a4797cc2df737eb0128be6217a6f6280acf4174944d78f7ab4cf1fe4f43eb049',
    binarySize:14203696,binaryHash:'442268fd0c7d82c99cf2b5a0eb53bd0576e06d2a686d12cdc060d5ddc9e7de6a',
  },
  {
    platform:'win32-x64',file:'moyuan-core-windows-x86_64-dog-lock1.zip',size:8508918,
    sha256:'0b84931bfd999b4c66f5cc260d0323f47d0403d57fa06b3e6bef276ad7a43000',
    binarySize:17027072,binaryHash:'31bddfb3050894b146f21bdc4de74f2444bd4d8a85e3915a8d4e916002fb4b27',
  },
  {
    platform:'darwin-x64',file:'moyuan-core-macos-x86_64.tar.gz',size:8363900,
    sha256:'42b800d2aa1e3ac43a984af553500863d1d99b96901c4579b6f874cd9de937ee',
    binarySize:16379392,binaryHash:'14733a56fa1bd1b515de5f40140c6a34e559bcc4ac6b984b98ca964c42810a23',
  },
  {
    platform:'darwin-arm64',file:'moyuan-core-macos-aarch64.tar.gz',size:7960789,
    sha256:'af72b07d0310ee8ac2076db28e18578ec784e188a6153f817f36ff2ac395428a',
    binarySize:15387280,binaryHash:'7898c14d6399d327cacd1dbc1cb5156f95fdf83bb27278e5f1b53a7de65dee98',
  },
]
