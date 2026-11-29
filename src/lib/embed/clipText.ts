/** `text` cut to `max` characters, the last one an ellipsis, never splitting an emoji's surrogate pair. */
export default function clipText(text: string, max: number) {
  if(text.length <= max) return text;
  let end = max - 1;
  const last = text.charCodeAt(end - 1);
  if(last >= 0xD800 && last <= 0xDBFF) --end;
  return `${text.slice(0, end)}…`;
}
