// "Open this PDF at these words": set by Search many PDFs, taken once by Read. Kept out of the address, so the words don't end up in the browser's history.
export interface Jump { q: string; whole: boolean; page: number; start: number }
let next: (Jump & { file: number }) | undefined;
export const setJump = (file: number, j: Jump) => { next = { file, ...j }; };
export const takeJump = (file: number): Jump | undefined => { const j = next?.file === file ? next : undefined; if (j) next = undefined; return j; };
