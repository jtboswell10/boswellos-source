// BoswellOS layout (AGPL-3.0). Drag, or use the arrow keys, to make the menu wider or narrower.
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { sidebarWidthAtom } from "@/components/layouts/global/hooks/atoms/sidebar-atom.ts";
import classes from "./shell.module.css";

const MIN = 220;
const MAX = 600;
const STEP = 20;
const clamp = (n: number) => Math.round(Math.min(MAX, Math.max(MIN, n)));

export function SidebarResizer() {
  const { t } = useTranslation();
  const [width, setWidth] = useAtom(sidebarWidthAtom);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    setWidth(clamp(e.clientX - e.currentTarget.parentElement.getBoundingClientRect().left));
  };
  const stop = () => setDragging(false);

  const onKeyDown = (e: KeyboardEvent) => {
    const next = {
      ArrowLeft: width - STEP,
      ArrowRight: width + STEP,
      Home: MIN,
      End: MAX,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setWidth(clamp(next));
  };

  return (
    <div
      className={classes.resizer}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Menu width")}
      aria-valuenow={width}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      tabIndex={0}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={onKeyDown}
    />
  );
}
