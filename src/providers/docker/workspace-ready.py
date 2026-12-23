#!/usr/bin/env python3
import argparse
import importlib.util
import json
import os
import shutil
import socket
import sys
import tempfile

TOOLS = [
    ('node', 'core', None),
    ('npm', 'core', None),
    ('python3', 'core', None),
    ('git', 'core', None),
    ('curl', 'core', None),
    ('jq', 'core', None),
    ('rg', 'core', None),
    ('pipx', 'install', None),
    ('ffmpeg', 'media', None),
    ('yt-dlp', 'media', 'pipx install yt-dlp'),
    ('save-video', 'media', None),
    ('soffice', 'documents', None),
    ('pdftotext', 'documents', None),
    ('qpdf', 'documents', None),
    ('gs', 'documents', None),
    ('tesseract', 'documents', None),
    ('sqlite3', 'data', None),
    ('zip', 'files', None),
    ('unzip', 'files', None),
]

MODULES = [
    ('pypdf', 'pypdf'),
    ('pdfplumber', 'pdfplumber'),
    ('openpyxl', 'openpyxl'),
    ('docx', 'python-docx'),
    ('pptx', 'python-pptx'),
    ('pillow_heif', 'pillow-heif'),
    ('PIL', 'pillow'),
    ('requests', 'requests'),
    ('bs4', 'beautifulsoup4'),
]

HOSTS = [('registry.npmjs.org', 443), ('pypi.org', 443)]


def size(value):
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if value < 1024 or unit == 'TB':
            return f'{value:.0f} {unit}' if unit == 'B' else f'{value:.1f} {unit}'
        value /= 1024


def read(path):
    try:
        with open(path) as file:
            return file.read().strip()
    except OSError:
        return None


def limits():
    memory = read('/sys/fs/cgroup/memory.max')
    cpu = read('/sys/fs/cgroup/cpu.max')
    pids = read('/sys/fs/cgroup/pids.max')
    result = {}
    if memory and memory != 'max' and memory.isdigit():
        result['memory'] = size(int(memory))
    if cpu:
        quota, _, period = cpu.partition(' ')
        if quota != 'max' and quota.isdigit() and period.isdigit() and int(period):
            result['cpus'] = round(int(quota) / int(period), 2)
    if pids and pids.isdigit():
        result['processes'] = int(pids)
    result.setdefault('cpus', os.cpu_count())
    return result


def writable(path):
    try:
        with tempfile.NamedTemporaryFile(dir=path, prefix='.mute-ready-'):
            return True
    except OSError:
        return False


def disk(path):
    try:
        usage = shutil.disk_usage(path)
    except OSError:
        return None
    return {'path': path, 'free': size(usage.free), 'freeBytes': usage.free}


def reach(host, port, timeout):
    try:
        address = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)[0][4]
    except OSError as error:
        return {'host': host, 'ok': False, 'reason': f'name lookup failed ({error.strerror or error})'}
    try:
        with socket.create_connection(address, timeout=timeout):
            return {'host': host, 'ok': True}
    except OSError as error:
        return {'host': host, 'ok': False, 'reason': f'connection failed ({error.strerror or error})'}


def check(offline, timeout):
    tools = []
    steps = []
    for name, group, install in TOOLS:
        found = shutil.which(name) is not None
        tools.append({'name': name, 'group': group, 'ok': found})
        if not found:
            steps.append(install or f'{name} is missing from this workspace; use another installed tool or a web app.')
    modules = []
    for module, package in MODULES:
        found = importlib.util.find_spec(module) is not None
        modules.append({'name': package, 'ok': found})
        if not found:
            steps.append(f'pip install {package}')
    cwd = os.getcwd()
    home = os.path.expanduser('~')
    storage = {
        'workspace': disk(cwd),
        'home': disk(home),
        'workspaceWritable': writable(cwd),
    }
    if not storage['workspaceWritable']:
        steps.append('The current folder is read-only; write outputs to the task workspace.')
    for place in ('workspace', 'home'):
        entry = storage[place]
        if entry and entry['freeBytes'] < 512 * 1024 * 1024:
            steps.append(f'Only {entry["free"]} free in {entry["path"]}; remove large temporary files first.')
    network = None if offline else [reach(host, port, timeout) for host, port in HOSTS]
    if network and not any(item['ok'] for item in network):
        steps.append('No internet from this workspace; use files already here or the browser.')
    core = all(item['ok'] for item in tools if item['group'] == 'core')
    ready = core and storage['workspaceWritable'] and (network is None or any(item['ok'] for item in network))
    return {
        'ready': ready,
        'python': sys.executable,
        'limits': limits(),
        'storage': storage,
        'network': network,
        'tools': tools,
        'pythonModules': modules,
        'nextSteps': list(dict.fromkeys(steps)),
    }


def text(report):
    lines = ['Ready.' if report['ready'] else 'Not ready.']
    missing = [item['name'] for item in report['tools'] if not item['ok']]
    present = [item['name'] for item in report['tools'] if item['ok']]
    lines.append('Tools: ' + ', '.join(present) + '.')
    if missing:
        lines.append('Missing tools: ' + ', '.join(missing) + '.')
    absent = [item['name'] for item in report['pythonModules'] if not item['ok']]
    if absent:
        lines.append('Missing Python packages: ' + ', '.join(absent) + '.')
    storage = report['storage']
    for place in ('workspace', 'home'):
        if storage[place]:
            lines.append(f'{place.capitalize()}: {storage[place]["free"]} free in {storage[place]["path"]}.')
    lines.append('Workspace writable: ' + ('yes' if storage['workspaceWritable'] else 'no') + '.')
    limit = report['limits']
    parts = [f'{key} {value}' for key, value in limit.items() if value is not None]
    if parts:
        lines.append('Limits: ' + ', '.join(parts) + '.')
    if report['network'] is None:
        lines.append('Internet: not checked (--offline).')
    else:
        for item in report['network']:
            lines.append(f'Internet {item["host"]}: ' + ('ok.' if item['ok'] else item['reason'] + '.'))
    if report['nextSteps']:
        lines.append('Next steps:')
        lines.extend('- ' + step for step in report['nextSteps'])
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(prog='mute-ready', description='Check what this Mute workspace can do right now.')
    parser.add_argument('--json', action='store_true', help='print JSON')
    parser.add_argument('--offline', action='store_true', help='skip the internet check')
    parser.add_argument('--timeout', type=float, default=3.0, help='seconds per internet check')
    options = parser.parse_args()
    report = check(options.offline, max(0.2, min(options.timeout, 10.0)))
    for place in ('workspace', 'home'):
        if report['storage'][place]:
            report['storage'][place].pop('freeBytes', None)
    print(json.dumps(report, indent=2) if options.json else text(report))
    return 0 if report['ready'] else 1


if __name__ == '__main__':
    sys.exit(main())
