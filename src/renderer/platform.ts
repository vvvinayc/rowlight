// Small differences between Windows / Linux and the Mac.

export const isMac = /Mac/i.test(navigator.platform);
export const isWindows = /Win/i.test(navigator.platform);

/** Ctrl, or on a Mac also Command: both work for every Rowlight shortcut. */
export const mod = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || (isMac && e.metaKey);
