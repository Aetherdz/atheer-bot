import { buildResponsiveBanner } from '../renderTheme.js';

export const themeName = 'Atheer Crimson';
export const themeColor = '#FF3366';

export const asciiArt = buildResponsiveBanner({
  palette: ['#FF1E56', '#FF3366', '#FF4D6D', '#FF6B6B', '#FF8585', '#FFA3A3'],
  borderTop: '#FF3366',
  borderMid: '#FF4D6D',
  borderBottom: '#FF8585',
  barLeft: '#FF3366',
  barRight: '#FF3366',
  subtitleWide: 'ATHEER SHIELD  //  ACTIVE GROUP GUARD',
  subtitleCompact: 'ATHEER · CRIMSON SHIELD',
  subtitleColor: '#FFE5EC',
  box: { tl: '┏', tr: '┓', ml: '┣', mr: '┫', bl: '┗', br: '┛', h: '━', v: '┃' },
});
