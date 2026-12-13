import { Capacitor } from '@capacitor/core';
import { api } from './api';

export interface GmailStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  lastSyncAt: string | null;
  lastAdded: number;
  needsReconnect: boolean;
}

/** Google blocks sign in inside an app's embedded browser, so connecting happens in the web app. */
export const canConnectGmail = () => !Capacitor.isNativePlatform();

export const getGmailStatus = () => api<GmailStatus>('/gmail/status');

/** Sends the browser to Google. Google sends it back to the API, which then returns here. */
export async function connectGmail(): Promise<void> {
  const { url } = await api<{ url: string }>('/gmail/connect', { method: 'POST' });
  window.location.assign(url);
}

export const syncGmailNow = () => api<{ added: number; skipped: number; needsReconnect: boolean }>('/gmail/sync', { method: 'POST' });

export const disconnectGmail = () => api<void>('/gmail', { method: 'DELETE' });
