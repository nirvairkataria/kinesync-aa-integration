import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/**
 * The wide landscape layout: the song and its controls in one row along the
 * top, as on the car screen, and the lyrics across the whole width below.
 * Picked from the cover art's controls, and kept between launches.
 */
const KEY = 'kinesync_landscape_wide';

export const useLandscapeWide = create<{ wide: boolean }>(() => ({ wide: false }));

let loaded = false;
export function loadLandscapeWide() {
  if (loaded) return;
  loaded = true;
  void AsyncStorage.getItem(KEY)
    .then(value => { if (value === '1') useLandscapeWide.setState({ wide: true }); })
    .catch(() => {});
}

export function setLandscapeWide(wide: boolean) {
  useLandscapeWide.setState({ wide });
  void AsyncStorage.setItem(KEY, wide ? '1' : '0').catch(() => {});
}
