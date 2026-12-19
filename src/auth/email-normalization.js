export function normalizeEmailAddress(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
