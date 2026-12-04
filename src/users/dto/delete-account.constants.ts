/**
 * The exact phrase the client must send as `confirm`. Enforced server-side so
 * the safety net exists for every client, not just the one that remembers to
 * render it. Kept as a constant  so the DTO can use @Equals
 */
export const DELETE_CONFIRMATION = 'DELETE';
