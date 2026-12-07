export function getApiUrl() {
  if (process.env.API_URL) {
    return process.env.API_URL;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('API_URL must be defined in production mode');
  }

  return 'http://api.domain.tld';
}
