'use client';

import { useEffect } from 'react';
import { useNavStore } from '@/stores/navStore';

// Temporary highlight applied to the field a breakdown chip pointed at
const HIGHLIGHT_CLASSES = ['ring-2', 'ring-blue-500', 'ring-offset-2', 'bg-blue-50'];
const HIGHLIGHT_MS = 2400;

// The tab / sub-tab switch (and Advanced Mode) may still be rendering
const RETRY_MS = 50;
const MAX_ATTEMPTS = 40;

// Breathing room kept between a revealed field and the edge of the panel
const REVEAL_MARGIN = 8;

/**
 * Bring a field of the input panel into view.
 *
 * The panel scrolls on its own, so where possible only the panel is scrolled
 * and the page (with the breakdown the user is reading) stays put. If that
 * cannot bring the field on screen — e.g. the panel is stacked above the
 * results on a small screen — the page scrolls to it instead.
 */
function revealField(el: HTMLElement) {
  const viewport = el.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');

  if (viewport) {
    const panel = viewport.getBoundingClientRect();
    const field = el.getBoundingClientRect();
    // Part of the panel that is inside the window
    const visibleTop = Math.max(panel.top, 0);
    const visibleBottom = Math.min(panel.bottom, window.innerHeight);

    if (visibleBottom - visibleTop >= field.height + 2 * REVEAL_MARGIN) {
      // Centre the field in the visible part of the panel, as far as it can scroll
      const wanted = field.top + field.height / 2 - (visibleTop + visibleBottom) / 2;
      const maxScroll = viewport.scrollHeight - viewport.clientHeight;
      const target = Math.min(Math.max(viewport.scrollTop + wanted, 0), maxScroll);
      const fieldTop = field.top - (target - viewport.scrollTop);

      if (
        fieldTop >= visibleTop + REVEAL_MARGIN &&
        fieldTop + field.height <= visibleBottom - REVEAL_MARGIN
      ) {
        viewport.scrollTo({ top: target, behavior: 'smooth' });
        return;
      }
    }
  }

  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/**
 * Watches for focus requests (see navStore.focusField) and, once the requested
 * input has rendered in the left panel, scrolls it into view, focuses it and
 * highlights it briefly. Renders nothing.
 */
export function FieldFocusController() {
  const focusRequest = useNavStore((state) => state.focusRequest);
  const clearFocusRequest = useNavStore((state) => state.clearFocusRequest);

  useEffect(() => {
    if (!focusRequest) return;

    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const tryFocus = () => {
      const el = document.querySelector<HTMLElement>(
        `[data-field="${focusRequest.fieldId}"]`
      );

      if (!el) {
        attempts += 1;
        if (attempts < MAX_ATTEMPTS) retryTimer = setTimeout(tryFocus, RETRY_MS);
        else clearFocusRequest();
        return;
      }

      revealField(el);
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement) el.select();

      // Restart the highlight if the same field is requested again
      const previous = Number(el.dataset.highlightTimer);
      if (previous) window.clearTimeout(previous);
      el.classList.add(...HIGHLIGHT_CLASSES);
      el.dataset.highlightTimer = String(
        window.setTimeout(() => {
          el.classList.remove(...HIGHLIGHT_CLASSES);
          delete el.dataset.highlightTimer;
        }, HIGHLIGHT_MS)
      );

      clearFocusRequest();
    };

    tryFocus();

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [focusRequest, clearFocusRequest]);

  return null;
}
