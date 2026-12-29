import { useEffect, useState } from "react";
import type { RoundTripProgress } from "../../device/protocol.ts";

/** 通知を出しておく時間（ms）。読み切れる長さで消え、画面に残らない。 */
const NOTICE_MS = 8000;

/**
 * 操作の結果の通知と、実機との往復の進捗。
 *
 * 通知は、利用者が結果を知る必要のある操作だけが出す。保存できたことのような、うまくいった途中経過は出さない。
 */
export function useStatus(): {
  readonly message: string | undefined;
  readonly progress: RoundTripProgress | undefined;
  readonly say: (message: string) => void;
  readonly dismiss: () => void;
  readonly setProgress: (progress: RoundTripProgress | undefined) => void;
} {
  const [notice, setNotice] = useState<{ readonly text: string } | undefined>();
  const [progress, setProgress] = useState<RoundTripProgress | undefined>();

  useEffect(() => {
    if (notice === undefined) return;
    const timer = setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return {
    message: notice?.text,
    progress,
    say: (text) => setNotice({ text }),
    dismiss: () => setNotice(undefined),
    setProgress,
  };
}

/** 例外を利用者向けの 1 行にする。 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
