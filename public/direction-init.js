(() => {
  // Runs before first paint, like theme-init.js, so the shell never renders one way and flips.
  let direction;
  try {
    direction = localStorage.getItem('nod.direction');
  } catch {}
  if (direction !== 'ltr' && direction !== 'rtl') direction = 'ltr';
  document.documentElement.dir = direction;
  document.documentElement.dataset.direction = direction;
})();
