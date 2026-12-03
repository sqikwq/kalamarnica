/**
 * Helpers for producing safe Minecraft chat/tellraw commands.
 */

/** Maximum number of characters allowed in a single chat message. */
export const MAX_CHAT_LENGTH = 256;

/**
 * Truncates text to `max` UTF-16 code units without splitting a surrogate
 * pair (which would render as a replacement character).
 */
function truncateSafely(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const slice = text.slice(0, max);
  const last = slice.charCodeAt(slice.length - 1);
  // High surrogate at the very end means its low surrogate was cut off.
  return last >= 0xd800 && last <= 0xdbff ? slice.slice(0, -1) : slice;
}

/**
 * Removes Minecraft formatting codes (`§` plus the following format character),
 * strips control characters and newlines, collapses newlines into spaces and
 * truncates the result to {@link MAX_CHAT_LENGTH} characters.
 */
export function sanitizeMinecraftText(text: string): string {
  const cleaned = text
    // Strip § followed by any formatting code character.
    .replace(/§[0-9a-fk-orx]/gi, '')
    // Strip any remaining lone § characters.
    .replace(/§/g, '')
    // Remove carriage returns.
    .replace(/\r/g, '')
    // Replace newlines (and other vertical whitespace) with a single space.
    .replace(/[\n\u2028\u2029]+/g, ' ')
    // Remove C0/C1 control characters (except regular space).
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .trim();

  return truncateSafely(cleaned, MAX_CHAT_LENGTH).trim();
}

/**
 * Sanitizes a Minecraft username: strips angle/square brackets and control
 * characters, then truncates to the 16-character username limit.
 */
function sanitizePlayer(player: string): string {
  return player
    // Strip section signs / formatting codes.
    .replace(/§[0-9a-fk-orx]/gi, '')
    .replace(/§/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/[[\]<>]/g, '')
    .trim()
    .slice(0, 32);
}

/**
 * Builds a `tellraw @a` command that renders a Discord message in-game.
 *
 * Shape:
 * `tellraw @a [{"text":"[Discord] ","color":"gray"},{"text":"<player>","color":"aqua"},{"text":": <text>"}]`
 *
 * All user supplied values are sanitized and serialized with `JSON.stringify`,
 * which guarantees correct escaping of quotes, backslashes and control chars.
 */
export function buildTellrawCommand(
  prefix: string,
  player: string,
  text: string,
): string {
  const cleanPrefix = sanitizeMinecraftText(prefix);
  const cleanPlayer = sanitizePlayer(player);
  const cleanText = sanitizeMinecraftText(text);

  const components = [
    { text: `${cleanPrefix} `, color: 'gray' },
    { text: `<${cleanPlayer}>`, color: 'aqua' },
    { text: `: ${cleanText}` },
  ];

  return `tellraw @a ${JSON.stringify(components)}`;
}

/** Builds a `say` command from sanitized text. */
export function buildSayCommand(text: string): string {
  return `say ${sanitizeMinecraftText(text)}`;
}
