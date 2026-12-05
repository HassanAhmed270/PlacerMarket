function sanitizeStartupDetail(errorOrMessage) {
  let detail = typeof errorOrMessage === 'string'
    ? errorOrMessage
    : typeof errorOrMessage?.message === 'string'
      ? errorOrMessage.message
      : 'unknown';

  detail = detail.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s]+/gi, '<redacted>');
  detail = detail.replace(/[^\s/:@]+:[^\s/@]+@/g, '<redacted>@');
  detail = detail.replace(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '<redacted>');
  const schemaIdentifiers = [];
  detail = detail.replace(/\b(?:pgboss|public)\.[a-z_][a-z0-9_]*\b/gi, (identifier) => {
    const index = schemaIdentifiers.push(identifier) - 1;
    return `\u0000schema${index}\u0000`;
  });
  detail = detail.replace(/[a-z0-9.-]+\.[a-z]{2,}/gi, '<redacted>');
  detail = detail.replace(/[A-Za-z0-9_\-+/=]{24,}/g, '<redacted>');

  const envValues = Object.values(process.env)
    .filter((value) => typeof value === 'string' && value.length >= 8)
    .sort((left, right) => right.length - left.length);
  for (const value of envValues) {
    detail = detail.split(value).join('<redacted>');
  }

  detail = detail.replace(/\u0000schema(\d+)\u0000/g, (_placeholder, index) => schemaIdentifiers[Number(index)]);
  return detail.length > 200 ? detail.slice(0, 200) : detail;
}

module.exports = { sanitizeStartupDetail };
