---
name: threejs-webgl
description: Evaluates and builds optional 3D/WebGL website experiences with Three.js or React Three Fiber when 3D materially improves product understanding, interaction, or brand storytelling.
---

# Three.js and WebGL

## Gate before using 3D

Use 3D only when it helps users:

- understand a physical or spatial product
- configure or inspect an object
- explore a meaningful spatial story
- experience a distinctive brand concept that cannot be achieved more simply

Do not use 3D merely to make a website look expensive.

## Technical approach

- Start with a static visual fallback and progressive enhancement.
- Prefer optimized GLTF/GLB assets and compressed textures.
- Lazy-load 3D below the fold or on explicit interaction.
- Limit polygon count, texture size, draw calls, and shader complexity.
- Cap device pixel ratio on mobile.
- Pause rendering when the canvas is offscreen or the tab is hidden.
- Provide keyboard-accessible HTML controls for important actions.
- Respect reduced motion and provide a non-WebGL fallback.
- Ensure text, navigation, and CTA remain regular HTML.
- Test WebGL unavailable, context loss, low memory, and mobile thermal constraints.

## Decision record

Document why 3D is necessary, expected benefit, asset source/license, fallback, performance budget, and QA results.
