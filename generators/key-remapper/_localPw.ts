/**
 *  Generates keyRemapperMac/rules/_localPw.json (Alt + V types LOCAL_PW).
 *  `make install` writes it to build/home and reads LOCAL_PW from the repo's .env.
 */

// @ts-expect-error - process.env is not defined in the type definitions
const LOCAL_PW: string | undefined = process.env.LOCAL_PW;

function getKeyEventsFromLetter(letter: string) {
  if (/[a-z]/.test(letter)) return letter.toUpperCase();
  if (/[0-9]/.test(letter)) return letter;
  if (/[A-Z]/.test(letter)) return `ShiftL+${letter}`;
  if (letter === '$') return 'ShiftL+4';

  throw new Error(`LOCAL_PW has an unsupported character: ${letter}`);
}

const rules = LOCAL_PW
  ? [
      {
        from: ['V'],
        modifiers: ['AltL'],
        to: Array.from(LOCAL_PW).map(getKeyEventsFromLetter).join(' '),
      },
    ]
  : [];

console.log(JSON.stringify(rules, null, 2));
