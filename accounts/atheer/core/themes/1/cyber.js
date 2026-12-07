import chalk from 'chalk';

export const themeName = 'Atheer Cyber';
export const themeColor = '#00E5FF';

const palette = ['#00F5D4', '#00E5FF', '#00BBF9', '#4EA8DE', '#7B61FF', '#9B5DE5'];

const logo = [
  '  █████╗ ████████╗██╗  ██╗███████╗███████╗██████╗ ',
  ' ██╔══██╗╚══██╔══╝██║  ██║██╔════╝██╔════╝██╔══██╗',
  ' ███████║   ██║   ███████║█████╗  █████╗  ██████╔╝',
  ' ██╔══██║   ██║   ██╔══██║██╔══╝  ██╔══╝  ██╔══██╗',
  ' ██║  ██║   ██║   ██║  ██║███████╗███████╗██║  ██║',
  ' ╚═╝  ╚═╝   ╚═╝   ╚═╝  ╚═╝╚══════╝╚══════╝╚═╝  ╚═╝',
];

const W = 56;
const top    = chalk.hex('#00E5FF')(`╭${'─'.repeat(W)}╮`);
const mid    = chalk.hex('#4EA8DE')(`├${'─'.repeat(W)}┤`);
const bottom = chalk.hex('#9B5DE5')(`╰${'─'.repeat(W)}╯`);
const barL   = chalk.hex('#00BBF9')('│');
const barR   = chalk.hex('#7B61FF')('│');

const body = logo
  .map((line, i) => `${barL}   ${chalk.hex(palette[i]).bold(line)}   ${barR}`)
  .join('\n');

const subText = 'ATHEER SYSTEM  ·  HIGH-SPEED GUARD ENGINE  ·  v2.0';
const padL = Math.floor((W - subText.length) / 2);
const padR = W - subText.length - padL;
const subtitle = `${barL}${' '.repeat(padL)}${chalk.hex('#E0FBFC').bold(subText)}${' '.repeat(padR)}${barR}`;

export const asciiArt = `\n${top}\n${body}\n${mid}\n${subtitle}\n${bottom}\n`;
