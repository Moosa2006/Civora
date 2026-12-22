import type { Request, Response, NextFunction } from 'express';

/**
 * Marks successful GET responses as cacheable. Use only on routes whose response is the same
 * for every viewer.
 *  - Anonymous responses may be stored by the CDN; `stale-while-revalidate` lets it answer
 *    instantly while it refreshes in the background.
 *  - Signed-in responses are only stored by that user's own browser.
 *  - Errors are never cached.
 */
export function publicCache(maxAgeSeconds: number, sharedMaxAgeSeconds: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET') {
      const value = req.user
        ? `private, max-age=${maxAgeSeconds}`
        : `public, max-age=${maxAgeSeconds}, s-maxage=${sharedMaxAgeSeconds}, stale-while-revalidate=600`;

      const sendJson = res.json.bind(res);
      res.json = (body) => {
        res.removeHeader('Pragma');
        res.removeHeader('Expires');
        res.setHeader('Cache-Control', res.statusCode === 200 ? value : 'no-store');
        return sendJson(body);
      };
    }
    next();
  };
}
