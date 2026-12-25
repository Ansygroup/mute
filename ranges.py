import json, subprocess

def versions(ref, path):
    text = subprocess.run(['git', 'show', f'{ref}:{path}'], capture_output=True, text=True).stdout
    data = json.loads(text)
    out = {}
    for section in ('dependencies', 'devDependencies', 'optionalDependencies'):
        for name, value in (data.get(section) or {}).items():
            out[name] = value
    return out

rows = []
for path in ('package.json', 'docs/package.json'):
    old = versions('origin/main', path)
    new = versions('HEAD', path)
    for name in sorted(set(old) | set(new)):
        if old.get(name) != new.get(name):
            rows.append((path, name, old.get(name, '-'), new.get(name, '-')))

print(len(rows), 'range changes')
for path, name, before, after in rows:
    print(f'| `{name}` | {before} | {after} | {path} |')
