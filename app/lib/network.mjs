export async function fetchEndpoints(paths, fetchEndpoint) {
  if (!Array.isArray(paths) || typeof fetchEndpoint !== "function") {
    throw new TypeError("Endpoint paths and a fetch function are required.");
  }
  return Promise.all(paths.map(([key, path]) => fetchEndpoint(key, path)));
}
