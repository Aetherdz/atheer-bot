import chalk from 'chalk';

export const themeName = 'Atheer Royal Gold';
export const themeColor = '#FFD166';

const palette = ['#FFE699', '#FFD166', '#FFC233', '#F4A261', '#E76F51', '#FFD166'];

const logo = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const W = 56;
const top    = chalk.hex('#FFD166')(`╭${'─'.repeat(W)}╮`);
const mid    = chalk.hex('#F4A261')(`├${'─'.repeat(W)}┤`);
const bottom = chalk.hex('#E76F51')(`╰${'─'.repeat(W)}╯`);
const bar    = chalk.hex('#FFD166')('│');

const body = logo
  .map((line, i) => `${bar}   ${chalk.hex(palette[i]).bold(line)}   ${bar}`)
  .join('\n');

const subText = 'A T H E E R   E D I T I O N   ·   G R O U P   C O R E';
const padL = Math.floor((W - subText.length) / 2);
const padR = W - subText.length - padL;
const subtitle = `${bar}${' '.repeat(padL)}${chalk.hex('#FFF3D6').bold(subText)}${' '.repeat(padR)}${bar}`;

export const asciiArt = `\n${top}\n${body}\n${mid}\n${subtitle}\n${bottom}\n`;
