export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || 'Something went wrong.');
    this.status = status;
    this.code = code;
  }
}

/** Small fetch wrapper. Cookies (session + device) are httpOnly and sent automatically. */
export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'ERROR', data.message);
  return data;
}
