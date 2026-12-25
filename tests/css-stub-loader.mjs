/* The frame's components import their CSS next to them. This runner cannot load a .css file, so a
   test that needs a frame component registers this hook and the import becomes an empty module.
   It proves nothing about the CSS, which is the point: the DOM order is what the test is for. */
export async function load(url, context, next) {
  if (url.endsWith('.css'))
    return { format: 'module', source: 'export default {};', shortCircuit: true };
  return next(url, context);
}
