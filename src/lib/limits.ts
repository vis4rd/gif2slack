/** Slack's limits for a custom emoji, and our margin below them. Plain numbers, no dependencies. */

/** Slack's hard limit for a custom emoji file. */
export const SLACK_MAX_BYTES = 128 * 1024
/** What we aim for, leaving Slack some headroom. */
export const TARGET_BYTES = 120 * 1024
/** Slack's limit on the number of frames in an animated emoji. */
export const MAX_OUTPUT_FRAMES = 50
