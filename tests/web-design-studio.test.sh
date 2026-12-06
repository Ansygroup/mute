#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
S="$D/src/runtime/skills"
for n in studio-orchestrator creative-direction ux-information-architecture premium-visual-design motion-engineering frontend-engineering threejs-webgl content-and-conversion seo-geo-aeo performance-core-web-vitals accessibility-quality browser-qa security-review; do
  f="$S/$n/SKILL.md"
  [ -f "$f" ] || { echo "FAIL missing $f"; exit 1; }
  grep -q "^name: $n\$" "$f" || { echo "FAIL name mismatch in $f"; exit 1; }
  grep -q "^description: ..*" "$f" || { echo "FAIL description missing in $f"; exit 1; }
done
for r in PROJECT-INTAKE.md ACCEPTANCE-CRITERIA.md SOURCE-CATALOG.md AGENT-STARTER-PROMPT.md INSTINCT-INTEGRATION.md; do
  [ -f "$S/studio-orchestrator/references/$r" ] || { echo "FAIL missing reference $r"; exit 1; }
done
grep -q "Acceptance Criteria" "$S/studio-orchestrator/references/ACCEPTANCE-CRITERIA.md" || { echo FAIL acceptance content; exit 1; }
grep -q "studio-orchestrator" "$S/studio-orchestrator/SKILL.md" || { echo FAIL orchestrator self-reference; exit 1; }
echo "web-design-studio tests: OK"
