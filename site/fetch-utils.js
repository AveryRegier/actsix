// Utility function to wrap fetch calls with default options
export async function apiFetch(url, options = {}) {
  const mergedOptions = {
    ...options,
    credentials: 'include',
    headers: { ...(options.headers || {}) }
  };

  const response = await fetch(url, mergedOptions);

  const responseBody = await response.text();

  if (!response.ok) {
    let errorPayload = { message: `API request failed with status ${response.status}` };
    try {
      const parsed = JSON.parse(responseBody);
      errorPayload = { ...errorPayload, ...parsed };
    } catch (e) {
      // Not a JSON response, use the raw text
      errorPayload.details = responseBody;
    }
    throw new Error(errorPayload.message, { cause: errorPayload });
  }

  try {
    const json = JSON.parse(responseBody);
    json.ok = true;
    json.json = () => json;
    return json;
  } catch (e) {
    // If parsing fails, it might be a plain text response
    return responseBody;
  }
}
