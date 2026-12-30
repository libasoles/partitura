// What counts as a phone for a signed-in account: a narrow screen, or a touch screen held sideways (a large phone in
// landscape passes 900px but is still a phone; a tablet is taller). There the account is for reading and playing only.
export const PHONE_QUERY = '(max-width: 899px), (pointer: coarse) and (max-height: 599px)';

// Opened from its icon (installed, app-install.js) and not in a browser tab.
export const isInstalledApp = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
