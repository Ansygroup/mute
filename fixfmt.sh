#!/bin/bash
set -u
cd /workspace/win3
TOKEN=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
P=/tmp/pfmt/node_modules/.bin/prettier

fix_branch () {
  local b="$1" msg="$2"
  git checkout -q "$b" || { echo "checkout failed $b"; return 1; }
  local files
  files=$(git diff --name-only origin/main | grep -vE '\.(py|sh)$')
  node "$P" --config .prettierrc.json --write $files >/dev/null 2>&1
  git add -A
  if git diff --cached --quiet; then
    echo "$b: nothing to format"
  else
    git -c user.email=agent@ansygroup.local -c user.name="Mute agent" commit -q -m "$msg"
    git push -q "https://x-access-token:$TOKEN@github.com/Ansygroup/mute.git" "HEAD:refs/heads/$b" && echo "$b: pushed $(git rev-parse --short HEAD)"
  fi
}

git fetch -q --depth 1 "https://x-access-token:$TOKEN@github.com/Ansygroup/mute.git" feat/job-budget
git checkout -q -B feat/job-budget FETCH_HEAD
python3 - <<'PY'
import re
p='tests/job-calls.test.ts'
s=open(p).read().split('\n')
for i in (1,5):
    if i < len(s) and s[i].strip().startswith('//'):
        body=s[i].lstrip()[2:].lstrip()
        indent=s[i][:len(s[i])-len(s[i].lstrip())]
        s[i]=indent+'// '+body[:1].upper()+body[1:]
open(p,'w').write('\n'.join(s))
print('comments capitalized')
PY
fix_branch feat/job-budget "style(budget): the test comments and the wrapped lines the linter reads"
fix_branch fix/busy-chain-text "style(free-tier): the wrapped line prettier wants"
fix_branch fix/runtime-parts "style(runtime): the wrapped line prettier wants"
git checkout -q fix/visible-name
echo done
