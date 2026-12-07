import chalk from 'chalk';

export const themeName = 'Atheer Crimson';
export const themeColor = '#FF3366';

const palette = ['#FF1E56', '#FF3366', '#FF4D6D', '#FF6B6B', '#FF8585', '#FFA3A3'];

const logo = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const W = 56;
const top    = chalk.hex('#FF3366')(`┏${'━'.repeat(W)}┓`);
const mid    = chalk.hex('#FF4D6D')(`┣${'━'.repeat(W)}┫`);
const bottom = chalk.hex('#FF8585')(`┗${'━'.repeat(W)}┛`);
const bar    = chalk.hex('#FF3366')('┃');

const body = logo
  .map((line, i) => `${bar}   ${chalk.hex(palette[i]).bold(line)}   ${bar}`)
  .join('\n');

const subText = 'ATHEER SHIELD  //  ACTIVE ANTI-SPAM & GROUP GUARD';
const padL = Math.floor((W - subText.length) / 2);
const padR = W - subText.length - padL;
const subtitle = `${bar}${' '.repeat(padL)}${chalk.hex('#FFE5EC').bold(subText)}${' '.repeat(padR)}${bar}`;

export const asciiArt = `\n${top}\n${body}\n${mid}\n${subtitle}\n${bottom}\n`;
