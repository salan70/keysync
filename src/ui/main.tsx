import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { notifyFit } from "./fit-text-bus.ts";
import { applyInitialTheme } from "./state/use-theme.ts";
import "./styles/index.css";

const initialTheme = applyInitialTheme();

/** 書体を待つ上限（ms）。書体を読めなくても画面は出す。 */
const FONT_WAIT_MS = 600;

// 書体が後から入れ替わると、文字の幅で並びがずれ、縮めた文字の大きさも合わなくなる。先に読み込んでから描く。
await Promise.race([
  Promise.allSettled(
    [400, 700].map((weight) => document.fonts.load(`${weight} 1em "LINE Seed JP"`, "あA")),
  ),
  new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
]);
void document.fonts.ready.then(notifyFit);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App initialTheme={initialTheme} />
  </StrictMode>,
);
