export function isEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (!!target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"]',
    ) ||
      isEditingTarget(target.shadowRoot?.activeElement ?? null))
  );
}

export function initializeFocusVisibility() {
  document.addEventListener(
    'pointerdown',
    () => {
      document.documentElement.dataset.focusInput = 'pointer';
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (/^(?:Escape|Meta|Control|Alt|Shift)$/.test(event.key)) return;
      if (
        isEditingTarget(event.target) &&
        !/^(?:Tab|Enter|Arrow(?:Down|Up|Left|Right))$/.test(event.key)
      )
        return;
      document.documentElement.dataset.focusInput = 'keyboard';
    },
    true,
  );
}
