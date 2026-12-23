export function startHeroGlyph() {
  const dot = document.querySelector('#heroGlyph .lp-glyph-dot');
  if (!dot || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  dot.addEventListener('animationend', () => dot.classList.remove('mute-bounce'));
  setInterval(() => dot.classList.add('mute-bounce'), 3600);
}
