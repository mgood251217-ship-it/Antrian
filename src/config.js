export const DEFAULT_API_URL = 'http://localhost:3000';

export function getServerApiUrl() {
  if (typeof window === 'undefined') return DEFAULT_API_URL;

  const currentHost = window.location.hostname;
  if (currentHost && currentHost !== 'localhost' && currentHost !== '127.0.0.1') {
    return `http://${currentHost}:3000`;
  }

  return DEFAULT_API_URL;
}

export function getApiUrl() {
  if (typeof window === 'undefined') return DEFAULT_API_URL;

  // A display on the server must not keep using a previous operator's IP.
  if (localStorage.getItem('server_role') === 'server' && localStorage.getItem('server_session_token')) {
    return getServerApiUrl();
  }
  const storedIP = localStorage.getItem('serverIP');
  return storedIP ? `http://${storedIP}:3000` : getServerApiUrl();
}
