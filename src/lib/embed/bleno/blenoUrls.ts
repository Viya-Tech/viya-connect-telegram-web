import blenoLogoAsset from '@/assets/bleno.svg?url';
import {BLENO_BASE_URL, BLENO_SHEET_PATH} from '@lib/embed/bleno/constants';

const base = () => new URL(BLENO_BASE_URL, location.href);

/** Bleno's answer card, framed above the message box. */
export const blenoSheetUrl = () => new URL(BLENO_SHEET_PATH, base()).href;
/** Bleno's mark, bundled with the tab: it shows even while Bleno's own app can't be reached. */
export const blenoLogoUrl = () => blenoLogoAsset;
