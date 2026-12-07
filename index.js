import { fork } from 'child_process';
import { join, dirname, resolve } from 'path';
import fs from 'fs-extra';
import { fileURLToPath } from 'url';
import * as accountUtils from './accounts/accountUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const colors = {
    reset: "\x1b[0m",
    bright: "\x1b[1m",
    fg: {
        red: "\x1b[31m",
        green: "\x1b[32m",
        yellow: "\x1b[33m",
        cyan: "\x1b[36m",
        white: "\x1b[37m",
    }
};

const logger = {
    stamp() {
        const d = new Date();
        return `${colors.fg.cyan}[${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}]${colors.reset}`;
    },
    success(message) {
        console.log(`${this.stamp()} ${colors.fg.green}${colors.bright}[OK]${colors.reset} ${message}`);
    },
    error(message, error = '') {
        console.error(`${this.stamp()} ${colors.fg.red}${colors.bright}[ERR]${colors.reset} ${message}${error ? ' — ' + error : ''}`);
    },
    info(message) {
        console.info(`${this.stamp()} ${colors.fg.cyan}${colors.bright}[INF]${colors.reset} ${message}`);
    },
    warn(message) {
        console.warn(`${this.stamp()} ${colors.fg.yellow}${colors.bright}[WRN]${colors.reset} ${message}`);
    }
};

const startupTimeoutMs = 60000;
const accountsDir = join(__dirname, 'accounts');

let isRunning = false;
let retryCount = 0;
let activeChild = null;
let restartTimer = null;
let shuttingDown = false;

if (!fs.existsSync(accountsDir)) {
    fs.mkdirSync(accountsDir, { recursive: true });
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function scheduleRestart(reason = 'Restarting') {
    if (shuttingDown) return;
    if (restartTimer) return;

    const delayMs = Math.min(60000, 5000 * Math.pow(2, Math.min(retryCount, 4)));
    retryCount += 1;

    logger.warn(`${reason} in ${Math.round(delayMs / 1000)}s (attempt ${retryCount})...`);
    restartTimer = setTimeout(() => {
        restartTimer = null;
        handleConnection(retryCount);
    }, delayMs);
}

function handleConnection(retry = 0) {
    if (isRunning || shuttingDown) return;

    let accountName = accountUtils.getCurrentAccountName();
    let isLoginMode = false;
    let targetFolder;

    if (!accountName) {
        isLoginMode = true;
        accountName = 'default'; 
        
        
        
        logger.info('🔒 Securing accounts...');
        accountUtils.lockAllAccounts();
        

    } else {
        const potentialPath = join(accountsDir, accountName);
        if (!fs.existsSync(potentialPath)) {
            logger.warn(`⚠️ Account [${accountName}] folder not found! Reverting to Login Mode.`);
            accountUtils.logoutAccount(); 
            isLoginMode = true;
            accountName = 'default';
             
            accountUtils.lockAllAccounts();
        }
    }

    
    if (isLoginMode) {
        targetFolder = join(accountsDir, 'atheer');
    } else {
        targetFolder = join(accountsDir, accountName);
    }

    if (!fs.existsSync(targetFolder)) {
        fs.mkdirSync(targetFolder, { recursive: true });
    }

    const connectionFolder = join(targetFolder, 'ملف_الاتصال');

    isRunning = true;

    if (isLoginMode) {
        logger.info('🔐 Starting Gateway System (Login Mode)...');
    } else {
        logger.info(`🚀 Starting Account: [ ${accountName} ]`);
    }

    const child = fork(join(__dirname, 'main.js'), [], {
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
        env: {
            ...process.env,
            TARGET_FOLDER: targetFolder,      
            ACCOUNT_NAME: accountName,        
            LOGIN_MODE: isLoginMode ? 'true' : 'false', 
            CONNECTION_FOLDER: connectionFolder 
        }
    });

    activeChild = child;
    const startedAt = Date.now();
    let childReady = false;
    let childHandled = false;
    let startupTimer = null;

    function clearStartupTimer() {
        if (startupTimer) {
            clearTimeout(startupTimer);
            startupTimer = null;
        }
    }

    child.on('message', (data) => {
        if (data === 'pairing') {
            // Pause startup timeout while user enters phone/code & pairs on WhatsApp
            clearStartupTimer();
            return;
        }
        if (data === 'ready') {
            clearStartupTimer();
            childReady = true;
            retryCount = 0;
            if (!isLoginMode) logger.success(`✅ [${accountName}] is online!`);
            else logger.info('✅ Gateway is ready to accept commands.');
            
        } else if (data === 'reset') {
            clearStartupTimer();
            childHandled = true; // prevent the exit handler from double-restarting
            logger.warn('🔄 System State Changed. Reloading...');
            if (activeChild === child) activeChild = null;
            isRunning = false;
            retryCount = 0;
            setTimeout(() => {
                try { child.kill(); } catch (err) {}
                setTimeout(() => handleConnection(0), 700);
            }, 350);
            
        } else if (data === 'uptime') {
            if (child.connected) child.send(process.uptime());
        }
    });

    child.on('exit', async (code) => {
        clearStartupTimer();
        if (activeChild === child) activeChild = null;
        isRunning = false;

        // Both 'error' and 'exit' may fire for the same child: restart once.
        if (childHandled) return;
        childHandled = true;

        if (shuttingDown) return;

        if (code === 0) {
            logger.info('✅ Bot closed naturally.');
            return;
        }

        const ranMs = Date.now() - startedAt;
        if (ranMs > 60000) retryCount = 0;

        if (code === 429) {
            logger.warn('⚠️ Rate limit exceeded, waiting 10 seconds...');
            await delay(10000);
            if (!shuttingDown) handleConnection(retryCount);
            return;
        }

        scheduleRestart(`Child exited (code ${code})`);
    });

    child.on('error', (err) => {
        clearStartupTimer();
        if (childHandled) {
            logger.error(`❌ Child process error: ${err}`);
            return;
        }
        childHandled = true;
        if (activeChild === child) activeChild = null;
        isRunning = false;

        if (shuttingDown) return;

        logger.error(`❌ Child process error: ${err}`);
        scheduleRestart('Child error');
    });

    startupTimer = setTimeout(() => {
        if (childReady || childHandled) return;
        childHandled = true; // the upcoming exit event must not restart twice
        logger.error(`❌ Startup failed: no ready signal within ${startupTimeoutMs / 1000} seconds.`);
        try {
            child.kill('SIGTERM');
        } catch (err) {}
        if (activeChild === child) activeChild = null;
        isRunning = false;
        scheduleRestart('Startup timeout');
    }, startupTimeoutMs);
}

function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;

    if (restartTimer) {
        clearTimeout(restartTimer);
        restartTimer = null;
    }

    logger.info(`🛑 ${signal} received. Shutting down...`);

    if (activeChild) {
        try { activeChild.kill('SIGTERM'); } catch (err) {}
    }

    setTimeout(() => process.exit(0), 250);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

logger.info('Atheer Multi-Session Manager');
handleConnection();
