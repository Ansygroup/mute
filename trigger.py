p = '.github/workflows/release-verify.yml'
s = open(p).read()

old = """on:
  workflow_dispatch:
    inputs:
      tag:
        description: 'Release tag, for example mute-v0.10.10'
        required: true
        type: string"""
new = """on:
  workflow_dispatch:
    inputs:
      tag:
        description: 'Release tag, for example mute-v0.10.10'
        required: true
        type: string
  # A tag push starts this run without needing the Actions permission a dispatch does. The suffix
  # Is stripped in the job, so `mute-v0.10.10-verify` checks the `mute-v0.10.10` release.
  push:
    tags:
      - 'mute-v*-verify'"""
assert old in s
s = s.replace(old, new, 1)

old_env = """    env:
      TAG: ${{ inputs.tag }}
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    steps:
      - name: Download the published installer and its manifest"""
new_env = """    env:
      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
    steps:
      - name: Resolve the release tag
        shell: pwsh
        run: |
          $event = '${{ github.event_name }}'
          $tag = if ($event -eq 'workflow_dispatch') { '${{ inputs.tag }}' } else { '${{ github.ref_name }}' -replace '-verify$', '' }
          if (-not $tag) { throw 'No tag to verify.' }
          Write-Host "verifying release $tag from a $event"
          "TAG=$tag" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8

      - name: Download the published installer and its manifest"""
assert old_env in s
s = s.replace(old_env, new_env, 1)
open(p, 'w').write(s)
print('trigger added')
