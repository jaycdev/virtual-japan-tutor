/** A rectangle in window coordinates, as reported by measureInWindow. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The slice of a rendered node the reader measures. RN hands refs as opaque
 * ReactNativeElement instances carrying measureInWindow; naming just that
 * method keeps the measuring function, and the injected test fake, honest.
 */
export interface MeasurableNode {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}
