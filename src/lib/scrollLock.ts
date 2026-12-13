/*
 * Keeps the page behind a dialog from scrolling. Locks are counted, so a dialog opened over another, or two closed in any order,
 * never leave the page stuck or unlock it while one is still open.
 */
let locks = 0
let previous = ""

/** Locks page scrolling and returns the release, which is safe to call more than once. */
export function lockPageScroll(): () => void {
  if (locks++ === 0) {
    previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--locks === 0) document.body.style.overflow = previous
  }
}
