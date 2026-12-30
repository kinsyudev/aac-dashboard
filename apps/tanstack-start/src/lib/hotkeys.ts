import { useEffect, useRef, useSyncExternalStore } from "react";

/** How long the second key of a "G then X" sequence may wait. */
const SEQUENCE_TIMEOUT_MS = 1000;

export function isMacPlatform() {
  if (typeof navigator === "undefined") return true;
  return /Mac|iPhone|iPad|iPod/i.test(
    navigator.platform || navigator.userAgent,
  );
}

export function modKeyLabel() {
  return isMacPlatform() ? "⌘" : "Ctrl";
}

const noopSubscribe = () => () => undefined;

/** Hydration-safe modifier label: "⌘" on the server, the real one after hydration. */
export function useModKeyLabel() {
  return useSyncExternalStore(noopSubscribe, modKeyLabel, () => "⌘");
}

/** True when the key press belongs to a text field and must not trigger shortcuts. */
export function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "reset",
      "range",
    ].includes(type);
  }
  return false;
}

export interface GlobalHotkeyHandlers {
  onCommandMenu: () => void;
  onShortcutsHelp: () => void;
  onToggleSidebar: () => void;
  onFocusSearch: () => void;
  /** Called with the second key of a "G then X" sequence. Return true if handled. */
  onGoTo: (key: string) => boolean;
  /** When true, single-key shortcuts are suspended (e.g. a dialog is open). */
  isSuspended: () => boolean;
}

/**
 * One keydown listener for the whole app, in the spirit of Linear:
 * ⌘K / Ctrl+K opens the command menu, "?" lists shortcuts, "[" toggles the
 * sidebar, "/" focuses the page search and "G then X" jumps between Tools.
 */
export function useGlobalHotkeys(handlers: GlobalHotkeyHandlers) {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    let pendingGo = false;
    let pendingTimer: number | undefined;

    const clearPending = () => {
      pendingGo = false;
      if (pendingTimer !== undefined) window.clearTimeout(pendingTimer);
      pendingTimer = undefined;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const h = handlersRef.current;
      const key = event.key.toLowerCase();

      if ((event.metaKey || event.ctrlKey) && !event.altKey && key === "k") {
        event.preventDefault();
        clearPending();
        h.onCommandMenu();
        return;
      }

      if (event.defaultPrevented || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) {
        // Escape leaves a field so the next key press is a shortcut again.
        if (
          event.key === "Escape" &&
          event.target instanceof HTMLElement &&
          !event.target.closest("[role=dialog]")
        ) {
          event.target.blur();
        }
        return;
      }
      if (h.isSuspended()) {
        clearPending();
        return;
      }

      if (pendingGo) {
        clearPending();
        if (h.onGoTo(key)) event.preventDefault();
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        h.onShortcutsHelp();
        return;
      }
      if (event.shiftKey) return;

      switch (event.key) {
        case "g":
        case "G":
          pendingGo = true;
          pendingTimer = window.setTimeout(clearPending, SEQUENCE_TIMEOUT_MS);
          return;
        case "[":
          event.preventDefault();
          h.onToggleSidebar();
          return;
        case "/":
          event.preventDefault();
          h.onFocusSearch();
          return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearPending();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}

/** Focuses the page's primary search field, or the first text field in the page. */
export function focusPageSearch() {
  const main = document.querySelector("main");
  const target =
    document.querySelector<HTMLInputElement>("[data-page-search]") ??
    main?.querySelector<HTMLInputElement>(
      'input[type="search"], input[type="text"], input:not([type])',
    );
  if (!target) return false;
  target.focus();
  target.select();
  return true;
}
