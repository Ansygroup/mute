p = '.github/workflows/release-verify.yml'
s = open(p).read()

old = """  # A tag push starts this run without needing the Actions permission a dispatch does. The suffix
  # Is stripped in the job, so `mute-v0.10.10-verify` checks the `mute-v0.10.10` release.
  push:
    tags:
      - 'mute-v*-verify'"""
new = """  # A tag push starts this run without needing the Actions permission a dispatch does. The prefix
  # Is what keeps the release build out of it: `windows-build` runs on `mute-v*`, and `verify/` does
  # Not match that pattern, so `verify/mute-v0.10.10` checks the release without rebuilding it.
  push:
    tags:
      - 'verify/mute-v*'"""
assert old in s
s = s.replace(old, new, 1)

old_tag = """          $tag = if ($event -eq 'workflow_dispatch') { '${{ inputs.tag }}' } else { '${{ github.ref_name }}' -replace '-verify$', '' }"""
new_tag = """          $tag = if ($event -eq 'workflow_dispatch') { '${{ inputs.tag }}' } else { '${{ github.ref_name }}' -replace '^verify/', '' }"""
assert old_tag in s
s = s.replace(old_tag, new_tag, 1)
open(p, 'w').write(s)
print('prefix trigger')
