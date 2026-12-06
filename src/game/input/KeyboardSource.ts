import type { Action } from './actions';
import type { InputState } from './InputState';
import type { Disposer } from '../core/Disposer';

/** Maps KeyboardEvent.code to actions. Only prevents default for bound keys during play. */
export class KeyboardSource {
  enabled = true;
  constructor(
    private readonly state: InputState,
    private readonly bindings: Record<string, Action>,
    disposer: Disposer,
    target: Window = window,
  ) {
    disposer.listen(target, 'keydown', (e: KeyboardEvent) => {
      if (!this.enabled || this.isTypingTarget(e.target)) return;
      const a = this.bindings[e.code];
      if (!a) return;
      e.preventDefault();
      this.state.lastDevice = 'keyboard';
      this.state.press(a, e.timeStamp || performance.now());
    });
    disposer.listen(target, 'keyup', (e: KeyboardEvent) => {
      const a = this.bindings[e.code];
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
