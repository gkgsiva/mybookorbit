/** Safari and every other browser on iPhone and iPad install a site only by hand, from the Share menu. */
export function isIos(): boolean {
  // iPadOS introduces itself as a Mac; touch tells the two apart.
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
}

export function isInstalledApp(): boolean {
  const legacyIos = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return legacyIos || window.matchMedia?.('(display-mode: standalone)').matches === true
}
