import chalk from 'chalk';

function stamp() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return chalk.hex('#64748B')(`${hh}:${mm}:${ss}`);
}

const logger = {
  success(message) {
    console.log(`${stamp()} ${chalk.bgHex('#059669').hex('#FFFFFF').bold(' OK ')} ${chalk.hex('#34D399')(message)}`);
  },

  error(message, error = '') {
    const suffix = error ? ` ${chalk.hex('#FCA5A5')('— ' + error)}` : '';
    console.error(`${stamp()} ${chalk.bgHex('#DC2626').hex('#FFFFFF').bold(' ERR ')} ${chalk.hex('#F87171')(message)}${suffix}`);
  },

  info(message) {
    console.info(`${stamp()} ${chalk.bgHex('#0284C7').hex('#FFFFFF').bold(' INF ')} ${chalk.hex('#38BDF8')(message)}`);
  },

  warn(message) {
    console.warn(`${stamp()} ${chalk.bgHex('#D97706').hex('#000000').bold(' WRN ')} ${chalk.hex('#FBBF24')(message)}`);
  },

  guard(message) {
    console.log(`${stamp()} ${chalk.bgHex('#7C3AED').hex('#FFFFFF').bold(' GRD ')} ${chalk.hex('#C4B5FD')(message)}`);
  },

  progress(percent, label = '', slots = 12) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
    const filled = Math.round((pct / 100) * slots);
    const empty = Math.max(0, slots - filled);
    const bar = chalk.hex('#00E5FF').bold('▰'.repeat(filled)) + chalk.hex('#475569')('▱'.repeat(empty));
    const pctText = chalk.hex('#00F5D4').bold(`${String(pct).padStart(3, ' ')}%`);
    const suffix = label ? ` ${chalk.hex('#E2E8F0')(label)}` : '';
    process.stdout.write(`\r ${bar} ${pctText}${suffix}\x1b[K${pct >= 100 ? '\n' : ''}`);
  },

  panel(title, rows = [], accentHex = '#00E5FF') {
    const border = chalk.hex(accentHex);
    const cols = process.stdout?.columns || 80;
    const width = cols < 60 ? 32 : 56;
    const labelW = cols < 60 ? 10 : 14;
    const headerText = ` ${title} `;
    const dashLen = Math.max(2, width - headerText.length - 2);
    const out = [border(`╭──${chalk.bold(headerText)}${'─'.repeat(dashLen)}╮`)];
    for (const [k, v] of rows) {
      const label = chalk.hex('#94A3B8')(String(k).padEnd(labelW));
      const valStr = String(v);
      const maxVal = Math.max(10, width - labelW - 4);
      const clipped = valStr.length > maxVal ? valStr.slice(0, maxVal - 1) + '…' : valStr;
      const val = chalk.hex('#F8FAFC')(clipped);
      out.push(`${border('│')} ${label} ${val}`);
    }
    out.push(border(`╰${'─'.repeat(width)}╯`));
    process.stdout.write(out.join('\n') + '\n');
  },
};

export default logger;
