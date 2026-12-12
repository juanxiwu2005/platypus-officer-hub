import { type Locator, type Page } from "@playwright/test"

export interface DragInput { down(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void>; up(): Promise<void> }

/** Real browser input: the mouse on desktop, CDP touch events on the mobile project. */
export async function dragInput(page: Page, touch: boolean): Promise<DragInput> {
  if (!touch) return {
    down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down() },
    move: async (x, y) => { await page.mouse.move(x, y) },
    up: async () => { await page.mouse.up() },
  }
  const cdp = await page.context().newCDPSession(page)
  return {
    down: async (x, y) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }) },
    move: async (x, y) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }) },
    up: async () => { await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await cdp.detach() },
  }
}

/** Scroll only the canvas (never the page) so the element sits in the middle of it. */
export async function centerInCanvas(element: Locator) {
  await element.evaluate(node => {
    const scroller = node.closest(".wfx-scroll") as HTMLElement, box = node.getBoundingClientRect(), frame = scroller.getBoundingClientRect()
    scroller.scrollLeft += box.left + box.width / 2 - (frame.left + frame.width / 2)
    scroller.scrollTop += box.top + box.height / 2 - (frame.top + frame.height / 2)
  })
}
