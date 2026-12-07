import { buildResponsiveBanner } from '../renderTheme.js';

export const themeName = 'Atheer Cyber';
export const themeColor = '#00E5FF';

export const asciiArt = buildResponsiveBanner({
  palette: ['#00F5D4', '#00E5FF', '#00BBF9', '#4EA8DE', '#7B61FF', '#9B5DE5'],
  borderTop: '#00E5FF',
  borderMid: '#4EA8DE',
  borderBottom: '#9B5DE5',
  barLeft: '#00BBF9',
  barRight: '#7B61FF',
  subtitleWide: 'ATHEER SYSTEM  ·  HIGH-SPEED GUARD ENGINE',
  subtitleCompact: 'ATHEER · CYBER GUARD',
  subtitleColor: '#E0FBFC',
});
