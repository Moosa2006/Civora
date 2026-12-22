/**
 * Wraps window.fetch for same-origin /api calls:
 *  - attaches the bearer token and credentials (cross-device session resilience)
 *  - shares one network request between identical GETs that are in flight at the same time
 */
export function installApiFetch() {
  const originalFetch = window.fetch.bind(window);
  const inFlight = new Map<string, Promise<Response>>();

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = input instanceof Request ? input.url : String(input);
    const url = new URL(rawUrl, window.location.origin);

    // Never attach the session token to requests leaving this origin
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api')) {
      return originalFetch(input, init);
    }

    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : {}));
    const token = localStorage.getItem('civora_token');
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }

    const request: RequestInit = { ...init, credentials: init?.credentials || 'include', headers };
    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

    if (method !== 'GET') {
      // A refetch after a write must not join a read that started before it
      inFlight.clear();
      try {
        return await originalFetch(input, request);
      } finally {
        inFlight.clear();
      }
    }

    if (init?.signal || init?.cache || input instanceof Request) {
      return originalFetch(input, request);
    }

    const key = `${url.href}|${headers.get('Authorization') || ''}|${headers.get('Accept')}`;
    let pending = inFlight.get(key);
    if (!pending) {
      const started = originalFetch(input, request);
      const release = () => {
        if (inFlight.get(key) === started) inFlight.delete(key);
      };
      started.then(release, release);
      inFlight.set(key, started);
      pending = started;
    }
    return (await pending).clone();
  };
}
