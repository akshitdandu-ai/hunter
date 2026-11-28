type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const min = (process.env.LOG_LEVEL as Level) || 'info';

export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
  child(scope: string): Logger;
}

export function createLogger(scope: string, sink?: (level: Level, msg: string, data?: unknown) => void): Logger {
  const emit = (level: Level, msg: string, data?: unknown) => {
    if (process.env.VITEST && !process.env.LOG_IN_TESTS) { sink?.(level, msg, data); return; }
    if (order[level] >= order[min]) {
      const line = JSON.stringify({ t: new Date().toISOString(), level, scope, msg, ...(data !== undefined ? { data } : {}) });
      (level === 'error' ? console.error : console.log)(line);
    }
    sink?.(level, msg, data);
  };
  return {
    debug: (m, d) => emit('debug', m, d),
    info: (m, d) => emit('info', m, d),
    warn: (m, d) => emit('warn', m, d),
    error: (m, d) => emit('error', m, d),
    child: (s) => createLogger(`${scope}:${s}`, sink),
  };
}

export const log = createLogger('app');
