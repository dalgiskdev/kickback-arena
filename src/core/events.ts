export type Listener<T> = (payload: T) => void;

export class TypedSignal<T> {
  private readonly listeners: Listener<T>[] = [];

  public on(listener: Listener<T>): () => void {
    this.listeners.push(listener);
    return () => this.off(listener);
  }

  public off(listener: Listener<T>): void {
    const idx = this.listeners.indexOf(listener);
    if (idx !== -1) {
      this.listeners.splice(idx, 1);
    }
  }

  public emit(payload: T): void {
    for (let i = 0; i < this.listeners.length; i++) {
      const fn = this.listeners[i];
      if (fn) {
        fn(payload);
      }
    }
  }
}
