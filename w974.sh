#!/bin/bash
cd /workspace/win5
T=$(cat /home/sandbox/.vault/github-pat-ansygroup-mute-contents-workflows-expires-2027-03-a26666/password)
for i in $(seq 1 4); do
  H=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/pulls/974" | jq -r '.head.sha')
  S=$(curl -sS -H "Authorization: Bearer $T" "https://api.github.com/repos/Ansygroup/mute/commits/$H/check-runs?per_page=100")
  P=$(echo "$S" | jq '[.check_runs[] | select(.status != "completed")] | length')
  F=$(echo "$S" | jq -r '[.check_runs[] | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out") | .name] | join(",")')
  echo "attempt $i pending=$P fails=${F:-none}"
  if [ "$P" = "0" ]; then
    if [ -z "$F" ]; then
      curl -sS -X PUT -H "Authorization: Bearer $T" -H "Accept: application/vnd.github+json" \
        "https://api.github.com/repos/Ansygroup/mute/pulls/974/merge" \
        -d "{\"sha\":\"$H\",\"merge_method\":\"squash\"}" | jq -r '"merged=\(.merged) sha=\(.sha)"'
    else
      echo "not merging: $F"
    fi
    break
  fi
  sleep 25
done
