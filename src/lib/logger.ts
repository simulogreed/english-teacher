export const logger = {
  info(scope: string, message: string, data?: unknown) {
    if (data !== undefined) {
      console.log(`${new Date().toISOString()} [${scope}] ${message}`, data);
    } else {
      console.log(`${new Date().toISOString()} [${scope}] ${message}`);
    }
  },
  warn(scope: string, message: string, data?: unknown) {
    if (data !== undefined) {
      console.warn(`${new Date().toISOString()} [${scope}] ${message}`, data);
    } else {
      console.warn(`${new Date().toISOString()} [${scope}] ${message}`);
    }
  },
  error(scope: string, message: string, data?: unknown) {
    if (data !== undefined) {
      console.error(`${new Date().toISOString()} [${scope}] ${message}`, data);
    } else {
      console.error(`${new Date().toISOString()} [${scope}] ${message}`);
    }
  },
};
