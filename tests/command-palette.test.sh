#!/usr/bin/env bash
D=$(cd "$(dirname "$0")/.." && pwd)
grep -q "export function CommandPalette" "$D/src/web/components/command-palette.tsx" || { echo FAIL component; exit 1; }
grep -q "metaKey || event.ctrlKey" "$D/src/web/components/command-palette.tsx" || { echo FAIL hotkey; exit 1; }
grep -q "Escape" "$D/src/web/components/command-palette.tsx" || { echo FAIL escape; exit 1; }
grep -q "export const features" "$D/src/web/pages/features.tsx" || { echo FAIL features-export; exit 1; }
grep -q "CommandPalette" "$D/src/web/app.tsx" || { echo FAIL app-mount; exit 1; }
grep -q "export const visibleFeatures" "$D/src/web/pages/features.tsx" || { echo FAIL visible-features; exit 1; }
grep -q "visibleFeatures as featureList" "$D/src/web/app.tsx" || { echo FAIL palette-visible; exit 1; }
! grep -q "<Features />" "$D/src/web/app.tsx" || { echo FAIL features-route; exit 1; }
grep -q "run: () => draftInChat(template.brief)" "$D/src/web/app.tsx" || { echo FAIL palette-templates; exit 1; }
grep -q "palette-overlay" "$D/src/web/components/command-palette.css" || { echo FAIL css; exit 1; }
echo "command-palette tests: OK"
