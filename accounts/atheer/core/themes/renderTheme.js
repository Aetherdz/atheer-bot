import chalk from 'chalk';

const WIDE_LOGO = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const COMPACT_LOGO = [
  '▄▀█ ▀█▀ █░█ █▀▀ █▀▀ █▀█',
  '█▀█ ░█░ █▀█ ██▄ ██▄ █▀▄',
];

/**
 * Responsive Atheer ASCII Banner:
 * - Wide (58 cols) on Linux / Desktop / Landscape (columns >= 60)
 * - Compact (34 cols) on Termux Portrait (columns < 60) — zero wrapping!
 */
export function buildResponsiveBanner({
  palette,
  borderTop,
  borderMid,
  borderBottom,
  barLeft,
  barRight,
  subtitleWide,
  subtitleCompact,
  subtitleColor,
  box = { tl: '╭', tr: '╮', ml: '├', mr: '┤', bl: '╰', br: '╯', h: '─', v: '│' },
}) {
  const cols = process.stdout?.columns || 80;

  if (cols < 60) {
    const W = 32;
    const top = chalk.hex(borderTop)(`${box.tl}${box.h.repeat(W)}${box.tr}`);
    const mid = chalk.hex(borderMid)(`${box.ml}${box.h.repeat(W)}${box.mr}`);
    const bot = chalk.hex(borderBottom)(`${box.bl}${box.h.repeat(W)}${box.br}`);
    const bL = chalk.hex(barLeft)(box.v);
    const bR = chalk.hex(barRight)(box.v);

    const logoLines = COMPACT_LOGO.map((line, i) => {
      const color = palette[i === 0 ? 0 : Math.min(3, palette.length - 1)];
      return `${bL}    ${chalk.hex(color).bold(line)}     ${bR}`;
    }).join('\n');

    const sub = String(subtitleCompact || 'ATHEER BOT · GUARD').slice(0, W - 2);
    const pL = Math.floor((W - sub.length) / 2);
    const pR = W - sub.length - pL;
    const subLine = `${bL}${' '.repeat(pL)}${chalk.hex(subtitleColor).bold(sub)}${' '.repeat(pR)}${bR}`;

    return `\n${top}\n${logoLines}\n${mid}\n${subLine}\n${bot}\n`;
  }

  const W = 56;
  const top = chalk.hex(borderTop)(`${box.tl}${box.h.repeat(W)}${box.tr}`);
  const mid = chalk.hex(borderMid)(`${box.ml}${box.h.repeat(W)}${box.mr}`);
  const bot = chalk.hex(borderBottom)(`${box.bl}${box.h.repeat(W)}${box.br}`);
  const bL = chalk.hex(barLeft)(box.v);
  const bR = chalk.hex(barRight)(box.v);

  const body = WIDE_LOGO
    .map((line, i) => `${bL}   ${chalk.hex(palette[i % palette.length]).bold(line)}   ${bR}`)
    .join('\n');

  const sub = String(subtitleWide || 'ATHEER SYSTEM · HIGH-SPEED GUARD').slice(0, W - 2);
  const pL = Math.floor((W - sub.length) / 2);
  const pR = W - sub.length - pL;
  const subLine = `${bL}${' '.repeat(pL)}${chalk.hex(subtitleColor).bold(sub)}${' '.repeat(pR)}${bR}`;

  return `\n${top}\n${body}\n${mid}\n${subLine}\n${bot}\n`;
}
