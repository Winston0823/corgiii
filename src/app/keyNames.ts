/** Human-readable names for KeyboardEvent.code values. */
export function keyName(code: string): string {
  const named: Record<string, string> = {
    Space: 'Space', ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt', AltRight: 'R-Alt', Escape: 'Esc', Backquote: '`', ArrowUp: '↑', ArrowDown: '↓',
    ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Tab: 'Tab', Backspace: 'Bksp', Comma: ',', Period: '.',
    Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=',
  };
  if (named[code]) return named[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

/** Gamepad prompts (standard mapping, Xbox-style labels). */
export const padPrompts: Partial<Record<string, string>> = {
  push: 'X', brake: 'B', ollie: 'A', grind: 'Y', spinLeft: 'LB', spinRight: 'RB', pump: 'LT', flip: 'RT',
  reset: 'View', pause: 'Menu', recenter: 'L3', manual: 'D-pad ↓', left: 'L-stick', right: 'L-stick',
};
