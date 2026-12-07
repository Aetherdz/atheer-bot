import { buildResponsiveBanner } from '../renderTheme.js';

export const themeName = 'Atheer Matrix';
export const themeColor = '#00FF9D';

export const asciiArt = buildResponsiveBanner({
  palette: ['#00FF9D', '#00E68A', '#00CC7A', '#00B36B', '#00995C', '#00FF9D'],
  borderTop: '#00FF9D',
  borderMid: '#00CC7A',
  borderBottom: '#00995C',
  barLeft: '#00CC7A',
  barRight: '#00CC7A',
  subtitleWide: '[ ATHEER :: MATRIX DEFENSE GRID :: 0MS ]',
  subtitleCompact: 'ATHEER · MATRIX GRID',
  subtitleColor: '#B8FFE3',
  box: { tl: '╔', tr: '╗', ml: '╠', mr: '╣', bl: '╚', br: '╝', h: '═', v: '║' },
});
