import { afterEach, describe, expect, it } from "vitest"
import { lockPageScroll } from "./scrollLock"

describe("lockPageScroll", () => {
  afterEach(() => { document.body.style.overflow = "" })

  it("restores the page's own overflow when the last lock is released, in any order", () => {
    document.body.style.overflow = "clip"
    const first = lockPageScroll(), second = lockPageScroll()
    expect(document.body.style.overflow).toBe("hidden")
    first()
    expect(document.body.style.overflow).toBe("hidden")
    second()
    expect(document.body.style.overflow).toBe("clip")
  })

  it("ignores a second call of the same release", () => {
    const first = lockPageScroll(), second = lockPageScroll()
    first(); first()
    expect(document.body.style.overflow).toBe("hidden")
    second()
    expect(document.body.style.overflow).toBe("")
  })
})
