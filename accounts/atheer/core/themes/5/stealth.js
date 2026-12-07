import chalk from 'chalk';

export const themeName = 'Atheer Stealth';
export const themeColor = '#E2E8F0';

const palette = ['#F8FAFC', '#E2E8F0', '#CBD5E1', '#94A3B8', '#CBD5E1', '#F8FAFC'];

const logo = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const W = 56;
const top    = chalk.hex('#64748B')(`┌${'─'.repeat(W)}┐`);
const mid    = chalk.hex('#475569')(`├${'─'.repeat(W)}┤`);
const bottom = chalk.hex('#64748B')(`└${'─'.repeat(W)}┘`);
const bar    = chalk.hex('#64748B')('│');

const body = logo
  .map((line, i) => `${bar}   ${chalk.hex(palette[i]).bold(line)}   ${bar}`)
  .join('\n');

const subText = 'ATHEER // MINIMAL STEALTH RUNTIME // v2.0';
const padL = Math.floor((W - subText.length) / 2);
const padR = W - subText.length - padL;
const subtitle = `${bar}${' '.repeat(padL)}${chalk.hex('#E2E8F0').bold(subText)}${' '.repeat(padR)}${bar}`;

export const asciiArt = `\n${top}\n${body}\n${mid}\n${subtitle}\n${bottom}\n`;
