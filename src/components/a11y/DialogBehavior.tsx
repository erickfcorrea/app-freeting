"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function visibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0,
  );
}

/**
 * Comportamento de acessibilidade de diálogo modal (WAI-ARIA APG), sem UI própria.
 * Renderize como filho de um elemento `role="dialog"`:
 *  - Esc fecha (somente o diálogo mais ao topo);
 *  - o foco entra no diálogo, fica preso nele (Tab/Shift+Tab) e volta ao gatilho ao fechar;
 *  - o restante da página fica `inert` enquanto o diálogo está aberto.
 */
export function DialogBehavior({ onClose }: { onClose: () => void }) {
  const markerRef = useRef<HTMLSpanElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = markerRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;

    const returnTo = document.activeElement as HTMLElement | null;

    // Deixa tudo fora do diálogo inerte (não focável, fora da árvore de acessibilidade).
    const madeInert: HTMLElement[] = [];
    for (let node: HTMLElement = dialog; node.parentElement; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (
          sibling !== node &&
          sibling instanceof HTMLElement &&
          !sibling.inert &&
          sibling.tagName !== "SCRIPT"
        ) {
          sibling.inert = true;
          madeInert.push(sibling);
        }
      }
    }

    if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
    // Prefere o primeiro campo de formulário (ex.: título); senão o primeiro focável.
    const focusables = visibleFocusables(dialog);
    const first =
      focusables.find((el) => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) ??
      focusables[0];
    (first ?? dialog).focus({ preventScroll: true });

    const isTopmost = () => {
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      return open[open.length - 1] === dialog;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopmost()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = visibleFocusables(dialog);
      if (items.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === firstEl || !dialog.contains(active))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (active === lastEl || !dialog.contains(active))) {
        e.preventDefault();
        firstEl.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      for (const el of madeInert) el.inert = false;
      if (returnTo && document.contains(returnTo)) {
        returnTo.focus({ preventScroll: true });
      }
    };
  }, []);

  return <span ref={markerRef} hidden aria-hidden="true" />;
}
