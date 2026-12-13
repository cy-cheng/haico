// Name normalisation shared by the B0 mapper (normalize-b0.mjs) and the scorer: lower case, accents and punctuation removed,
// leading "the" dropped.
export const normalizeName = text => String(text ?? '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[·•–—\-_/,.:;!?'"’`]+/g, ' ').replace(/\s+/g, ' ').replace(/^the /, '').trim()
