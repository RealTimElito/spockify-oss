// Keep grouped figures intact: "180,000" in a brief is 180000, not 180.
export const numericTokens = value => String(value).match(/\b\d{1,3}(?:[ ,\u00a0\u202f]\d{3})+(?:\.\d+)?%?|\b\d+(?:[.,]\d+)?%?/g) ?? [];

export const numericKey = token => {
  const raw = String(token);
  const percent = raw.endsWith('%') ? '%' : '';
  const number = percent ? raw.slice(0, -1) : raw;
  return (/^\d{1,3}(?:[ ,\u00a0\u202f]\d{3})+(?:\.\d+)?$/.test(number)
    ? number.replace(/[ ,\u00a0\u202f]/g, '') : number.replace(',', '.')) + percent;
};

export const numericValue = token => Number(numericKey(token).replace(/%$/, ''));

const conventionalHttpStatuses = new Set(['200', '201', '202', '204', '400', '401', '403', '404', '409', '422', '429', '500', '502', '503', '504']);
export const isProtocolStatus = (token, sentence) => {
  const key = numericKey(token);
  return conventionalHttpStatuses.has(key)
    && new RegExp(`\\b(?:HTTP|status(?: code)?|response|returns?|respond(?:s)?(?: with)?)\\s*${key}\\b`, 'i').test(String(sentence));
};
