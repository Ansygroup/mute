/*
 * The autonomy gate lives in shared/, because the runtime applies it and the runtime may not
 * import from the server layer. This path is kept for the design and for the server callers.
 */
export * from '../shared/autonomy.ts';
