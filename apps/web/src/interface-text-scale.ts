export const INTERFACE_TEXT_SCALE_PROPERTY = "--ui-text-scale"

/**
 * Apply a device-local CSS text scale factor on iOS via `--ui-text-scale` so UnoCSS
 * typography and prose rules scale consistently without double-scaling under WebKit.
 */
export function applyIosInterfaceTextScale(percent: number, root: HTMLElement = document.documentElement): void {
  root.style.removeProperty("-webkit-text-size-adjust")
  if (!Number.isFinite(percent) || percent <= 0 || percent === 100) {
    root.style.removeProperty(INTERFACE_TEXT_SCALE_PROPERTY)
    return
  }
  root.style.setProperty(INTERFACE_TEXT_SCALE_PROPERTY, String(percent / 100))
}
