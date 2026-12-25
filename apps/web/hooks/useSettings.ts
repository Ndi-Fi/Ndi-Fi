'use client';

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_SETTINGS,
  getSettings,
  subscribeToSettings,
  updateSettings,
  type Settings,
} from '@/lib/settings';

const getServerSettings = (): Settings => DEFAULT_SETTINGS;

/** User preferences and a setter. Renders with the defaults on the server and while hydrating. */
export function useSettings() {
  const settings = useSyncExternalStore(subscribeToSettings, getSettings, getServerSettings);
  return { settings, updateSettings };
}
