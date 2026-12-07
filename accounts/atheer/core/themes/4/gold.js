import { buildResponsiveBanner } from '../renderTheme.js';

export const themeName = 'Atheer Royal Gold';
export const themeColor = '#FFD166';

export const asciiArt = buildResponsiveBanner({
  palette: ['#FFE699', '#FFD166', '#FFC233', '#F4A261', '#E76F51', '#FFD166'],
  borderTop: '#FFD166',
  borderMid: '#F4A261',
  borderBottom: '#E76F51',
  barLeft: '#FFD166',
  barRight: '#FFD166',
  subtitleWide: 'A T H E E R   E D I T I O N  ·  GROUP CORE',
  subtitleCompact: 'ATHEER · ROYAL GOLD',
  subtitleColor: '#FFF3D6',
});
