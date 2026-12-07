import { buildResponsiveBanner } from '../renderTheme.js';

export const themeName = 'Atheer Stealth';
export const themeColor = '#E2E8F0';

export const asciiArt = buildResponsiveBanner({
  palette: ['#F8FAFC', '#E2E8F0', '#CBD5E1', '#94A3B8', '#CBD5E1', '#F8FAFC'],
  borderTop: '#64748B',
  borderMid: '#475569',
  borderBottom: '#64748B',
  barLeft: '#64748B',
  barRight: '#64748B',
  subtitleWide: 'ATHEER // MINIMAL STEALTH RUNTIME',
  subtitleCompact: 'ATHEER · STEALTH',
  subtitleColor: '#E2E8F0',
  box: { tl: '┌', tr: '┐', ml: '├', mr: '┤', bl: '└', br: '┘', h: '─', v: '│' },
});
