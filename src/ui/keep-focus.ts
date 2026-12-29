/**
 * ボタンを押しても、盤面で選んだキーの focus を外さない。
 *
 * 編集欄やレイヤーをマウスで押したあとも、続けて文字を打つと割り当てられ、矢印で隣のキーへ移れるようにする。
 * Tab での移動と入力欄には影響しない。
 */
export function keepFocus(event: {
  readonly target: EventTarget;
  readonly preventDefault: () => void;
}): void {
  if (event.target instanceof Element && event.target.closest("button") !== null) {
    event.preventDefault();
  }
}
