import type { Action } from './actions';
import type { InputState } from './InputState';
import type { Disposer } from '../core/Disposer';

/** Maps KeyboardEvent.code to actions. Only prevents default for bound keys during play. */
export class KeyboardSource {
  enabled = true;
  /** While set, the next keydown is handed here instead of the game (rebinding UI). */
  capture: ((code: string) => void) | null = null;
  constructor(
    private readonly state: InputState,
    private readonly bindings: () => Record<string, Action>,
    disposer: Disposer,
    target: Window = window,
  ) {
    disposer.listen(target, 'keydown', (e: KeyboardEvent) => {
      if (this.capture) {
        e.preventDefault();
        const fn = this.capture;
        this.capture = null;
        fn(e.code);
        return;
      }
      const a = this.bindings()[e.code];
      // Only bound keys during focused play are swallowed (no page scrolling); pause stays live in menus.
      if (!this.enabled && a !== 'pause') return;
      if (this.isTypingTarget(e.target)) return;
      if (!a) return;
      e.preventDefault();
      this.state.lastDevice = 'keyboard';
      this.state.press(a, e.timeStamp || performance.now());
    });
    disposer.listen(target, 'keyup', (e: KeyboardEvent) => {
      const a = this.bindings()[e.code];
      if (!a) return;
      this.state.release(a);
    });
    disposer.listen(target, 'blur', () => this.state.clear());
  }

  private isTypingTarget(t: EventTarget | null): boolean {
    const el = t as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  }
}
