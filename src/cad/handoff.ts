// Files dropped on home that are CAD or BIM files: home hands them to the CAD & BIM page, which reads them when it opens.
let waiting: File[] = [];
export const handCad = (files: File[]) => { waiting = files; };
export const takeCad = (): File[] => { const f = waiting; waiting = []; return f; };
