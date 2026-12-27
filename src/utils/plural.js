// @ts-check

/**
 * @param {number} count
 * @param {string} singular
 * @param {string} [plural]
 * @returns {string} e.g. `1 branch`, `2 branches`
 */
export const plural = (count, singular, plural = `${singular}s`) => `${count} ${count === 1 ? singular : plural}`
