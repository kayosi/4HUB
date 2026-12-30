/* global window */
// Applies a saved light theme before the first paint (a separate file because the security policy forbids inline scripts).
try {
  if (window.localStorage.getItem('4hub-theme') === 'light') {
    window.document.documentElement.dataset.theme = 'light';
    window.document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f6f7fb');
  }
} catch {
  // Storage blocked: stay dark.
}
