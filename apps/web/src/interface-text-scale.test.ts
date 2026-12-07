import { describe, expect, test } from "vitest"
import { applyIosInterfaceTextScale, INTERFACE_TEXT_SCALE_PROPERTY } from "./interface-text-scale.ts"

function fakeRoot(): HTMLElement {
  const properties = new Map<string, string>()
  return {
    style: {
      setProperty(name: string, value: string) { properties.set(name, value) },
      removeProperty(name: string) { properties.delete(name); return "" },
      getPropertyValue(name: string) { return properties.get(name) ?? "" },
    },
  } as unknown as HTMLElement
}

describe("applyIosInterfaceTextScale", () => {
  test("sets --ui-text-scale for non-default percentages and clears legacy -webkit-text-size-adjust", () => {
    const root = fakeRoot()
    root.style.setProperty("-webkit-text-size-adjust", "130%")

    applyIosInterfaceTextScale(130, root)
    expect(root.style.getPropertyValue(INTERFACE_TEXT_SCALE_PROPERTY)).toBe("1.3")
    expect(root.style.getPropertyValue("-webkit-text-size-adjust")).toBe("")

    applyIosInterfaceTextScale(85, root)
    expect(root.style.getPropertyValue(INTERFACE_TEXT_SCALE_PROPERTY)).toBe("0.85")
  })

  test("removes --ui-text-scale when reset to 100% or invalid", () => {
    const root = fakeRoot()
    applyIosInterfaceTextScale(150, root)
    expect(root.style.getPropertyValue(INTERFACE_TEXT_SCALE_PROPERTY)).toBe("1.5")

    applyIosInterfaceTextScale(100, root)
    expect(root.style.getPropertyValue(INTERFACE_TEXT_SCALE_PROPERTY)).toBe("")

    applyIosInterfaceTextScale(115, root)
    applyIosInterfaceTextScale(Number.NaN, root)
    expect(root.style.getPropertyValue(INTERFACE_TEXT_SCALE_PROPERTY)).toBe("")
  })
})
