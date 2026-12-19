// Hammerspoon 2 runs this file at global scope, where compiled TypeScript
// breaks (it needs `exports`), so it stays plain JS and loads main.ts's output.
require('./main.js');
