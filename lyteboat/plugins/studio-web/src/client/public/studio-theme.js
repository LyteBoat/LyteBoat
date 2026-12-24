// Before the first paint, so a light choice never starts with a dark flash. A file of its own because
// the pages' CSP refuses inline scripts. studio-theme-toggle.tsx writes this key.
try {
  if (localStorage.getItem('lyteboat-studio-theme-choice') === 'light') document.documentElement.dataset.theme = 'light'
} catch {
  // Storage is off (a private window with storage blocked): the page stays dark, the default.
}
