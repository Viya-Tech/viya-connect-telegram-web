/**
 * Whether a window message comes from the host app's own window (the frame's parent, or the popup's opener) at an
 * origin the tab trusts. The origin alone isn't enough: another page of the same origin (Bleno's sheet, framed
 * inside this tab) has it too.
 */
export function isFromHostWindow(
  event: {source: unknown, origin: string},
  hostWindows: readonly unknown[],
  origins: ReadonlySet<string>
) {
  return !!event.source && hostWindows.includes(event.source) && origins.has(event.origin);
}
