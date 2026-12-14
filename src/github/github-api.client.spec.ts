import { lastPageFromLink } from './github-api.client.js';

describe('lastPageFromLink', () => {
  it('reads the last page number', () => {
    const link =
      '<https://api.github.com/repositories/1/contributors?per_page=1&anon=1&page=2>; rel="next", ' +
      '<https://api.github.com/repositories/1/contributors?per_page=1&anon=1&page=1742>; rel="last"';
    expect(lastPageFromLink(link)).toBe(1742);
  });

  it('is null without a header or a last link', () => {
    expect(lastPageFromLink(null)).toBeNull();
    expect(lastPageFromLink('<https://x/?page=2>; rel="next"')).toBeNull();
  });
});
