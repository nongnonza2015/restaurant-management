/** As `ref` with tabIndex={-1}, for something that appears after a press: the view, the keyboard and screen readers go there. */
export const focusOnMount = (element: HTMLElement | null) => element?.focus();
