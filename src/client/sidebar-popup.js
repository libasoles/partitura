// Places a popup beside its button in the right sidebar. The button is often low on the page: the popup goes to its left and
// grows upward, so it never falls off the viewport (content may change after opening) nor covers the button that closes it.
export function placeBeside(button, popup) {
  const anchor = button.getBoundingClientRect();
  const view = document.documentElement;
  popup.style.top = 'auto';
  popup.style.bottom = `${Math.max(8, view.clientHeight - anchor.bottom)}px`;
  popup.style.right = `${Math.max(16, view.clientWidth - anchor.left + 8)}px`;
}
