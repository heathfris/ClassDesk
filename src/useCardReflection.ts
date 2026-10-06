import { useRef } from "react";
import type { PointerEvent } from "react";

export function useCardReflection() {
  const cardRef = useRef<HTMLElement>(null);
  function moveCard(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / bounds.width * 2 - 1));
    const y = Math.max(-1, Math.min(1, (event.clientY - bounds.top) / bounds.height * 2 - 1));
    const card = cardRef.current;
    if (!card) return;
    card.style.setProperty("--tilt-x", `${-y * 5}deg`);
    card.style.setProperty("--tilt-y", `${x * 7}deg`);
    card.style.setProperty("--shine-x", `${(x + 1) * 50}%`);
    card.style.setProperty("--shine-y", `${(y + 1) * 50}%`);
    card.style.setProperty("--shine-angle", `${120 + x * 25 - y * 15}deg`);
    card.style.setProperty("--shine-opacity", ".65");
  }
  function resetCard() {
    const card = cardRef.current;
    if (!card) return;
    card.style.setProperty("--tilt-x", "0deg");
    card.style.setProperty("--tilt-y", "0deg");
    card.style.setProperty("--shine-opacity", "0");
  }
  return { cardRef, moveCard, resetCard };
}
