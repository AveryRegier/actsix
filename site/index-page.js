
import { apiFetch } from './fetch-utils.js';

// API status logic.
const API_BASE_URL = '';

async function checkApiStatus() {
  try {
    const response = await fetch(`${API_BASE_URL}api`);
    const data = await response.json();
    if (data.status === 'healthy') {
      document.getElementById('api-status').className = 'api-status connected';
      document.getElementById('api-status-text').textContent = 'Connected to server';
    } else {
      throw new Error('API unhealthy');
    }
  } catch {
    document.getElementById('api-status').className = 'api-status disconnected';
    document.getElementById('api-status-text').textContent = 'Disconnected - Make sure to run "npm run start"';
  }
}

checkApiStatus();
setInterval(checkApiStatus, 6000000);

const signOutAllDevicesButton = document.getElementById('signOutAllDevicesBtn');
signOutAllDevicesButton?.addEventListener('click', async () => {
  if (!window.confirm('Sign out this account on every device?')) return;

  signOutAllDevicesButton.disabled = true;
  try {
    await apiFetch('/api/sessions/revoke-all', { method: 'POST' });
    window.location.href = '/signout';
  } catch (error) {
    window.alert(`Unable to sign out all devices: ${error.message}`);
    signOutAllDevicesButton.disabled = false;
  }
});

