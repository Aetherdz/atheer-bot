import chalk from 'chalk';

export const themeName = 'Atheer Matrix';
export const themeColor = '#00FF9D';

const palette = ['#00FF9D', '#00E68A', '#00CC7A', '#00B36B', '#00995C', '#00FF9D'];

const logo = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const W = 56;
const top    = chalk.hex('#00FF9D')(`╔${'═'.repeat(W)}╗`);
const mid    = chalk.hex('#00CC7A')(`╠${'═'.repeat(W)}╣`);
const bottom = chalk.hex('#00995C')(`╚${'═'.repeat(W)}╝`);
const bar    = chalk.hex('#00CC7A')('║');

const body = logo
  .map((line, i) => `${bar}   ${chalk.hex(palette[i]).bold(line)}   ${bar}`)
  .join('\n');

const subText = '[ ATHEER :: MATRIX DEFENSE GRID :: ZERO LATENCY ]';
const padL = Math.floor((W - subText.length) / 2);
const padR = W - subText.length - padL;
const subtitle = `${bar}${' '.repeat(padL)}${chalk.hex('#B8FFE3').bold(subText)}${' '.repeat(padR)}${bar}`;

export const asciiArt = `\n${top}\n${body}\n${mid}\n${subtitle}\n${bottom}\n`;
