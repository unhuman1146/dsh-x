"""Build the DSH X release with a verified, separate Moyuan runtime.

Run from a clean Git checkout after building the client. The runtime argument
is the moyuan-core directory. No history, profile or arbitrary runtime file is
ever copied. Only the source ZIP contains the original core source archive.
"""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import zipfile

SOURCE = 'moyuan-core-0.1.1-source.tar.gz'
SOURCE_SHA = '4ba9e268b8ff7a99860595a67aa1662cc84a56f76b669c46f5e4e321f80d9e81'
PATCH = 'scripts/patches/moyuan-core-0.1.1-windows-lock.patch'
PLATFORMS = {'win32-x64': 'moyuan.exe', 'linux-x64': 'moyuan'}
NOTICES = {
    'LICENSE': '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986',
    'THIRD-PARTY.md': 'fc30f8f1ce3af175972c1808f036fc84160c5da3b24ad0acc3d0fec5da933641',
    'win32-x64': '84535b89e909bf90109cac7a415c6c8600538b438584db99c2e7d5c82f5a77fb',
    'linux-x64': '1b0632216a70548bcfa732f5c16200f9050bb291effd8716db3508f9a5c31ea9',
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def runtime_files(directory):
    spec = json.loads(subprocess.check_output([
        'node', '--input-type=module', '-e',
        "import * as s from './features/dog/core-release.js';console.log(JSON.stringify(s))"
    ]))
    require(spec['coreRelease'] == '0.1.1', 'Review release inputs for this core version')
    patch = Path(PATCH).read_bytes()
    require(sha(patch) == spec['windowsPatchDigest'], 'Unexpected Windows patch')
    files = {}
    for platform, binary in PLATFORMS.items():
        folder = directory / platform
        release = next(p for p in spec['corePackages'] if p['platform'] == platform)
        names = ['LICENSE', 'NOTICE', 'THIRD-PARTY.md', binary, binary + '.sha256']
        if platform == 'win32-x64':
            names.append('windows-lock.patch')
        for name in names:
            p = folder / name
            require(p.is_file() and not p.is_symlink() and p.resolve().parent == folder.resolve(), name)
            if name != binary:
                require(0 < p.stat().st_size <= 131072, name)
            else:
                require(p.stat().st_size == release['binarySize'], name)
            data = p.read_bytes()
            if name == binary:
                require(sha(data) == release['binaryHash'], binary)
            elif name == binary + '.sha256':
                require(data.decode().strip() == release['binaryHash'], name)
            elif name == 'windows-lock.patch':
                require(data == patch, name)
            else:
                require(sha(data) == NOTICES[platform if name == 'NOTICE' else name], name)
            files[f'runtime/moyuan-core/{platform}/{name}'] = data
    return files


def package_files():
    npm = 'npm.cmd' if os.name == 'nt' else 'npm'
    result = subprocess.check_output(
        [npm, 'pack', '--dry-run', '--ignore-scripts', '--json'],
        env={**os.environ, 'npm_config_update_notifier': 'false', 'npm_config_logs_max': '0'})
    info = json.loads(result)[0]
    tracked = subprocess.check_output(['git', 'ls-files', '-z']).decode().split('\0')
    sources = {}
    for name in filter(None, tracked):
        p = Path(name)
        require(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(Path.cwd()), name)
        require(not name.startswith(('runtime/', '.env', '.codex/')), name)
        sources[name] = p.read_bytes()
    names = {item['path'] for item in info['files'] if not item['path'].startswith('runtime/')}
    require({'package.json', 'index.js', 'client.js', 'cordis.patch.yml', PATCH,
             'features/dog/service.js', 'features/feedback/index.js', 'docs/cover.svg'} <= names,
            'Incomplete npm package')
    require(names <= sources.keys(), 'Untracked files in package')
    return info['version'], sources, {key: sources[key] for key in names}


def build(directory, source):
    require(sha(source) == SOURCE_SHA, 'Unexpected core source')
    version, sources, files = package_files()
    files.update(runtime_files(Path(directory)))
    tgz = io.BytesIO()
    with gzip.GzipFile(fileobj=tgz, mode='wb', mtime=0, compresslevel=6) as compressed:
        with tarfile.open(fileobj=compressed, mode='w', format=tarfile.PAX_FORMAT) as t:
            for name, data in sorted(files.items()):
                member = tarfile.TarInfo('package/' + name)
                member.size = len(data)
                member.mode = 0o755 if name.split('/')[-1] in PLATFORMS.values() else 0o644
                t.addfile(member, io.BytesIO(data))
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, 'w') as z:
        for name, data in sorted(sources.items()):
            z.writestr(zipfile.ZipInfo('dsh-x/' + name), data, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr(zipfile.ZipInfo(SOURCE), source)
    outputs = {f'dsh-x-{version}.tgz': tgz.getvalue(),
               f'DSHX-{version}-source.zip': archive.getvalue(), SOURCE: source}
    outputs['SHA256SUMS'] = ''.join(f'{sha(data)}  {name}\n' for name, data in outputs.items()).encode()
    return outputs


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runtime', type=Path)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    artifacts = build(args.runtime, args.source.read_bytes())
    args.output.mkdir(parents=True, exist_ok=False)
    for filename, data in artifacts.items():
        (args.output / filename).write_bytes(data)
        print(sha(data), filename)
